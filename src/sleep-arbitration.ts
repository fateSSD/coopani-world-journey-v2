/**
 * 单 37 Journey 侧：桌宠睡眠三级只读仲裁（P1 > P2 > P3）与结构化房型/卧室系数。
 *
 * 只读：本模块不写 Life 状态，也不产生任何遥控按钮。
 * Life 侧在 state.ts 的 advance() 与 broadcastLife() 中调用同一套纯函数逻辑，
 * 并把结果写入 life-public.json 的 sleepSlice；Journey 侧只负责产出 travelSleepSlice
 * 与结构化系数，供 Life 读取，打破「Journey 反读 Life asleepUntil」的反馈环。
 */
import { ROOM_TYPE_IDS, roomTypeOf, type RoomTypeId, type RoomTypeSpec } from './plan/lodging.ts';

export const TRAVEL_SLEEP_TTL_MS = 14 * 3_600_000;

export type SleepArbitrationLevel = 'P1_travel' | 'P2_home' | 'P3_awake';

export interface TravelSleepSlice {
  readonly active: boolean;
  readonly sleepSessionId: string;
  readonly sleepTag: string;
  readonly roomTypeId: string | null;
  readonly modeId?: string;
  /** 行程/车次 ID 单独存字段（睡眠会话 ID 必须与 Life 真实 sleepSessionId 一致）。 */
  readonly legId?: string | null;
  readonly rideId?: string | null;
  readonly tripId?: string | null;
  readonly stayKey?: string | null;
  readonly startedAtMs: number;
  /** Life 已知的本次自然到点醒时刻（真实入睡起点的 planned wake）。 */
  readonly plannedWakeAtMs?: number | null;
  readonly expiresAtMs: number;
  readonly endedAtMs?: number | null;
  readonly endReason?: 'early_wake' | 'natural_wake' | 'expired' | 'home' | 'session_replaced' | null;
}

/** 单 37 返修：同次有效睡段历史（醒来按历史有效区间幂等结算恢复一次，不延长实时 P1）。 */
export interface ValidSleepSegment {
  readonly sleepSessionId: string;
  /** 与 Life `SleepSegmentRecord.sessionId` 对齐的别名。 */
  readonly sessionId?: string;
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  readonly durationMs?: number;
  readonly roomTypeId: string | null;
  readonly sleepTag: string;
  readonly legId?: string | null;
  readonly wakeReason: 'natural_wake' | 'early_wake' | 'home' | 'expired';
  readonly naturalWake?: boolean;
}

/** Life 侧 home-decor 卧室家具的 nightDecayRelief（只读镜像；用于 P2 与 P1 归零对照）。 */
export const HOME_BEDROOM_RELIEF_TABLE: Readonly<Record<string, number>> = {
  bd_bed_single: 0.05,
  bd_bed_whale: 0.12,
  bd_humidifier: 0.06,
  bd_ac_sleep: 0.15,
  bd_curtain_blackout: 0.04,
};

export const HOME_NIGHT_DECAY_RELIEF_CAP = 0.30;

/** 5 张床具 PNG 九层夹心的图层槽位预留（P2 居家才启用）。 */
export const BED_LAYER_SLOTS = [
  'bedLayer:single', 'bedLayer:whale', 'bedLayer:loft', 'bedLayer:tatami', 'bedLayer:camp',
] as const;

export interface SleepNightRecovery {
  readonly roomTypeId: string | null;
  readonly sleepTag: string | null;
  readonly fatigueExtraRelief: number;
  readonly cozyDelta: number;
  readonly inspirationKind: string | null;
  readonly priceQuality: 'unverified';
}

