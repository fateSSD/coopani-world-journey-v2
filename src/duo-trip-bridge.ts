/**
 * 单 34：双宠协商桥接消费（Journey 侧）。
 *
 * 只读 `<dataDir>/duo-agreed-trip.json`（仅 Duo 写），按约定逐站落地行程并写
 * `<dataDir>/duo-agreed-trip-receipts.json`（仅 Journey 写），所有执行均幂等。
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cityById, cityByName, type City } from './geo/cities.ts';
import { distanceKm } from './geo/distance.ts';
import type { ModeId } from './geo/modes.ts';
import { matchSpot } from './helpers.ts';
import type {
  DuoBridgePendingRoute,
  DuoBridgePendingStop,
  DuoBridgeReceipt,
  DuoBridgeState,
  Pledge,
} from './state.ts';

export const DUO_TICKET_FILE = 'duo-agreed-trip.json';
export const DUO_RECEIPTS_FILE = 'duo-agreed-trip-receipts.json';

interface BridgeLog {
  warn?: (msg: string) => void;
}

export interface DuoAgreementStop {
  stopIndex: number;
  cityId: string;
  city: string;
  days: number;
  preferredSpots?: string[];
}

export interface DuoAgreement {
  agreementId: string;
  tripId: string;
  roomId?: string;
  status: 'active' | 'cancelled';
  routeStops: DuoAgreementStop[];
  transportMode: string;
  budgetSplit: string;
  withPetId: string;
  withPetName: string;
  withPetIds: string[];
  withPetNames: string[];
  agreedAtMs: number;
}

interface DuoAgreementLike {
  agreementId: string;
  tripId?: string;
  transportMode: string;
  budgetSplit: string;
  withPetId: string;
  withPetName: string;
  withPetIds: string[];
  withPetNames: string[];
}

const MAX_RECEIPTS = 100;
const MAX_APPLIED = 200;
const MAX_PENDING_ROUTES = 2;

function clip(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function cleanStringArray(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const raw of v) {
    if (out.length >= maxItems) break;
    if (typeof raw !== 'string') continue;
    const s = raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
    if (!s || out.includes(s)) continue;
    out.push(s);
  }
  return out;
}

// v1 的同伴列表不含自己。名字只用于展示，不能凭名字补出 ID 或从多人里任选一位。
function singlePartner(a: DuoAgreementLike): string | undefined {
  const ids = new Set([a.withPetId, ...(a.withPetIds ?? [])].filter(Boolean));
  if (ids.size !== 1 || new Set(a.withPetNames).size > 1) return undefined;
  return ids.values().next().value;
}

/** 读取并校验指令票；文件缺失/坏 JSON/版本不符返回 null 并 log warn（不崩）。 */
export function readDuoTicketFile(dataDir: string, log?: BridgeLog): { agreements: DuoAgreement[]; updatedAtMs: number } | null {
  if (!dataDir) return null;
  const file = join(dataDir, DUO_TICKET_FILE);
  if (!existsSync(file)) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    log?.warn?.(`指令票 ${DUO_TICKET_FILE} JSON 损坏，已忽略（保留上次状态）。`);
    return null;
  }
  if (!raw || typeof raw !== 'object' || raw.schemaVersion !== 1 || !Array.isArray(raw.agreements)) {
    log?.warn?.(`指令票 ${DUO_TICKET_FILE} schema/版本不符，已忽略。`);
    return null;
  }
  const agreements: DuoAgreement[] = [];
  for (const item of raw.agreements) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const agreementId = clip(o.agreementId, 120);
    const tripId = clip(o.tripId, 120);
    if (!agreementId || !tripId) {
      log?.warn?.(`指令票条目缺少 agreementId/tripId，已跳过。`);
      continue;
    }
    const status = o.status === 'cancelled' ? 'cancelled' : (o.status === 'active' || o.status === undefined ? 'active' : null);
    if (!status) {
      log?.warn?.(`指令票 ${agreementId} status 非法，已跳过。`);
      continue;
    }
    if (!Array.isArray(o.routeStops) || !o.routeStops.length) {
      log?.warn?.(`指令票 ${agreementId} routeStops 非法，已跳过。`);
      continue;
    }
    /* 结构坏的数据保留下来交给 applyAgreedStop 写 MALFORMED_TICKET 回执（不静默丢）。 */
    const routeStops: DuoAgreementStop[] = [];
    for (const sr of o.routeStops) {
      if (!sr || typeof sr !== 'object') {
        routeStops.push({ stopIndex: routeStops.length, cityId: '', city: '', days: 0 });
        continue;
      }
      const s = sr as Record<string, unknown>;
      const cityId = clip(s.cityId, 64);
      const city = clip(s.city, 40);
      const daysNum = Number(s.days);
      const stopIndex = Number.isInteger(Number(s.stopIndex)) ? Math.max(0, Number(s.stopIndex)) : routeStops.length;
      routeStops.push({
        stopIndex,
        cityId,
        city,
        days: Number.isFinite(daysNum) ? daysNum : 0,
        ...(Array.isArray(s.preferredSpots)
          ? { preferredSpots: cleanStringArray(s.preferredSpots, 12, 40) }
          : {}),
      });
    }
    const withPetIds = cleanStringArray(o.withPetIds, 8, 64);
    const withPetNames = cleanStringArray(o.withPetNames, 8, 40);
    agreements.push({
      agreementId,
      tripId,
      ...(clip(o.roomId, 120) ? { roomId: clip(o.roomId, 120) } : {}),
      status,
      routeStops: routeStops.sort((a, b) => a.stopIndex - b.stopIndex),
      transportMode: clip(o.transportMode, 20) || '高铁',
      budgetSplit: clip(o.budgetSplit, 20) || 'AA',
      withPetId: clip(o.withPetId, 64) || withPetIds[0] || '',
      withPetName: clip(o.withPetName, 40) || withPetNames[0] || '',
      withPetIds: withPetIds.length ? withPetIds : (clip(o.withPetId, 64) ? [clip(o.withPetId, 64)] : []),
      withPetNames: withPetNames.length ? withPetNames : (clip(o.withPetName, 40) ? [clip(o.withPetName, 40)] : []),
      agreedAtMs: Number.isFinite(Number(o.agreedAtMs)) ? Math.floor(Number(o.agreedAtMs)) : 0,
    });
  }
  return {
    agreements,
    updatedAtMs: Number.isFinite(Number(raw.updatedAtMs)) ? Math.floor(Number(raw.updatedAtMs)) : 0,
  };
}

