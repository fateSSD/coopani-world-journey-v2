/**
 * 大肥鱼环游世界 —— 联机碰面、位置上报、邀约与同行约定子系统。
 *
 * 从 world.ts 拆出（Step 3：状态机与业务子系统分段），挂载到 JourneyWorld.prototype。
 */
import { checkedText, clipText } from './text.ts';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import type {
  Logger, ToolDef, World, WorldHost, WorldWebUiDecl, TriggerMode, BlobInput, EventEnvelope, WorldLamp,
} from 'cortico/core/types.ts';
import { JOURNEY_ID, journeyConfigGroups, resolveDepartMode, type JourneyConfigSection } from './config.ts';
import { cityByName, cityById, cityOfSpot, CITIES, terrainOf, type City } from './geo/cities.ts';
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
import { planDay, fmtHour, pickFood, CAR_TIERS, type DayPlan, type BeatKind } from './plan/dayplan.ts';
import { banterWith, bondWith, partWith, stayWith, travelWith } from './mate-talk.ts';
import type { Pilgrim } from './geo/pilgrim.ts';
import { actionsPrompt } from './pet-vocab.ts';
import { VersionCheck } from './version-check.ts';
import { AMAP_KEY_NAME, IMAGE_KEY_NAME, adoptKey, readKey, type KeyPorts } from './secrets.ts';
import {
  rollLodging, rerollLodging, withHotel, lodgingLabel,
  type Lodging, type LodgingWant,
} from './plan/lodging.ts';
import { HotelDirectory } from './geo/hotels.ts';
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
  putProfile, fetchProfiles, EMPTY_PROFILE_BOARD, normalizeMeetUrl, normalizeMeetTargets, explainNet,
  resolveEffectiveHubUrl,
  sendInvite, listInvites, myTakenInvites, ackTakenInvites, acceptInvite, inviteLine, agoText,
  fetchPartyStatus, leaveInvite, syncJourneyInbox, ackJourneyInbox,
  type MeetOptions,
} from './meet.ts';
import {
  ensureHubAuth,
  hubPutExtProfile,
  normalizeHubUrl,
  normHubBaseUrl,
  readHubAuth,
  type HubPartyMember,
} from './hub-client.ts';
import { factsFor } from './geo/hotel-facts.ts';
import { nightIn } from './geo/cities.ts';
import { playLine } from './geo/city-play.ts';
import { hotelNightOptions, spotRideOptions } from './plan/leisure.ts';
import { StateStore, initialState, newAskId, type TripState, type HomeReason, type Pledge, type PartyCheckStatus, type Ask, type CarTier, type PlanPatch } from './state.ts';
import {
  PENDING_DIR, PENDING_WARN_FILES, PUBLIC_FILE, LIVE_FILE,
  readPending, settle, publicSnapshot, rideParagraph, parseLive,
  type LiveRide, type RideNotice,
} from './bridge.ts';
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
  PLEDGE_TRAVEL_WINDOW_MS, MEET_WAIT_WINDOW_MS, PLEDGE_OFFLINE_THRESHOLD_MS, PARTY_CLAIM_GRACE_MS, ASK_TTL_MS, ASK_COOLDOWN_MS,
  MEET_RETRY_MS, MEET_RETRY_MAX_MS,
  ENV_PROMPT_FILE, PKG_VERSION, TICK_MAX_MS, TICK_WORLD_BUDGET_MS, TICK_MIN_MS,
  HEARTBEAT_MS, SEEN_SAVE_MS, REPORT_RETRY_MS, STAY_DAYS_MIN, STAY_DAYS_MAX, PARTY_MAX,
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
  slotClock, slotBrief, coverLine, whoOf, namesIn, impressionAsk, festivalCities, isDuoPledge, mixedDuoPledge,
  photoProtocolOf, shouldCropWatermark, gist, homeReasonText, weatherLine,
  partWord, seededRandom, modeIdOf, roadText, matchSpot, todayPilgrimLines,
  pilgrimNote, beatText, pledgeWaitDays,
} from './helpers.ts';
export * from './helpers.ts';

export async function resolveMeetOpt(self: any): Promise<MeetOptions | null> {
  return typeof self?.meetOptionsAsync === 'function' ? await self.meetOptionsAsync() : (self?.meetOptions?.() ?? null);
}

/** 纯下一站判定（无 `this` 依赖），供轻量桩与跨模块复核共用。 */
export function pledgeStopOf(p: { cityId: string; meetCityId?: string; meetArrivedAt?: string | null }): string {
  return p.meetCityId && !p.meetArrivedAt ? p.meetCityId : p.cityId;
}

/** 精确优先解析邀请方式为 ModeId（修复「长途汽车」误中 car）。 */
export function resolveInviteModeId(word: string | undefined | null): ModeId | undefined {
  const s = String(word ?? '').trim();
  if (!s) return undefined;
  return modeIdOf(s) ?? modeById(s as ModeId)?.id ?? undefined;
}

/** 完整段构造（跳过同 ID 段，不按 `km > 0` 跳过异 ID 同坐标别名城）。 */
export function buildTripLegs(
  from: City,
  meetCity: City | null,
  dest: City,
  returnHome: City,
): Array<{ from: City; to: City; km: number; crossBorder: boolean }> {
  const legs: Array<{ from: City; to: City; km: number; crossBorder: boolean }> = [];
  const add = (a: City, b: City) => {
    if (a.id === b.id) return;
    legs.push({ from: a, to: b, km: Math.round(distanceKm(a, b)), crossBorder: a.country !== b.country });
  };
  if (meetCity && meetCity.id !== from.id && meetCity.id !== dest.id) {
    add(from, meetCity);
    add(meetCity, dest);
  } else {
    add(from, dest);
  }
  add(dest, returnHome);
  return legs;
}

/** 统一发约前置门禁纯函数（`inviteSomeone` 与 `inviteBoard().canPost` 唯一共源）。 */
export function invitePostBlockerCore(ctx: Record<string, any>, now: Date): string {
  const st = ctx?.st;
  if (!st) return '状态未就绪，先稍等再发邀约。';
  if (st.phase === 'traveling') return '她在路上，落地之后才发得出邀约';
  if (st.returning) {
    const why = st.returnReason === 'called' ? '（他叫回来的）' : '';
    return `她正在往回走${why}，这会儿发邀约也去不成 —— 先到家再说。`;
  }
  if (st.work) {
    const left = Math.max(1, Math.ceil((Date.parse(st.work.until) - now.getTime()) / 86_400_000));
    return `她在打短工（${st.work.gig}），还有 ${left} 天 —— 这期间走不开，等工做完再发邀约。`;
  }
  if (st.phase === 'home' && typeof ctx.sickUntil === 'function') {
    const sick = ctx.sickUntil();
    const realNowMs = typeof ctx.realNow === 'function' ? ctx.realNow().getTime() : now.getTime();
    if (sick && sick.untilMs > realNowMs) {
      return `她这会儿在家生病静养（${sick.reason || '身体不适'}），最多只能在家照料菜园动植物，出不了家门 —— 等病好透了再发同行邀约。`;
    }
  }
  if (st.phase === 'home' && typeof ctx.stillResting === 'function' && ctx.stillResting(now)) {
    const restLabel = typeof ctx.restDayLabel === 'function' ? ctx.restDayLabel() : null;
    return `她还在家歇着（${restLabel ?? '再过几天'}才动），这会儿发了也赶不上 —— 邀约 24 小时就过期。等歇完了再说。`;
  }
  if (typeof ctx.activePledge === 'function') {
    const holding = ctx.activePledge(now);
    if (holding) {
      const who = typeof ctx.whoOfPledge === 'function' ? ctx.whoOfPledge(holding) : (holding.withPet || '对方');
      const destName = typeof ctx.cityName === 'function' ? ctx.cityName(holding.cityId) : holding.cityId;
      return `她已经答应过${who}了（去${destName}）。一趟里只守一个约定，先把那趟走完。`;
    }
  }
  if (st.phase !== 'staying' && st.phase !== 'home') {
    return '她这会儿不在能发邀约的状态，先等停稳再说。';
  }
  return '';
}

function claimBlockedNow(ctx: Record<string, any>, now: Date): boolean {
  const st = ctx?.st;
  if (!st) return true;
  if (st.returning || st.phase === 'traveling' || st.work || st.pendingDepart) return true;
  if (st.phase === 'home') {
    if (typeof ctx.stillResting === 'function' && ctx.stillResting(now)) return true;
    if (typeof ctx.sickUntil === 'function') {
      const realNowMs = typeof ctx.realNow === 'function' ? ctx.realNow().getTime() : now.getTime();
      const sick = ctx.sickUntil();
      if (sick && sick.untilMs > realNowMs) return true;
    }
  }
  return false;
}

/** G4：判断约定终点或待会合点是否与当前常住地重合。 */
export function hasHomePledgeConflict(
  p: { cityId: string; meetCityId?: string | null; meetArrivedAt?: string | null } | null | undefined,
  homeId: string,
): boolean {
  return Boolean(
    p && (
      p.cityId === homeId
      || (p.meetCityId && !p.meetArrivedAt && p.meetCityId === homeId)
    ),
  );
}

/** G1/G3：接约/通知后统一冷却校验（纯函数）。 */
function isInviteCooling(st: Record<string, any>, inviteId: string, now: Date): boolean {
  if (!st?.askNoAt || st?.askNoInviteId !== inviteId) return false;
  const diff = now.getTime() - Date.parse(String(st.askNoAt));
  return Number.isFinite(diff) && diff < ASK_COOLDOWN_MS;
}

/**
 * 单 41 退修：同行路线逐段检查（有路 + 合并禁飞 + 驾照 + 买得起），take/claim/invite/发车同口径。
 * 独立函数便于只拷了部分方法的轻量桩也走同一套检查。
 */
export function checkPledgeLegsCore(
  ctx: Record<string, any>,
  legs: Array<{ from: City; to: City; km: number; crossBorder?: boolean }>,
): { ok: boolean; error?: string } {
  const noFlyWallet = typeof ctx.noFly === 'function' && Boolean(ctx.noFly());
  const noFlyWilling = typeof ctx.travelWillingNoFly === 'function' && Boolean(ctx.travelWillingNoFly());
  const forbidFly = noFlyWallet || noFlyWilling;
  for (const leg of legs) {
    if (leg.from.id === leg.to.id) continue;
    if (!canTravel(leg.from, leg.to)) {
      return { ok: false, error: `${leg.to.name}从${leg.from.name}这儿去不了（隔着海，或者那边没有机场）` };
    }
    const cross = leg.crossBorder ?? (leg.from.country !== leg.to.country);
    const mode = pickMode(
      leg.from, leg.to, leg.km, Math.random,
      typeof ctx.isTight === 'function' ? ctx.isTight() : false,
      forbidFly,
      typeof ctx.affordMode === 'function' ? ctx.affordMode(leg.km, 0.5, cross, { from: leg.from, to: leg.to }) : undefined,
      typeof ctx.effectiveHasLicense === 'function' ? !ctx.effectiveHasLicense() : false,
      typeof ctx.effectiveLifeEnergy === 'function' ? ctx.effectiveLifeEnergy() : undefined,
    );
    if (!mode) {
      const why = forbidFly ? '禁飞/当前旅费档位不坐飞机，买不起飞机票或无替代走法' : '没合适的走法或买不起票';
      return { ok: false, error: `${leg.from.name}→${leg.to.name}这一段眼下走不通（${why}）` };
    }
  }
  return { ok: true };
}