export interface LifeSleepStateLike {
  readonly asleepFrom?: string | null;
  readonly asleepUntil?: string | null;
  readonly activity?: { readonly id?: string; readonly kind?: string; readonly label?: string; readonly until?: string } | null;
  readonly vitals?: Record<string, number>;
  readonly homeDecor?: {
    readonly ownedIds?: readonly string[];
    readonly placed?: Readonly<Record<string, string>>;
  } | null;
  readonly homeNightDecayRelief?: number;
  readonly nightDecayRelief?: number;
  readonly sleepSessionId?: string | null;
  readonly lastSleepWake?: { readonly sessionId?: string; readonly reason?: 'enough' | 'hungry' | 'short' | string } | null;
  readonly earlyWakeSessionId?: string | null;
  /** 单 37 复验返修：Life 最近一次有效睡段（含真实 endedAtMs / naturalWake，与 Life SleepSegmentRecord 对齐）。 */
  readonly lastSleepSegment?: {
    readonly sessionId?: string;
    readonly startedAtMs?: number;
    readonly endedAtMs?: number;
    readonly durationMs?: number;
    readonly naturalWake?: boolean;
    readonly endReason?: string;
  } | null;
  readonly validSleepSegments?: readonly ValidSleepSegment[];
  readonly atHome?: boolean;
}

export interface JourneySleepViewLike {
  readonly phase?: string;
  readonly travelSleepSlice?: TravelSleepSlice | null;
  readonly hotelTier?: string | null;
  readonly roomTypeId?: string | null;
  readonly appliedSleepSessionIds?: readonly string[];
}

export interface SleepArbitrationSlice {
  readonly level: SleepArbitrationLevel;
  readonly asleep: boolean;
  readonly sleepSessionId: string | null;
  readonly sleepTag: string | null;
  readonly roomTypeId: string | null;
  readonly startedAtMs: number | null;
  readonly expiresAtMs: number | null;
  readonly applyHomeBedBonus: boolean;
  /** P1 严格归 0；P2 沿用居家床具 nightDecayRelief；P3 为 0。 */
  readonly nightDecayRelief: number;
  readonly nightRecovery: SleepNightRecovery | null;
  readonly sleepLinkUnlocked: boolean;
  readonly bedLayerPngSlot: string | null;
  /** 按 sleepSessionId 幂等：同一次睡眠结算只应生效一次（Life 侧按此键去重写入）。 */
  readonly recoveryAppliedKey: string | null;
  readonly shouldApplyRecovery: boolean;
  readonly reason: string;
}

/** Life isAsleep 的纯只读镜像：必须同时有 asleepFrom 与 asleepUntil 且 asleepUntil > now。 */
export function lifeIsAsleep(state: LifeSleepStateLike | null | undefined, nowMs: number): boolean {
  if (!state) return false;
  const f = Date.parse(String(state.asleepFrom ?? ''));
  const u = Date.parse(String(state.asleepUntil ?? ''));
  return Number.isFinite(f) && Number.isFinite(u) && u > f && u > nowMs;
}

export function computeHomeNightDecayRelief(state: LifeSleepStateLike | null | undefined): number {
  if (!state) return 0;
  const explicit = Number(state.homeNightDecayRelief ?? state.nightDecayRelief);
  if (Number.isFinite(explicit) && explicit > 0) {
    return Math.min(HOME_NIGHT_DECAY_RELIEF_CAP, Math.max(0, explicit));
  }
  const owned = new Set<string>([
    ...(Array.isArray(state.homeDecor?.ownedIds) ? state.homeDecor!.ownedIds! : []),
    ...Object.values(state.homeDecor?.placed ?? {}),
  ]);
  let sum = 0;
  for (const [id, relief] of Object.entries(HOME_BEDROOM_RELIEF_TABLE)) {
    if (owned.has(id)) sum += relief;
  }
  return Math.min(HOME_NIGHT_DECAY_RELIEF_CAP, Math.round(sum * 1000) / 1000);
}

export function nightRecoveryForRoom(roomTypeId: string | null | undefined): SleepNightRecovery | null {
  if (!roomTypeId) return null;
  const id = ROOM_TYPE_IDS.includes(roomTypeId as RoomTypeId) ? (roomTypeId as RoomTypeId) : null;
  if (!id) return null;
  const spec: RoomTypeSpec = roomTypeOf(id);
  return {
    roomTypeId: spec.id,
    sleepTag: spec.sleepTag,
    fatigueExtraRelief: spec.fatigueExtraRelief,
    cozyDelta: spec.cozyDelta,
    inspirationKind: spec.inspirationKind ?? null,
    priceQuality: 'unverified',
  };
}