export function mapDuoTransportMode(mode?: string | null): ModeId | undefined {
  const m = String(mode ?? '');
  if (!m) return undefined;
  if (/高铁|动车|火车|铁路/.test(m)) return 'train';
  if (/飞机|飞/.test(m)) return 'plane';
  if (/长途汽车|巴士|大巴|公交|客车/.test(m)) return 'bus';
  if (/自驾|开车|汽车/.test(m)) return 'car';
  if (/轮|船/.test(m)) return 'ship';
  return undefined;
}

export function duoTransportModeWord(mode?: string | null): string {
  const id = mapDuoTransportMode(mode);
  if (id === 'train') return '高铁';
  if (id === 'plane') return '飞机';
  if (id === 'car') return '自驾';
  if (id === 'bus') return '大巴';
  if (id === 'ship') return '游轮';
  return '';
}

function emptyBridge(): DuoBridgeState {
  return { appliedAgreementIds: [], pendingRoutes: [], preferredSpots: {}, receipts: [] };
}

function ensureBridge(st: any): DuoBridgeState {
  const b = st?.duoBridge;
  if (!b || typeof b !== 'object') return emptyBridge();
  return {
    appliedAgreementIds: Array.isArray(b.appliedAgreementIds) ? b.appliedAgreementIds : [],
    pendingRoutes: Array.isArray(b.pendingRoutes) ? b.pendingRoutes : [],
    preferredSpots: b.preferredSpots && typeof b.preferredSpots === 'object' ? b.preferredSpots : {},
    receipts: Array.isArray(b.receipts) ? b.receipts : [],
  };
}

function addApplied(list: string[], id: string): string[] {
  if (list.includes(id)) return list;
  return [...list, id].slice(-MAX_APPLIED);
}

function receiptKey(r: { agreementId: string; stopIndex: number }): string {
  return `${r.agreementId}:${r.stopIndex}`;
}

function loggerOf(world: any): BridgeLog | undefined {
  return (world.log ?? world.host?.log) as BridgeLog | undefined;
}

