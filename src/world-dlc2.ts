/**
 * 二期 DLC 单 37 Journey 侧状态机扩展：
 * - 逐夜住宿扣费走统一 `life-pending` 渠道（travel_basic）
 * - 终态回执消费（applied/rejected）、串行门控与完整回滚、补偿票 compKey 串行
 * - P1 旅行睡眠切片（固定起点 14h TTL）
 * - 多趟离线归途带回队列（pendingReturnBundles）与 Life 单写者 ACK 裁剪
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { localMoment } from './clock.ts';
import { cityById } from './geo/cities.ts';
import { ROOM_TYPES, roomTypeOf, withRoomType, lodgingLabel, type Lodging } from './plan/lodging.ts';
import {
  writePendingTicket, removePendingTicket, readTerminalReceipts,
  archiveConsumedReceipt, pendingTicketPath, makePendingId, isTransportPendingId,
  type PendingTicket, type LocatedReceipt,
} from './life-pending.ts';
import {
  TRAVEL_SLEEP_TTL_MS, buildTravelSleepSlice, isOvernightSleeperLeg, lifeIsAsleep,
  resolveSleepArbitrationSlice,
  type LifeSleepStateLike, type TravelSleepSlice,
} from './sleep-arbitration.ts';
import type { StayLodging, StayNightRecord, PendingLodgingChange, PendingSettleNight, PendingChargeRecord, ReturnBundle, ReturnBundleItem } from './state.ts';

/** 单 37 复验返修：离店退差被 Life 永久拒退的错误码（命中立即终止重发，杜绝无限发票）。 */
const LEAVE_REFUND_PERMANENT_CODES: readonly string[] = [
  'PENDING_PAYMENT_NOT_FOUND',
  'NO_REFUNDABLE_AMOUNT',
  'DUPLICATE_REFUND_KEY',
  'MISSING_REF_PAYMENT',
  'NIGHT_SHARE_NOT_FOUND',
  'REFUND_EXCEEDS_AVAILABLE',
  'INVALID_PAYMENT_REF',
  'PAYMENT_REF_CONFLICT',
  'MISSING_REF_PAYMENT_ID',
];
const LEAVE_REFUND_MAX_ATTEMPTS = 3;
/** 单 37 续验二轮：已住待结补款被拒后可恢复重试上限（初始 1 次 + 重试 2 次 = 共 3 张票）。 */
const PENDING_SETTLE_MAX_ATTEMPTS = 3;
/** 已住待结补款永久拒因：命中不重试，避免无意义耗票。 */
const NIGHT_SETTLE_PERMANENT_CODES: readonly string[] = [
  'INVALID_PENDING_TICKET',
  'DUPLICATE_CHARGE_KEY',
  'DUPLICATE_PAYMENT_KEY',
  'INVALID_AMOUNT',
  'NEGATIVE_AMOUNT',
  'UNKNOWN_PAYMENT_REF',
  'MISSING_PAYMENT_REF',
];

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function hashCode(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

function readJsonOrNull(file: string): Record<string, unknown> | null {
  try {
    if (!existsSync(file)) return null;
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export const dlc2Methods: Record<string, any> = {
  /** Life 状态只读视图（不写 life-state.json / life-public.json）。 */
  readLifeStateReadonly(): LifeSleepStateLike | null {
    const stateRaw = readJsonOrNull(join(this.opts.dataDir, 'life-state.json'));
    const pubRaw = readJsonOrNull(join(this.opts.dataDir, 'life-public.json'));
    if (!stateRaw && !pubRaw) return null;
    const from = typeof stateRaw?.asleepFrom === 'string' && stateRaw.asleepFrom
      ? stateRaw.asleepFrom
      : (typeof pubRaw?.asleepFrom === 'string' && pubRaw.asleepFrom ? pubRaw.asleepFrom : undefined);
    let until = typeof stateRaw?.asleepUntil === 'string' && stateRaw.asleepUntil
      ? stateRaw.asleepUntil
      : (typeof pubRaw?.asleepUntil === 'string' ? pubRaw.asleepUntil : undefined);
    if (!until || !String(until).trim()) until = '';
    // life-public 里过期 asleepUntil 已被 Life 清空为 ''；state 里保留真时间用于 isAsleep。
    const sessionId = typeof stateRaw?.sleepSessionId === 'string' && stateRaw.sleepSessionId
      ? stateRaw.sleepSessionId
      : (typeof pubRaw?.sleepSessionId === 'string' && pubRaw.sleepSessionId ? pubRaw.sleepSessionId : undefined);
    const homeDecor = stateRaw?.homeDecor && typeof stateRaw.homeDecor === 'object'
      ? stateRaw.homeDecor as LifeSleepStateLike['homeDecor']
      : undefined;
    return {
      ...(from ? { asleepFrom: from } : {}),
      asleepUntil: until,
      ...(sessionId ? { sleepSessionId: sessionId } : {}),
      ...(homeDecor ? { homeDecor } : {}),
      ...(stateRaw?.lastSleepWake && typeof stateRaw.lastSleepWake === 'object'
        ? { lastSleepWake: stateRaw.lastSleepWake as LifeSleepStateLike['lastSleepWake'] }
        : (pubRaw?.lastSleepWake && typeof pubRaw.lastSleepWake === 'object'
          ? { lastSleepWake: pubRaw.lastSleepWake as LifeSleepStateLike['lastSleepWake'] }
          : {})),
      ...(typeof stateRaw?.earlyWakeSessionId === 'string' && stateRaw.earlyWakeSessionId
        ? { earlyWakeSessionId: stateRaw.earlyWakeSessionId }
        : (typeof pubRaw?.earlyWakeSessionId === 'string' && pubRaw.earlyWakeSessionId
          ? { earlyWakeSessionId: pubRaw.earlyWakeSessionId }
          : {})),
      ...(stateRaw?.lastSleepSegment && typeof stateRaw.lastSleepSegment === 'object' && !Array.isArray(stateRaw.lastSleepSegment)
        ? { lastSleepSegment: stateRaw.lastSleepSegment as LifeSleepStateLike['lastSleepSegment'] }
        : (pubRaw?.lastSleepSegment && typeof pubRaw.lastSleepSegment === 'object' && !Array.isArray(pubRaw.lastSleepSegment)
          ? { lastSleepSegment: pubRaw.lastSleepSegment as LifeSleepStateLike['lastSleepSegment'] }
          : {})),
      activity: stateRaw?.activity && typeof stateRaw.activity === 'object'
        ? stateRaw.activity as LifeSleepStateLike['activity']
        : null,
      ...(Number.isFinite(Number(stateRaw?.homeNightDecayRelief)) ? { homeNightDecayRelief: Number(stateRaw!.homeNightDecayRelief) } : {}),
    };
  },

  /** 单 37 契约别名：消费 Life 终态回执并持久化（先存后清票）。 */
  async reconcilePendingLodgingReceipts(): Promise<{ processed: number; rolledBackRoomTypeId?: string; tickets: { id: string; reason: string; itemName?: string }[] }> {
    const r = await this.reconcileFailedPendingTickets();
    this.reconcileLodgingBalance?.();
    return r;
  },

  shouldUseLifePending(): boolean {
    return Boolean(
      this.cfg?.moneyEnabled
      && this.cfg?.payFromLife !== false
      && existsSync(join(this.opts.dataDir, 'life-state.json')),
    );
  },

  /** 逐日住宿扣费统一走 life-pending（travel_basic）：扣除已确认净额+在途占款，只发剩余正差额；已消费防重入。 */
  chargeStayNight(prevDateKey: string, lodging: Lodging, here: { id: string; tz: string }, now: Date, amountOverride?: number): void {
    const ledger = this.st.lodging;
    if (!ledger) return;
    const cur = withRoomType(lodging);
    const rt = roomTypeOf(cur).id;
    const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
    let rec: StayNightRecord = nights[prevDateKey] ?? {
      roomTypeId: rt,
      price: cur.price,
      confirmedPaidAmount: 0,
      confirmedPendingIds: [],
      refundedAmount: 0,
      pendingDelta: null,
      consumed: false,
    };
    if (!this.cfg.moneyEnabled) {
      if (!rec.consumed) nights[prevDateKey] = { ...rec, roomTypeId: rt, price: cur.price, consumed: true };
      this.st = { ...this.st, lodging: { ...ledger, stayNights: nights } };
      return;
    }
    // 单 37 后续返修：换房/补偿在途时不重复发日扣费票，但已住事实不可丢：
    // 直接按语义标 consumed=true（保留待应用 pendingDelta），并持久记录待结消费日 pendingConsumeDateKeys，
    // 终态回执落地时 flush；期间离店/退差入口一律视同已消费不可退。同步补齐次日新夜记录。
    if (ledger.pendingLodgingChange || rec.pendingDelta) {
      const pendingConsumeDateKeys = Array.from(new Set([
        ...(ledger.pendingConsumeDateKeys ?? []),
        prevDateKey,
      ]));
      // 单 37 续验返修：已住（consumed，不可退）≠ 已结清。记录待结夜清单与所属在途换房依据，
      // 终态回执落地后按最终有效价格结算欠额（正差额只出一次 lp-night-* 票或本地入账）。
      const settleSource = ledger.pendingLodgingChange
        ? { pendingId: ledger.pendingLodgingChange.pendingId, changeVersion: ledger.pendingLodgingChange.changeVersion }
        : rec.pendingDelta
          ? { pendingId: rec.pendingDelta.pendingId, changeVersion: rec.pendingDelta.changeVersion }
          : {};
      const prevSettle = ledger.pendingSettleNights ?? [];
      const pendingSettleNights = prevSettle.some((x) => x?.dateKey === prevDateKey)
        ? [...prevSettle]
        : [...prevSettle, { dateKey: prevDateKey, ...settleSource }];
      nights[prevDateKey] = { ...rec, consumed: true };
      const curDateKey = localMoment(now, here.tz).dateKey;
      if (!nights[curDateKey]) {
        // 单 37 续验二轮：在途期间懒建的新夜先按暂定新价记账，但保存换房前有效价/房型依据，
        // rejected 回滚时对所有受影响夜（含快照中不存在的懒建夜）恢复原价。
        const plc = ledger.pendingLodgingChange;
        const plcSnapshotVal = plc?.rollbackSnapshot?.lodging?.value as Record<string, unknown> | undefined;
        const baseVal = (plc?.fromLodging ?? plcSnapshotVal) as Record<string, unknown> | undefined;
        const basePriceBeforePending = baseVal && Number.isFinite(Number(baseVal.price))
          ? Math.max(0, Math.round(Number(baseVal.price)))
          : undefined;
        const baseRoomTypeBeforePending = baseVal ? roomTypeOf(baseVal as any).id : undefined;
        nights[curDateKey] = {
          roomTypeId: rt,
          price: cur.price,
          confirmedPaidAmount: 0,
          confirmedPendingIds: [],
          refundedAmount: 0,
          pendingDelta: null,
          consumed: false,
          ...(basePriceBeforePending !== undefined ? { basePriceBeforePending } : {}),
          ...(baseRoomTypeBeforePending ? { baseRoomTypeBeforePending } : {}),
        };
      }
      this.st = {
        ...this.st,
        lodging: { ...ledger, stayNights: nights, pendingConsumeDateKeys, pendingSettleNights },
      };
      return;
    }
    const due = Math.max(0, Math.round(amountOverride !== undefined ? amountOverride : cur.price));
    const paidNet = Math.max(0, Math.round((Number(rec.confirmedPaidAmount) || 0) - (Number(rec.refundedAmount) || 0)));
    const inflight = Object.entries(rec.pendingCharges ?? {})
      .reduce((sum, [, pc]) => sum + Math.max(0, Math.round(Number(pc?.amount) || 0)), 0);
    // 已消费 / 已确认足够：绝不重复收费（跨日重入/重放幂等）。
    if (rec.consumed === true) return;
    const outstanding = Math.max(0, due - paidNet - inflight);
    rec = { ...rec, roomTypeId: rt, price: cur.price };
    if (outstanding > 0) {
      const usePending = this.shouldUseLifePending();
      if (usePending) {
        const id = makePendingId(`lp-night-${prevDateKey}`, this.realNow().getTime());
        const changeVersion = ledger.changeVersion ?? 0;
        const ticketAt = this.realNow().toISOString();
        const ticketNote = `住宿 ${prevDateKey}（${lodgingLabel(cur)}）`;
        const ticketTripId = this.st.tripId ?? ledger.tripId ?? undefined;
        const ticket: PendingTicket = {
          id,
          at: ticketAt,
          source: 'journey',
          kind: 'travel_basic',
          amount: outstanding,
          note: ticketNote,
          stayKey: ledger.stayKey,
          changeVersion,
          nightDateKeys: [prevDateKey],
          ...(ticketTripId ? { tripId: ticketTripId } : {}),
          rollbackRoomTypeId: rt,
        };
        try {
          writePendingTicket(this.opts.dataDir, ticket);
          rec = {
            ...rec,
            pendingChargeIds: [...(rec.pendingChargeIds ?? []), id],
            pendingCharges: {
              ...(rec.pendingCharges ?? {}),
              [id]: {
                amount: outstanding,
                dateKey: prevDateKey,
                changeVersion,
                note: ticketNote,
                at: ticketAt,
                ...(ticketTripId ? { tripId: ticketTripId } : {}),
                roomTypeId: rt,
              },
            },
          };
          this.st = { ...this.st, spent: (this.st.spent ?? 0) + outstanding };
        } catch (e) {
          this.log?.warn?.(`住宿票据写入失败：${e instanceof Error ? e.message : String(e)}`);
        }
      } else {
        rec = {
          ...rec,
          confirmedPaidAmount: Number(rec.confirmedPaidAmount) + outstanding,
          confirmedPendingIds: [...rec.confirmedPendingIds, `local-night:${prevDateKey}`],
        };
        this.st = { ...this.st, spent: (this.st.spent ?? 0) + outstanding };
      }
    }
    rec = { ...rec, consumed: true, price: due > 0 || cur.price > 0 ? cur.price : rec.price };
    nights[prevDateKey] = rec;
    const curDateKey = localMoment(now, here.tz).dateKey;
    if (!nights[curDateKey]) {
      nights[curDateKey] = {
        roomTypeId: rt,
        price: cur.price,
        confirmedPaidAmount: 0,
        confirmedPendingIds: [],
        refundedAmount: 0,
        pendingDelta: null,
        consumed: false,
      };
    }
    this.st = { ...this.st, lodging: { ...ledger, stayNights: nights } };
  },

  isPendingReceiptHandled(id: string): boolean {
    return Boolean(id) && (this.st.handledPendingReceiptIds ?? []).includes(id);
  },

  markPendingReceiptHandled(id: string): void {
    if (!id) return;
    const cur = this.st.handledPendingReceiptIds ?? [];
    if (cur.includes(id)) return;
    this.st = { ...this.st, handledPendingReceiptIds: [...cur, id].slice(-1000) };
  },

  _receiptKeyMatches(stayKey: unknown, stayKeyExpected: unknown, ver: unknown, verExpected: unknown): boolean {
    return typeof stayKey === 'string' && stayKey !== '' && stayKey === stayKeyExpected
      && ver !== undefined && ver !== null && Number.isFinite(Number(ver))
      && Number.isInteger(Number(ver)) && Number(ver) === Number(verExpected);
  },

  /**
   * 校验换房补差/退差 applied 回执：三键、总分、own/allowance 两账户、逐夜净额全部与实际差额一致才允许入账。
   * 返回 { ok, reason, keys, shares: {dk:{amount,own,allow}}, expectedTotal }。
   */
  validatePendingChangeReceipt(rc: any, pending: PendingLodgingChange, ledger: StayLodging): { ok: boolean; reason?: string; keys?: string[]; expectedTotal?: number; shares?: Record<string, { amount: number; own: number; allow: number }> } {
    const EPS = 0.021;
    if (rc.kind && rc.kind !== pending.kind) return { ok: false, reason: 'KIND_MISMATCH' };
    const nights = ledger.stayNights ?? {};
    const pdEntries = Object.entries(nights)
      .filter(([, n]) => n?.pendingDelta && n.pendingDelta.pendingId === pending.pendingId)
      .sort(([a], [b]) => a.localeCompare(b));
    const pdKeys = pdEntries.map(([dk]) => dk);
    const declared = Array.isArray(pending.nightDateKeys) && pending.nightDateKeys.length
      ? [...new Set(pending.nightDateKeys)].sort()
      : pdKeys;
    if (!pdKeys.length || declared.length !== pdKeys.length || declared.some((k, i) => k !== pdKeys[i])) {
      return { ok: false, reason: 'NIGHT_KEYS_MISMATCH' };
    }
    let expectedTotal = 0;
    const shares: Record<string, { amount: number; own: number; allow: number }> = {};
    for (const [dk, n] of pdEntries) {
      const deltaAbs = Math.abs(Math.round(Number(n.pendingDelta?.delta) || 0));
      if (!(deltaAbs > 0)) return { ok: false, reason: `INVALID_EXPECTED_DELTA:${dk}` };
      expectedTotal += deltaAbs;
      shares[dk] = { amount: deltaAbs, own: 0, allow: 0 };
    }
    const pendingDeltaTotal = Math.abs(Math.round(Number(pending.delta) || 0));
    if (Math.abs(expectedTotal - pendingDeltaTotal) > EPS) {
      return { ok: false, reason: 'TOTAL_DELTA_MISMATCH' };
    }
    const nsMap = rc.nightShares;
    if (!nsMap || typeof nsMap !== 'object' || Array.isArray(nsMap)) {
      return { ok: false, reason: 'MISSING_NIGHT_SHARES' };
    }
    const readNs = (ns: any): { own: number; allow: number; present: boolean } => {
      if (!ns || typeof ns !== 'object' || Array.isArray(ns)) return { own: NaN, allow: NaN, present: false };
      if (pending.kind === 'travel_basic') {
        const present = ns.ownPaid !== undefined || ns.allowancePaid !== undefined;
        return { own: Number(ns.ownPaid ?? 0), allow: Number(ns.allowancePaid ?? 0), present };
      }
      const ownRaw = ns.ownBack !== undefined ? ns.ownBack : ns.ownRefunded;
      const allowRaw = ns.allowBack !== undefined ? ns.allowBack : ns.allowanceRefunded;
      const present = ownRaw !== undefined || allowRaw !== undefined;
      return { own: Number(ownRaw ?? 0), allow: Number(allowRaw ?? 0), present };
    };
    for (const dk of pdKeys) {
      const ns = readNs((nsMap as Record<string, unknown>)[dk]);
      if (!ns.present || !Number.isFinite(ns.own) || !Number.isFinite(ns.allow) || ns.own < 0 || ns.allow < 0) {
        return { ok: false, reason: `INVALID_NIGHT_SHARE:${dk}` };
      }
      if (Math.abs(ns.own + ns.allow - shares[dk]!.amount) > EPS) {
        return { ok: false, reason: `NIGHT_SHARE_MISMATCH:${dk}` };
      }
      shares[dk]!.own = ns.own;
      shares[dk]!.allow = ns.allow;
    }
    for (const [dk, rawNs] of Object.entries(nsMap as Record<string, unknown>)) {
      if (pdKeys.includes(dk)) continue;
      const ns = readNs(rawNs);
      if (ns.present && (Math.abs(ns.own) > EPS || Math.abs(ns.allow) > EPS)) {
        return { ok: false, reason: `EXTRA_NIGHT_SHARE:${dk}` };
      }
    }
    const sumOwn = Object.values(shares).reduce((a, s) => a + s.own, 0);
    const sumAllow = Object.values(shares).reduce((a, s) => a + s.allow, 0);
    const hasTop = pending.kind === 'travel_basic'
      ? (rc.ownPaid !== undefined || rc.allowancePaid !== undefined)
      : (rc.ownBack !== undefined || rc.allowBack !== undefined);
    if (hasTop) {
      const ownT = Number(pending.kind === 'travel_basic' ? (rc.ownPaid ?? 0) : (rc.ownBack ?? 0));
      const allowT = Number(pending.kind === 'travel_basic' ? (rc.allowancePaid ?? 0) : (rc.allowBack ?? 0));
      if (!Number.isFinite(ownT) || !Number.isFinite(allowT) || ownT < 0 || allowT < 0) {
        return { ok: false, reason: 'INVALID_ACCOUNT_TOTAL' };
      }
      if (Math.abs(ownT + allowT - expectedTotal) > EPS) return { ok: false, reason: 'RECEIPT_TOTAL_MISMATCH' };
      if (Math.abs(ownT - sumOwn) > EPS || Math.abs(allowT - sumAllow) > EPS) {
        return { ok: false, reason: 'RECEIPT_ACCOUNT_MISMATCH' };
      }
    }
    return { ok: true, keys: pdKeys, expectedTotal, shares };
  },

  /** 校验逐夜住宿扣费 applied 回执：版本用 pendingCharges 中原版本，只发剩余正差额，超限/不一致拒绝。 */
  validateNightChargeReceipt(rc: any, pc: { amount: number; dateKey: string; changeVersion: number }, dateKey: string): { ok: boolean; reason?: string; amount?: number; own?: number; allow?: number } {
    const EPS = 0.021;
    if (rc.kind && rc.kind !== 'travel_basic') return { ok: false, reason: 'KIND_MISMATCH' };
    const expected = Math.round(Number(pc.amount) || 0);
    if (!(expected > 0)) return { ok: false, reason: 'INVALID_EXPECTED_AMOUNT' };
    if (Array.isArray(rc.nightDateKeys) && rc.nightDateKeys.length && !rc.nightDateKeys.includes(dateKey)) {
      return { ok: false, reason: 'NIGHT_KEY_MISMATCH' };
    }
    const nsRaw = rc.nightShares && typeof rc.nightShares === 'object' && !Array.isArray(rc.nightShares)
      ? (rc.nightShares as Record<string, any>)[dateKey] : undefined;
    const hasNs = nsRaw && typeof nsRaw === 'object' && (nsRaw.ownPaid !== undefined || nsRaw.allowancePaid !== undefined);
    let ownN = 0; let allowN = 0;
    if (hasNs) {
      ownN = Number(nsRaw.ownPaid ?? 0); allowN = Number(nsRaw.allowancePaid ?? 0);
      if (!Number.isFinite(ownN) || !Number.isFinite(allowN) || ownN < 0 || allowN < 0) {
        return { ok: false, reason: 'INVALID_NIGHT_SHARE' };
      }
      if (Math.abs(ownN + allowN - expected) > EPS) return { ok: false, reason: 'NIGHT_SHARE_MISMATCH' };
    }
    const hasTop = rc.ownPaid !== undefined || rc.allowancePaid !== undefined;
    let ownT = 0; let allowT = 0;
    if (hasTop) {
      ownT = Number(rc.ownPaid ?? 0); allowT = Number(rc.allowancePaid ?? 0);
      if (!Number.isFinite(ownT) || !Number.isFinite(allowT) || ownT < 0 || allowT < 0) {
        return { ok: false, reason: 'INVALID_ACCOUNT_TOTAL' };
      }
      if (Math.abs(ownT + allowT - expected) > EPS) return { ok: false, reason: 'RECEIPT_TOTAL_MISMATCH' };
    }
    if (!hasNs && !hasTop) return { ok: false, reason: 'MISSING_SHARES' };
    if (hasNs && hasTop && (Math.abs(ownT - ownN) > EPS || Math.abs(allowT - allowN) > EPS)) {
      return { ok: false, reason: 'RECEIPT_ACCOUNT_MISMATCH' };
    }
    return { ok: true, amount: expected, own: hasTop ? ownT : ownN, allow: hasTop ? allowT : allowN };
  },

  /**
   * 消费 Life 写出的终态回执（receipts/*.json + 旧 failed/*.json 兼容）。
   * 严格三键（pendingId + stayKey + changeVersion）隔离；旧票仅隔离该文件，绝不消耗当前票号/handled；
   * applied 先校验总分/两账户/逐夜净额，任何异常不补扣、不应用、保留回执待核查；persist 成功后才归档。
   */
  async reconcileFailedPendingTickets(activeStay?: { roomTypeId?: string }): Promise<{ processed: number; rolledBackRoomTypeId?: string; tickets: { id: string; reason: string; itemName?: string }[] }> {
    const locs = readTerminalReceipts(this.opts.dataDir);
    const tickets: { id: string; reason: string; itemName?: string }[] = [];
    let rolledBackRoomTypeId: string | undefined;
    if (!locs.length) {
      this._ensurePendingChargeTickets();
      this.ensureLeaveRefunds();
      this.ensurePendingSettleNights();
      return { processed: 0, tickets };
    }

    const groups = new Map<string, LocatedReceipt[]>();
    for (const loc of locs) {
      const pid = String(loc.receipt.pendingId || loc.file.replace(/\.json$/, ''));
      if (!pid) continue;
      const arr = groups.get(pid);
      if (arr) arr.push(loc);
      else groups.set(pid, [loc]);
    }
    const archiveLoc = (loc: LocatedReceipt): void => {
      archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
    };

    for (const [pid, group] of groups) {
      /*
       * 单 41：交通票/租车票（lp-tr-*）由在途撤改状态机自己收口。
       * 住宿对账器（含旧 failed 分支）必须在写 handled 或归档之前整类跳过，
       * 否则一张车票回执会被当作 unknown failed 票吞掉、永久丢失退款凭据。
       */
      if (isTransportPendingId(pid)) continue;
      if (this.isPendingReceiptHandled(pid)) {
        for (const l of group) archiveLoc(l);
        continue;
      }
      const ledger = this.st.lodging;
      const pending = ledger?.pendingLodgingChange && ledger.pendingLodgingChange.pendingId === pid
        ? ledger.pendingLodgingChange
        : null;
      let nightDateKey: string | null = null;
      let nightPc: { amount: number; dateKey: string; changeVersion: number } | null = null;
      if (ledger && !pending) {
        for (const [dk, n] of Object.entries(ledger.stayNights ?? {})) {
          const pc = n?.pendingCharges?.[pid];
          if (pc) { nightDateKey = dk; nightPc = pc; break; }
          if ((n?.pendingChargeIds ?? []).includes(pid)) { nightDateKey = dk; break; }
        }
      }
      const hasCurrentRef = Boolean(pending || nightDateKey);

      const findMatching = (): LocatedReceipt | null => {
        if (pending) {
          return group.find((l) => this._receiptKeyMatches(l.receipt.stayKey, pending.stayKey, l.receipt.changeVersion, pending.changeVersion))
            ?? null;
        }
        if (nightDateKey && nightPc) {
          return group.find((l) => l.source === 'receipts'
            && this._receiptKeyMatches(l.receipt.stayKey, ledger?.stayKey, l.receipt.changeVersion, nightPc!.changeVersion))
            ?? group.find((l) => this._receiptKeyMatches(l.receipt.stayKey, ledger?.stayKey, l.receipt.changeVersion, nightPc!.changeVersion))
            ?? null;
        }
        return null;
      };

      if (hasCurrentRef) {
        if (!pending && nightDateKey && !nightPc) {
          // 逐夜在途票号存在但缺原版本记录：旧/坏回执仅隔离，不确认不消耗票号。
          for (const l of group) archiveLoc(l);
          continue;
        }
        const matched = findMatching();
        if (!matched) {
          // 旧 stayKey/旧 changeVersion/缺键回执：只隔离文件，不写 handled、不动当前挂起/账本。
          for (const l of group) archiveLoc(l);
          continue;
        }
        const extras = group.filter((l) => l !== matched);
        const ok = pending
          ? await this.applyPendingChangeReceipt(matched)
          : await this.applyNightChargeReceipt(matched, nightDateKey!, ledger!);
        if (ok) {
          for (const l of extras) archiveLoc(l);
        } else {
          // 校验异常/persist 失败：保留匹配回执待核查/重试，仅隔离同组旧/错键副本。
          for (const l of extras) archiveLoc(l);
        }
        continue;
      }

      // 离店/换城保留账本：挂在 preservedStayLedgers 的待处理账本仍按三键消费回执。
      const preservedMap = this.st.preservedStayLedgers ?? {};
      let preservedKey: string | null = null;
      for (const [key, pl] of Object.entries(preservedMap)) {
        if (pl?.pendingLodgingChange?.pendingId === pid) { preservedKey = key; break; }
      }
      if (preservedKey) {
        const pl = preservedMap[preservedKey]!;
        const pp = pl.pendingLodgingChange!;
        const matched = group.find((l) => this._receiptKeyMatches(l.receipt.stayKey, pp.stayKey, l.receipt.changeVersion, pp.changeVersion)) ?? null;
        if (!matched) {
          for (const l of group) archiveLoc(l);
          continue;
        }
        const extras = group.filter((l) => l !== matched);
        const ok = await this.applyPreservedChangeReceipt(matched, preservedKey, pl, pp);
        if (ok) for (const l of extras) archiveLoc(l);
        else for (const l of extras) archiveLoc(l);
        continue;
      }

      // 单 37 复验返修：保留账本里的在途逐夜扣费（pendingCharges）同样按三键（pid + stayKey + changeVersion）消费。
      let preservedNight: { key: string; ledger: StayLodging; dateKey: string } | null = null;
      let preservedNightMissingPc = false;
      for (const [key, pl] of Object.entries(preservedMap)) {
        if (!pl) continue;
        for (const [dk, n] of Object.entries(pl.stayNights ?? {})) {
          if (n?.pendingCharges?.[pid]) {
            preservedNight = { key, ledger: pl, dateKey: dk };
            break;
          }
          if ((n?.pendingChargeIds ?? []).includes(pid)) preservedNightMissingPc = true;
        }
        if (preservedNight) break;
      }
      if (preservedNight) {
        const { key: pKey, ledger: pl, dateKey } = preservedNight;
        const pc = pl.stayNights![dateKey]!.pendingCharges![pid]!;
        const matched = group.find((l) => l.source === 'receipts'
          && this._receiptKeyMatches(l.receipt.stayKey, pl.stayKey, l.receipt.changeVersion, pc.changeVersion))
          ?? group.find((l) => this._receiptKeyMatches(l.receipt.stayKey, pl.stayKey, l.receipt.changeVersion, pc.changeVersion))
          ?? null;
        if (!matched) {
          // 旧 stayKey / 旧 changeVersion / 缺键回执：只隔离文件，不写 handled、不动保留账本。
          for (const l of group) archiveLoc(l);
          continue;
        }
        const extras = group.filter((l) => l !== matched);
        await this.applyPreservedNightChargeReceipt(matched, pKey, pl, dateKey);
        for (const l of extras) archiveLoc(l);
        continue;
      }
      if (preservedNightMissingPc) {
        for (const l of group) archiveLoc(l);
        continue;
      }

      // 当前住宿账本无该 pendingId 引用：旧 failed 单写按既有兼容行为（通知一次）；明确回执仅隔离清理。
      const primary = group.find((l) => l.source === 'receipts') ?? group[0]!;
      if (primary.source === 'failed') {
        let raw: Record<string, unknown> = {};
        try { raw = JSON.parse(readFileSync(primary.filePath, 'utf8')) as Record<string, unknown>; } catch { /* ignore */ }
        const id = typeof raw.id === 'string' && raw.id ? raw.id : primary.receipt.pendingId;
        const reason = typeof raw.failedReason === 'string' ? raw.failedReason : (primary.receipt.reason || '扣款未成');
        const itemName = typeof raw.itemName === 'string' ? raw.itemName : (typeof raw.note === 'string' ? raw.note : undefined);
        const rb = typeof raw.rollbackRoomTypeId === 'string' && raw.rollbackRoomTypeId ? raw.rollbackRoomTypeId : undefined;
        const oldState = this.st;
        this.markPendingReceiptHandled(pid);
        if (!this.persist()) {
          this.st = oldState;
          continue;
        }
        if (rb && activeStay) {
          activeStay.roomTypeId = rb;
          rolledBackRoomTypeId = rb;
        }
        tickets.push({ id, reason, ...(itemName ? { itemName } : {}) });
        await this.push(
          'journey.road',
          `pending-failed-${id}`,
          `刚才那笔「${itemName || id}」未能从生活账本完成扣款（${reason}），旅途状态已自动撤回处理。`,
          'flush',
        );
        for (const l of group) archiveLoc(l);
        continue;
      }
      const oldState = this.st;
      this.markPendingReceiptHandled(pid);
      if (this.persist()) {
        for (const l of group) archiveLoc(l);
      } else {
        this.st = oldState;
      }
    }
    this._ensurePendingChargeTickets();
    this.ensureLeaveRefunds();
    this.ensurePendingSettleNights();
    return {
      processed: tickets.length,
      ...(rolledBackRoomTypeId ? { rolledBackRoomTypeId } : {}),
      tickets,
    };
  },

  async applyPendingChangeReceipt(loc: LocatedReceipt): Promise<boolean> {
    const rc = loc.receipt;
    const ledger = this.st.lodging;
    const pending = ledger?.pendingLodgingChange;
    if (!ledger || !pending || pending.pendingId !== rc.pendingId) return false;
    // 严格三键校验（pendingId + stayKey + changeVersion），任一缺失/不符不应用、不消耗。
    if (!this._receiptKeyMatches(rc.stayKey, pending.stayKey, rc.changeVersion, pending.changeVersion)) return false;
    const oldState = this.st;
    const oldPlan = this.plan;
    const currentTrip = this.cfg.moneyEnabled && this._isCurrentTripLedger(ledger);
    let nextLodging: StayLodging;
    let nextSpent = this.st.spent;
    let nextPledge = this.st.pledge;
    let rebuiltPlanLodging: Lodging | null = null;

    if (rc.status === 'applied') {
      const validated = this.validatePendingChangeReceipt(rc, pending, ledger);
      if (!validated.ok) {
        this.log?.warn?.(`换房回执校验未通过（${validated.reason}），不应用、不补扣、留待核查：${rc.pendingId}`);
        return false;
      }
      const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
      for (const dk of validated.keys ?? []) {
        const n = nights[dk];
        const pd = n?.pendingDelta;
        if (!n || !pd || pd.pendingId !== pending.pendingId) continue;
        const amount = Math.abs(Math.round(Number(pd.delta) || 0));
        if (pending.kind === 'travel_basic') {
          nights[dk] = {
            ...n,
            confirmedPaidAmount: n.confirmedPaidAmount + amount,
            confirmedPendingIds: n.confirmedPendingIds.includes(pending.pendingId)
              ? n.confirmedPendingIds
              : [...n.confirmedPendingIds, pending.pendingId],
            pendingDelta: null,
            roomTypeId: pd.targetRoomTypeId,
            price: pd.targetPrice,
          };
        } else {
          nights[dk] = {
            ...n,
            refundedAmount: n.refundedAmount + amount,
            pendingDelta: null,
            roomTypeId: pd.targetRoomTypeId,
            price: pd.targetPrice,
          };
        }
      }
      // 单 37 后续返修：终态回执落地即落定待结消费日（已住夜 consumed=true，保留已应用价格/已付调整）。
      const pendingConsume = ledger.pendingConsumeDateKeys ?? [];
      const { pendingConsumeDateKeys: _pcA, ...ledgerNoPc } = ledger;
      const appliedNights = pendingConsume.length
        ? { ...nights }
        : nights;
      let flushedNights = appliedNights;
      for (const dk of pendingConsume) {
        const cur = flushedNights[dk];
        if (cur && cur.consumed !== true) flushedNights = { ...flushedNights, [dk]: { ...cur, consumed: true } };
      }
      flushedNights = this._stripNightBaseBasis(flushedNights);
      nextLodging = { ...ledgerNoPc, stayNights: flushedNights, pendingLodgingChange: null };
    } else {
      // rejected：仅撤本票差额（保留期间后续支出/逐夜变化），完整恢复该票之前房型/plan/pledge 投影。
      const rs = pending.rollbackSnapshot;
      const oldLodging = rs.lodging ? clone(rs.lodging) : null;
      const restoredValue = {
        ...(oldLodging?.value ?? ledger.value),
        ...(pending.fromLodging as Record<string, unknown>),
      } as StayLodging['value'];
      const currentNights = ledger.stayNights ?? {};
      const snapshotNights = rs.stayNights ?? {};
      const mergedNights: Record<string, StayNightRecord> = { ...currentNights };
      const restoredRt = roomTypeOf(restoredValue).id;
      const restoredPrice = Number.isFinite(Number(restoredValue.price)) ? Math.max(0, Math.round(Number(restoredValue.price))) : null;
      for (const [dk, curN] of Object.entries(currentNights)) {
        const oldN = snapshotNights[dk];
        const pd = curN.pendingDelta;
        const affected = pd?.pendingId === pending.pendingId;
        if (!oldN) {
          // 单 37 续验二轮：换房期间懒建的新夜（快照中不存在）rejected 时也必须恢复换房前有效价/房型（400），
          // 已按新价独立收款或另有他票 pendingDelta 的夜保留；已住 consumed 等事实保留。
          // 仅恢复带「在途懒建夜」依据的夜；换房后其它新增/手动夜（无依据字段）保持原样（R5）。
          if (curN.basePriceBeforePending !== undefined || curN.baseRoomTypeBeforePending !== undefined) {
            mergedNights[dk] = {
              ...curN,
              price: curN.basePriceBeforePending !== undefined
                ? curN.basePriceBeforePending
                : (restoredPrice ?? curN.price),
              roomTypeId: curN.baseRoomTypeBeforePending ?? restoredRt,
              pendingDelta: affected ? null : curN.pendingDelta,
            };
          }
          continue;
        }
        mergedNights[dk] = {
          ...curN,
          roomTypeId: oldN.roomTypeId,
          price: oldN.price,
          pendingDelta: affected ? null : curN.pendingDelta,
        };
      }
      for (const [dk, oldN] of Object.entries(snapshotNights)) {
        if (!mergedNights[dk]) mergedNights[dk] = clone(oldN);
      }
      // 单 37 后续返修：rejected 回滚也保留已住事实（待结消费日最终标 consumed=true，不可回退成未消费）。
      const pendingConsumeR = ledger.pendingConsumeDateKeys ?? [];
      for (const dk of pendingConsumeR) {
        const cur = mergedNights[dk];
        if (cur && cur.consumed !== true) mergedNights[dk] = { ...cur, consumed: true };
      }
      const finalMergedNights = this._stripNightBaseBasis(mergedNights);
      const { pendingConsumeDateKeys: _pcR, ...ledgerNoPcR } = ledger;
      nextLodging = {
        ...ledgerNoPcR,
        stayNights: finalMergedNights,
        pendingLodgingChange: null,
        value: restoredValue,
      };
      nextSpent = currentTrip && this.st.phase !== 'home'
        ? Math.max(0, Math.round((this.st.spent ?? 0) - Number(pending.delta || 0)))
        : this.st.spent;
      if (rs.hadPledge && this.st.pledge) {
        nextPledge = { ...this.st.pledge, roomTypeId: rs.pledgeRoomTypeId ?? roomTypeOf(restoredValue).id };
      }
    }

    // 单 37 复验返修：已离店账本（归家/换城途中）在上一笔在途终态落地后，
    // 若仍有未消费预付夜净付 > 0，立即基于最新 confirmedPendingIds 补发离店退差票。
    const isLeft = Boolean(nextLodging.leftAtMs) || nextLodging.needsLeaveRefund === true
      || this.st.phase !== 'staying';
    let preparedLodging: StayLodging = nextLodging;
    if (rc.status !== 'applied' && this._isLeaveRefundPending(pending)) {
      // 单 37 复验返修：离店退差被拒计数；永久错或达上限即终止重发，避免无限发票/回执膨胀。
      const attempts = Number(nextLodging.leaveRefundAttempts ?? ledger.leaveRefundAttempts ?? 0) + 1;
      const reasonText = this._leaveRefundRejectReason(rc);
      const terminate = attempts >= LEAVE_REFUND_MAX_ATTEMPTS || this._isPermanentLeaveRefundError(reasonText);
      preparedLodging = {
        ...nextLodging,
        leaveRefundAttempts: attempts,
        ...(terminate ? { needsLeaveRefund: false } : {}),
      };
      if (terminate) {
        this.log?.warn?.(`离店退差票被拒（${reasonText || 'UNKNOWN'}），已终止重试（第 ${attempts} 次）：${rc.pendingId}`);
      }
    }
    // 单 37 终验返修 P0：退款到账（leave-refund applied）是欠额休眠态的唯一唤醒触发；
    // 只按退款终态触发，不按巡检拍数触发，资金未变的巡检不会复活欠额。
    if (rc.status === 'applied' && this._isLeaveRefundPending(pending)) {
      const woke = this._wakeAwaitingRefundSettleNights(preparedLodging);
      if (woke !== preparedLodging) { preparedLodging = woke; nextLodging = woke; }
    }
    // 单 37 续验返修：终态落地后先按最终有效价格补结已住未结清夜（正差额出 lp-night 票 / 本地入账）；
    // 有补结在途票时 settleLeftLedger 视账本仍在途，离店退差顺延到补款回执后再结，避免已住夜被当未住。
    const prePendingSettleLodging = preparedLodging;
    const prePendingSettleSpent = nextSpent;
    const pendingSettle = this._settlePendingSettleLedger(preparedLodging);
    if (pendingSettle.changed) {
      preparedLodging = pendingSettle.ledger;
      // 必须同步进 nextLodging（非离店路径下方直接以 nextLodging 落盘），否则 pendingCharges 未持久化会被巡检再发一次票。
      nextLodging = pendingSettle.ledger;
      // 仅当仍属当前同一 trip 才调整当前 spent；归家后/spent 已清零不再污染。
      if (pendingSettle.spentDelta > 0 && currentTrip && this.st.phase !== 'home') {
        nextSpent = Math.max(0, Math.round((nextSpent ?? 0) + pendingSettle.spentDelta));
      }
    }
    let leaveTicket: PendingTicket | null = null;
    let leaveRefundTotal = 0;
    let preLeaveLodging = preparedLodging;
    let preLeaveSpent = nextSpent;
    if (isLeft) {
      const markedLeft: StayLodging = {
        ...preparedLodging,
        leftAtMs: Number.isFinite(Number(preparedLodging.leftAtMs)) && Number(preparedLodging.leftAtMs) > 0
          ? Number(preparedLodging.leftAtMs)
          : this.realNow().getTime(),
        ...(preparedLodging.needsLeaveRefund === false ? { needsLeaveRefund: false } : { needsLeaveRefund: true }),
      };
      const settled = this.settleLeftLedger(markedLeft);
      preLeaveLodging = markedLeft;
      preLeaveSpent = nextSpent;
      nextLodging = settled.ledger;
      leaveTicket = settled.ticket ?? null;
      leaveRefundTotal = settled.totalRefund ?? 0;
      if (leaveRefundTotal > 0 && currentTrip && this.st.phase !== 'home') {
        nextSpent = Math.max(0, Math.round((nextSpent ?? 0) - leaveRefundTotal));
      }
    }

    if (rc.status !== 'applied') {
      // rejected：保留原有在住换房回滚时重建 plan 的行为
      const rs = pending.rollbackSnapshot;
      const here = this.cityOrNull(this.st.hereId);
      if (here && this.st.phase === 'staying' && rs.planLodging) {
        const prevSuppress = (this as any)._suppressPersist;
        (this as any)._suppressPersist = true;
        try {
          await this.rebuildPlan(this.worldNow(), 'full', 0, here, rs.planLodging as unknown as Lodging);
        } catch { /* 重建失败也要还原剩余字段 */ } finally {
          (this as any)._suppressPersist = prevSuppress;
        }
      }
      if (this.plan && rs.planLodging) {
        rebuiltPlanLodging = rs.planLodging as unknown as Lodging;
      }
    }
    if (rc.status === 'applied') {
      this.st = { ...this.st, lodging: nextLodging, ...(nextSpent !== this.st.spent ? { spent: nextSpent } : {}) };
    } else {
      this.st = {
        ...this.st,
        lodging: nextLodging,
        spent: nextSpent,
        ...(nextPledge !== this.st.pledge ? { pledge: nextPledge } : {}),
      };
      if (this.plan && rebuiltPlanLodging) {
        this.plan = { ...this.plan, lodging: { ...(rebuiltPlanLodging as unknown as Lodging) } };
      }
      this.st = { ...this.st, lodging: nextLodging };
    }
    this.markPendingReceiptHandled(rc.pendingId);
    if (!this.persist()) {
      this.st = oldState;
      this.plan = oldPlan;
      return false;
    }
    if (pendingSettle.tickets.length && !this._writePendingSettleTickets(pendingSettle.tickets)) {
      // 补结票据未递出：撤掉本次补结占位与 spent 增量，保留 pendingSettleNights 待巡检/重启重试（终态结果不回滚）。
      this.st = { ...this.st, lodging: prePendingSettleLodging, spent: prePendingSettleSpent };
      this.persist();
    }
    if (leaveTicket) {
      try {
        writePendingTicket(this.opts.dataDir, leaveTicket);
      } catch (e) {
        // 落地结果不回滚；撤掉尚未递出的离店退差 pending，保留左店待巡检重新补发。
        this.st = { ...this.st, lodging: preLeaveLodging, spent: preLeaveSpent };
        this.persist();
        this.log?.warn?.(`离店退差票据写入失败（将重试）：${e instanceof Error ? e.message : String(e)}`);
      }
    }
    archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
    return true;
  },

  /** 消费已离店/换城后保留账本的终态回执（不动当前住宿/plan/pledge/spent）。 */
  async applyPreservedChangeReceipt(loc: LocatedReceipt, stayKey: string, ledger: StayLodging, pending: PendingLodgingChange): Promise<boolean> {
    const rc = loc.receipt;
    if (!this._receiptKeyMatches(rc.stayKey, pending.stayKey, rc.changeVersion, pending.changeVersion)) return false;
    const oldState = this.st;
    const preserved = { ...(this.st.preservedStayLedgers ?? {}) };
    const leftAtMs = Number.isFinite(Number(ledger.leftAtMs)) && Number(ledger.leftAtMs) > 0
      ? Number(ledger.leftAtMs)
      : this.realNow().getTime();
    const sameTrip = this.cfg.moneyEnabled && this._isCurrentTripLedger(ledger, true);
    let updated: StayLodging;
    if (rc.status === 'applied') {
      const validated = this.validatePendingChangeReceipt(rc, pending, ledger);
      if (!validated.ok) {
        this.log?.warn?.(`离店保留账本回执校验未通过（${validated.reason}），留待核查：${rc.pendingId}`);
        return false;
      }
      const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
      for (const dk of validated.keys ?? []) {
        const n = nights[dk];
        const pd = n?.pendingDelta;
        if (!n || !pd || pd.pendingId !== pending.pendingId) continue;
        const amount = Math.abs(Math.round(Number(pd.delta) || 0));
        if (pending.kind === 'travel_basic') {
          nights[dk] = {
            ...n,
            confirmedPaidAmount: n.confirmedPaidAmount + amount,
            confirmedPendingIds: n.confirmedPendingIds.includes(pending.pendingId)
              ? n.confirmedPendingIds
              : [...n.confirmedPendingIds, pending.pendingId],
            pendingDelta: null,
            roomTypeId: pd.targetRoomTypeId,
            price: pd.targetPrice,
          };
        } else {
          nights[dk] = {
            ...n,
            refundedAmount: n.refundedAmount + amount,
            pendingDelta: null,
            roomTypeId: pd.targetRoomTypeId,
            price: pd.targetPrice,
          };
        }
      }
      // 单 37 后续返修：保留账本终态落地同样落定待结消费日。
      const pendingConsumeP = ledger.pendingConsumeDateKeys ?? [];
      for (const dk of pendingConsumeP) {
        const cur = nights[dk];
        if (cur && cur.consumed !== true) nights[dk] = { ...cur, consumed: true };
      }
      const clearedNights = this._stripNightBaseBasis(nights);
      const { pendingConsumeDateKeys: _pcPA, ...ledgerNoPcPA } = ledger;
      updated = { ...ledgerNoPcPA, stayNights: clearedNights, pendingLodgingChange: null };
    } else {
      // rejected：保留账本内按本票差额回滚 value/pendingDelta。
      const rs = pending.rollbackSnapshot;
      const restoredValue = {
        ...(rs.lodging?.value ?? ledger.value),
        ...(pending.fromLodging as Record<string, unknown>),
      } as StayLodging['value'];
      const currentNights = ledger.stayNights ?? {};
      const snapshotNights = rs.stayNights ?? {};
      const mergedNights: Record<string, StayNightRecord> = { ...currentNights };
      const restoredRt = roomTypeOf(restoredValue).id;
      const restoredPrice = Number.isFinite(Number(restoredValue.price)) ? Math.max(0, Math.round(Number(restoredValue.price))) : null;
      for (const [dk, curN] of Object.entries(currentNights)) {
        const oldN = snapshotNights[dk];
        const affected = curN.pendingDelta?.pendingId === pending.pendingId;
        if (!oldN) {
          // 单 37 续验二轮：保留账本里换房期间懒建的新夜同样恢复换房前有效价/房型。
          // 仅恢复带「在途懒建夜」依据的夜；换房后其它新增/手动夜（无依据字段）保持原样（R5）。
          if (curN.basePriceBeforePending !== undefined || curN.baseRoomTypeBeforePending !== undefined) {
            mergedNights[dk] = {
              ...curN,
              price: curN.basePriceBeforePending !== undefined
                ? curN.basePriceBeforePending
                : (restoredPrice ?? curN.price),
              roomTypeId: curN.baseRoomTypeBeforePending ?? restoredRt,
              pendingDelta: affected ? null : curN.pendingDelta,
            };
          }
          continue;
        }
        mergedNights[dk] = {
          ...curN,
          roomTypeId: oldN.roomTypeId,
          price: oldN.price,
          pendingDelta: affected ? null : curN.pendingDelta,
        };
      }
      // 单 37 后续返修：rejected 保留已住事实（待结消费日最终标 consumed=true）。
      for (const dk of ledger.pendingConsumeDateKeys ?? []) {
        const cur = mergedNights[dk];
        if (cur && cur.consumed !== true) mergedNights[dk] = { ...cur, consumed: true };
      }
      const finalMergedNights = this._stripNightBaseBasis(mergedNights);
      const { pendingConsumeDateKeys: _pcPR, ...ledgerNoPcPR } = ledger;
      updated = {
        ...ledgerNoPcPR,
        stayNights: finalMergedNights,
        pendingLodgingChange: null,
        value: restoredValue,
      };
    }
    // 单 37 复验返修：离店退差被拒计数；永久错或达上限即终止重发并清理保留项（绝不再发新票）。
    let prepared: StayLodging = updated;
    if (rc.status !== 'applied' && this._isLeaveRefundPending(pending)) {
      const attempts = Number(updated.leaveRefundAttempts ?? ledger.leaveRefundAttempts ?? 0) + 1;
      const reasonText = this._leaveRefundRejectReason(rc);
      const terminate = attempts >= LEAVE_REFUND_MAX_ATTEMPTS || this._isPermanentLeaveRefundError(reasonText);
      prepared = {
        ...updated,
        leaveRefundAttempts: attempts,
        ...(terminate ? { needsLeaveRefund: false } : {}),
      };
      if (terminate) {
        this.log?.warn?.(`保留账本离店退差票被拒（${reasonText || 'UNKNOWN'}），已终止重试（第 ${attempts} 次）：${rc.pendingId}`);
      }
    }
    // 单 37 终验返修 P0：跨城保留账本同样只在退款到账终态唤醒休眠欠额，巡检不复活。
    if (rc.status === 'applied' && this._isLeaveRefundPending(pending)) {
      prepared = this._wakeAwaitingRefundSettleNights(prepared);
    }
    // 单 37 续验返修：保留账本终态落地后同样先补结已住未结清夜的欠额（终态有效价）。
    const prePendingSettlePreserved = prepared;
    const pendingSettle = this._settlePendingSettleLedger(prepared);
    if (pendingSettle.changed) prepared = pendingSettle.ledger;
    // 单 37 复验返修：保留账本已离店；上一笔在途落地后立即补发未住夜退差，
    // 仅当未消费预付夜净付全归 0 且无在途票据时才清理 preserved[stayKey]。
    const marked: StayLodging = {
      ...prepared,
      leftAtMs,
      ...(prepared.needsLeaveRefund === false ? { needsLeaveRefund: false } : { needsLeaveRefund: true }),
    };
    const settled = this.settleLeftLedger(marked);
    const nextLedger = settled.ledger;
    const leaveTicket = settled.ticket ?? null;
    if (!settled.ticket && settled.settled && nextLedger.needsLeaveRefund === false
      && (nextLedger.pendingSettleNights?.length ?? 0) === 0) {
      delete preserved[stayKey];
    } else {
      preserved[stayKey] = nextLedger;
    }
    // 单 37 续验二轮：保留账本同趟差额按原 tripId 归并到当前 trip spent（不同趟/已归家不污染）。
    let computedSpent = oldState.spent;
    if (sameTrip) {
      if (rc.status !== 'applied') computedSpent = Math.max(0, Math.round(computedSpent - Number(pending.delta || 0)));
      if (pendingSettle.changed) computedSpent = Math.max(0, Math.round(computedSpent + pendingSettle.spentDelta));
      if (leaveTicket && (settled.totalRefund ?? 0) > 0) computedSpent = Math.max(0, Math.round(computedSpent - (settled.totalRefund ?? 0)));
    }
    this.st = { ...this.st, preservedStayLedgers: preserved, ...(sameTrip ? { spent: computedSpent } : {}) };
    this.markPendingReceiptHandled(rc.pendingId);
    if (!this.persist()) { this.st = oldState; return false; }
    if (pendingSettle.tickets.length && !this._writePendingSettleTickets(pendingSettle.tickets)) {
      const retryPreserved = { ...(this.st.preservedStayLedgers ?? {}) };
      retryPreserved[stayKey] = {
        ...prePendingSettlePreserved,
        leftAtMs,
        ...(prePendingSettlePreserved.needsLeaveRefund === false ? { needsLeaveRefund: false } : { needsLeaveRefund: true }),
      };
      const rollbackSpent = sameTrip
        ? Math.max(0, Math.round(computedSpent - pendingSettle.spentDelta + (leaveTicket ? (settled.totalRefund ?? 0) : 0)))
        : computedSpent;
      this.st = { ...this.st, preservedStayLedgers: retryPreserved, ...(sameTrip ? { spent: rollbackSpent } : {}) };
      this.persist();
    }
    if (leaveTicket) {
      try {
        writePendingTicket(this.opts.dataDir, leaveTicket);
      } catch (e) {
        this.log?.warn?.(`保留账本离店退差票据写入失败（将重试）：${e instanceof Error ? e.message : String(e)}`);
        const retryPreserved = { ...(this.st.preservedStayLedgers ?? {}) };
        delete retryPreserved[stayKey];
        if (!settled.settled || marked.needsLeaveRefund !== false) retryPreserved[stayKey] = marked;
        const rollbackSpent = sameTrip
          ? Math.max(0, Math.round(computedSpent + (settled.totalRefund ?? 0)))
          : computedSpent;
        this.st = { ...this.st, preservedStayLedgers: retryPreserved, ...(sameTrip ? { spent: rollbackSpent } : {}) };
        this.persist();
      }
    }
    archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
    return true;
  },

  /** 单 37 复验返修：消费保留账本里在途逐夜扣费（pendingCharges）终态回执，三键核对后更新保留账本。 */
  async applyPreservedNightChargeReceipt(loc: LocatedReceipt, stayKey: string, ledger: StayLodging, dateKey: string): Promise<boolean> {
    const rc = loc.receipt;
    const rec = ledger.stayNights?.[dateKey];
    if (!rec) return false;
    const pc = rec.pendingCharges?.[rc.pendingId];
    if (!pc) return false;
    if (!this._receiptKeyMatches(rc.stayKey, ledger.stayKey, rc.changeVersion, pc.changeVersion)) return false;
    const oldState = this.st;
    let paidAmount = pc.amount;
    if (rc.status === 'applied') {
      const v = this.validateNightChargeReceipt(rc, pc, dateKey);
      if (!v.ok) {
        this.log?.warn?.(`保留账本逐夜回执校验未通过（${v.reason}），不确认、不补扣、留待核查：${rc.pendingId}`);
        return false;
      }
      paidAmount = v.amount ?? pc.amount;
    }
    const sameTrip = this.cfg.moneyEnabled && this._isCurrentTripLedger(ledger, true);
    const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
    const nextIds = (rec.pendingChargeIds ?? []).filter((x) => x !== rc.pendingId);
    const nextCharges = { ...(rec.pendingCharges ?? {}) };
    delete nextCharges[rc.pendingId];
    if (rc.status === 'applied') {
      nights[dateKey] = {
        ...rec,
        confirmedPaidAmount: rec.confirmedPaidAmount + paidAmount,
        confirmedPendingIds: rec.confirmedPendingIds.includes(rc.pendingId)
          ? rec.confirmedPendingIds
          : [...rec.confirmedPendingIds, rc.pendingId],
        ...(nextIds.length ? { pendingChargeIds: nextIds } : { pendingChargeIds: undefined }),
        ...(Object.keys(nextCharges).length ? { pendingCharges: nextCharges } : { pendingCharges: undefined }),
      };
    } else {
      nights[dateKey] = {
        ...rec,
        ...(nextIds.length ? { pendingChargeIds: nextIds } : { pendingChargeIds: undefined }),
        ...(Object.keys(nextCharges).length ? { pendingCharges: nextCharges } : { pendingCharges: undefined }),
      };
    }
    let nextLedger: StayLodging = { ...ledger, stayNights: nights };
    if (rc.status !== 'applied') {
      const retries = this._queuePendingSettleRetryAfterReject(nextLedger, dateKey, pc, rc as any);
      if (retries) nextLedger = { ...nextLedger, pendingSettleNights: retries };
    }
    const preserved = { ...(this.st.preservedStayLedgers ?? {}) };
    preserved[stayKey] = nextLedger;
    const spentAfter = rc.status === 'applied' || paidAmount <= 0 || !sameTrip
      ? this.st.spent
      : Math.max(0, Math.round((this.st.spent ?? 0) - paidAmount));
    this.st = {
      ...this.st,
      spent: spentAfter,
      preservedStayLedgers: preserved,
    };
    this.markPendingReceiptHandled(rc.pendingId);
    if (!this.persist()) {
      this.st = oldState;
      return false;
    }
    archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
    return true;
  },

  /** 单 37 复验返修：账本是否仍有在途待结（挂起换房/逐夜补差/在途扣费）。 */
  _ledgerHasInFlight(ledger: StayLodging): boolean {
    if (ledger.pendingLodgingChange) return true;
    // 注：pendingSettleNights 是「已住未结清欠额」而非阻断未住夜退差的在途票据：
    // 补款被拒后必须允许未住夜退款继续到账以补足余额（P0-③）；保留账本清理另行要求待结清单为空。
    return Object.values(ledger.stayNights ?? {}).some((n) => Boolean(n && (
      n.pendingDelta
      || (n.pendingChargeIds?.length ?? 0) > 0
      || Object.keys(n.pendingCharges ?? {}).length > 0
    )));
  },

  /** 单 37 后续返修：该夜是否已住（consumed=true 或列在待结消费日；离店/退差一律不可退）。 */
  _isNightConsumed(ledger: StayLodging, dk: string, n: StayNightRecord | null | undefined): boolean {
    if (!n) return false;
    if (n.consumed === true) return true;
    return (ledger.pendingConsumeDateKeys ?? []).includes(dk);
  },

  /**
   * 单 37 后续返修：无在途后把待结消费日最终标 consumed=true 并清空 pendingConsumeDateKeys
   * （applied 已保留价格/已付调整；rejected 也保留已住事实不可回退成未消费）。
   */
  _flushPendingConsumeOnLedger(ledger: StayLodging): StayLodging {
    const keys = Array.isArray(ledger.pendingConsumeDateKeys)
      ? ledger.pendingConsumeDateKeys.filter((k) => typeof k === 'string' && k.length > 0)
      : [];
    if (!keys.length && ledger.pendingConsumeDateKeys === undefined) return ledger;
    const { pendingConsumeDateKeys: _drop, ...rest } = ledger;
    if (!keys.length) return rest;
    const nights: Record<string, StayNightRecord> = { ...(rest.stayNights ?? {}) };
    for (const dk of keys) {
      const n = nights[dk];
      if (n && n.consumed !== true) nights[dk] = { ...n, consumed: true };
      else if (!n) {
        nights[dk] = {
          roomTypeId: roomTypeOf(rest.value).id,
          price: Number(rest.value.price) || 0,
          confirmedPaidAmount: 0,
          confirmedPendingIds: [],
          refundedAmount: 0,
          pendingDelta: null,
          consumed: true,
        };
      }
    }
    return { ...rest, stayNights: nights };
  },

  /** 单 37 续验二轮：该账本是否属当前仍在进行的同一 trip（迟到补款/退差仅同趟调整当前 spent）。 */
  _isCurrentTripLedger(ledger: StayLodging, preserved = false): boolean {
    const curTrip = this.st.tripId;
    if (!curTrip) return false;
    if (this.st.phase === 'home') return false;
    if (ledger.tripId) return ledger.tripId === curTrip;
    // 旧档/测试夹具主账本无 tripId 时视同当前趟；保留账本必须显式同趟，避免污染新旅费。
    return !preserved;
  },

  /** 清掉终态落地后夜上的换房前依据字段。 */
  _stripNightBaseBasis(nights: Record<string, StayNightRecord>): Record<string, StayNightRecord> {
    let changed = false;
    const out: Record<string, StayNightRecord> = { ...nights };
    for (const [dk, n] of Object.entries(nights)) {
      if (n && (n.basePriceBeforePending !== undefined || n.baseRoomTypeBeforePending !== undefined)) {
        const { basePriceBeforePending: _bp, baseRoomTypeBeforePending: _brt, ...rest } = n;
        out[dk] = rest;
        changed = true;
      }
    }
    return changed ? out : nights;
  },

  /** 单 37 续验二轮：从持久化待发占位数据构造夜补款票（崩溃后按原 ID 幂等补写）。 */
  _buildNightChargeTicket(id: string, ledger: StayLodging, dateKey: string, rec: StayNightRecord, pc: PendingChargeRecord): PendingTicket {
    const rt = pc.roomTypeId ?? rec.roomTypeId ?? roomTypeOf(ledger.value).id;
    return {
      id,
      at: pc.at ?? this.realNow().toISOString(),
      source: 'journey',
      kind: 'travel_basic',
      amount: pc.amount,
      note: pc.note ?? `住宿 ${dateKey}（${ledger.value.kind}）`,
      stayKey: ledger.stayKey,
      changeVersion: pc.changeVersion,
      nightDateKeys: [dateKey],
      ...(pc.tripId ? { tripId: pc.tripId } : {}),
      rollbackRoomTypeId: rt,
    };
  },

  /**
   * 单 37 续验二轮：占位已持久化但票文件缺失（崩在 save 后写票前）时，按原 ID 补写票文件。
   * 幂等：不重复扣/不重复占 spent；已有终态回执待本轮消费时只等消费清理，不重发。
   */
  _ensurePendingChargeTickets(): void {
    const scan = (ledger: StayLodging | null | undefined): void => {
      if (!ledger) return;
      for (const [dk, rec] of Object.entries(ledger.stayNights ?? {})) {
        if (!rec) continue;
        for (const [pid, pc] of Object.entries(rec.pendingCharges ?? {})) {
          if (!pid || !pc) continue;
          if (this.isPendingReceiptHandled(pid)) continue;
          if (existsSync(join(this.opts.dataDir, 'life-pending', `${pid}.json`))) continue;
          const hasTerminal = existsSync(join(this.opts.dataDir, 'life-pending', 'receipts', `${pid}.json`))
            || existsSync(join(this.opts.dataDir, 'life-pending', 'failed', `${pid}.json`));
          if (hasTerminal) continue;
          try {
            writePendingTicket(this.opts.dataDir, this._buildNightChargeTicket(pid, ledger, pc.dateKey || dk, rec, pc));
            this.log?.info?.(`待发住宿票据缺失，按原 ID 幂等补写：${pid}`);
          } catch (e) {
            this.log?.warn?.(`待发住宿票据补写失败（将重试）：${pid} ${e instanceof Error ? e.message : String(e)}`);
          }
        }
      }
    };
    scan(this.st.lodging);
    for (const pl of Object.values(this.st.preservedStayLedgers ?? {})) scan(pl);
  },

  /**
   * 单 37 续验返修：终态后按最终有效价格（applied=targetPrice / rejected=回滚原价）逐夜补结
   * 在途跨零点已住未结夜的欠额：outstanding = max(0, due - (confirmedPaidAmount - refundedAmount) - 在途占款)。
   * 正差额仅发一次 lp-night-* 补款票（写 pendingCharges 幂等占位）或本地入账；纯计算，不写盘。
   */
  _settlePendingSettleLedger(ledger: StayLodging): { ledger: StayLodging; tickets: PendingTicket[]; spentDelta: number; changed: boolean } {
    const pendingList = ledger.pendingSettleNights ?? [];
    if (!pendingList.length) return { ledger, tickets: [], spentDelta: 0, changed: false };
    // 终态未落地（仍有挂起换房）不得按中间价结算
    if (ledger.pendingLodgingChange) return { ledger, tickets: [], spentDelta: 0, changed: false };
    const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
    const remaining: PendingSettleNight[] = [];
    const tickets: PendingTicket[] = [];
    let spentDelta = 0;
    let changed = false;
    const defaultRt = roomTypeOf(ledger.value).id;
    const hold = (this as any).__settleRetryHold as Set<string> | undefined;
    for (const item of pendingList) {
      const dk = typeof item?.dateKey === 'string' ? item.dateKey : '';
      const rec = dk ? nights[dk] : undefined;
      if (!dk || !rec) { changed = true; continue; }
      // 该夜自身补差仍未终态：继续等待
      if (rec.pendingDelta) { remaining.push(item); continue; }
      // 单 37 终验返修 P0：三次上限耗尽后转入休眠待退款态的欠额，资金未改善前只保留依据、不发票。
      if (item.awaitingRefund === true) { remaining.push(item); continue; }
      // 单 37 续验二轮：被拒当轮延后一拍，先让未住夜退款等其他财务事件落地，避免同拍反复重发吃满上限。
      const holdKey = `${ledger.stayKey}|${dk}`;
      if (hold?.has(holdKey)) { hold.delete(holdKey); remaining.push(item); continue; }
      if (!this.cfg.moneyEnabled) { changed = true; continue; }
      const due = Math.max(0, Math.round(Number(rec.price) || 0));
      const paidNet = (Number(rec.confirmedPaidAmount) || 0) - (Number(rec.refundedAmount) || 0);
      const inflight = Object.entries(rec.pendingCharges ?? {})
        .reduce((sum, [, pc]) => sum + Math.max(0, Math.round(Number(pc?.amount) || 0)), 0);
      const outstanding = Math.max(0, Math.round(due - paidNet - inflight));
      if (outstanding > 0) {
        const changeVersion = ledger.changeVersion ?? 0;
        if (this.shouldUseLifePending()) {
          const id = makePendingId(`lp-night-${dk}`, this.realNow().getTime());
          const at = this.realNow().toISOString();
          const note = `住宿 ${dk}（${ledger.value.kind}）`;
          const tripId = ledger.tripId ?? this.st.tripId ?? undefined;
          const roomTypeId = rec.roomTypeId ?? defaultRt;
          const ticket: PendingTicket = {
            id,
            at,
            source: 'journey',
            kind: 'travel_basic',
            amount: outstanding,
            note,
            stayKey: ledger.stayKey,
            changeVersion,
            nightDateKeys: [dk],
            ...(tripId ? { tripId } : {}),
            rollbackRoomTypeId: roomTypeId,
          };
          const meta: PendingChargeRecord = {
            amount: outstanding,
            dateKey: dk,
            changeVersion,
            note,
            at,
            ...(tripId ? { tripId } : {}),
            roomTypeId,
            settleDebt: true,
            settleRetryCount: Number(item.retryCount ?? 0) || 0,
            ...(item.pendingId ? { settlePendingId: item.pendingId } : {}),
          };
          nights[dk] = {
            ...rec,
            pendingChargeIds: [...(rec.pendingChargeIds ?? []), id],
            pendingCharges: {
              ...(rec.pendingCharges ?? {}),
              [id]: meta,
            },
          };
          tickets.push(ticket);
        } else {
          nights[dk] = {
            ...rec,
            confirmedPaidAmount: (Number(rec.confirmedPaidAmount) || 0) + outstanding,
            confirmedPendingIds: [...rec.confirmedPendingIds, `local-night:${dk}`],
          };
        }
        spentDelta += outstanding;
      }
      changed = true;
    }
    if (!changed && remaining.length === pendingList.length) return { ledger, tickets: [], spentDelta: 0, changed: false };
    const { pendingSettleNights: _old, ...rest } = ledger;
    return {
      ledger: {
        ...rest,
        stayNights: nights,
        ...(remaining.length ? { pendingSettleNights: remaining } : {}),
      },
      tickets,
      spentDelta,
      changed: true,
    };
  },

  /**
   * 单 37 续验二轮：已住待结补款被拒后的有界重试登记。
   * 仅当原票是补结欠款票（pc.settleDebt）且非永久拒因、未达上限时重新挂回 pendingSettleNights（新尝试 ID，原欠额关联）。
   * 单 37 终验返修 P0：三次上限耗尽但余额未改善、同宿仍有未住实付夜可退时，不丢弃欠额，
   * 改为挂起 awaitingRefund 休眠态（巡检不发票），等退款到账回执落地再预留一次新尝试。
   */
  _queuePendingSettleRetryAfterReject(ledger: StayLodging, dateKey: string, pc: PendingChargeRecord | undefined, rc: { pendingId: string } & Record<string, any>): PendingSettleNight[] | undefined {
    if (!pc?.settleDebt) return undefined;
    const failures = (Number(pc.settleRetryCount ?? 0) || 0) + 1;
    const reasonText = this._leaveRefundRejectReason(rc);
    const permanent = NIGHT_SETTLE_PERMANENT_CODES.some((code) => reasonText.includes(code));
    const cur = [...(ledger.pendingSettleNights ?? [])];
    const idx = cur.findIndex((x) => x?.dateKey === dateKey);
    if (permanent || failures >= PENDING_SETTLE_MAX_ATTEMPTS) {
      // 永久拒因无恢复路径，直接丢弃；仅「余额不足耗尽上限」才考虑挂起待退款。
      if (!permanent && this._remainingUnconsumedNights(ledger).length > 0) {
        const parked: PendingSettleNight = {
          dateKey,
          ...(pc.settlePendingId ? { pendingId: pc.settlePendingId } : {}),
          ...(pc.changeVersion !== undefined ? { changeVersion: pc.changeVersion } : {}),
          // 留一次余额恢复后的新尝试额度（唤醒后按 MAX-1 计，发一张票即达上限）。
          retryCount: PENDING_SETTLE_MAX_ATTEMPTS - 1,
          ...(reasonText ? { lastRejectReason: reasonText.slice(0, 120) } : {}),
          lastAttemptId: rc.pendingId,
          awaitingRefund: true,
        };
        if (idx >= 0) cur[idx] = parked; else cur.push(parked);
        this.log?.warn?.(`已住待结补款被拒且同宿仍有可退未住夜，欠额挂起待退款（第 ${failures} 次）：${rc.pendingId}`);
        // 休眠态不设延后一拍 hold：巡检/重启均不发票。
        this._clearSettleRetryHold(ledger.stayKey, dateKey);
        return cur;
      }
      this.log?.warn?.(`已住待结补款被拒（${reasonText || 'UNKNOWN'}），停止重试（第 ${failures} 次）：${rc.pendingId}`);
      return undefined;
    }
    const entry: PendingSettleNight = {
      dateKey,
      ...(pc.settlePendingId ? { pendingId: pc.settlePendingId } : {}),
      ...(pc.changeVersion !== undefined ? { changeVersion: pc.changeVersion } : {}),
      retryCount: failures,
      ...(reasonText ? { lastRejectReason: reasonText.slice(0, 120) } : {}),
      lastAttemptId: rc.pendingId,
    };
    if (idx >= 0) cur[idx] = entry; else cur.push(entry);
    const hold = ((this as any).__settleRetryHold ??= new Set<string>());
    hold.add(`${ledger.stayKey}|${dateKey}`);
    return cur;
  },

  /** 清掉某账本/夜的延后一拍标记，唤醒后能立即发唯一一张新票。 */
  _clearSettleRetryHold(stayKey: string, dateKey: string): void {
    (this as any).__settleRetryHold?.delete?.(`${stayKey}|${dateKey}`);
  },

  /**
   * 单 37 终验返修 P0：退款终态（leave-refund applied）落地后唤醒同宿休眠欠额。
   * 清掉 awaitingRefund 并保留 retryCount=MAX-1，使下一次巡检只补发一张新票即达上限；资金未变的巡检不会复活。
   * 纯计算，不写盘。
   */
  _wakeAwaitingRefundSettleNights(ledger: StayLodging): StayLodging {
    const list = ledger.pendingSettleNights ?? [];
    if (!list.some((x) => x?.awaitingRefund === true)) return ledger;
    const woken = list.map((x) => (x?.awaitingRefund === true
      ? { ...x, awaitingRefund: undefined, retryCount: PENDING_SETTLE_MAX_ATTEMPTS - 1 }
      : x));
    for (const x of woken) {
      if (x && typeof (x as PendingSettleNight).dateKey === 'string') {
        // 唤醒时清掉可能残留的 hold，避免新票再被延后一拍。
        this._clearSettleRetryHold(ledger.stayKey, (x as PendingSettleNight).dateKey);
      }
    }
    return { ...ledger, pendingSettleNights: woken as PendingSettleNight[] };
  },

  _writePendingSettleTickets(tickets: PendingTicket[]): boolean {
    for (let i = 0; i < tickets.length; i++) {
      try {
        writePendingTicket(this.opts.dataDir, tickets[i]!);
      } catch (e) {
        for (let j = 0; j < i; j++) removePendingTicket(this.opts.dataDir, tickets[j]!.id);
        this.log?.warn?.(`待结住宿补款票据写入失败（将重试）：${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    }
    return true;
  },

  /** 单 37 续验返修：巡检/启动重放时补结当前账本与保留账本里的待结夜（不重复扣/重复发票；按 tripId 归属 spent）。 */
  ensurePendingSettleNights(): void {
    const oldState = this.st;
    const cur = this.st.lodging;
    let nextLodging: StayLodging | null = null;
    let spentDelta = 0;
    const tickets: PendingTicket[] = [];
    let changed = false;
    if (cur && (cur.pendingSettleNights?.length ?? 0) > 0 && !cur.pendingLodgingChange) {
      const flushed = this._flushPendingConsumeOnLedger(cur);
      const ps = this._settlePendingSettleLedger(flushed);
      if (ps.changed || flushed !== cur) {
        nextLodging = ps.changed ? ps.ledger : flushed;
        if (ps.spentDelta > 0 && this._isCurrentTripLedger(flushed)) spentDelta += ps.spentDelta;
        tickets.push(...ps.tickets);
        changed = true;
      }
    }
    const preserved = this.st.preservedStayLedgers ?? {};
    const keys = Object.keys(preserved).sort();
    let nextPreserved: Record<string, StayLodging> | null = null;
    for (const key of keys) {
      const pl = preserved[key];
      if (!pl || (pl.pendingSettleNights?.length ?? 0) === 0 || pl.pendingLodgingChange) continue;
      const flushed = this._flushPendingConsumeOnLedger(pl);
      const ps = this._settlePendingSettleLedger(flushed);
      if (ps.changed || flushed !== pl) {
        (nextPreserved ??= { ...preserved })[key] = ps.changed ? ps.ledger : flushed;
        if (this._isCurrentTripLedger(flushed, true)) spentDelta += ps.spentDelta;
        tickets.push(...ps.tickets);
        changed = true;
      }
    }
    if (!changed) return;
    this.st = {
      ...this.st,
      ...(nextLodging ? { lodging: nextLodging } : {}),
      ...(spentDelta > 0 && this.cfg.moneyEnabled && this.st.phase !== 'home'
        ? { spent: Math.max(0, (this.st.spent ?? 0) + spentDelta) }
        : {}),
      ...(nextPreserved ? { preservedStayLedgers: nextPreserved } : {}),
    };
    if (!this.persist()) {
      this.st = oldState;
      return;
    }
    if (tickets.length && !this._writePendingSettleTickets(tickets)) {
      this.st = oldState;
      this.persist();
    }
  },

  /** 未消费且仍有净实付的夜（按日期升序；待结消费日视同已消费不可退）。 */
  _remainingUnconsumedNights(ledger: StayLodging): Array<[string, StayNightRecord]> {
    return Object.entries(ledger.stayNights ?? {})
      .filter(([dk, n]) => {
        if (!n || this._isNightConsumed(ledger, dk, n)) return false;
        const net = Math.round(Number(n.confirmedPaidAmount) || 0) - Math.round(Number(n.refundedAmount) || 0);
        return net > 0;
      })
      .sort(([a], [b]) => a.localeCompare(b));
  },

  /** 单 37 复验返修：待拒票是否为离店退差票（lp-leave-* 或 :leave-refund）。 */
  _isLeaveRefundPending(pending: PendingLodgingChange | null | undefined): boolean {
    if (!pending) return false;
    return pending.kind === 'travel_refund'
      && (String(pending.pendingId ?? '').startsWith('lp-leave-')
        || String(pending.refundKey ?? '').endsWith(':leave-refund'));
  },

  _leaveRefundRejectReason(rc: any): string {
    return [rc?.reason, rc?.failedReason, rc?.error, rc?.code, rc?.message]
      .filter((x) => typeof x === 'string' && x)
      .join(' ')
      .toUpperCase();
  },

  _isPermanentLeaveRefundError(reasonText: string): boolean {
    return LEAVE_REFUND_PERMANENT_CODES.some((code) => reasonText.includes(code));
  },

  /** 单 37 终验返修：该夜是否含非 local-* 的远端原支付引用。 */
  _nightHasRemotePaymentRef(n: StayNightRecord | null | undefined): boolean {
    return Boolean(n && (n.confirmedPendingIds ?? []).some((pid) =>
      typeof pid === 'string' && pid.length > 0 && !pid.startsWith('local-')));
  },

  /** 纯计算：为已离店账本构造未住夜退差 pending + ticket（不写盘/不改 this.st）；无远端原支付引用返回 null。 */
  buildLeaveRefund(ledger: StayLodging, entries: Array<[string, StayNightRecord]>): { ledger: StayLodging; ticket: PendingTicket; totalRefund: number } | null {
    // 单 37 终验返修：仅保留含非 local-* 远端支付引用的夜，确保 nightDateKeys/nightDeltas 与 paymentRefs 1:1 对齐。
    const remoteEntries = entries.filter(([, n]) => this._nightHasRemotePaymentRef(n));
    if (!remoteEntries.length) return null;
    const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
    const keys = remoteEntries.map(([dk]) => dk);
    const totalRefund = remoteEntries.reduce((a, [, n]) => a
      + Math.max(0, Math.round(Number(n.confirmedPaidAmount) || 0) - Math.round(Number(n.refundedAmount) || 0)), 0);
    if (!(totalRefund > 0)) return null;
    const rt = roomTypeOf(ledger.value).id;
    const pendingId = makePendingId('lp-leave', this.realNow().getTime());
    const changeVersion = ledger.changeVersion ?? 0;
    const nextNights: Record<string, StayNightRecord> = { ...nights };
    const deltas: Record<string, number> = {};
    const paymentRefs: { pendingId: string; dateKey: string }[] = [];
    const seen = new Set<string>();
    for (const dk of keys) {
      const n = nextNights[dk]!;
      const net = Math.max(0, Math.round(Number(n.confirmedPaidAmount) || 0) - Math.round(Number(n.refundedAmount) || 0));
      deltas[dk] = -net;
      nextNights[dk] = {
        ...n,
        pendingDelta: {
          pendingId,
          delta: -net,
          changeVersion,
          targetRoomTypeId: rt,
          targetPrice: 0,
        },
      };
      for (const pid of n.confirmedPendingIds) {
        if (!pid || pid.startsWith('local-')) continue;
        const k = `${pid}|${dk}`;
        if (seen.has(k)) continue;
        seen.add(k);
        paymentRefs.push({ pendingId: pid, dateKey: dk });
      }
    }
    // 单 37 复验返修：过滤 local-* 后没有任何远端原支付引用时，绝不向 Life 发必被 MISSING_REF_PAYMENT 拒的无引用票。
    if (!paymentRefs.length) return null;
    const refs = paymentRefs;
    const refundKey = `${ledger.stayKey}:${changeVersion}:leave-refund`;
    const value = clone(ledger.value) as Record<string, unknown>;
    const rollbackSnapshot = {
      lodging: clone(ledger),
      planLodging: this.plan ? clone(this.plan.lodging as unknown as Record<string, unknown>) : null,
      spent: this.st.spent,
      stayNights: clone(nights),
      pledgeRoomTypeId: this.st.pledge?.roomTypeId ?? rt,
      hadPledge: Boolean(this.st.pledge),
    };
    const pending: PendingLodgingChange = {
      pendingId,
      kind: 'travel_refund',
      stayKey: ledger.stayKey,
      changeVersion,
      delta: -totalRefund,
      fromLodging: value,
      toLodging: value,
      targetRoomTypeId: rt,
      targetPrice: 0,
      nightDateKeys: keys,
      ...(refs ? { paymentRefs: refs } : {}),
      refundKey,
      requestedAtMs: this.realNow().getTime(),
      rollbackSnapshot,
    };
    const ticket: PendingTicket = {
      id: pendingId,
      at: this.realNow().toISOString(),
      source: 'journey',
      kind: 'travel_refund',
      amount: totalRefund,
      note: `提前离店未住夜退差价（${keys.join('、')}）`,
      stayKey: ledger.stayKey,
      changeVersion,
      nightDateKeys: keys,
      nightDeltas: Object.fromEntries(keys.map((dk) => [dk, deltas[dk] ?? 0])),
      ...(this.st.tripId ? { tripId: this.st.tripId } : {}),
      ...(refs ? { paymentRefs: refs } : {}),
      refundKey,
      rollbackSnapshot: { ...rollbackSnapshot, lodgingValue: value, targetLodgingValue: value },
      rollbackRoomTypeId: rt,
    };
    const hasLeft = Number.isFinite(Number(ledger.leftAtMs)) && Number(ledger.leftAtMs) > 0;
    return {
      ledger: {
        ...ledger,
        ...(hasLeft ? {} : { leftAtMs: this.realNow().getTime() }),
        needsLeaveRefund: true,
        stayNights: nextNights,
        pendingLodgingChange: pending,
      },
      ticket,
      totalRefund,
    };
  },

  /**
   * 单 37 复验返修：账本无在途时对未消费净付夜结算离店退差（返回新账本与待写票据，不写盘）。
   * 全部净付归 0 时返回 settled:true 且 needsLeaveRefund:false；有在途则原样返回 settled:false。
   */
  settleLeftLedger(ledgerInput: StayLodging): { ledger: StayLodging; ticket?: PendingTicket; totalRefund?: number; settled: boolean } {
    if (this._ledgerHasInFlight(ledgerInput)) return { ledger: ledgerInput, settled: false };
    // 单 37 后续返修：无在途时先落定待结消费日（consumed=true、清列表），退差入口绝不把已住夜当未住。
    const ledger = this._flushPendingConsumeOnLedger(ledgerInput);
    // 单 37 复验返修：已显式终止或无需向 Life 退差（needsLeaveRefund === false）绝不复活重发。
    if (ledger.needsLeaveRefund === false) return { ledger, settled: true };
    const entries = this._remainingUnconsumedNights(ledger);
    if (!entries.length) {
      return {
        ledger: ledger.needsLeaveRefund === false ? ledger : { ...ledger, needsLeaveRefund: false },
        settled: true,
      };
    }
    const localSettle = (targets: Array<[string, StayNightRecord]>): { ledger: StayLodging; totalRefund?: number; settled: boolean } => {
      const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
      let totalRefund = 0;
      for (const [dk] of targets) {
        const n = nights[dk]!;
        const net = Math.max(0, Math.round(Number(n.confirmedPaidAmount) || 0) - Math.round(Number(n.refundedAmount) || 0));
        totalRefund += net;
        nights[dk] = { ...n, refundedAmount: Number(n.refundedAmount) + net };
      }
      const hasLeft = Number.isFinite(Number(ledger.leftAtMs)) && Number(ledger.leftAtMs) > 0;
      return {
        ledger: {
          ...ledger,
          ...(hasLeft ? {} : { leftAtMs: this.realNow().getTime() }),
          stayNights: nights,
          needsLeaveRefund: false,
        },
        totalRefund,
        settled: true,
      };
    };
    if (!this.shouldUseLifePending()) return localSettle(entries);
    // 单 37 终验返修：按每夜是否含远端原支付引用分流：
    // 仅 local-* 夜先执行本地退账；仅远端夜传入 buildLeaveRefund 发精确金额的 travel_refund 票。
    const remoteEntries = entries.filter(([, n]) => this._nightHasRemotePaymentRef(n));
    const localOnlyEntries = entries.filter(([, n]) => !this._nightHasRemotePaymentRef(n));
    if (!remoteEntries.length) {
      this.log?.warn?.('离店退差缺少远端原支付引用，转为本地退账（不向 Life 发无引用退款票）');
      return localSettle(entries);
    }
    let ledgerAfterLocal = ledger;
    let localRefund = 0;
    if (localOnlyEntries.length) {
      const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
      for (const [dk] of localOnlyEntries) {
        const n = nights[dk]!;
        const net = Math.max(0, Math.round(Number(n.confirmedPaidAmount) || 0) - Math.round(Number(n.refundedAmount) || 0));
        if (net > 0) {
          localRefund += net;
          nights[dk] = { ...n, refundedAmount: Number(n.refundedAmount) + net };
        }
      }
      ledgerAfterLocal = { ...ledger, stayNights: nights };
    }
    const built = this.buildLeaveRefund(ledgerAfterLocal, remoteEntries);
    if (!built) {
      // 防御：远端夜无有效原支付引用时全部走本地退账，绝不发无引用/超额票。
      return localSettle(entries);
    }
    return {
      ledger: built.ledger,
      ticket: built.ticket,
      totalRefund: localRefund + built.totalRefund,
      settled: false,
    };
  },

  /**
   * 单 37 复验返修：巡检所有已离店账本（当前账本 phase !== 'staying'/leftAtMs，及 preservedStayLedgers），
   * 无在途时为未消费净付夜补发离店退差票；仅当全部净付归 0 且无在途票据才清理 preserved。
   */
  ensureLeaveRefunds(): void {
    const ledger = this.st.lodging;
    if (ledger && !this._ledgerHasInFlight(ledger)
      && (ledger.leftAtMs || ledger.needsLeaveRefund === true || this.st.phase !== 'staying')) {
      const marked: StayLodging = {
        ...ledger,
        leftAtMs: Number.isFinite(Number(ledger.leftAtMs)) && Number(ledger.leftAtMs) > 0
          ? Number(ledger.leftAtMs)
          : this.realNow().getTime(),
      };
      const settled = this.settleLeftLedger(marked);
      if (settled.ticket || JSON.stringify(settled.ledger) !== JSON.stringify(ledger)) {
        const oldState = this.st;
        const deduct = this.cfg.moneyEnabled && this._isCurrentTripLedger(ledger) ? (settled.totalRefund ?? 0) : 0;
        this.st = {
          ...this.st,
          spent: deduct > 0 ? Math.max(0, (this.st.spent ?? 0) - deduct) : this.st.spent,
          lodging: settled.ledger,
        };
        if (this.persist()) {
          if (settled.ticket) {
            try {
              writePendingTicket(this.opts.dataDir, settled.ticket);
            } catch (e) {
              this.st = oldState;
              this.persist();
              this.log?.warn?.(`离店退差票据写入失败（将重试）：${e instanceof Error ? e.message : String(e)}`);
            }
          }
        } else {
          this.st = oldState;
        }
      }
    }

    const preserved = this.st.preservedStayLedgers ?? {};
    const keys = Object.keys(preserved).sort();
    if (!keys.length) return;
    const oldState = this.st;
    let changed = false;
    let preservedSpentDelta = 0;
    const nextPreserved: Record<string, StayLodging> = { ...preserved };
    const tickets: PendingTicket[] = [];
    for (const key of keys) {
      const pl = preserved[key];
      if (!pl) continue;
      const markedLeft = Number.isFinite(Number(pl.leftAtMs)) && Number(pl.leftAtMs) > 0
        ? Number(pl.leftAtMs)
        : this.realNow().getTime();
      const markedNeeds = pl.needsLeaveRefund === false ? false : true;
      const marked: StayLodging = { ...pl, leftAtMs: markedLeft, needsLeaveRefund: markedNeeds };
      const markChanged = pl.leftAtMs !== markedLeft || pl.needsLeaveRefund !== markedNeeds;
      if (markChanged) {
        nextPreserved[key] = marked;
        changed = true;
      }
      if (this._ledgerHasInFlight(marked)) continue;
      const settled = this.settleLeftLedger(marked);
      const settledRefund = settled.totalRefund ?? 0;
      const sameTrip = this.cfg.moneyEnabled && this._isCurrentTripLedger(pl, true);
      if (settled.ticket) {
        nextPreserved[key] = settled.ledger;
        tickets.push(settled.ticket);
        if (sameTrip && settledRefund > 0) preservedSpentDelta -= settledRefund;
        changed = true;
      } else if (settled.settled && (settled.ledger.pendingSettleNights?.length ?? 0) === 0) {
        delete nextPreserved[key];
        if (sameTrip && settledRefund > 0) preservedSpentDelta -= settledRefund;
        changed = true;
      } else if (settled.ledger !== marked) {
        // 仍有待结欠款清单时保留账本，不清理，仅更新已落定字段（如 needsLeaveRefund=false）。
        nextPreserved[key] = settled.ledger;
        if (sameTrip && settledRefund > 0) preservedSpentDelta -= settledRefund;
        changed = true;
      }
    }
    if (!changed) return;
    this.st = {
      ...this.st,
      preservedStayLedgers: nextPreserved,
      ...(preservedSpentDelta !== 0 && this.cfg.moneyEnabled
        ? { spent: Math.max(0, Math.round((this.st.spent ?? 0) + preservedSpentDelta)) }
        : {}),
    };
    if (!this.persist()) {
      this.st = oldState;
      return;
    }
    if (tickets.length) {
      let failed = false;
      for (const t of tickets) {
        try {
          writePendingTicket(this.opts.dataDir, t);
        } catch (e) {
          failed = true;
          removePendingTicket(this.opts.dataDir, t.id);
          this.log?.warn?.(`保留账本离店退差票据写入失败（将重试）：${e instanceof Error ? e.message : String(e)}`);
          break;
        }
      }
      if (failed) {
        this.st = oldState;
        this.persist();
      }
    }
  },

  async applyNightChargeReceipt(loc: LocatedReceipt, dateKey: string, ledger: StayLodging): Promise<boolean> {
    const rc = loc.receipt;
    const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
    const rec = nights[dateKey];
    if (!rec) return false;
    const pc = rec.pendingCharges?.[rc.pendingId];
    if (!pc) return false;
    // 三键严格：pendingId + 当前 stayKey + pendingCharges 中原 changeVersion（拒绝 123 vs 0 之类）。
    if (!this._receiptKeyMatches(rc.stayKey, ledger.stayKey, rc.changeVersion, pc.changeVersion)) return false;
    const oldState = this.st;
    let paidAmount = pc.amount;
    if (rc.status === 'applied') {
      const v = this.validateNightChargeReceipt(rc, pc, dateKey);
      if (!v.ok) {
        this.log?.warn?.(`逐夜住宿回执校验未通过（${v.reason}），不确认、不补扣、留待核查：${rc.pendingId}`);
        return false;
      }
      paidAmount = v.amount ?? pc.amount;
    }
    const currentTrip = this.cfg.moneyEnabled && this._isCurrentTripLedger(ledger);
    const nextIds = (rec.pendingChargeIds ?? []).filter((x) => x !== rc.pendingId);
    const nextCharges = { ...(rec.pendingCharges ?? {}) };
    delete nextCharges[rc.pendingId];
    if (rc.status === 'applied') {
      nights[dateKey] = {
        ...rec,
        confirmedPaidAmount: rec.confirmedPaidAmount + paidAmount,
        confirmedPendingIds: rec.confirmedPendingIds.includes(rc.pendingId)
          ? rec.confirmedPendingIds
          : [...rec.confirmedPendingIds, rc.pendingId],
        ...(nextIds.length ? { pendingChargeIds: nextIds } : { pendingChargeIds: undefined }),
        ...(Object.keys(nextCharges).length ? { pendingCharges: nextCharges } : { pendingCharges: undefined }),
      };
    } else {
      nights[dateKey] = {
        ...rec,
        ...(nextIds.length ? { pendingChargeIds: nextIds } : { pendingChargeIds: undefined }),
        ...(Object.keys(nextCharges).length ? { pendingCharges: nextCharges } : { pendingCharges: undefined }),
      };
      if (paidAmount > 0 && currentTrip) this.st = { ...this.st, spent: Math.max(0, (this.st.spent ?? 0) - paidAmount) };
    }
    let nextLodging: StayLodging = { ...ledger, stayNights: nights };
    if (rc.status !== 'applied') {
      // 单 37 续验二轮：补结欠款票被拒（如余额不足）保留可恢复欠额，有界重试（新尝试 ID，原欠额关联，防重复收费）。
      const retries = this._queuePendingSettleRetryAfterReject(nextLodging, dateKey, pc, rc as any);
      if (retries) nextLodging = { ...nextLodging, pendingSettleNights: retries };
    }
    this.st = { ...this.st, lodging: nextLodging };
    this.markPendingReceiptHandled(rc.pendingId);
    if (!this.persist()) {
      this.st = oldState;
      return false;
    }
    archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
    return true;
  },

  /**
   * 单 37 返修：离开住宿（换城/归家）前，按已确认未住夜逐夜绑定原款退款（排除已消费夜与未付夜）；
   * 挂起换房/在途占位时标记 leftAtMs/needsLeaveRefund 并保留待处理账本，终态回执落地后自动补发；
   * 重试幂等。
   */
  finalizeLodgingOnLeave(now: Date, here: { id: string; tz: string }): void {
    const ledger = this.st.lodging;
    if (!ledger) return;
    const leftAtMs = Number.isFinite(Number(ledger.leftAtMs)) && Number(ledger.leftAtMs) > 0
      ? Number(ledger.leftAtMs)
      : this.realNow().getTime();
    if (this._ledgerHasInFlight(ledger)) {
      // 在途换房/逐夜扣费期间离店：记录离店时刻与待退差；回执落地后由 apply*/ensureLeaveRefunds 补发。
      const marked: StayLodging = { ...ledger, leftAtMs, needsLeaveRefund: true };
      if (JSON.stringify(marked) !== JSON.stringify(ledger)) {
        this.st = { ...this.st, lodging: marked };
        this.persist();
      }
      return;
    }
    const marked: StayLodging = { ...ledger, leftAtMs };
    const settled = this.settleLeftLedger(marked);
    if (!settled.ticket && JSON.stringify(settled.ledger) === JSON.stringify(ledger)) return;
    const oldState = this.st;
    const deduct = this.cfg.moneyEnabled && this._isCurrentTripLedger(ledger) ? (settled.totalRefund ?? 0) : 0;
    this.st = {
      ...this.st,
      spent: deduct > 0 ? Math.max(0, (this.st.spent ?? 0) - deduct) : this.st.spent,
      lodging: settled.ledger,
    };
    if (!this.persist()) {
      this.st = oldState;
      return;
    }
    if (settled.ticket) {
      try {
        writePendingTicket(this.opts.dataDir, settled.ticket);
      } catch (e) {
        this.st = oldState;
        this.persist();
        this.log?.warn?.(`离店退差票据写入失败：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  },

  /**
   * 异常/重启重放导致生效房型应付总额与逐夜 net paid 不一致时，按稳定 compKey
   * 走同一住宿串行门控发出补偿票（补扣 travel_basic / 补退 travel_refund）。
   * 单 37 复验返修：逐夜使用真实差额 deltas[dk]，绝不 allocateNightShares 均分；
   * 混合正负时先按同符号分组串行处理（先补少付夜，应用后再退多付夜），各夜限额内收敛。
   */
  reconcileLodgingBalance(): void {
    if (!this.shouldUseLifePending()) return;
    const ledger = this.st.lodging;
    if (!ledger || ledger.pendingLodgingChange) return;
    // 已离店账本（归家/换城保留）走离店退差流程，不做在住补偿，避免退完后再补扣。
    if (ledger.leftAtMs || this.st.phase !== 'staying') return;
    const nights = ledger.stayNights ?? {};
    if (Object.values(nights).some((n) =>
      n.pendingDelta
      || (n.pendingChargeIds?.length ?? 0) > 0
      || Object.keys(n.pendingCharges ?? {}).length > 0)) return;
    const paidUnconsumed = Object.entries(nights)
      .filter(([dk, n]) => !this._isNightConsumed(ledger, dk, n) && n.confirmedPaidAmount > 0 && !(n.pendingChargeIds?.length))
      .sort(([a], [b]) => a.localeCompare(b));
    if (!paidUnconsumed.length) return;
    const mismatch = paidUnconsumed.filter(([, n]) => Math.round(n.confirmedPaidAmount - n.refundedAmount) !== Math.round(n.price));
    if (!mismatch.length) return;
    const allDeltas: Record<string, number> = {};
    for (const [dk, n] of mismatch) {
      allDeltas[dk] = Math.round(n.price) - Math.round(n.confirmedPaidAmount - n.refundedAmount);
    }
    const posKeys = Object.keys(allDeltas).filter((dk) => allDeltas[dk]! > 0).sort();
    const negKeys = Object.keys(allDeltas).filter((dk) => allDeltas[dk]! < 0).sort();
    // 同符号分组：先补少付夜（travel_basic），结清后下一拍再退多付夜（travel_refund）。
    const keys = posKeys.length ? posKeys : negKeys;
    if (!keys.length) return;
    const deltas: Record<string, number> = {};
    let netDelta = 0;
    for (const dk of keys) {
      deltas[dk] = allDeltas[dk]!;
      netDelta += allDeltas[dk]!;
    }
    if (netDelta === 0) return;
    const paidNet = keys.reduce((a, dk) => a + Math.round(nights[dk]!.confirmedPaidAmount - nights[dk]!.refundedAmount), 0);
    const expected = keys.reduce((a, dk) => a + Math.round(nights[dk]!.price), 0);
    const kind = netDelta > 0 ? 'travel_basic' : 'travel_refund';
    const compKey = `comp:${ledger.stayKey}:${ledger.changeVersion ?? 0}:${kind}:${Math.abs(netDelta)}:${keys.join(',')}:${expected}:${paidNet}`;
    const pendingId = `cp-${hashCode(compKey)}`;
    const rt = roomTypeOf(ledger.value).id;
    const targetPrice = (() => {
      const vals = keys.map((dk) => nights[dk]!.price);
      return Math.round(vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length));
    })();
    const nextNights: Record<string, StayNightRecord> = { ...nights };
    for (const dk of keys) {
      nextNights[dk] = {
        ...nights[dk]!,
        pendingDelta: {
          pendingId,
          delta: deltas[dk]!,
          changeVersion: ledger.changeVersion ?? 0,
          targetRoomTypeId: rt,
          targetPrice: nights[dk]!.price,
        },
      };
    }
    const refundKey = kind === 'travel_refund' ? compKey : undefined;
    let paymentRefs: { pendingId: string; dateKey: string }[] | undefined;
    if (kind === 'travel_refund') {
      const seen = new Set<string>();
      paymentRefs = [];
      for (const dk of keys) {
        for (const pid of nights[dk]!.confirmedPendingIds) {
          if (pid.startsWith('local-')) continue;
          const k = `${pid}|${dk}`;
          if (seen.has(k)) continue;
          seen.add(k);
          paymentRefs.push({ pendingId: pid, dateKey: dk });
        }
      }
      if (!paymentRefs.length) paymentRefs = undefined;
    }
    const value = clone(ledger.value) as Record<string, unknown>;
    const rollbackSnapshot = {
      lodging: clone(ledger),
      planLodging: this.plan ? clone(this.plan.lodging as unknown as Record<string, unknown>) : null,
      spent: this.st.spent,
      stayNights: clone(nights),
      pledgeRoomTypeId: this.st.pledge?.roomTypeId ?? rt,
      hadPledge: Boolean(this.st.pledge),
    };
    const pending: PendingLodgingChange = {
      pendingId,
      kind,
      stayKey: ledger.stayKey,
      changeVersion: ledger.changeVersion ?? 0,
      delta: netDelta,
      fromLodging: value,
      toLodging: value,
      targetRoomTypeId: rt,
      targetPrice,
      nightDateKeys: keys,
      ...(paymentRefs ? { paymentRefs } : {}),
      ...(refundKey ? { refundKey } : {}),
      compKey,
      requestedAtMs: this.realNow().getTime(),
      rollbackSnapshot,
    };
    const ticket: PendingTicket = {
      id: pendingId,
      at: this.realNow().toISOString(),
      source: 'journey',
      kind,
      amount: Math.abs(netDelta),
      note: kind === 'travel_basic' ? '住宿差价补偿扣款' : '住宿差价补偿退款',
      stayKey: ledger.stayKey,
      changeVersion: ledger.changeVersion ?? 0,
      nightDateKeys: keys,
      nightDeltas: Object.fromEntries(keys.map((dk) => [dk, deltas[dk]!])),
      compKey,
      ...(this.st.tripId ? { tripId: this.st.tripId } : {}),
      ...(paymentRefs ? { paymentRefs } : {}),
      ...(refundKey ? { refundKey } : {}),
      rollbackSnapshot: { ...rollbackSnapshot, lodgingValue: value, targetLodgingValue: value },
      rollbackRoomTypeId: rt,
    };
    const oldState = this.st;
    this.st = {
      ...this.st,
      lodging: { ...ledger, changeVersion: (ledger.changeVersion ?? 0), stayNights: nextNights, pendingLodgingChange: pending },
      ...(this.cfg.moneyEnabled && this._isCurrentTripLedger(ledger) && this.st.phase !== 'home'
        ? { spent: Math.max(0, (this.st.spent ?? 0) + netDelta) }
        : {}),
    };
    if (!this.persist()) {
      this.st = oldState;
      return;
    }
    try {
      writePendingTicket(this.opts.dataDir, ticket);
    } catch (e) {
      this.st = oldState;
      this.persist();
      this.log?.warn?.(`补偿票据写入失败：${e instanceof Error ? e.message : String(e)}`);
    }
  },

  recordValidSleepSegment(slice: TravelSleepSlice, endedAtMs: number, wakeReason: 'natural_wake' | 'early_wake' | 'home' | 'expired'): void {
    if (!slice || !slice.sleepSessionId) return;
    const seg = {
      sleepSessionId: slice.sleepSessionId,
      sessionId: slice.sleepSessionId,
      startedAtMs: Math.round(slice.startedAtMs),
      endedAtMs: Math.round(endedAtMs),
      durationMs: Math.max(0, Math.round(endedAtMs) - Math.round(slice.startedAtMs)),
      roomTypeId: slice.roomTypeId ?? null,
      sleepTag: slice.sleepTag,
      ...(slice.legId ? { legId: slice.legId } : {}),
      wakeReason,
      naturalWake: wakeReason === 'natural_wake',
    };
    const cur = this.st.validSleepSegments ?? [];
    const dup = cur.some((x) => x.sleepSessionId === seg.sleepSessionId
      && x.startedAtMs === seg.startedAtMs
      && x.endedAtMs === seg.endedAtMs
      && x.wakeReason === seg.wakeReason);
    if (!dup) {
      const next = [...cur, seg].slice(-100);
      this.st = { ...this.st, validSleepSegments: next, sleepSegments: next };
    }
  },

  /** 生成/维护 P1 旅行睡眠切片（固定起点 14h TTL，后续 tick 绝不滑动；使用 Life 真实睡眠会话 ID 与真实入睡起点）。 */
  updateTravelSleepSlice(now: Date): void {
    const cur = this.st.travelSleepSlice ?? null;
    const realMs = this.realNow().getTime();
    const life = this.readLifeStateReadonly();
    const asleep = lifeIsAsleep(life, realMs);
    let next: TravelSleepSlice | null = cur;

    const plannedOf = (slice: TravelSleepSlice | null, lifeUntil: unknown): number => {
      const p = Number(slice?.plannedWakeAtMs);
      if (Number.isFinite(p) && p > 0) return p;
      const u = Date.parse(String(lifeUntil ?? ''));
      return Number.isFinite(u) && slice && u > slice.startedAtMs ? u : NaN;
    };
    const finishSlice = (slice: TravelSleepSlice, endMs: number, reason: 'natural_wake' | 'early_wake' | 'home' | 'expired'): TravelSleepSlice => {
      const ended = Math.round(Math.max(slice.startedAtMs, Math.min(realMs, endMs)));
      this.recordValidSleepSegment(slice, ended, reason);
      return { ...slice, active: false, endedAtMs: ended, endReason: reason };
    };
    const settleAwake = (slice: TravelSleepSlice): TravelSleepSlice => {
      const planned = plannedOf(slice, life?.asleepUntil);
      const wakeMatches = life?.lastSleepWake?.sessionId === slice.sleepSessionId;
      const wakeReason = wakeMatches ? String(life?.lastSleepWake?.reason ?? '') : '';
      const earlyFlag = life?.earlyWakeSessionId === slice.sleepSessionId;
      const segRaw = life?.lastSleepSegment;
      const segMatches = Boolean(segRaw && typeof segRaw === 'object'
        && String(segRaw.sessionId ?? '') === slice.sleepSessionId);
      const segEndMs = segMatches && Number.isFinite(Number(segRaw?.endedAtMs))
        ? Number(segRaw!.endedAtMs)
        : NaN;
      const segNatural = segMatches ? segRaw?.naturalWake : undefined;
      const naturalByTime = Number.isFinite(planned) && realMs >= planned - 1000;
      const naturalByWake = wakeMatches && (wakeReason === 'enough' || wakeReason === 'short');
      /*
       * 单 37 复验返修：先判真早醒，再判自然到点。
       * 真早醒后若 Journey 在原定醒点之后才巡检，不能被 naturalByTime 误标成 natural_wake；
       * 结束时刻优先取 Life lastSleepSegment（同会话）真实 endedAtMs（9b 早醒 3h）。
       */
      const trueEarlyWake = Boolean(
        earlyFlag
        || (wakeMatches && wakeReason && wakeReason !== 'enough' && wakeReason !== 'short')
        || (segMatches && segNatural === false && !naturalByWake),
      );
      if (trueEarlyWake) {
        const endMs = Number.isFinite(segEndMs) ? segEndMs : realMs;
        return finishSlice(slice, endMs, 'early_wake');
      }
      if (naturalByTime || naturalByWake) {
        const endMs = Number.isFinite(segEndMs)
          ? segEndMs
          : (Number.isFinite(planned) ? Math.min(realMs, planned) : realMs);
        return finishSlice(slice, endMs, 'natural_wake');
      }
      if (Number.isFinite(planned) && realMs >= planned) {
        return finishSlice(slice, planned, 'natural_wake');
      }
      if (realMs >= slice.expiresAtMs) {
        return finishSlice(slice, slice.expiresAtMs, 'expired');
      }
      return finishSlice(slice, realMs, 'early_wake');
    };

    if (this.st.phase === 'home') {
      if (cur && cur.active) next = finishSlice(cur, realMs, 'home');
    } else if (this.st.phase === 'staying') {
      const city = this.cityOrNull(this.st.hereId);
      const ledger = this.st.lodging;
      if (city && ledger) {
        const rt = roomTypeOf(ledger.value).id;
        const spec = ROOM_TYPES[rt];
        const fromMs = Date.parse(String(life?.asleepFrom ?? ''));
        const untilRaw = String(life?.asleepUntil ?? '');
        const untilMs = Date.parse(untilRaw);
        if (asleep && Number.isFinite(fromMs) && fromMs <= realMs + 120_000) {
          const lifeSession = typeof life?.sleepSessionId === 'string' ? life.sleepSessionId.trim() : '';
          const sessionId = lifeSession || `sleep:${Math.round(fromMs)}`;
          const existing = cur && cur.sleepSessionId === sessionId && cur.startedAtMs === Math.round(fromMs) && cur.active
            ? cur
            : null;
          next = buildTravelSleepSlice({
            sleepSessionId: sessionId,
            sleepTag: spec.sleepTag,
            roomTypeId: rt,
            stayKey: ledger.stayKey,
            tripId: this.st.tripId ?? null,
            startedAtMs: Math.round(fromMs),
            plannedWakeAtMs: Number.isFinite(untilMs) && untilMs > fromMs ? untilMs : null,
            existing,
          });
          if (next && realMs >= next.expiresAtMs) {
            next = finishSlice(next, next.expiresAtMs, 'expired');
          }
        } else if (cur && cur.active) {
          next = settleAwake(cur);
        }
      }
    } else if (this.st.phase === 'traveling' && this.st.leg && isOvernightSleeperLeg(this.st.leg)) {
      const leg = this.st.leg;
      const fromCity = this.cityOrNull(leg.fromId);
      const depMs = Date.parse(leg.departedAt);
      const arrMs = Date.parse(leg.arriveAt);
      const local = fromCity ? localMoment(new Date(realMs), fromCity.tz) : null;
      const hourNow = local ? local.hour : new Date(realMs).getHours();
      const nightNow = asleep || hourNow >= 21 || hourNow < 7;
      if (realMs >= depMs && realMs < arrMs && nightNow) {
        const g = String(leg.seatId ?? leg.seat ?? '');
        const tag = leg.modeId === 'bus'
          ? 'sleep_travel_sleeper_bus'
          : (/scenic|观光/.test(g) ? 'sleep_travel_scenic_train' : 'sleep_travel_sleeper_train');
        const fromMs = Date.parse(String(life?.asleepFrom ?? ''));
        const untilMs = Date.parse(String(life?.asleepUntil ?? ''));
        const lifeSession = typeof life?.sleepSessionId === 'string' ? life.sleepSessionId.trim() : '';
        if (asleep && Number.isFinite(fromMs) && fromMs <= realMs + 120_000) {
          // 与 Life 统一：同一真实 sleepSessionId + 真实入睡起点；行程 ID 单独存 legId/rideId。
          // 旧档缺省会话 ID 时按共同稳定规则 sleep:<真实入睡起点> 迁移。
          const startedAtMs = Math.round(fromMs);
          const rideSleepSession = lifeSession || `sleep:${Math.round(fromMs)}`;
          const existing = cur && cur.sleepSessionId === rideSleepSession && cur.startedAtMs === startedAtMs && cur.active ? cur : null;
          next = buildTravelSleepSlice({
            sleepSessionId: rideSleepSession,
            sleepTag: tag,
            roomTypeId: null,
            modeId: leg.modeId,
            legId: leg.id,
            rideId: leg.id,
            tripId: this.st.tripId ?? null,
            startedAtMs,
            plannedWakeAtMs: Number.isFinite(untilMs) && untilMs > fromMs ? untilMs : null,
            existing,
          });
        } else {
          // 无 Life 真实会话时仅保留占位切片（strict non-empty session 校验下不会误命中 P1）。
          let startedAtMs = cur && cur.legId === leg.id ? cur.startedAtMs : NaN;
          if (!Number.isFinite(startedAtMs)) {
            startedAtMs = depMs;
            if (fromCity) {
              const step = 15 * 60_000;
              for (let t = depMs; t <= realMs && t < arrMs; t += step) {
                const h = localMoment(new Date(t), fromCity.tz).decimal;
                if (h >= 22 || h < 6) { startedAtMs = Math.min(t, realMs); break; }
              }
            }
            if (startedAtMs > realMs) startedAtMs = realMs;
          }
          const sessionId = `sleep:${Math.round(startedAtMs)}`;
          const existing = cur && cur.sleepSessionId === sessionId && cur.startedAtMs === Math.round(startedAtMs) ? cur : null;
          next = buildTravelSleepSlice({
            sleepSessionId: sessionId,
            sleepTag: tag,
            roomTypeId: null,
            modeId: leg.modeId,
            legId: leg.id,
            rideId: leg.id,
            tripId: this.st.tripId ?? null,
            startedAtMs: Math.round(startedAtMs),
            existing,
          });
        }
        if (next && realMs >= next.expiresAtMs) {
          next = finishSlice(next, next.expiresAtMs, 'expired');
        }
      } else if (cur && cur.active) {
        next = settleAwake(cur);
      }
    } else if (cur && cur.active) {
      next = settleAwake(cur);
    }

    if (JSON.stringify(cur) !== JSON.stringify(next)) {
      this.st = { ...this.st, travelSleepSlice: next };
      this.persist();
    }
  },

  /** 读取 Life 侧已入包/已存的特产实例（只读），用于归途带回队列物理条目。 */
  readLifeSpecialtiesReadonly(): Array<Record<string, unknown>> {
    const stateRaw = readJsonOrNull(join(this.opts.dataDir, 'life-state.json'));
    const arr = Array.isArray(stateRaw?.specialties) ? stateRaw!.specialties as unknown[] : [];
    return arr.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x));
  },

  /** 构造本趟归途带回包（四线结构化条目，每条唯一 bundleItemId）。 */
  buildReturnBundle(prevTripId: string, homeCityId: string, visitedCityIds: readonly string[], tripStartedAt?: string | null): ReturnBundle | null {
    if (!prevTripId) return null;
    const visited = new Set(visitedCityIds);
    const tzCity = this.cityOrNull(visitedCityIds[0] ?? '') ?? this.cityOrNull(homeCityId);
    const startKey = (() => {
      const ms = Date.parse(String(tripStartedAt ?? ''));
      if (!Number.isFinite(ms)) return '';
      const d = new Date(ms);
      return tzCity ? localMoment(d, tzCity.tz).dateKey : d.toISOString().slice(0, 10);
    })();
    const used = new Set<string>();
    const mkId = (kind: string, key: string): string => {
      let id = `${prevTripId}:${kind}:${key}`;
      let n = 1;
      while (used.has(id)) id = `${prevTripId}:${kind}:${key}#${n++}`;
      used.add(id);
      return id;
    };

    // 1) souvenirs / specialtyPacks：Life 侧旅途实例（只读），先 souvenir 后 specialty。
    const lifeSpecs = this.readLifeSpecialtiesReadonly().filter((x) => String(x.tripId ?? '') === prevTripId);
    const souvenirs: ReturnBundleItem[] = [];
    const specialtyPacks: ReturnBundleItem[] = [];
    for (const sp of lifeSpecs) {
      const instanceId = String(sp.id ?? '').trim();
      const name = String(sp.name ?? '').trim();
      if (!instanceId || !name) continue;
      const catalogId = String(sp.catalogId ?? instanceId);
      const city = String(sp.city ?? '');
      const nonResellable = sp.nonResellable === true;
      const cat = String(sp.category ?? '');
      if (cat === 'souvenir' || nonResellable) {
        souvenirs.push({
          bundleItemId: mkId('souvenir', instanceId),
          kind: 'souvenir',
          instanceId,
          catalogId,
          name,
          city,
          nonResellable,
          tripId: prevTripId,
        });
      } else {
        specialtyPacks.push({
          bundleItemId: mkId('specialty', instanceId),
          kind: 'specialtyPack',
          itemId: instanceId,
          name,
          city,
          nonResellable,
          charges: Math.max(1, Math.round(Number(sp.charges ?? 1))),
        });
      }
    }

    // 2) photos：仅文字摘要与场景标签，严禁暴露/诱导脑补像素。
    const photos: ReturnBundleItem[] = [];
    for (const p of this.photos.list()) {
      if (visited.size && !visited.has(p.cityId)) continue;
      if (startKey && p.dateKey && p.dateKey < startKey) continue;
      const photoId = p.handle;
      const city = this.cityOrNull(p.cityId);
      const sceneTags = [...new Set([
        ...(city?.tags ?? []).filter((x): x is string => typeof x === 'string'),
        ...(p.spot ? ['街景'] : []),
      ])].slice(0, 8);
      photos.push({
        bundleItemId: mkId('photo', photoId),
        kind: 'photo',
        photoId,
        caption: p.title,
        storyText: `${p.cityName}${p.spot ? `·${p.spot}` : ''}（${p.dateKey}）`,
        sceneTags,
        fileRef: p.handle,
        cityId: p.cityId,
        dateKey: p.dateKey,
      });
    }

    // 3) tasteNotes：本趟记下的口味/吃食笔记。
    const tasteNotes: ReturnBundleItem[] = [];
    const kinds = ['place', 'food', 'scenery'] as const;
    for (const kind of kinds) {
      for (const item of this.st.taste?.[kind] ?? []) {
        if (startKey && item.at && item.at < startKey) continue;
        const key = `${kind}:${item.name}:${item.at}`;
        const cityName = this.cityName(this.st.hereId || homeCityId);
        tasteNotes.push({
          bundleItemId: mkId('taste', key),
          kind: 'tasteNote',
          city: cityName,
          dishName: item.name,
          noteText: item.note,
          cookingExpGain: kind === 'food' ? 2 : 1,
          like: item.like !== false,
          dateKey: item.at,
          tasteKind: kind,
        });
      }
    }

    return {
      tripId: prevTripId,
      returnAt: this.realNow().toISOString(),
      homeCityId,
      souvenirs,
      photos,
      tasteNotes,
      specialtyPacks,
    };
  },

  appendReturnBundle(bundle: ReturnBundle | null): ReturnBundle[] {
    const cur = [...(this.st.pendingReturnBundles ?? [])];
    if (!bundle) return cur;
    if (cur.some((b) => b.tripId === bundle.tripId)) return cur;
    cur.push(bundle);
    // 单 37 返修：绝不截断未 ACK 队列（全部未处理记录持久保留，等待 Life ACK 后裁剪）。
    return cur;
  },

  /** 读 life-public.json 的 ackedReturnTripIds / ackedReturnItemIds，裁剪已确认趟/条目。
   * 单 37 返修：整趟 ACK 必须覆盖该趟全部条目才清整趟；未覆盖全的条目完整保留，绝不整趟吞掉。 */
  syncReturnBundleAcks(): number {
    const pub = readJsonOrNull(join(this.opts.dataDir, 'life-public.json'));
    if (!pub) return 0;
    const trips = new Set(Array.isArray(pub.ackedReturnTripIds)
      ? (pub.ackedReturnTripIds as unknown[]).filter((x): x is string => typeof x === 'string' && !!x)
      : []);
    const items = new Set(Array.isArray(pub.ackedReturnItemIds)
      ? (pub.ackedReturnItemIds as unknown[]).filter((x): x is string => typeof x === 'string' && !!x)
      : []);
    if (!trips.size && !items.size) return 0;
    const before = this.st.pendingReturnBundles ?? [];
    const after: ReturnBundle[] = [];
    let changed = false;
    for (const b of before) {
      const allItems = [...b.souvenirs, ...b.photos, ...b.tasteNotes, ...b.specialtyPacks];
      const allAckedByItem = allItems.every((it) => items.has(it.bundleItemId));
      if (trips.has(b.tripId) && allAckedByItem) {
        changed = true;
        continue;
      }
      const filterItems = (list: readonly ReturnBundleItem[]): ReturnBundleItem[] => {
        const kept = list.filter((it) => !items.has(it.bundleItemId));
        if (kept.length !== list.length) changed = true;
        return kept;
      };
      const nb: ReturnBundle = {
        ...b,
        souvenirs: filterItems(b.souvenirs),
        photos: filterItems(b.photos),
        tasteNotes: filterItems(b.tasteNotes),
        specialtyPacks: filterItems(b.specialtyPacks),
      };
      after.push(nb);
    }
    if (changed) {
      this.st = { ...this.st, pendingReturnBundles: after };
      this.persist();
    }
    return changed ? 1 : 0;
  },

  /** 供 writePublic 投射的结构化摘要（只读）。 */
  dlc2PublicProjection(): Record<string, unknown> {
    const ledger = this.st.lodging;
    const rt = ledger ? roomTypeOf(ledger.value).id : null;
    const spec = rt ? ROOM_TYPES[rt] : null;
    const slice = this.st.travelSleepSlice ?? null;
    const life = this.readLifeStateReadonly();
    const arbitration = resolveSleepArbitrationSlice(life, {
      phase: this.st.phase,
      travelSleepSlice: slice,
      ...(rt ? { roomTypeId: rt } : {}),
    }, this.realNow().getTime());
    return {
      lodgingRoomTypeId: rt,
      lodgingSleepTag: spec?.sleepTag ?? null,
      promptSpaceTag: this.st.phase === 'staying' && spec
        ? spec.sleepTag
        : (this.st.phase === 'traveling' && this.st.leg ? `travel_${this.st.leg.modeId}` : null),
      travelSleepSlice: slice,
      validSleepSegments: this.st.validSleepSegments ?? this.st.sleepSegments ?? [],
      sleepSegments: this.st.validSleepSegments ?? this.st.sleepSegments ?? [],
      sleepArbitration: arbitration,
      pendingReturnBundles: this.st.pendingReturnBundles ?? [],
    };
  },
};
