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
  readonly startedAtMs: number;
  readonly expiresAtMs: number;
  readonly endedAtMs?: number | null;
  readonly endReason?: 'early_wake' | 'expired' | 'home' | 'session_replaced' | null;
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
  const stateSession = state?.sleepSessionId ? String(state.sleepSessionId) : null;
  const sameSession = Boolean(
    slice
    && slice.sleepSessionId
    && (!stateSession || stateSession === slice.sleepSessionId),
  );
  const earlyWake = Boolean(
    slice
    && (state?.earlyWakeSessionId === slice.sleepSessionId
      || (state?.lastSleepWake?.sessionId === slice.sleepSessionId && state?.lastSleepWake?.reason !== 'enough')),
  );
  const base = {
    asleep,
    sleepSessionId: slice?.sleepSessionId ?? null,
    sleepTag: slice?.sleepTag ?? null,
    roomTypeId: slice?.roomTypeId ?? null,
    startedAtMs: slice?.startedAtMs ?? null,
    expiresAtMs: slice?.expiresAtMs ?? null,
  };

  const p1 = Boolean(
    slice
    && slice.active
    && sameSession
    && asleep
    && !earlyWake
    && phase !== 'home'
    && Number.isFinite(slice.expiresAtMs)
    && nowMs >= slice.startedAtMs
    && nowMs < slice.expiresAtMs,
  );
  if (p1 && slice) {
    const appliedIds = new Set(journeyView?.appliedSleepSessionIds ?? []);
    const recovery = nightRecoveryForRoom(slice.roomTypeId ?? journeyView?.roomTypeId);
    const shouldApply = !appliedIds.has(slice.sleepSessionId);
    return {
      level: 'P1_travel',
      ...base,
      applyHomeBedBonus: false,
      nightDecayRelief: 0,
      nightRecovery: recovery,
      sleepLinkUnlocked: false,
      bedLayerPngSlot: null,
      recoveryAppliedKey: shouldApply ? slice.sleepSessionId : null,
      shouldApplyRecovery: shouldApply,
      reason: '旅行睡眠 P1：同日 sleepSessionId、未早醒、非居家、固定起点 14h 内',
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
