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
  allocateNightShares, writePendingTicket, removePendingTicket, readTerminalReceipts,
  archiveConsumedReceipt, pendingTicketPath, makePendingId, type PendingTicket, type LocatedReceipt,
} from './life-pending.ts';
import {
  TRAVEL_SLEEP_TTL_MS, buildTravelSleepSlice, isOvernightSleeperLeg, lifeIsAsleep,
  resolveSleepArbitrationSlice,
  type LifeSleepStateLike, type TravelSleepSlice,
} from './sleep-arbitration.ts';
import type { StayLodging, StayNightRecord, PendingLodgingChange, ReturnBundle, ReturnBundleItem } from './state.ts';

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

  /** 逐日住宿扣费统一走 life-pending（travel_basic）。返回是否已记账。 */
  chargeStayNight(prevDateKey: string, lodging: Lodging, here: { id: string; tz: string }, now: Date, amountOverride?: number): void {
    const ledger = this.st.lodging;
    if (!ledger) return;
    if (!this.cfg.moneyEnabled) {
      const nights = { ...(ledger.stayNights ?? {}) };
      const rec = nights[prevDateKey];
      if (rec) nights[prevDateKey] = { ...rec, consumed: true };
      this.st = { ...this.st, lodging: { ...ledger, stayNights: nights } };
      return;
    }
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
    const amount = Math.max(0, Math.round(amountOverride !== undefined ? amountOverride : cur.price));
    rec = { ...rec, roomTypeId: rt, price: cur.price };
    if (amount > 0) {
      const usePending = this.shouldUseLifePending();
      this.st = { ...this.st, spent: (this.st.spent ?? 0) + amount };
      if (usePending) {
        const id = makePendingId(`lp-night-${prevDateKey}`, this.realNow().getTime());
        const changeVersion = ledger.changeVersion ?? 0;
        const ticket: PendingTicket = {
          id,
          at: this.realNow().toISOString(),
          source: 'journey',
          kind: 'travel_basic',
          amount,
          note: `住宿 ${prevDateKey}（${lodgingLabel(cur)}）`,
          stayKey: ledger.stayKey,
          changeVersion,
          nightDateKeys: [prevDateKey],
          ...(this.st.tripId ? { tripId: this.st.tripId } : {}),
          rollbackRoomTypeId: rt,
        };
        try {
          writePendingTicket(this.opts.dataDir, ticket);
          rec = {
            ...rec,
            pendingChargeIds: [...(rec.pendingChargeIds ?? []), id],
            pendingCharges: {
              ...(rec.pendingCharges ?? {}),
              [id]: { amount, dateKey: prevDateKey, changeVersion },
            },
          };
        } catch (e) {
          // 票据递不出就不能只记 spent：回退 spent。
          this.st = { ...this.st, spent: Math.max(0, (this.st.spent ?? 0) - amount) };
          this.log?.warn?.(`住宿票据写入失败：${e instanceof Error ? e.message : String(e)}`);
        }
      } else {
        rec = {
          ...rec,
          confirmedPaidAmount: rec.confirmedPaidAmount + amount,
          confirmedPendingIds: [...rec.confirmedPendingIds, `local-night:${prevDateKey}`],
        };
      }
    }
    rec = { ...rec, consumed: true };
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

  /**
   * 消费 Life 写出的终态回执（receipts/*.json + 旧 failed/*.json 兼容）。
   * 严格按 stayKey + changeVersion + pendingId 匹配；先 persist 成功再归档/清理回执。
   * 对齐补丁：Life 对 rejected 终态同时写 receipts/<id>.json 与旧 failed/<id>.json 副本；
   * 按 pendingId 分组去重（优先明确 rejected 终态回执，其次 failed），并用持久化
   * handledPendingReceiptIds 保证同一 pendingId 已处理/已通知后不再重复通知或重复副作用（含乱序/跨重启）。
   */
  async reconcileFailedPendingTickets(activeStay?: { roomTypeId?: string }): Promise<{ processed: number; rolledBackRoomTypeId?: string; tickets: { id: string; reason: string; itemName?: string }[] }> {
    const locs = readTerminalReceipts(this.opts.dataDir);
    const tickets: { id: string; reason: string; itemName?: string }[] = [];
    let rolledBackRoomTypeId: string | undefined;
    if (!locs.length) return { processed: 0, tickets };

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
      // 优先 receipts/ 的明确终态（尤其 rejected 回执）；failed 仅作为无回执时的旧入口。
      const primary = group.find((l) => l.source === 'receipts') ?? group[0]!;
      const extras = group.filter((l) => l !== primary);

      // 该 pendingId 已处理/已通知过：后续同 pendingId 回执/旧 failed 副本只清文件，零通知零副作用。
      if (this.isPendingReceiptHandled(pid)) {
        for (const l of [primary, ...extras]) archiveLoc(l);
        continue;
      }

      const rc = primary.receipt;
      const ledger = this.st.lodging;

      if (ledger) {
        const pending = ledger.pendingLodgingChange;
        if (pending && pending.pendingId === pid) {
          const keyOk = (!rc.stayKey || rc.stayKey === pending.stayKey)
            && (rc.changeVersion === undefined || rc.changeVersion === pending.changeVersion);
          if (keyOk) {
            // 无论是否本次成功（persist 失败时返回 false），都不能落入「未知回执」分支被清掉；
            // 保留回执供下一拍重试。
            const ok = await this.applyPendingChangeReceipt(primary);
            if (ok) { for (const ex of extras) archiveLoc(ex); }
            continue;
          } else {
            // 旧版本/非当前住宿回执：隔离，不动当前住宿与 pledge；同 pendingId 副本一并清理。
            const oldState = this.st;
            this.markPendingReceiptHandled(pid);
            if (this.persist()) {
              for (const l of [primary, ...extras]) archiveLoc(l);
            } else {
              this.st = oldState;
            }
            continue;
          }
        }
        const nightHit = Object.entries(ledger.stayNights ?? {}).find(([, n]) =>
          Boolean((n.pendingChargeIds ?? []).includes(pid) || n.pendingCharges?.[pid]));
        if (nightHit) {
          const keyOk = !rc.stayKey || rc.stayKey === ledger.stayKey;
          if (keyOk) {
            const ok = await this.applyNightChargeReceipt(primary, nightHit[0], ledger);
            if (ok) { for (const ex of extras) archiveLoc(ex); }
            continue;
          } else {
            const oldState = this.st;
            this.markPendingReceiptHandled(pid);
            if (this.persist()) {
              for (const l of [primary, ...extras]) archiveLoc(l);
            } else {
              this.st = oldState;
            }
            continue;
          }
        }
      }

      // 旧版 failed 兼容（phase12 遗留形态）：无当前台账引用/仅 failed 副本时按旧行为推通知并清理。
      if (primary.source === 'failed') {
        let raw: Record<string, unknown> = {};
        try { raw = JSON.parse(readFileSync(primary.filePath, 'utf8')) as Record<string, unknown>; } catch { /* ignore */ }
        const id = typeof raw.id === 'string' && raw.id ? raw.id : rc.pendingId;
        const reason = typeof raw.failedReason === 'string' ? raw.failedReason : (rc.reason || '扣款未成');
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
        for (const l of [primary, ...extras]) archiveLoc(l);
        continue;
      }

      // 明确终态回执但当前住宿无匹配（旧住宿/已消费后残留/重复副本）：只隔离清理，不通知旧 failed 副本。
      const oldState = this.st;
      this.markPendingReceiptHandled(pid);
      if (this.persist()) {
        for (const l of [primary, ...extras]) archiveLoc(l);
      } else {
        this.st = oldState;
      }
    }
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
    const oldState = this.st;
    if (rc.status === 'applied') {
      const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
      const keys = pending.nightDateKeys?.length ? pending.nightDateKeys : Object.keys(nights);
      const absSharetotal = Math.abs(pending.delta);
      const alloc = allocateNightShares(pending.delta, keys);
      let sawAny = false;
      for (const [dk, n] of Object.entries(nights)) {
        const pd = n.pendingDelta;
        if (!pd || pd.pendingId !== pending.pendingId) continue;
        sawAny = true;
        if (pending.kind === 'travel_basic') {
          const ns = rc.nightShares?.[dk];
          const nsShare = ns ? Number(ns.ownPaid ?? 0) + Number(ns.allowancePaid ?? 0) : 0;
          const share = nsShare > 0 ? nsShare : Math.abs(pd.delta || alloc[dk] || 0);
          nights[dk] = {
            ...n,
            confirmedPaidAmount: n.confirmedPaidAmount + share,
            confirmedPendingIds: n.confirmedPendingIds.includes(pending.pendingId)
              ? n.confirmedPendingIds
              : [...n.confirmedPendingIds, pending.pendingId],
            pendingDelta: null,
            roomTypeId: pd.targetRoomTypeId,
            price: pd.targetPrice,
          };
        } else {
          const ns = rc.nightShares?.[dk];
          const nsBack = ns ? Number(ns.ownBack ?? ns.ownRefunded ?? 0) + Number(ns.allowBack ?? ns.allowanceRefunded ?? 0) : 0;
          const share = nsBack > 0 ? nsBack : Math.abs(pd.delta || alloc[dk] || 0);
          nights[dk] = {
            ...n,
            refundedAmount: n.refundedAmount + share,
            pendingDelta: null,
            roomTypeId: pd.targetRoomTypeId,
            price: pd.targetPrice,
          };
        }
      }
      if (!sawAny && pending.kind === 'travel_refund') {
        // 兼容：无 pendingDelta 的补偿退款也按 target 记录
        for (const dk of keys) {
          if (nights[dk]) {
            nights[dk] = {
              ...nights[dk]!,
              refundedAmount: nights[dk]!.refundedAmount + Math.abs(alloc[dk] ?? 0),
              roomTypeId: pending.targetRoomTypeId,
              price: pending.targetPrice,
            };
          }
        }
      }
      void absSharetotal;
      this.st = {
        ...this.st,
        lodging: { ...ledger, stayNights: nights, pendingLodgingChange: null },
      };
      this.markPendingReceiptHandled(rc.pendingId);
      if (!this.persist()) {
        this.st = oldState;
        return false;
      }
      archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
      return true;
    }
    // rejected：完整回滚 lodging / stayNights / spent / dayPlan / pledge.roomTypeId / public
    const rs = pending.rollbackSnapshot;
    const here = this.cityOrNull(this.st.hereId);
    const oldLodging = rs.lodging ? clone(rs.lodging) : {
      ...ledger,
      stayNights: clone(rs.stayNights),
      pendingLodgingChange: null,
      value: (pending.fromLodging as unknown) as StayLodging['value'],
    };
    // 保证回滚快照内部不带挂起项
    const restoredLodging: StayLodging = {
      ...oldLodging,
      stayNights: clone(rs.stayNights),
      pendingLodgingChange: null,
      value: { ...oldLodging.value, ...(pending.fromLodging as Record<string, unknown>) } as StayLodging['value'],
    };
    this.st = {
      ...this.st,
      lodging: restoredLodging,
      spent: rs.spent,
      ...(rs.hadPledge && this.st.pledge
        ? { pledge: { ...this.st.pledge, roomTypeId: rs.pledgeRoomTypeId ?? roomTypeOf(restoredLodging.value).id } }
        : {}),
    };
    if (here && this.st.phase === 'staying' && rs.planLodging) {
      try {
        await this.rebuildPlan(this.worldNow(), 'full', 0, here, rs.planLodging as unknown as Lodging);
      } catch { /* 重建失败也要还原剩余字段 */ }
    }
    if (this.plan && rs.planLodging) {
      this.plan = { ...this.plan, lodging: { ...(rs.planLodging as unknown as Lodging) } };
    }
    this.st = { ...this.st, lodging: restoredLodging };
    this.markPendingReceiptHandled(rc.pendingId);
    if (!this.persist()) {
      this.st = oldState;
      return false;
    }
    archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
    return true;
  },

  async applyNightChargeReceipt(loc: LocatedReceipt, dateKey: string, ledger: StayLodging): Promise<boolean> {
    const rc = loc.receipt;
    const nights: Record<string, StayNightRecord> = { ...(ledger.stayNights ?? {}) };
    const rec = nights[dateKey];
    if (!rec) return false;
    const oldState = this.st;
    const pc = rec.pendingCharges?.[rc.pendingId];
    const ns = rc.nightShares?.[dateKey];
    const nsAmount = ns ? Number(ns.ownPaid ?? 0) + Number(ns.allowancePaid ?? 0) : 0;
    const amount = pc?.amount ?? (nsAmount > 0 ? nsAmount : 0);
    const nextIds = (rec.pendingChargeIds ?? []).filter((x) => x !== rc.pendingId);
    const nextCharges = { ...(rec.pendingCharges ?? {}) };
    delete nextCharges[rc.pendingId];
    if (rc.status === 'applied') {
      const paid = rc.ownPaid !== undefined || rc.allowancePaid !== undefined
        ? Number(rc.ownPaid ?? 0) + Number(rc.allowancePaid ?? 0)
        : amount;
      nights[dateKey] = {
        ...rec,
        confirmedPaidAmount: rec.confirmedPaidAmount + (paid > 0 ? paid : amount),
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
      if (amount > 0) this.st = { ...this.st, spent: Math.max(0, (this.st.spent ?? 0) - amount) };
    }
    this.st = { ...this.st, lodging: { ...ledger, stayNights: nights } };
    this.markPendingReceiptHandled(rc.pendingId);
    if (!this.persist()) {
      this.st = oldState;
      return false;
    }
    archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
    return true;
  },

  /**
   * 异常/重启重放导致生效房型应付总额与逐夜 net paid 不一致时，按稳定 compKey
   * 走同一住宿串行门控发出补偿票（补扣 travel_basic / 补退 travel_refund）。
   */
  reconcileLodgingBalance(): void {
    if (!this.shouldUseLifePending()) return;
    const ledger = this.st.lodging;
    if (!ledger || ledger.pendingLodgingChange) return;
    const nights = ledger.stayNights ?? {};
    if (Object.values(nights).some((n) => n.pendingDelta)) return;
    const paidUnconsumed = Object.entries(nights)
      .filter(([, n]) => n.consumed !== true && n.confirmedPaidAmount > 0 && !(n.pendingChargeIds?.length))
      .sort(([a], [b]) => a.localeCompare(b));
    if (!paidUnconsumed.length) return;
    const mismatch = paidUnconsumed.filter(([, n]) => Math.round(n.confirmedPaidAmount - n.refundedAmount) !== Math.round(n.price));
    if (!mismatch.length) return;
    const keys = mismatch.map(([dk]) => dk).sort();
    const deltas: Record<string, number> = {};
    let netDelta = 0;
    for (const dk of keys) {
      const n = nights[dk]!;
      const d = Math.round(n.price) - Math.round(n.confirmedPaidAmount - n.refundedAmount);
      deltas[dk] = d;
      netDelta += d;
    }
    if (netDelta === 0) return;
    const paidNet = paidUnconsumed.reduce((a, [, n]) => a + Math.round(n.confirmedPaidAmount - n.refundedAmount), 0);
    const expected = paidUnconsumed.reduce((a, [, n]) => a + Math.round(n.price), 0);
    const kind = netDelta > 0 ? 'travel_basic' : 'travel_refund';
    const compKey = `comp:${ledger.stayKey}:${ledger.changeVersion ?? 0}:${kind}:${Math.abs(netDelta)}:${keys.join(',')}:${expected}:${paidNet}`;
    const pendingId = `cp-${hashCode(compKey)}`;
    const rt = roomTypeOf(ledger.value).id;
    const targetPrice = (() => {
      const vals = keys.map((dk) => nights[dk]!.price);
      return Math.round(vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length));
    })();
    const nextNights: Record<string, StayNightRecord> = { ...nights };
    const shares = allocateNightShares(netDelta, keys);
    for (const dk of keys) {
      nextNights[dk] = {
        ...nights[dk]!,
        pendingDelta: {
          pendingId,
          delta: shares[dk] ?? 0,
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
      ...(this.cfg.moneyEnabled ? { spent: Math.max(0, (this.st.spent ?? 0) + netDelta) } : {}),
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

  /** 生成/维护 P1 旅行睡眠切片（固定起点 14h TTL，后续 tick 绝不滑动）。 */
  updateTravelSleepSlice(now: Date): void {
    const cur = this.st.travelSleepSlice ?? null;
    const realMs = this.realNow().getTime();
    const life = this.readLifeStateReadonly();
    const asleep = lifeIsAsleep(life, realMs);
    let next: TravelSleepSlice | null = cur;

    if (this.st.phase === 'home') {
      if (cur && cur.active) next = { ...cur, active: false, endedAtMs: realMs, endReason: 'home' };
    } else if (this.st.phase === 'staying') {
      const city = this.cityOrNull(this.st.hereId);
      const ledger = this.st.lodging;
      if (city && ledger) {
        const rt = roomTypeOf(ledger.value).id;
        const spec = ROOM_TYPES[rt];
        const fromMs = Date.parse(String(life?.asleepFrom ?? ''));
        if (asleep && Number.isFinite(fromMs) && fromMs <= realMs + 120_000) {
          const sessionId = life?.sleepSessionId
            ? String(life.sleepSessionId)
            : `stay:${ledger.stayKey}:${Math.round(fromMs)}`;
          const existing = cur && cur.active && cur.sleepSessionId === sessionId ? cur : null;
          next = buildTravelSleepSlice({
            sleepSessionId: sessionId,
            sleepTag: spec.sleepTag,
            roomTypeId: rt,
            startedAtMs: Math.min(fromMs, realMs),
            existing,
          });
          if (next && realMs >= next.expiresAtMs) {
            next = { ...next, active: false, endedAtMs: realMs, endReason: 'expired' };
          }
        } else if (cur && cur.active) {
          const expired = realMs >= cur.expiresAtMs;
          next = { ...cur, active: false, endedAtMs: realMs, endReason: expired ? 'expired' : 'early_wake' };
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
        const sessionId = `ride:${leg.id}`;
        let startedAtMs = cur && cur.sleepSessionId === sessionId ? cur.startedAtMs : NaN;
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
        const g = String(leg.seatId ?? leg.seat ?? '');
        const tag = leg.modeId === 'bus'
          ? 'sleep_travel_sleeper_bus'
          : (/scenic|观光/.test(g) ? 'sleep_travel_scenic_train' : 'sleep_travel_sleeper_train');
        const existing = cur && cur.sleepSessionId === sessionId ? cur : null;
        next = buildTravelSleepSlice({
          sleepSessionId: sessionId,
          sleepTag: tag,
          roomTypeId: null,
          modeId: leg.modeId,
          startedAtMs,
          existing,
        });
        if (next && realMs >= next.expiresAtMs) {
          next = { ...next, active: false, endedAtMs: realMs, endReason: 'expired' };
        }
      } else if (cur && cur.active) {
        const expired = realMs >= cur.expiresAtMs;
        next = { ...cur, active: false, endedAtMs: realMs, endReason: expired ? 'expired' : 'early_wake' };
      }
    } else if (cur && cur.active) {
      const expired = realMs >= cur.expiresAtMs;
      next = { ...cur, active: false, endedAtMs: realMs, endReason: expired ? 'expired' : 'early_wake' };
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
    // 只保留最近 50 趟，避免无限增长（正常 Life ACK 会及时裁剪）。
    return cur.slice(-50);
  },

  /** 读 life-public.json 的 ackedReturnTripIds / ackedReturnItemIds，裁剪已确认趟/条目。 */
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
      if (trips.has(b.tripId)) { changed = true; continue; }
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
      sleepArbitration: arbitration,
      pendingReturnBundles: this.st.pendingReturnBundles ?? [],
    };
  },
};