/**
 * 三级只读仲裁核心。
 * P1 生效四条件同时成立：同一次 sleepSessionId、Life 尚未早醒（isAsleep 且未被标记早醒结束）、
 * j.phase !== 'home'、nowMs < expiresAtMs（固定起点 14h TTL，绝不顺延）。
 */
export function resolveSleepArbitrationSlice(
  state: LifeSleepStateLike | null | undefined,
  journeyView: JourneySleepViewLike | null | undefined,
  nowMs: number,
): SleepArbitrationSlice {
  const asleep = lifeIsAsleep(state, nowMs);
  const slice = journeyView?.travelSleepSlice ?? null;
  const phase = String(journeyView?.phase ?? 'home');
  const stateSession = typeof state?.sleepSessionId === 'string' && state.sleepSessionId.trim()
    ? state.sleepSessionId.trim()
    : null;
  const rawSliceSession = slice && typeof slice.sleepSessionId === 'string' ? slice.sleepSessionId.trim() : '';
  // 单 37 返修：空/缺失 Life 会话绝不命中 P1；必须同一非空 sleepSessionId；
  // 旧档 synthetic ride:/stay: 仅在真实睡段与切片时间窗重叠时按共同规则迁移到当前真实会话与真实起点。
  let timingStart = slice ? Number(slice.startedAtMs) : NaN;
  let timingExpires = slice && Number.isFinite(Number(slice.expiresAtMs)) ? Number(slice.expiresAtMs) : NaN;
  let legacySynthetic = false;
  if (slice && stateSession && rawSliceSession) {
    if (/^(?:ride|stay):/.test(rawSliceSession)) {
      const realFrom = Date.parse(String(state?.asleepFrom ?? ''));
      const sliceStart = Number(slice.startedAtMs);
      const sliceExp = Number.isFinite(Number(slice.expiresAtMs)) ? Number(slice.expiresAtMs) : sliceStart + TRAVEL_SLEEP_TTL_MS;
      const overlap = Number.isFinite(realFrom)
        && (!Number.isFinite(sliceStart) || sliceStart <= realFrom + TRAVEL_SLEEP_TTL_MS)
        && (!Number.isFinite(sliceExp) || sliceExp >= realFrom);
      if (overlap) {
        legacySynthetic = true;
        timingStart = realFrom;
        timingExpires = realFrom + TRAVEL_SLEEP_TTL_MS;
      }
    }
  }
  const sameSession = Boolean(
    slice
    && rawSliceSession
    && stateSession
    && (legacySynthetic || stateSession === rawSliceSession),
  );
  const effectiveSession = stateSession;
  const naturalEndMs = slice && slice.endReason === 'natural_wake' && Number.isFinite(Number(slice.endedAtMs))
    ? Number(slice.endedAtMs)
    : null;
  const hasNaturalHistory = Boolean(slice && naturalEndMs !== null && nowMs < naturalEndMs);
  // 自然到点醒的历史有效区间可结算恢复；真早醒/过期/回家/换会话立即释放。
  const earlyWake = Boolean(
    slice
    && effectiveSession
    && (state?.earlyWakeSessionId === effectiveSession
      || (state?.lastSleepWake?.sessionId === effectiveSession
        && state?.lastSleepWake?.reason !== 'enough'
        && slice.endReason !== 'natural_wake')),
  );
  const sliceUsable = Boolean(
    slice
    && (slice.active
      || slice.endReason === 'natural_wake'
      || slice.endReason == null)
    && slice.endReason !== 'early_wake'
    && slice.endReason !== 'expired'
    && slice.endReason !== 'home'
    && slice.endReason !== 'session_replaced',
  );
  const validWindowEnd = slice
    ? Math.min(
        Number.isFinite(timingExpires) ? timingExpires : Infinity,
        naturalEndMs !== null ? naturalEndMs : Infinity,
      )
    : -Infinity;
  const inWindow = Boolean(
    slice
    && Number.isFinite(timingStart)
    && Number.isFinite(timingExpires)
    && nowMs >= timingStart
    && nowMs < validWindowEnd,
  );
  const base = {
    asleep,
    sleepSessionId: effectiveSession ?? slice?.sleepSessionId ?? null,
    sleepTag: slice?.sleepTag ?? null,
    roomTypeId: slice?.roomTypeId ?? null,
    startedAtMs: Number.isFinite(timingStart) ? timingStart : (slice?.startedAtMs ?? null),
    expiresAtMs: Number.isFinite(timingExpires) ? timingExpires : (slice?.expiresAtMs ?? null),
  };

  const p1 = Boolean(
    slice
    && sliceUsable
    && sameSession
    && phase !== 'home'
    && !earlyWake
    && inWindow
    && (asleep || hasNaturalHistory),
  );
  if (p1 && slice) {
    const appliedIds = new Set(journeyView?.appliedSleepSessionIds ?? []);
    const recovery = nightRecoveryForRoom(slice.roomTypeId ?? journeyView?.roomTypeId);
    const recoverySession = effectiveSession ?? slice.sleepSessionId;
    const shouldApply = !appliedIds.has(recoverySession);
    return {
      level: 'P1_travel',
      ...base,
      applyHomeBedBonus: false,
      nightDecayRelief: 0,
      nightRecovery: recovery,
      sleepLinkUnlocked: false,
      bedLayerPngSlot: null,
      recoveryAppliedKey: shouldApply ? recoverySession : null,
      shouldApplyRecovery: shouldApply,
      reason: hasNaturalHistory && !asleep
        ? '旅行睡眠 P1（自然到点醒历史有效睡段，醒点幂等结算恢复一次）'
        : '旅行睡眠 P1：同 sleepSessionId、未早醒、非居家、固定起点 14h 内',
    };
  }

  const atHome = phase === 'home' || state?.atHome === true;
  if (asleep && atHome) {
    const relief = computeHomeNightDecayRelief(state);
    const bedLayer = (() => {
      const owned = state?.homeDecor?.ownedIds ?? [];
      if (owned.includes('bd_bed_whale')) return BED_LAYER_SLOTS[1]!;
      for (let i = 2; i < BED_LAYER_SLOTS.length; i++) {
        if (owned.includes(BED_LAYER_SLOTS[i]!)) return BED_LAYER_SLOTS[i]!;
      }
      return BED_LAYER_SLOTS[0]!;
    })();
    return {
      level: 'P2_home',
      ...base,
      sleepSessionId: state?.sleepSessionId ?? slice?.sleepSessionId ?? null,
      startedAtMs: Number.isFinite(Date.parse(String(state?.asleepFrom ?? ''))) ? Date.parse(String(state?.asleepFrom)) : base.startedAtMs,
      expiresAtMs: Number.isFinite(Date.parse(String(state?.asleepUntil ?? ''))) ? Date.parse(String(state?.asleepUntil)) : base.expiresAtMs,
      applyHomeBedBonus: true,
      nightDecayRelief: relief,
      nightRecovery: null,
      sleepLinkUnlocked: true,
      bedLayerPngSlot: bedLayer,
      recoveryAppliedKey: null,
      shouldApplyRecovery: false,
      reason: '居家睡眠 P2：沿用床具 nightDecayRelief 与 sleepLinkUnlocked',
    };
  }

  return {
    level: 'P3_awake',
    ...base,
    sleepSessionId: state?.sleepSessionId ?? null,
    sleepTag: null,
    roomTypeId: null,
    applyHomeBedBonus: false,
    nightDecayRelief: 0,
    nightRecovery: null,
    sleepLinkUnlocked: false,
    bedLayerPngSlot: null,
    recoveryAppliedKey: null,
    shouldApplyRecovery: false,
    reason: earlyWake ? '早醒结束，立即降级 P3' : (slice && nowMs >= slice.expiresAtMs ? '超过 14h 固定起点 TTL，降级 P3' : '清醒态 P3'),
  };
}