/** 把 st.duoBridge.receipts 原子写入回执文件；与现有文件内容相同则跳过；失败保留 state 下轮重试。 */
export function flushDuoReceipts(world: any): boolean {
  const bridge = world.st?.duoBridge;
  if (!bridge || !Array.isArray(bridge.receipts) || !bridge.receipts.length) return true;
  try {
    const dataDir = String(world.opts?.dataDir || '');
    if (!dataDir) return false;
    const file = join(dataDir, DUO_RECEIPTS_FILE);
    const payload = {
      schemaVersion: 1,
      updatedAtMs: Date.now(),
      receipts: bridge.receipts.slice(-MAX_RECEIPTS).map((r: DuoBridgeReceipt) => ({
        agreementId: r.agreementId,
        stopIndex: r.stopIndex,
        status: r.status,
        ...(r.code ? { code: r.code } : {}),
        ...(r.reason ? { reason: r.reason } : {}),
        ...(r.cityId ? { cityId: r.cityId } : {}),
        appliedAtMs: r.appliedAtMs,
        worldAtMs: r.worldAtMs,
      })),
    };
    let existing: string | null = null;
    try {
      if (existsSync(file)) existing = readFileSync(file, 'utf8');
    } catch {
      existing = null;
    }
    if (existing !== null) {
      try {
        const parsed = JSON.parse(existing) as Record<string, unknown>;
        if (parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.receipts)) {
          const strip = (list: any[]) => JSON.stringify(list.map((r) => ({
            agreementId: r.agreementId,
            stopIndex: r.stopIndex,
            status: r.status,
            ...(r.code ? { code: r.code } : {}),
            ...(r.reason ? { reason: r.reason } : {}),
            ...(r.cityId ? { cityId: r.cityId } : {}),
            appliedAtMs: r.appliedAtMs,
            worldAtMs: r.worldAtMs,
          })));
          if (strip(parsed.receipts as any[]) === JSON.stringify(payload.receipts)) return true;
        }
      } catch {
        // rewrite corrupted file
      }
    }
    const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
    writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    renameSync(tmp, file);
    return true;
  } catch (err) {
    loggerOf(world)?.warn?.(`回执文件写入失败（state 保留，下轮重试）：${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

function commitReceipt(
  world: any,
  receiptInput: Omit<DuoBridgeReceipt, 'appliedAtMs' | 'worldAtMs'>,
  mutate?: (bridge: DuoBridgeState) => DuoBridgeState,
): void {
  const st = world.st;
  const bridge = ensureBridge(st);
  const key = receiptKey(receiptInput);
  let nextBridge = bridge;
  if (mutate) nextBridge = mutate(nextBridge);
  if (!nextBridge.receipts.some((r) => receiptKey(r) === key)) {
    const receipt: DuoBridgeReceipt = {
      agreementId: receiptInput.agreementId,
      stopIndex: receiptInput.stopIndex,
      status: receiptInput.status,
      ...(receiptInput.code ? { code: clip(receiptInput.code, 60) } : {}),
      ...(receiptInput.reason ? { reason: clip(receiptInput.reason, 300) } : {}),
      ...(receiptInput.cityId ? { cityId: clip(receiptInput.cityId, 64) } : {}),
      appliedAtMs: Date.now(),
      worldAtMs: receiptInput.worldAtMs,
    };
    nextBridge = { ...nextBridge, receipts: [...nextBridge.receipts, receipt].slice(-MAX_RECEIPTS) };
  }
  world.st = { ...world.st, duoBridge: nextBridge };
  world.persist();
  flushDuoReceipts(world);
}

/** 回执/状态里的城市 id 统一成规范英文 id；只有认不出时才退回原值。 */
function canonicalCityIdOf(stop: { cityId?: unknown; city?: unknown } | null | undefined): string {
  const rawId = clip(stop?.cityId, 64);
  const rawName = clip(stop?.city, 40);
  return cityById(rawId)?.id ?? cityByName(rawName)?.id ?? rawId;
}

interface ApplyResult {
  status: 'applied' | 'rejected';
  code?: string;
  reason?: string;
  cityId?: string;
}

export async function applyAgreedStop(
  world: any,
  agreement: DuoAgreementLike,
  stop: DuoAgreementStop,
  now: Date,
  tickets: readonly DuoAgreement[] = [],
): Promise<ApplyResult> {
  const reject = (code: string, reason: string, cityId?: string): ApplyResult => ({
    status: 'rejected',
    code,
    reason,
    ...(cityId ? { cityId } : {}),
  });
  const cityId = clip(stop?.cityId, 64);
  const partner = singlePartner(agreement);
  if (!partner || tickets.some((a) => a.agreementId === agreement.agreementId && singlePartner(a) !== partner)) {
    return reject('MALFORMED_TICKET', '无法确认唯一的同伴，这张双人旅票已停用。请重新约定。', cityId);
  }
  const cityNameRaw = clip(stop?.city, 40);
  const daysNum = Number(stop?.days);
  if (!cityNameRaw || !Number.isInteger(daysNum) || daysNum < 1 || daysNum > 14) {
    return reject('MALFORMED_TICKET', '约定票站点字段非法（缺少城市或天数不在 1..14）。', cityId || undefined);
  }
  const dest: City | null = cityById(cityId) ?? cityByName(cityNameRaw);
  if (!dest) {
    return reject('UNKNOWN_CITY', `未知城市：「${cityNameRaw}」（${cityId}）不在内置城市表中。`, cityId);
  }
  /* 单 34 P0：后续一律写规范英文 cityId（pledge/preferredSpots/回执），原 stop.cityId 只留错误信息。 */
  const canonicalCityId = dest.id;
  const here: City = world.cityOrNull(world.st.hereId) ?? world.resolveHome().city;
  const km = Math.round(distanceKm(here, dest));
  const crossBorder = here.country !== dest.country;
  const modeId = mapDuoTransportMode(agreement.transportMode);
  /* 单 43：自有资金出游硬门槛，拒绝时写 rejected 回执、不落约定。 */
  const lifeGate = typeof world.lifeTravelGateCheck === 'function' ? world.lifeTravelGateCheck('accept') : { ok: true, code: '', reason: '' };
  if (!lifeGate.ok) return reject(String(lifeGate.code), String(lifeGate.reason), canonicalCityId);
  const wc = world.travelWillingCheck({
    legs: [{ from: here, to: dest, km, crossBorder }],
    days: daysNum,
    to: dest,
    kind: 'accept',
    modeId,
  });
  if (!wc || !wc.ok) {
    return reject(
      String(wc?.code || 'STAY'),
      String(wc?.reason || '旅费或出行意愿不足，无法接受这趟同行约定。'),
      canonicalCityId,
    );
  }

  const partnerName = agreement.withPetName || agreement.withPetId || '';
  const withPets = Array.isArray(agreement.withPetNames) && agreement.withPetNames.length
    ? [...agreement.withPetNames]
    : (partnerName ? [partnerName] : []);
  const withPetIds = Array.isArray(agreement.withPetIds) && agreement.withPetIds.length
    ? [...agreement.withPetIds]
    : (agreement.withPetId ? [agreement.withPetId] : []);
  const pledge: Pledge = {
    cityId: canonicalCityId,
    days: daysNum,
    withPet: partnerName,
    withPets,
    withPetIds,
    inviteId: `duo:${agreement.agreementId}:${stop.stopIndex}`,
    acceptedAt: now.toISOString(),
    arrivedAt: null,
    ...(modeId ? { modeId } : {}),
  };

  const allSpots = [...dest.slots, ...dest.spots];
  const cleanedSpots: string[] = [];
  for (const raw of Array.isArray(stop.preferredSpots) ? stop.preferredSpots : []) {
    const hit = matchSpot(allSpots, String(raw ?? ''));
    if (hit && !cleanedSpots.includes(hit)) {
      if (cleanedSpots.length >= 12) break;
      cleanedSpots.push(hit);
    }
  }

  const prevPledge = world.st.pledge;
  const prevBridge = ensureBridge(world.st);
  const prevPrefEntry = prevBridge.preferredSpots[canonicalCityId];
  let spotsChanged = false;
  let nextBridge: DuoBridgeState = prevBridge;
  if (cleanedSpots.length) {
    spotsChanged = true;
    nextBridge = {
      ...prevBridge,
      preferredSpots: {
        ...prevBridge.preferredSpots,
        [canonicalCityId]: {
          agreementId: agreement.agreementId,
          spots: cleanedSpots,
          recordedAtIso: now.toISOString(),
        },
      },
    };
  }
  world.st = { ...world.st, pledge, duoBridge: nextBridge };
  world.persist();

  let goRes: { text: string; isError?: boolean };
  try {
    /*
     * 传空 modeWord：goTo 对「已持有同城 pledge + 点名 modeWord」会走改走法（rebookMode）
     * 只记偏好不动身；空 modeWord 会走正常出发，并由 depart() 的 pledgedMode 沿用 pledge.modeId。
     */
    goRes = await world.goTo(dest.name, '');
  } catch (err) {
    goRes = { text: err instanceof Error ? err.message : String(err), isError: true };
  }
  if (goRes?.isError) {
    const curBridge = ensureBridge(world.st);
    let restoredPrefs = curBridge.preferredSpots;
    if (spotsChanged) {
      restoredPrefs = { ...curBridge.preferredSpots };
      if (prevPrefEntry) restoredPrefs[canonicalCityId] = prevPrefEntry;
      else delete restoredPrefs[canonicalCityId];
    }
    world.st = {
      ...world.st,
      pledge: prevPledge,
      duoBridge: { ...curBridge, preferredSpots: restoredPrefs },
    };
    world.persist();
    return reject('GO_TO_FAILED', String(goRes.text || '出发失败'), canonicalCityId);
  }
  return { status: 'applied', cityId: canonicalCityId };
}

function pendingRouteFromAgreement(agreement: DuoAgreement, acceptedAtIso: string): DuoBridgePendingRoute {
  const stops: DuoBridgePendingStop[] = agreement.routeStops.slice(0, 3).map((s) => ({
    stopIndex: s.stopIndex,
    cityId: canonicalCityIdOf(s),
    city: s.city,
    days: s.days,
    preferredSpots: Array.isArray(s.preferredSpots) ? [...s.preferredSpots] : [],
  }));
  return {
    agreementId: agreement.agreementId,
    ...(agreement.tripId ? { tripId: agreement.tripId } : {}),
    meta: {
      withPetId: agreement.withPetId,
      withPetName: agreement.withPetName,
      withPetIds: [...agreement.withPetIds],
      withPetNames: [...agreement.withPetNames],
      transportMode: agreement.transportMode,
      budgetSplit: agreement.budgetSplit,
    },
    stops,
    nextIndex: 1,
    acceptedAtIso,
  };
}

function hasReceipt(bridge: DuoBridgeState, agreementId: string, stopIndex: number): boolean {
  const key = `${agreementId}:${stopIndex}`;
  return bridge.receipts.some((r) => receiptKey(r) === key);
}

async function progressOnePendingRoute(world: any, now: Date, tickets: readonly DuoAgreement[]): Promise<boolean> {
  const st = world.st;
  if (st.phase !== 'home' || st.pledge !== null) return false;
  const bridge = ensureBridge(st);
  if (!bridge.pendingRoutes.length) return false;
  const route = bridge.pendingRoutes[0];
  const stop = route.stops[route.nextIndex];
  if (!stop) {
    const next = addApplied(bridge.appliedAgreementIds, route.agreementId);
    world.st = {
      ...world.st,
      duoBridge: {
        ...bridge,
        pendingRoutes: bridge.pendingRoutes.filter((r) => r.agreementId !== route.agreementId),
        appliedAgreementIds: next,
      },
    };
    world.persist();
    return true;
  }
  if (hasReceipt(bridge, route.agreementId, stop.stopIndex)) {
    /* 已终结的站点回执不得重复执行，直接推进/清理。 */
    const nextIdx = route.nextIndex + 1;
    const done = nextIdx >= route.stops.length;
    world.st = {
      ...world.st,
      duoBridge: {
        ...bridge,
        pendingRoutes: done
          ? bridge.pendingRoutes.filter((r) => r.agreementId !== route.agreementId)
          : bridge.pendingRoutes.map((r) => (r.agreementId === route.agreementId ? { ...r, nextIndex: nextIdx } : r)),
        appliedAgreementIds: done ? addApplied(bridge.appliedAgreementIds, route.agreementId) : bridge.appliedAgreementIds,
      },
    };
    world.persist();
    return true;
  }
  const agreementLike: DuoAgreementLike = {
    agreementId: route.agreementId,
    tripId: route.tripId,
    transportMode: route.meta.transportMode,
    budgetSplit: route.meta.budgetSplit,
    withPetId: route.meta.withPetId,
    withPetName: route.meta.withPetName,
    withPetIds: route.meta.withPetIds,
    withPetNames: route.meta.withPetNames,
  };
  const result = await applyAgreedStop(world, agreementLike, stop, now, tickets);
  if (result.status === 'rejected') {
    commitReceipt(
      world,
      {
        agreementId: route.agreementId,
        stopIndex: stop.stopIndex,
        status: 'rejected',
        ...(result.code ? { code: result.code } : {}),
        ...(result.reason ? { reason: result.reason } : {}),
        ...(result.cityId || stop.cityId ? { cityId: result.cityId || stop.cityId } : {}),
        worldAtMs: now.getTime(),
      },
      (b) => ({
        ...b,
        pendingRoutes: b.pendingRoutes.filter((r) => r.agreementId !== route.agreementId),
        appliedAgreementIds: addApplied(b.appliedAgreementIds, route.agreementId),
      }),
    );
    return true;
  }
  const nextIdx = route.nextIndex + 1;
  const done = nextIdx >= route.stops.length;
  commitReceipt(
    world,
    {
      agreementId: route.agreementId,
      stopIndex: stop.stopIndex,
      status: 'applied',
      cityId: result.cityId || stop.cityId,
      worldAtMs: now.getTime(),
    },
    (b) => ({
      ...b,
      pendingRoutes: done
        ? b.pendingRoutes.filter((r) => r.agreementId !== route.agreementId)
        : b.pendingRoutes.map((r) => (r.agreementId === route.agreementId ? { ...r, nextIndex: nextIdx } : r)),
      appliedAgreementIds: done ? addApplied(b.appliedAgreementIds, route.agreementId) : b.appliedAgreementIds,
    }),
  );
  return true;
}

async function consumeInner(world: any, now: Date): Promise<void> {
  /* 崩溃恢复：把 state 中已记录但尚未落盘的回执补写到文件。 */
  flushDuoReceipts(world);

  const ticket = readDuoTicketFile(String(world.opts?.dataDir || ''), loggerOf(world));
  const agreements = ticket && ticket.agreements.length
    ? [...ticket.agreements].sort((a, b) => a.agreedAtMs - b.agreedAtMs)
    : [];

  /* 先处理取消：即使该 agreement 已进入多站 pendingRoutes 队列，也移除并记 ignored/CANCELLED。 */
  for (const a of agreements) {
    if (a.status !== 'cancelled') continue;
    const bridge = ensureBridge(world.st);
    const existingPending = bridge.pendingRoutes.find((r) => r.agreementId === a.agreementId);
    if (existingPending) {
      const stop = existingPending.stops[existingPending.nextIndex] ?? existingPending.stops[0];
      const cancelledCityId = canonicalCityIdOf(stop);
      commitReceipt(
        world,
        {
          agreementId: a.agreementId,
          stopIndex: stop?.stopIndex ?? existingPending.nextIndex,
          status: 'ignored',
          code: 'CANCELLED',
          reason: '约定已取消（CANCELLED），后续站点不再执行。',
          ...(cancelledCityId ? { cityId: cancelledCityId } : {}),
          worldAtMs: now.getTime(),
        },
        (b) => ({
          ...b,
          pendingRoutes: b.pendingRoutes.filter((r) => r.agreementId !== a.agreementId),
          appliedAgreementIds: addApplied(b.appliedAgreementIds, a.agreementId),
        }),
      );
      continue;
    }
    if (bridge.appliedAgreementIds.includes(a.agreementId)) continue;
    const firstStop = a.routeStops[0]!;
    commitReceipt(
      world,
      {
        agreementId: a.agreementId,
        stopIndex: firstStop.stopIndex,
        status: 'ignored',
        code: 'CANCELLED',
        reason: '约定已取消（CANCELLED）。',
        cityId: canonicalCityIdOf(firstStop),
        worldAtMs: now.getTime(),
      },
      (b) => ({ ...b, appliedAgreementIds: addApplied(b.appliedAgreementIds, a.agreementId) }),
    );
  }

  const progressed = await progressOnePendingRoute(world, now, agreements);
  if (progressed) return;

  for (const a of agreements) {
    if (a.status === 'cancelled') continue;
    const st = world.st;
    const bridge = ensureBridge(st);
    if (bridge.pendingRoutes.some((r) => r.agreementId === a.agreementId)) continue;
    if (bridge.appliedAgreementIds.includes(a.agreementId)) continue;

    const firstStop = a.routeStops[0]!;
    if (!firstStop || a.routeStops.length > 3) {
      const malformedCityId = firstStop ? canonicalCityIdOf(firstStop) : '';
      commitReceipt(
        world,
        {
          agreementId: a.agreementId,
          stopIndex: firstStop?.stopIndex ?? 0,
          status: 'rejected',
          code: 'MALFORMED_TICKET',
          reason: '约定票站点数量非法（必须 1..3 站）。',
          ...(malformedCityId ? { cityId: malformedCityId } : {}),
          worldAtMs: now.getTime(),
        },
        (b) => ({ ...b, appliedAgreementIds: addApplied(b.appliedAgreementIds, a.agreementId) }),
      );
      continue;
    }
    if (bridge.receipts.some((r) => r.agreementId === a.agreementId && r.status !== 'applied')) {
      /* 上次已终结（rejected/ignored）：幂等不再执行。 */
      world.st = {
        ...world.st,
        duoBridge: { ...ensureBridge(world.st), appliedAgreementIds: addApplied(ensureBridge(world.st).appliedAgreementIds, a.agreementId) },
      };
      world.persist();
      continue;
    }

    const blockedCode = world.st.pledge !== null
      ? 'PLEDGE_EXISTS'
      : (world.st.phase === 'traveling' || bridge.pendingRoutes.length > 0 || (world.st.phase !== 'home' && world.st.phase !== 'staying'))
        ? 'TRAVEL_IN_PROGRESS'
        : '';
    if (blockedCode) {
      const reason = blockedCode === 'PLEDGE_EXISTS'
        ? '当前已有生效中的同行约定（Pledge），暂不能接受新的双宠约定。'
        : '当前已有进行中的行程或待执行路线（TRAVEL_IN_PROGRESS），暂不能落地新的双宠约定。';
      commitReceipt(
        world,
        {
          agreementId: a.agreementId,
          stopIndex: firstStop.stopIndex,
          status: 'rejected',
          code: blockedCode,
          reason,
          cityId: canonicalCityIdOf(firstStop),
          worldAtMs: now.getTime(),
        },
        (b) => ({ ...b, appliedAgreementIds: addApplied(b.appliedAgreementIds, a.agreementId) }),
      );
      continue;
    }

    const result = await applyAgreedStop(world, a, firstStop, now, agreements);
    if (result.status === 'rejected') {
      commitReceipt(
        world,
        {
          agreementId: a.agreementId,
          stopIndex: firstStop.stopIndex,
          status: 'rejected',
          ...(result.code ? { code: result.code } : {}),
          ...(result.reason ? { reason: result.reason } : {}),
          cityId: result.cityId || firstStop.cityId,
          worldAtMs: now.getTime(),
        },
        (b) => ({ ...b, appliedAgreementIds: addApplied(b.appliedAgreementIds, a.agreementId) }),
      );
      continue;
    }

    if (a.routeStops.length > 1) {
      commitReceipt(
        world,
        {
          agreementId: a.agreementId,
          stopIndex: firstStop.stopIndex,
          status: 'applied',
          cityId: result.cityId || firstStop.cityId,
          worldAtMs: now.getTime(),
        },
        (b) => {
          const pendingRoutes = b.pendingRoutes.some((r) => r.agreementId === a.agreementId)
            ? b.pendingRoutes
            : [...b.pendingRoutes, pendingRouteFromAgreement(a, now.toISOString())].slice(0, MAX_PENDING_ROUTES);
          return { ...b, pendingRoutes };
        },
      );
    } else {
      commitReceipt(
        world,
        {
          agreementId: a.agreementId,
          stopIndex: firstStop.stopIndex,
          status: 'applied',
          cityId: result.cityId || firstStop.cityId,
          worldAtMs: now.getTime(),
        },
        (b) => ({ ...b, appliedAgreementIds: addApplied(b.appliedAgreementIds, a.agreementId) }),
      );
    }
  }
}

export const duoBridgeMethods: Record<string, any> = {
  /** 单 34：Journey tick 中幂等消费双宠约定指令票（异常只 log 不抛）。 */
  async consumeDuoAgreements(this: any, now: Date = this.worldNow?.() ?? new Date()): Promise<void> {
    try {
      await consumeInner(this, now);
    } catch (err) {
      loggerOf(this)?.warn?.(`双宠约定桥消费异常：${err instanceof Error ? err.message : String(err)}`);
    }
  },
};
