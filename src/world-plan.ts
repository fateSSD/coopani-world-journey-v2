/**
 * 大肥鱼环游世界 —— 每日排程、住宿、租车、改行程与口味同伴记忆子系统。
 *
 * 从 world.ts 拆出（Step 3：状态机与业务子系统分段），挂载到 JourneyWorld.prototype。
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import type {
  Logger, ToolDef, World, WorldHost, WorldWebUiDecl, TriggerMode, BlobInput, EventEnvelope, WorldLamp,
} from 'cortico/core/types.ts';
import { JOURNEY_ID, journeyConfigGroups, resolveDaySchedule, type JourneyConfigSection } from './config.ts';
import { cityByName, cityById, CITIES, terrainOf, resolveSpotAvailability, type City } from './geo/cities.ts';
import { spotKindLine } from './geo/spot-profile.ts';
import { distanceKm } from './geo/distance.ts';
import { modeById, hoursFor, type ModeId, type TravelMode, type SeatGrade } from './geo/modes.ts';
import { localMoment, humanHours, localHour, shiftDateKey, tzOffsetLabel, utcFromLocal } from './clock.ts';
import { AmapWeather, feelOf, type Forecast } from './geo/amap.ts';
import { bodyFeeling, climateOfCity } from './geo/climate.ts';
import { bearingDeg } from './geo/distance.ts';
import { readNowPlaying, songLine, cityMentioned, type NowPlaying } from './music-peer.ts';
import { rollTrouble } from './easter.ts';
import { makeSchedule, scheduleText } from './plan/timetable.ts';
import { join, dirname, resolve } from 'node:path';
import { planDay, buildOpenSpotPool, buildSpotCompanionBeats, fmtHour, pickFood, CAR_TIERS, type Beat, type DayPlan, type BeatKind, type OpenSpotCandidate } from './plan/dayplan.ts';
import { banterWith, bondWith, partWith, stayWith, travelWith } from './mate-talk.ts';
import type { Pilgrim } from './geo/pilgrim.ts';
import { actionsPrompt } from './pet-vocab.ts';
import { VersionCheck } from './version-check.ts';
import { AMAP_KEY_NAME, IMAGE_KEY_NAME, adoptKey, readKey, type KeyPorts } from './secrets.ts';
import {
  rollLodging, rerollLodging, pickAffordableNicerLodging, withHotel, withRoomType, roomTypeOf, roomTypeForTier, lodgingLabel, camperLodging, realFeel,
  type Lodging, type LodgingWant,
} from './plan/lodging.ts';
import { writePendingTicket, allocateNightShares, removePendingTicket, makePendingId, type PendingTicket } from './life-pending.ts';
import { HotelDirectory, pickHotel } from './geo/hotels.ts';
import { EateryDirectory } from './geo/eatery.ts';
import {
  pickDestination, pickMode, canTravel, usableModesFor, buildJourney, progressOf, remainingRealHours, citiesOf,
  beatMarks, beatKey, sentProgress, beatGapText, BEAT_GAP_DEFAULT, pickGrade,
  type Journey,
} from './plan/journey.ts';
import {
  slotOf, findNeighbors, neighborLine, knownNeighborLine, reportPresence,
  reportFootprint, reportSignpost, fetchStatus, paceGap,
  putCard, fetchCards, EMPTY_BOARD,
  putProfile, fetchProfiles, EMPTY_PROFILE_BOARD, normalizeMeetUrl, explainNet,
  sendInvite, listInvites, myTakenInvites, acceptInvite, inviteLine,
  type MeetOptions,
} from './meet.ts';
import { factsFor } from './geo/hotel-facts.ts';
import { nightIn } from './geo/cities.ts';
import { playLine } from './geo/city-play.ts';
import { hotelNightLifeEffect, hotelNightOptions, inferHotelActionFromText, isMainBathAction, spotRideOptions } from './plan/leisure.ts';
import { StateStore, initialState, type TripState, type HomeReason, type Pledge, type Ask, type CarTier, type PlanPatch, type LifeEffectLedger, type DayDigest, type StayNightRecord, type StayLodging, type PendingLodgingChange } from './state.ts';
import {
  PENDING_DIR, PENDING_WARN_FILES, PUBLIC_FILE, LIVE_FILE,
  readPending, settle, publicSnapshot, rideParagraph, parseLive,
  type LiveRide, type RideNotice,
} from './bridge.ts';
import {
  requestRvQuote, requestRvBook, requestRvReturn,
  type RvBookData,
} from './rv-bridge.ts';
import { DiaryStore, type DiaryEntry } from './diary.ts';
import {
  TravelMemoryStore, metPet, setPetImpression, setTaste, tasteSummary, emptyTaste,
  TASTE_KINDS, warmWord, type PetsMap, type TasteKind,
} from './travel-memory.ts';
import {
  monthlyReport, monthTitle, citiesOfMonth,
  pickPosters, posterPrompt, yearlyHtml, type MonthlyPoster, type MonthlyPhoto, type MonthlyEntry,
  type YearlyTaste,
} from './monthly.ts';
import { shootPhoto, photoPrompt, photoTitle, spotFromBeat, skyOf, nightNegative, shotIsNight, imagePixelSize, type SkyView, type PhotoSubject } from './photo.ts';
import { shootComfy, parseSize } from './comfy.ts';
import { resolveImageBackend, presetDefaults } from './image-backend.ts';
import { cropBottom, WATERMARK_CROP_RATIO } from './png-crop.ts';
import { PhotoBook, type PhotoRecord } from './photo-book.ts';
import { PartyLog } from './party-log.ts';
import { UiStore, hm, remainText, type UiSnapshot, type UiTimelineItem, type UiLeg } from './ui.ts';

import {
  BOOT_GRACE_MS, STATUS_PROBE_MS, INVITE_NOTICE_PER_DAY,
  MISS_STOP_CHANCE, MISS_STOP_EXTRA_MIN, MISS_STOP_EXTRA_MAX,
  PLEDGE_TRAVEL_WINDOW_MS, MEET_WAIT_WINDOW_MS, ASK_TTL_MS, ASK_COOLDOWN_MS,
  ENV_PROMPT_FILE, PKG_VERSION, TICK_MAX_MS, TICK_WORLD_BUDGET_MS, TICK_MIN_MS,
  HEARTBEAT_MS, SEEN_SAVE_MS, REPORT_RETRY_MS, STAY_DAYS_MIN, STAY_DAYS_MAX,
  DECIDE_HOUR, STAY_ONE_MORE, GO_HOME_CHANCE, HOME_RADIUS_KM, NOW_TAIL,
  FARE_PER_KM, TRAIN_FAST, TRAIN_SLOW, MEALS_PER_DAY, TIGHT_THRESHOLD,
  PURSE_TIGHT, PURSE_LOW, PURSE_EMPTY, LOW_KM, WORK_DAYS, WORK_PAY_RATE,
  WORK_COST_RATE, MAX_WORK_STINTS, GIGS, SLOT_WORDS, NIGHT_CFG,
  POSTER_SIZE, MAKE_COVERS,
} from './constants.ts';
export * from './constants.ts';
import { TOOL_DECLS, JOURNEY_DESCRIBE } from './describe.ts';
export { TOOL_DECLS, JOURNEY_DESCRIBE };
import {
  decisionCrossedWhileAway, trainUnit, pick, seedOf, parseClock, parseSlotKind,
  slotClock, slotBrief, coverLine, whoOf, namesIn, impressionAsk, festivalCities, isDuoPledge,
  photoProtocolOf, shouldCropWatermark, gist, homeReasonText, weatherLine,
  partWord, seededRandom, modeIdOf, roadText, matchSpot, todayPilgrimLines, clockInText,
  pilgrimNote, beatText, stripClashClock, lifeBusyUntilFromView, lifeNeedsCareFromView, dailyErrandHint,
  MEAL_LIKE_TEXT, REST_LIKE_TEXT, shouldDeferBeatOnLifeBusy, withUserTogetherNote,
  type LifeScheduleView,
} from './helpers.ts';
export * from './helpers.ts';

/**
 * 「按钟点找格子」时允许多大的差（小时）。
 *
 * **0.25 = 一刻钟**（2026-11-17 由 0.5 收窄，Donahue 第二批反馈）。
 *
 * 原来半小时：用户说「6:30 出门」，表里最近的格是 07:00「起床」，
 * 于是被静默改成 7 点那格 —— 而他要的是 6:30。收窄之后差半小时就不算命中，
 * 会走 `add` 给她**真的加一格 6:30**；一刻钟还能兜住「说 12 点、表上 12:05」这种口误。
 *
 * 判据：**容差是给口误留的，不是给「差不多那个意思」留的。**
 */
export const SLOT_NEAR_HOURS = 0.25;

/** 单 30：给主动消息/节拍文本接上 withUser 的「我们在一块儿」提示（false 时原样返回）。 */
function planTogetherText(text: string, withUser: boolean): string {
  const note = withUserTogetherNote(withUser);
  return note && !text.includes('我们在一块儿') ? `${text}\n${note}` : text;
}

/** `feedMealToLife()` 只需要宿主这几样东西 —— 抽成自由函数，手搭桩不必再补方法。 */
export interface MealFeedCtx {
  st: {
    ateKeys?: readonly string[];
    /** 单 5：落盘防重账本；没有就用老 `ateKeys`，方便旧桩与老存档。 */
    lifeEffectLedger?: LifeEffectLedger;
  };
  persist: () => unknown;
  queueLifeEffect?: (
    note: string,
    effect: {
      /** 单 26：向 life 递 `{ amount: 0, act: 'nap' | 'wash' }` 让小憩/洗浴真正启动读条。 */
      act?: 'nap' | 'wash';
      vitalsDelta?: Partial<Record<'food' | 'energy' | 'clean' | 'fun' | 'social', number>>;
      fitnessDelta?: number;
      moodlet?: { text: string; kind: 'good' | 'bad'; hours: number };
    },
  ) => boolean | void;
}

type LifeEffect = Parameters<NonNullable<MealFeedCtx['queueLifeEffect']>>[1];

/** 这一条反哺以前发过没有。 */
export function hasLifeEffectSent(ctx: MealFeedCtx, key: string): boolean {
  const ledger = ctx.st.lifeEffectLedger;
  if (ledger) return ledger.sentKeys.includes(key);
  return (ctx.st.ateKeys ?? []).includes(key);
}

/** 记下一笔去重键并落盘；已经发过就返回 false，调用方不得再递条子。 */
function claimLifeEffect(ctx: MealFeedCtx, key: string): boolean {
  if (!key) return false;
  const ledger = ctx.st.lifeEffectLedger;
  if (ledger) {
    if (ledger.sentKeys.includes(key)) return false;
    ledger.sentKeys = [...ledger.sentKeys, key].slice(-200);
  } else {
    const done = ctx.st.ateKeys ?? [];
    if (done.includes(key)) return false;
    ctx.st.ateKeys = [...done, key].slice(-24);
  }
  ctx.persist();
  return true;
}

/**
 * 所有五维反哺的统一出口（单 41）：**先送、确认送达后才占去重键**。
 *
 * 原来先 `claimLifeEffect` 再递条子，投递返回 `null`（没装 Life / 写盘失败）时键已经占死 ——
 * 早餐被误判「已吃」，早饭永远不再重试，鱼还没吃就被发车。现在只有明确送达才落键。
 */
export function queueLifeEffectOnce(ctx: MealFeedCtx, key: string, note: string, effect: LifeEffect): boolean {
  if (!key || hasLifeEffectSent(ctx, key)) return false;
  // 只有明确 true（真的写成了票）才算送达；返回 null/false 一律不占键，留给下轮重试。
  const raw = ctx.queueLifeEffect ? ctx.queueLifeEffect(note, effect) : true;
  // 区分「明确缺席 false」（无 Life 通道，可由节拍推送确认）与「未知 null」（绝不占键/不降级确认）。
  (ctx as { _lastLifeEffectDelivery?: 'ok' | 'absent' | 'unknown' })._lastLifeEffectDelivery =
    raw === true ? 'ok' : raw === false ? 'absent' : 'unknown';
  if (raw !== true) return false;
  return claimLifeEffect(ctx, key);
}

/** 当日早餐的「确认成功键」——只有投递成功/节拍确实发出后才写入。 */
export function breakfastSuccessKey(dateKey: string, cityId: string): string {
  return `${dateKey}|${cityId}|period:breakfast`;
}
/** stayTick 用这个判「今天的早饭落实了没有」，绝不拿提前预记的 sentBeatKeys 当证据。 */
export function isBreakfastConfirmed(ctx: MealFeedCtx, dateKey: string, cityId: string): boolean {
  return hasLifeEffectSent(ctx, breakfastSuccessKey(dateKey, cityId));
}
/** 只在早餐节拍确实发出（或 Life 投递确认）后调用，占上成功键。 */
export function confirmBreakfastSent(ctx: MealFeedCtx, dateKey: string, cityId: string): boolean {
  return claimLifeEffect(ctx, breakfastSuccessKey(dateKey, cityId));
}

/** 当天同城的主洗浴（含保底洗漱）是否已经结算过。 */
function bathDone(ctx: MealFeedCtx, dateKey: string, cityId: string): boolean {
  return Boolean(ctx.st.lifeEffectLedger?.bathDoneDays.includes(`${dateKey}|${cityId}`));
}

function markBathDone(ctx: MealFeedCtx, dateKey: string, cityId: string): void {
  const ledger = ctx.st.lifeEffectLedger;
  if (!ledger) return;
  const key = `${dateKey}|${cityId}`;
  if (ledger.bathDoneDays.includes(key)) return;
  ledger.bathDoneDays = [...ledger.bathDoneDays, key].slice(-60);
  ctx.persist();
}

/** 稳定预约餐 id：只含日期 / 城市 / 随机尾，不含钟点，顺延不会变。 */
function newMealId(dateKey: string, cityId: string): string {
  return `ml_${dateKey}_${cityId}_${randomBytes(3).toString('hex')}`;
}

/** `plan.beats` 里有没有当天的专属洗浴格（设施描述不算）。 */
function planHasMainBath(beats: readonly Beat[]): boolean {
  return beats.some((b) => {
    const act = b.hotelAction
      ? { what: b.hotelAction }
      : inferHotelActionFromText(b.what ?? '', { mode: 'hotel-legacy' });
    return Boolean(act && isMainBathAction(act.what));
  });
}

/**
 * 给一顿饭递一张五维条子，按「哪一格饭」判重（键 `<dateKey>|<kind>|<at>`）。
 *
 * 2026-12-11 Mr.Q 报的：「journey 吃了饭，life 却没有吃饭，饱食度也没回复」。
 * 病根有两层：
 * ① `journey_eat` 名字就是「现在就去吃」，可它只改了日程那行字，一点五维都没反哺；
 * ② 节拍反哺只认 `breakfast / lunch / dinner` 三种 kind，落在空档里的自由格
 *    （`kind: 'beat'`）永远是零 —— 她自己在街边吃碗面，life 那边无从得知。
 *
 * 现在两个入口（节拍走到 / 她当场去吃）都走这里，键记进落盘账本 `lifeEffectLedger.sentKeys`：
 * **一顿饭只算一次**，重启重排也不会复活。**预约餐的键是 `meal:${mealId}`**，不是易变的钟点。
 */
export function feedMealToLife(ctx: MealFeedCtx, key: string, note: string, effect: LifeEffect): boolean {
  return queueLifeEffectOnce(ctx, key, note, effect);
}

export interface LifeSyncInput {
  /** 当地小数小时（例如 9.25 = 09:15） */
  readonly localNow: number;
  /** 已经推出去的最大节点时刻，<= pushedAt 的历史节点绝对不改 */
  readonly pushedAt: number | null;
  /** 若 life 正在睡觉或做独占动作，该动作预计结束的当地小数小时 */
  readonly busyUntilHour: number | null;
  /** 正在进行的 life 动作 id（如 'wash' / 'sleep' / 'eat'） */
  readonly busyActId?: string;
  /** 是否在酒店/室内进行生活动作（sleep/nap/wash/spa/tidy/cook） */
  readonly isHotelAct?: boolean;
  /** 生理需求低于 30（饱腹/清爽/精力任一） */
  readonly needsCare: boolean;
  /** 单 5：顺延 / 取消预约餐时原地同步 at，不让重排复活旧钟点。 */
  readonly ledger?: LifeEffectLedger;
  readonly planPatches?: PlanPatch[];
}

const HOTEL_ONLY_LIFE_ACTS = new Set(['sleep', 'nap', 'wash', 'spa', 'tidy', 'cook']);
const BOUNDARY_KINDS = new Set<BeatKind>(['lunch', 'dinner', 'hotel', 'night', 'sleep']);

const ceilToMin = (h: number): number => Math.ceil(Math.round(h * 6000) / 100) / 60;

/**
 * 顺延 / 取消预约餐时，账本与补丁必须跟着节拍一起改：
 * 只改 `plan.beats` 的话，重启后 `applyPlanPatches()` 会把旧钟点（如 15:30）贴回来，
 * 而 `scheduledMeals` 里还是旧时间，同一顿饭就会结算两笔（单 5）。
 */
function syncMealScheduleMetadata(
  input: LifeSyncInput,
  shiftedMeals: Array<{ mealId: string; at: number }>,
  droppedMealIds: string[],
): void {
  for (const m of shiftedMeals) {
    const scheduled = input.ledger?.scheduledMeals.find((x) => x.mealId === m.mealId);
    if (scheduled) scheduled.at = m.at;
    const patchIdx = input.planPatches?.findIndex((x) => x.mealId === m.mealId) ?? -1;
    if (patchIdx >= 0 && input.planPatches) {
      input.planPatches[patchIdx] = { ...input.planPatches[patchIdx]!, at: m.at };
    }
  }
  for (const id of droppedMealIds) {
    if (input.ledger) {
      input.ledger.scheduledMeals = input.ledger.scheduledMeals.filter((x) => x.mealId !== id);
    }
    if (input.planPatches) {
      for (let i = input.planPatches.length - 1; i >= 0; i--) {
        if (input.planPatches[i]!.mealId === id) input.planPatches.splice(i, 1);
      }
    }
  }
}

/**
 * 生理需求优先：按生活层状态调整今天尚未发生的旅行日程。
 *
 * 三条规则：
 * 1. 历史红线：<= pushedAt 的已推节点绝不修改。
 * 2. 独占占用 / 生理需求低时：还没出发的「通勤 + 景点」出门块往后顺延；
 *    若顺延后撞上正餐/回酒店边界且剩余游玩不足半小时，则取消该波出门，不挤到半夜。
 * 3. 人已回酒店洗漱/睡觉时：若还落在某景点的区间内，截断该景点并移除后续中段插话。
 */
export function adjustPlanForLife(
  plan: DayPlan,
  input: LifeSyncInput,
): {
  plan: DayPlan;
  changed: boolean;
  droppedSpots: string[];
  shiftedMeals: Array<{ mealId: string; at: number }>;
  droppedMealIds: string[];
} {
  if ((input.busyUntilHour === null || !(input.busyUntilHour > input.localNow)) && !input.needsCare) {
    return { plan, changed: false, droppedSpots: [], shiftedMeals: [], droppedMealIds: [] };
  }
  const minMutableAt = input.pushedAt ?? -Infinity;
  const beats: Beat[] = plan.beats.map((b) => ({ ...b }));
  let changed = false;
  const droppedSpots: string[] = [];
  const shiftedMeals: Array<{ mealId: string; at: number }> = [];
  const droppedMealIds: string[] = [];

  /*
   * 1. 若还在清晨/白天睡懒觉且当晚 22 点前醒来，跳过没发生的日出、把起床挪到醒来时。
   *    夜间入睡跨夜到明早时（busyUntilHour 映射成 23.95 或 >= 22），绝不把早上起床改到 23:57。
   */
  if (input.busyActId === 'sleep' && input.busyUntilHour !== null && input.busyUntilHour < 22 && input.localNow < 18) {
    for (let i = beats.length - 1; i >= 0; i--) {
      const b = beats[i]!;
      if (b.at <= minMutableAt) continue;
      if (b.kind === 'sunrise' && b.at < input.busyUntilHour) {
        if (b.mealId) droppedMealIds.push(b.mealId);
        beats.splice(i, 1);
        changed = true;
      } else if (b.kind === 'wake' && b.at < input.busyUntilHour) {
        beats[i] = { ...b, at: ceilToMin(input.busyUntilHour) };
        changed = true;
      }
    }
  }

  /* 2. 人已在生活层开启酒店独占动作（洗澡/睡觉/做饭等），截断仍在进行的景点区间。 */
  const isHotelAct = Boolean(input.isHotelAct || (input.busyActId && HOTEL_ONLY_LIFE_ACTS.has(input.busyActId)));
  if (isHotelAct) {
    for (let i = 0; i < beats.length; i++) {
      const b = beats[i]!;
      if (b.kind === 'activity' && b.until !== undefined && b.at <= input.localNow && input.localNow < b.until) {
        const cutAt = Math.max(b.at + 0.02, ceilToMin(input.localNow));
        if (cutAt < b.until) {
          beats[i] = { ...b, until: cutAt };
          changed = true;
        }
        for (let j = beats.length - 1; j > i; j--) {
          const sub = beats[j]!;
          if (sub.at <= minMutableAt) continue;
          if (sub.at > b.at && sub.at <= b.until && ((sub.kind === 'activity' && sub.until === undefined) || sub.kind === 'beat')) {
            if (sub.mealId) droppedMealIds.push(sub.mealId);
            beats.splice(j, 1);
            changed = true;
          }
        }
      }
    }
  }

  /* 3. 识别未开始的出门块（commute + 主 activity + 附属节点）并顺延/退让。 */
  type OutingBlock = { indices: number[]; commuteIdx: number | null; actIdx: number };
  const blocks: OutingBlock[] = [];
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i]!;
    if (b.at <= minMutableAt) continue;
    if (b.kind === 'commute') {
      const nextActIdx = beats.findIndex((x, idx) => idx > i && x.kind === 'activity' && x.until !== undefined);
      if (nextActIdx > i) {
        const act = beats[nextActIdx]!;
        const indices = [i];
        for (let k = i + 1; k < beats.length; k++) {
          const sub = beats[k]!;
          if (k === nextActIdx) {
            indices.push(k);
          } else if (sub.at > act.at && act.until !== undefined && sub.at <= act.until
            && ((sub.kind === 'activity' && sub.until === undefined) || sub.kind === 'beat')) {
            indices.push(k);
          }
        }
        blocks.push({ indices, commuteIdx: i, actIdx: nextActIdx });
        i = Math.max(i, ...indices);
      }
    } else if (b.kind === 'activity' && b.until !== undefined) {
      const prevIsCommute = i > 0 && beats[i - 1]!.kind === 'commute';
      if (!prevIsCommute) {
        const indices = [i];
        for (let k = i + 1; k < beats.length; k++) {
          const sub = beats[k]!;
          if (sub.at > b.at && sub.at <= b.until
            && ((sub.kind === 'activity' && sub.until === undefined) || sub.kind === 'beat')) {
            indices.push(k);
          }
        }
        blocks.push({ indices, commuteIdx: null, actIdx: i });
        i = Math.max(i, ...indices);
      }
    }
  }

  const dropSet = new Set<number>();
  for (const blk of blocks) {
    const firstBeat = beats[blk.indices[0]!]!;
    const mainAct = beats[blk.actIdx]!;
    if (firstBeat.at <= minMutableAt) continue;
    /* 已经推出且正在景点内（且未在酒店动作中）：不倒回去平移正在逛的景点。 */
    if (mainAct.at <= input.localNow && mainAct.at <= minMutableAt) continue;

    let targetStart: number | null = null;
    let byCare = false;
    if (input.busyUntilHour !== null && input.busyUntilHour > input.localNow) {
      const busyTarget = ceilToMin(input.busyUntilHour + 5 / 60);
      if (firstBeat.at < busyTarget) targetStart = busyTarget;
    } else if (input.needsCare && !firstBeat.careDeferred && firstBeat.at - input.localNow <= 0.25) {
      // 生理需求低时只向后锚定顺延一次，不再每拍无限连环推迟导致景点被隐形吃掉。
      targetStart = ceilToMin(Math.max(firstBeat.at, input.localNow) + 0.5);
      byCare = true;
    }

    if (targetStart === null || !(targetStart > firstBeat.at + 1e-4)) continue;

    const lastIdx = Math.max(...blk.indices);
    const boundary = beats.find((x, idx) => idx > lastIdx && BOUNDARY_KINDS.has(x.kind));
    const hardStop = boundary ? boundary.at : 21.5;
    const delta = targetStart - firstBeat.at;
    const newActStart = mainAct.at + delta;

    if (newActStart >= hardStop - 0.5 || targetStart >= 22.0) {
      for (const idx of blk.indices) {
        dropSet.add(idx);
        const mealId = beats[idx]!.mealId;
        if (mealId) droppedMealIds.push(mealId);
      }
      const spotName = mainAct.spot ?? mainAct.what;
      if (spotName && !droppedSpots.includes(spotName)) droppedSpots.push(spotName);
      changed = true;
      continue;
    }

    const oldUntil = mainAct.until!;
    const newUntil = Math.min(oldUntil + delta, hardStop - 0.25);
    for (const idx of blk.indices) {
      const cur = beats[idx]!;
      const shiftedAt = Math.round((cur.at + delta) * 6000) / 6000;
      const deferredMark = byCare ? { careDeferred: true } : {};
      if (idx === blk.actIdx) {
        beats[idx] = { ...cur, ...deferredMark, at: shiftedAt, until: Math.round(newUntil * 6000) / 6000 };
      } else if (shiftedAt >= newUntil && cur.kind !== 'commute') {
        dropSet.add(idx);
        if (cur.mealId) droppedMealIds.push(cur.mealId);
      } else {
        beats[idx] = { ...cur, ...deferredMark, at: shiftedAt };
        if (cur.mealId) shiftedMeals.push({ mealId: cur.mealId, at: shiftedAt });
      }
    }
    changed = true;
  }

  /*
   * 单 28：生命层读条（读条跨过 hotel/night）时，把尚未推的 hotel/night 顺延到读条结束之后。
   * 目标是 ceilToMin(busyUntilHour + 5min) 与出门块同一锚点；若会撞上/越过 sleep，
   * 就不硬拖到睡后，改为 deferredByLife 标注，由 advanceBeats 的 busy 避让兜底。
   */
  if (input.busyUntilHour !== null && input.busyUntilHour > input.localNow) {
    const busyTarget = ceilToMin(input.busyUntilHour + 5 / 60);
    for (let i = 0; i < beats.length; i++) {
      const b = beats[i]!;
      if (b.kind !== 'hotel' && b.kind !== 'night') continue;
      if (b.at <= minMutableAt) continue;
      if (b.at >= busyTarget) continue;
      const nextSleep = beats.find((x) => x.kind === 'sleep' && x.at > b.at);
      const limit = nextSleep ? nextSleep.at : 24;
      /* 单 28 N3：跨零点（busyTarget >= 24）时不能硬拖到明天，但也要打标供 nowSummary 过滤。 */
      if (busyTarget >= 24 || busyTarget >= limit) {
        if (!b.deferredByLife) {
          beats[i] = { ...b, deferredByLife: true };
          changed = true;
        }
        continue;
      }
      beats[i] = { ...b, at: busyTarget, deferredByLife: true };
      changed = true;
    }
  }

  syncMealScheduleMetadata(input, shiftedMeals, droppedMealIds);
  if (!changed) return { plan, changed: false, droppedSpots, shiftedMeals, droppedMealIds };
  const finalBeats = beats
    .filter((_, idx) => !dropSet.has(idx))
    .sort((a, b) => a.at - b.at);
  return {
    plan: { ...plan, beats: finalBeats },
    changed: true,
    droppedSpots,
    shiftedMeals,
    droppedMealIds,
  };
}