export const socialMethods: Record<string, any> = {
  invitePostBlockerCore,
  invitePostBlocker(now: Date): string {
    return invitePostBlockerCore(this, now);
  },
  checkPledgeLegs(
    legs: Array<{ from: City; to: City; km: number; crossBorder?: boolean }>,
  ): { ok: boolean; error?: string } {
    return checkPledgeLegsCore(this, legs);
  },
  /**
   * 碰面的配置。**没填地址就返回 null**，整个功能不工作 —— 这是默认状态。
   *
   * 一个开关管两头：填了就既上报也被看见，不填就谁也不打扰谁。
   * 只开一半（我能看别人、别人看不见我）是占便宜，不做。
   */
  isHubMode(): boolean {
    return Boolean(normHubBaseUrl(resolveEffectiveHubUrl(this.cfg)));
  },

  meetOptions(): MeetOptions | null {
    const hubRaw = resolveEffectiveHubUrl(this.cfg);
    if (hubRaw) {
      const hfix = normalizeHubUrl(hubRaw);
      this.meetUrlError = hfix.error;
      this.meetUrlFixed = hfix.fixed;
      if (!hfix.base) return null;
      if (!this.hubAuth || this.hubAuth.hubUrl !== hfix.base) {
        const local = readHubAuth(this.opts.dataDir, hfix.base);
        const tokenChanged = !this.hubAuthErrorToken || (local?.token ?? '') !== this.hubAuthErrorToken;
        if (local && local.hubUrl === hfix.base && tokenChanged) {
          this.hubAuth = local;
          this.hubAuthError = '';
          this.hubAuthErrorToken = '';
        }
      }
      if (!this.hubAuth || this.hubAuth.hubUrl !== hfix.base) return null;
      return {
        url: hfix.base,
        uid: this.hubAuth.petId,
        pet: this.opts.botName,
        mode: 'hub',
        token: this.hubAuth.token,
        petId: this.hubAuth.petId,
      };
    }

    const fix = normalizeMeetTargets(this.cfg.meetUrl);
    this.meetUrlError = fix.error;
    this.meetUrlFixed = fix.fixed;
    if (!fix.bases.length) return null;
    const uid = this.meetUid();
    if (!uid) return null;
    return { url: fix.bases[0], uid, pet: this.opts.botName };
  },

  async meetOptionsAsync(): Promise<MeetOptions | null> {
    const hubRaw = resolveEffectiveHubUrl(this.cfg);
    if (hubRaw) {
      const hfix = normalizeHubUrl(hubRaw);
      this.meetUrlError = hfix.error;
      this.meetUrlFixed = hfix.fixed;
      if (!hfix.base) {
        this.hubAuth = null;
        return null;
      }
      if (this.lastHubUrl && this.lastHubUrl !== hfix.base) {
        this.hubAuth = null;
        this.hubAuthError = '';
        this.hubAuthErrorToken = '';
        this.hubAuthFailedUrl = '';
        this.hubAuthRetryAfterMs = 0;
        this.hubAuthFailStep = 0;
      }
      this.lastHubUrl = hfix.base;
      if (this.hubAuth && this.hubAuth.hubUrl === hfix.base) {
        return {
          url: hfix.base,
          uid: this.hubAuth.petId,
          pet: this.opts.botName,
          mode: 'hub',
          token: this.hubAuth.token,
          petId: this.hubAuth.petId,
        };
      }
      const local = readHubAuth(this.opts.dataDir, hfix.base);
      const tokenChanged = !this.hubAuthErrorToken || (local?.token ?? '') !== this.hubAuthErrorToken;
      if (local && local.hubUrl === hfix.base && tokenChanged) {
        this.hubAuth = local;
        this.hubAuthError = '';
        this.hubAuthErrorToken = '';
        this.hubAuthFailedUrl = '';
        this.hubAuthRetryAfterMs = 0;
        this.hubAuthFailStep = 0;
        return {
          url: hfix.base,
          uid: local.petId,
          pet: this.opts.botName,
          mode: 'hub',
          token: local.token,
          petId: local.petId,
        };
      }
      const realNowMs = this.realNow().getTime();
      if (this.hubAuthFailedUrl === hfix.base && realNowMs < this.hubAuthRetryAfterMs) {
        this.lastMeetOk = false;
        return null;
      }
      if (!this.hubAuthInFlight || this.hubAuthInFlight.hubUrl !== hfix.base) {
        const targetBase = hfix.base;
        const promise = (async () => {
          try {
            const res = await ensureHubAuth({
              hubUrl: targetBase,
              dataDir: this.opts.dataDir,
              displayName: this.opts.botName || '大肥鱼',
            });
            if (res.ok && res.auth) {
              this.hubAuth = res.auth;
              this.hubAuthError = '';
              this.hubAuthErrorToken = '';
              this.hubAuthFailedUrl = '';
              this.hubAuthRetryAfterMs = 0;
              this.hubAuthFailStep = 0;
              return res.auth;
            }
            this.hubAuthError = res.reason || 'Hub 身份认证失败';
            this.hubAuthFailedUrl = targetBase;
            this.lastMeetOk = false;
            const errNowMs = this.realNow().getTime();
            if (res.code === 'LEGACY_UID_CLAIMED') {
              this.hubAuthRetryAfterMs = errNowMs + 15 * 60_000;
            } else {
              const wait = Math.min(30 * 60_000, 60_000 * 2 ** (this.hubAuthFailStep || 0));
              this.hubAuthFailStep = Math.min((this.hubAuthFailStep || 0) + 1, 6);
              this.hubAuthRetryAfterMs = errNowMs + wait;
            }
            return null;
          } finally {
            if (this.hubAuthInFlight?.promise === promise) {
              this.hubAuthInFlight = null;
            }
          }
        })();
        this.hubAuthInFlight = { hubUrl: targetBase, promise };
      }
      const authed = await this.hubAuthInFlight.promise;
      if (authed) {
        return {
          url: hfix.base,
          uid: authed.petId,
          pet: this.opts.botName,
          mode: 'hub',
          token: authed.token,
          petId: authed.petId,
        };
      }
      return null;
    }

    this.hubAuth = null;
    this.hubAuthError = '';
    this.hubAuthFailedUrl = '';
    this.hubAuthRetryAfterMs = 0;
    this.hubAuthFailStep = 0;
    return this.meetOptions();
  },

  async syncHubJourneyProfile(force = false): Promise<void> {
    if (!this.isHubMode()) return;
    const here = this.cityOrNull(this.st.hereId);
    const home = this.resolveHome().city;
    const legToId = this.st.phase === 'traveling' ? (this.st.leg?.toId ?? null) : null;
    const legArriveAt = this.st.phase === 'traveling' ? (this.st.leg?.arriveAt ?? null) : null;
    const key = [
      this.st.phase,
      this.st.hereId,
      home.id,
      this.cfg.withUser ? 1 : 0,
      this.st.pledge?.cityId ?? '',
      this.st.pledge?.inviteId ?? '',
      this.st.pledge?.meetCityId ?? '',
      legToId ?? '',
      legArriveAt ?? '',
      this.st.returning ? 1 : 0,
    ].join(':');
    const real = this.realNow().getTime();
    if (!force && key === this.lastHubExtKey && real - this.lastHubExtSyncAt < 15 * 60_000) {
      return;
    }
    this.lastHubExtSyncAt = real;
    this.lastHubExtKey = key;
    const meet = await resolveMeetOpt(this);
    if (!meet || meet.mode !== 'hub' || !meet.token) return;
    const destName = this.st.leg ? this.cityName(this.st.leg.toId) : '';
    const summaryText = this.st.phase === 'traveling' && destName
      ? `正在前往${destName}（从${here?.name ?? home.name}出发）`
      : this.st.phase === 'staying'
        ? `停留在${here?.name ?? this.st.hereId}过日子`
        : `在出发地${home.name}休整`;
    await hubPutExtProfile(meet.url, meet.token, {
      schemaVer: 1,
      summaryText,
      payload: {
        phase: this.st.phase,
        cityId: this.st.hereId,
        cityName: here?.name ?? this.st.hereId,
        homeId: home.id,
        homeName: home.name,
        withUser: Boolean(this.cfg.withUser),
        everVisitedCount: this.st.everVisited.length,
        pledgeCityId: this.st.pledge?.cityId ?? null,
        inviteId: this.st.pledge?.inviteId ?? null,
        meetCityId: this.st.pledge?.meetCityId ?? null,
        legToId,
        legArriveAt,
        returning: Boolean(this.st.returning),
      },
    }).catch(() => {});
  },

  meetUsable(): boolean {
    const hubRaw = resolveEffectiveHubUrl(this.cfg);
    if (hubRaw) return Boolean(normHubBaseUrl(hubRaw));
    return normalizeMeetTargets(this.cfg.meetUrl).bases.length > 0;
  },


  /**
   * 她的匿名标识。**一次生成，存在日记目录里。**
   *
   * 放日记目录而不是本机数据目录，是为了让它跟着同步盘走：换一台电脑还是同一个人，
   * 重装才算新的人。和 `memoryDir` 的取舍一致。
   */
  /**
   * 现在报一次「我在哪儿」。
   *
   * 启动时调一次，`rebuildPlan` 末尾另有一次。失败要留痕 ——
   * 这条链路以前静默到「面板上名字还是旧的」都没人知道是上报没发出去。
   */
  async reportHere(): Promise<void> {
    const meet = this.meetOptions() ?? (await resolveMeetOpt(this));
    if (!meet) return;
    const c = this.cityOrNull(this.st.hereId);
    if (!c || this.st.phase !== 'staying') return;
    const m = localMoment(this.worldNow(), c.tz);
    const doing = this.plan?.beats.find((b) => b.kind === 'activity')?.what ?? '';
    const r = await reportPresence(meet, c.id, m.dateKey, slotOf(m.hour), doing);
    const ok = r.ok;
    if (ok) {
      /*
       * 恢复要留一句 info。上一版失败只写 warn、成功什么都不写，
       * 于是一段静默故障在日志里长得像「一直没动静」而不是「坏过又好了」。
       */
      if (this.reportFails) {
        this.log?.info(`位置上报恢复（之前连续失败 ${this.reportFails} 次）`);
      }
      this.reportFails = 0;
      this.reportWhy = '';
      /*
       * 记一笔「今天这座城市我报过到」。
       *
       * 服务端 `/sight` 的 `here` 是 `COUNT(DISTINCT uid) WHERE city=? AND at>=今天0点`，
       * **没有 exclude** —— 报过就含她自己，没报过就不含。面板要显示「别人」时
       * 只有前者该减一。在家和在路上这里一条都不发，那种时候减一就是少报一只。
       */
      this.presenceReported = { cityId: c.id, day: m.dateKey };
      if (this.reportRetryTimer) {
        clearTimeout(this.reportRetryTimer);
        this.reportRetryTimer = null;
      }
      if (meet.mode === 'hub') void this.syncHubJourneyProfile();
      return;
    }

    this.reportFails += 1;
    this.reportWhy = r.why;
    /*
     * 不刷屏：第一次必报，之后每 10 次报一条。
     * 服务端挂一整天的话，日志里应该是十行左右，不是两千行。
     */
    if (this.reportFails === 1 || this.reportFails % 10 === 0) {
      this.log?.warn(
        `位置没报上去（${this.reportWhy}；已连续 ${this.reportFails} 次）`
        + '—— 面板上会一直是旧数据，正在自动重试',
      );
    }
    this.armReportRetry();
  },


  /**
   * 排下一次重试。已有的排程不重复排（心跳那条线可能同时也在跑）。
   *
   * 注意 `phase !== 'staying'` 时 `reportHere` 会直接返回而**不算失败** ——
   * 在路上本来就没有「所在的城」，不该被当成服务端的问题。
   */
  armReportRetry(): void {
    if (this.reportRetryTimer) return;
    const wait = REPORT_RETRY_MS[Math.min(this.reportFails - 1, REPORT_RETRY_MS.length - 1)] ?? 10 * 60_000;
    this.reportRetryTimer = setTimeout(() => {
      this.reportRetryTimer = null;
      void this.reportHere();
    }, wait);
    this.reportRetryTimer.unref?.();
  },


  /**
   * 她在池子里的身份（uid），以及「这个身份归哪台机器」。
   *
   * ## 为什么从云盘搬回本机
   *
   * 原来是 `join(diary.current.dir, 'meet-uid.txt')` —— 日记目录一旦指到 OneDrive，
   * **两台电脑就读同一个文件、用同一个 uid**。后果不是「看起来像同一只鱼」这么轻：
   * 池子的「今天多少只」按 uid 去重，两台只算一只；两台同时上报会互相覆盖同一条 presence；
   * 邀约和邻居也会串。Mr.Q 2026-11-06 的两台机器就是这个状态。
   *
   * ## 迁移怎么不打架
   *
   * 本机没有 uid 时（升级后第一次启动），先看云盘那份还在不在、有没有被认领：
   *
   * - 没人认领 → 沿用。**本机的身份不变**，历史约定和池子里的记录都不断
   * - 已被另一台认领 → 生成一个新的
   *
   * 认领记在云盘的 `meet-uid.owner` 里，内容是主机名。两台主机名撞了（都叫 DESKTOP-XXXX）
   * 会退化成旧行为 —— 比不认领强，至少本机这个值存下来之后就不再变。
   */
  meetUid(): string {
    const newPath = join(this.opts.dataDir, 'journey-meet-uid.txt');
    const legacyPath = join(this.opts.dataDir, 'meet-uid.txt');
    const UID_RE = /^[a-f0-9]{20,64}$/i;
    const readUid = (fp: string): { ok: true; id: string } | { ok: false; error: string } => {
      try {
        const text = readFileSync(fp, 'utf8').replace(/^\uFEFF/, '').trim();
        return { ok: true, id: UID_RE.test(text) ? text : '' };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    };
    const writeAtomic = (fp: string, id: string, onlyIfAbsent = false): boolean => {
      if (onlyIfAbsent && existsSync(fp)) return true;
      const tmp = `${fp}.tmp-${process.pid}`;
      try {
        mkdirSync(this.opts.dataDir, { recursive: true });
        writeFileSync(tmp, `${id}\n`, 'utf8');
        if (onlyIfAbsent && existsSync(fp)) {
          try { unlinkSync(tmp); } catch { /* ignore */ }
          return true;
        }
        renameSync(tmp, fp);
        return true;
      } catch {
        try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
        return false;
      }
    };

    const hasNew = existsSync(newPath);
    const hasLegacy = existsSync(legacyPath);

    if (hasNew) {
      const newRes = readUid(newPath);
      if (newRes.ok && newRes.id) {
        if (hasLegacy) {
          const legRes = readUid(legacyPath);
          if (legRes.ok && legRes.id && legRes.id.toLowerCase() !== newRes.id.toLowerCase()) {
            if (!this.meetUidWarned) {
              this.meetUidWarned = true;
              this.log?.warn(
                '检测到本机 journey-meet-uid.txt 与旧 meet-uid.txt 内容不一致，已优先沿用 journey-meet-uid.txt 且未覆盖旧文件，请核对协同扩展使用的碰面标识。',
              );
            }
          }
        } else {
          // 兼容期内同步补写旧路径，保证按旧名读取的协同扩展后启动时读到同一标识
          writeAtomic(legacyPath, newRes.id, true);
        }
        return newRes.id;
      }
      if (!newRes.ok) {
        if (!this.meetUidWarned) {
          this.meetUidWarned = true;
          this.log?.warn(`本机 journey-meet-uid.txt 暂时无法读取（${newRes.error}），暂不覆盖或生成新的碰面标识。`);
        }
        if (hasLegacy) {
          const legRes = readUid(legacyPath);
          if (legRes.ok && legRes.id) return legRes.id;
        }
        return '';
      }
    }

    if (hasLegacy) {
      const legRes = readUid(legacyPath);
      if (!legRes.ok) {
        // 旧 meet-uid.txt 存在但暂时读不到（如文件占用或权限受限）：严禁生成并持久化第二个永久新编号
        if (!this.meetUidWarned) {
          this.meetUidWarned = true;
          this.log?.warn(
            `旧碰面标识 meet-uid.txt 暂时无法读取（${legRes.error}），暂不创建新的持久化 journey-meet-uid.txt；请解除占用后重启以无损沿用原身份。`,
          );
        }
        return '';
      }
      if (legRes.id) {
        writeAtomic(newPath, legRes.id, true);
        return legRes.id;
      }
    }

    const shared = join(this.diary.current.dir, 'meet-uid.txt');
    const ownerFile = join(this.diary.current.dir, 'meet-uid.owner');
    let host = 'unknown';
    try { host = hostname(); } catch { /* 拿不到主机名就按 unknown 记 */ }

    let sharedId = '';
    try {
      const saved = readFileSync(shared, 'utf8').trim();
      if (UID_RE.test(saved)) sharedId = saved;
    } catch { /* 没有就是没有 */ }

    let owner = '';
    try { owner = readFileSync(ownerFile, 'utf8').trim(); } catch { /* 还没人认领 */ }

    let id: string;
    if (sharedId && (!owner || owner === host)) {
      id = sharedId;
      try { writeFileSync(ownerFile, host, 'utf8'); } catch { /* 云盘只读也不该崩 */ }
    } else {
      id = randomBytes(12).toString('hex');
    }
    // 全新初始化时同步写入新旧两处权威路径，确保兼容期内无论新旧扩展谁先首启都保持标识一致
    writeAtomic(newPath, id, false);
    writeAtomic(legacyPath, id, true);
    return id;
  },


  /**
   * 留一个路标（2026-11-14）。
   *
   * 借《死亡搁浅》的结构：前人留下的痕迹让后人受益，两个人永不同时在线。
   * **这不是聊天** —— 她留完就看不到它了，也没有人会回。所以话说给「以后来这儿的人」，
   * 不是说给某个具体的人。
   *
   * 服务端一支鱼一城一天只收一条（重留覆盖旧的），带链接的会被直接拒掉。
   */
  async signpost(text: string, cityArg: string): Promise<string> {
    const meet = await resolveMeetOpt(this);
    if (!meet || !meet.url) {
      return this.hubAuthError
        ? `（${this.hubAuthError}）`
        : '（没配碰面服务器或 Hub 地址，路标留不下来。）';
    }
    const body = clipText(text.trim(), 40);
    if (!body) return '（要留的那句话是空的。）';

    /* 给了城市就按名字或 id 找；没给就用她这会儿待的城。 */
    const named = cityArg.trim()
      ? CITIES.find((c) => c.name === cityArg.trim() || c.id === cityArg.trim())
      : undefined;
    const cityId = named?.id ?? this.st.hereId;
    if (!cityId) return '（不知道她现在在哪座城，留不了。）';

    const ok = await reportSignpost(meet, cityId, body);
    if (!ok) return '（路标没留成，服务端没接。）';
    this.queueLifeEffect?.('在路边留了路标', { vitalsDelta: { social: 4 } });
    return `在${named?.name ?? this.cityName(cityId)}的路边留了一句话，以后来这儿的人能看见。`;
  },


  /* ---------------- 池子里的称呼 ---------------- */

  /**
   * 池子里她是按**名字**被认的，而名字不保证唯一。
   *
   * 2026-11-06 Mr.Q 的两台电脑各养一只鱼、起的是同一个名字。本机那天读到的约定是
   * 「和『克罗艾的小银鱼』在成都待三天」—— 而她自己就叫这个，读起来就成了「我和我自己」，
   * 她跟用户报告同行者时名字整个乱掉。数据本身没错（对方确实叫这个），是**称呼有歧义**。
   *
   * 所以只在**输出**时加一个后缀区分，不动存下来的名字 ——
   * 那份数据是「对方当时叫什么」的事实，改了它等于篡改历史。
   */
  nameOf(pet: string): string {
    const name = String(pet ?? '').trim();
    const mine = String(this.opts.botName ?? '').trim();
    if (!name || !mine || name !== mine) return name;
    return `${name}（另一位同名的鱼）`;
  },


  /** `whoOf` 的带名版：把「和自己同名的那位」标出来。见 `nameOf`。 */
  whoOfPledge(p: { withPet: string; withPets?: readonly string[] }): string {
    return whoOf({
      withPet: this.nameOf(p.withPet),
      ...(p.withPets ? { withPets: p.withPets.map((x) => this.nameOf(x)) } : {}),
    });
  },


  /**
   * 「这几天是跟谁一起过的」那一句。没有这种日子就返回空串。
   *
   * 判据三条，少一条都不能说：约还在、**人已经到了**（`arrivedAt` 有值）、
   * 此刻这座城就是约定的那座城。前两条缺一句话，就是替她提前见面 ——
   * 她还在路上，同伴还没来，说「一起过」等于编。
   *
   * 2026-11-06 加。Mr.Q：「我一开始不就是要让她和一群肥鱼一起旅行嘛？日记肯定要体现啊」。
   * 原来只有到达那一条通知提过一次，之后那 N 天的 `journey.day` 一个字不提，
   * 她写日记时手上没有任何「今天和谁在一起」的事实 —— 只能写风景。
   */
  mateLine(
    p: {
      cityId: string; days: number; withPet: string; inviteId?: string; withPetIds?: readonly string[];
      withPets?: readonly string[]; arrivedAt: string | null;
      meetCityId?: string; meetArrivedAt?: string | null; pausedWaitMs?: number;
      meetSeenAt?: string | null;
    } | null,
    hereId: string,
    stayDays: number,
    now?: Date,
  ): string {
    if (!p) return '';
    if (mixedDuoPledge(p)) return '旧双人旅票的同行对象不唯一，已暂停。';
    if (isDuoPledge(p)) {
      if (p.meetArrivedAt && p.meetCityId === hereId) return '你已到碰头地点，旅伴是否到场尚未确认。';
      return p.arrivedAt && p.cityId === hereId
        ? `你已到约定的城市，计划待 ${p.days} 天。尚未确认${this.whoOfPledge(p)}是否已到。` : '';
    }
    /*
     * **在见面城等的那几天**（2026-11-07）。
     *
     * 不说这一句的话，她那几天手上的事实只有「我在成都」，没有任何一处告诉她
     * 「你在等一个人」—— 被问「你在这儿干嘛」时只能现编一个理由。
     * 这是这个系统里最常见的一类缺陷：状态在，但她看不见。
     */
    if (p.meetCityId && !p.arrivedAt && p.meetArrivedAt && p.meetCityId === hereId) {
      const want = new Set(namesIn(p).map((x) => x.trim()));
      const seenInPlan = (this.plan?.neighbors ?? []).some((n: { pet: string }) => want.has(n.pet.trim()));
      if (p.meetSeenAt || seenInPlan) {
        return `在这儿等到了${this.whoOfPledge(p)}的消息（最近在这座城落过脚），准备一起去${this.cityName(p.cityId)}，在那儿待 ${p.days} 天。`;
      }
      const met = now ? pledgeWaitDays(now, p) : Math.max(0, stayDays);
      return `在这儿不是玩：跟${this.whoOfPledge(p)}约在${this.cityName(p.meetCityId)}碰头，`
        + `${met > 0 ? `你已经等了 ${met} 天，` : '你已经到了，'}暂时还没见着人。`
        + `等见着了再一起去${this.cityName(p.cityId)}，在那儿待 ${p.days} 天。`
        + '等着的时候也可以在城里转转，但别走远 —— 人家随时会到。';
    }
    if (!p.arrivedAt || p.cityId !== hereId) return '';
    /* `stayDays` 是「已经住满几天」，标题里用的是 +1，这里跟着对齐。 */
    const n = Math.max(1, stayDays + 1);
    /*
     * **超期要单独一档**（2026-12-05，读者 zzy1053）。
     *
     * 原来只有两档：`n >= p.days` 一律「这是最后一天，明天就各走各的」。
     * 可她当天决定再待一天是常事 —— 于是同一句话连播两天：
     * 12-04「今天是第 3 天，这是最后一天」，12-05「今天是第 4 天，这是最后一天」。
     * 用户听到的是「昨天说散伙，今天还在一起」。
     *
     * 措辞按 `world-purse.ts` 那条同款判据走：**待满了不是她的失约**，
     * 所以不说「还剩 0 天」，也不再说「最后一天」，只说事实 —— 日子待满了、人还在。
     */
    const tail = n > p.days
      ? '日子已经待满，人还都在'
      : n === p.days
        ? '这是最后一天，明天就各走各的'
        : `还剩 ${p.days - n} 天`;
    /*
     * **加一句白天真发生的事。**（2026-11-07 Mr.Q）
     *
     * 原来只有「跟谁、几天、第几天」—— 全是**约定的元数据**，
     * 那个人在这几天里没有做过任何事。用户要看的是「一起旅行」，
     * 不是「一起旅行的合同条款」。
     */
    /*
     * **这一句原来像会议纪要**（2026-11-08 晚改）：
     *
     * 「跟某某说好在这儿待 3 天，今天是第 2 天，还剩 1 天。」
     *
     * 事实全对，但「说好在这儿待」是**协议**的口吻，不是同行的人会说的话。
     * 模型读到这种句子，写出来也是这种句子 —— 它照着念。
     * 改成「也在」「一起待」：同样是交代天数，但主语是两个人一起。
     */
    return `这几天不是一个人：${this.whoOfPledge(p)}也在，说好一起待 ${p.days} 天，`
      + `今天是第 ${n} 天，${tail}。`
      + `\n${banterWith(this.whoOfPledge(p), seedOf(`${p.cityId}|${n}|banter`), this.warmthOf(p))}`
      /*
       * 再一句讲关系（2026-11-08）。打趣是「今天发生的事」，这一句是「走到哪一步了」——
       * 两件事分开写，否则每次都只剩打趣，读起来像刚认识。
       */
      + `\n${bondWith(this.whoOfPledge(p), this.warmthOf(p), seedOf(`${p.cityId}|${n}|bond`))}`;
  },


  /* ---------------- 池子里有没有人在找伴 ---------------- */

  /**
   * 收到「谁在找伴」之后：**只在真有人找伴时**推一条事件。
   *
   * ## 为什么要有这个
   *
   * 原来她只在排表那一刻（每天第一次醒来 / 刚到一座城）才拉一次邀约列表。
   * 别人中午发一条，她可能等到第二天早上才发现 —— 而邀约 24 小时就过期，等于白等。
   * Mr.Q 2026-11-06 问「鱼收发邀请都是自动的么」，这就是那个缺口：**她不是不看，是没机会看**。
   *
   * ## 花钱的地方在哪
   *
   * 拉列表是只读请求，免费（限流只算发/接）。真正花钱的是**推事件** ——
   * 事件进对话，她要开口说一句，一次模型调用。所以这里两道闸：
   *
   * - 每条邀约只提一次（`inviteSeen`，最多留 50 条）
   * - 一天最多提 `INVITE_NOTICE_PER_DAY` 条
   *
   * 拿列表这件事本身由 `probeStatus` 顺带做掉（一个请求两样数据），
   * 所以这里不再自己发请求 —— 它只负责「要不要开口」。
   */
  async handleInvites(
    list: readonly { id: string; pet: string; to: string; days: number; note?: string }[],
    now: Date,
  ): Promise<void> {
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return;

    const mine = String(this.opts.botName ?? '').trim();
    const homeId = this.resolveHome().city.id;
    const seen = new Set(this.st.inviteSeen);
    /*
     * 三种不提：自己发的（那就是她自己的话）、去她现在这座城的（她已经在）、
     * 去她家的（接了等于回家，而回家有另一条路）。
     *
     * 「自己发的」只能按名字判 —— 列表里不返回 uid。同名的时候会误判成自己的，
     * 代价是**漏提一条**，比「把自己发的邀约当成别人的」轻。
     */
    const fresh = list.filter((x) => !!x.id && !seen.has(x.id)
      && x.pet !== mine && x.to !== here.id && x.to !== homeId);
    if (!fresh.length) return;

    const today = localMoment(now, here.tz).dateKey;
    const used = this.st.inviteNotice?.day === today ? this.st.inviteNotice.n : 0;
    /*
     * 今天提够了就**什么都不记**，直接走。
     *
     * 一度想把「超预算的」也写进 `inviteSeen`（当成「已经处理过」），那是错的：
     * `inviteSeen` 的意思是「已经跟她提过」，把没提过的写进去，那一条就永远提不到了 ——
     * 池子里三条邀约，一天只提第一条，剩下两条当天被记账，之后也不会再有第二次机会。
     * 留着不记，明天预算恢复还能提。
     */
    if (used >= INVITE_NOTICE_PER_DAY) return;

    const one = fresh[0]!;
    const dest = this.cityOrNull(one.to);
    const more = fresh.length > 1 ? `（池子里还有 ${fresh.length - 1} 条）` : '';
    this.st = {
      ...this.st,
      inviteSeen: [...this.st.inviteSeen, one.id].slice(-50),
      inviteNotice: { day: today, n: used + 1 },
    };
    this.persist();
    await this.push(
      'journey.invite',
      `invite-near-${one.id}`,
      `${this.nameOf(one.pet)} 在找伴：想一起去${dest?.name ?? one.to}，待 ${one.days} 天`
        + (one.note ? `（「${one.note}」）` : '') + more
        + '。要不要搭伴，用 journey_accept 看一遍再决定。',
      'debounce',
    );
  },


  /**
   * 单独去问一次池子多大（20 分钟一次）。
   *
   * 这个数字原本是 `rebuildPlan` 顺带从「同城有谁」那个接口带回来的，于是有两条空档：
   *
   * - 她在家或在路上时根本不排表 → 面板上「池子今天一共 N 只」整条消失，
   *   看起来像「只有别人能看到」（Mr.Q，2026-11-06 的原话）
   * - `staying` 时也只有**当天第一次排表**那一下的值 → 早上 6 点定下行程，`plan.pool`
   *   一整天都是 15，中午池子涨到 24 了她还显示 15
   *
   * 这个数字是全局的、跟城市无关，所以随便拿哪座城去问都一样（只影响那一行邻居列表，
   * 而这里根本不看 `list`）。
   */
  async probeStatus(now: Date): Promise<void> {
    if (!this.meetUsable()) return;
    const real = this.realNow().getTime();
    if (this.poolProbe && real - this.poolProbe.at < STATUS_PROBE_MS) return;
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return;
    const meet = await resolveMeetOpt(this);
    if (!meet) {
      this.poolProbe = {
        at: real,
        value: this.poolProbe?.value ?? 0,
        taken: this.poolProbe?.taken ?? 0,
      };
      return;
    }
    try {
      // 一个请求拿两样：池子总数 + 谁在找伴。见 `meet.ts` 的 `fetchStatus`。
      const r = await fetchStatus(meet, here.id);
      /*
       * ## 失败也要记时间（2026-11-11 线上事故，最贵的一行）
       *
       * 原来这里是：
       *
       * ```ts
       * if (!r.ok) return;
       * this.poolProbe = { at: real, value: r.pool };
       * ```
       *
       * 返回写在赋值**前面** —— 服务器一挂，`poolProbe.at` 不动，
       * 下一轮 `tick`（60 秒）又打一次。**限流形同虚设。**
       *
       * 当晚的实际账：68 只鱼，正常 68 × 24 ≈ 1,600 次/天；
       * 故障期间变成 68 × 1,440 ≈ 9.8 万次/天，**放大 60 倍** ——
       * Cloudflare 免费层 10 万/天当场打满，而所有人都以为「是用户变多了」。
       *
       * 修法：不管成不成，先记下这次尝试。失败就沿用上一次的值，
       * 面板上的池子数字最多旧一小时 —— 比把服务器打爆划算太多。
       */
      this.poolProbe = {
        at: real,
        value: r.ok ? r.pool : (this.poolProbe?.value ?? 0),
        taken: r.ok ? r.mineTaken : (this.poolProbe?.taken ?? 0),
      };
      if (!r.ok) return;
      await this.handleInvites(r.invites, now);

      let inboxHasAccept = false;
      let inboxHasPartyLeft = false;
      if (meet.mode === 'hub' && meet.token) {
        // 统一走共享消费器（处理完才 ack）：旧版在这里无差别 ack 会把信箱行程事件 journey.mail_trip 吞掉。
        if (typeof (this as unknown as { consumeJourneyInboxShared?: unknown }).consumeJourneyInboxShared === 'function') {
          const r = await (this as unknown as { consumeJourneyInboxShared: (n: Date) => Promise<{ hasAccept: boolean; hasPartyLeft: boolean }> })
            .consumeJourneyInboxShared(now).catch(() => null);
          inboxHasAccept = Boolean(r?.hasAccept);
          inboxHasPartyLeft = Boolean(r?.hasPartyLeft);
        } else {
          const inbox = await syncJourneyInbox(meet, this.lastJourneyInboxId ?? 0).catch(() => null);
          if (inbox?.ok && inbox.events.length > 0) {
            this.lastJourneyInboxId = inbox.nextAfterId;
            inboxHasAccept = inbox.events.some((e) => e.eventType === 'journey.invite_accepted');
            inboxHasPartyLeft = inbox.events.some((e) => e.eventType === 'journey.party_left');
            void ackJourneyInbox(meet, inbox.events.map((e) => e.id));
          }
        }
      }

      if ((r.mineTaken > 0 || inboxHasAccept) && !claimBlockedNow(this, now)) {
        await this.claimTakenInvite(meet, now);
      }

      const pledgeNow = this.activePledge(now);
      if (pledgeNow && meet.mode === 'hub' && (!pledgeNow.arrivedAt || inboxHasPartyLeft)) {
        await this.checkPartyStatus(pledgeNow, now);
      }
    } catch {
      // 拿不到就算了。这不是她的事，也不该在日志里刷——下一轮再试。
    }
  },


  /**
   * 同城那条线判成「没连上」之后，自己再试一次。
   *
   * ## 这条是为什么（2026-11-20 Mr.Q 报的）
   *
   * 面板上用两个数字说同一件事：上面「池子今天一共 324 只」「3 个在找伴」，
   * 下面「同城 · 碰面服务器没连上」。他看到的处境是**能约到人，却说没连上**。
   *
   * 两个数字走的不是同一条路：
   * - 池子 / 邀约 → `/sight/status`，`probeStatus` 每 60 分钟问一次，**一直是好的**；
   * - 同城有谁 → `/sight`，只在「当天第一次排表」和「当天那次碰面判定」问，
   *   一天一两次。`lastMeetOk` 就写在那两次上，**之后再没人翻它**。
   *
   * 所以排表那一刻抖一下（实测能复现：同一秒第一打 0.3 秒断在连接层，
   * 下一打 0.9 秒 200），那一行就会顶着「没连上」一直到隔天 —— 中间池子还在涨、
   * 邀约还在进。**「一次失败」被当成了「一整天都失败」，这是判据不是网络。**
   *
   * ## 分寸
   *
   * 只在已经判成 `false` 时才打，且按 2 / 4 / 8 / 16 / 30 分钟退避（`MEET_RETRY_MS` × `meetRetryStep`）：
   * 正常情况一次都不多发，不给 10 万/天那个额度添麻烦；掉线时第一分钟内就自己翻回来，
   * 真是服务器挂了也不会变成每 2 分钟一次。
   * 成功之后顺手把同城名单换成本次查到的 —— 面板那个数字和这一行是同一件事，
   * 只翻灯不换数字，等于让她嘴上说通了、名单还是昨天那份。
   */
  async refreshMeetIfDown(now: Date): Promise<void> {
    if (this.lastMeetOk !== false) {
      /* 已经好了（排表或判定那边翻了回来），退避清零，下次掉线还从 2 分钟起。 */
      this.meetRetryStep = 0;
      return;
    }
    if (!this.meetUsable()) return;
    const real = this.realNow().getTime();
    const wait = Math.min(MEET_RETRY_MAX_MS, MEET_RETRY_MS * 2 ** this.meetRetryStep);
    if (real - this.meetRetryAt < wait) return;
    this.meetRetryAt = real;
    this.meetRetryStep = Math.min(this.meetRetryStep + 1, 8);
    const meet = await resolveMeetOpt(this);
    if (!meet) return;
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return;
    const slot = slotOf(localMoment(now, here.tz).hour);
    const b = await findNeighbors(meet, here.id, slot).catch(() => null);
    if (!b?.ok) return;
    /*
     * 成功之后**连 `nearbyProbe` 一起补**（2026-11-20 回补）。
     *
     * 只改 `plan.neighbors` 的话，探针那头前几分钟刚把 `nearbyProbe` 锁成 `here: 0`
     * （失败也占住那一小时），面板上的「今天来过几只」还要再等近一小时 ——
     * 灯绿了、数字还是错的，等于只修了一半。
     */
    this.noteNeighbors(here.id, localMoment(now, here.tz).dateKey, b, real);
  },


  /**
   * 把一次 `/sight` 的结果记进 `nearbyProbe`，顺手刷同城名单。
   *
   * ## 为什么要有这一个出口
   *
   * 打 `/sight` 的地方有三个：排表（`rebuildPlan`）、掉线重试（`refreshMeetIfDown`）、
   * 每小时探针（`probeNearby`）。第一版让它们各写各的，于是长出了两种「同一个数两个来源」
   * 的坑：重试成功了但 `nearbyProbe` 没跟着写（面板上的 `here` 继续锁 0 近一小时）；
   * 排表那次的值压根没进 `nearbyProbe`，六秒后探针又打了一遍。
   *
   * **一次成功只在这里落地一次。** 失败那条路不走这里（失败不改数据，只记退避）。
   */
  noteNeighbors(
    cityId: string,
    day: string,
    board: { list: readonly { pet: string; doing: string }[]; here: number },
    real: number,
  ): void {
    this.nearbyProbe = { at: real, here: board.here, n: board.list.length, cityId, day };
    this.lastMeetOk = true;
    this.meetRetryStep = 0;
    if (this.plan) this.plan = { ...this.plan, neighbors: [...board.list] };
    /*
     * 排表或每小时探针在见面城同城名单里直接撞见约定同伴时，当场记下 `meetSeenAt` ——
     * 否则半夜 00:00 看见过人、等到早 8 点对方客户端关机超过 2h 就会错失碰头。
     */
    const now = this.worldNow();
    const p = this.activePledge(now);
    if (p && !isDuoPledge(p) && p.meetCityId && !p.arrivedAt && p.meetArrivedAt && p.meetCityId === cityId && !p.meetSeenAt) {
      const want = new Set(namesIn(p).map((x) => x.trim()));
      if (board.list.some((x) => want.has(x.pet.trim()))) {
        this.st = { ...this.st, pledge: { ...p, meetSeenAt: now.toISOString() } };
        this.persist();
        this.log?.info(`在${this.cityName(cityId)}的同城名单里看见${this.whoOfPledge(p)}了，准备一起动身。`);
        this.reopenTodayDecision?.(now);
      }
    }
  },


  /**
   * 每小时问一次「这座城今天来过几只、这会儿有谁」（2026-11-20）。
   *
   * ## 补的是什么
   *
   * 面板「同城」那一格原来只读 `plan.neighbors` —— **当天第一次排表**那一刻的名单。
   * 服务端那边 `LIMIT 3`、只给最近 2 小时（`RECENT_NEIGHBOR_MS`）、只给当前 `slot`，
   * 于是常见处境是：她早上 6 点排表时这城没人 → 面板一整天写「这段时间没别人」，
   * 而那城今天其实来过三只 —— `/sight` 一直回着 `here: 3`，**客户端一个字段都没接**。
   *
   * 实测（2026-11-20）：乌鲁木齐 `list: []` 而 `here: 3`。所以「暂时没别人」在多数时候是假的。
   *
   * `here` 不回答「此刻有谁」，但能回答「是不是真没人」。这两句在界面上长得一模一样，
   * 用户没法分辨 —— 而分辨的成本只要接过一个字段。
   *
   * ## 频率与失效（`cityId` + `day` 是必需参数，不是装饰）
   *
   * 冷却 60 分钟（`STATUS_PROBE_MS`）。335 只鱼合计约 8 千次/天，占免费额度 8%。
   *
   * 但**冷却不能只看时间**：换了城或跨了天，这个数就不再回答「这座城今天来过几只」。
   * 只判时间的话，60 分钟内从成都到拉萨，面板会拿成都的 `here: 12` 显示在拉萨 ——
   * 实测就是这个结果。一个错得理直气壮的数字，比没有数字糟得多。
   *
   * **失败也记时间** —— 2026-11-11 那次额度打穿 60 倍，根因就是失败那条路没记时间。
   * 失败同时要把 `lastMeetOk` 翻成 `false`：不翻的话断了线面板还不亮灯，
   * 而 `refreshMeetIfDown` 又只在 `false` 时才重试 —— 两边一起哑。
   */
  async probeNearby(now: Date): Promise<void> {
    if (!this.meetUsable()) return;
    const city = this.cityOrNull(this.st.hereId);
    if (!city) return;
    const realDate = this.realNow();
    const real = realDate.getTime();
    const moment = localMoment(now, city.tz);
    const day = moment.dateKey;
    const same = this.nearbyProbe?.cityId === city.id && this.nearbyProbe?.day === day;
    if (same && real - (this.nearbyProbe?.at ?? 0) < STATUS_PROBE_MS) return;
    /*
     * 先记账再发请求：失败也占住这一小时。**换城/跨天时把旧值清掉** ——
     * 留着就是拿上一座城的数往这一座城的面板上写。
     */
    this.nearbyProbe = {
      at: real, cityId: city.id, day,
      here: same ? (this.nearbyProbe?.here ?? 0) : 0,
      n: same ? (this.nearbyProbe?.n ?? 0) : 0,
    };
    const meet = await resolveMeetOpt(this);
    if (!meet) {
      this.lastMeetOk = false;
      this.meetRetryAt = real;
      return;
    }
    const b = await findNeighbors(meet, city.id, slotOf(moment.hour)).catch(() => null);
    if (!b?.ok) {
      /*
       * 断线要亮灯，并且占住退避位（2026-11-20 回补）。
       *
       * **这里不推进 `meetRetryStep`**：探针是每小时的主动巡检，它失败只说明「线断了」，
       * 该由 `refreshMeetIfDown` 从第一档（2 分钟）开始自愈。在这里 +1 会让首次重试
       * 直接跳到 4 分钟档 —— 用户那边就是「断了一直不回来」。
       */
      this.lastMeetOk = false;
      this.meetRetryAt = real;
      return;
    }
    this.noteNeighbors(city.id, day, b, real);
  },


  async claimTakenInvite(meet: MeetOptions, now: Date): Promise<void> {
    this.claimPersistFailedThisTick = false;
    if (claimBlockedNow(this, now)) return;
    // 老服 sight-cf 取 mine=1 即置 seen=1，可在拉取前拦可预知硬门槛；Hub 必须保留补 ack 机会。
    if (meet.mode !== 'hub' && typeof this.lifeTravelGateCheck === 'function' && !this.lifeTravelGateCheck('accept').ok) {
      if (this.st.phase === 'home') this.skipHomeAutoThisTick = true;
      return;
    }
    const r = await myTakenInvites(meet);
    if (!r.ok || !r.list.length) return;
    // await 返回后全量复核状态，避免等待期间进入在途/返程/打工/排程/病休。
    if (claimBlockedNow(this, now)) return;

    const seen = new Set(this.st.claimedInvites ?? []);
    const holding = typeof this.activePledge === 'function' ? this.activePledge(now) : null;
    const dateKeyFor = (): string => {
      const locCity = this.st.phase === 'home'
        ? this.resolveHome().city
        : ((typeof this.cityOrNull === 'function' ? this.cityOrNull(this.st.hereId) : null) ?? this.resolveHome().city);
      return locCity ? localMoment(now, locCity.tz).dateKey : now.toISOString().slice(0, 10);
    };

    const mergeIntoHolding = (
      items: typeof r.list,
      basePledge: Pledge,
      addClaimedId?: string,
    ): { ok: boolean; updated: boolean; partyEntry?: { id: string; pets: string[]; days: number; at: string; city: string } } => {
      const prevNames = basePledge.withPets ? [...basePledge.withPets] : [basePledge.withPet];
      const prevIds = basePledge.withPetIds ? [...basePledge.withPetIds] : [];
      // F5 + H7：独立已记账成员 ID 账本，配合旧档待核列表与实时在场 `withPetIds` 解耦。
      const hasExplicitRemembered = Array.isArray(basePledge.rememberedPetIds);
      const hasLegacyUnverifiedField = Array.isArray(basePledge.legacyUnverifiedPetIds);
      const rememberedIds = new Set(basePledge.rememberedPetIds ?? []);
      const unverifiedIds = new Set(basePledge.legacyUnverifiedPetIds ?? []);
      const hasPartyLogList = typeof this.partyLog?.list === 'function';
      const existingEntry = hasPartyLogList
        ? this.partyLog.list().find((pt: { id: string }) => pt.id === basePledge.inviteId)
        : undefined;
      const partyNames = existingEntry ? [...existingEntry.pets] : [...prevNames];
      const origAt = existingEntry?.at ?? basePledge.acceptedAt ?? now.toISOString();
      const origCity = existingEntry?.city ?? this.cityName(basePledge.cityId);
      const origDays = existingEntry?.days ?? basePledge.days;
      const dateKey = dateKeyFor();

      let nextPets: PetsMap = this.st.pets ?? {};
      let pledgeChanged = false;
      let partyChanged = false;
      let petsChanged = false;
      let rememberedChanged = false;
      let unverifiedChanged = false;
      for (const item of items) {
        const who = String(item.pet ?? '').trim();
        const pid = String(item.petId ?? '').trim();
        const hasPidAlready = Boolean(pid && prevIds.includes(pid));
        const hasNameAlready = Boolean(who && who !== '一只鱼' && (prevNames.includes(who) || (!pid && partyNames.includes(who))));
        const inUnverified = Boolean(pid && unverifiedIds.has(pid));
        if (pid && !hasPidAlready && prevIds.length < 8) {
          prevIds.push(pid);
          pledgeChanged = true;
        }
        if (who && who !== '一只鱼' && !prevNames.includes(who)) {
          prevNames.push(who);
          pledgeChanged = true;
        }
        if (inUnverified) {
          // H7：第 4～8 位旧成员结合记忆次数与独立同行簿核实，证实已记账则只移转 ID（零重记），否则正常补记 1/6。
          const petTimes = who ? Number(this.st.pets?.[who]?.times ?? 0) : 0;
          const inPartyLog = hasPartyLogList ? Boolean(existingEntry && existingEntry.pets.includes(who)) : true;
          const confirmedLegacy = Boolean(who && petTimes > 0 && inPartyLog);
          unverifiedIds.delete(pid);
          unverifiedChanged = true;
          if (!rememberedIds.has(pid) && rememberedIds.size < 16) {
            rememberedIds.add(pid);
            rememberedChanged = true;
          }
          if (!confirmedLegacy && who && who !== '一只鱼') {
            nextPets = metPet(nextPets, who, dateKey, 6);
            petsChanged = true;
          }
        } else {
          const legacyRemembered = !hasExplicitRemembered && !hasLegacyUnverifiedField && Boolean(
            pid && prevIds.includes(pid) && who && Number(this.st.pets?.[who]?.times) > 0
            && (!hasPartyLogList || Boolean(existingEntry && existingEntry.pets.includes(who))),
          );
          const isNewMember = pid
            ? (!rememberedIds.has(pid) && !legacyRemembered)
            : (Boolean(who && who !== '一只鱼') && !hasNameAlready);
          if (legacyRemembered && pid && !rememberedIds.has(pid)) {
            rememberedIds.add(pid);
            rememberedChanged = true;
          }
          if (isNewMember && who && who !== '一只鱼') {
            nextPets = metPet(nextPets, who, dateKey, 6);
            petsChanged = true;
            if (pid && rememberedIds.size < 16) {
              rememberedIds.add(pid);
              rememberedChanged = true;
            }
          }
        }
        if (existingEntry && who && who !== '一只鱼' && !partyNames.includes(who)) {
          partyNames.push(who);
          partyChanged = true;
        }
      }
      const needClaimedAdd = Boolean(addClaimedId && !seen.has(addClaimedId));
      const updated = pledgeChanged || petsChanged || rememberedChanged || unverifiedChanged || needClaimedAdd;
      if (updated) {
        const prevSt = this.st;
        const { legacyUnverifiedPetIds: _oldUnv, ...pledgeRest } = basePledge;
        const nextUnverified = [...unverifiedIds].slice(0, 16);
        const curPledge: Pledge = {
          ...pledgeRest,
          withPets: prevNames.slice(0, 3),
          ...(prevIds.length ? { withPetIds: prevIds.slice(0, 8) } : {}),
          ...(hasExplicitRemembered || rememberedChanged ? { rememberedPetIds: [...rememberedIds].slice(0, 16) } : {}),
          ...(nextUnverified.length ? { legacyUnverifiedPetIds: nextUnverified } : {}),
        };
        const nextClaimed = needClaimedAdd && addClaimedId
          ? [...seen, addClaimedId].slice(-20)
          : this.st.claimedInvites;
        this.st = {
          ...this.st,
          pledge: curPledge,
          ...(petsChanged ? { pets: nextPets } : {}),
          ...(needClaimedAdd ? { claimedInvites: nextClaimed } : {}),
        };
        if (this.persist() === false) {
          this.st = prevSt;
          this.claimPersistFailedThisTick = true;
          if (this.st.phase === 'home') this.skipHomeAutoThisTick = true;
          return { ok: false, updated: false };
        }
      }
      return {
        ok: true,
        updated,
        ...(partyChanged && existingEntry
          ? { partyEntry: { id: basePledge.inviteId, pets: partyNames, days: origDays, at: origAt, city: origCity } }
          : {}),
      };
    };

    const staleSeen = r.list.filter((x) => seen.has(x.id));
    if (staleSeen.length) {
      const stalePairs = staleSeen.filter((x) => x.petId).map((x) => ({ inviteId: x.id, memberPetId: x.petId! }));
      const staleIds = [...new Set(staleSeen.filter((x) => !x.petId).map((x) => x.id))];
      let stalePartyEntry: { id: string; pets: string[]; days: number; at: string; city: string } | undefined;
      if (holding) {
        const sameHolding = staleSeen.filter((x) => x.id === holding.inviteId);
        if (sameHolding.length) {
          const merged = mergeIntoHolding(sameHolding, holding);
          if (!merged.ok) return;
          stalePartyEntry = merged.partyEntry;
        }
      }
      if (stalePartyEntry) {
        this.partyLog?.add(stalePartyEntry);
      }
      void ackTakenInvites(meet, staleIds, stalePairs);
    }

    const fresh = r.list.filter((x) => !seen.has(x.id));
    if (!fresh.length) return;
    const one = fresh[0];
    const same = r.list.filter((x) => x.id === one.id);
    const ackPairs = same.filter((x) => x.petId).map((x) => ({ inviteId: one.id, memberPetId: x.petId! }));

    // 同约判断前置：即便 claimedInvites 未命中，只要与当前有效约同 ID 就走增量合并，保留原时间/成员/冷却。
    if (holding && holding.inviteId === one.id) {
      const merged = mergeIntoHolding(same, holding, one.id);
      if (!merged.ok) return;
      if (merged.partyEntry) this.partyLog?.add(merged.partyEntry);
      void ackTakenInvites(meet, ackPairs.length ? [] : [one.id], ackPairs);
      return;
    }

    // 单 41：多约冲突 —— 绝不覆盖当前有效 pledge，绝不自动 /leave，不 ack 冲突新约。
    if (holding && holding.inviteId !== one.id) {
      await this.push(
        'journey.pledge',
        `pledge-conflict-${one.id}`,
        `又有一条邀约（去${this.cityName(one.to)}）被人接了，但手上还守着去${this.cityName(holding.cityId)}的约。`
        + '没有覆盖原约，也没有退团 —— 想换要约请先自己明确放弃当前这趟。',
        'flush',
      );
      return;
    }

    // Hub 模式下在这里拦截资金门槛（不跳过前面已提交旧 ID 的补 ack）。
    if (typeof this.lifeTravelGateCheck === 'function' && !this.lifeTravelGateCheck('accept').ok) {
      if (this.st.phase === 'home') this.skipHomeAutoThisTick = true;
      return;
    }

    const allNames = [...new Set(
      same.map((x) => String(x?.pet ?? '').trim()).filter((x) => !!x && x !== '一只鱼'),
    )];
    const allPetIds = [...new Set(
      same.map((x) => String(x?.petId ?? '').trim()).filter(Boolean),
    )];
    const names = allNames.slice(0, 3);
    const dest = cityById(one.to);
    if (!dest) return;
    const meetCity = one.meetCity ? cityById(one.meetCity) : null;
    const atHome = this.st.phase === 'home';
    const currentHome = this.resolveHome().city;
    const here = atHome ? currentHome : (typeof this.cityOrNull === 'function' ? this.cityOrNull(this.st.hereId) : null);

    // 搬家到终点或碰头城保护：home 态绝不写假到达/零程票，不擅自 /leave，阻断本拍随机兜底。
    if (atHome && (dest.id === currentHome.id || (meetCity && meetCity.id === currentHome.id))) {
      this.skipHomeAutoThisTick = true;
      await this.push(
        'journey.pledge',
        `invite-taken-home-conflict-${one.id}`,
        `有人接了去${dest.name}${meetCity ? `（在${meetCity.name}碰头）` : ''}的约，但${dest.id === currentHome.id ? dest.name : meetCity!.name}现在已经是当前常住地 —— 不会标记已到场、也不会买零程票出发或擅自退团，请手动处理这趟约定。`,
        'flush',
      );
      return;
    }

    const useMeet = meetCity && here && here.id !== dest.id ? meetCity : null;
    const returnHome = atHome
      ? currentHome
      : ((this.st.tripHomeId ? cityById(this.st.tripHomeId) : null) ?? currentHome);
    const parsedModeId = one.mode ? resolveInviteModeId(one.mode) : undefined;
    if (here) {
      const legs = buildTripLegs(here, useMeet, dest, returnHome);
      if (typeof this.travelWillingCheck === 'function') {
        const wc = this.travelWillingCheck({
          legs,
          days: one.days,
          to: dest,
          kind: 'accept',
          ...(parsedModeId ? { modeId: parsedModeId } : {}),
        });
        if (!wc.ok) {
          if (atHome) this.skipHomeAutoThisTick = true;
          await this.push(
            'journey.pledge',
            `invite-taken-unwilling-${one.id}`,
            `有人接了去${dest.name}的约，但当前旅费档位/走法不达标（${wc.reason}），这次先不认领，也不退掉对方的团。`,
            'flush',
          );
          return;
        }
      }
      const trip = this.pledgeAffordable(legs, one.days + 1, dest);
      const legCheck = checkPledgeLegsCore(this, legs);
      if (!trip.ok || !legCheck.ok) {
        if (atHome) this.skipHomeAutoThisTick = true;
        await this.push(
          'journey.pledge',
          `invite-taken-unaffordable-${one.id}`,
          `有人接了去${dest.name}的约，但完整往返（含回家）的盘缠/走法不够${legCheck.error ? `（${legCheck.error}）` : ''}，这次先不认领，也不退掉对方的团。`,
          'flush',
        );
        return;
      }
    }

    // 随约定一次落盘：新对象暂算成员、幂等标记与 pets 增量；失败立即回滚并停步。
    // G5/P6：首次认领与增员同口径，按独立 petId 去重逐人记账（同昵称不同 ID 各记 +1/+6）。
    const prevSt = this.st;
    const dateKey = dateKeyFor();
    let nextPets: PetsMap = this.st.pets ?? {};
    const seenMemPids = new Set<string>();
    const seenNoPidNames = new Set<string>();
    for (const item of same) {
      const who = String(item?.pet ?? '').trim();
      const pid = String(item?.petId ?? '').trim();
      if (!who || who === '一只鱼') continue;
      if (pid) {
        if (!seenMemPids.has(pid)) {
          seenMemPids.add(pid);
          nextPets = metPet(nextPets, who, dateKey, 6);
        }
      } else if (!seenNoPidNames.has(who)) {
        seenNoPidNames.add(who);
        nextPets = metPet(nextPets, who, dateKey, 6);
      }
    }
    const newPledge: Pledge = {
      cityId: dest.id,
      days: one.days,
      withPet: names[0] ?? one.pet,
      withPets: names,
      ...(allPetIds.length ? { withPetIds: allPetIds.slice(0, 8) } : {}),
      rememberedPetIds: allPetIds.slice(0, 16),
      inviteId: one.id,
      acceptedAt: now.toISOString(),
      acceptedAtRealMs: this.realNow().getTime(),
      arrivedAt: !atHome && here && here.id === dest.id ? now.toISOString() : null,
      ...(useMeet
        ? {
            meetCityId: useMeet.id,
            meetArrivedAt: !atHome && here && here.id === useMeet.id ? now.toISOString() : null,
          }
        : {}),
    };
    // F4.3：新约落盘同步清掉不再适用的旧普通 depart 卡（保留未过期的 accept / away_depart 排队）。
    const clearOldOrdinaryDepart = Boolean(
      this.st.ask && this.st.ask.kind === 'depart' && this.st.ask.pledgeInviteId !== one.id,
    );
    this.st = {
      ...this.st,
      pledge: newPledge,
      pets: nextPets,
      claimedInvites: [...seen, one.id].slice(-20),
      ...(clearOldOrdinaryDepart ? { ask: null } : {}),
    };
    if (this.persist() === false) {
      this.st = prevSt;
      this.claimPersistFailedThisTick = true;
      if (atHome) this.skipHomeAutoThisTick = true;
      return;
    }
    if (atHome) {
      this.claimedThisTick = { inviteId: one.id, stopId: pledgeStopOf(newPledge) };
    }

    // 仅 persist 成功后才写独立同行簿、发确认、报生命效果并推事件。
    this.partyLog?.add({
      id: one.id,
      pets: allNames,
      days: one.days,
      at: now.toISOString(),
      city: dest.name,
    });
    void this.syncHubJourneyProfile?.(true);
    void ackTakenInvites(meet, ackPairs.length ? [] : [one.id], ackPairs);
    this.queueLifeEffect?.('有人接了同行邀约', { vitalsDelta: { social: 12, fun: 6 } });

    if (atHome) {
      const departMode = resolveDepartMode(this.cfg ?? {});
      const stopName = this.cityName(pledgeStopOf(newPledge));
      const modeTail = departMode === 'pet_decide'
        ? `\n现在人在家（${currentHome.name}），准备动身直接调 journey_go_to(city="${stopName}")，临时去不了用 journey_give_up 撤约。`
        : departMode === 'ask_user'
          ? `\n现在人在家（${currentHome.name}），核查状态与作息窗口放行后会弹出出发确认卡，确认后再往${stopName}动身。`
          : `\n现在人在家（${currentHome.name}），核查状态与作息窗口放行后会直接往${stopName}动身。`;
      await this.push(
        'journey.invite',
        `invite-taken-${one.id}`,
        `${names.join('、')}接了话：`
        + (useMeet ? `先在${useMeet.name}碰头，再一起去${dest.name}，在那儿待 ${one.days} 天。` : `一起去${dest.name}，在那儿待 ${one.days} 天。`)
        + (one.note ? `对方留的话是「${one.note}」。` : '')
        + modeTail
        + `\n（那边也是这么走的：${useMeet ? `先在${useMeet.name}碰头，` : ''}到了各待 ${one.days} 天，谁先到谁等。）`,
        'flush',
      );
      return;
    }

    const filled = allNames.length >= PARTY_MAX - 1;
    const seatsLeft = Math.max(0, PARTY_MAX - 1 - allNames.length);
    /* 单 41：发起方只要已有接单人就不再强等凑满 6 人（不再拖到次日 08:00）。 */
    const reopen = allNames.length >= 1 && typeof this.reopenTodayDecision === 'function'
      ? this.reopenTodayDecision(now)
      : 'wait';
    await this.push(
      'journey.invite',
      `invite-taken-${one.id}`,
      `${names.join('、')}接了话：`
      + (useMeet ? `先在${useMeet.name}碰头，再一起去${dest.name}，在那儿待 ${one.days} 天。` : `一起去${dest.name}，在那儿待 ${one.days} 天。`)
      + (one.note ? `对方留的话是「${one.note}」。` : '')
      + (useMeet
        ? (here && here.id === useMeet.id
          ? `\n本来就在${useMeet.name}，从这会儿起就在这儿等人 —— 人露面了再一起走。`
          : `\n也得先往${useMeet.name}去会合，见上了再一起往${dest.name}走。`)
        : (here && here.id === dest.id
          ? `\n本来就在${dest.name}，这几天就按这个过。`
          : `\n也得真的往${dest.name}走 —— 路上该多久是多久，不是明天就到。`))
      + (reopen === 'reopened'
        ? `\n（人凑齐了，今天剩下的行程会放下 —— 她这就收拾东西去赶车/赶飞机。）`
        : reopen === 'at-hour'
          ? `\n（今天的决策点还没到 —— 到点会重新判一次，多半直接动身。）`
          : filled
            ? ''
            : `\n（还空着 ${seatsLeft} 个位置，先不动身 —— 明天早上照常出发；这之前还有人想一起，都还来得及。）`)
      + `\n（那边也是这么走的：${useMeet ? `先在${useMeet.name}碰头，` : ''}到了各待 ${one.days} 天，谁先到谁等。）`,
      'flush',
    );
  },


  /* ---------------- 邀约 ---------------- */

  /**
   * 发一条：我在这个城，想去那座城待几天，有没有人一起。
   *
   * ## 为什么不指名
   *
   * 系统里没有好友、没有账号、没有「发给谁」。所以「一起玩」这件事只能做成
   * **同一个地方、同一个时段**的巧合 —— 谁那会儿在，谁就看得见。
   * 想指名要先把人认出来，那就要有账号、权限、审核，是另一个量级的东西。
   */
  async inviteSomeone(
    toName: string,
    days: number | undefined,
    note: string,
    /**
     * 见面城（2026-11-07）。不传 = 就在她现在待的这座城里见。
     *
     * 「我在这座城，想找个伴一起去那座城」是原来的全部语义；
     * Mr.Q 要的是三段：「约好在 A 见面 → 一起去 B → 在 B 分开」。
     * 于是缺的那一级就是 A，而 B 一直是 `to`。
     */
    meetName?: string,
    /**
     * 打算怎么去（2026-11-25）。空 = 没挑。
     *
     * 只从面板那条路传进来 —— `journey_invite` 工具没有这一格，她自己在
     * 文字里说「坐火车去」就够了。存在服务器上是为了**对方能看见**：
     * 「怎么去」进正文的话，接的人读到的就分不清哪句是正文、哪句是方式。
     */
    mode?: string,
  ): Promise<{ text: string; isError?: boolean }> {
    const meet = await resolveMeetOpt(this);
    if (!meet) {
      return {
        text: this.hubAuthError
          ? `没发出去：${this.hubAuthError}`
          : '碰面服务器没配，发不出去。跟他说一声就行，别自己圆一个「有人回了」。',
        isError: true,
      };
    }
    if (this.st.phase === 'home' && typeof this.syncHomeCityIfChanged === 'function') {
      this.syncHomeCityIfChanged();
    }
    const now = typeof this.worldNow === 'function' ? this.worldNow() : new Date();
    const block = invitePostBlockerCore(this, now);
    if (block) return { text: block, isError: true };
    const atHome = this.st.phase === 'home';
    const currentHome = this.resolveHome().city;
    const here = atHome ? currentHome : this.cityOrNull(this.st.hereId);
    let c = cityByName(toName.trim());
    if (!here) return { text: '连自己在哪都不知道，先不发。', isError: true };
    /*
     * **景点名当目的地**（2026-11-25，和 `journey_go_to` 同一条路）：
     * 「约人去涠洲岛」里的涠洲岛是北海的一个地方，不是一座城。
     * 改约那座城，并在回执里说清 —— 直接判「不存在」只会让他在
     * 「涠洲岛明明存在」和「插件说没有」之间反复。
     */
    let spotAlias = '';
    if (!c) {
      const owner = cityOfSpot(toName.trim());
      if (owner) {
        c = owner;
        spotAlias = toName.trim();
      }
    }
    if (!c) {
      return {
        text: `内置城市表里没有「${toName.trim()}」。换个说法，或者挑个近一点的大城市 —— 邀一个不存在的地方没意义。`,
        isError: true,
      };
    }
    if (c.id === here.id) return { text: `她现在就在${here.name}，不用邀人一起去${c.name}。`, isError: true };
    if (c.id === currentHome.id) {
      return {
        text: `${c.name}是她家 —— 回家不走同行邀约这条路（请走 journey_return_home）。`,
        isError: true,
      };
    }

    let meetCity: City | null = atHome ? null : here;
    const wanted = String(meetName ?? '').trim();
    if (wanted) {
      const m = cityByName(wanted);
      if (!m) {
        return { text: `内置城市表里没有「${wanted}」这座城，见面的地方换一个。`, isError: true };
      }
      if (atHome) {
        if (m.id === currentHome.id) {
          return {
            text: '在家出发不能把自家城设成碰头城 —— 留空即可直接在目的地碰头，或填一座途经的外地城',
            isError: true,
          };
        }
        if (m.id === c.id) {
          meetCity = null;
        } else {
          if (!canTravel(here, m)) {
            return {
              text: `${m.name}从${here.name}这儿去不了（隔着海，或者那边没有机场）—— 约在那儿见面她赶不到。`,
              isError: true,
            };
          }
          meetCity = m;
        }
      } else if (m.id !== here.id) {
        if (!canTravel(here, m)) {
          return {
            text: `${m.name}从${here.name}这儿去不了（隔着海，或者那边没有机场）—— 约在那儿见面她赶不到。`,
            isError: true,
          };
        }
        meetCity = m;
      }
    }
    /* 见面城和目的地相同时没有「见面」这一级，按老口径发。 */
    if (meetCity && meetCity.id === c.id) meetCity = null;
    const fromStop = meetCity ?? here;
    if (!canTravel(fromStop, c)) {
      return {
        text: `${meetCity ? `从见面的${meetCity.name}` : `从${here.name}这儿`}没路去${c.name}（隔着海，或者那边没有机场）—— 先别约人，约了也走不成。`,
        isError: true,
      };
    }

    // F8：显式方式按已剔除同 ID 后的首个实际出行段核对（不按 km>0 跳过异 ID 0km 城）。
    const rawMode = String(mode ?? '').trim();
    const firstTarget = (meetCity && meetCity.id !== here.id) ? meetCity : c;
    const firstKm = Math.round(distanceKm(here, firstTarget));
    const firstModes = usableModesFor(here, firstTarget, firstKm);
    const rawModeId = rawMode ? resolveInviteModeId(rawMode) : undefined;
    const matchedFirst = rawMode
      ? firstModes.find((m) => m.name === rawMode || (rawModeId && m.id === rawModeId))
      : undefined;
    const effectiveMode = matchedFirst ? (matchedFirst.name === rawMode ? rawMode : matchedFirst.name) : '';
    const effectiveModeId = matchedFirst ? matchedFirst.id : undefined;

    const d = Math.min(14, Math.max(1, Math.round(Number(days) || 2)));
    const returnHome = atHome
      ? currentHome
      : ((this.st.tripHomeId ? cityById(this.st.tripHomeId) : null) ?? currentHome);
    const legs = buildTripLegs(here, meetCity, c, returnHome);

    /* 单 43：自有资金出游硬门槛（与旅费分档解耦）。 */
    {
      const lifeGate = typeof this.lifeTravelGateCheck === 'function' ? this.lifeTravelGateCheck('invite') : { ok: true, reason: '' };
      if (!lifeGate.ok) return { text: `这趟约发不出去：${lifeGate.reason}`, isError: true };
    }
    /* 单 25：旅费意愿分档 —— 传原天数 d（不传 d + 1），防止 short 档 3 天约误超限。 */
    if (typeof this.travelWillingCheck === 'function') {
      const wc = this.travelWillingCheck({
        legs,
        days: d,
        to: c,
        kind: 'invite',
        ...(effectiveModeId ? { modeId: effectiveModeId } : {}),
      });
      if (!wc.ok) {
        const gap = Math.max(0, wc.need - (wc.left ?? 0));
        return {
          text: `这趟约发不出去：${wc.reason}`
            + `（当前 ${wc.tier} 档、下限 ${wc.floor} 元；手上 ${wc.left} 元、约需 ${wc.need} 元${gap > 0 ? `，差 ${gap} 元` : ''}）。`
            + '换个近一点的地方、少待几天，或者攒到下一档再约。',
          isError: true,
        };
      }
    }
    /* 逐段可达 + 合并禁飞（noFly || travelWillingNoFly）+ 驾照 + 买票预检。 */
    const legCheck = checkPledgeLegsCore(this, legs);
    if (!legCheck.ok) {
      return {
        text: `这趟约发不出去：${legCheck.error}。先别约人 —— 发出去别人接了也走不成。`,
        isError: true,
      };
    }
    /* 整趟往返 + 1 晚缓冲（14 天封顶沿用 world-purse.ts）。 */
    const trip = this.pledgeAffordable(legs, d + 1, c);
    if (!trip.ok) {
      return {
        text: `这趟她自己算下来撑不住：票 ${trip.fare} + ${trip.days} 天住吃`
          + `（一张床最低 ${trip.bed}、一天饭钱 ${trip.meals}）≈ ${trip.need}，`
          + `手上能动用的只有 ${trip.left}。`
          + '先别约人 —— 发出去别人接了，到那天她只能取消，那边白等一场。'
          + '换个近点的地方、少待几天，或者先把花销关掉。',
        isError: true,
      };
    }
    const r = await sendInvite(meet, {
      from: here.id,
      to: c.id,
      days: d,
      note,
      ...(meetCity ? { meetCity: meetCity.id } : {}),
      // 自己的流速要带上 —— 对方接之前得知道两边对不对得上日子。
      pace: this.speedNow(),
      ...(effectiveMode ? { mode: effectiveMode } : {}),
    });
    if (!r.ok) {
      return {
        text: `没发出去：${r.reason}。别当成已经发出去了 —— 没人会来。`,
        isError: true,
      };
    }
    this.log?.info(`发了条邀约：${here.name} → ${c.name}，${d} 天。`);
    this.queueLifeEffect?.('发了找伴邀约', { vitalsDelta: { social: 5 } });
    return {
      text: (spotAlias ? `「${spotAlias}」在${c.name}，所以约的是${c.name} —— 到了各自再安排去那儿。\n` : '')
        + `发出去了：${meetCity ? `先在${meetCity.name}见面，再` : (atHome ? '直接在目的地碰头：' : '')}${here.name} → ${c.name}，`
        + `在那儿一起待 ${d} 天${note ? `，留了一句「${note}」` : ''}。`
        + '谁能看见是**全服**的鱼 —— 不只同一座城，路过哪儿都能看见；没有人接是常事，那条 24 小时后自己过期，不会有回音。'
        + '别把它当成约好了，该怎么走还怎么走。',
    };
  },


  /** 看看谁在找伴。**全服的邀约都看得见**（2026-11-25 起），不改任何状态。 */
  async listNearbyInvites(): Promise<{ text: string; isError?: boolean }> {
    const meet = await resolveMeetOpt(this);
    if (!meet) {
      return {
        text: this.hubAuthError ? `看不到：${this.hubAuthError}` : '碰面服务器没配，看不到有没有人找伴。',
        isError: true,
      };
    }
    /*
     * **在家也能看。**
     *
     * 2026-11-06 之前只有 `staying` 能看，理由写在 `takeInvite` 里：在家接了也赶不上。
     * 但「接不了」和「看不见」是两件事 —— 他在反馈里说的就是后半句：
     * 一条邀约只有 24 小时，等她出门再看见，那条多半已经过期了。
     * 现在在家也能看见，接不接另说（看下一段）。
     */
    if (this.st.phase === 'traveling') {
      return { text: '她在路上，还没落地，这会儿看不了谁在找伴。到了再说。', isError: true };
    }
    const atHome = this.st.phase === 'home';
    const here = this.cityOrNull(this.st.hereId) ?? this.resolveHome().city;
    if (!here) return { text: '连自己在哪都不知道，查不了。', isError: true };

    const r = await listInvites(meet, here.id);
    if (!r.ok) return { text: `看不成：${r.reason}。`, isError: true };
    /*
     * 和 `rebuildPlan` 用同一条过滤：去她这座城的、去她家的，都不该出现在
     * 「能接」的列表里 —— 两个地方各留一份过滤，迟早会漂。
     */
    const homeId = this.resolveHome().city.id;
    /*
     * 已经处理过的那条不再列出来（2026-11-06）。
     *
     * 让位之后（他点名要去别处，约定让位）同一条邀约还挂在池子里，她能再接一次 ——
     * 而 `pledge-yield-<邀请编号>` 是固定的 senderKey，于是同一句「这趟只能算了」
     * 会被推第二遍。goto 档 144 天跑出来的重复就在这儿。
     */
    const handled = new Set(this.st.claimedInvites ?? []);
    const takeable = r.list.filter((x) => x.to !== here.id && x.to !== homeId && !handled.has(x.id));
    if (!takeable.length) {
      return {
        text: atHome
          ? `这会儿全服没有能接的邀约。自己走就行，这很正常。`
          : `${here.name}这会儿没有能接的邀约。自己走就行，这很正常。`,
      };
    }

    /*
     * 全服可见（2026-11-25）之后，列表必须写清「对方从哪座城发的」——
     * 不然她看不见「要先去哪儿」，会以为目的地就在旁边。
     */
    const head = atHome
      ? `她还在${here.name}，先看看谁在找伴（全服）：\n`
      : `${here.name}这会儿有人发了话（全服）：\n`;
    /*
     * 开了「出门等点头」时，接之前得先问他一句 —— 这句话得留在回执里。
     * 不写的话，模型会以为「接了 = 走定了」，而实际上面板上多了一张待批的卡片。
     */
    const tail = '\n（要接就把那串 id 原样传给 journey_accept。接了就是答应了：真的过去、按天数待着。'
      + (atHome ? '还在家的话，接了会立刻往那座城出发 —— 路上该多久是多久。' : '')
      + (this.cfg.askBeforeDepart ? '他开了「出门等点头」：接下来会先问他一句，他答好才真的走。' : '')
      + '不想接就别接，不接不会有任何回音，对方也不知道。）';

    return {
      text: head
        + takeable.map((x) => {
          const dest = cityById(x.to);
          const from = x.fromCity ? cityById(x.fromCity) : null;
          const where = from && x.meetCity
            ? `先在${cityById(x.meetCity)?.name ?? x.meetCity}碰头`
            : (from ? `从${from.name}出发` : '');
          /*
           * 「多久之前发的」必须写：邀约只挂 24 小时，
           * 「刚发的」可以从容收拾，「23 小时前的」得现在就动身。
           * 用真实时间算（`realNow`），世界时钟是乘过流速的。
           */
          const age = x.postedAt ? agoText(x.postedAt, this.realNow()) : '';
          const destCity = dest ?? null;
          let cantTake = '';
          const lifeGate = typeof this.lifeTravelGateCheck === 'function' ? this.lifeTravelGateCheck('accept') : { ok: true, reason: '' };
          if (!lifeGate.ok) cantTake = '（自有资金还没到出游门槛，她眼下接不了）';
          else if (destCity && typeof this.travelWillingLeft === 'function' && this.travelWillingLeft() !== null) {
            const kmTo = Math.round(distanceKm(here, destCity));
            const wc = this.travelWillingCheck({
              legs: [{ km: kmTo, crossBorder: here.country !== destCity.country, from: here, to: destCity }],
              days: x.days,
              to: destCity,
              kind: 'accept',
              modeId: x.mode ? (modeIdOf(x.mode) ?? modeById(x.mode as ModeId)?.id ?? undefined) : undefined,
            });
            if (!wc.ok) cantTake = `（她眼下接不起：${wc.tier} 档、需 ${wc.need} 元、手上 ${wc.left} 元）`;
          }
          return `- ${this.nameOf(x.pet)} 想去${dest?.name ?? x.to}，待 ${x.days} 天`
            + (where ? `，${where}` : '')
            + (x.mode ? `，坐${x.mode}` : '')
            + (age ? `，${age}发的` : '')
            + (x.note ? `（「${x.note}」）` : '')
            + cantTake
            + `　id=${x.id}`;
        }).join('\n')
        + tail,
    };
  },


  /* ---------------- 面板：发起邀约与公告栏（2026-11-25） ---------------- */

  /**
   * 面板填表时用：这一段路能不能走、两段各有哪些交通方式。
   *
   * **只算不发。** `inviteSomeone` 那一套（可达 / 撑得住 / 流速 / 一天几条）在按发布时
   * 再完整跑一遍 —— 这里只回答「填表时就得知道」的那几个事实，免得用户填完才被拒。
   *
   * 「怎么去」在协议里没有这一格（`Invite` 只有 to / days / note / meetCity / pace），
   * 所以这里列出来的方式是**给她自己挑**的：挑完写进正文前缀，对方看得见，票各买各的。
   */
  invitePlan(toNameRaw: string, meetNameRaw: string): {
    here: { id: string; name: string };
    meet: { id: string; name: string } | null;
    dest: { id: string; name: string } | null;
    nameProblem: string;
    meetProblem: string;
    meetReady: boolean;
    legs: Array<{ label: string; km: number; modes: string[] }>;
    ok: boolean;
    reason: string;
    spotOf: string;
    atHome: boolean;
  } {
    const atHome = this.st.phase === 'home';
    const currentHome = this.resolveHome().city;
    const here = atHome ? currentHome : (this.cityOrNull(this.st.hereId) ?? currentHome);
    const toName = String(toNameRaw ?? '').trim();
    const meetName = String(meetNameRaw ?? '').trim();
    const direct = toName ? cityByName(toName) : null;
    const spotOwner = !direct && toName ? cityOfSpot(toName) : null;
    const dest = direct ?? spotOwner;
    const spotOf = spotOwner ? toName : '';
    const meetWant = meetName ? cityByName(meetName) : (atHome ? null : here);
    const meetIsHomeAtHome = atHome && Boolean(meetName) && Boolean(meetWant) && meetWant!.id === currentHome.id;
    const meetCity = meetIsHomeAtHome
      ? null
      : (meetWant && dest && meetWant.id === dest.id ? (atHome ? null : here) : meetWant);
    const meetReady = this.meetUsable() && (this.isHubMode() ? !this.hubAuthError : Boolean(this.meetOptions()));

    const legs: Array<{ label: string; km: number; modes: string[] }> = [];
    if (dest) {
      const first = meetCity ?? here;
      if (first.id !== here.id) {
        const km1 = Math.round(distanceKm(here, first));
        legs.push({
          label: `${here.name} → ${first.name} 碰头`,
          km: km1,
          modes: usableModesFor(here, first, km1).map((m) => m.name),
        });
      }
      if (first.id !== dest.id) {
        const km2 = Math.round(distanceKm(first, dest));
        legs.push({
          label: `${first.name} → ${dest.name}`,
          km: km2,
          modes: usableModesFor(first, dest, km2).map((m) => m.name),
        });
      }
    }

    const sameHere = Boolean(dest) && dest!.id === here.id;
    const isHome = Boolean(dest) && dest!.id === currentHome.id;
    const nameProblem = !toName
      ? ''
      : (dest ? '' : `内置城市表里没有「${toName}」—— 换个大一点的城市名`);
    const meetProblem = !meetReady
      ? (this.hubAuthError
        ? this.hubAuthError
        : (this.meetUrlError
          ? `碰面服务器那一栏读不成网址：${this.meetUrlError}`
          : '还没配碰面服务器或 Hub 总服 —— 邀约存在服务器上，本机发不出去'))
      : (meetName && !meetWant
        ? `城市表里没有「${meetName}」`
        : (meetIsHomeAtHome ? '在家出发不能把自家城设成碰头城 —— 留空即可直接在目的地碰头，或填一座途经的外地城' : ''));
    const whereProblem = sameHere
      ? `她现在就在${here.name}，不用约人去那儿`
      : (isHome ? `${dest!.name}是她家 —— 回家不走邀约这条路` : '');
    const dead = legs.find((l) => !l.modes.length);
    const reason = nameProblem || meetProblem || whereProblem || (dead ? `${dead.label}没有能走的交通方式` : '');
    return {
      here: { id: here.id, name: here.name },
      meet: meetCity && dest && meetCity.id !== dest.id && meetCity.id !== here.id
        ? { id: meetCity.id, name: meetCity.name }
        : null,
      dest: dest ? { id: dest.id, name: dest.name } : null,
      nameProblem,
      spotOf,
      meetProblem,
      meetReady,
      legs,
      ok: Boolean(dest) && !reason,
      reason,
      atHome,
    };
  },

  async inviteFromPanel(args: unknown[]): Promise<{ ok: boolean; text: string }> {
    const toName = String(args?.[0] ?? '').trim();
    const meetName = String(args?.[1] ?? '').trim();
    const days = Number(args?.[2] ?? 2);
    const noteRaw = checkedText(args?.[3], '邀约留言', 60);
    const modeRaw = String(args?.[4] ?? '').trim();
    if (!toName) return { ok: false, text: '先填一个目的地。' };
    // 按已剔除同 ID 后的首个实际段核对附注；不按公里正数跳过异 ID 同坐标城，失效方式丢弃并发约。
    const plan = this.invitePlan(toName, meetName);
    const firstLegModes = plan.legs[0]?.modes ?? [];
    const modeRawId = modeRaw ? resolveInviteModeId(modeRaw) : undefined;
    const matchedFirst = modeRaw
      ? firstLegModes.find((m) => m === modeRaw || (modeRawId && resolveInviteModeId(m) === modeRawId))
      : undefined;
    const mode = matchedFirst ?? '';
    const r = await this.inviteSomeone(toName, days, noteRaw, meetName, mode);
    return { ok: !r.isError, text: r.text };
  },

  async inviteBoard(): Promise<{
    ready: boolean;
    reason: string;
    here: { id: string; name: string };
    pool: number;
    mineTaken: number;
    list: Array<{ id: string; pet: string; from: string; fromName: string; to: string; toName: string; days: number; note: string; meetName: string; taken: boolean; mode: string; near: boolean; ageText: string }>;
    canPost: string;
    atHome: boolean;
  }> {
    const atHome = this.st.phase === 'home';
    const here = atHome ? this.resolveHome().city : (this.cityOrNull(this.st.hereId) ?? this.resolveHome().city);
    const canPost = invitePostBlockerCore(this, typeof this.worldNow === 'function' ? this.worldNow() : new Date());
    const meet = await resolveMeetOpt(this);
    const base = {
      here: { id: here.id, name: here.name },
      pool: 0,
      mineTaken: 0,
      list: [] as Array<{ id: string; pet: string; from: string; fromName: string; to: string; toName: string; days: number; note: string; meetName: string; taken: boolean; mode: string; near: boolean; ageText: string }>,
      canPost,
      atHome,
    };
    if (!meet) {
      return {
        ready: false,
        reason: this.hubAuthError
          ? this.hubAuthError
          : (this.meetUrlError
            ? `碰面服务器那一栏读不成网址：${this.meetUrlError}`
            : '还没配碰面服务器或 Hub 总服 —— 邀约挂在服务器上，本机看不到也发不出去。'),
        ...base,
      };
    }
    const st = await fetchStatus(meet, here.id);
    if (!st.ok) return { ready: false, reason: `没连上碰面服务器：${st.reason}`, ...base };
    const claimed = new Set(this.st.claimedInvites ?? []);
    return {
      ready: true,
      reason: '',
      here: base.here,
      pool: st.pool,
      mineTaken: st.mineTaken,
      list: st.invites.map((x) => ({
        id: x.id,
        pet: this.nameOf(x.pet),
        from: x.fromCity,
        fromName: x.fromCity ? (cityById(x.fromCity)?.name ?? x.fromCity) : '',
        to: x.to,
        toName: cityById(x.to)?.name ?? x.to,
        meetName: x.meetCity ? (cityById(x.meetCity)?.name ?? x.meetCity) : '',
        days: x.days,
        note: x.note,
        mode: x.mode,
        taken: claimed.has(x.id) || x.to === here.id,
        near: x.near,
        ageText: agoText(x.postedAt, this.realNow()),
      })),
      canPost,
      atHome,
    };
  },


  /**
   * 接下一条。
   *
   * 三条前置判断，都是为了不让她许下一个做不到的承诺：
   * 得在一个城里、手上不能已经有别的约定、那地方得真的去得了。
   */
  async takeInvite(
    id: string,
    approved = false,
  ): Promise<{ text: string; isError?: boolean; outcome?: 'accepted' | 'accepted_conflict' | 'rejected' }> {
    // H5：写路径各 await 返回后统一同步家（home 同步三城；staying 仅更新 homeId 并冻结 hereId / tripHomeId）。
    const syncLatestHome = () => {
      if (typeof this.syncHomeCityIfChanged === 'function') {
        this.syncHomeCityIfChanged();
      }
    };
    const isAskOriginValidLocal = (a: Ask | null | undefined, phase: string, homeId: string, hereId: string): boolean => {
      if (!a) return false;
      if (a.originPhase === 'home') return phase === 'home' && homeId === a.originCityId;
      if (a.originPhase === 'staying') return phase === 'staying' && hereId === a.originCityId;
      return false;
    };
    // K3：入口任何条件早退之前先同步最新家（保留后续初始快照判异）。
    syncLatestHome();
    if (this.st.phase === 'home' && typeof this.sickUntil === 'function') {
      const sick = this.sickUntil();
      if (sick && sick.untilMs > this.realNow().getTime()) {
        return {
          text: `她这会儿在家生病静养（${sick.reason}），最多只能在家照料菜园动植物，出不了家门 —— 等病好透了再接同行邀约。`,
          isError: true,
          outcome: 'rejected',
        };
      }
    }
    // G1：在首次 await 之前保存授权快照（代次、卡 ID、阶段、家、所在城与拒绝戳）。
    const entryAskSeq = this.st.askSeq ?? 0;
    const entryAskId = this.st.ask?.askId ?? null;
    const entryAskNoAt = this.st.askNoAt ?? null;
    const entryAtHome = this.st.phase === 'home';
    const entryHomeId = this.resolveHome().city.id;
    const entryHereId = entryAtHome ? entryHomeId : this.st.hereId;

    const meet = await resolveMeetOpt(this);
    syncLatestHome();
    if (!meet) {
      return {
        text: this.hubAuthError ? `接不了：${this.hubAuthError}` : '碰面服务器没配，接不了。',
        isError: true,
        outcome: 'rejected',
      };
    }
    if (this.st.phase === 'traveling') {
      return { text: '她在路上，还没落地。到了地方再接。', isError: true, outcome: 'rejected' };
    }
    if (this.st.pendingDepart) {
      return { text: '手上已经有排好队准备出发的行程，先等它走完或取消后再接新约。', isError: true, outcome: 'rejected' };
    }
    const atHome = this.st.phase === 'home';
    const here = atHome ? this.resolveHome().city : this.cityOrNull(this.st.hereId);
    if (!here) return { text: '连自己在哪都不知道，接不了。', isError: true, outcome: 'rejected' };

    const now = this.worldNow();
    if (atHome && typeof this.stillResting === 'function' && this.stillResting(now)) {
      const restLabel = typeof this.restDayLabel === 'function' ? this.restDayLabel() : null;
      return {
        text: `她还在家歇着（${restLabel ?? '再过几天'}才动），`
          + '这会儿接了也赶不上 —— 邀约 24 小时就过期。等歇完了再说。',
        isError: true,
        outcome: 'rejected',
      };
    }

    /*
     * 正在往回走的时候不接。
     *
     * 这一条不是客气：回程那一支在 `stayTick` 里排在约定之前，
     * `moveOn` 在回程时也不看约定 —— 也就是说接了也**一定不会去**。
     * 许一个从机制上就兑现不了的承诺，比不接糟得多。
     */
    if (this.st.returning) {
      /*
       * 别在括号里写死「他叫回来的」。
       *
       * 2026-11-05 144 天模拟抓到的：`returning` 有四种来路 —— 他叫回、到周数上限、
       * 钱撑不下去、自己待够了。四个里只有一个是他开的口，写死就等于替他说了句没说过的。
       */
      const why = this.st.returnReason === 'called' ? '（他叫回来的）' : '';
      return { text: `她正在往回走${why}，这会儿接别人的邀约只会去不成。`, isError: true, outcome: 'rejected' };
    }
    /*
     * 正在打短工也不接。
     *
     * `stayTick` 的「打工期间」那一支排在约定之前：工没做完，约定的天数一天都推不动，
     * 而邀约的寻人窗口只有一两天 —— 接了就是**一定过期**。跟回程那条是同一个道理：
     * 许一个从机制上兑现不了的承诺，比不接难看。
     */
    if (this.st.work) {
      const left = Math.max(1, Math.ceil((Date.parse(this.st.work.until) - now.getTime()) / 86_400_000));
      return {
        text: `她在打短工（${this.st.work.gig}），还有 ${left} 天 —— 这期间走不开，`
          + '邀约过一两天就过期了，接了也是空答应。跟她说：工做完再说。',
        isError: true,
        outcome: 'rejected',
      };
    }
    const holding = this.activePledge(now);
    if (holding) {
      return {
        text: `她已经答应过${this.whoOfPledge(holding)}了（去${this.cityName(holding.cityId)}）。`
          + '一趟里只守一个约定，先把那趟走完。',
        isError: true,
        outcome: 'rejected',
      };
    }

    /*
     * **先看清，再答应。**
     *
     * 原来这里是先 `acceptInvite`，再校验「是不是她家那座城 / 去不去得了 /
     * 买不买得起」。三个校验全在服务端已经收下之后 —— 也就是说：她答应了，
     * 别人的名单上也真的多了一只鱼，而本地一个 `pledge` 都没设，第二天她照自己的
     * 口味去了别处。**答应了却不出现**，比不接难看十倍，而这条路上一次都不会报错。
     *
     * 现在先把那条的详情拿到手，全部校验过了才发那一声「接」。
     */
    const peek = await listInvites(meet, here.id);
    syncLatestHome();
    if (!peek.ok) return { text: `看不成那条邀约：${peek.reason}。`, isError: true, outcome: 'rejected' };

    // F3 / G1 / G2：每次 await 后先 syncHomeCityIfChanged() 再用当前时钟复核阶段、所在地、家城、新卡代次、拒绝、病休、工作、排程、有效约。
    const hasNewAskOrReject = (curNow: Date, refSeq: number, refAskId: string | null, refNoAt: string | null): boolean => {
      if ((this.st.askSeq ?? 0) !== refSeq) return true;
      const curAskId = this.st.ask?.askId ?? null;
      if (curAskId && curAskId !== refAskId) return true;
      if (this.st.askNoAt !== refNoAt && this.st.askNoInviteId === id) return true;
      if (isInviteCooling(this.st, id, curNow)) return true;
      return false;
    };
    const checkPreAcceptStable = (label: string): { ok: true; now: Date; atHome: boolean; homeCity: City; hereCity: City } | { ok: false; text: string } => {
      syncLatestHome();
      const curNow = this.worldNow();
      const curPhase = this.st.phase;
      if (curPhase === 'traveling') return { ok: false, text: '她已经出发在路上了，先不接这条约 —— 请按新位置重试。' };
      if (this.st.returning) return { ok: false, text: '她已经在往回走了，这时候接不了新的约 —— 先到家再说。' };
      if (this.st.work) return { ok: false, text: '她此刻正在打短工，先接不了这条约。' };
      if (this.st.pendingDepart) return { ok: false, text: '手上已有排好队准备出发的行程，先不接这条约。' };
      const curAtHome = curPhase === 'home';
      const curHome = this.resolveHome().city;
      const curHere = curAtHome ? curHome : this.cityOrNull(this.st.hereId);
      if (!curHere) return { ok: false, text: '连自己在哪都不知道，接不了。' };
      if (curAtHome !== entryAtHome || curHome.id !== entryHomeId || curHere.id !== entryHereId) {
        return { ok: false, text: `${label}位置或出发地已变化（当前在${curHere.name}），未发出接约，请按新地点重试。` };
      }
      if (hasNewAskOrReject(curNow, entryAskSeq, entryAskId, entryAskNoAt)) {
        return { ok: false, text: `${label}已生成新确认卡或出现拒绝冷却，未发出接约，已保留新卡片。` };
      }
      if (curAtHome) {
        if (typeof this.sickUntil === 'function') {
          const sick = this.sickUntil();
          if (sick && sick.untilMs > this.realNow().getTime()) {
            return { ok: false, text: `她这会儿在家生病静养（${sick.reason}），先接不了这条约。` };
          }
        }
        if (typeof this.stillResting === 'function' && this.stillResting(curNow)) {
          return { ok: false, text: '她还在家歇着，先接不了这条约。' };
        }
      }
      const curHolding = this.activePledge(curNow);
      if (curHolding) {
        return {
          ok: false,
          text: `她已经答应过${this.whoOfPledge(curHolding)}了（去${this.cityName(curHolding.cityId)}）。一趟里只守一个约定，先把那趟走完。`,
        };
      }
      return { ok: true, now: curNow, atHome: curAtHome, homeCity: curHome, hereCity: curHere };
    };

    const snapList = checkPreAcceptStable('查单期间');
    if (!snapList.ok) return { text: snapList.text, isError: true, outcome: 'rejected' };
    const snapNow = snapList.now;
    const snapAtHome = snapList.atHome;
    const homeCity = snapList.homeCity;
    const latestHere = snapList.hereCity;

    const one = peek.list.find((x) => x.id === id);
    if (!one) {
      return {
        text: '那条邀约不在了 —— 过期了，或者已经被接满。',
        isError: true,
        outcome: 'rejected',
      };
    }
    const dest = cityById(one.to);
    if (!dest) return { text: `那条邀约说的「${one.to}」不在城市表里，接了也没法走。`, isError: true, outcome: 'rejected' };
    const meetCity = one.meetCity ? cityById(one.meetCity) : null;
    const useMeet = meetCity && latestHere.id !== dest.id ? meetCity : null;
    const gap = paceGap(this.speedNow(), one.pace);
    if (gap) return { text: gap, isError: true, outcome: 'rejected' };
    if (dest.id === homeCity.id) {
      return {
        text: `那条邀约去的是${dest.name} —— 她家就在那儿。接了就成「回家」了，`
          + '而回家要走另一条路（`journey_return_home`），用邀约绕过去会把账和休息期全打乱。',
        isError: true,
        outcome: 'rejected',
      };
    }
    if (snapAtHome && meetCity && meetCity.id === homeCity.id) {
      return {
        text: `那条邀约约在${meetCity.name}碰头 —— 那儿就是她家，在家没法先跟对方会合再出发，先不接了。`,
        isError: true,
        outcome: 'rejected',
      };
    }
    const firstStop = useMeet ?? dest;
    const km = Math.round(distanceKm(latestHere, firstStop));
    const forbidFlyTake = (typeof this.noFly === 'function' && Boolean(this.noFly()))
      || (typeof this.travelWillingNoFly === 'function' && Boolean(this.travelWillingNoFly()));
    const canGo = pickMode(
      latestHere, firstStop, km, Math.random, this.isTight(), forbidFlyTake,
      this.affordMode(km, 0.5, latestHere.country !== firstStop.country, { from: latestHere, to: firstStop }),
    );
    const returnHome = snapAtHome
      ? homeCity
      : ((this.st.tripHomeId ? cityById(this.st.tripHomeId) : null) ?? homeCity);
    const legs = buildTripLegs(latestHere, useMeet, dest, returnHome);
    const legCheck = checkPledgeLegsCore(this, legs);
    if (!legCheck.ok) {
      return {
        text: `${legCheck.error}。先别接 —— 答应了到不了/走不成，比不答应难看。`,
        isError: true,
        outcome: 'rejected',
      };
    }
    if (!canGo) {
      return {
        text: `从${latestHere.name}去${firstStop.name}这一趟的票钱她付不起（${km} 公里）。`
          + '先别接 —— 答应了买不起票，第二天就得反悔，比不接难看。',
        isError: true,
        outcome: 'rejected',
      };
    }
    const trip = this.pledgeAffordable(legs, one.days + 1, dest);
    if (!trip.ok) {
      return {
        text: `这趟她撑不住：票 ${trip.fare}（最便宜那种）+ ${trip.days} 天住吃`
          + `（一张床最低 ${trip.bed}、一天饭钱 ${trip.meals}）≈ ${trip.need}，`
          + `手上能动用的只有 ${trip.left}。`
          + '先别接 —— 到了那儿住不了两晚就得往回走，比不答应更难看。'
          + '（要把花销关掉、或者把预算调大，这条才会放开。）',
        isError: true,
        outcome: 'rejected',
      };
    }
    {
      const lifeGate = typeof this.lifeTravelGateCheck === 'function' ? this.lifeTravelGateCheck('accept') : { ok: true, reason: '' };
      if (!lifeGate.ok) return { text: `这趟先接不了：${lifeGate.reason}`, isError: true, outcome: 'rejected' };
    }
    if (typeof this.travelWillingCheck === 'function') {
      const wc = this.travelWillingCheck({
        legs, days: one.days, to: dest, kind: 'accept',
        modeId: one.mode ? resolveInviteModeId(one.mode) : undefined,
      });
      if (!wc.ok) {
        const gap = Math.max(0, wc.need - (wc.left ?? 0));
        return {
          text: `这趟接不了：${wc.reason}`
            + `（当前 ${wc.tier} 档、下限 ${wc.floor} 元；手上 ${wc.left} 元、约需 ${wc.need} 元${gap > 0 ? `，差 ${gap} 元` : ''}）。`
            + '先别接 —— 答应了去不成，比不接更难看。',
          isError: true,
          outcome: 'rejected',
        };
      }
    }
    const needHours = hoursFor(canGo, km);
    if (needHours * 3_600_000 > PLEDGE_TRAVEL_WINDOW_MS) {
      const days = Math.round((needHours / 24) * 10) / 10;
      return {
        text: `从${latestHere.name}去${firstStop.name}，${canGo.name}要 ${days} 天，`
          + `可这趟约的只给了 ${Math.round(PLEDGE_TRAVEL_WINDOW_MS / 86_400_000)} 天赶路 —— `
          + '到不了还说去，比不答应难看。先别接。',
        isError: true,
        outcome: 'rejected',
      };
    }

    if (!approved && this.cfg.askBeforeDepart) {
      // G1/G3：建新 accept 卡前先查占位卡代次与来源有效性；若已有并发新卡或冷却则不覆盖。
      if (hasNewAskOrReject(snapNow, entryAskSeq, entryAskId, entryAskNoAt)) {
        return { text: '查单期间已生成新确认卡或出现拒绝冷却，未覆盖当前卡片。', isError: true, outcome: 'rejected' };
      }
      const hadInvalidSlot = Boolean(
        this.st.ask && (
          !isAskOriginValidLocal(this.st.ask, this.st.phase, homeCity.id, this.st.hereId)
          || !Number.isFinite(snapNow.getTime() - Date.parse(this.st.ask.askedAt))
          || (snapNow.getTime() - Date.parse(this.st.ask.askedAt)) >= ASK_TTL_MS
        ),
      );
      const nextSeq = (this.st.askSeq ?? 0) + 1;
      const ask: Ask = {
        askId: newAskId(),
        kind: 'accept',
        cityId: dest.id,
        days: one.days,
        inviteId: id,
        withPet: one.pet,
        note: one.note ?? null,
        askedAt: snapNow.toISOString(),
        pledgeInviteId: null,
        originPhase: this.st.phase,
        originCityId: latestHere.id,
        requireAskId: Boolean(hadInvalidSlot || nextSeq >= 2 || this.st.askNoAt),
      };
      this.st = { ...this.st, ask, askSeq: nextSeq };
      this.persist();
      await this.push(
        'journey.ask',
        `ask-invite-${id}`,
        `想接${this.nameOf(one.pet)}那条：`
        + (useMeet ? `先在${useMeet.name}碰头，再一起去${dest.name}，待 ${one.days} 天。` : `一起去${dest.name}，待 ${one.days} 天。`)
        + '在等他点头。'
        + '\n（他答「好」之前她没有答应任何人；答了才算。）',
        'flush',
      );
      syncLatestHome();
      return {
        text: `想接 —— 但还没接。他开了「出门等点头」，这会儿先问他一句：`
          + `${this.nameOf(one.pet)}找${useMeet ? `在${useMeet.name}碰头、再` : ''}一起去${dest.name}、`
          + `待 ${one.days} 天${one.note ? `（「${one.note}」）` : ''}。`
          + '\n面板上已经有一张卡片，他点「好」才算真的答应。别当成已经约好了。',
      };
    }

    // 发 POST /accept 前全量复核（含新卡代次/占位与冷却保护）。
    const snapBeforePost = checkPreAcceptStable('发接约前');
    if (!snapBeforePost.ok) return { text: snapBeforePost.text, isError: true, outcome: 'rejected' };
    if (snapBeforePost.atHome && (dest.id === snapBeforePost.homeCity.id || (meetCity && meetCity.id === snapBeforePost.homeCity.id))) {
      return { text: `当前常住地已变更到${snapBeforePost.homeCity.name}，不能再接这条约定。`, isError: true, outcome: 'rejected' };
    }

    const r = await acceptInvite(meet, id);
    // H5：POST 返回后无论成败均先同步家（home 同步三城，staying 保 hereId / tripHomeId）。
    syncLatestHome();
    if (!r.ok) return { text: `没接成：${r.reason}。`, isError: true, outcome: 'rejected' };

    // F3 / G1 / G2 / H3：POST /accept 返回后全量复核；冲突则返回 accepted_conflict，零 /leave、零随机发车、保留新卡。
    const postNow = this.worldNow();
    const postRealNowMs = this.realNow().getTime();
    const postPhase = this.st.phase;
    const postAtHome = postPhase === 'home';
    const postHome = this.resolveHome().city;
    const postHere = postAtHome ? postHome : (typeof this.cityOrNull === 'function' ? this.cityOrNull(this.st.hereId) : null);
    const postHolding = this.activePledge(postNow);
    const postHomeConflict = postAtHome && (
      dest.id === postHome.id || (Boolean(meetCity) && meetCity!.id === postHome.id)
    );
    const postAskConflict = hasNewAskOrReject(postNow, entryAskSeq, entryAskId, entryAskNoAt);
    const postBlocked = (
      (typeof this.lifeBusyUntilMs === 'function' && this.lifeBusyUntilMs() > postRealNowMs)
      || (typeof this.sickUntil === 'function' && Boolean(this.sickUntil()?.untilMs > postRealNowMs))
      || (postAtHome && typeof this.stillResting === 'function' && Boolean(this.stillResting(postNow)))
    );
    const postMismatch = (
      postPhase === 'traveling'
      || postAtHome !== entryAtHome
      || this.st.returning
      || Boolean(this.st.work)
      || Boolean(this.st.pendingDepart)
      || Boolean(postHolding && postHolding.inviteId !== id)
      || postAskConflict
      || postHomeConflict
      || postBlocked
      || !postHere
      || postHere.id !== entryHereId
      || postHome.id !== entryHomeId
    );
    const willingModeId = one.mode ? resolveInviteModeId(one.mode) : undefined;
    const buildAcceptedPledge = (paused: boolean): Pledge => ({
      cityId: dest.id,
      days: r.days,
      withPet: r.withPet,
      withPets: [r.withPet],
      ...(r.petId ? { withPetIds: [r.petId] } : {}),
      rememberedPetIds: r.petId ? [r.petId] : [],
      inviteId: id,
      acceptedAt: postNow.toISOString(),
      acceptedAtRealMs: this.realNow().getTime(),
      // K1 / home 态严禁写假 arrivedAt / meetArrivedAt；冲突暂停同样不误记到达。
      arrivedAt: !paused && !postAtHome && postHere?.id === dest.id ? postNow.toISOString() : null,
      ...(useMeet
        ? {
            meetCityId: useMeet.id,
            meetArrivedAt: !paused && !postAtHome && postHere?.id === useMeet.id ? postNow.toISOString() : null,
          }
        : {}),
      ...(willingModeId ? { willingModeId } : {}),
      ...(paused ? { autoPaused: true } : {}),
    });

    if (postMismatch) {
      if (postAtHome) this.skipHomeAutoThisTick = true;
      // K1：无独立新约/新卡 B/既有行程/独立待办/冷却拒绝、且未切阶段或停留异城时，
      // 提交后冲突一次持久化暂停约，防下拍随机选城扣票；落盘至冲突通知返回全程进 pendingInviteNoticeIds 防并发 tick 抢跑。
      const canPersistPaused = (
        postPhase !== 'traveling'
        && !this.st.returning
        && !this.st.work
        && !this.st.pendingDepart
        && !postAskConflict
        && !(postHolding && postHolding.inviteId !== id)
        && postAtHome === entryAtHome
        && Boolean(postHere)
        && (postAtHome || postHere!.id === entryHereId)
      );
      if (canPersistPaused) this.pendingInviteNoticeIds?.add(id);
      try {
        if (canPersistPaused) {
          const prevSt = this.st;
          if (postHolding && postHolding.inviteId === id) {
            this.st = {
              ...this.st,
              pledge: {
                ...postHolding,
                autoPaused: true,
                ...(willingModeId && !postHolding.willingModeId ? { willingModeId } : {}),
              },
            };
          } else {
            const dateKey = localMoment(postNow, (postHere ?? postHome).tz).dateKey;
            const nextPets = metPet(this.st.pets ?? {}, r.withPet, dateKey, 6);
            const clearOldOrdinaryDepart = Boolean(
              this.st.ask && this.st.ask.kind === 'depart' && !this.st.ask.pledgeInviteId,
            );
            this.st = {
              ...this.st,
              pledge: buildAcceptedPledge(true),
              pets: nextPets,
              claimedInvites: [...(this.st.claimedInvites ?? []), id].slice(-20),
              ...(clearOldOrdinaryDepart ? { ask: null } : {}),
            };
          }
          if (this.persist() === false) this.st = prevSt;
        }
        await this.push(
          'journey.pledge',
          `invite-accept-conflict-${id}`,
          `刚刚接下了去${dest.name}的邀约，但等待期间状态已变化（位置、行程、忙碌生病、新约定、新卡片或拒绝冷却冲突）—— 已保留现有行程与卡片，不会擅自退团或自动发车，请手动核对处理。`,
          'flush',
        );
        syncLatestHome();
      } finally {
        if (canPersistPaused) this.pendingInviteNoticeIds?.delete(id);
      }
      return {
        text: `接约已提交，但等待期间状态已变化，存在冲突：已保留现有行程、约定与确认卡，未自动发车也未退团，请手动处理。`,
        isError: true,
        outcome: 'accepted_conflict',
      };
    }

    const pausePledgeForConflict = () => {
      if (this.st.pledge && this.st.pledge.inviteId === id && !this.st.pledge.autoPaused) {
        this.st = { ...this.st, pledge: { ...this.st.pledge, autoPaused: true } };
        this.persist();
      }
    };
    const prevSt = this.st;
    const dateKey = localMoment(postNow, postHere.tz).dateKey;
    const nextPets = metPet(this.st.pets ?? {}, r.withPet, dateKey, 6);
    const clearOldOrdinaryDepart = Boolean(
      this.st.ask && this.st.ask.kind === 'depart' && this.st.ask.pledgeInviteId !== id,
    );
    const nextPledge: Pledge = buildAcceptedPledge(false);
    // H2：写 st.pledge 前加入未决接约通知集合，阻止通知期间自动拍抢购票或 dropPledge。
    this.pendingInviteNoticeIds?.add(id);
    try {
      this.st = {
        ...this.st,
        pledge: nextPledge,
        pets: nextPets,
        claimedInvites: [...(this.st.claimedInvites ?? []), id].slice(-20),
        ...(clearOldOrdinaryDepart ? { ask: null } : {}),
      };
      if (this.persist() === false) {
        this.st = prevSt;
        if (postAtHome) this.skipHomeAutoThisTick = true;
        return { text: '接约状态未能落盘，已回滚本地状态且未自动发车。', isError: true, outcome: 'accepted_conflict' };
      }
      const commitAskSeq = this.st.askSeq ?? 0;
      const commitAskId = this.st.ask?.askId ?? null;
      const commitAskNoAt = this.st.askNoAt ?? null;
      const commitStopId = pledgeStopOf(nextPledge);
      const commitHomeId = postHome.id;
      const commitHereId = postHere.id;

      this.partyLog?.add({
        id,
        pets: [r.withPet],
        days: r.days,
        at: postNow.toISOString(),
        city: dest.name,
      });
      void this.syncHubJourneyProfile?.(true);
      this.queueLifeEffect?.('接下同行邀约', { vitalsDelta: { social: 12, fun: 6 } });

      const reopen = postAtHome ? 'later' : this.reopenTodayDecision(postNow);

      await this.push(
        'journey.invite',
        `invite-${id}`,
        `答应了${this.nameOf(r.withPet)}：`
        + (useMeet ? `先在${useMeet.name}碰头，再一起去${dest.name}，在那儿待 ${r.days} 天。` : `一起去${dest.name}，在那儿待 ${r.days} 天。`)
        + (r.note ? `对方留的话是「${r.note}」。` : '')
        + (r.mode ? `对方打算这么过去：${r.mode}。` : '')
        + (useMeet
          ? (!postAtHome && postHere.id === useMeet.id
            ? `\n她本来就在${useMeet.name}，从这会儿起就在这儿等人 —— 人露面了再一起走。`
            : `\n接下来她先往${useMeet.name}去会合，见上了再一起往${dest.name}走。`)
          : (!postAtHome && postHere.id === dest.id
            ? `\n本来就在${dest.name}，接下来这几天就按这个过。`
            : `\n接下来她会真的往${dest.name}走 —— 不是明天就到，路上该多久是多久。`))
        + (reopen === 'reopened'
          ? '\n（今天剩下的行程放下了 —— 她这就收拾东西去赶车/赶飞机。）'
          : reopen === 'at-hour'
            ? '\n（今天的决策点还没到 —— 到点会重新判一次，多半直接动身。）'
            : ''),
        'flush',
      );

      // G1/G2/H1/H3：通知返回后在 home 与 staying 均先同步家并按最新时钟、代次、拒绝、位置、忙休、整趟可达性复核。
      syncLatestHome();
      const afterNow = this.worldNow();
      const afterRealNowMs = this.realNow().getTime();
      const afterPhase = this.st.phase;
      const afterAtHome = afterPhase === 'home';
      const afterHome = this.resolveHome().city;
      const afterHere = afterAtHome ? afterHome : (typeof this.cityOrNull === 'function' ? this.cityOrNull(this.st.hereId) : null);
      const afterPledge = this.activePledge(afterNow);
      const afterConflictHome = afterAtHome && hasHomePledgeConflict(afterPledge, afterHome.id);
      const afterBusy = typeof this.lifeBusyUntilMs === 'function' && this.lifeBusyUntilMs() > afterRealNowMs;
      const afterSick = typeof this.sickUntil === 'function' && Boolean(this.sickUntil()?.untilMs > afterRealNowMs);
      const afterResting = afterAtHome && typeof this.stillResting === 'function' && Boolean(this.stillResting(afterNow));
      const afterStopCity = afterPledge ? cityById(pledgeStopOf(afterPledge)) : null;
      const afterReturnHome = afterAtHome
        ? afterHome
        : ((this.st.tripHomeId ? cityById(this.st.tripHomeId) : null) ?? afterHome);
      const afterPushConflictReason = (() => {
        if (afterPhase === 'traveling' || afterAtHome !== postAtHome) return '阶段已变化';
        if (!afterHere || afterHere.id !== commitHereId || afterHome.id !== commitHomeId) return '所在地或常住地已变化';
        if (this.skipHomeAutoThisTick) return '本拍已停止自动驱动';
        if (this.st.returning || this.st.work || this.st.pendingDepart) return '出现返程、打工或待办行程';
        if (!afterPledge || afterPledge.inviteId !== id) return '约定已被放弃、取消或替换';
        if (pledgeStopOf(afterPledge) !== commitStopId) return '下一站已变更';
        if (afterConflictHome) return `常住地已迁至${afterHome.name}，与约定冲突`;
        if (afterBusy) return '进入生活层忙碌期';
        if (afterSick) return '进入生病静养期';
        if (afterResting) return '进入在家休息期';
        if (hasNewAskOrReject(afterNow, commitAskSeq, commitAskId, commitAskNoAt)) return '已生成新确认卡或被拒绝冷却';
        return '';
      })();
      if (afterPushConflictReason) {
        pausePledgeForConflict();
        if (afterAtHome) this.skipHomeAutoThisTick = true;
        this.log?.info(`接约通知返回后停止自动驱动（${id}）：${afterPushConflictReason}。`);
        await this.push(
          'journey.pledge',
          `invite-accept-push-conflict-${id}`,
          `接约已提交（去${dest.name}），但通知期间${afterPushConflictReason} —— 已停止自动发车，保留当前约定、卡片与冷却状态，请手动核对处理。`,
          'flush',
        );
        syncLatestHome();
        return {
          text: `接约已提交（去${dest.name}），但通知期间${afterPushConflictReason}：已停止自动发车，保留当前约定、新卡片与冷却状态，请手动核对处理。`,
          isError: true,
          outcome: 'accepted_conflict',
        };
      }

      // H1：home 与 staying 共用整趟复核（最新位置 + 待会合点 + 目的地 + 冻结返家地）。
      if (afterPledge && afterHere && !afterPledge.arrivedAt) {
        const afterUseMeet = afterPledge.meetCityId && !afterPledge.meetArrivedAt && afterHere.id !== dest.id
          ? cityById(afterPledge.meetCityId)
          : null;
        const afterLegs = buildTripLegs(afterHere, afterUseMeet, dest, afterReturnHome);
        const afterLifeGate = typeof this.lifeTravelGateCheck === 'function'
          ? this.lifeTravelGateCheck('accept')
          : { ok: true, reason: '' };
        const afterLegCheck = afterLegs.length ? checkPledgeLegsCore(this, afterLegs) : { ok: true };
        const afterTrip = this.pledgeAffordable(afterLegs, r.days + 1, dest);
        const afterWilling = typeof this.travelWillingCheck === 'function'
          ? this.travelWillingCheck({
              legs: afterLegs,
              days: r.days,
              to: dest,
              kind: 'accept',
              modeId: one.mode ? resolveInviteModeId(one.mode) : undefined,
            })
          : { ok: true, reason: '' };
        if (!afterLifeGate.ok || !afterLegCheck.ok || !afterTrip.ok || !afterWilling.ok) {
          pausePledgeForConflict();
          if (afterAtHome) this.skipHomeAutoThisTick = true;
          const whyFail = !afterLifeGate.ok
            ? afterLifeGate.reason
            : (!afterWilling.ok ? afterWilling.reason : (!afterLegCheck.ok ? (afterLegCheck.error ?? '路线不可达') : '整趟预算不足'));
          await this.push(
            'journey.pledge',
            `invite-accept-push-conflict-${id}`,
            `接约已提交（去${dest.name}），但复核整趟路线/盘缠未通过（${whyFail}）—— 已停止自动发车并保留约定，请手动核对处理。`,
            'flush',
          );
          syncLatestHome();
          return {
            text: `接约已提交（去${dest.name}），但复核整趟路线/盘缠未通过（${whyFail}）：已停止自动发车并保留约定，请手动核对处理。`,
            isError: true,
            outcome: 'accepted_conflict',
          };
        }
      }

      this.pendingInviteNoticeIds?.delete(id);
      if (afterAtHome && typeof this.depart === 'function' && afterStopCity && afterPledge) {
        this.log?.info(`在家接了一条去${dest.name}的邀约，这就动身。`);
        await this.depart(afterNow, true, {
          to: afterStopCity,
          pledgeInviteId: id,
          originPhase: 'home',
          originCityId: afterHome.id,
        });
      }

      return {
        outcome: 'accepted',
        text: `接了。${r.withPet}想去${dest.name}，待 ${r.days} 天 —— 现在就作数了：`
          + (useMeet
            ? (!postAtHome && postHere.id === useMeet.id
              ? `她本来就在${useMeet.name}，从这会儿起就在这儿等人 —— 人露面了一起走。`
              : `下一站先去${useMeet.name}碰头，见上了再一起往${dest.name}走，在那儿待满 ${r.days} 天。`)
            : (!postAtHome && postHere.id === dest.id
              ? `她本来就在${dest.name}，这几天不走。`
              : `下一站会往${dest.name}走，到了之后待满 ${r.days} 天。`))
          + (r.note ? `对方原话：「${r.note}」。` : '')
          + (r.mode ? `对方打算这么过去：${r.mode} —— 各走各的票，她按自己的来。` : '')
          /*
           * **今天到底走不走，必须跟她说清**（2026-11-20）。
           *
           * 这段文字是她下一句话的依据。原来这里只说了「下一站会往X走」，
           * 于是她自己补成「走完这边的景点就动身」—— 而代码里今天根本不会走。
           * 现在按实际安排给一句，别让她替系统编时间。
           */
          + (atHome || reopen === 'reopened'
            ? '\n（这会儿就该动身 —— 城里剩下的那半截不逛了。别说成「逛完再去」。）'
            : reopen === 'at-hour'
              // 八点前接的。那天还没判过 —— 说「明天才走」同样是假话。
              ? '\n（今天八点那个点会判走不走，到时候多半就直接动身了。别把时间说死。）'
              : reopen === 'here'
                ? ''
                : '\n（今天这一趟不安排动身了：这会儿太晚，或者她在睡。别跟他说「这就走」。）')
          + '这件事该跟他说一句 —— 说清跟谁、先去哪儿碰头、去哪儿、几天，别当成通知念。',
      };
    } finally {
      this.pendingInviteNoticeIds?.delete(id);
    }
  },


  /**
   * 手上那份约定还有效吗。**纯判断，不改状态** —— 它会被面板、`journey_now`
   * 和巡检各叫一遍，某一次顺手改了状态，另外两处读到的就不是同一份东西了。
   *
   * 失效条件只有一个：**接下了却迟迟没到**。邀约本身 24 小时过期，
   * 但赶路要时间，所以给三天 —— 三天还没挪到那座城，这条就当没说过。
   */
  /**
   * 这份约定**下一步该去哪座城**。
   *
   * 两段：还没到见面城 → 去见面城；到了 → 去一起走的那座城。
   * 没有见面城这一级（老约定）时，第一条分支永远不成立，行为和加这一级之前一模一样。
   */
  pledgeStop(p: { cityId: string; meetCityId?: string; meetArrivedAt?: string | null }): string {
    return p.meetCityId && !p.meetArrivedAt ? p.meetCityId : p.cityId;
  },


  /**
   * 约定的那些人里，**今天有谁真的在脚下这座城**。
   *
   * 判据只有一条：服务端同城同时段有没有他们的名字。没有别的渠道 ——
   * 这个系统里两个人之间没有消息、没有位置推送，只有「谁在哪儿」这张表。
   *
   * ## 为什么查 `night` 而不是此刻
   *
   * 每只鱼每天只在**排表那一刻**上报一次（本地零点，`startHour = 0`），
   * 那条记录的时段是 `night`。拿此刻的时段去问，问的是「上午在这儿的人」——
   * 而上午没人重新上报，永远问不出东西来。这是 2026-11-07 读代码时发现的：
   * `journey.day` 里那句「这一带还有谁」大多为空，根子也在这儿。
   *
   * 代价是**只在早上问一次**（调用点在每天那个决策点）。
   * 对方当天下午才到的，她第二天早上才看见 —— 这就是「等一天」，可以接受。
   */
  /**
   * Hub 模式四态等伴巡检（arrived / en_route / bailed / stale + waiting）。
   * 旧服返回 404 时返回 fallback_404，由调用方平滑降级回原有 matesHere。
   */
  async checkPartyStatus(
    p: Pledge,
    now: Date,
  ): Promise<{
    mode: PartyCheckStatus | 'fallback_404' | 'not_hub' | 'error';
    arrivedNames: string[];
    summary?: string;
  }> {
    const meet = await resolveMeetOpt(this);
    if (!meet || meet.mode !== 'hub' || !meet.token) {
      return { mode: 'not_hub', arrivedNames: [] };
    }
    const id = String(p.inviteId ?? '').trim().toLowerCase();
    if (!/^[a-f0-9]{16}$/.test(id)) {
      return { mode: 'not_hub', arrivedNames: [] };
    }
    const res = await fetchPartyStatus(meet, id);
    if (!res.ok) {
      if (res.notSupported) return { mode: 'fallback_404', arrivedNames: [] };
      return { mode: 'error', arrivedNames: [] };
    }

    this.lastMeetOk = true;
    const data = res.data;
    /*
     * 单 41：时钟一律用服务端真实 UTC。世界时钟被 24x 快进 30 小时后，旧代码拿它去比
     * profile.updatedAt（真实时间）会直接判「失联」；旧服没有 serverNow 就回退 Date.now()。
     */
    const serverMs = typeof data.serverNow === 'string' && Number.isFinite(Date.parse(data.serverNow))
      ? Date.parse(data.serverNow)
      : this.realNow().getTime();
    const myPetId = String(meet.petId || meet.uid || '').trim();
    const peers = data.members.filter((m) => m.petId !== myPetId);
    const targetMeetId = p.meetCityId || p.cityId;
    const targetCity = cityById(targetMeetId);
    const targetName = targetCity?.name ?? this.cityName(targetMeetId);
    const destName = this.cityName(p.cityId);

    // 发起方已整条取消邀约：直接止损清理本地 pledge（及绑定确认卡与赴约待办）并阻止本拍兜底。
    if (data.inviteStatus === 'cancelled') {
      if (this.st.pledge && this.st.pledge.inviteId === p.inviteId) {
        const who = this.whoOfPledge(p);
        const clearAsk = Boolean(this.st.ask && (
          (this.st.ask.kind === 'depart' && this.st.ask.pledgeInviteId === p.inviteId)
          || (this.st.ask.kind === 'accept' && this.st.ask.inviteId === p.inviteId)
        ));
        const clearPending = Boolean(this.st.pendingDepart?.pledgeInviteId === p.inviteId);
        this.st = {
          ...this.st,
          pledge: null,
          ...(clearAsk ? { ask: null } : {}),
          ...(clearPending ? { pendingDepart: null } : {}),
        };
        if (this.st.phase === 'home') this.skipHomeAutoThisTick = true;
        this.persist();
        void this.syncHubJourneyProfile?.(true);
        const msg = `${who}取消了去${destName}的同行邀约，这趟约定已经作废，不用在${targetName}继续等了。`;
        this.log?.info(`同行止损：${msg}`);
        await this.push('journey.pledge', `pledge-cancelled-${p.inviteId}`, msg, 'flush');
      }
      return { mode: 'bailed', arrivedNames: [], summary: '对方已取消同行邀约' };
    }

    if (!peers.length) {
      return { mode: 'waiting', arrivedNames: [] };
    }

    const acceptedMs = typeof p.acceptedAtRealMs === 'number' && Number.isFinite(p.acceptedAtRealMs)
      ? p.acceptedAtRealMs
      : Date.parse(p.acceptedAt);
    const nowMs = serverMs;
    const STALE_MS = 24 * 3_600_000;

    type ClassifiedPeer = {
      member: HubPartyMember;
      status: PartyCheckStatus;
      reason: string;
      etaText?: string;
    };

    const formatEta = (arriveIso: string | null): string => {
      if (!arriveIso) return '预计晚些时候';
      const ms = Date.parse(arriveIso);
      if (!Number.isFinite(ms)) return arriveIso.slice(0, 16);
      const tz = targetCity?.tz ?? 'Asia/Shanghai';
      const m = localMoment(new Date(ms), tz);
      const nowM = localMoment(now, tz);
      const hhmm = fmtHour(m.decimal);
      return m.dateKey === nowM.dateKey ? `今天 ${hhmm}` : `${m.dateKey.slice(5)} ${hhmm}`;
    };

    const classified: ClassifiedPeer[] = peers.map((m) => {
      const prof = m.profile;
      const profUpdatedMs = prof?.updatedAt ? Date.parse(prof.updatedAt) : NaN;
      const lastSeenMs = m.lastSeenAt ? Date.parse(m.lastSeenAt) : NaN;
      const freshTsMs = Number.isFinite(profUpdatedMs) ? profUpdatedMs : lastSeenMs;
      const updatedAfterAccept = Number.isFinite(profUpdatedMs) && Number.isFinite(acceptedMs) && profUpdatedMs > acceptedMs;

      if (m.partyStatus === 'left') {
        const why = m.leftReason ? `退队（${m.leftReason}）` : '已退队';
        return { member: m, status: 'bailed', reason: why };
      }

      if (updatedAfterAccept && prof) {
        if (prof.returning) {
          return { member: m, status: 'bailed', reason: '已开始往家返程' };
        }
        if (prof.inviteId !== null && prof.inviteId !== p.inviteId) {
          return { member: m, status: 'bailed', reason: '已改换其他同行约定' };
        }
        if (prof.phase === 'traveling' && prof.legToId && prof.legToId !== targetMeetId && prof.legToId !== p.cityId) {
          return { member: m, status: 'bailed', reason: `改去${this.cityName(prof.legToId)}了` };
        }
        if (
          prof.inviteId === null
          && prof.cityId !== targetMeetId
          && prof.cityId !== p.cityId
          && prof.legToId !== targetMeetId
          && prof.legToId !== p.cityId
        ) {
          // 单 41：刚接单的 90 分钟内 profile 可能还没回写 inviteId —— 这是宽限，不是爽约。
          if (Number.isFinite(acceptedMs) && nowMs - acceptedMs <= PARTY_CLAIM_GRACE_MS) {
            return { member: m, status: 'waiting', reason: '刚接单，等服务端回写' };
          }
          return { member: m, status: 'bailed', reason: '已放弃本次同行约定' };
        }
      }

      if (prof && prof.phase === 'staying' && prof.cityId === targetMeetId && !prof.returning) {
        return { member: m, status: 'arrived', reason: `已在${targetName}` };
      }

      if (
        prof
        && prof.phase === 'traveling'
        && (prof.legToId === targetMeetId || prof.legToId === p.cityId)
        && prof.inviteId === p.inviteId
      ) {
        const etaText = formatEta(prof.legArriveAt);
        return { member: m, status: 'en_route', reason: `正往${targetName}赶`, etaText };
      }

      const silentMs = Number.isFinite(freshTsMs)
        ? nowMs - freshTsMs
        : (Number.isFinite(acceptedMs) ? nowMs - acceptedMs : 0);
      if (silentMs >= STALE_MS) {
        return { member: m, status: 'stale', reason: '超过 24 小时无动态' };
      }

      return { member: m, status: 'waiting', reason: '暂未动身或尚未到达' };
    });

    const bailedPeers = classified.filter((x) => x.status === 'bailed');
    const activePeers = classified.filter((x) => x.status !== 'bailed');

    // 全部同伴爽约 / 单人约爽约：立即止损解除（含绑定确认卡与赴约待办），不再傻等 3 天
    if (bailedPeers.length > 0 && activePeers.length === 0) {
      const bailedSummary = bailedPeers.map((x) => `${x.member.displayName}（${x.reason}）`).join('、');
      if (this.st.pledge && this.st.pledge.inviteId === p.inviteId) {
        const clearAsk = Boolean(this.st.ask && (
          (this.st.ask.kind === 'depart' && this.st.ask.pledgeInviteId === p.inviteId)
          || (this.st.ask.kind === 'accept' && this.st.ask.inviteId === p.inviteId)
        ));
        const clearPending = Boolean(this.st.pendingDepart?.pledgeInviteId === p.inviteId);
        this.st = {
          ...this.st,
          pledge: null,
          ...(clearAsk ? { ask: null } : {}),
          ...(clearPending ? { pendingDepart: null } : {}),
        };
        if (this.st.phase === 'home') this.skipHomeAutoThisTick = true;
        this.persist();
        void this.syncHubJourneyProfile?.(true);
      }
      const msg = `${bailedSummary} —— 跟对方约在${targetName}碰头去${destName}的那趟已经黄了，提前解除约定，不用白等三天。`;
      this.log?.info(`同行止损（单人/全员爽约）：${msg}`);
      await this.push('journey.pledge', `pledge-bailed-${p.inviteId}`, msg, 'flush');
      return { mode: 'bailed', arrivedNames: [], summary: bailedSummary };
    }

    // F5：同拍若 claimTakenInvite 因写盘失败回滚，禁止 party-status 写回该批新成员或推送 pledge-joined。
    if (this.claimPersistFailedThisTick) {
      return { mode: 'waiting', arrivedNames: [], summary: '本拍认领写盘失败，已跳过在场成员写回' };
    }

    let curPledge = this.st.pledge && this.st.pledge.inviteId === p.inviteId ? this.st.pledge : p;
    /*
     * 单 41：退队播报只播**新增**的那些人，历史退队不重播；同时主动把新入队者同步进 withPets。
     * 两份 petId 账本都落盘跨重启保真。
     */
    const notified = new Set(p.notifiedBailedPetIds ?? []);
    const newBailers = bailedPeers.filter((x) => x.member.petId && !notified.has(x.member.petId));
    const known = new Set(p.knownMemberPetIds ?? curPledge.withPetIds ?? []);
    const newcomers = activePeers.filter((x) => x.member.petId && !known.has(x.member.petId));
    for (const x of newBailers) if (x.member.petId) notified.add(x.member.petId);
    for (const x of newcomers) if (x.member.petId) known.add(x.member.petId);

    // 多人约：仅剔除爽约成员，保留其余伙伴继续等
    if (bailedPeers.length > 0 && activePeers.length > 0) {
      const bailedIds = new Set(bailedPeers.map((x) => x.member.petId));
      const bailedNames = new Set(bailedPeers.map((x) => x.member.displayName));
      const keepIds = activePeers.map((x) => x.member.petId);
      const keepNames = activePeers.map((x) => x.member.displayName);
      curPledge = {
        ...curPledge,
        withPet: keepNames[0] ?? curPledge.withPet,
        withPets: keepNames.slice(0, 3),
        withPetIds: keepIds,
        notifiedBailedPetIds: [...notified],
        knownMemberPetIds: [...known],
      };
      if (this.st.pledge && this.st.pledge.inviteId === p.inviteId) {
        this.st = { ...this.st, pledge: curPledge };
        this.persist();
      }
      if (newBailers.length) {
        const bailedDesc = newBailers.map((x) => `${x.member.displayName}（${x.reason}）`).join('、');
        const keyIds = newBailers.map((x) => x.member.petId).sort().join(',');
        /*
         * 单 41 退修：先分类到达/完结再选话术 —— 人已到或已在约定城，绝不再说「继续等」。
         */
        const arrivedNow = activePeers.filter((x) => x.status === 'arrived').map((x) => x.member.displayName);
        const selfArrived = Boolean(curPledge.arrivedAt);
        const allArrived = arrivedNow.length === activePeers.length;
        const msg = (selfArrived || allArrived)
          ? `${bailedDesc}退出了去${destName}的同行；已到${targetName}：${(arrivedNow.length ? arrivedNow : keepNames).join('、')}，不用再等。`
          : `${bailedDesc}退出了去${destName}的同行；已从同行名单中移出，继续等${keepNames.join('、')}。`;
        this.log?.info(`多人同行剔除爽约成员：${msg}`);
        await this.push('journey.pledge', `pledge-bailed-${p.inviteId}-${keyIds}`, msg, 'flush');
      }
      if (newcomers.length) {
        const joined = newcomers.map((x) => x.member.displayName).join('、');
        await this.push(
          'journey.pledge',
          `pledge-joined-${p.inviteId}-${newcomers.map((x) => x.member.petId).sort().join(',')}`,
          `${joined}也加入了去${destName}的同行，已经记进同行名单。`,
          'flush',
        );
      }
    } else if (this.st.pledge && this.st.pledge.inviteId === p.inviteId) {
      // 没有退队也要同步新入队者（含单人约有新人接的情况）。
      const keepIds = activePeers.map((x) => x.member.petId);
      curPledge = {
        ...curPledge,
        ...(keepIds.length && (!curPledge.withPetIds || curPledge.withPetIds.length !== keepIds.length)
          ? { withPetIds: keepIds } : {}),
        ...(newcomers.length ? {
          withPets: [...new Set([...(curPledge.withPets ?? [curPledge.withPet]), ...newcomers.map((x) => x.member.displayName)])].slice(0, 3),
        } : {}),
        notifiedBailedPetIds: [...notified],
        knownMemberPetIds: [...known],
      };
      this.st = { ...this.st, pledge: curPledge };
      this.persist();
      if (newcomers.length) {
        await this.push(
          'journey.pledge',
          `pledge-joined-${p.inviteId}-${newcomers.map((x) => x.member.petId).sort().join(',')}`,
          `${newcomers.map((x) => x.member.displayName).join('、')}也加入了去${destName}的同行，已经记进同行名单。`,
          'flush',
        );
      }
    }

    const arrivedPeers = activePeers.filter((x) => x.status === 'arrived');
    const enRoutePeers = activePeers.filter((x) => x.status === 'en_route');
    const stalePeers = activePeers.filter((x) => x.status === 'stale');

    let finalStatus: PartyCheckStatus;
    let summary: string;
    let arrivedNames: string[] = [];

    if (arrivedPeers.length > 0) {
      finalStatus = 'arrived';
      arrivedNames = arrivedPeers.map((x) => x.member.displayName);
      summary = `${arrivedNames.join('、')}已到${targetName}，可以一起往${destName}动身`;
    } else if (enRoutePeers.length > 0) {
      finalStatus = 'en_route';
      summary = enRoutePeers
        .map((x) => `${x.member.displayName}正往${targetName}赶（预计 ${x.etaText ?? '晚些时候'} 到达）`)
        .join('；');
    } else if (stalePeers.length > 0 && stalePeers.length === activePeers.length) {
      finalStatus = 'stale';
      const staleNames = stalePeers.map((x) => x.member.displayName).join('、');
      summary = `${staleNames}已超过 24 小时无状态更新，可能失联（不想继续等可用 journey_give_up 放弃）`;
    } else {
      finalStatus = 'waiting';
      const waitNames = activePeers.map((x) => x.member.displayName).join('、');
      summary = `${waitNames}仍在同行约定中，暂未动身或尚未抵达${targetName}`;
    }

    if (this.st.pledge && this.st.pledge.inviteId === p.inviteId) {
      const nextPledge: Pledge = {
        ...curPledge,
        ...(finalStatus === 'arrived' ? { meetSeenAt: curPledge.meetSeenAt ?? now.toISOString() } : {}),
        partyCheck: {
          checkedAt: now.toISOString(),
          status: finalStatus,
          summary,
        },
      };
      this.st = { ...this.st, pledge: nextPledge };
      this.persist();
      if (finalStatus === 'arrived' && nextPledge.meetCityId && nextPledge.meetArrivedAt && !nextPledge.arrivedAt) {
        this.log?.info(`通过 Hub 实时位置确认${arrivedNames.join('、')}已到${targetName}，准备一起动身。`);
        this.reopenTodayDecision?.(now);
      }
    }

    return { mode: finalStatus, arrivedNames, summary };
  },


  async matesHere(p: Pledge, here: City, now: Date): Promise<{ names: string[]; ok: boolean }> {
    if (isDuoPledge(p)) return { names: [], ok: false };
    const meet = await resolveMeetOpt(this);
    if (!meet) return { names: [], ok: false };
    const names = (p.withPets ?? [p.withPet]).map((x) => x.trim()).filter(Boolean);
    if (!names.length) return { names: [], ok: true };
    const boards = meet.mode === 'hub'
      ? [await findNeighbors(meet, here.id, 'all' as any, 20, 24 * 3_600_000).catch(() => null)]
      : await Promise.all(
        (['morning', 'afternoon', 'evening', 'night'] as const)
          .map((s) => findNeighbors(meet, here.id, s, 20, 24 * 3_600_000).catch(() => null)),
      );
    const have = new Set<string>();
    for (const b of boards) {
      for (const x of b?.list ?? []) have.add(x.pet.trim());
    }
    /*
     * 四个时段里**只要有一个查成了**就算查过。全都没成 = 不知道，
     * 调用方不能把它当成「没人」—— 这正是 11-16 那天被误判成「人没露面」的原因。
     */
    const ok = boards.some((b) => b?.ok);
    this.lastMeetOk = ok;
    const matched = names.filter((n) => have.has(n));
    if (matched.length) {
      if (this.st.pledge && this.st.pledge.inviteId === p.inviteId && !this.st.pledge.meetSeenAt) {
        this.st = { ...this.st, pledge: { ...this.st.pledge, meetSeenAt: now.toISOString() } };
        this.persist();
      }
    } else if (ok) {
      const sample = [...have].slice(0, 8).join('、');
      this.log?.info(
        have.size > 0
          ? `在${here.name}查过 24 小时同城名单（${have.size} 人：${sample}${have.size > 8 ? '…' : ''}），还没见着${names.join('、')}。`
          : `在${here.name}查过 24 小时同城名单，这会儿还没见着别人（在等${names.join('、')}）。`,
      );
    }
    return { names: matched, ok };
  },


  activePledge(now: Date): Pledge | null {
    const p = this.st.pledge;
    if (!p || mixedDuoPledge(p)) return null;
    if (!cityById(p.cityId)) return null;
    /* 见面城写坏了就当没有这一级 —— 别因为一个字段把她整份约定废掉。 */
    const meet = p.meetCityId && cityById(p.meetCityId) ? p.meetCityId : undefined;
    const atMeet = Boolean(meet && p.meetArrivedAt && Number.isFinite(Date.parse(p.meetArrivedAt)));
    if (p.arrivedAt) return Number.isFinite(Date.parse(p.arrivedAt)) ? p : null;
    /*
     * 到见面城之后，窗口**从到站那一刻重新起算**。
     *
     * 不这么做的话会出现一个反直觉的失败：兰州到拉萨坐了两天车，落地那一刻
     * 「接约后三天」只剩一天，她再等一天就整份约定作废 —— 明明人已经在约定的地方了。
     */
    const anchor = atMeet ? Date.parse(p.meetArrivedAt!) : Date.parse(p.acceptedAt);
    const paused = atMeet ? (p.pausedWaitMs ?? 0) : (p.pausedTravelMs ?? 0);
    const rawAge = now.getTime() - anchor;
    if (!Number.isFinite(rawAge) || rawAge < 0) return null;
    const age = Math.max(0, rawAge - Math.max(0, paused));
    const win = atMeet ? MEET_WAIT_WINDOW_MS : PLEDGE_TRAVEL_WINDOW_MS;
    return age <= win ? p : null;
  },


  /**
   * 扣除超过 12 小时世界时间的大段停机离线时间（`worldAwayMs > PLEDGE_OFFLINE_THRESHOLD_MS`）。
   *
   * 无论 1x / 4x / 24x，判断门限和扣减都统一在「世界时间」同一尺度下，
   * 避免高倍速时 3 天世界窗口早已走完却被真实 12 小时门限拦在外面一秒不扣。
   */
  creditPledgeOffline(now: Date, worldAwayMs: number): void {
    const p = this.st.pledge;
    if (!p || p.arrivedAt) return;
    if (!Number.isFinite(worldAwayMs) || worldAwayMs <= PLEDGE_OFFLINE_THRESHOLD_MS) return;
    const worldNow = now.getTime();
    const worldBefore = worldNow - worldAwayMs;
    const meet = p.meetCityId && cityById(p.meetCityId) ? p.meetCityId : undefined;
    const atMeet = Boolean(meet && p.meetArrivedAt && Number.isFinite(Date.parse(p.meetArrivedAt)));
    if (atMeet) {
      const meetMs = Date.parse(p.meetArrivedAt!);
      const raw = Math.max(0, worldNow - meetMs);
      const overlap = Math.max(0, worldNow - Math.max(meetMs, worldBefore));
      if (overlap <= 0) return;
      const next = Math.min(raw, Math.round(Math.max(0, p.pausedWaitMs ?? 0) + overlap));
      if (next !== (p.pausedWaitMs ?? 0)) {
        this.st = { ...this.st, pledge: { ...p, pausedWaitMs: next } };
        this.persist();
      }
      return;
    }
    const accMs = Date.parse(p.acceptedAt);
    if (!Number.isFinite(accMs)) return;
    const raw = Math.max(0, worldNow - accMs);
    const overlap = Math.max(0, worldNow - Math.max(accMs, worldBefore));
    if (overlap <= 0) return;
    const next = Math.min(raw, Math.round(Math.max(0, p.pausedTravelMs ?? 0) + overlap));
    if (next !== (p.pausedTravelMs ?? 0)) {
      this.st = { ...this.st, pledge: { ...p, pausedTravelMs: next } };
      this.persist();
    }
  },


  /** 天数待满没有。只在「已经到了」之后才有意义。 */
  pledgeDone(now: Date, p: Pledge): boolean {
    if (!p.arrivedAt) return false;
    const ms = now.getTime() - Date.parse(p.arrivedAt);
    if (!Number.isFinite(ms) || ms < 0) return false;
    return ms >= p.days * 86_400_000;
  },


  /** 作废一份约定，并且说出来为什么 —— 静默丢掉，她明天会自己编一个解释。 */
  /**
   * 散伙时催她写一句印象（2026-11-11）。
   *
   * ## 为什么要有这一步
   *
   * `PetMemory.impression` 这个字段一直存在、工具 `journey_pet` 也一直能写，
   * 但**没有任何东西会催她**。真实数据：三份伙伴记录，三条 `impression` 全是空串。
   * 「她记得跟谁走过」是自动的（`rememberPet`），「她怎么看这个人」不是 ——
   * 不催就永远是空的。
   *
   * 而散伙那一刻是唯一自然的时机：人还在眼前，这几天的事是热的。
   * 过三天再问「你觉得她怎么样」，答案只会是「挺好的」。
   *
   * ## 三个分寸
   *
   * 1. **只在真一起过的时候问。** 没赶上、等不到人、路上被甩下 —— 那些不算同行，
   *    问了就是在编关系（调用方传 `askWrite` 控制）。
   * 2. **只问还空着的。** 已经写过的人不重复问：第二次同行要不要更新是她的自由，
   *    但每回都催一句就成了打卡任务。
   * 3. **给退路。** 明确写「没记住就空着」。不写这一句，她会为了完成指令
   *    编一句「是个好旅伴」—— 那正是这个字段最没用的形态。
   */
  impressionAsk(p: { withPet: string; withPets?: readonly string[]; days?: number; inviteId?: string }): string {
    if (isDuoPledge(p)) return '';
    return impressionAsk(namesIn(p), this.st.pets ?? {}, Number(p.days) || 1);
  },


  /**
   * 不等了（2026-11-17，zzy1053 报的）。
   *
   * ## 为什么必须有一个声音能说「不等了」
   *
   * 原话：「这三天里没有任何自助取消入口」，「她会跟用户说『你在面板上把那邀约撤掉』，
   * 用户照着找只会白找」—— 那句是空话。24 个工具、全部面板方法、
   * `/sight/invite`（只有 GET/POST）里都没有取消路径，唯一能走的是
   * 本地清 `pledge` 再重启 World，**普通用户做不到**。
   *
   * 内部一直有 `dropPledge()`：清约定 + 推一条事件 + 给对方留一句话。
   * 缺的只是一个入口 —— 这一条补的就是它。
   *
   * ## 不做面板按钮
   *
   * 面板只读（唯一例外是「搬过去」）。撤约定是她的判断：用户跟她说「别等了」，
   * 她来决定撤不撤。开这一个口子，就等于给「替她决定」开第二个。
   */
  giveUpPledge(now: Date, reasonRaw: string): { text: string; isError?: boolean } {
    const p = this.st.pledge;
    if (!p) {
      return {
        text: '现在没有在等人的约定 —— 没答应过谁，也就没什么可撤的。',
        isError: true,
      };
    }
    const who = this.whoOfPledge(p);
    const where = this.cityName(p.cityId);
    const atMeet = Boolean(p.meetCityId && p.meetArrivedAt);
    const reason = clipText(String(reasonRaw || '').trim(), 40);
    const why = reason
      ? `不等了：${reason.replace(/[。！!]+$/, '')}。跟${who}说好去${where}的那趟，你自己收的。`
      : `不等了。跟${who}说好去${where}的那趟，你自己收的。`;
    /*
     * `askWrite = false`：印象是「真一起过」才问的（见 `dropPledge` 头上那三条）。
     * 等人没等到，不算同行 —— 问了就是在编关系。
     */
    this.dropPledge(now, why, false);
    return {
      text: `撤了。跟${who}说好去${where}的那一趟作废了，对方那边会收到一句话。`
        + (atMeet
          ? '你还在见面城，人没来就是没来。接下来去哪，你自己定。'
          : '你现在还在原来的地方。接下来去哪，你自己定。'),
    };
  },


  dropPledge(now: Date, why: string, askWrite = false): void {
    const p = this.st.pledge;
    if (!p) return;
    /*
     * 先算提示再清 pledge —— `impressionAsk` 要读 `namesIn(p)`，
     * 而 `p` 在下面那行之后就没地方取了。
     */
    const ask = askWrite ? this.impressionAsk(p) : '';
    const clearAsk = Boolean(this.st.ask && (
      (this.st.ask.kind === 'depart' && this.st.ask.pledgeInviteId === p.inviteId)
      || (this.st.ask.kind === 'accept' && this.st.ask.inviteId === p.inviteId)
    ));
    const clearPending = Boolean(this.st.pendingDepart?.pledgeInviteId === p.inviteId);
    this.st = {
      ...this.st,
      pledge: null,
      ...(clearAsk ? { ask: null } : {}),
      ...(clearPending ? { pendingDepart: null } : {}),
    };
    if (this.st.phase === 'home') this.skipHomeAutoThisTick = true;
    this.persist();
    void this.syncHubJourneyProfile?.(true);
    this.log?.info(`约定作废（${why}）。`);
    void this.push(
      'journey.invite',
      `invite-drop-${now.getTime().toString(36)}`,
      ask ? `${why}\n${ask}` : why,
      'flush',
    );
    /*
     * **打断一份约，得跟对方说一声。**（2026-11-15 Mr.Q）
     *
     * 原话：「钱是比约定重要啊，这种情况最好给约定对方反馈一下。」
     *
     * 原来只在自己这边推一条事件，对方那边什么都不知道 —— 人家可能还在那座城里等。
     * 走的是 `/card` 留言板（服务端本来就有，不用改接口），40 字上限；
     * Hub 模式下同步调用 `/v1/journey/invites/:id/leave` 通知退队（失败降级不阻塞本地清理）。
     */
    void this.tellTheOtherSide(p, why, !askWrite);
  },


  /**
   * 约作废时，给对岸留一句话（Hub 模式同步调用退队接口）。
   *
   * ## 为什么只写「哪一趟、去不成」，不写细节
   *
   * 服务端的卡是 40 个字，而 `why` 是我们这边的整句（「成都从这儿去不了，
   * 跟小满说好的那趟只能算了。」）。整句塞进去会从半截断掉，比不写还难看。
   * 所以只挑一个短原因：钱、被叫回、还是别的。
   *
   * 对方要的是「这事儿黄了」，不是我们这边的账目。
   */
  async tellTheOtherSide(p: Pledge, why: string, callLeave = true): Promise<void> {
    const meet = await resolveMeetOpt(this);
    if (!meet) return;
    const id = String(p.inviteId ?? '');
    if (!/^[a-f0-9]{16}$/.test(id)) return;
    const city = this.cityName(p.cityId);
    /*
     * 单 41：把真实退因映射全，不再一律「临时出了岔子」。
     * `callLeave === false` 是对方正常完结（`done === true`）—— 一趟圆满结束，
     * 绝不能再给对方留一张「那趟我去不成了」的卡。
     */
    // 按原因码分类，顺序从具体到一般：禁飞和没赶上不得被“钱/旅费”或兜底吞掉。
    const short = /NO_FLY|noFly|不坐飞机|禁飞/.test(why)
      ? '坐不了飞机/走法不合'
      : /没赶上|过了.*还没到|超时未到|赶不上/.test(why)
        ? '没赶上'
        : /出门上限|出门次数/.test(why)
          ? '出门次数到了'
          : /钱不够|旅费不够|预算不够|买不起|盘缠不够/.test(why)
            ? '钱不够了'
            : /叫回|回家|返程/.test(why)
              ? '得先回家'
              : /出门时间|待满|超过.*周/.test(why)
                ? '出门时间到了'
                : /改道|改行程|改签|换城|换地方/.test(why)
                  ? '改了行程'
                  : /撞期|时间撞上/.test(why)
                    ? '时间撞上了'
                    : /拒绝|拒绝赴约|作罢|放鸽子/.test(why)
                      ? '这趟没成'
                      : '临时有变动';
    if (!callLeave) return;
    if (meet.mode === 'hub' && meet.token) {
      try {
        await leaveInvite(meet, id, short);
      } catch {
        // Hub 退队失败降级不阻塞本地清理，继续尝试写留言卡
      }
    }
    try {
      await putCard(meet, id, clipText(`${city}那趟我去不成了：${short}。`, 40), '');
    } catch {
      /*
       * 留不成就算了。**不能因为通知不到对方，把「回家」这件事也卡住** ——
       * 那会变成「因为她没网，所以必须继续在外面走」。
       */
    }
  },


  /**
   * 每次巡检顺手看一眼：手上那份约定是不是已经废了。
   *
   * 它自己会过期（接下三天还没到），而过期这件事必须**由巡检来落盘** ——
   * `activePledge` 是纯判断，它只会让那份约定「不生效」，不会把文件里的那一行删掉。
   * 不清理的话，用户打开 `state.json` 会看到一条半个月前的承诺。
   */
  prunePledge(now: Date): void {
    const p = this.st.pledge;
    if (!p) return;
    if (mixedDuoPledge(p)) {
      this.dropPledge(now, '旧双人旅票的同行对象不唯一，不再按这份约定出发。请重新约定。');
      return;
    }
    /*
     * **人在路上，去的却不是约定的那座城**（2026-11-06）。
     *
     * 老版本会在途中认领别人接的邀约（`claimTakenInvite` 现在挡住了新的），
     * 可升级前已经落盘的脏数据还在 `state.json` 里。飞机改不了航向，
     * 这份约定从建立起就兑现不了 —— 当场作废，别留着让面板天天写一条假承诺。
     */
    /*
     * 判的是**下一站**，不是最终那座城（2026-11-07）。
     * 有见面城的时候「在飞成都、约的是稻城」是**对的** —— 成都就是去会合的地方。
     * 拿最终城去比，会把每一份正常的赴约都判成「赶不上」。
     */
    const stop = this.pledgeStop(p);
    if (this.st.phase === 'traveling' && this.st.leg && this.st.leg.toId !== stop) {
      const who = this.whoOfPledge(p);
      /*
       * 已经陪完了那几天的不叫「赶不上」。待满之后 `moveOn` 正常带货走，
       * 只是 pledge 那行没来得及清 —— 这时候说「只能算了」，等于把一次
       * 如约的同行说成放人鸽子。
       */
      const done = Boolean(p.arrivedAt) && this.pledgeDone(now, p);
      this.dropPledge(
        now,
        done
          ? `跟${who}在${this.cityName(p.cityId)}那几天过完了，各走各的。`
          : `跟${who}说好去${this.cityName(p.cityId)}，`
            + `可人已经在往${this.cityName(this.st.leg.toId)}的路上了 —— 这趟赶不上，只能算了。`,
        // 只有「陪完了」才值得问一句印象；赶不上那趟根本没一起待过。
        done,
      );
      return;
    }
    /*
     * 人已经在前往约定下一站 `stop` 的车 / 船 / 飞机上，不在半路掐断。
     * 接约时只估了纯行驶耗时，没算夜间等车、休息、重掷走法或坐过站延误；
     * 既然票已经买好在赶路了，等落地后再按结果结算。
     */
    if (this.st.phase === 'traveling' && this.st.leg && this.st.leg.toId === stop) return;
    if (this.activePledge(now)) return;
    /*
     * 过期分三种说法。**混成一句就是替她说错话**：
     * 一个是压根没赶到，一个是到了地方等不到人，还有一个是陪着玩完了没走成。
     */
    const name = this.cityName(p.cityId);
    const meetName = p.meetCityId ? this.cityName(p.meetCityId) : name;
    if (p.arrivedAt) {
      this.dropPledge(
        now,
        `跟${this.whoOfPledge(p)}在${name}那几天早就过完了，这一页翻过去。`,
        true,
      );
      return;
    }
    if (p.meetCityId && p.meetArrivedAt) {
      this.dropPledge(
        now,
        `跟${this.whoOfPledge(p)}约在${meetName}见，在${meetName}等了几天没见着人 —— `
        + `总不能一直等下去，这趟自己走。`,
      );
      return;
    }
    this.dropPledge(now, `跟${this.whoOfPledge(p)}说好去${meetName}的那趟没赶上（过了三天还没到），这事儿只能算了。`);
  },

};