export function buildTravelSleepSlice(input: {
  sleepSessionId?: string;
  sleepTag: string;
  roomTypeId?: string | null;
  modeId?: string;
  legId?: string | null;
  rideId?: string | null;
  tripId?: string | null;
  stayKey?: string | null;
  plannedWakeAtMs?: number | null;
  startedAtMs: number;
  existing?: TravelSleepSlice | null;
}): TravelSleepSlice {
  const startedAtMs = Math.round(input.startedAtMs);
  const sessionId = input.sleepSessionId
    || `${input.modeId ? `ride:${input.modeId}` : 'stay'}:${startedAtMs}`;
  if (input.existing && input.existing.sleepSessionId === sessionId && input.existing.startedAtMs === startedAtMs) {
    return {
      ...input.existing,
      active: true,
      sleepTag: input.sleepTag,
      roomTypeId: input.roomTypeId ?? null,
      ...(input.modeId ? { modeId: input.modeId } : {}),
      ...(input.legId !== undefined ? { legId: input.legId ?? null } : {}),
      ...(input.rideId !== undefined ? { rideId: input.rideId ?? null } : {}),
      ...(input.tripId !== undefined ? { tripId: input.tripId ?? null } : {}),
      ...(input.stayKey !== undefined ? { stayKey: input.stayKey ?? null } : {}),
      ...(Number.isFinite(Number(input.plannedWakeAtMs)) ? { plannedWakeAtMs: Math.round(Number(input.plannedWakeAtMs)) } : {}),
      expiresAtMs: startedAtMs + TRAVEL_SLEEP_TTL_MS,
      endedAtMs: null,
      endReason: null,
    };
  }
  return {
    active: true,
    sleepSessionId: sessionId,
    sleepTag: input.sleepTag,
    roomTypeId: input.roomTypeId ?? null,
    ...(input.modeId ? { modeId: input.modeId } : {}),
    ...(input.legId !== undefined ? { legId: input.legId ?? null } : {}),
    ...(input.rideId !== undefined ? { rideId: input.rideId ?? null } : {}),
    ...(input.tripId !== undefined ? { tripId: input.tripId ?? null } : {}),
    ...(input.stayKey !== undefined ? { stayKey: input.stayKey ?? null } : {}),
    ...(Number.isFinite(Number(input.plannedWakeAtMs)) ? { plannedWakeAtMs: Math.round(Number(input.plannedWakeAtMs)) } : {}),
    startedAtMs,
    expiresAtMs: startedAtMs + TRAVEL_SLEEP_TTL_MS,
    endedAtMs: null,
    endReason: null,
  };
}

/** 旅途夜间卧铺判定（夜班卧铺车厢 / 卧铺大巴 / 观光专列软卧）。 */
export function isOvernightSleeperLeg(leg: {
  departedAt?: string;
  arriveAt?: string;
  modeId?: string;
  seatId?: string;
  seat?: string;
  grade?: { id?: string };
} | null | undefined): boolean {
  if (!leg) return false;
  const dep = Date.parse(String(leg.departedAt ?? ''));
  const arr = Date.parse(String(leg.arriveAt ?? ''));
  if (!Number.isFinite(dep) || !Number.isFinite(arr) || arr - dep < 5 * 3_600_000) return false;
  const g = String(leg.seatId ?? leg.grade?.id ?? '');
  const label = String(leg.seat ?? '');
  const sleeperSeat = /sleeper|卧铺|软卧|观光专列|房车/.test(`${g} ${label}`);
  const modeOk = leg.modeId === 'bus' || leg.modeId === 'train';
  if (!modeOk) return false;
  if (leg.modeId === 'bus' && !/sleeper|卧铺/.test(`${g} ${label}`)) return false;
  return sleeperSeat;
}