export const planMethods: Record<string, any> = {
  /** 在这个城市已经待了几天。按「到达这里的时刻」算，不按整趟旅行算。 */
  /**
   * 「到了个新地方，想不想找首歌听听」。
   *
   * ## 为什么只是一行字，不是事件
   *
   * 推事件会把它变成一条通知，而它本来只是走在街上忽然冒出来的一个念头。
   * 写在现状里，她可以不理 —— 这才是对的权重。
   *
   * ## 怎么放：能自己点，但要先问
   *
   * 网易云和 QQ 音乐的外部点播协议确实都被客户端关死了（「一起听歌」扩展
   * 2026-10-26 逐条实测：协议没注册、补了注册表也被主实例静默丢弃、COM 接口是空壳）。
   * 但那条路只是**省事的那条**，不是唯一的一条 —— 桌宠扩展的电脑操作
   * （截屏、点、输入）能直接开人家的播放器点播。
   *
   * 2026-11-01 Mr.Q 指出这一点时，这里原本写的是「你放不了」。
   * 那句话会让它干脆放弃尝试，是**能力描述写错**，不是保守。
   *
   * 所以现在的说法是：动得了电脑就自己点，动不了就请他点；**开别人的播放器之前先问一句**
   * —— 宿主那边本来也是这么要求的（`worlds.desktop-pet.cua.permission`）。
   *
   * 只在到达的头两天出现：连着住五天，第五天还提「刚到一个地方」就是傻的。
   */
  songHint(now: Date): string {
    if (this.st.phase !== 'staying') return '';
    if (this.stayDaysSoFar(now) > 1) return '';
    return '刚到这儿。想听和这地方有关的歌就搜一首（装了一起听歌可用 music_pick），'
      + '搜到自己去放：动得了电脑就点开播放器放，动不了就请他点。'
      + '动别人的播放器之前先问一句。';
  },


  stayDaysSoFar(now: Date): number {
    if (!this.st.stayStartedAt) return 0;
    const ms = now.getTime() - Date.parse(this.st.stayStartedAt);
    if (!Number.isFinite(ms) || ms < 0) return 0;
    return Math.floor(ms / 86_400_000);
  },


  /**
   * 这是在这一城的第几个「当天」（0 = 到的那天）。
   *
   * **按当地日期算，不按满 24 小时算。**
   *
   * 2026-11-02 自查抓到的：原来这里直接用 `stayDaysSoFar()`，而它是「过了几个 24 小时」——
   * 下午三点到，第二天早上七点跨天，才过 16 小时，算出来还是 0，
   * 于是 `dayIndex` 一直是 0，**第二天照样排同一批地标**。
   * 用户的观感就是「昨天去了玉泉观，今天又去玉泉观」；
   * 而这正是 2026-11-01 已经修过一次的那条线（群友说「第二天还是卢浮宫」）——
   * 当时只改了 `spotText` 的推算，没检查喂进去的 `dayIndex` 到底是不是 0。
   *
   * **`stayDaysSoFar` 不动。** 那个的语义是「住了几晚」，四舍五入到整晚是对的；
   * 用它判断「待够没有」没有错，错在拿它当「第几天」。
   */
  /**
   * 走之前记一下：这一城逛完了没有。
   *
   * `spotText` 一天用两格（`seq = dayIndex * 2 + index`），所以待够
   * `ceil(slots.length / 2)` 天才算把点名的景点走完。没走完记进 `unfinished`，
   * 她下次挑目的地时这座城拿到加成；走完了摘掉 —— 不摘的话「没逛完」会永久贴着，
   * 她一辈子都在往回跑。
   *
   * 没有景点数据的城不记：那本来就说不清"逛完"是什么。
   */
  markVisitDepth(city: City, now: Date): void {
    if (!city.slots.length) return;
    const wfMode = this.cfg.weekdaySpotMode ?? 'normal';
    const useSpotProgress = Boolean(this.cfg.waitMode || wfMode !== 'normal');
    const days = useSpotProgress
      ? (() => {
          const m = localMoment(now, city.tz);
          const todayDone = this.st.coreSpotDayKey === m.dateKey && m.decimal >= 14.5 ? 1 : 0;
          return (this.st.spotDaysConsumed ?? 0) + todayDone;
        })()
      : this.stayDayIndex(now);
    const need = Math.ceil(city.slots.length / 2);
    const cur = new Set(this.st.unfinished ?? []);
    if (days >= need) cur.delete(city.id);
    else cur.add(city.id);
    this.st = { ...this.st, unfinished: [...cur] };
  },


  stayDayIndex(now: Date): number {
    if (!this.st.stayStartedAt) return 0;
    const c = this.cityOrNull(this.st.hereId);
    if (!c) return 0;
    const from = localMoment(new Date(this.st.stayStartedAt), c.tz).dateKey;
    const to = localMoment(now, c.tz).dateKey;
    const diff = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
    return Number.isFinite(diff) ? Math.max(0, Math.round(diff)) : 0;
  },

  /**
   * 跨天覆盖 `this.plan` 之前，把昨晚那一天真实排过的景点与餐食收成最近摘要，
   * 给「今天上线后补写前日日记」提供具体去处，写过之后即在 `nowSummary` 隐去。
   */
  /** 从当日作息表提炼紧凑摘要（剔除当天因 rest 取消的未出行活动）。 */
  buildDayDigest(plan: DayPlan | null, city: City, now: Date): DayDigest | null {
    if (!plan || !plan.beats.length) return null;
    const r = this.st.rest;
    const resting = r && r.dateKey === plan.dateKey;
    const spots: string[] = [];
    const seenSpots = new Set<string>();
    for (const b of plan.beats) {
      if (b.kind !== 'activity' && b.kind !== 'sunrise') continue;
      if (resting && b.kind === 'activity' && b.at >= r.from) continue;
      const raw = (b.spot || (b.kind === 'sunrise' ? '看日出' : spotFromBeat(b.what)) || stripClashClock(b.what, b.at))
        .replace(/。{2,}/g, '。')
        .replace(/[。\s]+$/, '')
        .trim();
      if (!raw || seenSpots.has(raw)) continue;
      seenSpots.add(raw);
      spots.push(raw);
      if (spots.length >= 3) break;
    }
    const mealCandidates = [
      ...plan.beats.filter((b) => b.kind === 'lunch' || b.kind === 'dinner'),
      ...plan.beats.filter((b) => b.kind === 'breakfast'),
    ];
    const meals: string[] = [];
    const seenMeals = new Set<string>();
    for (const b of mealCandidates) {
      const raw = stripClashClock(b.what, b.at)
        .replace(/。{2,}/g, '。')
        .replace(/[。\s]+$/, '')
        .trim();
      if (!raw || seenMeals.has(raw)) continue;
      seenMeals.add(raw);
      meals.push(raw);
      if (meals.length >= 2) break;
    }
    if (!spots.length && !meals.length) return null;
    const pl = this.activePledge(now);
    const mate = pl && !isDuoPledge(pl) && pl.arrivedAt && pl.cityId === city.id ? this.whoOfPledge(pl) : null;
    return {
      dateKey: plan.dateKey,
      cityId: city.id,
      cityName: city.name,
      spots,
      meals,
      ...(mate ? { mate } : {}),
      archivedAt: now.toISOString(),
    };
  },

  /** 归档昨日（或刚结束当日）的轻量行程摘要，支持冷重启时由持久化的 `lastDayDigest` 补救。 */
  archiveDayDigest(plan: DayPlan | null, city: City, now: Date, prebuilt: DayDigest | null = null): void {
    const entry = (plan ? this.buildDayDigest(plan, city, now) : null) ?? prebuilt;
    if (!entry) return;
    const prev = (this.st.dayDigests ?? []).filter((d: DayDigest) => d.dateKey !== entry.dateKey);
    const next = [...prev, entry].sort((a, b) => a.dateKey.localeCompare(b.dateKey)).slice(-2);
    this.st = { ...this.st, dayDigests: next };
  },

  /** 等你模式下，自当前城落地当日起累计在线达标（>= waitDayMinMinutes）的天数。 */
  effectiveStayDays(now: Date): number {
    if (!this.st.stayStartedAt) return 0;
    const c = this.cityOrNull(this.st.hereId);
    if (!c) return 0;
    const minMs = Math.max(15, Math.min(240, Math.round(Number(this.cfg.waitDayMinMinutes) || 60))) * 60_000;
    const fromKey = localMoment(new Date(this.st.stayStartedAt), c.tz).dateKey;
    const toKey = localMoment(now, c.tz).dateKey;
    let count = 0;
    for (const [key, ms] of Object.entries(this.st.onlineDayMs ?? {})) {
      if (key >= fromKey && key <= toKey && Number(ms) >= minMs) count += 1;
    }
    return count;
  },

  /** 等你模式下，自本趟出发当日起累计在线达标（>= waitDayMinMinutes）的天数。 */
  effectiveTripDays(now: Date): number {
    if (!this.st.tripStartedAt) return 0;
    const c = this.cityOrNull(this.st.hereId) ?? this.resolveHome().city;
    const minMs = Math.max(15, Math.min(240, Math.round(Number(this.cfg.waitDayMinMinutes) || 60))) * 60_000;
    const fromKey = localMoment(new Date(this.st.tripStartedAt), c.tz).dateKey;
    const toKey = localMoment(now, c.tz).dateKey;
    let count = 0;
    for (const [key, ms] of Object.entries(this.st.onlineDayMs ?? {})) {
      if (key >= fromKey && key <= toKey && Number(ms) >= minMs) count += 1;
    }
    return count;
  },


  /** 排当天的作息表。`shape` 由调用方给 —— 到达日、完整日、最后一天。 */
  /**
   * 排当天的作息表。`shape` 由调用方给 —— 到达日、完整日、最后一天。
   *
   * `override` 只给「换酒店」用：那一晚的房由调用方指定，不掷骰子。
   * 除了住宿，其余（景点、天气、邻居、邀约）全部按原样重排 ——
   * 作息表的 seed 只跟「哪座城 + 哪天入住」有关，所以换一家店不会把白天的行程搅乱。
   */
  /**
   * `lastBeatKey` 里那个时刻（当天的小数小时）。不在这一天就返回 null。
   *
   * key 的格式是 `${dateKey}|${kind}|${at}` —— 在 `advanceBeats` 里拼的。
   * 解析失败一律当「没有推过」，宁可多排一次也不要漏排。
   */
  lastPushedAt(dateKey: string): number | null {
    const k = this.st.lastBeatKey;
    if (!k) return null;
    const [d, , at] = k.split('|');
    if (d !== dateKey) return null;
    const n = Number(at);
    return Number.isFinite(n) ? n : null;
  },


  /**
   * 把住宿记录里缺的设施补回来（2026-11-12）。
   *
   * ## 为什么需要它
   *
   * `amen` / `around` 从 2026-11-09 就由 `withHotel` 产生，`feel` 里那句
   * 「顶层有个小酒吧，晚上有人弹琴」正是 `amen=['bar']` 拼出来的。
   * 但存盘只挑了几个字段、读回又是一道白名单 —— 两处都把它们丢了。
   *
   * 于是同一个晚上：到达事件说楼上有酒吧，`journey_hotel_night` 回
   * 「这家没这个，今晚能干的：泡澡、在房间待着」（西安智选假日实测）。
   * **`feel` 是字符串，活下来了；`amen`/`around` 是字段，死了。**
   *
   * ## 为什么不能靠重算自愈
   *
   * `pinned` 有 `name` → `pois` 置空 → `withHotel` 第一行直接 `return base`。
   * 只要不换城、不重新入住，这个洞就一直是洞。
   * 所以只能按名字回 `hotel-facts.json` 查一次 —— 数据本来是全的。
   *
   * 查不到（老城没采、店名改过）就原样返回，不猜。
   */
  healLodgingFacts(lod: Lodging, cityId: string): { lod: Lodging; healed: boolean } {
    if (!lod.name || lod.amen?.length) return { lod, healed: false };
    const row = factsFor(cityId).find((h) => h.name === lod.name);
    if (!row) return { lod, healed: false };
    const amen = row.amen ?? [];
    const around = row.around ?? [];
    if (!amen.length && !around.length) return { lod, healed: false };
    return {
      lod: {
        ...lod,
        ...(amen.length ? { amen } : {}),
        ...(around.length ? { around } : {}),
      },
      healed: true,
    };
  },

  /**
   * 单 37 安全存量自愈（2026-12-31 Item 290）：
   * 当老存档 `st.lodging.value.name` 命中已被清理的旧远郊/跨城店（即 `factsFor(cityId)` 非空
   * 且当前店名不在新版核心城区池内），在确认无任何在途单 37 换房/扣费/退差挂起项时，
   * 仅无感换挂同档新版核心城区酒店的 `name`/`address`/`amen`/`around`/`feel`，
   * 100% 保持原 `tier`/`roomTypeId`/`kind`/`price` 与 `stayNights` 逐夜账本不变，
   * 严禁触发重复扣费、误退差或干扰 `pendingLodgingChange` / `pendingSettleNights`。
   */
  healStaleLodging(
    lod: Lodging,
    cityId: string,
    seed: string,
    ledger: StayLodging | null,
  ): { lod: Lodging; healed: boolean } {
    if (!lod.name || lod.kind === '房车营地露营过夜') return { lod, healed: false };
    const facts = factsFor(cityId);
    if (!facts.length) return { lod, healed: false };
    if (facts.some((h) => h.name === lod.name)) return { lod, healed: false };
    if (ledger) {
      const nights = Object.values(ledger.stayNights ?? {});
      const inFlight = Boolean(ledger.pendingLodgingChange)
        || (ledger.pendingSettleNights?.length ?? 0) > 0
        || (ledger.pendingConsumeDateKeys?.length ?? 0) > 0
        || ledger.needsLeaveRefund === true
        || nights.some((n) => Boolean(
          n?.pendingDelta
          || n?.pendingChargeIds?.length
          || Object.keys(n?.pendingCharges ?? {}).length,
        ));
      if (inFlight) return { lod, healed: false };
    }
    const rnd = seededRandom(`${seed}|heal-stale`);
    const rep = pickHotel(facts, lod.tier, rnd);
    if (!rep) return { lod, healed: false };
    /*
     * 无条件用新店重算 `feel`（Item 290 R1 P1-1）：即使新店 `amen`/`around` 为空，
     * `realFeel` 也会返回干净中性的 `ROOM_FEEL[tier]`，杜绝残留旧远郊店「这一带偏」或旧设施文案。
     */
    const nextFeel = realFeel(rep, lod.tier, seededRandom(`${seed}|heal-stale-feel`));
    return {
      lod: {
        ...lod,
        name: rep.name,
        address: rep.address || '',
        feel: nextFeel,
        ...(rep.amen?.length ? { amen: [...rep.amen] } : { amen: undefined }),
        ...(rep.around?.length
          ? { around: rep.around.map((x) => ({ n: x.n, km: x.km })) }
          : { around: undefined }),
      },
      healed: true,
    };
  },


  /**
   * 在家时也要有一份「今天的日程」。（2026-12-05，Mr.Q 要本地一日游）
   *
   * 家在重庆，想约「下午去鹅岭、晚上吃火锅」—— 可这条链上的
   * `journey_plan_change` / `journey_set_slot` / `journey_eat` 全都卡在两处：
   * `this.plan` 是 null（它只在旅行时构建），或者 `phase !== 'staying'`。
   * 于是当天来回的市内安排进不了 state、不出行程卡、不进日记相册。
   *
   * **为什么不复用 `rebuildPlan`**：那套会掷住宿、查酒店、拉邻居与邀约 ——
   * 在家做这些会生成「今晚住进某某酒店」这种假事实，还白花一次联网查询。
   * 所以住宿直接固定成「自己家」，其余一律不传。
   *
   * **影响面（这一条必须守住）**：`plan` 在 home 变非空之后，那二十多处
   * `phase !== 'staying'` 的守卫仍然按 phase 挡住 —— 日记、照片、碰面、账本
   * 不会因为这个字段出现就误触发。放开的口子只有三个入口。
   */
  ensureHomeDayPlan(now: Date): void {
    if (this.st.phase !== 'home' || this.plan) return;
    const c = this.cityOrNull(this.st.hereId);
    if (!c) return;
    const moment = localMoment(now, c.tz);
    this.plan = planDay({
      city: c,
      dateKey: moment.dateKey,
      shape: 'full',
      /*
       * **在家不给默认行程**（2026-12-06，读者 donahuema 报的）：
       * 原来这里不带 `bare`，于是 `planDay` 按城市景点库一次排满整天。
       * 主人只说「走吧」+ 一次 `journey_eat`，回执里就多出「13:58 坐公交去夫子庙、
       * 20:15 坐船在秦淮河上走一趟」—— 她当成主人安排的，在 QQ 上对质，
       * 还写进了日记。`ownerPlans` 是空的，夫子庙哪来的？插件自己排的。
       *
       * 现在只放三餐与回家睡觉，景点由她自己一项项加。
       */
      bare: true,
      startHour: 0,
      lodging: {
        tier: 'budget',
        kind: '自己家',
        price: 0,
        feel: '回自己家，拖鞋一换就松下来',
      },
      weather: null,
      dayIndex: 0,
      noTaxi: true,
      comfortable: this.purseRich(),
      /* 单 30：在家骨架也吃用户配置的作息与三餐时间。 */
      schedule: resolveDaySchedule(this.cfg),
      /* 单 33：暴露纯函数入参；bare 语义保持原样。 */
      spotSchedulingMode: this.cfg.spotSchedulingMode,
      /* 单 38：Life 风格标签（空/坏标签时零扰动）。 */
      styleTags: this.readLifeStyleTags(),
    });
  },

  async rebuildPlan(
    now: Date,
    shape: 'arrival' | 'full' | 'last' = 'full',
    startHour = 0,
    city?: City,
    override?: Lodging,
  ): Promise<void> {
    const c = city ?? this.cityOrNull(this.st.hereId);
    if (!c) return;
    const moment = localMoment(now, c.tz);
    /*
     * 返程中转城（单 2.21 Bug-1）：人只是暂歇等下一程，不该按观光城市排一整天景点与酒店夜游。
     * 注意 `bare` 只让 planDay 跳过景点/夜游，**lodging 照常落地** —— 单 37 的逐夜住宿账本与
     * `DayPlan.lodging` 非空契约绝不能破。
     */
    const isReturnTransit = Boolean(this.st.returning && c.id !== this.activeReturnHome().id);
    /*
     * 住宿：**先掷档次，再查真名**。
     *
     * 两件事分开：档次是设计（六成普通、四成景观、半百分之一小破店），本地算；
     * 真名要联网，查不到就只说类别。所以没网、没 key、接口挂了，
     * 她今天住什么档次的房一点不受影响 —— 只是别指望她说出店名。
     */
    this.hotels.setKey(this.amapKey());
    this.eateries.setKey(this.amapKey());
    /*
     * 种子按「哪座城 + 这次入住从哪天开始 + 钱紧不紧」算，不用 `Math.random` ——
     * 作息表只在内存里，重启一次就重建一次，随机源一变她就搬家。
     */
    const seed = `${c.id}|${this.st.stayStartedAt ?? 'x'}|${this.isTight() ? 'tight' : 'ok'}`;
    /*
     * **这次入住定的那家，定下来就不许改。**（2026-11-09 Mr.Q：「他怎么又自动改酒店」）
     *
     * 原来只有 `override ?? this.plan?.lodging ?? rollLodging(...)` 三级，
     * `plan` 一被清掉（日切、钱紧度变化都会清）就落回 `rollLodging` ——
     * **过零点重新掷一次骰子**，同一家旅店住三晚第二晚换了牌子，用户没让换。
     *
     * 判据：**酒店是「她住进去」这个动作的结果，不是每天重算的参数。**
     * 所以存在 state 里，按「城市 + 这次落脚的时刻」认；只有三种情况该变 ——
     * 用户让她换（`override`）、换城市、重新落脚。
     */
    const stayKey = `${c.id}|${this.st.stayStartedAt ?? 'x'}`;
    const pinned = this.st.lodging
      && this.st.lodging.cityId === c.id
      && this.st.lodging.stayKey === stayKey
      ? (this.st.lodging.value as unknown as Lodging)
      : null;
    const isCamperMode = !override && !pinned && !this.plan?.lodging && Boolean(this.st.car?.camper);
    let base = override
      ?? pinned
      ?? this.plan?.lodging
      // 最后一个参数：出了国就换那一套房型词（「县城宾馆」不该出现在柏林）。
      // 最后两个参数：出了国就换那一套房型词；地形决定「山景/海景/湖景」能不能开。
      ?? (isCamperMode
        ? camperLodging(c.priceIdx, c.country !== 'CN', terrainOf(c))
        : rollLodging(seededRandom(seed), this.isTight(), c.priceIdx, this.purseRich(),
          c.country !== 'CN', terrainOf(c)));
    /* 旧存档缺设施就补一次（见 healLodgingFacts）；若已清理旧远郊店且单 37 账本静默，无感换挂同档核心真店。 */
    const isCamperLodging = base.kind === '房车营地露营过夜';
    const currentLedger = this.st.lodging
      && this.st.lodging.cityId === c.id
      && this.st.lodging.stayKey === stayKey
      ? this.st.lodging
      : null;
    const staleHeal = (isCamperLodging || override)
      ? { healed: false, lod: base }
      : this.healStaleLodging(base, c.id, seed, currentLedger);
    if (staleHeal.healed) base = staleHeal.lod;
    const heal = isCamperLodging ? { healed: false, lod: base } : this.healLodgingFacts(base, c.id);
    if (heal.healed) base = heal.lod;
    const anyHealed = staleHeal.healed || heal.healed;
    /*
     * **先看本地真数据，再退回联网查。**（2026-11-09）
     *
     * `data/hotel-facts.json` 是 TourMind 拉下来的真店：星级、真价、设施、周边。
     * 有它就不用再问高德 —— 而且高德那条路对海外城市基本是空的。
     *
     * 两条路的差别不只是「有没有名字」：
     * 高德给的是名字 + 猜出来的档次；本地数据给的是**挂牌星级**和**真设施**。
     * 用户已经被「名字猜档次」坑过两次（「汝阳轩源大酒店」二钻 92 块），
     * 所以有真数据时必须用真数据。
     */
    const facts = isCamperLodging ? [] : factsFor(c.id);
    // 已经挂过真名的房型不必再查一次（同一个地方住几天就是同一家）。
    const pois = (isCamperLodging || base.name || override) ? null : (facts.length ? facts : await this.hotels.hotels(c));
    const lodging = withRoomType(override
      ? override
      : (isCamperLodging
        ? base
        : withHotel(base, pois, seededRandom(`${seed}|hotel`), c.priceIdx, c.country !== 'CN')));
    /*
     * 定下来就记住。`override` 是用户明确要求换（`journey_lodging`），要覆盖旧的。
     * 只有这两种情况写盘 —— 普通重算不写，免得每次重建都落一次文件。
     */
    if (override || !pinned || anyHealed) {
      const prevLedger = this.st.lodging && this.st.lodging.cityId === c.id && this.st.lodging.stayKey === stayKey
        ? this.st.lodging
        : null;
      const nightDateKey = moment.dateKey;
      const seedNight = (): StayNightRecord => ({
        roomTypeId: roomTypeOf(lodging).id,
        price: lodging.price,
        confirmedPaidAmount: 0,
        confirmedPendingIds: [],
        refundedAmount: 0,
        pendingDelta: null,
        consumed: false,
      });
      const prevNights = prevLedger?.stayNights ?? {};
      const stayNights: Record<string, StayNightRecord> = { ...prevNights };
      if (!stayNights[nightDateKey] && !override) stayNights[nightDateKey] = seedNight();
      // 单 37 返修：换城/新住宿覆盖旧账本前，把仍有挂起回执/在途扣费/未结退差的旧住宿账本归档保存，
      // 终态回执到达后仍可核对与清理（跨换城/归家保留待处理账本）。
      const oldAll = this.st.lodging;
      if (oldAll && (oldAll.cityId !== c.id || oldAll.stayKey !== stayKey)) {
        const oldNights = Object.values(oldAll.stayNights ?? {});
        const needsPreserve = Boolean(oldAll.pendingLodgingChange)
          || (oldAll.pendingSettleNights?.length ?? 0) > 0
          || oldNights.some((n) => Boolean(n?.pendingDelta || n?.pendingChargeIds?.length || Object.keys(n?.pendingCharges ?? {}).length || (n?.consumed !== true && (Number(n?.confirmedPaidAmount) - Number(n?.refundedAmount)) > 0)));
        if (needsPreserve) {
          // 单 37 复验返修：已离店归档账本显式标记 leftAtMs/needsLeaveRefund，终态回执后自动补发未住夜退差。
          const leftOldAll: typeof oldAll = {
            ...oldAll,
            ...(oldAll.tripId || this.st.tripId ? { tripId: oldAll.tripId ?? this.st.tripId ?? undefined } : {}),
            leftAtMs: Number.isFinite(Number(oldAll.leftAtMs)) && Number(oldAll.leftAtMs) > 0
              ? Number(oldAll.leftAtMs)
              : this.realNow().getTime(),
            needsLeaveRefund: oldAll.needsLeaveRefund === false ? false : true,
          };
          this.st = {
            ...this.st,
            preservedStayLedgers: { ...(this.st.preservedStayLedgers ?? {}), [oldAll.stayKey]: leftOldAll },
          };
        }
      }
      this.st = {
        ...this.st,
        lodging: {
          cityId: c.id,
          stayKey,
          ...((this.st.tripId ?? prevLedger?.tripId) ? { tripId: this.st.tripId ?? prevLedger?.tripId } : {}),
          changeVersion: prevLedger?.changeVersion ?? 0,
          stayNights,
          pendingLodgingChange: prevLedger?.pendingLodgingChange ?? null,
          ...(prevLedger?.pendingSettleNights?.length ? { pendingSettleNights: prevLedger.pendingSettleNights } : {}),
          ...(prevLedger?.pendingConsumeDateKeys?.length ? { pendingConsumeDateKeys: prevLedger.pendingConsumeDateKeys } : {}),
          ...(prevLedger?.leftAtMs ? { leftAtMs: prevLedger.leftAtMs } : {}),
          ...(prevLedger?.needsLeaveRefund !== undefined ? { needsLeaveRefund: prevLedger.needsLeaveRefund } : {}),
          ...(prevLedger?.leaveRefundAttempts !== undefined ? { leaveRefundAttempts: prevLedger.leaveRefundAttempts } : {}),
          value: {
            tier: lodging.tier,
            roomTypeId: roomTypeOf(lodging).id,
            priceQuality: 'unverified',
            kind: lodging.kind,
            price: lodging.price,
            feel: lodging.feel,
            ...(lodging.name ? { name: lodging.name } : {}),
            ...(lodging.address ? { address: lodging.address } : {}),
            /*
             * 设施与周边（2026-11-12）。
             *
             * **这两行以前不在。** 于是 `feel` 里写着「顶层有个小酒吧」，
             * 晚上问她能不能去喝一杯，她说这家没有 —— 因为校验读的是 `amen`，
             * 而 `amen` 从来没被存过（`state.ts` 的反序列化白名单同样要放行）。
             *
             * 加字段时记住：写口、读口、类型声明，**三处都是白名单**。
             */
            ...(lodging.amen?.length ? { amen: [...lodging.amen] } : {}),
            ...(lodging.around?.length
              ? { around: lodging.around.map((x) => ({ n: x.n, km: x.km })) }
              : {}),
          },
        },
      };
      this.persist();
    }
    this.weather.setKey(this.amapKey());
    // 查不到就是 null —— 作息表照排，只是不排日出、不排夜间出门。
    const w = await this.weather.forecast(c, moment.dateKey).catch(() => null);
    /*
     * 碰面：排表之前先看一眼同城同时段还有谁。
     *
     * 拉的是「这一带这会儿有谁」—— 排完表再说就晚了，作息表里那几个节点已经定好，
     * 想加一句「谁也在这儿」得回头改它。所以顺序是：先看，再排，最后报。
     *
     * 拉不到就是空数组，plan 里也就没有那一句。**不硬凑。**
     */
    const meet = typeof this.meetOptionsAsync === 'function' ? await this.meetOptionsAsync() : this.meetOptions();
    const slot = slotOf(startHour || 8);
    /*
     * 邻居和邀约**一起拉**，不串行。
     *
     * 两边各自最多 5 秒超时 —— 串着等，最坏 10 秒，而 `rebuildPlan` 是在巡检里
     * 被 await 的：这十秒里作息节点一个都不会推，用户看到的是「她卡住了」。
     * 并行之后最坏 5 秒，而且本来就没有先后关系。
     */
    const [board, inviteRes] = await Promise.all([
      meet
        ? findNeighbors(meet, c.id, slot)
        : Promise.resolve({ list: [] as { pet: string; doing: string }[], pool: 0, ok: true }),
      meet ? listInvites(meet, c.id) : Promise.resolve({ ok: true as const, list: [] }),
    ]);
    this.lastMeetOk = meet ? board.ok : null;
    if (meet) {
      const real = this.realNow().getTime();
      if (board.ok) {
        /*
         * 排表这一次也把结果交给 `nearbyProbe`（2026-11-20 回补）。
         *
         * 不接的话：六秒后 `tick()` 里的探针还会再打一次 `/sight`（同一分钟第二枪），
         * 而且面板要从两次请求里各取一半 —— 名单来自这次、`here` 来自那次。
         */
        this.noteNeighbors(c.id, moment.dateKey, board, real);
      } else {
        /*
         * 失败要占住退避位。不占的话 `refreshMeetIfDown` 看 `meetRetryAt === 0`
         * 会当「从没试过」，同一轮 tick 里立刻补第三枪，2 分钟那档退避被整档跳过。
         */
        this.meetRetryAt = real;
      }
    }
    const neighbors = board.list;
    /*
     * **她发出去的邀约，有人接了没有。**
     *
     * 「一起走」必须两边都动：原来只有接的人会得到约定，发起者永远不知道有没有人应 ——
     * 于是「发完邀请两条鱼一起去」在机制上不可能发生。这里补发起者那半边。
     * 服务端用 owner_seen 保证只返回一次，不会每次排表都重复建约定。
     */
    if (meet && !this.st.pledge) await this.claimTakenInvite(meet, now);
    /*
     * 拉不到就是空数组：没配服务器、旧服务器、没人发，三种在这里没有区别 ——
     * 差别只在**主动问**的时候才说得出来（`journey_accept` 会给出具体原因）。
     *
     * 两种邀约不进叙事：去她现在这座城的（她已经在），和去**她家**的
     * （接了就等于回家，而回家要走 `journey_return_home` 那条路）。
     * 列表里不该出现「看见了但接不了」的东西 —— 那会让她反复去点一个坏按钮。
     */
    const homeId = this.resolveHome().city.id;
    const invites = (inviteRes.ok ? inviteRes.list : [])
      .map((x) => ({
        id: x.id,
        pet: x.pet,
        to: x.to,
        toName: cityById(x.to)?.name ?? x.to,
        days: x.days,
        note: x.note,
      }))
      .filter((x) => x.to !== c.id && x.to !== homeId);
    /*
     * **同一座城、同一天，重建两次必须得出一模一样的表。**
     *
     * 2026-11-07 Mr.Q 的截图：「怎么前脚骑单车后脚变成电瓶车了」——
     * 同一条「去锦里」的节点推了两遍，一次骑共享单车，一次扫电瓶车。
     *
     * 根因：`planDay` 的随机源是 `Math.random`（`inCityMode` 用它挑交通方式，
     * 而单车和电瓶车的耗时不同、`at` 也跟着不同）。plan 只活在内存里，
     * **重启一次就重建一次**，每次重建都重新掷骰子 —— 于是同一件事既换了车、
     * 又因为 `at` 变了骗过了 `lastBeatKey` 那道去重，被推了第二遍。
     *
     * 传种子随机之后，重建是幂等的：同城同日同 shape，结果一模一样。
     * 这不只是修重复推送 —— 已经发生过的事不该因为一次重启被改写。
     */
    const wfMode = this.cfg.weekdaySpotMode ?? 'normal';
    // 按目的地当地日历星期几判定工作日，避免跨时区或宿主跨零点半路切档。
    const localDow = new Date(`${moment.dateKey}T12:00:00Z`).getUTCDay();
    const isWeekdayLocal = localDow >= 1 && localDow <= 5;
    const weekdayPolicy = isWeekdayLocal ? wfMode : 'normal';
    const casualSpotsOnly = weekdayPolicy === 'casual';
    const skipDaySpots = weekdayPolicy === 'meals_only';
    const useSpotProgress = Boolean(this.cfg.waitMode || wfMode !== 'normal');

    // 先结掉之前留下的核心地标排程日（只有真正按常规消耗过地标的那一天才计入 spotDaysConsumed）
    if (this.st.coreSpotDayKey && this.st.coreSpotDayKey !== moment.dateKey) {
      this.st = {
        ...this.st,
        spotDaysConsumed: (this.st.spotDaysConsumed ?? 0) + 1,
        coreSpotDayKey: null,
      };
      this.persist();
    }
    const dayIdxForPlan = useSpotProgress ? (this.st.spotDaysConsumed ?? 0) : this.stayDayIndex(now);

    const seedModeSuffix = weekdayPolicy === 'normal' ? '' : `|${weekdayPolicy}`;
    const planSeed = `${seed}|plan|${moment.dateKey}|${shape}|${startHour}${seedModeSuffix}`;
    const prevPlan = this.plan;
    const fresh = planDay({
      // 同城同时段的邻居，只进叙事，不参与任何计算。
      neighbors,
      // 这个池子今天一共多少只（不分城市）。只给面板看，不进叙事。
      pool: board.pool,
      invites,
      city: c,
      dateKey: moment.dateKey,
      shape,
      startHour,
      lodging,
      weather: w,
      casualSpotsOnly,
      skipDaySpots,
      /*
       * **第几天决定今天去哪儿。**
       * 到达当天是 0，第二天是 1 —— 开启等你模式或工作日省景点时按实际走过的地标天数递增，
       * 工作日不会把核心地标序号空推过去。
       */
      dayIndex: dayIdxForPlan,
      // 手上有车就开车去景点（2026-11-06）。买车/租车发生在出发那一步。
      /* 档位要一起传下去 —— 只传油种的话，排程永远按 comfort 算油钱。 */
      car: this.st.car ? { fuel: this.st.car.fuel, tier: this.st.car.tier } : null,
      /*
       * 车里只有一套。第三方打车扩展在场时，排程不再自己叫出租（2026-11-10）——
       * 两边都排，同一天日记两段「打车」、账上两笔钱，怎么解释都像补丁。
       */
      noTaxi: this.taxiYields(),
      // 手头宽才在景点买讲解/观光车（2026-11-06）。和酒店、座位同一个判据。
      comfortable: this.purseRich(),
      /*
       * 一起待着的人（2026-11-08）：交给排程，让「一起」出现在日程和饭菜里，
       * 不只出现在「跟谁约了几天」那一句里。
       */
      mate: this.st.pledge && !isDuoPledge(this.st.pledge) && this.st.pledge.arrivedAt && this.st.pledge.cityId === c.id
        ? this.whoOfPledge(this.st.pledge)
        : undefined,
      /*
       * 熟络度跟着一起下去（2026-11-08）—— 日程要知道「今天能不能说那些话」、
       * 「今天有几处会写到他」。不传就等于两个刚约上的人。
       */
      warmth: this.st.pledge && !isDuoPledge(this.st.pledge) && this.st.pledge.arrivedAt && this.st.pledge.cityId === c.id
        ? this.warmthOf(this.st.pledge)
        : undefined,
      /* 她的口味（2026-11-08）：不想再吃的不会再被排到。 */
      taste: this.tasteForPlan(),
      /* 单 30：全路径接入可配置作息与三餐时间（缺省 100% 保持默认时点）。 */
      schedule: resolveDaySchedule(this.cfg),
      rnd: seededRandom(planSeed),
      /* 包车还在服务时间内就全程用它（2026-11-11）。判据见 `charterNow()`。 */
      charter: this.charterNow() !== null,
      /*
       * 景区内代步和「手头宽」分开判（2026-11-10）。
       *
       * 那个问的是「住得起哪档店」，这个问的是「腿要不要歇」——
       * 合在一起的后果是**记账一关，景区里永远只能走路**（见 `spotSpendOk`）。
       */
      spotRideOk: this.spotSpendOk(),
      highFitness: this.isHighFitness(),
      lowEnergy: (this.effectiveLifeEnergy() ?? 100) < 40,
      /* 单 33：运行时按配置决定自由留白或自动排满（默认 free）。 */
      spotSchedulingMode: this.cfg.spotSchedulingMode,
      /* 单 38：Life 风格标签（空/坏标签时零扰动）。 */
      styleTags: this.readLifeStyleTags(),
      /* 单 2.21 Bug-1：返程中转城只留作息/三餐/落脚，不自动排景点与酒店夜游。 */
      ...(isReturnTransit ? { bare: true } : {}),
    });

    /*
     * 第二道保险：**已经推出去的那一段，一个字都不改。**
     *
     * 种子随机让「同参数重建」幂等，但参数本身会变 —— 钱紧了（`isTight` 进种子）、
     * 换了酒店、`shape` 变了，都会让整天的表重排。那些变化只该影响**还没发生的事**。
     *
     * 判据用 `lastBeatKey` 里那个时刻：它之前的是已经说过的话，之后的是还没到的。
     */
    if (!casualSpotsOnly && !skipDaySpots && this.st.coreSpotDayKey !== moment.dateKey && fresh.beats.some((b) => b.kind === 'activity')) {
      this.st = { ...this.st, coreSpotDayKey: moment.dateKey };
      this.persist();
    }

    /*
     * **先给刚排出来的表打上她改过的补丁，再跟已推出的段合并。**
     *
     * 顺序不能反：合并在前、打补丁在后，那些「已经说出去的」格子会被补丁改口 ——
     * 而她上午真去了哪儿是既成事实。补丁只该作用于还没发生的那一段。
     */
    const patched = this.applyPlanPatches(fresh, c.id, moment.dateKey);
    const pushedAt = this.lastPushedAt(moment.dateKey);
    const lodgingChanged = Boolean(
      prevPlan
      && (prevPlan.lodging?.name !== patched.lodging?.name || prevPlan.lodging?.price !== patched.lodging?.price),
    );
    const pendingKeys = new Set(
      [...this.pendingBeats.values()].filter((key: string) => key.startsWith(`${fresh.dateKey}|`)),
    );
    this.plan = prevPlan && prevPlan.dateKey === fresh.dateKey && pushedAt !== null
      ? {
          ...patched,
          beats: [
            ...prevPlan.beats
              .filter((b) => b.at <= pushedAt)
              .map((b) => {
                // 尚未真投递的 deferred 节点或因 changeLodging() 换店的 hotel 节点，不再锁定旧文案
                const isPendingBeat = pendingKeys.has(`${fresh.dateKey}|${b.kind}|${b.at}`);
                if (isPendingBeat || (lodgingChanged && b.kind === 'hotel')) {
                  return patched.beats.find((nb) => nb.kind === b.kind && nb.at === b.at)
                    ?? (b.kind === 'hotel' ? patched.beats.find((nb) => nb.kind === 'hotel') : undefined)
                    ?? b;
                }
                return b;
              }),
            ...patched.beats.filter((b) => b.at > pushedAt),
          ],
        }
      : patched;

    if (this.st.phase === 'staying') {
      const snapDigest = this.buildDayDigest(this.plan, c, now);
      if (snapDigest) {
        this.st = { ...this.st, lastDayDigest: snapDigest };
        this.persist();
      }
    }

    await this.syncPlanWithLife?.(now, c);

    /* 上报「我在这儿」。不 await —— 报不上去也不该拖慢她这一天。 */
    if (meet) {
      const doing = this.plan.beats.find((b) => b.kind === 'activity')?.what ?? '';
      void reportPresence(meet, c.id, moment.dateKey, slot, doing);
    }
  },


  /**
   * 记下「这一轮巡检真的跑过了」（2026-11-13）。
   *
   * 这是 `awayMs` 的新基准：Core 在跑就每轮刷新，停摆了才会变旧。
   * 落盘节流见 `SEEN_SAVE_MS` 的说明。
   *
   * **必须放在算完 `awayMs` 之后调用。** 顺序反了差值恒为 0，
   * 「他离开了 14 小时」就永远说不出来 —— 测试里有一条专门钉这个顺序。
   */
  markSeen(realNowMs: number): void {
    if (realNowMs - this.lastSeenSavedMs < SEEN_SAVE_MS) return;
    this.lastSeenSavedMs = realNowMs;
    this.st = { ...this.st, lastSeenAt: new Date(realNowMs).toISOString() };
    this.persist();
  },


  /**
   * 把该说的那一个节点说出来。
   *
   * 关键在「漏掉几轮怎么办」：Core 关了一夜，醒来时可能已经有三个节点过期。
   * **只推最后一个**，并在正文里说明中间跳过了什么。一次推三条会把她变成报站机，
   * 而她本来该像人一样「哦，一觉睡到中午了」。
   */
  /**
   * 「你不在的这段时间」那一小段（2026-11-11）。
   *
   * 用户的原话：「以前关电脑的时候，鱼不是会在电脑启动的时候冒出一堆
   * 电脑关机时候的信息嘛，现在这个功能怎么没有了。」
   *
   * ## 为什么不照旧做法把事件堆回来
   *
   * 旧版本会堆，是因为**事件按时间排队推**，Core 一关就断，开机时队列里
   * 全是过期的，于是一起涌出来 —— 那不是设计，是副作用。`world.ts` 开头写着
   * 为什么后来改了：「醒来时会堆一堆过期事件一起推，她一口气说十条昨天的事。」
   *
   * 所以这里不做「十条」，做**一条摘要**：多久没见 + 这期间她自己做过的事，
   * 最多三件，夹在第一条事件前面。
   *
   * ## 阈值
   *
   * 6 小时。短于这个的多半是「他上班去了」或「睡了一觉」，硬报一句反而啰嗦 ——
   * 那些时候 `skippedNote`（中间跨过了 N 个点）已经够了。
   */
  awayNote(): string {
    const AWAY_MIN_MS = 6 * 3_600_000;
    if (this.awayMs < AWAY_MIN_MS) return '';
    const hours = Math.round(this.awayMs / 3_600_000);
    const span = hours >= 36
      ? `${Math.floor(hours / 24)} 天（约 ${hours} 小时）`
      : `${hours} 个小时`;
    /*
     * 「这期间她做了什么」从今天的作息表里取 —— **不挑睡觉和赶路**，
     * 那两样说了等于没说。最多三件：离开很久的时候全列出来，就又成了报站机。
     *
     * 跨天的话 plan 会被重排，所以这里只有今天的；跨天那段用「多久没见」概括，
     * 不再编细节 —— 编出来的日程不如不说。
     */
    const beats = this.plan?.beats ?? [];
    const did = beats
      .filter((b) => b.kind === 'activity' || b.kind === 'breakfast' || b.kind === 'lunch' || b.kind === 'dinner')
      .slice(-3)
      .map((b) => b.what);
    const body = did.length ? `今天的日程里她已经过了：${did.join('；')}。` : '';
    const where = this.st.phase === 'traveling' ? '还在路上' : `在${this.cityName(this.st.hereId)}`;
    return `（他离开了 ${span}，刚回到屏幕前。这段时间她自己过着 —— 现在${where}。${body}这些只是背景，不用一条条补，也别把这段时间讲成一份报告。）`;
  },


  /** 依据生活层（life-public.json）实时安排与生理需求调整当天尚未发生的行程。 */
  async syncPlanWithLife(now: Date, city: City, preReadSch?: LifeScheduleView | null): Promise<boolean> {
    if (!this.plan || this.st.phase !== 'staying') return false;
    const moment = localMoment(now, city.tz);
    if (this.plan.dateKey !== moment.dateKey) return false;
    if (this.st.rest && this.st.rest.dateKey === moment.dateKey) return false;

    const sch = preReadSch !== undefined ? preReadSch : (this.readLifeSchedule?.() ?? null);
    if (!sch) return false;

    const realNowMs = this.realNow().getTime();
    const speed = this.speedNow();
    const busyUntilMs = lifeBusyUntilFromView(sch, realNowMs);
    let busyUntilHour: number | null = null;
    if (busyUntilMs > realNowMs) {
      const endWorld = new Date(now.getTime() + (busyUntilMs - realNowMs) * speed);
      const endMoment = localMoment(endWorld, city.tz);
      busyUntilHour = endMoment.dateKey === moment.dateKey ? endMoment.decimal : 23.95;
    }

    const busyActId = sch.asleepUntilMs > realNowMs
      ? 'sleep'
      : (sch.activity?.occupiesPlace ? sch.activity.id : undefined);
    const care = lifeNeedsCareFromView(sch);
    const needsCare = Boolean(care);
    const isHotelAct = Boolean(
      sch.asleepUntilMs > realNowMs
      || (sch.activity?.occupiesPlace && HOTEL_ONLY_LIFE_ACTS.has(sch.activity.id)),
    );

    const res = adjustPlanForLife(this.plan, {
      localNow: moment.decimal,
      pushedAt: this.lastPushedAt(moment.dateKey),
      busyUntilHour,
      busyActId,
      isHotelAct,
      needsCare,
      ledger: this.st.lifeEffectLedger,
      planPatches: this.st.planPatches,
    });
    if (res.shiftedMeals.length || res.droppedMealIds.length) this.persist();
    if (!res.changed) return false;

    this.plan = res.plan;
    if (res.droppedSpots.length > 0) {
      const reason = busyUntilHour !== null
        ? (sch.asleepUntilMs > realNowMs ? '还在补觉' : `正在「${sch.activity?.label ?? '忙生活里的事'}」`)
        : (care ? care.reasons.join('、') : '临时腾不出时间');
      const spots = res.droppedSpots.join('、');
      await this.push(
        'journey.plan',
        `plan-drop-${moment.dateKey}-${spots}`,
        planTogetherText(`因为${reason}，原本安排的「${spots}」时间赶不上了，这一段先不去。`, Boolean(this.cfg.withUser)),
        'debounce',
      );
    }
    return true;
  },


  /**
   * 给一顿饭递一张五维条子，并按「哪一格饭」判重。
   *
   * 2026-12-11 Mr.Q 报的：「journey 吃了饭，life 却没有吃饭，饱食度也没回复」。
   *
   * 病根有两层：
   * ① `journey_eat` 是「现在就去吃」，可它只改了日程那行字，**一点五维都没反哺**；
   * ② 节拍反哺只认 `breakfast / lunch / dinner` 三种 kind，落在空档里的自由格
   *    （`kind: 'beat'`）永远是零 —— 她自己在街边吃碗面，life 那边不知道。
   *
   * 现在两个入口（节拍走到 / 她当场去吃）共用 `feedMealToLife()` 这一个口子，
   * 键写进 `st.ateKeys`：**一顿饭只算一次**，别一餐给两回饱腹。
   */
  /** 把「这一格已反哺过」记到节拍与补丁上，重排后也别再发一遍。 */
  markBeatSent(b: Beat): void {
    Object.assign(b, { lifeEffectSent: true });
    const dateKey = this.plan?.dateKey;
    const patches: PlanPatch[] = this.st.planPatches ?? [];
    const idx = patches.findIndex(
      (x: PlanPatch) => x.dateKey === dateKey && x.cityId === this.st.hereId
        && x.at === b.at && (x.kind ?? 'activity') === b.kind,
    );
    if (idx >= 0) patches[idx] = { ...patches[idx]!, lifeEffectSent: true };
    this.persist();
  },

  /**
   * 到点结算显式预约的餐饮（单 5 双入口之一）。
   *
   * 只认 `meal:${mealId}` 这一把键：节拍走到和这里走到同一条 `queueLifeEffectOnce`，
   * 谁先到谁发、另一边立刻跳过。键记在落盘账本里，重启重排也丢不了。
   */
  flushDueScheduledMeals(now: Date): number {
    const ledger: LifeEffectLedger | undefined = this.st.lifeEffectLedger;
    if (!ledger?.scheduledMeals?.length) return 0;
    let flushed = 0;
    let dirty = false;
    for (const s of [...ledger.scheduledMeals]) {
      const c = typeof this.cityOrNull === 'function' ? this.cityOrNull(s.cityId) : null;
      if (!c) continue;
      const m = localMoment(now, c.tz);
      /*
       * 日期必须先于钟点比对（验收 R1）：昨天的预约哪怕钟点还没到今天这一刻，
       * 也不能在次日同一钟点变成一顿幽灵餐；未来的日子更不能提前结算。
       */
      if (s.dateKey < m.dateKey) {
        ledger.scheduledMeals = ledger.scheduledMeals.filter((x) => x.mealId !== s.mealId);
        dirty = true;
        continue;
      }
      if (s.dateKey > m.dateKey) continue;
      if (s.at > m.decimal + 1 / 120) continue;
      const key = `meal:${s.mealId}`;
      const before = flushed;
      /*
       * 主餐次兜底（单 2.21 Bug-3）：同日同城同一正餐最多反哺一次饱腹。
       * 加餐（slotKind === 'beat'）不占主餐次键，早/午/晚/夜宵各自独立。
       */
      const period = s.mealPeriod ?? (s.slotKind === 'breakfast' || s.slotKind === 'lunch' || s.slotKind === 'dinner'
        ? s.slotKind : undefined);
      const periodKey = period ? `${s.dateKey}|${s.cityId}|period:${period}` : undefined;
      if (!hasLifeEffectSent(this, key) && !(periodKey && hasLifeEffectSent(this, periodKey))) {
        if (queueLifeEffectOnce(this, key, s.label || '预约餐到点结算', {
          vitalsDelta: { food: s.foodGain, social: s.socialGain },
          ...(s.moodText ? { moodlet: { text: s.moodText, kind: 'good' as const, hours: 3 } } : {}),
        })) {
          flushed++;
          if (periodKey) claimLifeEffect(this, periodKey);
        }
      }
      ledger.scheduledMeals = ledger.scheduledMeals.filter((x) => x.mealId !== s.mealId);
      /* 已发过（或没发成）也要把出账即时落盘，不能等下一次真结算才写。 */
      if (flushed === before) dirty = true;
      const beat = this.plan?.beats?.find((b: Beat) => b.mealId === s.mealId);
      if (beat) this.markBeatSent(beat);
    }
    if (flushed || dirty) this.persist();
    return flushed;
  },

  async advanceBeats(now: Date, city: City, localNow: number, dateKey: string): Promise<void> {
    const plan = this.plan;
    if (!plan) return;
    /* 到期预约先结算：节拍与 home/stay tick 共用这一个去重口，绝不双发。 */
    this.flushDueScheduledMeals?.(now);
    /*
     * 今天歇着的时候，`activity` 一律不算「该说的」。
     *
     * ro-berry 的反馈：她说累了要歇着，接下来还是按作息出门了 ——
     * 因为「累了」只存在于她说的话里，排好的表一个字没改。这里把表真的改掉。
     * 饭点和回酒店保留：歇着不是绝食。
     */
    const r = this.st.rest;
    const resting = r && r.dateKey === dateKey;
    const allDue = plan.beats.filter((b) => b.at <= localNow && !(resting && b.kind === 'activity' && b.at >= r.from));
    const hasMate = Boolean(this.cfg.withUser || (!isDuoPledge(this.st.pledge) && this.st.pledge?.arrivedAt && this.st.pledge.cityId === city.id));
    /* 单 33：带 spot 的 activity 节拍越过当前当地时刻即记进景点级访问账本（幂等；重复结算不重复）。 */
    for (const b of allDue) {
      if (b.kind !== 'activity') continue;
      const spot = typeof b.spot === 'string' ? b.spot.trim() : '';
      if (spot) this.recordSpotVisit(city.id, spot, dateKey);
      /*
       * 单 33 回归修：兜底景点曾被 `fallback` 过滤连带吞掉五维 —— 这里独立结算
       * 全部到期 activity（含 fallback），按 spot 稳定键幂等，不依赖 journey.beat 推送。
       */
      const socialBeat = /讲解|导游|搭话|集市|夜市|茶馆|拼桌|老板|聊|民俗|演出|剧场/.test(b.what ?? '');
      const midCompanion = Boolean(spot) && b.until !== undefined && plan.beats.some(
        (x: Beat) => x.kind === 'activity' && (x.spot ?? '').trim() === spot && x.until === undefined && x.at > b.at && x.at < b.until!,
      );
      const singleShot = b.until !== undefined && !midCompanion;
      const social = singleShot
        ? (hasMate ? 20 : (socialBeat ? 14 : 10))
        : (hasMate ? 16 : (socialBeat ? 8 : 6));
      queueLifeEffectOnce(this, `spot:${dateKey}|${city.id}|${b.at}|${spot || (b.what ?? '').slice(0, 24)}`, '逛景点', {
        vitalsDelta: { fun: singleShot ? 26 : 14, social },
      });
    }
    /*
     * 单 41 退修：早餐可重试待投递记录。上次失败的早饭在故障恢复后继续重试，
     * 跨过午饭前半小时超时清理，记录已持久化所以重启也能续上；即使当前没有到期节拍也要重试。
     */
    const pbd = this.st.pendingBreakfastDelivery;
    if (pbd && pbd.dateKey === dateKey && pbd.cityId === city.id) {
      const schedRetry = resolveDaySchedule(this.cfg);
      if (localNow >= schedRetry.lunchHour - 0.5) {
        this.st = { ...this.st, pendingBreakfastDelivery: null };
        if (this.breakfastAttemptPendingKey === pbd.periodKey) this.breakfastAttemptPendingKey = null;
        this.persist();
      } else if (typeof this.hasLifeSpendChannel === 'function' && this.hasLifeSpendChannel()) {
        if (hasLifeEffectSent(this, pbd.periodKey)) {
          this.st = { ...this.st, pendingBreakfastDelivery: null };
          if (this.breakfastAttemptPendingKey === pbd.periodKey) this.breakfastAttemptPendingKey = null;
          this.persist();
        } else {
          const ok = this.queueLifeEffect
            ? this.queueLifeEffect('旅途早饭', { vitalsDelta: pbd.vitalsDelta }) === true
            : false;
          if (ok) {
            claimLifeEffect(this, pbd.periodKey);
            if (pbd.mealKey) claimLifeEffect(this, pbd.mealKey);
            this.st = { ...this.st, pendingBreakfastDelivery: null };
            if (this.breakfastAttemptPendingKey === pbd.periodKey) this.breakfastAttemptPendingKey = null;
            this.persist();
          } else {
            this.breakfastAttemptPendingKey = pbd.periodKey;
          }
        }
      } else if (pbd.needPush && pbd.text) {
        try {
          await this.push('journey.beat', `beat-${dateKey}-breakfast-${pbd.at}`, pbd.text, 'debounce', undefined, { tags: ['snapshot'] });
          claimLifeEffect(this, pbd.periodKey);
          this.st = { ...this.st, pendingBreakfastDelivery: null };
          if (this.breakfastAttemptPendingKey === pbd.periodKey) this.breakfastAttemptPendingKey = null;
          this.persist();
        } catch {
          this.st = { ...this.st, pendingBreakfastDelivery: { ...pbd, attempts: (pbd.attempts ?? 1) + 1 } };
          this.breakfastAttemptPendingKey = pbd.periodKey;
          this.persist();
        }
      }
    }
    /* 单 33：超时兜底节拍只更新 plan/摘要，不主动推 journey.beat。 */
    const due = allDue.filter((b) => b.fallback !== true);
    if (!due.length) return;
    const last = due[due.length - 1];
    const key = `${dateKey}|${last.kind}|${last.at}`;
    if (key === this.st.lastBeatKey) return;
    /*
     * 单 2.21 Bug-2：两道硬闸，专治「重启两次重发同一条 14:30」。
     *
     * ① `lastBeatKey` 只存最后一条，重建后尾项可能回落到旧时刻；`sentBeatKeys` 是落盘的一批，
     *    同一条键永不再发。② 同日单调水位：早于已推过时刻的尾项一律不放行，**绝不回退水位**。
     */
    if ((this.st.sentBeatKeys ?? []).includes(key)) return;
    /* 就地解析 lastBeatKey，不依赖 `lastPushedAt` 方法（轻量桩只带 st 不带全套原型方法）。 */
    const prev = this.st.lastBeatKey ? String(this.st.lastBeatKey).split('|') : null;
    const pushedAt = prev && prev[0] === dateKey && Number.isFinite(Number(prev[2])) ? Number(prev[2]) : null;
    if (pushedAt !== null && last.at <= pushedAt + 1e-6) return;

    const prevKey0 = this.st.lastBeatKey;
    const lifeSchEarly = this.readLifeSchedule?.() ?? null;
    const realNowMsEarly = (this.realNow ? this.realNow() : new Date()).getTime();
    const lifeBusyEarly = lifeBusyUntilFromView(lifeSchEarly, realNowMsEarly) > realNowMsEarly;
    /* chat/rest 等非占场所活动不触发延迟，但 life 侧 isBusy 仍会拒收 wash 票 —— 单独记下。 */
    const lifeHasAnyAct = Boolean(lifeSchEarly?.activity && lifeSchEarly.activity.untilMs > realNowMsEarly);
    if (lifeBusyEarly) {
      const deferThis = shouldDeferBeatOnLifeBusy(last);
      let pendingDeferred = false;
      if (!deferThis && (last.kind === 'sleep' || last.kind === 'beat')) {
        const sameDay = Boolean(prevKey0 && prevKey0.startsWith(`${dateKey}|`));
        const prevIdx = sameDay
          ? due.findIndex((b) => `${dateKey}|${b.kind}|${b.at}` === prevKey0)
          : -1;
        const prevAt = sameDay ? Number(prevKey0!.split('|')[2]) : NaN;
        const pending = prevIdx >= 0
          ? due.slice(prevIdx + 1)
          : (Number.isFinite(prevAt) ? due.filter((b) => b.at > prevAt) : due);
        pendingDeferred = pending.some((b) => shouldDeferBeatOnLifeBusy(b));
      }
      if (deferThis || pendingDeferred) return;
    }

    const prevKey = prevKey0;
    const isSameDayContinuation = Boolean(prevKey && prevKey.startsWith(`${dateKey}|`));
    const isCrossDayReviewBoot = !isSameDayContinuation && this.pendingReviewDateKey === dateKey;
    const awaySpanMs = Math.max(0, Number(this.awayReviewMs) || 0);
    this.awayReviewMs = 0;
    if (this.pendingReviewDateKey === dateKey) this.pendingReviewDateKey = null;

    const skipped = due.filter((b) => `${dateKey}|${b.kind}|${b.at}` !== prevKey).length - 1;

    this.st = { ...this.st, lastBeatKey: key };
    this.persist();

    /*
     * 计算本次新跨过的节拍：
     * - 先保留完整区间 `fullMissed` 给合并离线补记与首处景点补拍；
     * - 再截断出 `newlyDue` 反哺 `life` 五维（最多最近 4 拍）。
     * - 当跨天夜间开机或当日停机重启且离线 >= 90 分钟时，同样收拢当日已过的非唤醒节拍。
     */
    let fullMissed: Beat[] = [last];
    if (isSameDayContinuation && prevKey) {
      const prevIdx = due.findIndex((b) => `${dateKey}|${b.kind}|${b.at}` === prevKey);
      if (prevIdx >= 0) {
        fullMissed = due.slice(prevIdx + 1);
      } else {
        const prevAt = Number(prevKey.split('|')[2]);
        if (Number.isFinite(prevAt)) {
          const after = due.filter((b) => b.at > prevAt);
          if (after.length) fullMissed = after;
        }
      }
    } else if (isCrossDayReviewBoot || (awaySpanMs >= 90 * 60_000 && this.st.stayDateKey === dateKey)) {
      const meaningful = due.filter((b) => b.kind !== 'wake' && b.kind !== 'arrive');
      if (meaningful.length) fullMissed = meaningful;
    }
    const newlyDue = fullMissed.length > 6 ? fullMissed.slice(-4) : fullMissed;
    /* 本轮真要发的键一并落盘（单 2.21 Bug-2）：重启后内存 `pushedKeys` 清零也不重发。 */
    const sentKeys = [...(this.st.sentBeatKeys ?? [])];
    for (const bk of [key, ...newlyDue.map((b) => `${dateKey}|${b.kind}|${b.at}`)]) {
      if (!sentKeys.includes(bk)) sentKeys.push(bk);
    }
    this.st = { ...this.st, sentBeatKeys: sentKeys.slice(-64) };
    this.persist();
    /*
     * 离线跨了 6 拍以上时，前缀被 slice(-4) 截掉的餐饮格不能再吞掉 ——
     * 合并补发最多一次（键进 sentKeys，重启也不会再补一遍）。
     */
    if (fullMissed.length > 6) {
      const missedMeals = fullMissed.slice(0, -4).filter(
        (b) => b.kind === 'breakfast' || b.kind === 'lunch' || b.kind === 'dinner'
          || (b.kind === 'beat' && MEAL_LIKE_TEXT.test(b.what ?? '')),
      );
      if (missedMeals.length) {
        queueLifeEffectOnce(this, `${dateKey}|${city.id}|offline-meals`, '离线路上补了口吃的', {
          vitalsDelta: { food: 22 },
        });
      }
    }

    /*
     * 旅行节点反哺 life 五维（不扣钱，请客模式同样生效）必须在 `sleep`/`arrive` 提前 return 之前执行，
     * 否则跨过晚饭、洗澡直接进入睡点时会把前面的真实生理恢复全部吞掉。
     */
    const tier = plan.lodging?.tier ?? 'budget';
    const lifeSch = lifeSchEarly;
    const washingNow = lifeSch?.activity?.id === 'wash';
    const skipFood = Boolean(
      (lifeSch?.vitals?.food !== null && lifeSch?.vitals?.food !== undefined && lifeSch.vitals.food >= 88)
      || (lifeSch?.activity && ['eat', 'feast', 'cook', 'supper'].includes(lifeSch.activity.id)),
    );
    /* 单 41：没装 Life 时早饭只能靠「节拍确实发出」确认，绝不拿预记的 sentBeatKeys 顶替。 */
    const pendingNoLifeBreakfast: string[] = [];
    for (const b of newlyDue) {
      /* 预约餐用稳定 mealId 判重；普通格用日期|城市|kind|at，不用易变钟点当预约唯一键。 */
      const mealKey = b.mealId ? `meal:${b.mealId}` : `${dateKey}|${city.id}|${b.kind}|${b.at}`;
      if (b.mealId && hasLifeEffectSent(this, mealKey)) continue;
      /*
       * 主餐次兜底（单 2.21 Bug-3）：同日同城同一正餐只反哺一次饱腹。
       * 加餐（kind === 'beat'）不占这个键，早/午/晚/夜宵各自独立生效。
       */
      const isMainMeal = b.kind === 'breakfast' || b.kind === 'lunch' || b.kind === 'dinner';
      const periodKey = isMainMeal ? `${dateKey}|${city.id}|period:${b.kind}` : undefined;
      if (periodKey && hasLifeEffectSent(this, periodKey)) continue;
      if (b.kind === 'breakfast') {
        const vitalsDelta = skipFood
          ? { social: hasMate ? 5 : 2 }
          : { food: 22, social: hasMate ? 5 : 2 };
        const feedOk = feedMealToLife(this, mealKey, '旅途早饭', { vitalsDelta });
        if (feedOk) {
          if (periodKey) claimLifeEffect(this, periodKey);
          this.markBeatSent?.(b);
          if (periodKey) {
            this.breakfastAttemptPendingKey = null;
            if (this.st.pendingBreakfastDelivery?.periodKey === periodKey) {
              this.st = { ...this.st, pendingBreakfastDelivery: null };
            }
          }
        } else {
          // 失败不预占 sentBeatKeys/成功键，拆出独立可重试记录，故障恢复后继续重试。
          const bKey = `${dateKey}|breakfast|${b.at}`;
          if (periodKey) {
            this.st = {
              ...this.st,
              sentBeatKeys: (this.st.sentBeatKeys ?? []).filter((k) => k !== bKey),
              ...(periodKey ? {
                pendingBreakfastDelivery: {
                  dateKey, cityId: city.id, periodKey, mealKey, at: b.at, vitalsDelta,
                  needPush: false, attempts: 1,
                },
              } : {}),
            };
            this.breakfastAttemptPendingKey = periodKey;
            this.persist();
          }
          if (periodKey
            && typeof this.hasLifeSpendChannel === 'function' && !this.hasLifeSpendChannel()
            && (this as { _lastLifeEffectDelivery?: string })._lastLifeEffectDelivery !== 'unknown') {
            // 只看 Life 账本在不在，不看 life-public.json —— 后者只是广播，收不了票。
            // 投递结果未知（null）时不降级为「节拍推送确认」，继续待重试。
            pendingNoLifeBreakfast.push(periodKey);
          }
        }
      } else if (b.kind === 'lunch' || b.kind === 'dinner') {
        const richMeal = tier === 'luxury' || this.purseRich();
        const vitalsDelta = skipFood
          ? { social: hasMate ? 8 : 2 }
          : { food: richMeal ? 36 : 30, social: hasMate ? 8 : 2 };
        if (feedMealToLife(this, mealKey, '旅途正餐', {
          vitalsDelta,
          ...(richMeal ? { moodlet: { text: '在当地吃了顿顺口的好饭', kind: 'good', hours: 3 } } : {}),
        })) {
          if (periodKey) claimLifeEffect(this, periodKey);
          this.markBeatSent?.(b);
        }
      } else if (b.kind === 'beat') {
        /*
         * 自由格的顺序是死规矩（单 5）：洗浴动作 → 吃饭 → 小憩。
         * 「去泡汤」只能落到温泉（只加清爽），绝不能被 MEAL_LIKE_TEXT 误判成吃饭。
         * 单 28 复验 R2：读条期间非餐食自由 beat（泡汤/小憩/散步）不结算五维；餐食例外放行。
         */
        const mealLike = MEAL_LIKE_TEXT.test(b.what ?? '');
        if (lifeBusyEarly && !mealLike) continue;
        const bathAct = inferHotelActionFromText(b.what ?? '', { mode: 'user-beat' });
        if (bathAct && isMainBathAction(bathAct.what)) {
          const bathKey = `${dateKey}|${city.id}|free-bath|${b.at}`;
          if (!washingNow && !bathDone(this, dateKey, city.id) && !hasLifeEffectSent(this, bathKey)) {
            const eff = hotelNightLifeEffect(bathAct.what, bathAct.label, tier);
            if (queueLifeEffectOnce(this, bathKey, eff.note, {
              vitalsDelta: eff.vitalsDelta,
              ...(eff.fitnessDelta ? { fitnessDelta: eff.fitnessDelta } : {}),
              ...(eff.moodlet ? { moodlet: eff.moodlet } : {}),
            })) {
              markBathDone(this, dateKey, city.id);
              this.markBeatSent?.(b);
            }
          }
        } else if (mealLike) {
          if (feedMealToLife(this, mealKey, '旅途加餐', {
            vitalsDelta: skipFood ? { social: 1 } : { food: 18 },
          })) this.markBeatSent?.(b);
        } else if (REST_LIKE_TEXT.test(b.what ?? '')) {
          if (queueLifeEffectOnce(this, `${dateKey}|${city.id}|rest-beat|${b.at}`, '旅途小憩醒过神', {
            vitalsDelta: { energy: 12, fun: 2 },
          })) this.markBeatSent?.(b);
        }
      } else if (b.kind === 'hotel') {
        /* 单 28：life 读条中先不递酒店洗漱/落脚票；等读条结束后下一拍统一重算结算一次。 */
        if (lifeBusyEarly) continue;
        /* 普通入住严禁宽松洗浴正则；只有结构化 hotelAction 或历史固定模板句才算数。 */
        const act = b.hotelAction
          ? { what: b.hotelAction, label: b.hotelLabel ?? '' }
          : inferHotelActionFromText(b.what ?? '', { mode: 'hotel-legacy' });
        if (act && isMainBathAction(act.what)) {
          if (!washingNow && !bathDone(this, dateKey, city.id)) {
            const eff = hotelNightLifeEffect(act.what, act.label, tier);
            /* 专属 bath 格在线实时发读条票；离线补记保留 vitalsDelta，避免次日滞后拉读条。 */
            const realtimeBath = act.what === 'bath' && localNow - b.at <= 0.5 && !lifeBusyEarly && !lifeHasAnyAct;
            const effect: LifeEffect = realtimeBath
              ? { act: 'wash' }
              : {
                vitalsDelta: eff.vitalsDelta,
                ...(eff.fitnessDelta ? { fitnessDelta: eff.fitnessDelta } : {}),
                ...(eff.moodlet ? { moodlet: eff.moodlet } : {}),
              };
            if (queueLifeEffectOnce(this, `bath:${dateKey}|${city.id}|${b.at}`, eff.note, effect)) {
              markBathDone(this, dateKey, city.id);
              this.markBeatSent?.(b);
            }
          }
        } else if (act) {
          const eff = hotelNightLifeEffect(act.what, act.label, tier);
          queueLifeEffectOnce(this, `hotel:${dateKey}|${city.id}|${b.at}|${act.what}`, eff.note, {
            vitalsDelta: eff.vitalsDelta,
            ...(eff.fitnessDelta ? { fitnessDelta: eff.fitnessDelta } : {}),
            ...(eff.moodlet ? { moodlet: eff.moodlet } : {}),
          });
        } else {
          const cleanNow = lifeSch?.vitals?.clean;
          const needClean = typeof cleanNow !== 'number' || cleanNow < 85;
          const fallbackOk = !washingNow
            && !bathDone(this, dateKey, city.id)
            && !planHasMainBath(plan.beats)
            && localNow >= 21
            && needClean;
          if (fallbackOk) {
            if (queueLifeEffectOnce(this, `bath:${dateKey}|${city.id}|fallback`, '回酒店洗漱保底', {
              vitalsDelta: { clean: tier === 'luxury' || tier === 'view' ? 40 : 35, energy: 3 },
            })) {
              markBathDone(this, dateKey, city.id);
              this.markBeatSent?.(b);
            }
          } else {
            const hotelBonus = tier === 'luxury'
              ? { clean: 18, energy: 8 }
              : tier === 'view'
                ? { clean: 15, energy: 5 }
                : tier === 'comfort'
                  ? { clean: 12, energy: 3 }
                  : { clean: 10 };
            this.queueLifeEffect?.('回酒店落脚歇息', { vitalsDelta: hotelBonus });
          }
        }
      }
    }

    const hasDayContent = fullMissed.some(
      (b) => b.kind === 'activity' || b.kind === 'sunrise' || b.kind === 'breakfast' || b.kind === 'lunch' || b.kind === 'dinner',
    );
    const useUnifiedReview = awaySpanMs >= 90 * 60_000
      && last.kind !== 'arrive'
      && hasDayContent
      && (
        fullMissed.length >= 2
        || (fullMissed.length === 1 && fullMissed[0].kind === 'activity' && localNow - fullMissed[0].at >= 1.5)
      );

    if (useUnifiedReview) {
      const cleanBeat = (b: Beat): string =>
        stripClashClock(b.what, b.at).replace(/。{2,}/g, '。').replace(/[。\s]+$/, '');
      const actAll = fullMissed.filter((b) => b.kind === 'activity');
      const dedupedActs: Beat[] = [];
      for (const a of actAll) {
        const key = a.spot?.trim();
        if (!key) {
          dedupedActs.push(a);
          continue;
        }
        const existingIdx = dedupedActs.findIndex((x) => x.spot?.trim() === key);
        if (existingIdx < 0) {
          dedupedActs.push(a);
        } else if (dedupedActs[existingIdx].until === undefined && a.until !== undefined) {
          dedupedActs[existingIdx] = a;
        }
      }
      const pickedActs = dedupedActs.length > 2 ? [dedupedActs[0], dedupedActs[dedupedActs.length - 1]] : dedupedActs;
      const actItems = pickedActs.map((a) => {
        const clean = cleanBeat(a);
        return a.spot && !clean.includes(a.spot) ? `${a.spot}（${clean}）` : clean;
      });
      const hasSunrise = !actItems.length && fullMissed.some((b) => b.kind === 'sunrise');
      const actsClause = actItems.length
        ? `白天出门去了：${actItems.join('、')}`
        : hasSunrise
          ? '早起去看了场日出'
          : '';
      const meals = fullMissed.filter((b) => b.kind === 'breakfast' || b.kind === 'lunch' || b.kind === 'dinner');
      const lastMeal = meals.length ? meals[meals.length - 1] : null;
      const mealClause = lastMeal ? `吃饭这块：${cleanBeat(lastMeal)}` : '';
      const tail = last.kind === 'sleep'
        ? '这会儿天晚了，已经睡下了。'
        : last.kind === 'hotel'
          ? `${cleanBeat(last)}。`
          : last.kind === 'night'
            ? `${cleanBeat(last)}，准备收工回酒店了。`
            : last.kind === 'breakfast' || last.kind === 'lunch' || last.kind === 'dinner'
              ? '刚吃完这顿正缓着。'
              : '刚才忙完这一阵，这会儿正喘口气。';

      const hours = Math.round(awaySpanMs / 3_600_000);
      const mins = Math.max(1, Math.round(awaySpanMs / 60_000));
      const awayLabel = hours >= 2 ? `${hours} 个小时` : `${mins} 分钟`;
      const summaryParts = [actsClause, mealClause].filter(Boolean).join('；');
      const segStart = Math.round((fullMissed[0]?.at ?? last.at) * 10);
      const segEnd = Math.round(last.at * 10);
      const reviewKey = `away-review-${dateKey}-${segStart}-${segEnd}`;

      const firstAct = actAll[0];
      const canBackfillPhoto = this.cfg.offlineBackfillPhoto !== false && Boolean(firstAct);
      const backfillSpot = firstAct ? (firstAct.spot ?? spotFromBeat(firstAct.what)) : '';
      const backfillHour = firstAct ? Math.round(firstAct.at * 60) / 60 : Math.round(localNow * 60) / 60;
      const reviewOfferTail = canBackfillPhoto && typeof this.autoPhotoOfferLine === 'function'
        ? this.autoPhotoOfferLine(city, backfillHour, dateKey, backfillSpot, plan.weather, false, '')
        : '';
      this.pendingBackfillPhoto = reviewOfferTail && firstAct
        ? { cityId: city.id, dateKey, hour: backfillHour, spot: backfillSpot }
        : null;

      const reviewText = planTogetherText(`${city.name}，当地 ${fmtHour(localNow)}。你离开的这 ${awayLabel}里，${summaryParts}。${tail}${reviewOfferTail}`, Boolean(this.cfg.withUser));
      try {
        await this.push('journey.beat', reviewKey, reviewText, 'flush', undefined, { tags: ['snapshot'] });
        // 无 Life 的早餐：节拍确实发出后才落成功键，失败/未发一律保留重试资格。
        for (const pk of pendingNoLifeBreakfast) {
          if (claimLifeEffect(this, pk)) this.breakfastAttemptPendingKey = null;
        }
      } catch {
        // 宿主推送失败：把无 Life 的早饭记成待重试（保留文本，下轮/重启重试），绝不预占成功键。
        const cur = this.st.pendingBreakfastDelivery;
        if (cur) {
          this.st = {
            ...this.st,
            pendingBreakfastDelivery: { ...cur, needPush: true, text: reviewText, attempts: (cur.attempts ?? 1) },
          };
          this.persist();
        }
      }

      if (canBackfillPhoto) {
        if (typeof this.triggerAutoPhoto === 'function') {
          this.triggerAutoPhoto(city, backfillHour, dateKey, backfillSpot, plan.weather);
        } else {
          void this.maybePhoto(city, backfillHour, dateKey, backfillSpot, plan.weather);
        }
      }
      return;
    }

    // 阈值给 5。
    //
    // 一两个点被跨过是正常的：巡检间隔虽按倍速自适应，但 `await pushEvent` 会等
    // 宿主把事件处理完，模型思考几秒到几十秒，这段时间世界时间照样在走。
    // 24x 下这通常只跳一两个；240x（测试用的极端值）下会跳四五个。
    // 提示得太勤，每条事件后面都挂一句「中间有 N 个点过去了」，反而成了噪音。
    const skippedNote = skipped >= 5
      ? `（中间跨过了 ${skipped} 个点，不用一条条补。）`
      : '';

    const text = planTogetherText(beatText(city, plan, last.kind, last.at, last.what, last.pilgrim, localNow) + skippedNote, Boolean(this.cfg.withUser));
    // 两类节点不单独叫醒她：
    //   `sleep` —— 每天都会发生的沉默时刻，说了也没意思；
    //   `arrive` —— 由 `journey.arrive` 事件负责，再推一遍就是同一件事说两遍。
    if (last.kind === 'sleep' || last.kind === 'arrive') return;
    const trigger: TriggerMode = last.kind === 'hotel' || last.kind === 'sunrise' ? 'flush' : 'debounce';
    const usesDeferred = Boolean(
      this.host && typeof this.host.pushDeferred === 'function' && this.host.pushDeferred.length > 0,
    );
    /* 单 28 复验 R3：只有应避让类型才因读条被 deferredRender 丢弃；餐食（含餐食自由格）照推。 */
    const deferrableBeat = shouldDeferBeatOnLifeBusy(last);
    const senderKey = `beat-${dateKey}-${last.kind}-${last.at}`;
    if (usesDeferred) this.pendingBeats.set(senderKey, key);
    const clearPending = () => {
      if (this.pendingBeats.get(senderKey) === key) this.pendingBeats.delete(senderKey);
    };
    const actSpot = last.kind === 'activity' ? (last.spot ?? spotFromBeat(last.what)) : '';
    const actHour = Math.round(localNow * 60) / 60;
    const offerTail = last.kind === 'activity' && typeof this.autoPhotoOfferLine === 'function'
      ? this.autoPhotoOfferLine(city, actHour, dateKey, actSpot, plan.weather, false, '')
      : '';
    try {
    await this.push('journey.beat', senderKey, text + offerTail, trigger, undefined, {
      tags: ['snapshot'],
      deferredRender: () => {
        if (this.st.lastBeatKey !== key || this.st.phase !== 'staying' || !this.plan) {
          clearPending();
          return null;
        }
        const liveCity = cityById(this.st.hereId ?? '');
        if (!liveCity || liveCity.id !== city.id) {
          clearPending();
          return null;
        }
        const liveSch = this.readLifeSchedule?.() ?? null;
        const liveRealMs = (this.realNow ? this.realNow() : new Date()).getTime();
        if (deferrableBeat && lifeBusyUntilFromView(liveSch, liveRealMs) > liveRealMs) {
          clearPending();
          return null;
        }
        const liveRest = this.st.rest;
        const isResting = liveRest && liveRest.dateKey === dateKey;
        const liveBeat = this.plan.beats.find((b) => b.kind === last.kind && b.at === last.at)
          ?? (last.kind === 'hotel' ? this.plan.beats.find((b) => b.kind === 'hotel') : undefined);
        if (!liveBeat || (isResting && liveBeat.kind === 'activity' && liveBeat.at >= liveRest.from)) {
          clearPending();
          return null;
        }
        const liveMoment = localMoment(this.worldNow(), liveCity.tz);
        const baseText = planTogetherText(beatText(liveCity, this.plan, liveBeat.kind, liveBeat.at, liveBeat.what, liveBeat.pilgrim, liveMoment.decimal) + skippedNote, Boolean(this.cfg.withUser));
        if (liveBeat.kind !== 'activity' || typeof this.autoPhotoOfferLine !== 'function') return baseText;
        const liveSpot = liveBeat.spot ?? spotFromBeat(liveBeat.what);
        const liveOffer = this.autoPhotoOfferLine(
          liveCity,
          Math.round(liveMoment.decimal * 60) / 60,
          liveMoment.dateKey,
          liveSpot,
          this.plan.weather,
          false,
          '',
        );
        return planTogetherText(baseText + liveOffer, Boolean(this.cfg.withUser));
      },
    });
    // 无 Life 的早餐：节拍确实发出后才落成功键，失败/未发一律保留重试资格。
    for (const pk of pendingNoLifeBreakfast) {
      if (claimLifeEffect(this, pk)) {
        this.breakfastAttemptPendingKey = null;
        if (this.st.pendingBreakfastDelivery?.periodKey === pk) {
          this.st = { ...this.st, pendingBreakfastDelivery: null };
          this.persist();
        }
      }
    }
    } catch {
      // 宿主推送失败：无 Life 的早饭转成待重试（含文本），不预占成功键。
      const cur = this.st.pendingBreakfastDelivery;
      if (cur) {
        this.st = {
          ...this.st,
          pendingBreakfastDelivery: { ...cur, needPush: true, text: text + offerTail, attempts: (cur.attempts ?? 1) },
        };
        this.persist();
      }
      this.breakfastAttemptPendingKey = cur?.periodKey ?? this.breakfastAttemptPendingKey;
    }

    // 拍一张：只在「出去逛」这个节点，一天一次。**不 await** ——
    // 生图要十几秒，等它会把这个巡检卡住，后面该推的节点全被推迟。
    if (last.kind === 'activity') {
      const spotArg = last.spot ?? spotFromBeat(last.what);
      const hrArg = Math.round(localNow * 60) / 60;
      if (typeof this.triggerAutoPhoto === 'function') {
        this.triggerAutoPhoto(city, hrArg, dateKey, spotArg, plan.weather);
      } else {
        void this.maybePhoto(city, hrArg, dateKey, spotArg, plan.weather);
      }
    }
  },


  /**
   * 认领一条「我发的、被人接了」的邀约：自己也往那座城走。
   *
   * 语义和「接别人的」完全对称 —— 到了各待同样的天数，谁先到谁等。
   * 差别只在**谁先动**：接的人是当场拍板，发起者是在下一次排表时才看到。
   */
  /**
   * 读 / 写对某个伙伴的印象。
   *
   * 名字必须跟她从池子里看到的一模一样 —— 服务端只给名字，没有 id，
   * 所以这里不做模糊匹配：「小银」匹配到「小银鱼」听起来贴心，
   * 实际会让她把印象记到另一个名字上，而且事后完全看不出来。
   */
  petMemory(name: string, impression: string): { text: string } {
    const pets = this.st.pets ?? {};
    const key = String(name || '').trim();
    if (!key) return { text: this.petListText(pets) };

    const text = String(impression || '').trim();
    const cur = pets[key];
    if (text) {
      this.st = { ...this.st, pets: setPetImpression(pets, key, text) };
      this.persist();
      return {
        text: cur
          ? `记下了。跟${key}一起走过 ${cur.times} 次，现在你对他的是：「${text}」`
          : `记下了：「${key}」—— 「${text}」。不过你还没跟他一起走过，这条只是印象。`,
      };
    }
    if (!cur) {
      return {
        text: `你跟「${key}」没一起走过。名字要跟池子里显示的一字不差 —— `
          + '不带名字调一次，我把记得的人都列给你。',
      };
    }
    return {
      text: `${key}：一起走过 ${cur.times} 次${cur.last ? `，上次 ${cur.last}` : ''}。`
        + (cur.impression ? `你的印象：「${cur.impression}」` : '还没写过印象。'),
    };
  },


  /** 名单。按「上次见面」倒序 —— 最近一起玩过的人排前面。 */
  petListText(pets: PetsMap): string {
    const list = Object.entries(pets)
      .sort((a, b) => String(b[1].last || '').localeCompare(String(a[1].last || '')));
    if (!list.length) {
      return '还没跟谁一起走过。等哪天接了谁的邀约，我会记一笔 —— 到那时你再写印象。';
    }
    return list.map(([n, p]) => `${n}：${p.times} 次`
      + (p.last ? `，上次 ${p.last}` : '')
      + (p.impression ? `；「${p.impression}」` : '；没写印象')).join('\n');
  },


  /**
   * 她的口味：地方、吃食、景色。
   *
   * 不带参数就是读。带 kind + name 就是写一条（`like` 默认 true）。
   *
   * 三处刻意的取舍：
   *
   * 1. **只收这三类。** 多开一类，她就得先想「这个算哪类」—— 分类成本高于记录价值，
   *    最后一条都不会写。
   * 2. **名字按原样存，不改写。** 「牦牛肉汤」不要被规整成「牛肉汤」：
   *    她下次想吃的是那一碗，不是任何一碗。
   * 3. **不喜欢的也要记。** 只记喜欢的，推荐永远在扩大，不会收窄。
   */
  taste(kind: string, name: string, note: string, like: boolean | undefined): { text: string } {
    const k = String(kind || '').trim() as TasteKind;
    const key = String(name || '').trim();
    const cur = this.st.taste ?? emptyTaste();

    if (!key) {
      const said = tasteSummary(cur);
      return {
        text: said
          ? `你现在记着这些：\n${said}\n\n要加一条就说清哪一类、叫什么、为什么。`
          : '你的口味表还是空的。吃过什么好吃的、看过什么叫你停下来的，都能记一条 —— '
            + '地方、吃食、景色三类。',
      };
    }
    if (!TASTE_KINDS.includes(k)) {
      return {
        text: `「${kind || '空'}」不是能记的一类。只有三类：place（地方）、food（吃食）、scenery（景色）。`,
      };
    }

    const here = this.cityOrNull(this.st.hereId) ?? this.cityOrNull(this.st.tripHomeId);
    const dateKey = here
      ? localMoment(this.worldNow(), here.tz).dateKey
      : new Date().toISOString().slice(0, 10);

    /*
     * 「地方」存的是**一座城一张**照片，不是每个景点一张。
     *
     * Mr.Q 的原话：「地方指的是一个城市选一张她最喜欢的图片，如果每个风景点都算进去，
     * 那照片就太多了」。所以这里按城市名去相册里找那一座城最近拍的那张；
     * 她要是写了个景点名（玉泉观），先按景点找，找不到再按城市找 —— 两种写法都别落空。
     */
    const photo = k === 'place' ? (this.cityPhotoOf(key) ?? '') : '';
    this.st = { ...this.st, taste: setTaste(cur, k, key, note, like !== false, dateKey, photo) };
    this.persist();
    const label = k === 'place' ? '地方' : k === 'food' ? '吃食' : '景色';
    const why = String(note || '').trim();
    return {
      text: `记下了（${label}）：${key}${like === false ? ' —— 不喜欢，以后别再推荐' : ''}`
        + (why ? `，理由是「${why}」` : '')
        + (photo ? `。配的是你在${key}拍的那一张（${this.photoTitleOf(photo) ?? '相册里那张'}）` : '')
        + `。记在 ${dateKey}，跟人走 —— 换台机器也还在。`,
    };
  },


  /** 今晚住哪儿。不带参数就是读。 */
  lodgingInfo(): { text: string } {
    const here = this.cityOrNull(this.st.hereId);
    if (!here || this.st.phase !== 'staying' || !this.plan) {
      return {
        text: '她这会儿不在住处 —— 在路上，或者还没落脚。别替她编一间房出来。',
      };
    }
    const l = this.plan.lodging;
    return {
      text: `今晚住 ${lodgingLabel(l)}，一晚 ${l.price} 块左右。${l.feel}`
        + (l.address ? `地址在${l.address}。` : '')
        + ' 想换一家就说一声。',
    };
  },


  /**
   * 在当地租一辆车（2026-11-06）。
   *
   * 三个前置：**人在城里**（路上租不了，落地才是「当地」）、**手上没车**（一辆够用）、
   * **钱够**（记账开着才判）。三条都在扣钱之前，跟 `takeInvite` 同一条规矩：
   * 先看清，再答应。
   *
   * 租到之后 `this.plan = null`，下一次巡检会重建当天的作息 —— 城里那几个点
   * 就从「走过去」变成「开车去」。**不手动 rebuild**：`rebuildPlan` 从 0 点重排，
   * 晚上八点调它会多推一串已经过去的时间点，而 `lastBeatKey` 只挡得住重复的、
   * 挡不住顺序乱。
   */
  /**
   * 单 26：在途服务区小憩（`phase === 'traveling'` 时的 `journey_rest`）。
   *
   * 长途汽车 / 自驾（含房车）/ 摩托车途中可以停进服务区小憩一会：向 life 递一张
   * `{ amount: 0, act: 'nap', note: '服务区小憩' }` 的纯状态条子（无 vitalsDelta），
   * 由 life 启动 60 分钟的 `nap` 读条。前置检查 life 日程：正忙（任意 activity 读条）
   * 或正在睡时直接 isError 说明剩余分钟、不发票；同一段 leg 只发一次；
   * 步行 / 自行车 / 电瓶车等仍拒绝，不递任何条子。
   *
   * 不碰 `this.plan` / `this.st.rest`，也不把 `journey.road` 服务区见闻自动变成 nap。
   */
  restOnRoad(reason: string): { text: string; isError?: boolean } {
    const leg = this.st.leg as {
      id?: string; fromId?: string; toId?: string; modeId?: string;
      departedAt?: string; seatId?: string;
    } | null;
    const roadRestModes = new Set(['bus', 'car', 'motorcycle']);
    if (!leg || !roadRestModes.has(String(leg.modeId ?? ''))) {
      return {
        text: '她这会儿不在城里待着 —— 路上（走路、骑车、电瓶车等）歇不了，'
          + '这个动作只在停留或长途大巴/自驾/摩托车在途时才有用。',
        isError: true,
      };
    }

    const legKey = leg.id
      ? String(leg.id)
      : `${leg.fromId ?? ''}>${leg.toId ?? ''}|${leg.departedAt ?? ''}|${leg.modeId ?? ''}${leg.seatId ? `|${leg.seatId}` : ''}`;
    const key = `road-rest:${legKey}`;
    if (hasLifeEffectSent(this, key)) {
      return { text: '这一段路已经在服务区小憩过了 —— 同一段车只歇一次，别叠着来。' };
    }

    const nowMs = (this.realNow?.() ?? new Date()).getTime();
    const sch = this.readLifeSchedule?.();
    const asleepUntil = sch && sch.asleepUntilMs > nowMs ? sch.asleepUntilMs : 0;
    const actUntil = sch?.activity && sch.activity.untilMs > nowMs ? sch.activity.untilMs : 0;
    if (asleepUntil > 0 || actUntil > 0) {
      const until = Math.max(asleepUntil, actUntil);
      const mins = Math.max(1, Math.ceil((until - nowMs) / 60_000));
      if (asleepUntil >= actUntil) {
        return { text: `她这会儿正在睡，还有约 ${mins} 分钟醒 —— 别叠小憩，等她醒了再说。`, isError: true };
      }
      const label = sch?.activity?.label || sch?.activity?.id || '忙着';
      return {
        text: `她正在忙（「${label}」），还有约 ${mins} 分钟才收尾 —— 等忙完再歇，别叠小憩。`,
        isError: true,
      };
    }

    if (!existsSync(join(this.opts.dataDir, 'life-state.json'))) {
      return {
        text: '在服务区停下车歇了口气 —— 不过没装「模拟鱼生」，那边没有 60 分钟小憩读条可开，精力还得你自己留意。',
      };
    }

    if (!queueLifeEffectOnce(this, key, '服务区小憩', { act: 'nap' })) {
      return { text: '这一段路已经在服务区小憩过了 —— 同一段车只歇一次，别叠着来。' };
    }
    const why = String(reason || '').trim();
    return {
      text: '在服务区停下车歇会儿'
        + (why ? `（${why}）` : '')
        + ' —— 已让小憩一会（60 分钟），那边会顺着把精力慢慢补回来。',
    };
  },

  /**
   * 今天剩下的不逛了，真的歇下来（2026-11-07）。
   *
   * **不清 `this.plan`。** 清了会让下一轮巡检从 0 点重排当天，把上午已经推过的
   * 作息整段重推一遍（144 天长跑在租车那版抓过这个，见 `rentCar` 的注释）。
   * 这里只落一个 `rest` 标记，`advanceBeats` 自己会跳过被它盖住的 `activity`。
   */
  async restNow(reason: string): Promise<{ text: string; isError?: boolean }> {
    if (this.st.phase === 'traveling') {
      return this.restOnRoad(reason);
    }
    if (this.st.phase !== 'staying') {
      return { text: '她这会儿不在城里待着 —— 这个动作只在停留时有用。路上照样会累，但那是另一回事。', isError: true };
    }
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return { text: '连自己在哪都不知道，歇不了。', isError: true };
    if (!this.plan) return { text: '今天还没排表，等一下再说。', isError: true };

    const now = this.worldNow();
    const moment = localMoment(now, here.tz);
    const cur = this.st.rest;
    if (cur && cur.dateKey === moment.dateKey) {
      return { text: '今天已经歇着了 —— 剩下的点不会再出门，明天照原计划。' };
    }
    const why = reason.trim() || '累了';

    this.st = {
      ...this.st,
      rest: { dateKey: moment.dateKey, from: moment.decimal, reason: why },
    };
    const restDigest = this.buildDayDigest(this.plan, here, now);
    if (restDigest) this.st = { ...this.st, lastDayDigest: restDigest };
    this.persist();

    /*
     * 小憩回精（单 5）：一天一次、含重启，精力够高或 life 正在睡觉就不补 ——
     * 睡眠那部分归 life 唯一主导，journey 不许拿 asleepUntilMs 猜昨晚睡没睡。
     */
    const sch = this.readLifeSchedule?.();
    const energyNow = sch?.vitals?.energy;
    const sleeping = Boolean(sch && sch.asleepUntilMs > (this.realNow?.().getTime?.() ?? 0));
    if (this.st.restLifeEffectOn !== moment.dateKey
      && !sleeping
      && (typeof energyNow !== 'number' || energyNow < 90)) {
      if (queueLifeEffectOnce(this, `rest:${moment.dateKey}`, '旅途小憩缓过劲', {
        vitalsDelta: { energy: 25, fun: 6 },
      })) {
        this.st = { ...this.st, restLifeEffectOn: moment.dateKey };
        this.persist();
      }
    }

    /*
     * 数一下还剩几个点被砍掉 —— 回执里给个具体数，她才知道自己说了算不算。
     * 一个都没有（比如已经晚上了）也要照实说，否则她会以为自己白折腾一趟。
     */
    const left = this.plan.beats.filter((b) => b.kind === 'activity' && b.at >= moment.decimal).length;
    return {
      text: left > 0
        ? `好，今天剩下那 ${left} 个点不去了（${why}）。在${here.name}待着，`
          + '饭点照常吃、晚上照常回酒店，明天照原计划。'
        : `今天本来也没什么点剩下了（${why}）—— 那就早点歇，明天照原计划。`,
    };
  },


  /**
   * 尝试通过「鱼鱼出行」房车租赁文件桥完成报价 + 下单。
   * - `rvRentalSource === 'builtin'` 或未检测到在线心跳时零延迟返回 `fallback`；
   * - 无驾照 / 预算不足返回 `denied`；
   * - 超时或不可用返回 `fallback` 并记录清晰日志，由调用方安全回退内置租车。
   */
  async tryRentRvExternal(params: {
    pickupCity: City;
    returnCity: City;
    days: number;
    worldNow: Date;
    note: string;
  }): Promise<
    | { outcome: 'booked'; data: RvBookData }
    | { outcome: 'denied'; code: 'NO_LICENSE' | 'BUDGET_TOO_LOW'; message: string }
    | { outcome: 'fallback'; reason: string }
  > {
    if (this.cfg.rvRentalSource === 'builtin') {
      return { outcome: 'fallback', reason: 'builtin-configured' };
    }
    if (!this.effectiveHasLicense()) {
      return { outcome: 'denied', code: 'NO_LICENSE', message: '还没有驾照，不能租房车。' };
    }
    const days = Math.min(7, Math.max(1, Math.round(params.days)));
    const pickupAt = params.worldNow.toISOString();
    const returnAt = new Date(params.worldNow.getTime() + days * 86_400_000).toISOString();
    const left = this.purseLeft();
    const budget = left === null ? 0 : Math.max(0, Math.round(left));
    const timing = this.rvTimingOpts();

    const quoteRes = await requestRvQuote(this.opts.dataDir, {
      cityId: params.pickupCity.id,
      cityName: params.pickupCity.name,
      returnCityId: params.returnCity.id,
      returnCityName: params.returnCity.name,
      pickupAt,
      returnAt,
      days,
      licenseOk: true,
      budget,
      note: params.note,
    }, timing);

    if (!quoteRes.ok) {
      if (!quoteRes.fallback && (quoteRes.code === 'NO_LICENSE' || quoteRes.code === 'BUDGET_TOO_LOW')) {
        return { outcome: 'denied', code: quoteRes.code, message: quoteRes.message };
      }
      if (quoteRes.timedOut) {
        this.log?.warn('鱼鱼出行房车租赁超时，已回退到环游世界内置租车');
      } else if (quoteRes.code !== 'UNAVAILABLE') {
        this.log?.info(`鱼鱼出行房车报价不可用（${quoteRes.code}：${quoteRes.message}），已回退到环游世界内置租车`);
      }
      return { outcome: 'fallback', reason: quoteRes.code };
    }

    if (left !== null && left < quoteRes.data.total) {
      return {
        outcome: 'denied',
        code: 'BUDGET_TOO_LOW',
        message: `鱼鱼出行房车租金 ${quoteRes.data.total} 块（一天 ${quoteRes.data.dailyRate}），她手上只剩 ${Math.max(0, Math.round(left))} 块，租不起。`,
      };
    }

    const bookRes = await requestRvBook(this.opts.dataDir, {
      quoteId: quoteRes.data.quoteId,
      cityId: params.pickupCity.id,
      cityName: params.pickupCity.name,
      returnCityId: params.returnCity.id,
      returnCityName: params.returnCity.name,
      pickupAt,
      returnAt,
      days,
      licenseOk: true,
      budget,
      note: params.note,
    }, timing);

    if (!bookRes.ok) {
      if (!bookRes.fallback && (bookRes.code === 'NO_LICENSE' || bookRes.code === 'BUDGET_TOO_LOW')) {
        return { outcome: 'denied', code: bookRes.code, message: bookRes.message };
      }
      if (bookRes.timedOut) {
        this.log?.warn('鱼鱼出行房车租赁超时，已回退到环游世界内置租车');
      } else {
        this.log?.info(`鱼鱼出行房车下单不可用（${bookRes.code}：${bookRes.message}），已回退到环游世界内置租车`);
      }
      return { outcome: 'fallback', reason: bookRes.code };
    }

    return { outcome: 'booked', data: bookRes.data };
  },


  /** 若当前持有鱼鱼出行租来的房车，在清车前通知对方归还（不阻塞本地清车）。 */
  async returnRvIfExternal(returnCity: City | null, worldNow: Date, note: string): Promise<boolean> {
    const car = this.st.car;
    if (!car || car.rentalSource !== 'fish-ride' || !car.rentalId) return false;
    const pickupCity = this.cityOrNull(car.pickupCityId ?? '') ?? returnCity ?? this.resolveHome().city;
    const retCity = returnCity ?? pickupCity;
    const res = await requestRvReturn(this.opts.dataDir, {
      rentalId: car.rentalId,
      cityId: pickupCity.id,
      cityName: pickupCity.name,
      returnCityId: retCity.id,
      returnCityName: retCity.name,
      returnedAt: worldNow.toISOString(),
      note,
    }, this.rvTimingOpts());
    if (!res.ok) {
      this.log?.info(`鱼鱼出行房车还车回执未确认（${res.code}：${res.message}），已本地清理车辆状态。`);
      return false;
    }
    return true;
  },


  async rentCar(
    days: number,
    ev?: boolean,
    /** 车的档。不传按 `comfort` —— 就是原来那个 200/天的价。 */
    tier?: CarTier,
  ): Promise<{ text: string; isError?: boolean }> {
    if (!this.effectiveHasLicense()) {
      const why = this.hasLifeInstalled()
        ? '她在「模拟鱼生」里还没考下驾照，租不了车 —— 先去把驾照考出来再开。'
        : '她还没驾照，租不了车 —— 坐公交或者在设置里把「她有驾照」打开。';
      return { text: why, isError: true };
    }
    if (this.st.phase === 'traveling') {
      return { text: '她在路上，租不了车 —— 到了地方再说，那时候才叫「当地」。', isError: true };
    }
    if (this.st.car) {
      const cur = CAR_TIERS[this.st.car.tier ?? 'comfort'];
      const left = this.st.car.days > 0 ? `还剩 ${this.st.car.days} 天` : '一直能用';
      return { text: `已经有车了（${cur.name}，${left}）—— 一辆够用，不用再租。`, isError: true };
    }
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return { text: '连自己在哪都不知道，租不了车。', isError: true };

    /*
     * 天数要夹住。`days === 0` 不能走 `|| 3`（它 falsy）：0 在 `car` 里的语义是
     * 「自己的车、不递减」，拿它当「没填」就会静默租三天 —— 用户说「就今天一天」，
     * 账单上却是六百。
     */
    const n = days === undefined || days === null || !Number.isFinite(Number(days))
      ? 3
      : Math.min(7, Math.max(1, Math.round(Number(days))));
    /* 没填或不认识的档按 comfort（原来的默认价），不因为一个坏参数就给她降级或涨价。 */
    const t: CarTier = tier === 'economy' || tier === 'luxury' || tier === 'camper' ? tier : 'comfort';
    const spec = CAR_TIERS[t];
    /* 不指定就按车行的库存掷（四成电车），和城际自驾那条用同一个比例。 */
    const fuel: 'oil' | 'ev' = ev === undefined ? (Math.random() < 0.4 ? 'ev' : 'oil') : ev ? 'ev' : 'oil';

    // 房车档优先走鱼鱼出行文件桥：成交后由鱼鱼出行单源记账，环游世界跳过内置 addSpent。
    if (t === 'camper') {
      const rv = await this.tryRentRvExternal({
        pickupCity: here,
        returnCity: here,
        days: n,
        worldNow: this.worldNow(),
        note: `${here.name}当地取车，${n} 天后同城归还`,
      });
      if (rv.outcome === 'denied') {
        return { text: rv.message, isError: true };
      }
      if (rv.outcome === 'booked') {
        const d = rv.data;
        this.st = {
          ...this.st,
          car: {
            fuel,
            days: d.days,
            km: 0,
            tier: 'camper',
            camper: true,
            rentalId: d.rentalId,
            rentalSource: 'fish-ride',
            ...(d.plate ? { plate: d.plate } : {}),
            dailyRate: d.dailyRate,
            rentalTotal: d.total,
            pickupCityId: here.id,
            returnCityId: here.id,
          },
        };
        this.persist();

        const plateText = d.plate ? `（车牌 ${d.plate}）` : '';
        await this.push(
          'journey.car',
          `car-rent-${this.st.hereId}-${this.worldNow().getTime().toString(36)}`,
          planTogetherText(`在${here.name}通过鱼鱼出行租了辆房车${plateText}，${d.days} 天，租金 ${d.total} 块（一天 ${d.dailyRate}，由鱼鱼出行统一记账）。`
            + '明天起城里开车去景点，晚上也能驻营地过夜。', Boolean(this.cfg.withUser)),
          'flush',
        );
        return {
          text: `租好了：在${here.name}通过鱼鱼出行租到一辆房车${plateText}，${d.days} 天，租金 ${d.total} 块（一天 ${d.dailyRate}，由鱼鱼出行单源入账，不重复扣费）。`
            + `车的感觉：${spec.feel}。`
            + '今天剩下的安排不动，**明天起**城里开车，到期自动还车。',
        };
      }
    }

    const fee = spec.price * n;
    const left = this.purseLeft();
    if (left !== null && left < fee) {
      return {
        text: `租金 ${fee} 块（${spec.name}一天 ${spec.price}），她手上只剩 ${Math.max(0, Math.round(left))} 块，`
          + '租不起。跟他说实话：坐公交、或者等她打完工攒够了再说 —— 别答应下来。',
        isError: true,
      };
    }

    if (this.cfg.moneyEnabled) this.addSpent(fee);
    this.st = {
      ...this.st,
      car: {
        fuel,
        days: n,
        km: 0,
        tier: t,
        ...(t === 'camper' ? { camper: true, rentalSource: 'builtin' as const } : {}),
      },
    };
    /*
     * **不动 `this.plan`。**
     *
     * 试过清空让下一轮重建，结果 144 天的 goto 档抓到重复事件
     * `beat-2027-01-10-commute-14.25`：`rebuildPlan` 从 0 点重排，
     * 下午租车会把当天上午的作息整段重推一遍，而 `lastBeatKey` 只记最后一条，
     * 挡不住顺序被打乱。手动 `rebuildPlan(now, 'full', 当前时刻)` 也有同一类风险
     * （会丢掉「此刻正在做什么」）。
     *
     * 所以当天剩下的点还是按原计划走，**明天跨天重建时自然开车**。
     * 回执里照实说：「明天起」。
     */
    this.persist();

    const what = `${spec.name}${fuel === 'ev' ? '，电车' : ''}`;
    await this.push(
      'journey.car',
      `car-rent-${this.st.hereId}-${this.worldNow().getTime().toString(36)}`,
      planTogetherText(`在${here.name}租了辆车（${what}），${n} 天，${fee} 块。`
        + '明天起城里那几个点开车去，油钱按公里算。', Boolean(this.cfg.withUser)),
      'flush',
    );
    return {
      text: `租好了：${here.name}一辆${what}，${n} 天，${fee} 块（一天 ${spec.price}）。`
        + `车的感觉：${spec.feel}。`
        + '今天剩下的安排不动，**明天起**城里也开车。到期自动还，不用特意记。',
    };
  },


  /**
   * 换一家。
   *
   * 2026-11-05 Mr.Q：「换酒店直接两种模式都打开吧，用户让肥鱼换，肥鱼可以换」。
   *
   * 「两种模式」是**记账开 / 记账关**。记账关着的时候 `isTight()` 恒为 false，
   * 原来那条「钱紧了、日切时把 plan 清掉重掷」永远不触发 ——
   * 也就是说没开记账的人，让鱼换酒店，鱼一辈子都换不了。现在这个动作不看钱袋档位，
   * 只看「人在不在住处」。
   *
   * 三件事是刻意的：
   *
   * 1. **差价照实记，但只在记账开着时记。** 关着的时候钱根本不存在，
   *    替用户扣一笔，他会莫名其妙看到「今天花了三百」。
   * 2. **用真随机，不用种子随机。** 换房是人的决定，不是可复现的推演；
   *    种子随机会让同一句话说两遍换到同一间房 —— 那就成了没换。
   * 3. **换完就说清「今晚就住这儿」。** 不提醒的话，她下一句还会提上一家的名字，
   *    而那个名字已经不在时间轴上了。
   */
  async changeLodging(want: string, reason: string): Promise<{ text: string; isError?: boolean }> {
    const here = this.cityOrNull(this.st.hereId);
    if (!here || this.st.phase !== 'staying' || !this.plan) {
      return {
        text: '她这会儿不在住处 —— 在路上，或者还没落脚，换不了房。跟他说等住下来再说。',
      };
    }
    const cur = this.plan.lodging;
    const w: LodgingWant = want === 'cheaper' || want === 'nicer' ? want : 'any';

    const serialGate = Boolean(
      this.st.lodging?.pendingLodgingChange
      || Object.values(this.st.lodging?.stayNights ?? {}).some((n) => Boolean(n?.pendingDelta)),
    );
    if (serialGate) {
      return {
        text: '上一笔换房差价仍在等待回执结算，请稍后再换（等 life 回执落地后会自动解锁）。',
        isError: true,
      };
    }

    const cityFacts = factsFor(here.id);
    const curIsStale = Boolean(cityFacts.length && cur.name && !cityFacts.some((f) => f.name === cur.name));
    let base = rerollLodging(cur, Math.random, this.isTight(), here.priceIdx, w,
      this.purseRich(), here.country !== 'CN', terrainOf(here));
    const sameTierFallback = base.kind === cur.kind && base.price === cur.price;
    if (sameTierFallback && !curIsStale) {
      return {
        text: `${lodgingLabel(cur)} 已经是这一带最便宜的了（一晚 ${cur.price} 块），今晚先住这儿。`
          + '再往下就只有车站边那种地方，不值得。',
      };
    }
    if (curIsStale && base.name === cur.name) {
      const { name: _n, address: _a, amen: _am, around: _ar, ...cleanBase } = base;
      base = cleanBase;
    }
    this.hotels.setKey(this.amapKey());
    this.eateries.setKey(this.amapKey());
    const facts = cityFacts.filter((f) => f.name !== cur.name);
    const abroad = here.country !== 'CN';
    const pois = base.name ? null : (facts.length ? facts : await this.hotels.hotels(here).catch(() => null));
    let next = withRoomType(withHotel(base, pois, Math.random, here.priceIdx, abroad));
    /*
     * Item 290 R1 P2-1：若旧店已处最低档且新池同档无可用真店（pickHotel === null），
     * 不得抹掉店名并空转递增 changeVersion，直接返回已是最低档且零改动状态。
     */
    if (sameTierFallback && curIsStale && !next.name) {
      return {
        text: `${lodgingLabel(cur)} 已经是这一带最便宜的了（一晚 ${cur.price} 块），今晚先住这儿。`
          + '再往下就只有车站边那种地方，不值得。',
      };
    }

    const curVal = withRoomType(cur as Lodging);
    const stayKey = `${here.id}|${this.st.stayStartedAt ?? 'x'}`;
    const dateKey = this.plan.dateKey;
    const curRt = roomTypeOf(curVal).id;
    const lodgingValueOf = (l: Lodging): StayLodging['value'] => ({
      tier: l.tier,
      roomTypeId: roomTypeOf(l).id,
      priceQuality: 'unverified',
      kind: l.kind,
      price: l.price,
      feel: l.feel,
      ...(l.name ? { name: l.name } : {}),
      ...(l.address ? { address: l.address } : {}),
      ...(l.amen?.length ? { amen: [...l.amen] } : {}),
      ...(l.around?.length ? { around: l.around.map((x) => ({ n: x.n, km: x.km })) } : {}),
    });

    const existingLedger = this.st.lodging && this.st.lodging.cityId === here.id && this.st.lodging.stayKey === stayKey
      ? this.st.lodging
      : null;
    let initNights: Record<string, StayNightRecord> = { ...(existingLedger?.stayNights ?? {}) };
    if (!initNights[dateKey]) {
      initNights[dateKey] = {
        roomTypeId: curRt,
        price: curVal.price,
        confirmedPaidAmount: 0,
        confirmedPendingIds: [],
        refundedAmount: 0,
        pendingDelta: null,
        consumed: false,
      };
    }
    {
      const r = initNights[dateKey]!;
      if (!r.pendingDelta && r.confirmedPaidAmount === 0 && r.consumed !== true) {
        initNights[dateKey] = { ...r, roomTypeId: curRt, price: curVal.price };
      }
    }
    const baselineLodging: StayLodging = {
      cityId: here.id,
      stayKey,
      changeVersion: existingLedger?.changeVersion ?? 0,
      stayNights: initNights,
      pendingLodgingChange: null,
      value: lodgingValueOf(curVal),
    };
    const ledger = existingLedger
      ? { ...existingLedger, value: lodgingValueOf(curVal), stayNights: initNights }
      : baselineLodging;

    const entries = Object.entries(initNights)
      .filter(([, n]) => Boolean(n) && n.consumed !== true)
      .sort(([a], [b]) => a.localeCompare(b));
    const paidEntries = entries.filter(([, n]) => (n.confirmedPaidAmount - n.refundedAmount) > 0);
    // 「未付」严格指已确认实付为 0 且没有在途待付（pendingChargeIds）。
    const unpaidEntries = entries.filter(([, n]) =>
      (n.confirmedPaidAmount - n.refundedAmount) <= 0
      && !(n.pendingChargeIds?.length)
      && !Object.keys(n.pendingCharges ?? {}).length);

    const left = this.cfg.moneyEnabled ? this.purseLeft() : null;
    const assessNeed = (cand: Lodging): number => {
      const p = cand.price;
      let paidDelta = 0;
      for (const [, n] of paidEntries) {
        const oldNet = Math.max(0, n.confirmedPaidAmount - n.refundedAmount);
        if (p > oldNet) paidDelta += p - oldNet;
      }
      const unpaidCount = unpaidEntries.length;
      const mealsBuffer = MEALS_PER_DAY * Math.max(1, unpaidCount);
      return paidDelta + unpaidCount * p + mealsBuffer;
    };
    const needNext = assessNeed(next);
    if (left !== null && needNext > left) {
      let affordable: Lodging | null = null;
      if (w !== 'cheaper' && next.price > curVal.price) {
        const affordBase = pickAffordableNicerLodging(curVal, Math.random, here.priceIdx, Math.max(0, left), abroad, terrainOf(here));
        const cand = affordBase ? withRoomType(withHotel(affordBase, pois, Math.random, here.priceIdx, abroad)) : null;
        if (cand && cand.price > cur.price && assessNeed(cand) <= left) affordable = cand;
      }
      if (affordable) {
        next = affordable;
      } else {
        return {
          text: `换到更好的房型整趟还要 ${needNext} 块（含房费、补差与餐费缓冲），你手头现在只有 ${left} 块不够，今晚先住 ${lodgingLabel(cur)}（${cur.price} 块）。`,
        };
      }
    }

    const nextVal = withRoomType(next);
    const nextRt = roomTypeOf(nextVal).id;
    const nextPrice = nextVal.price;
    const oldNights = initNights;
    const newNights: Record<string, StayNightRecord> = { ...initNights };
    for (const [dk, n] of unpaidEntries) {
      newNights[dk] = { ...n, roomTypeId: nextRt, price: nextPrice };
    }
    let netDelta = 0;
    const deltaByKey: Record<string, number> = {};
    for (const dk of paidEntries.map(([k]) => k).sort()) {
      const n = oldNights[dk]!;
      const oldNet = n.confirmedPaidAmount - n.refundedAmount;
      const d = nextPrice - oldNet;
      deltaByKey[dk] = d;
      netDelta += d;
    }
    const changeVersion = (ledger.changeVersion ?? 0) + 1;
    const usePending = Boolean(
      this.cfg.moneyEnabled && this.cfg.payFromLife !== false
      && existsSync(join(this.opts.dataDir, 'life-state.json')),
    );
    const oldSpent = this.st.spent;
    const oldPledge = this.st.pledge;
    const rollbackSnapshot: {
      lodging: StayLodging | null;
      planLodging: Record<string, unknown> | null;
      spent: number;
      stayNights: Record<string, StayNightRecord>;
      pledgeRoomTypeId: string | null;
      hadPledge: boolean;
    } = {
      lodging: JSON.parse(JSON.stringify(baselineLodging)) as StayLodging,
      planLodging: JSON.parse(JSON.stringify(cur)) as Record<string, unknown>,
      spent: oldSpent,
      stayNights: JSON.parse(JSON.stringify(oldNights)) as Record<string, StayNightRecord>,
      pledgeRoomTypeId: oldPledge?.roomTypeId ?? curRt,
      hadPledge: Boolean(oldPledge),
    };

    let pending: PendingLodgingChange | null = null;
    let ticket: PendingTicket | null = null;
    let nextSpent = oldSpent;
    if (this.cfg.moneyEnabled) nextSpent = oldSpent + netDelta;

    const paidKeys = paidEntries.map(([k]) => k).sort();
    if (usePending && netDelta !== 0) {
      const pendingId = makePendingId('lp', this.realNow().getTime());
      const shares = allocateNightShares(netDelta, paidKeys);
      for (const dk of paidKeys) {
        const n = newNights[dk]!;
        newNights[dk] = {
          ...n,
          pendingDelta: {
            pendingId,
            delta: Math.round(deltaByKey[dk] ?? shares[dk] ?? 0),
            changeVersion,
            targetRoomTypeId: nextRt,
            targetPrice: nextPrice,
          },
        };
      }
      const kind = netDelta > 0 ? 'travel_basic' : 'travel_refund';
      const refundKey = netDelta < 0 ? `${stayKey}:${changeVersion}:refund` : undefined;
      let paymentRefs: { pendingId: string; dateKey: string }[] | undefined;
      if (netDelta < 0) {
        const seen = new Set<string>();
        paymentRefs = [];
        for (const dk of paidKeys) {
          for (const pid of oldNights[dk]!.confirmedPendingIds) {
            const k = `${pid}|${dk}`;
            if (seen.has(k)) continue;
            seen.add(k);
            paymentRefs.push({ pendingId: pid, dateKey: dk });
          }
        }
        if (!paymentRefs.length) paymentRefs = undefined;
      }
      const fromLodging = JSON.parse(JSON.stringify(lodgingValueOf(curVal))) as Record<string, unknown>;
      const toLodging = JSON.parse(JSON.stringify(lodgingValueOf(nextVal))) as Record<string, unknown>;
      pending = {
        pendingId,
        kind,
        stayKey,
        changeVersion,
        delta: netDelta,
        fromLodging,
        toLodging,
        targetRoomTypeId: nextRt,
        targetPrice: nextPrice,
        nightDateKeys: paidKeys,
        ...(paymentRefs ? { paymentRefs } : {}),
        ...(refundKey ? { refundKey } : {}),
        requestedAtMs: this.realNow().getTime(),
        rollbackSnapshot,
      };
      ticket = {
        id: pendingId,
        at: this.realNow().toISOString(),
        source: 'journey',
        kind,
        amount: Math.abs(netDelta),
        note: netDelta > 0 ? `换酒店差价（${lodgingLabel(nextVal)}）` : `换酒店退差价（${lodgingLabel(nextVal)}）`,
        stayKey,
        changeVersion,
        nightDateKeys: paidKeys,
        nightDeltas: Object.fromEntries(paidKeys.map((dk) => [dk, Math.round(deltaByKey[dk] ?? 0)])),
        ...(this.st.tripId ? { tripId: this.st.tripId } : {}),
        ...(paymentRefs ? { paymentRefs } : {}),
        ...(refundKey ? { refundKey } : {}),
        rollbackSnapshot: { ...rollbackSnapshot, lodgingValue: fromLodging, targetLodgingValue: toLodging },
        rollbackRoomTypeId: curRt,
      };
    } else {
      for (const dk of paidKeys) {
        const d = Math.round(deltaByKey[dk] ?? 0);
        const n = newNights[dk]!;
        // 单 37 返修：升价只增加 confirmedPaidAmount，降价只累加 refundedAmount（净付各只生效一次）。
        newNights[dk] = d >= 0
          ? { ...n, roomTypeId: nextRt, price: nextPrice, confirmedPaidAmount: Math.max(0, n.confirmedPaidAmount + d) }
          : { ...n, roomTypeId: nextRt, price: nextPrice, refundedAmount: Math.max(0, n.refundedAmount - d) };
      }
    }
    const newLedger: StayLodging = {
      ...ledger,
      ...((this.st.tripId ?? ledger.tripId) ? { tripId: this.st.tripId ?? ledger.tripId } : {}),
      changeVersion,
      stayNights: newNights,
      pendingLodgingChange: pending,
      value: lodgingValueOf(nextVal),
    };

    const restoreRollback = async (): Promise<void> => {
      this.st = {
        ...this.st,
        lodging: baselineLodging,
        spent: rollbackSnapshot.spent,
        ...(rollbackSnapshot.hadPledge && this.st.pledge
          ? { pledge: { ...this.st.pledge, roomTypeId: rollbackSnapshot.pledgeRoomTypeId ?? curRt } }
          : {}),
      };
      const prevSuppress = (this as any)._suppressPersist;
      (this as any)._suppressPersist = true;
      try {
        await this.rebuildPlan(this.worldNow(), 'full', 0, here, curVal);
      } finally {
        (this as any)._suppressPersist = prevSuppress;
      }
      this.st = { ...this.st, lodging: baselineLodging };
      this.persist();
    };

    this.st = {
      ...this.st,
      lodging: newLedger,
      ...(this.cfg.moneyEnabled ? { spent: Math.max(0, nextSpent) } : {}),
      ...(oldPledge ? { pledge: { ...oldPledge, roomTypeId: nextRt } } : {}),
    };
    const prevSuppress = (this as any)._suppressPersist;
    (this as any)._suppressPersist = true;
    try {
      await this.rebuildPlan(this.worldNow(), 'full', 0, here, nextVal);
    } finally {
      (this as any)._suppressPersist = prevSuppress;
    }
    this.st = {
      ...this.st,
      lodging: { ...newLedger, value: lodgingValueOf(nextVal) },
    };
    const saved = this.persist();
    if (!saved) {
      await restoreRollback();
      return { text: '换房状态没能存盘，已保持原房型不动，请稍后重试。', isError: true };
    }
    if (ticket) {
      try {
        writePendingTicket(this.opts.dataDir, ticket);
      } catch (e) {
        removePendingTicket(this.opts.dataDir, ticket.id);
        await restoreRollback();
        return { text: `换房差价票据没能递出去（${e instanceof Error ? e.message : String(e)}），已回滚原房型。`, isError: true };
      }
    }

    const diff = nextVal.price - curVal.price;
    const why = String(reason || '').trim();
    const money = diff === 0
      ? '价钱一样'
      : diff > 0 ? `比刚才贵 ${diff} 块` : `比刚才省 ${-diff} 块`;
    const floor = w === 'cheaper' && diff >= 0 ? '这一档已经是最便宜的了。' : '';
    return {
      text: `换到 ${lodgingLabel(nextVal)} 了，一晚 ${nextVal.price} 块，${money}。${nextVal.feel}`
        + floor
        + (why ? `（理由是：${why}）` : '')
        + ' 今晚就住这儿 —— 别再说上一家的名字。',
    };
  },


  /**
   * 记一次「跟这个人一起走过」。
   *
   * 只记名字和日期，**不记印象**。次数是事实（接了就是一次），印象是判断
   * （要真的相处过才写得出来）—— 两件事混在一起，自动生成的那句必然变成套话。
   * 印象由她自己用 `journey_pet` 写。
   */
  /**
   * 记住一个一起走过的人。`warm` 是这一笔涨多少熟络度（2026-11-08）——
   * 接一次约 +6，真的一起到了 +6，同城撞见 +1。
   */
  rememberPet(name: string, warm = 1): void {
    const pet = String(name || '').trim();
    if (!pet) return;
    const here = this.cityOrNull(this.st.hereId) ?? this.cityOrNull(this.st.tripHomeId);
    // 用她当地的日期，不用 UTC：跨零点的那一趟，UTC 会记成前一天。
    const dateKey = here
      ? localMoment(this.worldNow(), here.tz).dateKey
      : new Date().toISOString().slice(0, 10);
    this.st = { ...this.st, pets: metPet(this.st.pets ?? {}, pet, dateKey, warm) };
  },


  /** 排程要的口味形状：只要名字，分喜欢/不想再吃两栏。 */
  tasteForPlan(): { like: string[]; dislike: string[] } {
    const food = this.st.taste?.food ?? [];
    return {
      like: food.filter((x) => x.like).map((x) => x.name),
      dislike: food.filter((x) => !x.like).map((x) => x.name),
    };
  },


  /**
   * 这份约定里，她最熟的那个人的熟络度。
   *
   * 一群人一起走的时候取最大值 —— 问「这趟跟谁最熟」比问平均值有意义。
   */
  warmthOf(p: { withPet: string; withPets?: readonly string[] }): number {
    const names = p.withPets?.length ? p.withPets : [p.withPet];
    let best = 0;
    for (const raw of names) {
      const name = String(raw || '').trim();
      const w = name ? (this.st.pets?.[name]?.warmth ?? 0) : 0;
      if (w > best) best = w;
    }
    return best;
  },


  /* ---------------- 指定去哪、怎么去 ---------------- */

  /**
   * 用户说了「去哪 / 怎么去」。
   *
   * ## 为什么要有这个工具
   *
   * 2026-11-05 一位用户来信：「我喊桌宠坐高铁从常熟去上海，桌宠刚答应，
   * 插件转头安排它蹬自行车 80 公里去上海」。查下来不是哪一步写错了，
   * 是**整条路上没有「交通方式」这个输入** —— 目的地可以记（`journey_draw_to`），
   * 回家可以叫（`journey_return_home`），唯独「用什么去」永远由代码掷骰子。
   *
   * 所以她答应得越好听，下一句越像在骗人：她说坐高铁，四十分钟后
   * `journey.depart` 推来一句「山西路服务区加油」。
   *
   * ## 三条边界
   *
   * 1. **不替她挑目标**：`city` 必填。没填就是没听懂，交回去问。
   * 2. **不覆盖回家**：去家那座城要走路 `journey_return_home` ——
   *    到了家意味着一趟结束（结账、进休息期），那条路 `moveOn` 不知道。
   * 3. **不许静默换方式**：要的方式不可用就说明原因，不偷偷改成另一种。
   *    这正是用户抱怨的那件事。
   */
  /**
   * 改今天还没去的那一格（2026-11-09）。
   *
   * ## 为什么要有它
   *
   * 用户来信（清风乱域）：「我的鱼说想更改安排，发现更改不了。本来她想去故宫，
   * 但是被安排推着去了颐和园。」
   *
   * 查下来 `journey_go_to` 只管「去哪座城」；城里一天去哪两处由 `planDay`
   * 按 `dayIndex` 排死，**没有任何入口能改**。她说「我想改安排」的时候，
   * 是在承诺一件工具做不到的事 —— 比不答应更坏。
   *
   * ## 三条边界
   *
   * 1. **只改还没到的**（`at > 现在`）。已经说过的话不改口：她说上午去了颐和园，
   *    下午就不可能「其实我上午在故宫」。
   * 2. **只能改这座城真有的地方**（`city.slots`）。匹配不上就把这座城有的列出来 ——
   *    编一个不存在的地名，出图、日记、景点讲解全都接不上。
   * 3. **改完要留痕**（`planPatches`）。日程会重算，不记账就变回去。
   */
  /**
   * 把今天改过的行程重新贴到新排出来的表上（2026-11-09）。
   *
   * 日程会被重算（刷新面板、钱紧了、换酒店），`planDay` 每次都给一份「原样」的表。
   * 不贴补丁的话，她说「改好了」，用户下一次刷新看到的又变回颐和园 ——
   * 那不是「改不了」，是「改了骗你」，更坏。
   *
   * 只按 `at` 对齐；`fromSpot` 用来把「坐公交去X」那格也换掉。
   *
   * 2026-11-10：匹配时带上 `kind`。原来这里写死 `b.kind === 'activity'`，
   * 只能重贴景点那一格 —— 早饭、起床、夜里改了就贴不回去，等于「改了骗你」。
   * `x.kind` 缺省当 `activity`（老状态文件、`changePlan` 写的补丁都没这个字段）。
   */
  applyPlanPatches(plan: DayPlan, cityId: string, dateKey: string): DayPlan {
    const mine = this.st.planPatches.filter((x) => x.dateKey === dateKey && x.cityId === cityId);
    if (!mine.length) return plan;

    /*
     * 单 33 返修 R1：auto 下换景点后 re-plan 仍会按原种子重建旧景点整簇
     * （主活动 + 自动中段 + 通勤 + 提示 beat），只按 `at+kind` 覆盖主格会
     * 把旧中段/旧通勤/旧提示留成幽灵。这里先对「该半天有 activity 补丁」的
     * 半天摘掉旧活动簇，再按补丁回贴新活动，最后给 auto 新景点接回同格式通勤/中段。
     */
    const sched = resolveDaySchedule(this.cfg);
    type Half = 'morning' | 'afternoon';
    const boundsOf = (half: Half): { start: number; end: number } =>
      half === 'morning'
        ? { start: sched.wakeHour, end: sched.lunchHour }
        : { start: sched.lunchHour, end: sched.dinnerHour - 0.5 };
    const inHalf = (at: number, half: Half): boolean => {
      const b = boundsOf(half);
      return at >= b.start - 1e-9 && at <= b.end + 1e-9;
    };
    const halfOf = (at: number): Half => (at < sched.lunchHour ? 'morning' : 'afternoon');

    /* 旧景点残留的 activity 补丁（同一半天、spot 等于新补丁的 fromSpot）不再回贴。 */
    const actPatches = mine.filter((x) => (x.kind ?? 'activity') === 'activity');
    const stale = new Set<PlanPatch>();
    for (const x of actPatches) {
      if (!x.fromSpot || x.fromSpot === x.spot) continue;
      for (const y of actPatches) {
        if (y === x) continue;
        if (Math.abs(y.at - x.at) < 1e-9) continue;
        if (halfOf(y.at) !== halfOf(x.at)) continue;
        if (y.spot === x.fromSpot) stale.add(y);
      }
    }
    const effective = stale.size ? mine.filter((x) => !stale.has(x)) : mine;

    const autoMode = this.cfg.spotSchedulingMode === 'auto';
    let beats: Beat[] = [...plan.beats];

    for (const half of ['morning', 'afternoon'] as const) {
      const hp = effective.filter((x) => (x.kind ?? 'activity') === 'activity' && inHalf(x.at, half));
      if (!hp.length) continue;
      const halfActs = beats.filter((b) => b.kind === 'activity' && inHalf(b.at, half));
      if (!halfActs.length) continue;
      /*
       * 单 33 返修 R2：只清理被替换旧景点簇（同 spot 主活动/中段 + 其通勤/提示），
       * 保留 spot 为空（节日 activity 等）或无关 spot 的 activity；否则 auto 下午
       * 替换后 rebuild 会把同半天无关节日 activity 一并删掉。
       * 旧景点来源：补丁的 fromSpot；auto 下同刻已有自动活动取其 spot，同景点
       * 改点（补丁不再带 fromSpot）则取该回贴 spot 的自动簇。
       */
      const replacedSpots = new Set<string>();
      for (const x of hp) {
        const from = (x.fromSpot ?? '').trim();
        if (from) replacedSpots.add(from);
        /* 单 33 返修 R3：沿连续替换链保留最初自动景点，防自定义 time 时漏认。 */
        const origin = (x.autoOriginSpot ?? '').trim();
        if (origin) replacedSpots.add(origin);
      }
      if (autoMode) {
        for (const x of hp) {
          if ((x.fromSpot ?? '').trim() || (x.autoOriginSpot ?? '').trim()) continue;
          const sameAt = halfActs.find((b) => Math.abs(b.at - x.at) < 1e-9 && (b.spot ?? '').trim());
          const atSpot = sameAt ? (sameAt.spot ?? '').trim() : '';
          const newSpot = (x.spot ?? '').trim();
          if (atSpot) replacedSpots.add(atSpot);
          else if (newSpot && halfActs.some((b) => (b.spot ?? '').trim() === newSpot)) replacedSpots.add(newSpot);
        }
        /*
         * 单 33 返修 R3 兜底：该半天有用户 activity 补丁时，fresh 自动表里这一半
         * 所有带 spot 的自动活动（主活动/中段）都属于被替换的原自动簇 ——
         * 自定义 time 使补丁时刻与原自动主活动不同刻时也必须清掉，否则 rebuild 复活。
         * `spot===undefined` 的节日 activity 与无关节拍不在此集合。
         */
        for (const b of halfActs) {
          const spot = (b.spot ?? '').trim();
          if (spot) replacedSpots.add(spot);
        }
      }
      const oldActs = halfActs.filter((b) => {
        const spot = (b.spot ?? '').trim();
        return Boolean(spot && replacedSpots.has(spot));
      });
      if (!oldActs.length) continue;
      const remove = new Set<Beat>(oldActs);
      /* 每个旧活动的通勤：同 spot 且不晚于该活动的最近一条（整日同景点不误删另一半天）。 */
      for (const a of oldActs) {
        const spot = (a.spot ?? '').trim();
        if (!spot) continue;
        const comm = beats
          .filter((b) => b.kind === 'commute' && !remove.has(b) && inHalf(b.at, half)
            && b.at <= a.at + 1e-9 && b.what.includes(spot))
          .sort((p, q) => q.at - p.at)[0];
        if (comm) remove.add(comm);
      }
      /* 旧活动簇产生的提示 beat：落在该活动时段内（无 until 时留 45 分钟窗口）。 */
      for (const a of oldActs) {
        const end = a.until !== undefined ? a.until : a.at + 0.75;
        for (const b of beats) {
          if (b.kind !== 'beat') continue;
          if (!inHalf(b.at, half)) continue;
          if (b.at < a.at - 1e-9 || b.at > end + 1e-9) continue;
          remove.add(b);
        }
      }
      beats = beats.filter((b) => !remove.has(b));
    }

    /*
     * 单 2.21 Bug-3：正餐是「一餐一格」。把 12:30 午饭改到 11:30 时补丁写在新时刻，
     * 只按 `at+kind` 对齐会放过原生那格，重排后 11:30 + 12:30 双格并存、同一顿反哺两次。
     * 同 kind 的原生格存在就原地改时（复用 mealId / lifeEffectSent），保证时间轴只有一格。
     */
    for (const x of effective) {
      const kind = x.kind ?? 'activity';
      if (kind !== 'breakfast' && kind !== 'lunch' && kind !== 'dinner') continue;
      if (beats.some((b) => b.kind === kind && Math.abs(b.at - x.at) < 1e-9)) continue;
      const idx = beats.findIndex((b) => b.kind === kind);
      if (idx < 0) continue;
      beats[idx] = {
        ...beats[idx]!,
        at: x.at,
        what: x.what,
        ...(x.mealId ? { mealId: x.mealId } : {}),
        ...(x.lifeEffectSent ? { lifeEffectSent: true } : {}),
      };
      beats.sort((a, b) => a.at - b.at);
    }

    beats = beats.map((b) => {
      const act = effective.find((x) => x.at === b.at && (x.kind ?? 'activity') === b.kind);
      if (act) {
        if (b.kind === 'commute') {
          const ride = effective.find(
            (x) => x.fromSpot && x.at >= b.at && act.what.includes(x.fromSpot),
          );
          const nextWhat = ride?.fromSpot ? act.what.replace(ride.fromSpot, ride.spot) : act.what;
          return {
            ...b,
            what: nextWhat,
            ...(typeof act.spot === 'string' ? { spot: act.spot } : {}),
            ...(act.mealId ? { mealId: act.mealId } : {}),
            ...(act.lifeEffectSent ? { lifeEffectSent: true } : {}),
          };
        }
        return {
          ...b,
          what: act.what,
          spot: act.spot,
          ...(act.until !== undefined ? { until: act.until } : {}),
          ...(act.fallback === true ? { fallback: true } : {}),
          ...(act.mealId ? { mealId: act.mealId } : {}),
          ...(act.lifeEffectSent ? { lifeEffectSent: true } : {}),
        };
      }
      const ride = effective.find(
        (x) => x.fromSpot && b.kind === 'commute' && b.at <= x.at && b.what.includes(x.fromSpot),
      );
      if (ride?.fromSpot) return { ...b, what: b.what.replace(ride.fromSpot, ride.spot) };
      return b;
    });

    /*
     * 补上「新增的格」（2026-11-13）。
     * ...
     */
    for (const x of effective) {
      const kind = x.kind ?? 'activity';
      if (kind === 'beat') {
        if (beats.some((b) => b.at === x.at && b.kind === 'beat')) continue;
        beats.push({
          at: x.at,
          kind: 'beat',
          what: x.what,
          ...(x.spot ? { spot: x.spot } : {}),
          ...(x.mealId ? { mealId: x.mealId } : {}),
          ...(x.lifeEffectSent ? { lifeEffectSent: true } : {}),
        });
        continue;
      }
      /*
       * 单 33：free 模式骨架当天没有 activity 格，用户自排/兜底写入的
       * `kind:'activity'` 补丁必须在重排后重新贴回，否则一次刷新就消失。
       */
      if (kind === 'activity') {
        if (beats.some((b) => b.at === x.at && b.kind === 'activity')) continue;
        beats.push({
          at: x.at,
          kind: 'activity',
          what: x.what,
          ...(x.spot ? { spot: x.spot } : {}),
          ...(x.until !== undefined ? { until: x.until } : {}),
          ...(x.fallback === true ? { fallback: true } : {}),
          ...(x.mealId ? { mealId: x.mealId } : {}),
          ...(x.lifeEffectSent ? { lifeEffectSent: true } : {}),
        });
      }
    }

    /* auto 下给回贴的景点接回同格式的通勤/中段；free 保持最小主 activity。 */
    if (autoMode) {
      const city = cityById(cityId);
      if (city) {
        for (const x of effective) {
          if ((x.kind ?? 'activity') !== 'activity') continue;
          const spot = (x.spot ?? '').trim();
          if (!spot) continue;
          const main = beats.find((b) =>
            b.kind === 'activity' && Math.abs(b.at - x.at) < 1e-9 && (b.spot ?? '').trim() === spot);
          if (!main) continue;
          const companions = buildSpotCompanionBeats({
            city,
            dateKey,
            spot,
            at: main.at,
            ...(main.until !== undefined ? { until: main.until } : {}),
            rnd: seededRandom(`${cityId}|${dateKey}|${spot}|${main.at}|r1`),
            allowTaxi: !this.taxiYields(),
            busy: beats,
          });
          for (const c of companions) {
            if (beats.some((b) => b.kind === c.kind && Math.abs(b.at - c.at) < 1e-9 && b.what === c.what)) continue;
            beats.push(c);
          }
        }
      }
    }

    beats.sort((a, b) => a.at - b.at);
    return { ...plan, beats };
  },


  /** 往今天的时间轴上插一段（2026-11-09）。`changePlan` 和两个新工具都用它。 */
  pushBeat(at: number, what: string): void {
    if (!this.plan) return;
    const beats = [...this.plan.beats, { at, kind: 'beat' as const, what }];
    beats.sort((a, b) => a.at - b.at);
    this.plan = { ...this.plan, beats };
  },


  /**
   * 今晚在住处干什么（2026-11-09）。
   *
   * Mr.Q：「加上具体酒店信息了，晚上的语句是不是也可丰富的多了，
   * 甚至可以让桌宠自己靠设备自己选择发生什么事件。」
   *
   * 以前这一步只有 `planDay` 按档位自动决定，她插不上手。现在：
   * 选项来自**这家店真有的设施**（`hotelNightOptions`），她挑一个，
   * 挑得到就执行、挑不到就说清没有 —— 而不是硬演一段。
   */
  async hotelNight(whatRaw: string): Promise<{ text: string; isError?: boolean }> {
    const here = this.cityOrNull(this.st.hereId);
    if (!here || this.st.phase !== 'staying' || !this.plan) {
      return { text: '她这会儿不在住处 —— 在路上，或者还没落脚。等住下来再说。', isError: true };
    }
    const now = localMoment(this.worldNow(), here.tz).decimal;
    /*
     * 白天不问「今晚干什么」。17 点以后才算晚上 ——
     * 用户下午三点问「晚上干嘛」，她答一段晚上的事，时间轴就对不上了。
     */
    if (now < 17) {
      return { text: `这会儿才 ${fmtHour(now)}，还没到晚上。等天黑了再说。`, isError: true };
    }

    /*
     * 住处缺设施就地补一次（2026-11-12）。
     *
     * 不能只靠 `rebuildPlan` 那条路——它可能到日切才再跑一次，
     * 而用户此刻正在问「去酒吧喝一杯」，等不到那时候。
     * 补完写回 `plan` 与 state，下一次就不用再查。
     */
    const isCamperLodging = this.plan.lodging.kind === '房车营地露营过夜';
    const heal = isCamperLodging ? { healed: false, lod: this.plan.lodging } : this.healLodgingFacts(this.plan.lodging, here.id);
    if (heal.healed) {
      this.plan = { ...this.plan, lodging: heal.lod };
      if (this.st.lodging) {
        const v = this.st.lodging.value;
        this.st = {
          ...this.st,
          lodging: {
            ...this.st.lodging,
            value: {
              ...v,
              ...(heal.lod.amen?.length ? { amen: [...heal.lod.amen] } : {}),
              ...(heal.lod.around?.length
                ? { around: heal.lod.around.map((x) => ({ n: x.n, km: x.km })) }
                : {}),
            },
          },
        };
      }
      this.persist();
    }
    const lod = this.plan.lodging;
    /*
     * 夜间「出门转转」说哪儿：**优先用问道采到的具体地点**（162 城有），
     * 其次 `nightIn` 那一句，都没有才说通用的话。
     *
     * `nightIn` 会按月份过滤 —— 漠河「等极光」只在 9–3 月成立，
     * 夏天说这句就是编的。直接用 `here.night` 还会撞上 `{ text, months }`
     * 变成「出门去了[object Object]」（2026-11-09 长跑抓到）。
     */
    const month = Number(localMoment(this.worldNow(), here.tz).dateKey.slice(5, 7));
    const nightLine = playLine(here.id) || (nightIn(here, month) ?? '');
    const opts = hotelNightOptions(lod.tier, lod.amen, lod.around, nightLine, lod.kind, here);
    const want = whatRaw.trim();
    const hit = opts.find((o) => o.what === want) ?? opts.find((o) => o.label.includes(want));
    if (!hit) {
      const list = opts.map((o) => (o.price > 0 ? `${o.label}（${o.price} 块）` : o.label)).join('、');
      const where = lod.name ? `${lod.name}没这个` : (isCamperLodging ? '房车营地没这个' : '这儿没这个');
      /*
       * 这里是整个功能的**边界**：查过没有就是没有。
       * 编一个「在泳池里游了二十分钟」，用户上携程一看没泳池 —— 第三次返工。
       */
      /*
       * 措辞按「这家店有什么」说，不按「我能选什么」说（2026-11-12）。
       *
       * 原来写的是「今晚能干的：泡澡、在房间待着」—— 那是把内部枚举直接翻成人话，
       * 她一转手就成了「系统只给我泡澡和待屋里两个选项」（西安实测原话）。
       * 回执是事实、不是台词，那就别再带「能干 / 可选 / 选项」这类清单口气。
       */
      return { text: `${where}。有的就这些：${list}。`, isError: true };
    }

    if (hit.price > 0) {
      const left = this.purseLeft();
      if (left !== null && left < hit.price) {
        return { text: `${hit.label}要 ${hit.price} 块，手头不够（还剩 ${Math.max(0, Math.round(left))} 块）。换一个不要钱的。`, isError: true };
      }
      this.addSpent(hit.price);
    }
    const dateKey = localMoment(this.worldNow(), here.tz).dateKey;
    const mainBath = isMainBathAction(hit.what);
    /* 手动泡过之后，同一天同城的自动回店节拍不得再领一次主洗浴（重启也算）。 */
    if (mainBath && bathDone(this, dateKey, here.id)) {
      this.pushBeat(Math.min(now + 0.1, 23), hit.text);
      this.persist();
      return { text: hit.text + '（今天已经泡过一次了，五维就不重复加了。）' };
    }
    /* 单 26 联动：仅 bath 走 life 30 分钟读条；前置查正忙/正睡，不叠票（复刻 restOnRoad）。 */
    let washViaLife = false;
    if (hit.what === 'bath') {
      const nowMs = (this.realNow?.() ?? new Date()).getTime();
      const sch = this.readLifeSchedule?.();
      const asleepUntil = sch && sch.asleepUntilMs > nowMs ? sch.asleepUntilMs : 0;
      const actUntil = sch?.activity && sch.activity.untilMs > nowMs ? sch.activity.untilMs : 0;
      if (asleepUntil > 0 || actUntil > 0) {
        const mins = Math.max(1, Math.ceil((Math.max(asleepUntil, actUntil) - nowMs) / 60_000));
        if (asleepUntil >= actUntil) {
          return { text: `她这会儿正在睡，还有约 ${mins} 分钟醒 —— 等醒了再泡，别叠着来。`, isError: true };
        }
        const label = sch?.activity?.label || sch?.activity?.id || '忙着';
        return { text: `她正在忙（「${label}」），还有约 ${mins} 分钟才收尾 —— 等忙完再泡，别叠着来。`, isError: true };
      }
      washViaLife = existsSync(join(this.opts.dataDir, 'life-state.json'));
    }
    this.pushBeat(Math.min(now + 0.1, 23), hit.text);
    const eff = hotelNightLifeEffect(hit.what, hit.label, lod.tier);
    const key = mainBath ? `bath:${dateKey}|${here.id}|manual` : `hotel:${dateKey}|${here.id}|manual|${hit.what}`;
    if (washViaLife) {
      if (queueLifeEffectOnce(this, key, eff.note, { act: 'wash' })) markBathDone(this, dateKey, here.id);
    } else if (queueLifeEffectOnce(this, key, eff.note, {
      vitalsDelta: eff.vitalsDelta,
      ...(eff.fitnessDelta ? { fitnessDelta: eff.fitnessDelta } : {}),
      ...(eff.moodlet ? { moodlet: eff.moodlet } : {}),
    }) && mainBath) {
      markBathDone(this, dateKey, here.id);
    }
    this.persist();
    return {
      text: hit.text + (washViaLife
        ? '（已开始 30 分钟洗浴，清爽和精力会慢慢补回来）'
        : (hit.price > 0 ? `（花了 ${hit.price} 块）` : '')),
    };
  },


  /**
   * 景区里怎么代步（2026-11-09）。
   *
   * Mr.Q：「爬山、景区交通得能用啊，要不一天靠走路可以嘛？」
   *
   * 以前 `pickSpotExtra` 只是在排程时写一句「坐索道上去的」再记笔钱 ——
   * **没有工具能执行**。用户说「坐索道上山」，她手里空的，只能说「我这儿没找着」。
   *
   * 现在：按所在景点给出真有的选项、报出票价、扣钱、写进时间轴。
   * 「自己走」永远可选 —— 问「一天靠走路可以吗」，答案是「可以，但腿会酸」。
   */
  async spotRide(howRaw: string, spotRaw: string): Promise<{ text: string; isError?: boolean }> {
    const here = this.cityOrNull(this.st.hereId);
    if (!here || this.st.phase !== 'staying' || !this.plan) {
      return { text: '她这会儿不在景点里 —— 在路上，或者还没落脚。', isError: true };
    }
    const now = localMoment(this.worldNow(), here.tz).decimal;

    /* 此刻所在的那一处：当天最后一条 activity，且开始不超过三小时。 */
    const acts = this.plan.beats.filter((b) => b.kind === 'activity' && b.at <= now);
    const cur = acts[acts.length - 1];
    const spot = (spotRaw.trim() || cur?.spot || '').trim();
    if (!spot) {
      return { text: `她现在不在景点里（当地 ${fmtHour(now)}）。景区里的车票得人到了才买得上。`, isError: true };
    }
    /* 没指定地点时，必须是「此刻真的在那儿」—— 离开三小时以上就不算。 */
    if (!spotRaw.trim() && (!cur || now - cur.at > 3)) {
      return { text: `这会儿已经不在${spot}了（当地 ${fmtHour(now)}）。要坐哪儿的车，得说明是在哪个景点。`, isError: true };
    }

    const opts = spotRideOptions(spot, { city: here, wet: Boolean(this.plan.weather?.wet) });
    const want = howRaw.trim();
    const hit = opts.find((o) => o.how === want) ?? opts.find((o) => o.label.includes(want));
    if (!hit) {
      const list = opts.map((o) => (o.price > 0 ? `${o.label}（${o.price} 块）` : o.label)).join('、');
      return { text: `${spot}没有这个。这儿能选的是：${list}。`, isError: true };
    }

    if (hit.price > 0) {
      const left = this.purseLeft();
      if (left !== null && left < hit.price) {
        return { text: `${hit.label}要 ${hit.price} 块，手头不够（还剩 ${Math.max(0, Math.round(left))} 块）。要不走上去。`, isError: true };
      }
      this.addSpent(hit.price);
    }
    const line = hit.text.includes('%s') ? hit.text.replace('%s', spot) : hit.text;
    this.pushBeat(Math.min(now + 0.15, 23.5), line);
    if (hit.how === 'balloon') {
      this.queueLifeEffect('景区高空热气球', {
        vitalsDelta: { fun: 24, social: 8 },
        moodlet: { text: '乘高空热气球俯瞰大地与云影，整个人都畅快了', kind: 'good', hours: 5 },
      });
    } else if (hit.how === 'cabrio-cableway') {
      this.queueLifeEffect('敞篷双层缆车', {
        vitalsDelta: { fun: 18 },
        moodlet: { text: '站在敞篷双层缆车二层露天甲板看云海，山风透亮', kind: 'good', hours: 4 },
      });
    } else if (hit.how === 'mountain-train') {
      this.queueLifeEffect('登山齿轨小火车', {
        vitalsDelta: { fun: 16, energy: 4 },
        moodlet: { text: '坐登山齿轨小火车慢慢穿过林海弯道，一路都很惬意', kind: 'good', hours: 4 },
      });
    }
    this.persist();
    return { text: line + (hit.price > 0 ? `（${hit.price} 块）` : '') };
  },


  async changePlan(wantRaw: string, insteadRaw: string): Promise<{ text: string; isError?: boolean }> {
    const now = this.worldNow();
    if (this.st.phase === 'traveling') {
      return { text: '她在路上，今天没有城里的行程可改。等到了再说。', isError: true };
    }
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return { text: '她现在不在城里，改不了今天的行程。', isError: true };
    /*
     * 返程中转城没有观光行程可换（单 2.21 Bug-1）。
     * 原来这里只认 `here.slots` 官方景点，用户手写的中转临时安排（去机场、落地吃晚饭）
     * 会被强拉回景点清单，和当天自动排的滨海路同屏打架。中转就该说清是暂歇。
     */
    if (this.st.returning && here.id !== this.activeReturnHome().id) {
      return {
        text: `当前在返程中转的${here.name}，今天不排观光行程，没有景点可换。`
          + '改中转临时安排用 journey_set_slot（比如约定几点去机场）；'
          + '立刻启程回家用 journey_return_home（mode="travel" 发车直返，mode="instant" 一步到家）。',
        isError: true,
      };
    }
    /* 在家也要能改：本地一日游的入口就是这里（见 `ensureHomeDayPlan`）。 */
    this.ensureHomeDayPlan(now);
    if (!this.plan) return { text: '今天的日程还没排出来。等一下再问。', isError: true };

    const want = wantRaw.trim();
    if (!want) return { text: '要改成哪儿？地名说清楚再动。', isError: true };

    const spots = here.slots;
    const hit = matchSpot(spots, want);
    if (!hit) {
      const errandTip = dailyErrandHint(want);
      if (errandTip) {
        return { text: errandTip, isError: true };
      }
      const few = spots.slice(0, 8).join('、');
      return {
        text: `${here.name}没有「${want}」。这座城能去的是：${few}。`
          + '换一个，或者跟他说清想干什么（想看什么、想吃什么），别自己编一个地名。',
        isError: true,
      };
    }

    const nowHour = localMoment(now, here.tz).decimal;
    const ahead = this.plan.beats.filter((b) =>
      b.kind === 'activity'
      && (b.at > nowHour || (b.fallback === true && (b.until === undefined || b.until > nowHour))));
    if (!ahead.length) {
      /*
       * 骨架日程里没有 activity 可换 —— 这不是「逛完了」，是「还没排」（2026-12-06）。
       *
       * 在家那天只放了三餐与回家睡觉（见 `ensureHomeDayPlan` 的 `bare: true`）。
       * 原来这里一律回「今天该逛的都逛完了」，于是「下午去鹅岭」根本排不进去 ——
       * 本地一日游等于还是没通。现在改成**新增一格**，时段取下一个合理的。
       */
      const isBare = this.st.phase === 'home'
        || !this.plan.beats.some((b) => b.kind === 'activity');
      if (!isBare) {
        return {
          text: `今天该逛的都逛完了（这会儿当地 ${fmtHour(nowHour)}）。要加地方就明天说，或者用 journey_go_to 换一座城。`,
          isError: true,
        };
      }
      /* 14:30 或「现在之后半小时」，最晚压到 17:30 —— 再晚出门就不像话了。 */
      const at = nowHour < 13.5 ? 14.5 : Math.min(17.5, Math.round((nowHour + 0.5) * 4) / 4);
      if (at <= nowHour) {
        return {
          text: `这会儿当地 ${fmtHour(nowHour)}，出门也来不及了 —— 明天早点说。`,
          isError: true,
        };
      }
      const slotWord = at < 12 ? '上午' : '下午';
      const what = `${slotWord}，${hit}`;
      const beats = [
        ...this.plan.beats,
        { at, kind: 'activity' as const, what, spot: hit },
      ].sort((a, b) => a.at - b.at);
      this.plan = { ...this.plan, beats };

      const added: PlanPatch = {
        dateKey: this.plan.dateKey,
        cityId: here.id,
        at,
        what,
        spot: hit,
      };
      const nextDigest = this.buildDayDigest(this.plan, here, now);
      this.st = {
        ...this.st,
        planPatches: [
          ...this.st.planPatches.filter((x) => x.dateKey === added.dateKey && x.at !== at),
          added,
        ],
        ...(nextDigest ? { lastDayDigest: nextDigest } : {}),
      };
      this.persist();
      return {
        text: `加上了：今天 ${fmtHour(at)} 去${hit}。`
          + '今天原本没排什么，这一格是你自己定的 —— 别的时段还空着，想去哪儿再说。',
      };
    }

    let target = ahead[0]!;
    const instead = insteadRaw.trim();
    if (instead) {
      const found = ahead.find((b) => (b.spot ?? '').includes(instead) || b.what.includes(instead));
      if (!found) {
        const names = ahead.map((b) => b.spot ?? b.what).join('、');
        return { text: `今天还没去的有：${names}。要换其中哪一个？说个名字。`, isError: true };
      }
      target = found;
    }

    const fromSpot = target.spot ?? '';
    if (fromSpot === hit) {
      return { text: `今天本来就要去${hit}，不用改。`, isError: true };
    }
    /* 单 33：鱼用 journey_plan_change 替换兜底节拍时，清掉 fallback 标记并记入排布 marker。 */
    const wasFallback = target.fallback === true;
    const schedForHalf = resolveDaySchedule(this.cfg);
    const targetHalf = target.at < schedForHalf.lunchHour ? 'morning' : 'afternoon';
    const targetMarkerKey = `${this.plan.dateKey}|${targetHalf}`;

    /*
     * 新的那句怎么拼。
     *
     * 沿用原来的时段前缀（`下午，` / `上午，`），**不重新决定上午下午** ——
     * 换地方不该顺带把时间也改了，那是两件事。
     * 原来没有前缀（就是地名本身，`青城山`）就还是地名。
     */
    const prefix = /^(上午|中午|下午|傍晚)，/.exec(target.what)?.[0] ?? '';
    const what = `${prefix}${hit}`;
    const at = target.at;

    const beats = this.plan.beats.map((b) => {
      if (b === target) {
        return {
          ...b,
          what,
          spot: hit,
          ...(wasFallback ? { fallback: false } : {}),
        };
      }
      /*
       * 「坐公交去颐和园」那格也得跟着改。
       *
       * 只改活动那格会留下自相矛盾的两行：上面写着去哪儿，下面却是另一个地方。
       * 判据用 `b.at <= at` —— 那一趟一定排在这一格之前。
       */
      if (fromSpot && b.kind === 'commute' && b.at <= at && b.what.includes(fromSpot)) {
        return { ...b, what: b.what.replace(fromSpot, hit) };
      }
      return b;
    });
    this.plan = { ...this.plan, beats };

    /* 记账：只留今天。跨天的补丁没有意义（第二天本来就重排）。 */
    const patch: PlanPatch = {
      dateKey: this.plan.dateKey,
      cityId: here.id,
      at,
      what,
      spot: hit,
      ...(fromSpot ? { fromSpot } : {}),
      ...(target.until !== undefined ? { until: target.until } : {}),
      ...(wasFallback ? { fallback: false } : {}),
    };
    const patchDigest = this.buildDayDigest(this.plan, here, this.worldNow());
    const prevMarker = wasFallback ? this.st.spotPlanMarkers?.[targetMarkerKey] : undefined;
    const nowIso = this.realNow().toISOString();
    const nextMarker = wasFallback
      ? {
          ...(prevMarker ?? {}),
          cityId: here.id,
          userPlannedAt: nowIso,
          fallbackReplacedAt: nowIso,
        }
      : null;
    this.st = {
      ...this.st,
      planPatches: [
        ...this.st.planPatches.filter((x) => x.dateKey === patch.dateKey && x.at !== at),
        patch,
      ],
      ...(nextMarker
        ? { spotPlanMarkers: { ...(this.st.spotPlanMarkers ?? {}), [targetMarkerKey]: nextMarker } }
        : {}),
      ...(patchDigest ? { lastDayDigest: patchDigest } : {}),
    };
    this.persist();

    const was = fromSpot || '原来那一处';
    return {
      text: `改好了：今天 ${fmtHour(at)} 那一格从${was}换成${hit}。`
        + '已经去过的不动 —— 说出去的话不改口。',
    };
  },


  /**
   * 从今天的表里找出要改的那一格（2026-11-10）。
   *
   * 三条路，按优先级：
   * ① **类型词**（「午饭」）→ 该 kind 里还没到的那一格；
   * ② **钟点精确**（±1 分钟）；
   * ③ **钟点就近**（±半小时）—— 用户说「六点吃饭」而表上排的是 18:30，
   *    不该回「没有这一格」，那是把猜错的成本甩给用户。
   *
   * 三种都落空、而这个时刻还没到 → 回 `{ add }`，让调用方**新增一格**。
   *
   * ## 为什么要有第四种（2026-11-13，mrlin97 在 Discussion #586 报的）
   *
   * 日程从 07:00「起床」起排，23:00「睡」收尾 —— **凌晨那几小时根本没有格子**。
   * 于是住在他说的那种情形里：当地 01:06 想安排一段夜里的事，
   * `journey_set_slot` 只能回「01:30 附近没有可改的格子」，那条路是死的。
   * 「改现有的格」和「这一天这一段还没排过」是两件事，得分开走。
   */
  findSlotBeat(
    raw: string,
    nowDecimal: number,
    what = '',
  ): { beat: DayPlan['beats'][number]; approximate?: { asked: number; at: number } }
    | { add: number }
    | { error: string } {
    const plan = this.plan;
    if (!plan) return { error: '今天的日程还没排出来，等一下再问。' };

    /*
     * **通勤格不参与「按钟点挑格」**（2026-11-10，长跑抓到的）。
     *
     * `commute`（「开车去X」「走着去X」）的 at 是 `活动时刻 - 路上分钟/60`，
     * 而 `ride.min` 在「走着去」这类情况下可以是 0 —— 于是它和活动格**同一时刻**。
     * `beats.find` 从数组头开始找，先撞上通勤格，结果：「用车去武侯祠」被改成
     * 用户那句「在家躺着」，景点那格一动没动，两行还自相矛盾。
     *
     * 通勤格本来也不该由用户直接指：换地方走 `journey_plan_change`（连这一格一起换），
     * 换交通方式走 `journey_spot_ride`。把它从候选里剔掉，钟点就只指向真正那件事。
     */
    const pickable = plan.beats.filter((b) => b.kind !== 'commute');

    if (/^(?:通勤|路上|交通|出行)$/.test(raw.trim())) {
      const comm = plan.beats.filter((b) => b.kind === 'commute' && b.at > nowDecimal);
      if (!comm.length) return { error: `今天之后没有待修改的出行/通勤格了（当地 ${slotClock(nowDecimal)}）。` };
      return { beat: comm[0]! };
    }

    const kind = parseSlotKind(raw);
    if (kind) {
      const cand = plan.beats.filter((b) => b.kind === kind);
      if (!cand.length) return { error: `今天没有「${raw}」这一格。` };
      const open = cand.filter((b) => b.at > nowDecimal);
      if (!open.length) {
        return { error: `${raw}已经过去了（当地 ${slotClock(nowDecimal)}），改不了 —— 说出去的话不改口。` };
      }
      return { beat: open[0]! };
    }

    const at = parseClock(raw);
    if (at === null) {
      return {
        error: `看不懂这个时刻：${raw || '（空）'}。要 "12:30" 或 "7" 这种写法，`
          + '也可以只说「午饭」「晚饭」「起床」。',
      };
    }

    /*
     * **通勤格先说清楚**（2026-11-17，Donahue 第二批反馈）。
     *
     * 通勤格被 `pickable` 排除之后，用户指到 09:15（「扫了辆电瓶车去拙政园」）时：
     * `exacts` 在 pickable 里找不到它，`near` 会落到旁边 09:30 那个景点格上 ——
     * **报错的格子是错的**，于是模型去改一个用户没提的地方，或者反复试同一个工具。
     *
     * ⚠ 这一段必须排在 `exacts` **之前**：「走着去」的通勤格 `ride.min = 0`，
     * 和活动格同一时刻，`exacts` 会先把活动格抢走，这里就永远轮不到。
     */
    const nearestAny = plan.beats
      .filter((b) => b.at > nowDecimal && Math.abs(b.at - at) <= SLOT_NEAR_HOURS)
      .sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
    if (nearestAny?.kind === 'commute') {
      const d = Math.abs(nearestAny.at - at);
      const others = plan.beats.filter(
        (b) => b !== nearestAny && Math.abs(b.at - at) <= Math.max(d, 0.02),
      );
      const hasRideSemantic = /(?:坐|搭|包车|打车|打的|出租|开车|自驾|骑|步行|走路|走着|地铁|公交|轮渡|渡轮|船|电瓶车|接驳|专车|商务车|网约车|私家车|汽车)/.test(what);
      if (others.length === 0 || hasRideSemantic) {
        return d > 0.02 ? { beat: nearestAny, approximate: { asked: at, at: nearestAny.at } } : { beat: nearestAny };
      }
      const here = `${slotClock(nearestAny.at)} 那一格是「${slotBrief(nearestAny.what)}」—— 路上的事，不在这儿改。`;
      return {
        error: `${here}这一刻还有「${slotBrief(others[0]!.what)}」—— `
          + '换地方用 journey_plan_change，换走法用 journey_spot_ride，要改这段出发交通方式请写明坐什么车/怎么去。',
      };
    }

    const exacts = pickable.filter((b) => Math.abs(b.at - at) < 0.02);
    if (exacts.length) {
      const hit = exacts[0]!;
      if (hit.at <= nowDecimal) {
        return { error: `${slotClock(hit.at)} 这一格已经过去了，改不了 —— 说出去的话不改口。` };
      }
      // 万一还剩两格同点，优先挑能自由改的那格；全是保护格就交给 setSlot 去给正确入口。
      const open = exacts.find((b) => b.kind !== 'activity' && b.kind !== 'hotel');
      return { beat: open ?? hit };
    }

    /*
     * **「要改成什么」里点了名，就以名为准**（2026-11-17）。
     *
     * 「19:00，晚饭吃火锅」—— 表里晚饭是 18:30，人不会精确记住那一刻，
     * 而她说的事很明确。所以钟点落空之后先看 `what` 有没有「早饭/午饭/晚饭/起床/睡」
     * 这类词（`parseSlotKind` 认的那一套），有就直接改那一格。
     *
     * 这一条和下面的容差收窄是配套的：容差只用来兜「说了 12 点、表上 12:05」，
     * **真正决定改哪格的依据是「她要做的是哪件事」，不是「分钟差多少」**。
     */
    const byWhat = what ? parseSlotKind(what) : null;
    if (byWhat) {
      const cand = plan.beats.filter((b) => b.kind === byWhat && b.at > nowDecimal);
      if (cand.length) {
        const hit = cand[0]!;
        return Math.abs(hit.at - at) > 0.02
          ? { beat: hit, approximate: { asked: at, at: hit.at } }
          : { beat: hit };
      }
    }

    /*
     * 近似命中：容差**从半小时收到一刻钟**（2026-11-17）。
     *
     * 原来 0.5 小时，于是「6:30 出门」被悄悄算成「7:00 起床」那格 ——
     * 用户报的是「改成了七点、内容里又写六点半，前后重复」，根子在这一行。
     * 一刻钟能兜住「说了 12 点、表上 12:05」这种口误，兜不住「差半小时」的错格；
     * 兜不住就会走下面的 `add`，给她真的加一格 6:30。
     */
    const near = pickable
      .filter((b) => b.at > nowDecimal && Math.abs(b.at - at) <= SLOT_NEAR_HOURS)
      .sort((a, b) => Math.abs(a.at - at) - Math.abs(b.at - at))[0];
    if (near) {
      /* 近似命中要带回去，让回执说得出「我改的是哪一格」—— 不静默替换。 */
      return Math.abs(near.at - at) > 0.02 ? { beat: near, approximate: { asked: at, at: near.at } } : { beat: near };
    }

    /*
     * 表上没有这一格。
     *
     * 先挡住「改过去」：这一刻已经过了的话，新增一格等于给历史补一条 —
     * 那和她「说出去的话不改口」是同一条边界的另一面。
     * 报错照样把今天剩下的列出来 —— 只报错不给替代，她只能干瞪眼。
     */
    if (at <= nowDecimal) {
      const table = pickable
        .filter((b) => b.at > nowDecimal)
        .map((b) => `${slotClock(b.at)} ${slotBrief(b.what)}`)
        .join('、');
      return {
        error: `${slotClock(at)} 已经过去了（当地 ${slotClock(nowDecimal)}），改不了 —— 说出去的话不改口。`
          + `今天剩下的：${table || '（没了）'}`,
      };
    }
    return { add: at };
  },


  /**
   * 改今天某一点吃什么、做什么（2026-11-10 加，源自用户「清风乱域」的补丁）。
   *
   * 和 `changePlan` 的分工：那个换景点（要校验城里真有），这个改作息与吃食 ——
   * 早饭、午饭、晚饭、起床、睡觉、夜里干嘛，都是「人说了就该算数」的事。
   * **两格一样挡回去**：`activity`（交给 `journey_plan_change`）和 `hotel`（交给
   * `journey_hotel_night`）。理由分别在下面两处。
   *
   * 边界跟它一致：不在城里不改、没排表不改、已经过去的不改。
   * 改动照样落 `planPatches`，重排之后贴回去，不会「改了骗你」。
   *
   * ## `hotel` 那格为什么拦下来
   *
   * 晚上在住处干什么，选项来自**这家店真有的设施**（`hotelNightOptions`），
   * 另有一条 `journey_hotel_night` 专管。这里再开一个自由文本的口子，
   * 就会出现「她说在泳池游了二十分钟，用户一查这家店没泳池」——
   * 跟「挂真店名报假房钱」是同一类错。
   *
   * `night`（城里夜里那处）不拦：它没有对应的工具和候选表，拦了就是死路。
   */
  /** 撤掉一条预约餐：账本、补丁、当前节拍三处一起清，重启后不会按旧 id 复活。 */
  cancelScheduledMeal(mealId: string): void {
    if (!mealId) return;
    const ledger: LifeEffectLedger | undefined = this.st.lifeEffectLedger;
    if (ledger) ledger.scheduledMeals = ledger.scheduledMeals.filter((x) => x.mealId !== mealId);
    const patches: PlanPatch[] = this.st.planPatches ?? [];
    for (let i = patches.length - 1; i >= 0; i--) {
      if (patches[i]!.mealId === mealId) patches.splice(i, 1);
    }
    for (const b of this.plan?.beats ?? []) {
      if (b.mealId === mealId) Object.assign(b, { mealId: undefined, lifeEffectSent: undefined });
    }
    this.persist();
  },

  /**
   * 单 33：记录一处景点已访问（幂等；只保留最近 200 条）。
   */
  recordSpotVisit(cityId: string, spot: string, dateKey: string): boolean {
    const c = String(cityId ?? '').trim();
    const s = String(spot ?? '').trim().slice(0, 60);
    const d = String(dateKey ?? '').trim();
    if (!c || !s || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    const cur = this.st.spotVisits ?? [];
    if (cur.some((x: { dateKey: string; cityId: string; spot: string }) =>
      x.dateKey === d && x.cityId === c && x.spot === s)) return false;
    const next = [...cur, { dateKey: d, cityId: c, spot: s }].slice(-200);
    this.st = { ...this.st, spotVisits: next };
    this.persist();
    return true;
  },

  /** 单 33：本城当日开放候选池（带当前计划、访问账本与同行约定偏好）。 */
  openSpotPoolToday(now: Date, city: City): OpenSpotCandidate[] {
    const moment = localMoment(now, city.tz);
    const dateKey = this.plan?.dateKey ?? moment.dateKey;
    return buildOpenSpotPool(city, dateKey, {
      spotVisits: this.st.spotVisits ?? [],
      plan: this.plan && this.plan.dateKey === dateKey ? this.plan : null,
      planPatches: this.st.planPatches ?? [],
      duoBridge: this.st.duoBridge ?? null,
      styleTags: this.readLifeStyleTags(),
    });
  },

  /**
   * 单 33：超时轻提醒 / 轻量兜底（幂等持久化）。
   *
   * 仅在 free 模式、停留中、当日 plan 已就绪时执行；life 读条/睡眠/需照料时
   * 整拍跳过且不写 marker；离线跨过半天截止不补。提醒先落盘再推一次；
   * 兜底最多补 1 条 fallback activity 且不发 pushEvent。
   */
  async tickFreeSpotScheduling(now: Date): Promise<void> {
    if (this.cfg.spotSchedulingMode !== 'free') return;
    /* 返程中转城不排景点：连提醒与兜底活动都别发（单 2.21 Bug-1）。 */
    if (this.st.returning) return;
    if (this.st.phase !== 'staying' || !this.plan) return;
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return;
    const moment = localMoment(now, here.tz);
    if (this.plan.dateKey !== moment.dateKey) return;
    const rest = this.st.rest;
    if (rest && rest.dateKey === moment.dateKey) return;
    /* 忙 / 睡 / 需照料：跳过且不写任何 marker。 */
    const realMs = this.realNow().getTime();
    const lifeSch = this.readLifeSchedule?.() ?? null;
    if (lifeBusyUntilFromView(lifeSch, realMs) > realMs) return;
    if (lifeNeedsCareFromView(lifeSch)) return;
    if (typeof this.asleepUntil === 'function' && this.asleepUntil() > realMs) return;

    const sched = resolveDaySchedule(this.cfg);
    const nowLocal = moment.decimal;
    const dateKey = moment.dateKey;
    const halves: Array<{
      half: 'morning' | 'afternoon';
      label: string;
      schedStart: number;
      schedEndExclusive: number;
      winEnd: number;
      remindAt: number;
      fallbackAt: number;
    }> = [
      {
        half: 'morning', label: '上午',
        schedStart: sched.wakeHour, schedEndExclusive: sched.lunchHour, winEnd: sched.lunchHour - 0.5,
        remindAt: sched.breakfastHour + 1.0, fallbackAt: sched.breakfastHour + 2.5,
      },
      {
        half: 'afternoon', label: '下午',
        schedStart: sched.lunchHour, schedEndExclusive: sched.dinnerHour - 0.5 + 1e-9, winEnd: sched.dinnerHour - 0.5,
        remindAt: sched.lunchHour + 1.0, fallbackAt: sched.lunchHour + 2.5,
      },
    ];
    for (const h of halves) {
      if (nowLocal >= h.winEnd) continue;
      const halfScheduled = this.plan.beats.some((b: Beat) =>
        b.kind === 'activity'
        && typeof b.spot === 'string' && !!b.spot.trim()
        && b.at >= h.schedStart
        && b.at < h.schedEndExclusive,
      );
      if (halfScheduled) continue;
      const key = `${dateKey}|${h.half}`;
      const markers: Record<string, any> = { ...(this.st.spotPlanMarkers ?? {}) };
      const marker = markers[key];
      const pool = buildOpenSpotPool(here, dateKey, {
        spotVisits: this.st.spotVisits ?? [],
        plan: this.plan,
        planPatches: this.st.planPatches ?? [],
        duoBridge: this.st.duoBridge ?? null,
        styleTags: this.readLifeStyleTags(),
      });
      /* 轻提醒：只在 [提醒点, 兜底点) 内发一次；先写 marker + persist 再 push。 */
      if (!marker?.reminderSentAt && nowLocal >= h.remindAt && nowLocal < h.fallbackAt) {
        if (!pool.length) continue;
        const list = pool.slice(0, 4).map((x) => x.spot);
        const nowIso = this.realNow().toISOString();
        markers[key] = { ...(marker ?? { cityId: here.id }), cityId: here.id, reminderSentAt: nowIso };
        this.st = { ...this.st, spotPlanMarkers: markers };
        this.persist();
        const senderKey = `spot-remind-${dateKey}-${h.half}-${here.id}`;
        const text = `${dateKey} ${h.label}还空着。本城开放候选：${list.join('、')}。`
          + `想去哪一处，用 journey_set_slot（spot + period="${h.half}"）排进${h.label}。`;
        await this.push('journey.beat', senderKey, text, 'debounce');
        continue;
      }
      /* 轻量兜底：到达兜底点且仍未安排、鱼也未排过 → 从池中取第 1 个，只落表不推消息。 */
      if (!marker?.fallbackPlannedAt && nowLocal >= h.fallbackAt && !marker?.userPlannedAt) {
        if (!pool.length) {
          /* 候选池为空：记 marker 防止每拍重试刷日志。 */
          markers[key] = {
            ...(marker ?? { cityId: here.id }),
            cityId: here.id,
            fallbackPlannedAt: this.realNow().toISOString(),
          };
          this.st = { ...this.st, spotPlanMarkers: markers };
          this.persist();
          continue;
        }
        const cand = pool[0]!;
        const ceilQuarter = Math.ceil(nowLocal * 4 - 1e-9) / 4;
        const at = Math.max(h.fallbackAt, ceilQuarter);
        if (!(at < h.winEnd)) continue;
        const until = Math.min(at + 2, h.winEnd);
        if (!(until > at)) continue;
        const what = `${h.label}，从开放池挑了一处轻松去处：${cand.spot}`;
        const beat: Beat = { at, kind: 'activity', what, spot: cand.spot, until, fallback: true };
        const beats = [...this.plan.beats, beat].sort((a, b) => a.at - b.at);
        this.plan = { ...this.plan, beats };
        const patch: PlanPatch = {
          dateKey, cityId: here.id, at, what, spot: cand.spot, until, kind: 'activity', fallback: true,
        };
        const patches = (this.st.planPatches ?? []).filter((x: PlanPatch) =>
          !(x.dateKey === dateKey && x.cityId === here.id && x.at === at && (x.kind ?? 'activity') === 'activity'));
        markers[key] = {
          ...(marker ?? {}),
          cityId: here.id,
          fallbackPlannedAt: this.realNow().toISOString(),
          fallbackSpot: cand.spot,
          fallbackBeatAt: at,
        };
        const digest = this.buildDayDigest(this.plan, here, now);
        this.st = {
          ...this.st,
          planPatches: [...patches, patch],
          spotPlanMarkers: markers,
          ...(digest ? { lastDayDigest: digest } : {}),
        };
        this.persist();
      }
    }
  },

  /**
   * 单 33：分支 B —— 鱼自主排入本城景点（`journey_set_slot` 带 spot + period/time）。
   */
  scheduleSpot(input: {
    time?: string;
    what?: string;
    spot?: string;
    period?: string;
    until?: string;
  }): { text: string; isError?: boolean; slot?: { at: number; kind: string } } {
    const timeRaw = String(input.time ?? '').trim();
    const whatRaw = String(input.what ?? '').trim();
    const spotQuery = String(input.spot ?? '').trim().slice(0, 40);
    const periodRaw = String(input.period ?? '').trim().toLowerCase();
    const untilRaw = String(input.until ?? '').trim();

    if (this.st.phase !== 'staying') {
      return { text: '她这会儿不在城里停留 —— 景点排布只在停留时可用。', isError: true };
    }
    if (!this.plan) {
      return { text: '今天的日程还没排出来，等一下再问。', isError: true };
    }
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return { text: '连自己在哪都不知道，排不了景点。', isError: true };

    if (!spotQuery) return { text: '要排哪一处景点？把本城景点名说清楚。', isError: true };
    if (periodRaw && periodRaw !== 'morning' && periodRaw !== 'afternoon') {
      return { text: `时段只能填 morning（上午）或 afternoon（下午），收到「${input.period}」。`, isError: true };
    }
    const now = this.worldNow();
    const moment = localMoment(now, here.tz);
    const nowLocal = moment.decimal;
    const dateKey = moment.dateKey;
    const sched = resolveDaySchedule(this.cfg);

    let atTime: number | null = null;
    if (timeRaw) {
      atTime = parseClock(timeRaw);
      if (atTime === null) {
        return { text: `看不懂这个时刻：${timeRaw}。要 "14:30" 这种 HH:MM 写法。`, isError: true };
      }
    }
    let half: 'morning' | 'afternoon' | '' = periodRaw as 'morning' | 'afternoon' | '';
    if (!half && atTime !== null) {
      if (atTime >= sched.wakeHour && atTime <= sched.lunchHour - 0.5) half = 'morning';
      else if (atTime >= sched.lunchHour && atTime <= sched.dinnerHour - 0.5) half = 'afternoon';
      else {
        const past = atTime <= nowLocal ? `已过当地时刻（当地 ${slotClock(nowLocal)}）；` : '';
        return {
          text: `${past}「${timeRaw}」已超过本半天安排窗口（${slotClock(sched.wakeHour)}–${slotClock(sched.lunchHour - 0.5)} / ${slotClock(sched.lunchHour)}–${slotClock(sched.dinnerHour - 0.5)}）。`,
          isError: true,
        };
      }
    }
    if (!half) return { text: '景点排布要指定 period（morning/afternoon）或 time（HH:MM）其中一个。', isError: true };

    const isMorning = half === 'morning';
    const label = isMorning ? '上午' : '下午';
    const winStart = isMorning ? sched.wakeHour : sched.lunchHour;
    const winEnd = isMorning ? sched.lunchHour - 0.5 : sched.dinnerHour - 0.5;
    const defaultStart = isMorning
      ? Math.max(sched.breakfastHour + 1, 9) + 0.5
      : Math.max(sched.lunchHour + 1.5, 14) + 0.5;
    const windowText = `${label}窗口 ${slotClock(winStart)}–${slotClock(winEnd)}`;

    let at: number;
    if (atTime !== null) {
      if (atTime < winStart - 1e-9 || atTime > winEnd + 1e-9) {
        return { text: `「${timeRaw}」不在${label}窗口内，已超过本半天安排窗口（${windowText}）。`, isError: true };
      }
      at = atTime;
    } else {
      at = defaultStart;
      if (at > winEnd + 1e-9) {
        return { text: `默认起点 ${slotClock(at)} 已超过本半天安排窗口（${windowText}）。`, isError: true };
      }
      if (at < winStart) at = winStart;
    }
    if (at <= nowLocal + 1e-9) {
      at = Math.ceil((nowLocal + 1e-6) * 4) / 4;
      if (at < winStart) at = winStart;
      if (at > winEnd - 1e-9) {
        return {
          text: `已过当地时刻（当地 ${slotClock(nowLocal)}），顺延到 ${slotClock(at)} 已超过本半天安排窗口（${windowText}）。`,
          isError: true,
        };
      }
    }

    let until: number;
    if (untilRaw) {
      const parsedUntil = parseClock(untilRaw);
      if (parsedUntil === null) return { text: `看不懂结束时刻：${untilRaw}。要 "16:30" 这种 HH:MM 写法。`, isError: true };
      if (!(parsedUntil > at + 1e-9)) {
        return { text: `结束时刻 ${slotClock(parsedUntil)} 必须晚于开始 ${slotClock(at)}。`, isError: true };
      }
      if (parsedUntil > winEnd + 1e-9) {
        return { text: `结束时刻 ${slotClock(parsedUntil)} 已超过本半天安排窗口（${windowText}）。`, isError: true };
      }
      until = parsedUntil;
    } else {
      until = Math.min(at + 2, winEnd);
      if (!(until > at + 1e-9)) {
        return { text: `从 ${slotClock(at)} 起剩余窗口不足，已超过本半天安排窗口（${windowText}）。`, isError: true };
      }
    }

    /* 目标半天已存在的 activity（含 fallback）将被替换，不算冲突对象。 */
    const halfSchedEnd = isMorning ? sched.lunchHour : sched.dinnerHour - 0.5;
    const existing = this.plan.beats.find((b: Beat) =>
      b.kind === 'activity'
      && b.at >= (isMorning ? sched.wakeHour : sched.lunchHour)
      && b.at < (isMorning ? sched.lunchHour : halfSchedEnd + 1e-9));
    const sameAsExisting = (b: Beat): boolean => Boolean(existing && b === existing);
    const partOfExisting = (b: Beat): boolean => Boolean(existing && (
      sameAsExisting(b)
      || (b.kind === 'activity' && existing.spot && b.spot === existing.spot
        && b.at >= existing.at && (existing.until === undefined || b.at <= existing.until))
    ));
    /*
     * 单 33 返修 R1：旧景点整簇（主活动 + 同景点自动中段 + 去旧景点的通勤 +
     * 该景点时段内的提示 beat）。只精准落在目标半天/旧时段，不碰另一半天与餐点/作息。
     */
    const oldSpot = existing?.spot?.trim() ?? '';
    const oldEnd = existing
      ? Math.min(existing.until !== undefined ? existing.until : existing.at + 0.75, halfSchedEnd + 1e-9)
      : 0;
    /*
     * 单 33 返修 R3：找当前被替换这一格对应的旧补丁，继承它最初的自动景点来源；
     * 没有旧补丁说明当前还是 `planDay` 自动排的原始自动景点，来源就是它自己。
     */
    const existingPatch = existing
      ? ((this.st.planPatches ?? []).find((x: PlanPatch) =>
          x.dateKey === dateKey && x.cityId === here.id && (x.kind ?? 'activity') === 'activity'
          && Math.abs(x.at - existing.at) < 1e-9)
        ?? (this.st.planPatches ?? []).find((x: PlanPatch) =>
          x.dateKey === dateKey && x.cityId === here.id && (x.kind ?? 'activity') === 'activity'
          && Boolean(oldSpot) && x.spot === oldSpot
          && x.at >= existing.at - 1e-9 && x.at <= oldEnd + 1e-9))
      : undefined;
    const autoOriginSpot = this.cfg.spotSchedulingMode === 'auto' && oldSpot
      ? ((existingPatch?.autoOriginSpot ?? '').trim()
        || (existingPatch?.fromSpot ?? '').trim()
        || (existingPatch?.spot ?? '').trim()
        || oldSpot)
      : '';
    const oldCommute = existing && oldSpot
      ? this.plan.beats
        .filter((b: Beat) => b.kind === 'commute' && b.at <= existing.at + 1e-9 && b.what.includes(oldSpot))
        .sort((a: Beat, b: Beat) => b.at - a.at)[0]
      : undefined;
    const oldCluster = (b: Beat): boolean => Boolean(existing && (
      b === existing
      || (b.kind === 'activity' && Boolean(oldSpot) && b.spot === oldSpot
        && b.at >= existing.at - 1e-9 && b.at <= oldEnd + 1e-9)
      || b === oldCommute
      || (b.kind === 'beat' && b.at >= existing.at - 1e-9 && b.at <= oldEnd + 1e-9)
    ));

    type Occupied = { start: number; end: number; label: string };
    const occupied: Occupied[] = [];
    const kindLabel: Record<string, string> = {
      breakfast: '早饭', lunch: '午饭', dinner: '晚饭', wake: '起床', sleep: '睡觉',
    };
    for (const b of this.plan.beats) {
      if (partOfExisting(b)) continue;
      if (b.kind === 'activity') {
        occupied.push({
          start: b.at,
          end: b.until !== undefined ? b.until : b.at + 0.5,
          label: b.spot && b.spot.trim() ? b.spot.trim() : (b.what || '其他活动'),
        });
      } else if (kindLabel[b.kind]) {
        occupied.push({ start: b.at, end: b.at + 0.5, label: kindLabel[b.kind]! });
      } else if (b.kind === 'hotel') {
        occupied.push({ start: b.at, end: b.until !== undefined ? b.until : b.at + 0.5, label: '回住处' });
      }
    }
    const hasBeatKind = (kind: string, atValue: number): boolean =>
      this.plan.beats.some((b: Beat) => b.kind === kind && Math.abs(b.at - atValue) < 1e-6);
    for (const [kind, atValue, lbl] of [
      ['wake', sched.wakeHour, '起床'],
      ['breakfast', sched.breakfastHour, '早饭'],
      ['lunch', sched.lunchHour, '午饭'],
      ['dinner', sched.dinnerHour, '晚饭'],
      ['sleep', sched.sleepHour, '睡觉'],
    ] as const) {
      if (!hasBeatKind(kind, atValue)) occupied.push({ start: atValue, end: atValue + 0.5, label: lbl });
    }
    const conflictOf = (s: number, e: number): Occupied | undefined =>
      occupied.find((o) => s < o.end - 1e-9 && o.start < e - 1e-9);
    const conflict = conflictOf(at, until);
    if (conflict) {
      const duration = until - at;
      let nextStart: number | null = null;
      for (let t = Math.ceil((at + 1e-6) * 4) / 4; t + duration <= winEnd + 1e-9; t += 0.25) {
        if (!conflictOf(t, t + duration)) { nextStart = t; break; }
      }
      return {
        text: `与「${conflict.label}」冲突（${slotClock(at)}–${slotClock(until)} 排不下）。`
          + (nextStart !== null
            ? `本半天下一个可用起点：${slotClock(nextStart)}（${slotClock(nextStart)}–${slotClock(nextStart + duration)}）。`
            : '本半天剩余时段排不下了。'),
        isError: true,
      };
    }

    /* 景点校验：必须命中本城真实景点；闭馆拒绝并给 3 个开放替代（不写任何节拍/Patch）。 */
    const allSpots = [...here.slots, ...here.spots];
    const matched = matchSpot(allSpots, spotQuery);
    const pool = buildOpenSpotPool(here, dateKey, {
      spotVisits: this.st.spotVisits ?? [],
      plan: this.plan,
      planPatches: this.st.planPatches ?? [],
      duoBridge: this.st.duoBridge ?? null,
      styleTags: this.readLifeStyleTags(),
    });
    if (!matched) {
      const cands = pool.slice(0, 4).map((x) => x.spot);
      const fallbackList = cands.length ? cands : [...new Set(allSpots.filter(Boolean))].slice(0, 4);
      return {
        text: `「${spotQuery}」不在本城景点里。${here.name}今天的开放候选：${fallbackList.join('、') || '（暂无）'}。`,
        isError: true,
      };
    }
    const isoWeekday = (() => {
      const dow = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
      return dow === 0 ? 7 : dow;
    })();
    const availability = resolveSpotAvailability(matched, isoWeekday);
    if (availability.status === 'closed') {
      const alternatives = pool.slice(0, 4).map((x) => x.spot).filter((s) => s !== matched).slice(0, 3);
      return {
        text: `${availability.reason}（今日闭馆），「${matched}」今天去不了。开放替代：${alternatives.join('、') || '（暂无其他开放景点）'}。`,
        isError: true,
      };
    }

    const what = (whatRaw || `${label}，${matched}`).slice(0, 60);
    const replacedFallback = Boolean(
      existing && (existing.fallback === true
        || (this.st.spotPlanMarkers?.[`${dateKey}|${half}`]?.fallbackSpot
          && this.st.spotPlanMarkers[`${dateKey}|${half}`]!.fallbackSpot === existing.spot)),
    );
    const newBeat: Beat = { at, kind: 'activity', what, spot: matched, until };
    let beats: Beat[] = existing
      ? this.plan.beats.filter((b: Beat) => !oldCluster(b))
      : [...this.plan.beats];
    beats.push(newBeat);
    /* 单 33 返修 R1：auto 下按既有排表规则给新景点接回同格式通勤/中段。 */
    if (this.cfg.spotSchedulingMode === 'auto') {
      beats.push(...buildSpotCompanionBeats({
        city: here,
        dateKey,
        spot: matched,
        at,
        until,
        rnd: seededRandom(`${here.id}|${dateKey}|${matched}|${at}|r1`),
        allowTaxi: !this.taxiYields(),
        busy: beats,
      }));
    }
    beats.sort((a, b) => a.at - b.at);
    this.plan = { ...this.plan, beats };

    const halfPatchStart = isMorning ? sched.wakeHour : sched.lunchHour;
    const halfPatchEnd = isMorning ? sched.lunchHour : halfSchedEnd + 1e-9;
    const inPatchHalf = (x: number): boolean =>
      x >= halfPatchStart - 1e-9 && x <= halfPatchEnd + 1e-9;
    let patches = (this.st.planPatches ?? []).filter((x: PlanPatch) => {
      if (x.dateKey !== dateKey || x.cityId !== here.id || (x.kind ?? 'activity') !== 'activity') return true;
      if (x.at === at || (existing && x.at === existing.at)) return false;
      if (existing && inPatchHalf(x.at) && x.at >= existing.at - 1e-9 && x.at <= oldEnd + 1e-9) return false;
      if (oldSpot && inPatchHalf(x.at) && x.spot === oldSpot) return false;
      if (replacedFallback && x.fallback === true && inPatchHalf(x.at)) return false;
      return true;
    });
    const newPatch: PlanPatch = {
      dateKey, cityId: here.id, at, what, spot: matched, until, kind: 'activity', fallback: false,
      ...(existing && oldSpot && oldSpot !== matched ? { fromSpot: oldSpot } : {}),
      ...(autoOriginSpot ? { autoOriginSpot } : {}),
    };
    patches = [...patches, newPatch];

    const markerKey = `${dateKey}|${half}`;
    const prevMarker = this.st.spotPlanMarkers?.[markerKey];
    const nowIso = this.realNow().toISOString();
    const baseMarker = { ...(prevMarker ?? {}) };
    if (replacedFallback) {
      delete baseMarker.fallbackPlannedAt;
      delete baseMarker.fallbackSpot;
      delete baseMarker.fallbackBeatAt;
    }
    const nextMarker = {
      ...baseMarker,
      cityId: here.id,
      userPlannedAt: nowIso,
      ...(replacedFallback ? { fallbackReplacedAt: nowIso } : {}),
    };
    const digest = this.buildDayDigest(this.plan, here, now);
    this.st = {
      ...this.st,
      planPatches: patches,
      spotPlanMarkers: { ...(this.st.spotPlanMarkers ?? {}), [markerKey]: nextMarker },
      ...(digest ? { lastDayDigest: digest } : {}),
    };
    this.persist();

    const replacedNote = replacedFallback
      ? '已替换原「随性逛逛」安排。'
      : existing ? '已替换原安排。' : '';
    return {
      text: `已排入 ${slotClock(at)}–${slotClock(until)} 去「${matched}」（${what}）。${replacedNote}`,
      slot: { at, kind: 'activity' },
    };
  },

  setSlot(
    timeRaw: string,
    whatRaw: string,
    spotRaw = '',
    /** `journey_eat` 传 true：允许落在当前这一分钟（当场吃），普通改格仍不许改过去。 */
    opts?: { allowNow?: boolean },
  ): { text: string; isError?: boolean; slot?: { at: number; kind: string } } {
    /*
     * 在家也放行（2026-12-05）：她想把「晚上吃火锅」这种本地安排排进去，
     * 卡在 `phase !== 'staying'` 上的话，本地一日游就永远排不了。
     * 计划由 `ensureHomeDayPlan` 现建，不依赖旅行那套。
     */
    if (this.st.phase !== 'staying' && this.st.phase !== 'home') {
      return { text: '她这会儿不在城里待着 —— 改作息只在停留时有用。', isError: true };
    }
    this.ensureHomeDayPlan(this.worldNow());
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return { text: '连自己在哪都不知道，改不了。', isError: true };
    if (!this.plan) return { text: '今天的日程还没排出来，等一下再问。', isError: true };

    const what = whatRaw.trim().slice(0, 60);
    if (!what) return { text: '要改成什么？说清楚再动。', isError: true };
    const rawSpot = spotRaw.trim().slice(0, 40);
    const matchedSpot = rawSpot ? (matchSpot(here.slots, rawSpot) ?? '') : '';
    const spotOverride = matchedSpot;
    const spotFallbackNote = rawSpot && !matchedSpot
      ? `（${here.name}的景点清单里没有「${rawSpot}」，已按城里某处记，不挂为固定景点；若要换正式景点请用 journey_plan_change。）`
      : '';

    const moment = localMoment(this.worldNow(), here.tz);
    const found = this.findSlotBeat(
      timeRaw,
      moment.decimal - (opts?.allowNow ? 1 / 120 : 0),
      what,
    );
    if ('error' in found) return { text: found.error, isError: true };
    /*
     * 表上没有这一格 —— **新增一格**（2026-11-13）。
     *
     * 和「改已有的格」是两种语义：那边是 `map` 里换掉一句话，这边是往时间轴上插一段。
     * 落盘仍走 `planPatches`，由 `applyPlanPatches` 在重排之后贴回来 ——
     * 不然下次刷新面板这格就没了，又变成「改了骗你」。
     *
     * `kind` 固定 `beat`：它不是景点（不该带地名）、不是酒店夜里的活动（那个要按
     * 这家店真有的设施给选项）、也不是三餐里的一格（那三格的时刻由日程表决定）。
     */
    if ('add' in found) {
      const at = found.add;
      const added: PlanPatch = {
        dateKey: this.plan.dateKey,
        cityId: here.id,
        at,
        what,
        spot: spotOverride,
        kind: 'beat',
      };
      this.st = {
        ...this.st,
        planPatches: [
          ...this.st.planPatches.filter(
            (x) => x.dateKey === added.dateKey
              && !(x.cityId === added.cityId && x.at === added.at && x.kind === 'beat'),
          ),
          added,
        ],
      };
      this.persist();
      this.plan = this.applyPlanPatches(this.plan, here.id, moment.dateKey);
      const slotDigest = this.buildDayDigest(this.plan, here, this.worldNow());
      if (slotDigest) {
        this.st = { ...this.st, lastDayDigest: slotDigest };
        this.persist();
      }
      const left = this.plan.beats
        .filter((b) => b.at > moment.decimal)
        .map((b) => `${slotClock(b.at)} ${slotBrief(b.what)}`)
        .join('、');
      return {
        text: `${slotClock(at)} 这一格今天原来空着，记上了：「${what}」。${spotFallbackNote}\n`
          + `今天剩下的：${left || '（没了）'}`,
        /* 落成哪一格要回给调用方 —— `journey_eat` 要靠它判「这顿该不该当场喂给 life」。 */
        slot: { at, kind: 'beat' },
      };
    }
    const beat = found.beat;
    /*
     * 这一格原来挂着预约餐 —— 改成「逛街」等非餐饮内容时同步撤销预约（单 5）。
     * 不清的话重启重排之后它会照着旧 mealId 继续结算，菜没吃、饱腹先涨。
     */
    if (beat.mealId) this.cancelScheduledMeal(beat.mealId);

    if (beat.kind === 'activity') {
      /*
       * 景点那格不从这里改（2026-11-10 自己看出来的）。
       *
       * 活动格前面跟着一格 `commute`（「坐公交去武侯祠」）。`changePlan` 专门用
       * `fromSpot` 把那一格一起换掉，注释里写着「只改活动那格会留下『坐公交去颐和园』
       * +『下午，故宫』这种自相矛盾的两行」—— 这里要是不管它，等于把那个坑重挖一遍。
       *
       * 「不去了」和「换个地方」是两件事。换地方归 `journey_plan_change`（它校验
       * 这座城真有那处）；「不去了」还没有对应的语义，不拿自由文本糊过去。
       */
      return {
        text: `${slotClock(beat.at)} 那一格是景点，不在这儿改 —— 换地方用 journey_plan_change`
          + '（它会先确认这座城真有那一处）。',
        isError: true,
      };
    }

    if (beat.kind === 'hotel') {
      return {
        text: `${slotClock(beat.at)} 那一格是在住处干什么。它按这家店真有的设施给选项，`
          + '要用 journey_hotel_night 挑 —— 别在这儿改，改了会说出这家店没有的东西。',
        isError: true,
      };
    }

    /*
     * 景点格上面已拦截；只有显式传入且通过 matchSpot 校验的本城真景点名才允许落为固定 spot。
     */
    const spot = spotOverride || (rawSpot ? '' : (beat.spot ?? ''));

    const patch: PlanPatch = {
      dateKey: this.plan.dateKey,
      cityId: here.id,
      at: beat.at,
      what,
      spot,
      kind: beat.kind,
    };
    /*
     * 记账：**只留今天**。
     *
     * `applyPlanPatches` 只按当天的 `dateKey` 取，昨天的补丁永远不会再被读到，
     * 留着只是把存档越撑越大 —— 144 天长跑里改作息 372 次就攒了 372 条，
     * 而且每次重排日程都要把整张表 filter 一遍，越跑越慢。
     *
     * 同一格改第二遍就覆盖掉第一遍（否则重贴时 `find` 会取到旧的那条）。
     */
    /* 先看这一格有没有改过 —— 覆盖要**说出来**（2026-11-17），见下面的回执。 */
    const prev = this.st.planPatches.find(
      (x) => x.dateKey === patch.dateKey && x.cityId === patch.cityId
        && x.at === patch.at && (x.kind ?? 'activity') === beat.kind,
    );
    this.st = {
      ...this.st,
      planPatches: [
        ...this.st.planPatches.filter(
          (x) => x.dateKey === patch.dateKey
            && !(x.cityId === patch.cityId && x.at === patch.at && (x.kind ?? 'activity') === beat.kind),
        ),
        patch,
      ],
    };
    this.persist();
    this.plan = this.applyPlanPatches(this.plan, here.id, moment.dateKey);
    const editDigest = this.buildDayDigest(this.plan, here, this.worldNow());
    if (editDigest) {
      this.st = { ...this.st, lastDayDigest: editDigest };
      this.persist();
    }

    const after = this.plan.beats
      .filter((b) => b.at > moment.decimal)
      .map((b) => `${slotClock(b.at)} ${slotBrief(b.what)}`)
      .join('、');
    /*
     * 回执要说清三件事（2026-11-17，Donahue 第二批反馈）：
     *
     * ① **近似命中**：改的不是用户说的那个钟点，就得写明「表上没有 6:30，改的是 07:00」；
     * ② **覆盖**：同一格改第二遍是替换，不是新增 —— 不说的话，用户在外面看到的
     *    就是她反复横跳（昨天那四条 6:30 → 起床 → 起床 → 起床，最后一版抹掉前面全部）；
     * ③ **内容与格子冲突**：`what` 里写了「六点半」而格子在 07:00，两处会一起显示。
     */
    const approx = 'approximate' in found ? found.approximate : undefined;
    const notes = [
      approx
        ? `（表上没有 ${slotClock(approx.asked)} 这一格，最近的是 ${slotClock(approx.at)}`
          + `「${slotBrief(beat.what)}」，改的是那一格。）`
        : '',
      prev && prev.what !== what ? `（替换掉刚才那版「${slotBrief(prev.what)}」。）` : '',
      (() => {
        const t = clockInText(what);
        if (t === null || Math.abs(t - beat.at) < 0.02) return '';
        return `（内容里写的是 ${slotClock(t)}，格子在 ${slotClock(beat.at)} —— 两处会一起显示，`
          + '看着像两件事。要么把钟点从内容里去掉，要么改的就是另一个格。）';
      })(),
      spotFallbackNote,
    ].filter(Boolean).join('');

    return {
      text: `好，${slotClock(beat.at)} 改成「${what}」。${notes}\n今天剩下的：${after || '（没了）'}`,
      slot: { at: beat.at, kind: beat.kind },
    };
  },


  /**
   * 特意去吃某一样（2026-11-13，Discussion #586）。
   *
   * ## 为什么不是 `journey_set_slot` 加个参数
   *
   * 那条是纯本地的：改一格文字，不发请求、不会失败。这条要查网。混在一起，
   * 一次超时就会连累「八点再起」这种根本不联网的动作。
   *
   * ## 顺序：**先查店，再改日程**
   *
   * 反过来也能跑，但那样失败时日程已经改了 —— 回执说「没查到店」而那一格已经写成
   * 「去吃火锅」，她会以为自己有个去处。先查后改，查不到就写个不带店名的版本，
   * 两种结果是分得清的。
   *
   * ## 查不到时不许编
   *
   * 高德没返回、没 key、国外城市（高德那边一条都没有，酒店模块实测过）—— 一律
   * 走泛称。「重庆有一家老火锅」不成立的地方，就说「找了一家本地人排队的」。
   * 这是这个项目最不能犯的错：**编一个不存在的店名**。
   */
  /** 把稳定 mealId 同时挂到节拍与补丁上，重排后仍是同一把去重键。 */
  bindMealToSlot(slot: { at: number; kind: string }, mealId: string, cityId: string): void {
    const dateKey = this.plan?.dateKey ?? '';
    const beat = this.plan?.beats?.find(
      (b: Beat) => b.at === slot.at && b.kind === slot.kind,
    );
    if (beat) Object.assign(beat, { mealId });
    const patches: PlanPatch[] = this.st.planPatches ?? [];
    const idx = patches.findIndex(
      (x: PlanPatch) => x.dateKey === dateKey && x.cityId === cityId
        && x.at === slot.at && (x.kind ?? 'activity') === slot.kind,
    );
    const patch: PlanPatch = {
      dateKey,
      cityId,
      at: slot.at,
      what: beat?.what ?? '',
      spot: beat?.spot ?? '',
      kind: slot.kind,
      mealId,
    };
    if (idx >= 0) patches[idx] = patch;
    else patches.push(patch);
    this.persist();
  },

  async eat(dishRaw: string, timeRaw: string): Promise<{ text: string; isError?: boolean }> {
    const want = dishRaw.trim().slice(0, 20);
    if (!want) return { text: '要吃什么？给个菜名或品类就行（「火锅」「螺蛳粉」）。', isError: true };
    /* 在家也放行（2026-12-05）：本地一日游的「晚上吃火锅」走这里。 */
    if (this.st.phase !== 'staying' && this.st.phase !== 'home') {
      return { text: '她这会儿不在城里待着 —— 找店只在停留时有用。', isError: true };
    }
    this.ensureHomeDayPlan(this.worldNow());
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return { text: '连自己在哪都不知道，查不了。', isError: true };
    if (!this.plan) return { text: '今天的日程还没排出来，等一下再问。', isError: true };

    /*
     * 没给餐次就按当地时间落在哪一顿 —— 和拍照那条链同一个口径
     * （`journey_photo` 的 `subject=food` 也是这么分的），
     * 不然照片写「午饭」、日程写「晚饭」，两个人对不上。
     */
    const nowM = localMoment(this.worldNow(), here.tz);
    const dateKey = nowM.dateKey;
    const hourNow = nowM.decimal;
    const fallback = hourNow < 10.5 ? '早饭' : hourNow < 15 ? '午饭' : '晚饭';
    const time = timeRaw.trim() || fallback;

    /*
     * 先认「这是哪一顿、几点吃」，再决定改哪格（单 2.21 Bug-3）。
     * 正餐窗取 ±1.5h（默认午饭 12:30 → 11:00–14:00）；15:30 下午茶、22:00 夜宵落在窗外，
     * 归为加餐（mealPeriod 为空），绝不误杀早/午/晚/加餐各自独立生效。
     */
    const sched = resolveDaySchedule(this.cfg);
    const parsedKind = parseSlotKind(time);
    const parsedAt = parseClock(time);
    const mealPeriod: 'breakfast' | 'lunch' | 'dinner' | undefined =
      parsedKind === 'breakfast' || parsedKind === 'lunch' || parsedKind === 'dinner'
        ? parsedKind
        : parsedAt === null ? undefined
          : Math.abs(parsedAt - sched.breakfastHour) <= 1.5 ? 'breakfast'
            : Math.abs(parsedAt - sched.lunchHour) <= 1.5 ? 'lunch'
              : Math.abs(parsedAt - sched.dinnerHour) <= 1.5 ? 'dinner' : undefined;
    const targetAt = parsedAt !== null ? parsedAt
      : mealPeriod === 'breakfast' ? sched.breakfastHour
        : mealPeriod === 'lunch' ? sched.lunchHour
          : mealPeriod === 'dinner' ? sched.dinnerHour : null;

    const list = await this.eateries.find(here, want);
    const top = list?.[0];
    const what = top ? `${time}，在「${top.name}」吃的${want}` : `${time}，${want}`;
    const moodText = top ? `在「${top.name}」吃到合口味的一顿` : undefined;

    /*
     * 同一顿饭再次调用（换菜 / 改点）：只认「同一有效餐次」或「同为加餐且同菜」，
     * 复用原 mealId 原地改点；早饭与晚饭即便同菜也互不误删（P1-3）。
     * 旧存档缺 mealPeriod 时按 slotKind 回推，和 `flushDueScheduledMeals` 同口径。
     */
    const ledger = this.st.lifeEffectLedger;
    const effectivePeriod = (p: string | undefined, kind: string): 'breakfast' | 'lunch' | 'dinner' | undefined =>
      p === 'breakfast' || p === 'lunch' || p === 'dinner' ? p
        : kind === 'breakfast' || kind === 'lunch' || kind === 'dinner' ? kind : undefined;
    const old = ledger?.scheduledMeals?.find((s) => {
      if (s.dateKey !== dateKey || s.cityId !== here.id) return false;
      const oldPeriod = effectivePeriod(s.mealPeriod, s.slotKind);
      return (mealPeriod !== undefined && oldPeriod === mealPeriod)
        || (mealPeriod === undefined && oldPeriod === undefined && s.dish === want);
    });
    const oldMealId = old?.mealId;
    const mealId = oldMealId ?? newMealId(dateKey, here.id);

    let r: { text: string; isError?: boolean; slot?: { at: number; kind: string } };
    const nativeMeal = mealPeriod && targetAt !== null
      ? this.plan.beats.find((b) => b.kind === mealPeriod && b.at > hourNow + 1 / 120)
      : null;
    /*
     * 过去时刻不许借 nativeMeal 倒拨（P1-2）：显式钟点已过 → 落回 setSlot 正常报错；
     * 只给餐次名（parsedAt === null）→ finalAt 取原生格时刻，绝不把 19:30 晚饭拽到 18:30 当场喂饱。
     */
    const canUseNative = Boolean(nativeMeal)
      && mealPeriod !== undefined
      && (parsedAt === null || parsedAt >= hourNow - 1 / 120);
    const finalAt = canUseNative
      ? (parsedAt === null ? nativeMeal!.at : parsedAt)
      : null;

    if (canUseNative && mealPeriod && finalAt !== null) {
      r = { text: `好，${slotClock(finalAt)} 改成「${what}」。`, slot: { at: finalAt, kind: mealPeriod } };
    } else {
      r = this.setSlot(time, what, '', { allowNow: true });
      if (r.isError) return r;   // 报错零副作用：旧预约与旧格一律不动。
    }

    /* 目标时刻校验/写入成功之后才清理旧预约与旧格 —— 报错路径零副作用（P1-3）。 */
    if (oldMealId) this.cancelScheduledMeal(oldMealId);
    if (old && old.slotKind === 'beat' && r.slot && Math.abs(old.at - r.slot.at) >= 1e-9) {
      this.plan = { ...this.plan, beats: this.plan.beats.filter((b) =>
        !(b.kind === 'beat' && Math.abs(b.at - old.at) < 1e-9)) };
    }

    if (canUseNative && mealPeriod && finalAt !== null) {
      /*
       * 正餐整格挪时：时间轴上只留一格（原 12:30 午饭直接变成 11:30），
       * 补丁也写新时刻 —— 重启重建后 applyPlanPatches 把原生格原地改时，不会复活双格。
       */
      const beats = this.plan.beats
        .map((b) => b === nativeMeal ? { ...b, at: finalAt, what, mealId } : b)
        .sort((a, b) => a.at - b.at);
      this.plan = { ...this.plan, beats };
      const patches = (this.st.planPatches ?? []).filter(
        (x) => x.dateKey === dateKey
          && !(x.cityId === here.id && x.kind === mealPeriod),
      );
      patches.push({ dateKey, cityId: here.id, at: finalAt, what, spot: '', kind: mealPeriod, mealId });
      this.st = { ...this.st, planPatches: patches };
      this.persist();
      const nativeDigest = this.buildDayDigest(this.plan, here, this.worldNow());
      if (nativeDigest) {
        this.st = { ...this.st, lastDayDigest: nativeDigest };
        this.persist();
      }
    } else {
      this.bindMealToSlot(r.slot!, mealId, here.id);
    }

    /*
     * 这顿得**当场记给「模拟鱼生」**（2026-12-11 Mr.Q：「journey 吃了饭，life 却没有吃饭，
     * 饱食度也没回复」）。
     *
     * 落点还是今天没到点的格时先不喂 —— 等节拍走到由 `advanceBeats` / `flushDueScheduledMeals`
     * 反哺（同样的 +30/22），两边只算一次。
     */
    let bookedNote = old ? `\n（同一顿改点：原预约已撤回，只留 ${slotClock(r.slot!.at)} 这一格。）` : '';
    if (r.slot) {
      const stillAhead = r.slot.at > hourNow + 1 / 120;
      const sch = this.readLifeSchedule?.() ?? null;
      const foodNow = sch?.vitals?.food;
      const alreadyFull = typeof foodNow === 'number' && foodNow >= 88;
      const slotKind = r.slot.kind === 'breakfast' || r.slot.kind === 'lunch' || r.slot.kind === 'dinner'
        ? r.slot.kind
        : 'beat';
      if (stillAhead) {
        /* 未来格只预约不结算：发 0 张条子，记进账本，到点由结算层发一次。 */
        if (ledger) {
          ledger.scheduledMeals = [
            ...ledger.scheduledMeals.filter((x) => x.mealId !== mealId),
            {
              mealId,
              dateKey,
              cityId: here.id,
              at: r.slot.at,
              slotKind,
              label: '旅途正餐',
              foodGain: alreadyFull ? 0 : 30,
              socialGain: 2,
              ...(moodText ? { moodText } : {}),
              dish: want,
              ...(mealPeriod ? { mealPeriod } : {}),
            },
          ];
        }
        this.persist();
        bookedNote += `\n已排在 ${slotClock(r.slot.at)}，到点再结算饱腹。`;
      } else {
        /* 当下就吃：立刻发一张，键是 meal:${mealId}，节拍走过也不会再发第二张。 */
        const beat = this.plan?.beats?.find((b: Beat) => b.mealId === mealId);
        if (feedMealToLife(this, `meal:${mealId}`, '旅途正餐', {
          vitalsDelta: alreadyFull ? { social: 2 } : { food: 30, social: 2 },
          ...(moodText ? { moodlet: { text: moodText, kind: 'good' as const, hours: 3 } } : {}),
        }) && beat) {
          this.markBeatSent(beat);
        }
        /* 正餐当场吃也占住主餐次键，防同一顿再被原生格反哺一次（加餐不占）。 */
        if (mealPeriod) claimLifeEffect(this, `${dateKey}|${here.id}|period:${mealPeriod}`);
      }
    }

    if (!top) {
      /*
       * 查不到 —— **不能说店名**。
       *
       * 这里把话说死，是因为「没查到」和「这城没有」是两件事：高德没有这条数据，
       * 不代表街上没有火锅店。回执两边都交代清楚，她就不会把泛称说成事实。
       */
      return {
        text: `${r.text}${bookedNote}\n（这座城没查到具体的店 —— 说「找了一家本地人排队的」就行，别报店名。）`,
      };
    }

    const where = top.address ? `，${top.address}` : '';
    const rating = top.rating ? `，评分 ${top.rating}` : '';
    const more = (list?.length ?? 0) > 1
      ? `\n附近还有：${list!.slice(1).map((x) => x.name).join('、')}。`
      : '';
    return {
      text: `${r.text}${bookedNote}\n店是真查到的：「${top.name}」${where}${rating}。${more}`,
    };
  },

};
