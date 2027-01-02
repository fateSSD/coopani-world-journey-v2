/**
 * 大肥鱼环游世界 —— World 实现。
 *
 * ## 一句话架构
 *
 * 只存「出发时刻 + 目的地 + 交通方式」，每次醒来按真实时间**现算**她在哪。
 * 没有后台常驻进程、没有计时器累积的状态。所以电脑关三天再开，她已经到了、
 * 已经在目的地待了两天 —— 这不是补出来的幻象，是同一套算术算出来的。
 *
 * ## 为什么不用「每十分钟推一条事件」推进
 *
 * 那样 Core 一关就断，而且醒来时会堆一堆过期事件一起推，她一口气说十条昨天的事。
 * 现在只在**该说的那一个节点**推一条；中间错过的，正文里明说「中间几件事已经过去了」。
 */
import { fileURLToPath, pathToFileURL } from 'node:url';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import type {
  Logger, ToolDef, World, WorldHost, WorldWebUiDecl, TriggerMode, BlobInput, EventEnvelope, WorldLamp, EventTag,
} from 'cortico/core/types.ts';
import { JOURNEY_ID, journeyConfigGroups, resolveDaySchedule, resolveDepartMode, type JourneyConfigSection } from './config.ts';
import {
  writePendingTicket, pendingTicketPath, readTerminalReceipts, archiveConsumedReceipt,
  transportBuyId, transportRefundId, transportCarId, transportCarRefundId,
  isWithinCancelWindow, refundPlanForLeg, isTransportPendingId, type PendingTicket,
  readLegacySpendStatus, readLifePendingPaymentEvidence, readLifePaymentTerminal,
  validateLifeTerminalReceipt, writeTransportBuyTicket,
} from './life-pending.ts';
import { cityByName, cityById, cityOfSpot, CITIES, terrainOf, type City } from './geo/cities.ts';
import { spotKindLine } from './geo/spot-profile.ts';
import { modeById, hoursFor, type ModeId, type TravelMode, type SeatGrade } from './geo/modes.ts';
import { localMoment, humanHours, localHour, shiftDateKey, tzOffsetLabel, utcFromLocal } from './clock.ts';
import { AmapWeather, estimateRoadKm, feelOf, type Forecast } from './geo/amap.ts';
import { bodyFeeling, climateOfCity } from './geo/climate.ts';
import { bearingDeg, distanceKm, waypoints } from './geo/distance.ts';
import { readNowPlaying, songLine, cityMentioned, type NowPlaying } from './music-peer.ts';
import { rollTrouble } from './easter.ts';
import { makeSchedule, scheduleText } from './plan/timetable.ts';
import { join, dirname, resolve } from 'node:path';
import { migrateLegacyFile } from './data-migration.ts';
import { planDay, fmtHour, pickFood, CAR_TIERS, type DayPlan, type BeatKind } from './plan/dayplan.ts';
import { banterWith, bondWith, partWith, stayWith, travelWith } from './mate-talk.ts';
import type { Pilgrim } from './geo/pilgrim.ts';
import { actionsPrompt } from './pet-vocab.ts';
import { VersionCheck, type VersionState } from './version-check.ts';
import { UpdateNotice, type UpdateNoticeDraft } from './update-notice.ts';
import { probeComfyNegative } from './comfy.ts';
import { AMAP_KEY_NAME, IMAGE_KEY_NAME, adoptKey, readKey, type KeyPorts } from './secrets.ts';
import {
  rollLodging, rerollLodging, withHotel, lodgingLabel,
  type Lodging, type LodgingWant,
} from './plan/lodging.ts';
import { HotelDirectory } from './geo/hotels.ts';
import { EateryDirectory } from './geo/eatery.ts';
import {
  pickDestination, pickMode, canTravel, canCrossCityCharter, usableModesFor, buildJourney, progressOf, remainingRealHours, citiesOf,
  beatMarks, beatKey, sentProgress, beatGapText, BEAT_GAP_DEFAULT, pickGrade,
  type Journey,
} from './plan/journey.ts';
import {
  slotOf, findNeighbors, neighborLine, knownNeighborLine, reportPresence,
  reportFootprint, reportSignpost, fetchStatus, paceGap,
  putCard, fetchCards, EMPTY_BOARD,
  putProfile, fetchProfiles, EMPTY_PROFILE_BOARD, normalizeMeetUrl, explainNet,
  normalizeMeetTargets, resolveEffectiveHubUrl, PUBLIC_HUB_URL,
  sendInvite, listInvites, myTakenInvites, acceptInvite, inviteLine,
  type MeetOptions,
} from './meet.ts';
import { normHubBaseUrl, onHubAuthFailure, type HubAuthFailureEvent, type HubAuthRecord } from './hub-client.ts';
import { mailTripMethods } from './mail-trip.ts';
import { factsFor } from './geo/hotel-facts.ts';
import { nightIn } from './geo/cities.ts';
import { playLine } from './geo/city-play.ts';
import { hotelNightOptions, spotRideOptions } from './plan/leisure.ts';
import { StateStore, initialState, newAskId, type TripState, type HomeReason, type Pledge, type Ask, type CarTier, type PlanPatch, type OwnerPlanSegment } from './state.ts';
import {
  PENDING_DIR, PENDING_WARN_FILES, PUBLIC_FILE, LIVE_FILE,
  readPending, settle, publicSnapshot, rideParagraph, parseLive,
  type LiveRide, type RideApplied, type RideNotice,
} from './bridge.ts';
import type { RvBridgeTimingOpts } from './rv-bridge.ts';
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
import {
  PROMPT_FIELDS,
  PromptEditorStore,
  createPromptEditorService,
  createPromptEditorTools,
  readPromptFieldsFromObject,
  resolveImageBackendMeta,
  type PromptEditorService,
  type PromptFields,
} from './prompt-editor.ts';
import { cropBottom, WATERMARK_CROP_RATIO } from './png-crop.ts';
import { PhotoBook, type PhotoRecord, type JourneyPhotoPromptMeta } from './photo-book.ts';
import {
  ImagePromptCenter, centerErrorText,
  type CenterBackendCaps, type CenterCompileResult, type CenterReferencePolicy,
} from './image-prompt-center/index.ts';
import { PartyLog } from './party-log.ts';
import { UiStore, hm, remainText, type UiSnapshot, type UiTimelineItem, type UiLeg } from './ui.ts';

import {
  BOOT_GRACE_MS, STATUS_PROBE_MS, INVITE_NOTICE_PER_DAY,
  MISS_STOP_CHANCE, MISS_STOP_EXTRA_MIN, MISS_STOP_EXTRA_MAX,
  PLEDGE_TRAVEL_WINDOW_MS, MEET_WAIT_WINDOW_MS, ASK_TTL_MS, ASK_COOLDOWN_MS,
  ENV_PROMPT_FILE, PKG_VERSION, TICK_MAX_MS, TICK_WORLD_BUDGET_MS, TICK_MIN_MS,
  HEARTBEAT_MS, SEEN_SAVE_MS, REPORT_RETRY_MS, STAY_DAYS_MIN, STAY_DAYS_MAX,
  AWAY_CROSS_MIN_MS, MEET_RETRY_MAX, MEET_RETRY_GAP_MS,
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
  pilgrimNote, beatText, lifeBusyUntilFromView, dailyErrandHint, isCrossCityCharterWord,
  withUserTogetherNote,
} from './helpers.ts';
export * from './helpers.ts';

/** 生成一趟行程的稳定编号（跨重启不变，只在新出发时生成）。 */
function newTripId(nowMs: number): string {
  return `trip-${nowMs.toString(36)}-${randomBytes(4).toString('hex')}`;
}

interface ReturnOptions {
  mode?: 'travel' | 'instant';
  reason?: 'done' | 'called';
  respectAsk?: boolean;
  toCurrentHome?: boolean;
  panel?: boolean;
}

export interface JourneyWorldOptions {
  cfg: JourneyConfigSection;
  dataDir: string;
  botName: string;
  /**
   * 当前时刻。**只给测试用** —— 半年这条时间线没法靠等真实时间来验证，
   * 必须能把时钟推着走。生产环境不传，就用 `new Date()`。
   */
  now?: () => Date;
  /** 当前播放。**只给测试用** —— 生产环境读音乐扩展写的快照文件。 */
  nowPlaying?: () => NowPlaying | null;
  /**
   * 宿主的密钥口子（`ctx.secret` / `ctx.storeSecret`）。见 `secrets.ts`。
   *
   * 可选：测试里没有宿主，不传时读取只认配置项、写入直接放弃 ——
   * 也就是「搬家这件事不发生」，绝不因此让 World 起不来。
   */
  keys?: KeyPorts;
  /** 把迁移结果写回配置（清掉已经搬进 .env 的那一份）。不传就只在内存里生效。 */
  persist?: (patch: { amapKey?: string; imageKey?: string; payFromLife?: boolean }) => void;
  /** 房车租赁文件桥超时/轮询覆写。**只给测试用** —— 生产环境走默认 4s/7.5s+0.5s 真实时钟窗口。 */
  rvBridgeTiming?: RvBridgeTimingOpts;
}

import { socialMethods, hasHomePledgeConflict, buildTripLegs, checkPledgeLegsCore } from './world-social.ts';
import { photoMethods } from './world-photo.ts';
import { planMethods, queueLifeEffectOnce, isBreakfastConfirmed, confirmBreakfastSent } from './world-plan.ts';
import { purseMethods, writeLifeSpendTicketFile } from './world-purse.ts';
import { duoBridgeMethods } from './duo-trip-bridge.ts';
import { webUiMethods } from './world-webui.ts';
import { dlc2Methods } from './world-dlc2.ts';

export class JourneyWorld implements World {
  [key: string]: any;
  readonly id = JOURNEY_ID;

  private host: WorldHost | null = null;

  private log: Logger | null = null;

  private timer: ReturnType<typeof setInterval> | null = null;

  private st: TripState;

  /**
   * 车费桥（2026-11-10）：这一轮巡检扫到、还没结算完的车费。
   *
   * **只在内存里。** `persist()` 投影公开快照时要用它，而 `persist()` 每轮被调几十次 ——
   * 如果那里去 `readdir`，等于把目录 IO 塞进写路径。所以扫描只在 `settleRides()` 里做一次，
   * 结果存这儿。正常情况下它是 0（扫完当场就结），只在结算出错的路径上有值。
   */
  private unsettledRideFare = 0;

  /** 首页卡的读取缓存。`ride-live.json` 一秒内问几次都只读一次盘（面板轮询很密）。 */
  private liveCache: { at: number; value: LiveRide | null } = { at: 0, value: null };
  /** 城镇出行倍率读取缓存（按文件原始内容精确比对失效，避免同时间戳等长写入碰撞）。 */
  private lifeFareMultCache: { rawText: string; updMs: number; value: number } | null = null;

  private readonly store: StateStore;

  private readonly diary: DiaryStore;

  /** 跨设备那三样：去过、想去、花了多少。位置和路线不在这里，见 travel-memory.ts。 */
  private readonly travelMemory: TravelMemoryStore;

  /** 单 41：本轮投递失败、还没确认成功的早餐成功键（只在内存，跨拍重算）。 */
  private breakfastAttemptPendingKey: string | null = null;

  /** 单 41 返修：已扣内存 spent、但必须等状态 persist 成功后才落票文件的交通票。 */
  private deferredTransportTickets: { id: string; amount: number; note: string }[] = [];
  /** 购票窗口内的中间 persist（如离店结算）不得提前把票写出去。 */
  private suppressDeferredFlush = false;

  private readonly weather: AmapWeather;

  /**
   * **在家那天的天气**（2026-11-17）。
   *
   * 原来天气只挂在 `rebuildPlan` 上，而排表只在「在别的城停留」或「抵达/赶路」时发生。
   * 回家之后一次都不查 —— `nowSummary` 里天气那行依赖 `plan?.weather`，plan 是 null，
   * 整行消失。于是「不填高德也有 Open-Meteo 兜底」这句话在家的场景下完全不成立：
   * 兜底没坏，是**压根没触发查询**。
   *
   * 家也是城（`resolveHome()`），也有经纬度，也配查天气。这个字段就是那一份。
   * 只为「今天」服务，日期一变就重查，跟排表的 plan 互不相干。
   */
  private homeWeather: { dateKey: string; cityId: string; w: Forecast | null } | null = null;
  /** 上一回家那边天气的真实时刻。半小时一查，别拿网络请求当心跳。 */
  private homeWeatherAt = 0;

  private readonly opts: JourneyWorldOptions;

  /** 照片簿：她拍过哪些张。只存句柄，字节在宿主媒体库。 */
  private readonly photos: PhotoBook;

  /** 生图提示词中心（IPC/1）消费者：只读发布包 + 本 World 的 LKG。 */
  public readonly imagePromptCenter: ImagePromptCenter;

  private readonly partyLog: PartyLog;

  /**
   * 版本对账（2026-11-08）。
   *
   * 面板要显示「她是哪一版、最新是哪一版」—— 报障时第一句话总是「我这是不是最新版」，
   * 两边都靠猜。查询放在 Core 这头，因为面板是个沙箱帧，发不了外面的请求。
   */
  private readonly versionCheck: VersionCheck;
  private readonly updateNotice: UpdateNotice;
  /** 还没说出口的更新播报；`updateInFlight` 表示它已经挂进宿主的搭车队列、等宿主来调 render。 */
  private updateDraft: UpdateNoticeDraft | null = null;
  private updateInFlight = false;

  /**
   * 位置心跳（2026-11-10）。
   *
   * 上报原来只挂在三个时机上：启动、到站/重排日程、手动同步钟。于是**一条整天
   * 待在一个城里不动的鱼，池子里会看不见她**。2026-11-10 Mr.Q 问「我的鱼有两只，
   * 何来一只在线」—— 查下来他这台的记录停在昨晚，因为今早那次上报撞在服务端故障
   * 窗口里丢了，之后日程没重建，就再没第二次机会。
   *
   * 上报是 upsert（同一 uid + 日期 + 时段覆盖），心跳**不会让行数涨**，
   * 只多几次写入。这是「在线」这个词能不能成立的前提。
   */
  private heartTimer: ReturnType<typeof setInterval> | null = null;

  /** 连续上报失败次数。成功一次立刻归零。 */
  private reportFails = 0;
  /**
   * 最近一次上报失败的**具体原因**（2026-11-23）。
   *
   * 原来日志里只有一句「碰面服务器没回 200」，而这句话把「服务器回了 500」
   * 和「请求根本没发出去」混成一件事 —— 前者去查对面，后者查本机。
   * `reportPresence` 现在把原因带回来，存在这儿供那行 warn 用。
   */
  private reportWhy = '';
  /** 最近一次查碰面服务器是否连上：null = 未配或未查，true = 连上，false = 断连。 */
  public lastMeetOk: boolean | null = null;
  public hubAuth: HubAuthRecord | null = null;
  public hubAuthError = '';
  public hubAuthErrorToken = '';
  private unsubHubAuthFailure: (() => void) | null = null;
  public hubAuthInFlight: { hubUrl: string; promise: Promise<HubAuthRecord | null> } | null = null;
  public hubAuthFailedUrl = '';
  public hubAuthRetryAfterMs = 0;
  public hubAuthFailStep = 0;
  public lastHubUrl: string | null = null;
  public lastHubExtSyncAt = 0;
  public lastHubExtKey = '';
  public lastJourneyInboxId = 0;

  /** 失败后排的那一次重试。和心跳并存，谁先到谁报。 */
  private reportRetryTimer: ReturnType<typeof setTimeout> | null = null;

  /** 六小时对一次 npm 上的版本（2026-11-08）。 */
  private versionTimer: ReturnType<typeof setInterval> | null = null;

  /** 真酒店名（高德地点库）。查不到就只说类别。 */
  private readonly hotels: HotelDirectory;

  /** 真店名（高德地点库）。**只在她特意去吃时查** —— 平时报菜名就够了。 */
  private readonly eateries: EateryDirectory;

  /** 面板自己的小状态（引导看过没有）。和行程状态分开，互不影响。 */
  private readonly uiStore: UiStore;

  /**
   * 正在生图。
   *
   * 生图慢（十几秒到一分半），而巡检一分钟一次。没有这个闸，两次巡检都判定
   * 「今天还没拍」，就会同一张照片付两次钱。
   */
  private shooting = false;
  /** 每次发起拍照或清空相册/状态时递增，阻止在途生图跨取消/清空写回。 */
  private photoGeneration = 0;
  /** senderKey → 尚未结算的 journey.beat 键；A/B 反序结算时只释放各自那一条。 */
  private pendingBeats = new Map<string, string>();

  /** 「尺寸被抬到合规值」这类说明只说一遍。 */
  private imageSizeNoted = false;

  /**
   * 推过的 `senderKey`。**同一个 key 只许推一次**，见 `push()` 上的说明。
   *
   * 只放内存：重启后约定已经结清，不会重新走到「该散伙」那一步。
   */
  private pushedKeys = new Set<string>();

  /** 上一次生图的结果，给指示灯用。 */
  private photoOutcome: 'never' | 'ok' | 'fail' = 'never';

  /**
   * 上一次没拍成的人话原因。成功一次清空。
   *
   * 只写日志不够：2026-11-01 用户在相册点「补一张」，界面什么反应都没有
   * （那天已经有一张，被判重静默跳过），他只能以为按钮坏了。
   */
  private photoError: string | null = null;

  /** 出发地认不出来时那句话。启动时算一次，面板上显示出来。 */
  private homeProblem: string | null = null;

  /** 旧行程状态（state.json）迁移被阻塞时的重试提示；此时暂停写出空白新档以免覆盖老存档。 */
  private migrationProblem: string | null = null;

  /** 本轮是否已提示过 meet-uid 冲突或读取失败告警。 */
  private meetUidWarned = false;

  /**
   * 状态读上来了没有。
   *
   * `resolveHome()` 在 `start()` 里**先于** `store.load()` 被调一次（要拿出发地当默认值），
   * 那一刻 `this.st` 还是 `initialState('lanzhou')` 那个空壳 —— 里面那个 `homeId`
   * 表示「还没定」，不是「家就在兰州」。所以「拿 st.homeId 当钉住的家」这件事
   * 只能在状态真读上来之后做。
   */
  private stateLoaded = false;

  /** 上一次观测到的 withUser 开关，用来在运行中热切换时即时通知当前会话覆盖旧系统前缀。 */
  private lastWithUser: boolean | null = null;

  /** 上一次观测到的扣她钱包开关（moneyEnabled && payFromLife），关掉时清掉待结算正数条子。 */
  private lastPayFromLife: boolean | null = null;

  /** 上一次观测到的 `payFromLife` 偏好开关，热切换时同步持久化到 `journey-prefs.json`。 */
  private lastSyncedPayFromLife: boolean | null = null;

  /** 上一次记录「余额不足以从家出门」日志的本地日期，防刷屏。 */
  private lastLowBudgetLogDay = '';

  /** 是否已提醒过「开了旅行花她的钱但记花销为关」。 */
  private moneyDisabledWarned = false;

  /** 生图提示词多模型方案与历史备份存储（原作者：frost77r）。 */
  private readonly promptEditorStore: PromptEditorStore;
  private readonly promptEditor: PromptEditorService;
  private promptAutoSwitching = false;
  private lastObservedBackendSig = '';

  /** 上一次看到的歌名。用来判断「换歌了」—— 同一个歌名不重复处理。 */
  private lastSongTitle: string | null = null;

  /** 当天的作息表。跨天重排；`staying` 之外为 null。 */
  private plan: DayPlan | null = null;

  /** 延后推第一次事件，避开 Core 的重启补投窗口（否则同一条会被投两遍）。 */
  private bootTimer: ReturnType<typeof setTimeout> | null = null;

  /** 巡检并发闸。见 `tick()` 里的说明 —— 少了它会重复推同一条事件。 */
  private ticking = false;
  /** 本拍内认领失败/拒领/取消/搬家冲突/让位清约时置位，阻止外层 tick 同拍滑入随机发车或普通发问。 */
  private skipHomeAutoThisTick = false;
  /** 本拍内 claimTakenInvite 成功认领的约 ID 与下一站，供末端驱动前复核（F1）。 */
  private claimedThisTick: { inviteId: string; stopId: string } | null = null;
  /** 本拍内 claimTakenInvite 因主状态写盘失败回滚过，阻止同拍 party-status 写回新成员（F5）。 */
  private claimPersistFailedThisTick = false;
  /** 正在投递接约成功通知中的约 ID 集合，期间暂停自动调度抢购票或误撤约（H2）。 */
  private pendingInviteNoticeIds = new Set<string>();

  /**
   * 这一轮巡检开始时算出来的「他离开了多久」（真实毫秒）。
   *
   * 只在 `tick()` 里算一次，`advanceBeats` 消费。用实例字段而不是参数，
   * 是因为 `advanceBeats` 从 `stayTick` 里调，那条链上的签名已经很深了。
   */
  private awayMs = 0;

  /**
   * 同一轮巡检里交给 `advanceBeats` 判定「是否走合并式离线补记」的真实离线毫秒。
   * 单日 >= 90 分钟或跨天过 9 点开机时会触发，用完当即清零，绝不泄漏到下一拍。
   */
  private awayReviewMs = 0;

  /**
   * 跨天开机且当地已过 09:00 时，先由 `stayTick` 重建当日表并推完 `journey.day`，
   * 再把当天的 dateKey 传给随后的 `advanceBeats` 做整段补记，避免被当成「刚过零点」。
   */
  private pendingReviewDateKey: string | null = null;

  /** 上一次累加 `onlineDayMs` 时的真实毫秒，用于剥离 `SEEN_SAVE_MS` 节流避免重复计入在线分钟。 */
  private lastOnlineCountMs = 0;

  /** 离线跨段补记附带「此刻留影实况」时记下的白天待补拍坐标，供晚间用户随后呼 `journey_photo` 对齐白昼景区。 */
  private pendingBackfillPhoto: { cityId: string; dateKey: string; hour: number; spot: string } | null = null;

  /** 上次观测到的 `weekdaySpotMode` 配置值，用于热切换时刷新当日排程。 */
  private lastWeekdaySpotMode: 'normal' | 'casual' | 'meals_only' | null = null;

  /**
   * 这一拍之所以「今天不判发车」，是因为**离线期间跨过了当地的决定点**（2026-11-15）。
   *
   * 为什么用实例字段而不是直接写进 `st.decidedOn`：
   * `stayTick` 的「新的一天」分支会把 `decidedOn` 一律重置成 `null`
   * （本意是「新的一天重新给一次决策机会」），写在它之前会被那一行当场覆盖掉。
   * 而 `awayMs` 到 `awayNote` 那一段就被清零了，等 `stayTick` 再读已经是 0。
   * 所以只在 `tick()` 里算一次、存在这儿，由「新的一天」那个分支去读。
   */
  private awayCrossedDecide = false;

  /**
   * 那次「跨过决定点」的离线时长（真实毫秒）。
   *
   * `awayMs` 在 `awayNote` 那一段就被清零了，而真正写日志的位置在更后面的
   * `stayTick` 「新的一天」分支 —— 到时候再读 `awayMs` 只剩 0，于是日志里
   * 会写出「离线 0 分钟」。算标记的同一行把这个数抄下来。
   */
  private awayCrossedMs = 0;

  /**
   * 碰面名单没查成之后的重试额度（2026-11-23）。
   *
   * `day` 换日即重置；`at` 之前不再进决策分支（否则巡检一拍一次，
   * 四个时段 × 每 3 秒 = 请求风暴）；`left` 用完就认命，当天不再给机会。
   */
  private meetRetry: { day: string; left: number; at: number } = { day: '', left: 0, at: 0 };

  /** 上一次把 `lastSeenAt` 落进磁盘的真实毫秒。只用于节流，本身不落盘。 */
  private lastSeenSavedMs = 0;

  /**
   * 「碰面服务器」那一栏读不出来时，原因留在这儿（2026-11-13）。
   *
   * `meetOptions()` 返回 null 有两种情况：没填，和填了但读不成网址。
   * 这两种对用户的修法完全不同 —— 前者去填，后者去改 —— 所以不能都报「没配」。
   * 空串 = 没填或没问题。
   */
  private meetUrlError = '';

  /** 归一化时动过什么（补了 https:// 之类）。原样可用时为空。 */
  private meetUrlFixed = '';

  /**
   * 这次加载是什么时候。
   *
   * 用来挡「刚被加载就出发」—— 用户装好扩展、改完配置重启、或者只是重启了应用，
   * 打开面板想看「她在家」的那一眼，看到的已经是「兰州 → 敦煌，0%」。
   * 2026-10-31 群里两个人同时抱怨过这件事。
   */
  private bootedAt = 0;


  constructor(opts: JourneyWorldOptions) {
    this.opts = opts;
    this.store = new StateStore(opts.dataDir);
    this.diary = new DiaryStore(opts.dataDir);
    this.travelMemory = new TravelMemoryStore(opts.dataDir);
    this.photos = new PhotoBook(opts.dataDir);
    this.imagePromptCenter = new ImagePromptCenter({
      dataDir: opts.dataDir,
      world: 'journey',
      worldVersion: PKG_VERSION,
      log: { warn: (msg: string) => this.log?.warn(msg), info: (msg: string) => this.log?.info(msg) },
    });
    /*
     * 同行记录（2026-11-11）：只回答「我参与过哪几趟」，好让面板找回服务端那张卡。
     * 放在 dataDir 而不是 memoryDir —— uid 按机器分，卡也是按那个 uid 留的，
     * 换台机器本来就没有「我」这一半，同步过去只会多一批取不到的 id。
     */
    this.partyLog = new PartyLog(opts.dataDir);
    this.versionCheck = new VersionCheck({
      dataDir: opts.dataDir,
      current: PKG_VERSION,
      /*
       * 公开只读的清单，不带身份。
       * - 配了总服（或由公共老服迁流过来）：问那个 Hub。
       * - 压根没配（hubUrl 和 meetUrl 都空，默认安装）：问公共 Hub，默认用户也能拿到更新亮点。
       * - 自建碰面服 + 没配 hubUrl：不碰公共 Hub，照旧只问 npm
       *   （见 legacy-meet-migration 的守门：私有 meetUrl 不该被公共 Hub 接管）。
       */
      releasesUrl: () => {
        const hub = normHubBaseUrl(resolveEffectiveHubUrl(this.cfg));
        if (hub) return `${hub}/v1/releases`;
        return normalizeMeetTargets(this.cfg.meetUrl).bases.length === 0 ? `${PUBLIC_HUB_URL}/v1/releases` : '';
      },
    });
    this.updateNotice = new UpdateNotice({
      dataDir: opts.dataDir,
      pkg: 'coopani-world-journey',
      displayName: '大肥鱼环游世界',
      current: PKG_VERSION,
      changelogPath: fileURLToPath(new URL('../CHANGELOG.md', import.meta.url)),
    });
    /*
     * 密钥在构造时就要定一次：三个客户端都拿它当构造参数。
     * 这里**只读不搬** —— 搬那步在 `start()` 里，因为那儿才有 log 能说清搬没搬。
     * 读取本身已经是「.env 优先、配置兜底」，所以第一次跑的老用户照常能用。
     */
    const amapKey = readKey(opts.keys ?? {}, AMAP_KEY_NAME, opts.cfg.amapKey);
    const poiCachePath = join(opts.dataDir, 'journey-poi-cache.json');
    migrateLegacyFile(poiCachePath, join(opts.dataDir, 'poi-cache.json'), {
      dataDir: opts.dataDir,
      category: 'poiCache',
    });
    this.hotels = new HotelDirectory(
      amapKey,
      poiCachePath,
      (level, msg) => (level === 'warn' ? this.log?.warn(msg) : this.log?.info(msg)),
    );
    /*
     * 店名和酒店各存一份缓存：一个是往哪儿睡，一个是往哪儿吃，
     * 缓存键也不同（酒店按城，吃饭按「城 + 想吃什么」）—— 混在一张表里查不干净。
     */
    const eateryCachePath = join(opts.dataDir, 'journey-eatery-cache.json');
    migrateLegacyFile(eateryCachePath, join(opts.dataDir, 'eatery-cache.json'), {
      dataDir: opts.dataDir,
      category: 'eateryCache',
    });
    this.eateries = new EateryDirectory(
      amapKey,
      eateryCachePath,
      (level, msg) => (level === 'warn' ? this.log?.warn(msg) : this.log?.info(msg)),
    );
    this.uiStore = new UiStore(opts.dataDir);
    const weatherCachePath = join(opts.dataDir, 'journey-weather-cache.json');
    migrateLegacyFile(weatherCachePath, join(opts.dataDir, 'weather-cache.json'), {
      dataDir: opts.dataDir,
      category: 'weatherCache',
    });
    this.weather = new AmapWeather(
      amapKey,
      weatherCachePath,
      (level, msg) => (level === 'warn' ? this.log?.warn(msg) : this.log?.info(msg)),
    );
    this.promptEditorStore = new PromptEditorStore(opts.dataDir, () => Number(this.cfg.promptMaxSnapshots ?? 30));
    this.promptEditor = createPromptEditorService({
      store: this.promptEditorStore,
      getConfig: () => this.cfg,
      bridge: {
        readPrompts: async () => {
          const snap = this.imageSettingsSnapshot();
          return {
            fields: readPromptFieldsFromObject({
              imageStyle: snap.style,
              imageCast: snap.cast,
              imageStyleCast: snap.styleCast,
            }),
            backend: resolveImageBackendMeta(snap),
            source: 'live-inproc',
            liveConnected: true,
          };
        },
        writePrompts: async (patch: Partial<PromptFields>) => {
          const cleanPatch: Record<string, string> = {};
          for (const f of PROMPT_FIELDS) {
            if (Object.hasOwn(patch, f) && typeof patch[f] === 'string') {
              cleanPatch[f] = patch[f] as string;
            }
          }
          const prevGuard = this.promptAutoSwitching;
          this.promptAutoSwitching = true;
          let snap: Record<string, unknown>;
          try {
            snap = this.saveImageSettings(cleanPatch, { skipAutoSwitch: true });
          } finally {
            this.promptAutoSwitching = prevGuard;
          }
          const backend = resolveImageBackendMeta(snap);
          this.lastObservedBackendSig = backend.signature;
          return {
            fields: readPromptFieldsFromObject({
              imageStyle: snap.style,
              imageCast: snap.cast,
              imageStyleCast: snap.styleCast,
            }),
            backend,
            applyMode: 'live-inproc',
            liveApplied: true,
          };
        },
      },
      onAfterWrite: (backend) => {
        this.lastObservedBackendSig = backend.signature;
      },
      /*
       * 写通道闸门（IPC/1）。来源是 center 时，本地正文/方案/模块一律不许写 ——
       * 中心是唯一权威，这边再写就是两份真相，而用户只会看到「规则怎么不生效」。
       */
      guardWrite: () => {
        if (this.imagePromptSource() === 'center') throw new Error(this.promptManagedText());
      },
    });
    this.st = initialState('lanzhou');
  }

  private async maybeAutoSwitchPrompts(trigger: string): Promise<boolean> {
    if (this.promptAutoSwitching) return false;
    /*
     * 来源是中心时**连试都不试**。自动切换的本质是写正文，而正文现在归中心管；
     * 放它跑一趟只会白读一次配置，然后在日志里留一句「切换失败」吓人。
     */
    if (this.imagePromptSource() === 'center') return false;
    this.promptAutoSwitching = true;
    try {
      const res = await this.promptEditor.checkModelSwitch(trigger);
      this.lastObservedBackendSig = resolveImageBackendMeta(this.cfg).signature;
      if (res.status === 'switched') {
        this.log?.info(`生图模型切换（${res.fromModel} → ${res.toModel}），已自动套用提示词方案「${res.profileName}」（备份 ${res.snapshotId}）。`);
        return true;
      }
      return false;
    } catch (e) {
      this.log?.warn(`生图提示词方案自动切换失败：${(e as Error).message}`);
      return false;
    } finally {
      this.promptAutoSwitching = false;
    }
  }


  /** 写通道被中心接管时给用户/模型看的那一句话（面板与工具共用）。 */
  promptManagedText(): string {
    return '提示词已切换到外部「生图提示词中心」管理，本地的正文/方案/模块/模板/回滚写入已关闭；'
      + '切回 builtin 后原有内容仍在，不会丢。';
  }

  /**
   * IPC/1 迁移导出（`imagePromptExportLegacy`）。
   *
   * 把本地这一摊提示词数据整包交给「生图提示词中心」，让用户不用一条条手抄。
   * **纯读**：不写盘、不改配置、不动活对象。字段白名单由中心适配器统一加版本头 ——
   * 导出的东西会进别人的仓库，多带一格 `imageKey` 就是事故。
   */
  promptLegacyExport(): Record<string, unknown> {
    const store = this.promptEditorStore;
    const draft = store.loadModuleDraft();
    const history = store.loadHistory();
    const profiles = store.loadProfiles();
    const comfyProbe = this.cfg.imageProtocol === 'comfyui'
      ? probeComfyNegative(this.cfg.imageWorkflow ?? '', this.cfg.imagePromptNode ?? '', this.cfg.comfyNegativeNode ?? '')
      : null;
    const negativeSources: unknown[] = [];
    if ((this.cfg.comfyNegative ?? '').trim()) {
      negativeSources.push({ source: 'comfyNegative', text: (this.cfg.comfyNegative ?? '').trim() });
    }
    if (comfyProbe?.ok) {
      negativeSources.push({ source: 'comfyui', nodeId: comfyProbe.nodeId, text: comfyProbe.existingText ?? '' });
    }
    return this.imagePromptCenter.exportLegacy({
      fields: {
        imagePromptSource: this.imagePromptSource(),
        imageStyle: this.cfg.imageStyle || '',
        imageCast: this.cfg.imageCast || '',
        imageStyleCast: this.cfg.imageStyleCast || '',
        imageCastChance: this.cfg.imageCastChance ?? 1,
        imageUseRefs: this.cfg.imageUseRefs !== false,
        imageMinimal: Boolean(this.cfg.imageMinimal),
        imageRefs: this.cfg.imageRefs || '',
        comfyNegative: this.cfg.comfyNegative || '',
      },
      modules: store.loadModuleDocument(),
      profiles,
      templates: store.loadModuleTemplates(),
      drafts: draft ? [draft] : [],
      historySummary: { count: history.length, latest: history[0]?.id ?? null },
      negativeSources,
      warnings: [
        '模块化编译会在正文后追加场景/参考/脸参/方向包装，迁移到中心时需按旧版最终请求文本核对',
      ],
    });
  }

  private get cfg(): JourneyConfigSection { return this.opts.cfg; }
  /**
   * 房车文件桥轮询/超时参数：默认透传空对象，由 `rv-bridge.ts` 内部使用墙钟，
   * 既遵守 world 模块不直调墙钟的护栏，也避免被测试里冻结的 `this.opts.now` 锁死轮询。
   */
  private rvTimingOpts(): RvBridgeTimingOpts {
    return this.opts.rvBridgeTiming ?? {};
  }


  /** 高德密钥：`.env` 优先，配置兜底。见 `secrets.ts`。 */
  private amapKey(): string {
    return readKey(this.opts.keys ?? {}, AMAP_KEY_NAME, this.cfg.amapKey);
  }


  /** 面板热改生图密钥但 `.env` 无法写入时的内存兜底值，保证不重启且不被旧 `.env` 盖住。 */
  private runtimeImageKey: string | null = null;

  /** 生图密钥。优先读面板热改但未能落入 `.env` 的新值，其次走 `.env` / 配置兜底。 */
  private imageKey(): string {
    if (this.runtimeImageKey) return this.runtimeImageKey;
    return readKey(this.opts.keys ?? {}, IMAGE_KEY_NAME, this.cfg.imageKey);
  }


  /**
   * 把配置里的密钥搬进部署的 `.env`，然后清掉配置里那份（2026-11-13）。
   *
   * 为什么值得动：`config.json` 是给人看、给人备份、给人贴出来问的文件，
   * key 躺在里面等于每次求助都附带一份。宿主的 `storeSecret` 写的是
   * `botDir/.env`，0600、原子替换、不进任何配置接口。
   *
   * 放在 `start()` 而不是构造函数里，只为一件事：**这里才有 log**。
   * 设置页里的 key 突然空了，人得能在运行日志里看到「它被搬到哪儿去了」。
   */
  private adoptKeys(): void {
    const ports = this.opts.keys;
    if (!ports) return;

    const log = {
      info: (msg: string) => { this.log?.info(msg); },
      warn: (msg: string) => { this.log?.warn(msg); },
    };
    const nextAmap = adoptKey(ports, AMAP_KEY_NAME, this.cfg.amapKey, log);
    const nextImage = adoptKey(ports, IMAGE_KEY_NAME, this.cfg.imageKey, log);
    const patch: { amapKey?: string; imageKey?: string } = {};
    if (nextAmap !== this.cfg.amapKey) patch.amapKey = nextAmap;
    if (nextImage !== this.cfg.imageKey) patch.imageKey = nextImage;
    /*
     * 判「有没有要改的」必须用 `undefined`，不能用真假 ——
     * 搬成功时返回的就是空串，而空串是假值。用 `if (patch.amapKey)`
     * 就会把「清空这一动作」整个丢掉，key 留在 config.json 里，等于没搬。
     */
    if (patch.amapKey === undefined && patch.imageKey === undefined) return;

    /*
     * `cfg` 是活引用，改完设置页下一次读到的就是空；`persist` 才让它落进
     * `config.json` —— 不落盘的话重启一次 key 又回到配置里，等于白搬。
     */
    if (patch.amapKey !== undefined) this.cfg.amapKey = patch.amapKey;
    if (patch.imageKey !== undefined) {
      this.cfg.imageKey = patch.imageKey;
      if (patch.imageKey === '') this.runtimeImageKey = null;
    }
    this.opts.persist?.(patch);

    // 三个客户端在构造时拿的是旧值，搬完要重新注入
    this.hotels.setKey(this.amapKey());
    this.eateries.setKey(this.amapKey());
    this.weather.setKey(this.amapKey());
  }


  /** 她现在听到的歌。测试可以注入，生产环境读快照文件。 */
  private currentSong(): NowPlaying | null {
    return this.opts.nowPlaying ? this.opts.nowPlaying() : readNowPlaying(this.opts.dataDir);
  }


  /**
   * 真实时刻。**只用于事件时间戳和日志。**
   *
   * `opts.now` 是测试用的注入点；生产环境不传就是 `new Date()`。
   */
  private realNow(): Date { return this.opts.now ? this.opts.now() : new Date(); }

  /**
   * 她在不在睡 —— 读 life 广播的 `asleepUntil`（2026-11-15）。
   *
   * ## 三个边界
   *
   * 1. **用真实时间比**：`stayTick` 拿到的 `now` 是世界时钟，倍速下跑到未来，
   *    拿它比会一行代码就判成「早醒了」。
   * 2. **没有 life / 没有文件 / 格式坏了，一律当醒着**。判错的方向要是安全的：
   *    少睡一次只是她多走一天，反过来是「世界停在那里等她」。
   * 3. **只读不写**：`life-state.json` 和 `life-public.json` 都是她写的，
   *    这边碰一下就是双写。
   */
  private asleepUntil(): number {
    try {
      const raw = JSON.parse(readFileSync(join(this.opts.dataDir, 'life-public.json'), 'utf8'));
      const t = Date.parse(String(raw?.asleepUntil ?? ''));
      return Number.isFinite(t) ? t : 0;
    } catch {
      return 0;
    }
  }

  /** 读取生活层当前生病静养状态（cold / overwork）。未生病或已到期返回 untilMs = 0。 */
  private sickUntil(): { untilMs: number; reason: string } {
    try {
      const raw = JSON.parse(readFileSync(join(this.opts.dataDir, 'life-public.json'), 'utf8'));
      const t = Date.parse(String(raw?.sickUntil ?? ''));
      if (!Number.isFinite(t)) return { untilMs: 0, reason: '' };
      const reason = String(raw?.sickReason ?? '生病静养中').trim() || '生病静养中';
      return { untilMs: t, reason };
    } catch {
      return { untilMs: 0, reason: '' };
    }
  }


  /**
   * 世界时刻。**所有旅行相关的判断都用它**：现在几点、到没到站、待了几天。
   *
   * 换算方式见 `ClockBase` 的注释：世界时刻 = 基准世界时刻
   * + (真实时刻 - 基准真实时刻) × 倍速。倍速为 1 时它等于真实时刻。
   */
  private worldNow(): Date {
    const c = this.st.clock;
    const real = this.realNow();
    if (!c) return real;
    const elapsed = real.getTime() - Date.parse(c.realEpoch);
    return new Date(Date.parse(c.worldEpoch) + elapsed * c.speed);
  }


  /**
   * 时间倍速的合法值。
   *
   * 配置项写的是 `enum: [1, 4, 24]`，但宿主把 `number` 渲染成**自由输入框** ——
   * 2026-11-01 Mr.Q 截图里填进了 `-42`。负数不会让世界倒流（下面 `Math.max(0.1,…)`
   * 会把它钉成 0.1），但它会变成**龟速**：一天走十分之一天，她几乎不动。
   * 那既不是用户想要的，也不是「静默纠正」能解释过去的东西。
   *
   * 所以这里统一兜底：**非有限数、零、负数一律当 1**。
   * 上限压到 240 —— 巡检最短 3 秒一次，240x 下 3 秒等于世界 12 分钟，
   * 再高就会成片跨过作息节点，事件全变成「中间有 N 个点过去了」。
   */
  private speedNow(): number {
    const v = Number(this.cfg.speed);
    if (!Number.isFinite(v) || v <= 0) return 1;
    return Math.min(240, v);
  }


  /**
   * 她的时间比用户快多少毫秒。正数 = 她跑在前面。
   *
   * **只给显示用。** 任何判断都不许拿它去推时间 —— 那等于把「面板上那行字」
   * 当成第二个真相。判断一律走 `worldNow()` / `realNow()`。
   */
  private clockDriftMs(): number {
    return this.worldNow().getTime() - this.realNow().getTime();
  }


  /**
   * 巡检间隔：让**世界时间**的推进量控制在 15 分钟内。
   *
   * 1x 下就是 60 秒（上限）；24x 下 37 秒；240x 下 3.75 秒。
   * 不这样做的话，高倍速下每次巡检都跨过好几个作息节点，
   * 事件全变成「中间有 N 个点已经过去了」。
   */
  private tickMs(): number {
    const speed = this.speedNow();
    const bySpeed = Math.round(TICK_WORLD_BUDGET_MS / speed);
    return Math.max(TICK_MIN_MS, Math.min(TICK_MAX_MS, bySpeed));
  }


  /** 按当前倍速重建定时器。倍速变了要叫一次。 */
  private retimer(): void {
    if (this.timer) clearInterval(this.timer);
    if (!this.host) { this.timer = null; return; }
    this.timer = setInterval(() => void this.tick(), this.tickMs());
    this.timer.unref?.();
  }


  /**
   * 维护时钟基准。每次巡检开头调一次。
   *
   * 两种情况要建基准：还没有基准（首次运行 / 旧版本状态升级）、
   * 或者用户改了倍速。后者必须**结算掉已经走过的那段再换挡**，
   * 不然 1x 切 24x 的那一刻，世界时间会直接跳过去两周。
   */
  private ensureClock(): void {
    const real = this.realNow();
    const speed = this.speedNow();
    const c = this.st.clock;
    if (!c) {
      this.st = { ...this.st, clock: { realEpoch: real.toISOString(), worldEpoch: real.toISOString(), speed } };
      // **必须落盘。** 不写的话下次重启会拿不到基准、再建一次，
      // 每次重启世界时间都从头算。
      this.persist();
      this.log?.info(`世界时钟已建立：${speed}x。`);
      return;
    }
    if (Math.abs(c.speed - speed) < 1e-9) {
      // 倍速没变，但如果是 1x，检查世界时间有没有飘到未来。
      if (speed === 1) {
        const drift = this.worldNow().getTime() - real.getTime();
        if (drift > 3_600_000) this.alignToReal(real, drift);
      }
      return;
    }
    const world = Date.parse(c.worldEpoch) + (real.getTime() - Date.parse(c.realEpoch)) * c.speed;
    this.st = {
      ...this.st,
      clock: { realEpoch: real.toISOString(), worldEpoch: new Date(world).toISOString(), speed },
    };
    // 同理必须落盘 —— 否则磁盘上留着旧基准和旧倍速，
    // 每次重启都从那个旧点重新结算一次，世界时间被反复往前推。
    // 2026-10-31 实测：日志打印了「已连续结算」，但 state.json 里的 speed 还是旧值。
    this.persist();
    // 间隔也要跟着换，否则高倍速下巡检粒度跟不上世界时间。
    this.retimer();
    this.log?.info(`倍速 ${c.speed}x → ${speed}x，世界时间已连续结算，巡检 ${this.tickMs()}ms 一次。`);
    return;
  }


  /**
   * 1x 下的自动对齐：世界时间不该比真实时间超前。
   *
   * ## 为什么需要这个
   *
   * 加速一次的代价是**永久的**。世界时刻是累积的：跑一段 240x 再调回 24x，
   * 世界时间就一直比真实超前几个小时到几天，而且此后只按等速前进 —— 领先量不会缩小。
   * 后果不是算错，是**天气全部拿不到**：预报只有四到十五天，她已经在窗口外面。
   *
   * 所以 1x 一到，就把世界时间拉回真实时间。1x 的语义就是「正常速度」，
   * 这时还飘在未来没有任何意义。
   *
   * ## 关键是**平移**，不是重置
   *
   * 直接把世界时钟对齐，会把正在走的那一段甩到"还没出发"的时刻，行程就卡住了。
   * 所以 leg 的两个时刻、停留起点、旅行起点全部按同一个偏移量平移 ——
   * **剩余时长一点不变**，只是日期变了。日记目录那边会做备份，不覆盖。
   */
  private alignToReal(real: Date, driftMs: number, speed = 1): void {
    const shift = -driftMs;
    const move = (iso: string | null): string | null => {
      if (!iso) return null;
      const t = Date.parse(iso);
      return Number.isFinite(t) ? new Date(t + shift).toISOString() : null;
    };
    /**
     * 两个日期键：**不按「减几天」挪，直接按平移后的世界时间重算。**
     *
     * 减天数会在边界上错一天：`2026-10-31T00:00Z` 减 72 小时零 0.7 秒，
     * 落到 `10-27T23:59:59`，日期就成了 27 号 —— 看上去像凭空跳了一天。
     * （2026-10-31 在副本上实机验的时候就是这么露的。）
     *
     * 而且这两个键的语义本来就是「她这一天已经排过表 / 已经决定过走不走」，
     * 跟着新时钟走才是对的：同步之后她过的就是新日子的表。
     * 原来没有值就保持没有（在家时 `stayDateKey` 是 null，别给它编一个）。
     */
    const here = this.cityOrNull(this.st.hereId);
    const todayKey = here ? localMoment(real, here.tz).dateKey : null;
    const st = this.st;
    const refTz = (here ?? this.resolveHome().city).tz;
    const beforeDayKey = localMoment(new Date(real.getTime() + driftMs), refTz).dateKey;
    const afterDayKey = localMoment(real, refTz).dateKey;
    const dayShift = Math.round((Date.parse(`${afterDayKey}T00:00:00Z`) - Date.parse(`${beforeDayKey}T00:00:00Z`)) / 86_400_000);
    const shiftedOnlineDayMs = (() => {
      const src = st.onlineDayMs ?? {};
      if (!dayShift || !Object.keys(src).length) return src;
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(src)) {
        const nk = /^\d{4}-\d{2}-\d{2}$/.test(k) ? shiftDateKey(k, dayShift) : k;
        out[nk] = Math.min(86_400_000, (out[nk] ?? 0) + Number(v || 0));
      }
      return out;
    })();
    const shiftedCoreSpotKey = st.coreSpotDayKey && dayShift
      ? (/^\d{4}-\d{2}-\d{2}$/.test(st.coreSpotDayKey) ? shiftDateKey(st.coreSpotDayKey, dayShift) : null)
      : st.coreSpotDayKey;
    this.lastOnlineCountMs = real.getTime();
    this.pendingBackfillPhoto = null;
    this.st = {
      ...st,
      clock: { realEpoch: real.toISOString(), worldEpoch: real.toISOString(), speed },
      leg: st.leg ? { ...st.leg, departedAt: move(st.leg.departedAt)!, arriveAt: move(st.leg.arriveAt)! } : null,
      stayStartedAt: move(st.stayStartedAt),
      tripStartedAt: move(st.tripStartedAt),
      // 休息期也在同一段时间轴上：不挪的话，同步之后她会凭空多歇几天或者根本不歇。
      restingUntil: move(st.restingUntil),
      // 到家时刻也是这条时间轴上的一个点 —— 不挪的话，同步之后休息期会凭空变长或变短。
      homeAt: move(st.homeAt),
      // 待批单子和它的冷却也在同一条时间轴上，同一偏移量平移。
      ask: st.ask ? { ...st.ask, askedAt: move(st.ask.askedAt)! } : null,
      askNoAt: move(st.askNoAt),
      // 手上有约时一并平移时间轴起点，避免切回 1x 后 now - acceptedAt 为负导致约定丢失。
      pledge: st.pledge
        ? {
            ...st.pledge,
            acceptedAt: move(st.pledge.acceptedAt) ?? st.pledge.acceptedAt,
            arrivedAt: move(st.pledge.arrivedAt),
            ...(st.pledge.meetCityId ? { meetArrivedAt: move(st.pledge.meetArrivedAt ?? null) } : {}),
          }
        : null,
      onlineDayMs: shiftedOnlineDayMs,
      coreSpotDayKey: shiftedCoreSpotKey ?? null,
      stayDateKey: st.stayDateKey === null ? null : (todayKey ?? st.stayDateKey),
      decidedOn: st.decidedOn === null ? null : (todayKey ?? st.decidedOn),
      lastBeatKey: null, sentBeatKeys: [],   // 日期变了，去重键要跟着作废
    };
    this.persist();
    const hours = Math.round(Math.abs(driftMs) / 3_600_000);
    this.log?.info(
      `世界时间比真实${driftMs >= 0 ? '超前' : '落后'} ${hours} 小时，已对齐到真实时间。`
      + `${st.leg ? '正在走的那一段剩余时长不变。' : ''}`
      + (speed === 1
        ? '天气恢复正常。'
        : `日期回到今天，预报窗口重新可用；但倍速还是 ${speed}x，过一阵还会再拉开。`),
    );
  }


  /* ---------------- 生命周期 ---------------- */

  async start(host: WorldHost): Promise<void> {
    this.host = host;
    this.log = host.log;
    this.unsubHubAuthFailure?.();
    this.unsubHubAuthFailure = onHubAuthFailure((ev: HubAuthFailureEvent) => {
      if (ev.hubUrl !== normHubBaseUrl(resolveEffectiveHubUrl(this.cfg))) return;
      this.hubAuthErrorToken = ev.token;
      this.lastMeetOk = false;
      if (ev.code === 'ACCOUNT_BANNED') {
        this.hubAuthError = `Hub 账号已被封禁：${ev.message || '请联系总服管理员处理'}`;
      } else if (ev.code === 'RENAME_REQUIRED') {
        this.hubAuthError = 'Hub 昵称需按审核要求修改后才可继续使用（请改名后重试）';
      } else {
        this.hubAuthError = `Hub 身份令牌已失效（${ev.code}），请重新认领或通过 tokens/reset 找回：${ev.message}`;
        this.hubAuth = null;
        this.hubAuthFailedUrl = ev.hubUrl;
        this.hubAuthRetryAfterMs = this.realNow().getTime() + 60_000;
      }
    });
    // 密钥搬家（#659 第二条）。要 log 就绪，所以放在这一句之后。
    this.adoptKeys();
    // 沿用用户对「旅行花她的钱」的选择，不因版本更新或 config 缺省被重置回默认值。
    this.syncPayFromLifePref();
    this.warnIfPayFromLifeBlocked();

    let home = this.resolveHome();
    /*
     * 出发地认不出来，要**说出来**。
     *
     * 2026-11-03 一位读者来信：「我尝试加了城市（常熟），发现城市里面没有这个城市，
     * 于是它默认设置成了兰州」。查下来：`resolveHome()` 早就准备好了这句话，
     * 但**没有一个调用点读过 `problem`** —— 全都只用 `.city`。
     * 结果是设置里写着常熟、面板上写着兰州，中间一句解释都没有。
     */
    if (home.problem) {
      host.log.warn(home.problem);
      this.homeProblem = home.problem;
    }
    /*
     * 更新播报要分得清「全新安装」和「老用户升级」。下面 `store.load` 和启动末尾的 `persist()`
     * 都会写出 `state.json`，所以这份「启动前有没有存档」必须现在记下来。
     */
    const hadStateFile = existsSync(join(this.opts.dataDir, 'journey-state.json'))
      || existsSync(join(this.opts.dataDir, 'state.json'));
    const loaded = this.store.load(home.city.id);
    this.st = loaded.state;
    this.migrationProblem = loaded.migrationHold ? loaded.problem : null;
    if (loaded.problem) host.log.warn(loaded.problem);
    if (this.diary.migrationNotice) host.log.warn(this.diary.migrationNotice);
    if (this.photos.migrationNotice) host.log.warn(this.photos.migrationNotice);
    if (this.travelMemory.migrationNotice) host.log.warn(this.travelMemory.migrationNotice);
    this.bootedAt = this.realNow().getTime();
    this.lastWithUser = Boolean(this.cfg.withUser);
    this.lastPayFromLife = Boolean(this.cfg.moneyEnabled && this.cfg.payFromLife !== false);
    this.lastSyncedPayFromLife = Boolean(this.cfg.payFromLife);
    this.lastWeekdaySpotMode = (this.cfg.weekdaySpotMode ?? 'normal');

    /*
     * **读完状态再认一次家**（2026-11-24）。
     *
     * 上面那一次是「拿什么当默认值」，此时状态还没读 —— 没填出发地的话，
     * 它可能刚从日记里推断出一座城。而状态里那个 `homeId` 才是上一轮定下的家。
     * 不在这儿重认一次，下面那段「出发地变了 = 搬家」就会拿日记推断值去覆盖
     * 已定下的家：她每写一篇新城的日记，家就搬一次，回访时那座城就成了「老家」。
     */
    this.stateLoaded = true;
    const settled = this.resolveHome();
    this.homeProblem = settled.problem;
    if (settled.city.id !== home.city.id) {
      host.log.info(
        `出发地按已经定下的${settled.city.name}算（日记里最近待过的是${home.city.name}，那只是她走到的地方）。`,
      );
    }
    home = settled;

    /*
     * 出发地被改了 = 搬家。
     *
     * 原来它只影响「下一趟从哪走」和「回家回哪」，于是会看到自相矛盾的界面：
     * 城市写着兰州、副标题写着「从石家庄出发」、行程是兰州→敦煌 —— 三句话互相打架。
     *
     * 用户改这一项时的意思很直白：**我家在石家庄了。** 所以：
     *   - 她在家（没出门）→ 人跟着搬过去，这就是新的一趟的起点
     *   - 她在外面 → 人不动（她真在兰州），但回家的目标换成新家
     */
    if (this.st.homeId !== home.city.id) {
      const before = this.cityName(this.st.homeId);
      const atHome = this.st.phase === 'home';
      // 若拒约冷却绑定的仍是当前有效约（F6），保留其冷却时间与 ID，避免异地冷启动误清冷却。
      const keepSamePledgeCooldown = (() => {
        if (!this.st.askNoInviteId || !this.st.askNoAt) return false;
        const active = this.activePledge(this.worldNow());
        return Boolean(active && active.inviteId === this.st.askNoInviteId);
      })();
      this.st = {
        ...this.st,
        homeId: home.city.id,
        hereId: atHome ? home.city.id : this.st.hereId,
        // 在家才算「这一趟还没开始」；在外面改家，这一趟照走。
        tripStartedAt: atHome ? null : this.st.tripStartedAt,
        tripId: atHome ? null : this.st.tripId,
        // 这一趟的起点**要保留**：家搬了，但她是打兰州出来的，这不是一回事。
        // 老状态里没有这个字段，那就拿旧家补上 —— 她这一趟确实是打那儿出来的。
        tripHomeId: atHome ? null : (this.st.tripHomeId ?? this.st.homeId),
        tripVisited: atHome ? [] : this.st.tripVisited,
        // 旧家的休息期不该被搬到新家"接着歇完"。
        restingUntil: atHome ? null : this.st.restingUntil,
        // 到家时刻同理：家都换了，旧家的休息期没有意义。
        homeAt: atHome ? null : this.st.homeAt,
        // 待批的那张单子也一起作废：它问的是「从旧家出发去某地」，
        // 家都换了，再点「好」就是让她从新家走向一个旧计划。
        ask: atHome ? null : this.st.ask,
        askNoAt: atHome ? (keepSamePledgeCooldown ? this.st.askNoAt : null) : this.st.askNoAt,
        askNoInviteId: atHome ? (keepSamePledgeCooldown ? this.st.askNoInviteId : null) : (this.st.askNoInviteId ?? null),
        // 方向感属于上一趟：换了家就是新的一趟。
        heading: atHome ? null : this.st.heading,
        lastKm: atHome ? 0 : this.st.lastKm,
        decidedOn: atHome ? null : this.st.decidedOn,
        stayDateKey: atHome ? null : this.st.stayDateKey,
      };
      host.log.info(`出发地 ${before} → ${home.city.name}${atHome
        ? '，她跟着搬过去了'
        : '；她还在外面，回家会回新家'}`);
    }

    const health = this.diary.configure(this.cfg.memoryDir);
    if (health.problem) host.log.warn(health.problem);
    else if (health.notice) host.log.info(health.notice);

    /*
     * 记忆跟日记住同一个文件夹 —— 用户填一次就够。
     * 用的是 diary 探测过可写的那个目录：日记写不进去的地方，记忆也一定写不进去。
     */
    this.travelMemory.configure(health.dir);
    const merged = this.travelMemory.merge(this.st);
    if (merged.grew) {
      host.log.info('接上了另一台机器上的旅行记忆：去过的地方、想去的地方、花的那笔账，都合进来了。');
    }
    this.st = merged.state;

    /*
     * ## 日记写过的地方，也算「去过」（2026-11-24 读者报告）
     *
     * 读者原话：「决定下一站的时候不看日记，反复去同一个地方旅游硬说自己没去过，
     * 直到我提醒她看日记才会重新规划新地点。」
     *
     * 查下来是真的：`pickDestination` 的 `visited` 只读 `st.everVisited`，
     * 从没读过日记；而日记才是「她真去哪儿写过什么」的那份记录。
     * 两份一旦分叉（重装、换机器、状态文件被重置过），她就会回访老地方 ——
     * 而且因为那段历史不在她手上的任何一格，她还会说成「没来过」。
     *
     * 补一次并集就够：只增不减，只在启动时算，不进每回合的渲染路径。
     * 不静默：加了几座就说一句。
     */
    const fromDiary = this.diary.recentCities(60);
    /* 有存档、接上过同步盘的记忆、或者写过日记，都算老用户；三样都没有才是全新安装。 */
    const hasExistingSave = hadStateFile || merged.grew || fromDiary.length > 0;
    const known = new Set(this.st.everVisited);
    const added = fromDiary.filter((id) => !known.has(id) && cityById(id));
    if (added.length) {
      /*
       * `recentCities` 是**新的在前**，而 `everVisited` 是追加顺序（旧的在前）——
       * 这里得倒过来再并，否则「最近去过的几座」会指到最老的那几座。
       */
      this.st = { ...this.st, everVisited: [...this.st.everVisited, ...[...added].reverse()] };
      host.log.info(
        `日记里写过 ${added.length} 座状态里没有的城（${added.map((id) => this.cityName(id)).join('、')}），`
        + '已经补进「去过」的名单 —— 挑下一站时不会再当成没去过。',
      );
    }

    // **启动时强制写一遍。**
    //
    // 不写的话，`state.json` 的字段全看「上一次 persist 是什么时候」——
    // 她在家休息的时候，`ensureClock` 倍速没变就直接返回、`stayTick` 又被
    // `stillResting` 挡住，整个启动流程一次都不落盘。
    // 后果是：扩展升级加了新字段，文件里还是旧格式，看起来像功能没生效
    // （2026-10-31 我自己就看着空的 `heading` 找了一轮）。
    // 现在无论什么状态，启动后磁盘上一定是完整格式。
    // 顺带把「家」对齐：上次回程落在旧家 tripHome、而常住地已经搬走时，
    // 人在家就该立刻站到新家，别等下趟出发才发现起点还是旧的。
    this.syncHomeCityIfChanged();
    this.persist();
    await (this as any).reconcileFailedPendingTickets?.();
    (this as any).syncReturnBundleAcks?.();
    (this as any).reconcileLodgingBalance?.();

    /*
     * 恢复当天作息表：重启不能把「今天已经排好的表」丢掉，否则会重推早上的事件。
     *
     * 位置上报放在 finally 里：2026-11-05 用户改了桌宠名字，管理面板上一直是旧的。
     * 查下来上报只挂在 `rebuildPlan` 末尾，排表一旦抛错（查酒店、查天气、拉邻居，
     * 任何一环），上报就跟着一起没了 —— 而且是静默的，`void reportPresence(...)`
     * 连返回值都没人看。位置和作息是两件事：排不出今天干什么，
     * 不代表别人不该知道她在哪。
     */
    this.lastHubUrl = normHubBaseUrl(resolveEffectiveHubUrl(this.cfg));
    try {
      if (this.st.phase === 'staying') {
        const bootNow = this.worldNow();
        const bootCity = this.cityOrNull(this.st.hereId);
        const bootKey = bootCity ? localMoment(bootNow, bootCity.tz).dateKey : null;
        if (bootCity && bootKey && this.st.stayDateKey && this.st.stayDateKey !== bootKey && this.st.lastDayDigest?.dateKey === this.st.stayDateKey) {
          this.archiveDayDigest(null, bootCity, bootNow, this.st.lastDayDigest);
          this.persist();
        }
        /*
         * 到达日当天重启（单 2.21 Bug-2）：必须沿用 `arrive()` 那次的 `shape='arrival'` 与到达小数时，
         * 否则冷启动默认 `('full', 0)` 会凭空多出上午/换景点节拍，把同一条 beat 再推一遍。
         */
        const arrivalMoment = bootCity && this.st.stayStartedAt
          ? localMoment(new Date(this.st.stayStartedAt), bootCity.tz)
          : null;
        if (arrivalMoment && arrivalMoment.dateKey === bootKey) {
          await this.rebuildPlan(bootNow, 'arrival', arrivalMoment.decimal);
        } else {
          await this.rebuildPlan(bootNow);
        }
      }
    } finally {
      await this.reportHere();
    }
    if (this.isHubMode()) {
      void this.syncHubJourneyProfile(true);
    }
    await this.maybeAutoSwitchPrompts('boot');
    (this as any).updateTravelSleepSlice?.(this.worldNow());

    this.retimer();
    /*
     * 位置心跳：20 分钟一次。
     *
     * `reportHere()` 自己会判断 `phase !== 'staying'` 就返回 —— 在路上不报。
     * 这是有意的：presence 的主键带 city，跨城途中她没有「所在的城」，
     * 硬塞出发地或目的地会让邻居和邀约按错城市匹配。
     */
    this.heartTimer = setInterval(() => void this.reportHere(), HEARTBEAT_MS);
    this.heartTimer.unref?.();

    this.bootTimer = setTimeout(() => void this.tick(), 6000);
    this.bootTimer.unref?.();

    host.log.info(`大肥鱼环游世界已启动 v${PKG_VERSION}：${this.st.phase}，在 ${this.cityName(this.st.hereId)}，日记 ${this.diary.current.dir}`);
    /*
     * 顺手问一句 npm 上最新是哪一版。**不 await** —— 启动不该等一个网络请求；
     * 查不到就当不知道，面板只显示自己的版本。
     */
    /*
     * 用 `startupRefresh` 而不是 `refresh` —— 后者按 TTL 跳过，
     * 于是「下午查过、晚上发了新版」这种情况永远不提醒（2026-11-08 实测）。
     */
    this.scheduleInstalledUpdateNotice(hasExistingSave);
    void this.versionCheck.startupRefresh().then((v) => {
      /* 用 `this.log?.` 而不是闭包里的 `host` —— 这次查询可能在 stop() 之后才回来。 */
      if (v.outdated) this.log?.info(`有新版本：本机 ${v.current}，npm 上 ${v.latest}`);
      this.scheduleAvailableUpdateNotice(v);
    });
    /*
     * 之后每三小时对一次账（TTL 同一个值）。挂 `unref` ——
     * 这条定时器不该让进程活着，她哪天不跑了就该退出。
     */
    this.versionTimer = setInterval(() => { void this.versionCheck.refresh().then((v) => this.scheduleAvailableUpdateNotice(v)); }, 3 * 3_600_000);
    this.versionTimer.unref?.();
  }


  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (this.bootTimer) clearTimeout(this.bootTimer);
    if (this.heartTimer) clearInterval(this.heartTimer);
    if (this.reportRetryTimer) clearTimeout(this.reportRetryTimer);
    if (this.versionTimer) clearInterval(this.versionTimer);
    this.timer = null;
    this.bootTimer = null;
    this.heartTimer = null;
    this.reportRetryTimer = null;
    this.versionTimer = null;
    /* 挂在旧宿主队列里的那一单随宿主一起没了；下次 start() 会照磁盘重新挂。 */
    this.updateInFlight = false;
    this.lastOnlineCountMs = 0;
    this.pendingBackfillPhoto = null;
    this.unsubHubAuthFailure?.();
    this.unsubHubAuthFailure = null;
    this.host = null;
    this.log = null;
  }

  /**
   * 交接结束钩子：同步搭车入队一条当前位置快照事件（piggyback + snapshot），
   * 在投递当下的 render() 中实时重算最新位置与旅途进度。
   */
  onHandoffEnded(): void {
    const host = this.host;
    if (!host) return;
    const senderKey = `handoff-${this.realNow().getTime().toString(36)}`;
    const renderHandoff = (): string => {
      const now = this.worldNow();
      const st = this.st;
      if (st.phase === 'traveling' && st.leg) {
        const { from, to } = citiesOf(st.leg);
        const p = Math.round(progressOf(st.leg, now) * 100);
        return `[交接恢复位置快照] 正在前往${to?.name ?? st.leg.toId}的途中（已走 ${p}%，从${from?.name ?? st.leg.fromId}出发）。`;
      }
      const here = this.cityOrNull(st.hereId);
      const m = here ? localMoment(now, here.tz) : null;
      const clock = m ? `当地 ${fmtHour(m.decimal)}` : '';
      return `[交接恢复位置快照] 目前在${here?.name ?? '当前城市'}${clock ? `（${clock}）` : ''}，处于${st.phase === 'home' ? '在家' : '驻留'}状态。`;
    };
    void this.push(
      'journey.handoff',
      senderKey,
      renderHandoff(),
      'piggyback',
      undefined,
      { dedupe: false, tags: ['snapshot'], deferredRender: renderHandoff },
    );
  }

  /** 升级之后说一说变了什么；全新安装、同版重启、降级都返回 null。 */
  private scheduleInstalledUpdateNotice(hasExistingSave: boolean): void {
    this.holdUpdateNotice(this.updateNotice.planInstalled({
      enabled: this.cfg.updateNoticeEnabled !== false,
      hasExistingSave,
      nowMs: this.realNow().getTime(),
    }));
  }

  private scheduleAvailableUpdateNotice(v: VersionState): void {
    this.holdUpdateNotice(this.updateNotice.planAvailable(v, { enabled: this.cfg.updateNoticeEnabled !== false }));
  }

  private holdUpdateNotice(draft: UpdateNoticeDraft | null): void {
    if (!draft) return;
    /* 「已经更新了」比「有新版」要紧：前一单还没真正说出口之前，不挂也不存新版预告（下次查版本会再排）。 */
    if (this.updateDraft?.kind === 'installed' && draft.kind === 'available') return;
    this.updateDraft = draft;
    this.rearmUpdateNotice();
  }

  /**
   * 把待播的草稿挂进宿主的搭车队列。上一单被睡眠、开关或另一个扩展的冷却拦下时
   * `render()` 会清掉在途标记，由每轮 `tick()` 走到这里补挂；条件还没放开就等下一拍，
   * 免得往宿主队列里堆一串空单。
   */
  private rearmUpdateNotice(): void {
    const draft = this.updateDraft;
    if (!draft || this.updateInFlight || typeof this.host?.pushDeferred !== 'function') return;
    const nowMs = this.realNow().getTime();
    if (!this.updateNoticeAllowed() || this.updateNotice.peerCooling(nowMs)) return;
    this.updateInFlight = true;
    void this.push('journey.update', draft.senderKey, '', 'piggyback', undefined, {
      dedupe: false,
      tags: ['snapshot'],
      skipTogether: true,
      deferredRender: () => {
        const text = this.updateNotice.tryCommitRender(draft, { isAllowed: () => this.updateNoticeAllowed(), nowMs: this.realNow().getTime() });
        this.updateInFlight = false;
        /* 条件都放开了却还是没投，说明这一版已经播过（比如另一份实例），不用再挂。 */
        if (text || (this.updateNoticeAllowed() && !this.updateNotice.peerCooling(this.realNow().getTime()))) this.updateDraft = null;
        return text;
      },
    });
  }

  private updateNoticeAllowed(): boolean {
    return this.cfg.updateNoticeEnabled !== false && this.asleepUntil() <= this.realNow().getTime();
  }

  /**
   * 宿主事件结算回执：journey.beat 结算后释放待投递标记。
   */
  onEventsSettled(events: readonly EventEnvelope[], _outcome?: 'delivered' | 'discarded'): void {
    for (const ev of events) {
      if (ev.type === 'journey.beat') {
        this.pendingBeats.delete(ev.senderKey);
      }
    }
  }


  /* ---------------- 配置解析 ---------------- */

  /**
   * 只读同步「模拟鱼生」广播的常住城 `life-public.json.town`（2026-12-14 单 1）。
   *
   * 家是两边共用的一个事实：她在生活层搬了家，这一边就该跟着搬。
   * 只读不写（那边是唯一的写者），文件缺失、格式坏了、名字认不出来，
   * 一律当「没广播」——退回原来的推断链，绝不为它新建城市。
   */
  private readLifeTownCity(): City | null {
    try {
      const raw = JSON.parse(readFileSync(join(this.opts.dataDir, 'life-public.json'), 'utf8')) as {
        town?: { id?: unknown; name?: unknown };
      };
      const town = raw?.town;
      if (!town || typeof town !== 'object') return null;
      const name = typeof town.name === 'string' ? town.name.trim() : '';
      const id = typeof town.id === 'string' ? town.id.trim() : '';
      if (!name && !id) return null;
      // 先按名字认（含 TOWN_ALIAS 与「XX市」这类后缀规整）。
      const byName = name ? cityByName(name) : null;
      if (byName) return byName;
      // 再按 id 认：别名 id 要能反解；带连字符的 id 前缀、后缀都可能是一段城市别名
      // （`town-luhuatang` 取后缀、`lanzhou-reedpond` 取前缀 —— 单 1 验收遗留 R1）。
      const dash = id.indexOf('-');
      const idParts = dash > 0 ? [id.slice(0, dash), id.slice(dash + 1)] : [];
      for (const key of [id, ...idParts]) {
        if (!key) continue;
        const byId = cityById(key);
        if (byId) return byId;
        const byIdName = cityByName(key);
        if (byIdName) return byIdName;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * 本趟回程的目的地（2026-12-14 单 1）。
   *
   * 旅行中一律钉在**出发时的家** `tripHomeId`，不是每次现算的常住地 ——
   * 否则「兰州出发 → 南京 → 搬家北京」之后回程会跑回北京，和她实际从哪儿出来对不上。
   * 只有在家（没有本趟）或字段缺失/失效时，才回落到当前常住地。
   */
  private activeReturnHome(): City {
    if (this.st.phase !== 'home') {
      const frozenId = this.st.tripHomeId;
      if (frozenId) {
        const frozen = cityById(frozenId);
        if (frozen) return frozen;
      }
    }
    return this.resolveHome().city;
  }

  /**
   * 检查「手动出发地覆盖模拟鱼生常住城」冲突：
   * 只有当 `cfg.homeCity` 填了有效城市、且模拟鱼生广播了不同的有效城市时返回冲突信息。
   */
  private homeConflictInfo(): { cfgHome: string; lifeHome: string } | null {
    const raw = this.cfg.homeCity.trim();
    if (!raw) return null;
    const c = cityByName(raw);
    if (!c) return null;
    const lifeTown = this.readLifeTownCity();
    if (!lifeTown || lifeTown.id === c.id) return null;
    return { cfgHome: c.name, lifeHome: lifeTown.name };
  }

  /**
   * 把「家」的变更同步进位置（2026-12-14 单 1；2026-12-31 单 288 热搬家实时推 Hub）。
   *
   * 在家：家搬哪、人就在哪，下一趟也从新家出发（刚结束一趟、人还站在旧家的
   * `tripHome` 时同样适用）。
   * 旅行中：只更新 `homeId`；`hereId` 与 `tripHomeId` 是本趟的基准，冻结不动。
   * 老档没有 `tripHomeId` 时先补冻旧家，再更新 `homeId`。
   */
  private syncHomeCityIfChanged(): void {
    const resolved = this.resolveHome();
    const home = resolved.city;
    this.homeProblem = resolved.problem;
    const prevHomeId = this.st.homeId;
    const prevHereId = this.st.hereId;
    if (this.st.phase === 'home') {
      if (this.st.homeId === home.id && this.st.hereId === home.id && this.st.tripHomeId === home.id) return;
      this.st = { ...this.st, homeId: home.id, hereId: home.id, tripHomeId: home.id };
    } else {
      if (this.st.homeId === home.id) return;
      this.st = { ...this.st, homeId: home.id, tripHomeId: this.st.tripHomeId ?? this.st.homeId };
    }
    this.persist();
    if (this.st.homeId !== prevHomeId || this.st.hereId !== prevHereId) {
      void this.syncHubJourneyProfile(true);
    }
  }

  /** 出发地。填了不认识的名字要**说出来**，别默默换成默认城市。 */
  private resolveHome(): { city: City; problem: string | null } {
    const raw = this.cfg.homeCity.trim();
    if (raw) {
      const c = cityByName(raw);
      if (c) {
        const lifeTown = this.readLifeTownCity();
        if (lifeTown && lifeTown.id !== c.id) {
          return {
            city: c,
            problem: `当前旅行家「出发地」固定填了「${c.name}」，已覆盖模拟鱼生常住城「${lifeTown.name}」；清空出发地即可自动跟随鱼生回家。`,
          };
        }
        return { city: c, problem: null };
      }
      const fallback = cityByName('兰州') ?? CITIES[0];
      return { city: fallback, problem: `出发地「${raw}」不在内置城市表里，先按${fallback.name}算。` };
    }
    /*
     * ② 生活层广播的常住城（2026-12-14 单 1）：她在「模拟鱼生」里搬了家，
     * 这边跟着搬。这是真实迁居，不是「没配置」，所以不带警示语。
     */
    const lifeTown = this.readLifeTownCity();
    if (lifeTown) return { city: lifeTown, problem: null };
    /*
     * ## 没填出发地：**家只推断一次，之后就钉住**（2026-11-24 读者报告）
     *
     * 原来每次启动都拿「日记里最近出现过的城市」当出发地。于是家跟着日记一路漂：
     * 她到汉中写了日记，家就变成汉中；第二天再回到天水，家又是天水 ——
     * 而 `{{journey.home}}` 是她的**身体基准**（「跟家里一个味道」那些句子全由它算），
     * 提示词里又写着「家那边的体感」。两下一叠，她会把当天那座城说成「我在这儿长大」。
     *
     * 用户看到的是「谎报出生地」，而且和「反复回同一座城」连着 ——
     * 每隔几天她的故乡就换一座。
     *
     * 所以：日记兜底只用来**定第一次**，定完写进 `st.homeId`（下面 `start()` 里做），
     * 之后一律认那个值。用户改配置随时能覆盖。
     */
    if (this.stateLoaded) {
      const pinned = cityById(this.st.homeId);
      if (pinned) {
        return {
          city: pinned,
          problem: `还没设「从哪儿出发」，一直按${pinned.name}算 —— 这个值定下来就不随旅行变了。`
            + '想换在设置里填一个城市名。',
        };
      }
    }
    const recent = this.diary.recentCities(1)[0];
    const fromDiary = recent ? cityById(recent) : null;
    if (fromDiary) {
      return {
        city: fromDiary,
        problem: `还没设「从哪儿出发」，先按日记里最近待过的${fromDiary.name}算 —— 之后就按它不变了。`
          + '想换在设置里填一个城市名。',
      };
    }
    const c = cityByName('兰州') ?? CITIES[0];
    return {
      city: c,
      problem: `还没设「从哪儿出发」，先按${c.name}算 —— 之后就按它不变了。`
        + '在设置里填一个城市名就改过来了。',
    };
  }


  /** 这一段跨不跨国。票价按这个加价，所以要和 `fareOf` 一起看。 */
  private legCrossBorder(leg: Journey): boolean {
    const a = this.cityOrNull(leg.fromId);
    const b = this.cityOrNull(leg.toId);
    if (!a || !b) return false;
    return a.country !== b.country;
  }

  /**
   * 买票 —— **出发那一刻就付**（2026-11-16）。
   *
   * 原来在到站时结算，注释理由是「票是出发前买的，但花了多少到站才成事实」。
   * 那句话在没有改签的世界里自洽；加上退票就崩了 —— 旧票从没记过账，
   * 退的时候没得退，账面上只剩一笔凭空多出来的钱。
   *
   * 顺带修好一个老漏洞：她坐了一段被中途打断的腿（他叫回家、或者改签），
   * 到站结算永远等不到，这一趟的票钱就**从来没扣过**。
   *
   * 返回带 `fare` 的腿 —— 那张票的凭据，退票按它退。
   */
  private buyTicket(leg: Journey): Journey {
    // 取整之后才记账：`addSpent` 内部也会 `Math.round`，凭据必须等于**实扣的钱**，
    // 否则退票按未取整的价退，一趟改签能差出一块钱（2026-11-16 测试抓到 0.4）。
    const fare = Math.round(this.fareOfLeg(leg, this.legCrossBorder(leg)));
    /*
     * 单 41：购票这一刻锁死支付渠道和稳定票号，先落盘再投递。
     * 之后中途切 payFromLife / moneyEnabled 都不改变本腿退款路径。
     */
    const buyId = transportBuyId(leg.id);
    // 购票窗口开始，中间任何 persist 都不许提前投递票文件。
    this.suppressDeferredFlush = true;
    // 先只记内存 spent 并锁定稳定 ID；票文件等调用方 persist 状态成功后才写。
    const ticketRef = fare > 0
      ? this.addSpent(fare, '路费', { pendingId: buyId, deferTicket: true })
      : null;
    if (ticketRef) this.deferredTransportTickets.push({ id: buyId, amount: fare, note: '路费' });
    const paidVia: NonNullable<Journey['paidVia']> = !this.cfg.moneyEnabled
      ? 'untracked'
      : this.cfg.payFromLife === false
        ? 'local'
        : (ticketRef ? 'life' : 'legacy');
    return {
      ...leg,
      fare,
      paidVia,
      ticketFare: fare,
      departedRealMs: this.realNow().getTime(),
      ...(ticketRef ? { spendPendingId: buyId, origTicketStatus: 'pending' as const } : {}),
    };
  }


  private cityName(id: string): string {
    return cityById(id)?.name ?? id;
  }


  private cityOrNull(id: string): City | null {
    return cityById(id);
  }


  /* ---------------- 池子总数 ---------------- */

  /** 最近一次取到的「今天池子里多少只」。见 `probeStatus`。 */
  private poolProbe: { at: number; value: number; taken: number } | null = null;

  /**
   * 最近一次取到的「这座城今天来过几只、这会儿有几个」。
   *
   * `here` 是服务端 `/sight` 的 `here` —— 今天这座城的去重 uid 数。**算不算她自己，
   * 取决于今天有没有对这座城成功上报过 presence**（见 `presenceReported`）：
   * 上报过就含她，面板要减一；在家/在路上从不上报，那条 `here` 里就没有她，减一等于少报一只。
   *
   * `cityId` / `day` 不参与取值、只参与**失效判断**：换了城或跨了天，这个数就不再回答
   * 「这座城今天来过几只」了，必须重查。少了这两个字段会出现「人在拉萨、面板写着成都
   * 今天来过 11 只」—— 一个数字错得比没有更糟。见 `probeNearby`。
   */
  private nearbyProbe: { at: number; here: number; n: number; cityId: string; day: string } | null = null;

  /**
   * 今天对哪座城成功上报过 presence。
   *
   * 只为一件事服务：判断服务端那个 `here` 里有没有她自己。`reportHere()` 只在
   * `phase === 'staying'` 时上报，在家和在路上一条都不会发 —— 那时候减一是错的。
   */
  private presenceReported: { cityId: string; day: string } | null = null;

  /**
   * 上一次「同城那条线掉了之后重试」的真实时刻。
   *
   * 只给 `refreshMeetIfDown` 用：判成没连上之后按 2/4/8/16/30 分钟退避，正常情况不写。
   */
  private meetRetryAt = 0;

  /** 连续失败了几次。退避的指数，一成功就清零。 */
  private meetRetryStep = 0;


  /* ---------------- 巡检 ---------------- */

  /**
   * 家那边今天的天气（2026-11-17 加）。
   *
   * **只有 `phase === 'home'` 才走这条** —— 出门之后天气由当天的作息表带
   * （`plan.weather`），两边都查会多打一倍请求，而停留时那份还更准（按目的地的城）。
   *
   * 失败静默：查不到就是没有天气，她少一句「今天有点冷」，日子照过。
   * 不因为一个天气接口把巡检打成半瘫。
   */
  private async refreshHomeWeather(now: Date): Promise<void> {
    if (this.plan) return;
    const city = this.cityOrNull(this.st.hereId) ?? this.resolveHome().city;
    const m = localMoment(now, city.tz);
    /* 只有今天这一份且真的查到了（w 非空）才跳过；失败的 null 不锁死全天，3 分钟后可重试。 */
    if (this.homeWeather?.w && this.homeWeather.dateKey === m.dateKey && this.homeWeather.cityId === city.id) return;
    const realMs = this.realNow().getTime();
    const cooldown = this.homeWeather?.w === null ? 3 * 60_000 : 30 * 60_000;
    if (realMs - this.homeWeatherAt < cooldown) return;
    this.homeWeatherAt = realMs;
    this.weather.setKey(this.amapKey());
    const w = await this.weather.forecast(city, m.dateKey).catch(() => null);
    this.homeWeather = { dateKey: m.dateKey, cityId: city.id, w };
  }

  private async tick(): Promise<void> {
    if (!this.host) return;
    /**
     * 并发闸。
     *
     * `setInterval` 不管上一次跑完没有就会再叫一次。而一次 tick 里有 `await pushEvent`，
     * 宿主慢的时候完全可能超过 60 秒。两次 tick 叠在一起，两边都会读到同一个旧的
     * `lastBeatKey`，于是**同一条「午饭」被推两遍**。
     *
     * 2026-10-31 的三十天压缩模拟第一次抓到它（3 条重复），生产环境里表现是
     * 「她偶尔把同一件事说两遍」，而且日志上完全看不出问题。
     */
      if (this.ticking) return;
      this.ticking = true;
      this.skipHomeAutoThisTick = false;
      this.claimedThisTick = null;
      this.claimPersistFailedThisTick = false;
      try {
        this.rearmUpdateNotice();
        // 单 41 返修：每轮巡检先补投「save 成功、写票前崩溃」遗漏的稳定票。
        this.ensureTransportTickets();
        // 单 41 审计：正常巡检收口在途原票/租车票终态回执，并清掉无主历史回执。
        this.reconcileTransportOrigReceipts();
        // 单 41 退修：撤改后还没执行完的改道意图，重启/下轮巡检继续执行到完成。
        if (this.st.pendingLegRedirect) {
          if (this.st.leg || this.st.phase !== 'staying') {
            this.st = { ...this.st, pendingLegRedirect: null };
            this.persist();
          } else {
            await this.executePendingLegRedirect(this.worldNow());
          }
        }
      // 若设置页热写了新密钥进 cfg，先及时搬进 .env 并更新内存/客户端。
      if ((this.cfg.amapKey ?? '').trim() || (this.cfg.imageKey ?? '').trim()) {
        this.adoptKeys();
      }
      const backendSigNow = resolveImageBackendMeta(this.cfg).signature;
      if (backendSigNow !== this.lastObservedBackendSig && !this.promptAutoSwitching) {
        await this.maybeAutoSwitchPrompts('tick');
      }
      const prefNow = Boolean(this.cfg.payFromLife);
      if (this.lastSyncedPayFromLife === null) {
        this.lastSyncedPayFromLife = prefNow;
      } else if (prefNow !== this.lastSyncedPayFromLife) {
        this.lastSyncedPayFromLife = prefNow;
        this.savePayFromLifePref(prefNow);
      }
      await (this as any).reconcileFailedPendingTickets?.();
      (this as any).reconcileLodgingBalance?.();
      (this as any).syncReturnBundleAcks?.();
      this.warnIfPayFromLifeBlocked();
      // 在 ensureClock() 改写倍速前记下停机期间实际运行的倍速，使离线世界时长与时钟结算完全同口径。
      const prevSpeed = this.st.clock?.speed ?? this.speedNow();
      this.ensureClock();
      /*
       * **他离开了多久** —— 基准是**上一次巡检**（2026-11-13 改）。
       *
       * 原来拿 `lastTickAt`（「上一次她真的说过话」）当基准，而它只在触发这条提示时
       * 才写回，平时说话不写 —— 于是 `现在 − lastTickAt` 量的是**距上次触发多久**，
       * 不是他离开多久。表现就是每 6 小时准点报一次「你回来了」，人一直在电脑前。
       * 读者在 Discussion #586 报的正是这个，日志里四次触发间隔 6h00m03s–6h00m56s。
       *
       * 现在用 `lastSeenAt`：**这一轮巡检跑过就记一笔**，所以 Core 在跑时差值永远是
       * 几分钟；只有进程真的停摆（关掉应用、合盖休眠、被挂起）才会变大。
       * 停摆是我们唯一能诚实观测到的东西 —— 见 `state.ts` 里那段说明。
       *
       * 顺序要紧：**先按旧值算差值，再把这一轮记进去**，反了就永远是 0。
       */
      const realNowMs = this.realNow().getTime();
      const seenAt = this.st.lastSeenAt ? Date.parse(this.st.lastSeenAt) : Number.NaN;
      this.awayMs = Number.isFinite(seenAt) ? Math.max(0, realNowMs - seenAt) : 0;
      this.awayReviewMs = this.st.phase === 'staying' && this.awayMs >= 90 * 60_000 ? this.awayMs : 0;
      const worldAwayMs = this.awayMs * prevSpeed;
      // 每拍重算，别让上一拍的结论漏到这一拍（见 `awayCrossedDecide` 的声明）。
      this.awayCrossedDecide = false;
      this.awayCrossedMs = 0;
      this.accumulateOnlineMs(this.worldNow(), realNowMs);
      this.markSeen(realNowMs);
      const now = this.worldNow();
      (this as any).updateTravelSleepSlice?.(now);
      /* 单 33：free 模式超时轻提醒/轻量兜底（在 ensureClock 与对账之后、节拍推送前，ticking 闸内）。 */
      await this.tickFreeSpotScheduling(now);
      /* 单 34：消费双宠约定指令票（ensureClock 与待处理票对账之后、plan/beat 推送前，ticking 闸内；失败只 log）。 */
      await this.consumeDuoAgreements(now);
      if (this.pendingReviewDateKey) {
        const curCity = this.cityOrNull(this.st.hereId);
        const curKey = curCity ? localMoment(now, curCity.tz).dateKey : '';
        if (this.st.phase !== 'staying' || !curKey || this.pendingReviewDateKey !== curKey) {
          this.pendingReviewDateKey = null;
        }
      }
      /*
       * 车费结算放在**三个 phase 分支之前**。
       *
       * 三个分支各有 `return`，写进任何一支都会有另一支的人永远不结算 ——
       * 而「在家打个车」恰恰是最常见的场景。
       */
      const settledCrossCity = this.settleRides();
      await this.handleSettledCrossCityCharters(now, settledCrossCity);
      await this.syncCrossCityCharterFromLive(now);
      // 先扣除超过 12 小时世界时间的大段停机离线时间，必须在下面 awayNote 清空 awayMs 之前执行。
      this.creditPledgeOffline(now, worldAwayMs);
      /*
       * 若此刻正在路上，等下面 `travelTick(now)` 先结算到站再核对约定 ——
       * 否则离线期间其实已经按时坐车到了约定城，开机第一拍会先被 `prunePledge` 判成「没赶上」。
       */
      if (this.st.phase !== 'traveling') {
        this.prunePledge(now);
      }
      // 日记目录可能被用户热改（换同步盘），每次巡检顺便对一次。
      const health = this.diary.configure(this.cfg.memoryDir);
      if (health.problem && health.problem !== this.diary.current.problem) this.log?.warn(health.problem);
      // 记忆跟着日记的目录走：热改了同步盘，两边一起换，别只换一半。
      this.travelMemory.configure(health.dir);
      const withUserNow = Boolean(this.cfg.withUser);
      if (this.lastWithUser === null) {
        this.lastWithUser = withUserNow;
      } else if (withUserNow !== this.lastWithUser) {
        this.lastWithUser = withUserNow;
        if (this.st.phase !== 'home') {
          await this.push(
            'journey.beat',
            `with-user-${realNowMs.toString(36)}`,
            withUserNow
              ? `同行状态更新：从现在起，他跟你一块走这一趟（叙事同行，这一趟是「我们」一起走，不再是一个人走）。${withUserTogetherNote(true)}`
              : `同行状态更新：接下来改回你一个人继续走（那个人隔着屏幕看你，不在身边）。${withUserTogetherNote(false)}`,
            'debounce',
          );
        }
      }
      const payNow = Boolean(this.cfg.moneyEnabled && this.cfg.payFromLife !== false);
      if (this.lastPayFromLife === null) {
        this.lastPayFromLife = payNow;
      } else if (payNow !== this.lastPayFromLife) {
        this.lastPayFromLife = payNow;
        if (!payNow) {
          const n = this.purgePendingSpendTickets();
          if (n > 0) this.log?.info(`已关闭扣她钱包，清理掉 ${n} 张尚未结算的旅途扣款条子。`);
        }
      }
      const wfModeNow = this.cfg.weekdaySpotMode ?? 'normal';
      if (this.lastWeekdaySpotMode === null) {
        this.lastWeekdaySpotMode = wfModeNow;
      } else if (wfModeNow !== this.lastWeekdaySpotMode) {
        this.lastWeekdaySpotMode = wfModeNow;
        if (this.st.phase === 'staying') {
          await this.rebuildPlan(now);
        }
      }
      const hubNow = normHubBaseUrl(resolveEffectiveHubUrl(this.cfg));
      if (this.lastHubUrl === null) {
        this.lastHubUrl = hubNow;
      } else if (hubNow !== this.lastHubUrl) {
        this.lastHubUrl = hubNow;
        this.hubAuth = null;
        this.hubAuthError = '';
        this.hubAuthErrorToken = '';
        this.hubAuthFailedUrl = '';
        this.hubAuthRetryAfterMs = 0;
        this.hubAuthFailStep = 0;
        this.lastHubExtSyncAt = 0;
        this.lastHubExtKey = '';
        this.lastMeetOk = null;
        this.poolProbe = null;
        this.nearbyProbe = null;
      }
      /* 热搬家实时同步（2026-12-31 单 288）：在阶段分支与 Hub/天气刷新前对齐常住城。 */
      this.syncHomeCityIfChanged();

      if (hubNow) {
        void this.syncHubJourneyProfile();
      }

      // 换歌时立刻反应，而不是等到出发那一刻。
      //
      // 原来只有两个采样点：`depart()` 和路上中间那个节点。用户放了歌，
      // 她可能几个小时都不提一句 —— 那不是没反应，是**根本没往这儿看**。
      // 现在每次巡检都看一眼，歌名带地名的当场进「想去」。
      //
      // **不推事件。** 音乐扩展自己就「换歌必说一句」，这边再推一条，
      // 桌宠会连着说两句同样的事。状态变了，她下次开口自然会用上。
      this.syncSongWish();
      /*
       * **离线跨过了当天的发车决策点 —— 这一拍不补判。**（2026-11-15，用户来信）
       *
       * 反馈原样：她在大连第 3 天，12:17 刚查完 `journey_now`，12:18 说「大连才第三天，
       * 我还没待够」，同一分钟后台上车去了秦皇岛 —— 日志里写着「他离开了 13 小时」。
       *
       * 根因不是「发车不看日程」（日程和发车本来就是两套东西：一个是今天的作息，
       * 一个是这一站住几天）。根因是**决定权的时间归属错了**：发车判定属于
       * 「当地早上八点、她在场的那一拍」，而那 13 小时里没人做出这个决定。
       * 开机后补算，等于把「她不在时该发生的事」塞进她刚回来的这一分钟 ——
       * 于是她一边说没待够，后台一边买票，两句话自相矛盾。
       *
       * 做法只改一件事：跨过去了就是跨过去了，**今天不补判**。
       * 她照常过今天的日程，明天早上八点重新判 —— 想走的话明天还是走。
       * 不改状态机、不加持久化字段（`decidedOn` 本来就是这个语义：「这天已经判过了」），
       * 只在巡检里算一个当拍有效的标记，交给 `stayTick` 的新一天分支去读。
       *
       * **不动世界时间。** 锚回开机时刻看着更「合理」，实际会让她的人生断档：
       * 他关一晚电脑，她的世界就停一晚，那她已经过去的十三个小时成了假的。
       * 世界时间连续是这套东西的地基，问题从来不在时间会走，在于走的时候没人替她做决定。
       */
      if (this.st.phase === 'staying' && this.awayMs >= AWAY_CROSS_MIN_MS) {
        const here = this.cityOrNull(this.st.hereId);
        const today = here ? localMoment(now, here.tz) : null;
        if (here && today && this.st.decidedOn !== today.dateKey) {
          const before = new Date(now.getTime() - worldAwayMs);
          if (decisionCrossedWhileAway(before, now, here.tz)) {
            /*
             * 真正的落地在 `stayTick` 的「新的一天」分支 —— 那里决定 `decidedOn`
             * 是重置成 `null`（照常给一次机会）还是直接记成今天（今天不判）。
             * 这里只算、不落状态：那一行会把值覆盖掉，而 `awayMs` 到下面
             * `awayNote` 就被清零了，等不到 `stayTick` 再来读。
             *
             * **日志也挪过去了**（2026-11-23）。原来在这儿就直接说「今天不补判」，
             * 而这一拍之后 `stayTick` 未必真的走到那个分支（还在路上、恰好又在睡、
             * 有急约 `urgentPledge`）—— 说了却没发生，日志就成了伪证。
             * 现在这句只在真正把今天锁死的那一行旁边打。
             */
            this.awayCrossedDecide = true;
            this.awayCrossedMs = this.awayMs;
          }
        }
      }
      /*
       * **「你不在的这段时间」**（2026-11-11）。
       *
       * 放在 phase 分支之前：她可能在城里待着，也可能正在路上 —— 两种都要说，
       * 所以不能挂在 `advanceBeats`（只有 stay 会走到那儿）上。
       *
       * 推一条独立事件，不堆十条。旧版本那种「一起涌出来」是队列积压的副作用，
       * 不是设计；`world.ts` 开头写着为什么后来改掉了。
       *
       * 推完清掉 `awayMs` —— 一段离开只说一次。
       * `lastSeenAt` 不用在这儿动：上面 `markSeen()` 已经把它推到当前时刻了。
       */
      if (this.awayMs >= 6 * 3_600_000) {
        if (this.willEmitStayReview(now)) {
          this.awayMs = 0;
        } else {
          const note = this.awayNote();
          if (note) {
            const hours = Math.round(this.awayMs / 3_600_000);
            this.log?.info(`他离开了 ${hours} 小时，说一句这段时间的事。`);
            await this.push('journey.beat', `away-${hours}-${now.toISOString().slice(0, 13)}`, note, 'flush');
          }
          /*
           * 一段离开只说一次。`lastSeenAt` 在上面已经推到当前时刻了，
           * 这里只清内存值 —— 否则同一轮里后面再读一次 `awayMs` 还会当成离线。
           */
          this.awayMs = 0;
        }
      }
      /*
       * 这里原来还有一段「`lastTickAt` 为空时补一个」——2026-11-13 删掉了。
       * 它的注释写着「下面这两个分支之外的路径也要记『她刚说过话』」，
       * 但代码只做了「从来没有时初始化」，从来没在她说真话时更新过 ——
       * 说明与实现不一致，正是那个「每 6 小时准点报一次」的直接来源。
       * 现在 `markSeen()` 每轮巡检都记，这一整块没有存在必要了。
       */

      /*
       * 池子总数：每次巡检都问一句（内部有 20 分钟缓存，绝大多数时候立刻返回）。
       *
       * 原来只在「不在城里停留」时才补 —— 因为 staying 那条路会由 `rebuildPlan` 顺带取。
       * 可那次取数是**当天第一次排表**时的事：一条鱼早上 6 点定了行程，`plan.pool` 就一直是 15，
       * 到了中午池子涨到 24 她还显示 15（2026-11-06 Mr.Q 两台机器一个 25 一个 15 就是这么来的）。
       */
      // 一个请求两样：池子总数 + 谁在找伴（60 分钟闸，绝大多数轮次立刻返回）。
      await this.probeStatus(now);

      /*
       * 同城那一格多久没换过了（2026-11-20）。
       *
       * 那个数字原来只在**当天第一次排表**时取一次，之后一天不动 —— 早上 6 点这城没人，
       * 面板就一整天写「这段时间没别人」，而服务端其实知道今天来过几只（`here`）。
       * 这里按小时刷一次名单 + 那个数字，逻辑在 `probeNearby`。
       */
      await this.probeNearby(now);

      /*
       * 同城那条线刚才判成没连上的话，自己再试一次（2026-11-20）。
       *
       * 紧跟在 `probeStatus` 后面：那一句证明了服务器活着，这一句判断的
       * 只是「同城那个接口刚才是不是抖了一下」。逻辑在 `refreshMeetIfDown`。
       */
      await this.refreshMeetIfDown(now);

      /*
       * 家那边的天气（2026-11-17）。**放在 home 分支之前** —— 那一支里有好几处 `return`
       * （休息期、在睡），写进去就会被它们整段跳过，于是「她在家躺了三天没天气」。
       * 方法内部只在 `phase === 'home'` 时才真去查，别的 phase 立刻返回。
       */
      await this.refreshHomeWeather(now);

      /* life 信箱行程约定联动（2026-12-24）：放在 home 各提前 return 之前，出门/停驻中也能收到取消与还价。 */
      await (this as any).tickMailTrips?.(now);

      if (this.st.phase === 'home') {
        // G4/P10：最后一次 await 之后先同步家并重取当前世界钟，再判歇息、待办、冲突、夜间窗与发车。
        this.syncHomeCityIfChanged();
        const homeNow = this.worldNow();
        /* 在家预约的未来餐到点也要结算；放在休息 / 睡眠 / 出发那几个 return 之前。 */
        this.flushDueScheduledMeals(homeNow);
        if (this.stillResting(homeNow)) return;
        /* 她在睡、在病中静养或正忙着生活动作 —— 在家也不出门（也不弹「让我出门吧」），等忙完恢复再说。 */
        const nowMs = this.realNow().getTime();
        if (this.sickUntil().untilMs > nowMs) return;
        if (this.asleepUntil() > nowMs || this.lifeBusyUntilMs() > nowMs) return;
        /*
         * 他早些时候说了走、可生活层当时还在收尾 —— 到点了，把这一趟补上（2026-12-11）。
         *
         * 位置讲究：
         *  · 排在 busy 检查**之后** —— 她还在吃饭就继续等，不能抢在热饭前头；
         *  · 排在「出门等点头」**之前** —— 这一趟是他亲口要的，再问一遍是废话。
         */
        const pending = this.st.pendingDepart;
        if (pending && pending.kind === 'depart') {
          if (nowMs - pending.afterMs >= 24 * 3_600_000) {
            this.st = { ...this.st, pendingDepart: null };
            this.persist();
            this.log?.info(`在等的那一趟（去 ${pending.toId}）拖过一天了，作罢。`);
          } else if (pending.afterMs > nowMs) {
            return;
          } else {
            const currentHome = this.resolveHome().city;
            if (pending.pledgeInviteId) {
              const active = this.activePledge(homeNow);
              const homeConflict = hasHomePledgeConflict(active, currentHome.id);
              const validPending = Boolean(
                active
                && active.inviteId === pending.pledgeInviteId
                && (!pending.originPhase || pending.originPhase === this.st.phase)
                && (!pending.originCityId || pending.originCityId === currentHome.id)
                && this.pledgeStop(active) === pending.toId
                && pending.toId !== currentHome.id
                && !homeConflict,
              );
              if (!validPending) {
                this.clearConflictingBoundAsk(pending.pledgeInviteId);
                this.st = { ...this.st, pendingDepart: null };
                this.skipHomeAutoThisTick = true;
                this.persist();
                this.log?.info(`赴约待办（去 ${pending.toId}）已失效或与当前家冲突，已废弃并停拍。`);
                if (active && homeConflict) {
                  await this.push(
                    'journey.pledge',
                    `pledge-home-conflict-${active.inviteId}-${currentHome.id}`,
                    `手上去${this.cityName(active.cityId)}${active.meetCityId && !active.meetArrivedAt ? `（在${this.cityName(active.meetCityId)}碰头）` : ''}的约定与当前常住地${currentHome.name}重合，已停止待发车 —— 不会买零程票、标记假到达或擅自退团。`,
                    'flush',
                  );
                }
                return;
              }
            }
            const city = cityById(pending.toId);
            this.st = { ...this.st, pendingDepart: null };
            this.persist();
            if (!city) {
              this.log?.warn(`在等的那一趟目的地「${pending.toId}」认不出来，作罢。`);
              return;
            }
            await this.depart(homeNow, true, {
              to: city,
              ...(pending.modeId ? { mode: modeById(pending.modeId) ?? undefined } : {}),
              ...(pending.modeWord ? { modeWord: pending.modeWord } : {}),
              ...(pending.pledgeInviteId ? {
                pledgeInviteId: pending.pledgeInviteId,
                originPhase: pending.originPhase,
                originCityId: pending.originCityId,
              } : {}),
            });
            return;
          }
        }
        /*
         * 他开了「出门等点头」：她**不许自己走，但要开口问**。
         *
         * 原来这里只有一句 `return` —— 那条鱼从此再没动过，而且一句话都不说。
         * 开关的本意是「先问我」，不是「永远别走」；而「问」这个动作原来根本不存在，
         * 于是他看到的是「她在家躺了半个月」，只会以为扩展坏了。
         */
        if (this.skipHomeAutoThisTick) return;
        // F1：本拍刚认领过约定，末端驱动前按当时约 ID 与 stop 再次核对状态，不符即止。
        if (this.claimedThisTick) {
          const curPledge = this.activePledge(homeNow);
          if (
            !curPledge
            || curPledge.inviteId !== this.claimedThisTick.inviteId
            || this.pledgeStop(curPledge) !== this.claimedThisTick.stopId
            || this.st.phase !== 'home'
            || this.st.pendingDepart
          ) {
            return;
          }
        }
        // F6 / G4 P9：在家驱动前同时复核终点与仍待会合点是否已迁入当前常住地，同步清失效绑定卡。
        const holdingAtHome = this.activePledge(homeNow);
        const homeNowCity = this.resolveHome().city;
        if (hasHomePledgeConflict(holdingAtHome, homeNowCity.id)) {
          this.skipHomeAutoThisTick = true;
          this.clearConflictingBoundAsk(holdingAtHome!.inviteId);
          await this.push(
            'journey.pledge',
            `pledge-home-conflict-${holdingAtHome!.inviteId}-${homeNowCity.id}`,
            `手上去${this.cityName(holdingAtHome!.cityId)}${holdingAtHome!.meetCityId && !holdingAtHome!.meetArrivedAt ? `（在${this.cityName(holdingAtHome!.meetCityId)}碰头）` : ''}的约定与当前常住地${homeNowCity.name}重合，已停止自动驱动 —— 不会弹卡、买零程票、标记假到达或擅自退团。`,
            'flush',
          );
          return;
        }
        const departMode = resolveDepartMode(this.cfg);
        if (departMode === 'pet_decide') {
          // 单 41：默认由鱼自主决定，只提醒，绝不私自买票发车或写随机公告。
          const local = localMoment(homeNow, homeNowCity.tz);
          const holding = this.activePledge(homeNow);
          const stopCity = holding ? cityById(this.pledgeStop(holding)) : null;
          const reminderText = holding && stopCity
            ? `手上还守着和${this.whoOfPledge(holding)}去${this.cityName(holding.cityId)}的同行约定（下一站${stopCity.name}）。准备动身直接调 journey_go_to(city="${stopCity.name}")；临时去不了用 journey_give_up 撤约，不自己上车。`
            : `在${homeNowCity.name}歇够了。想去哪儿跟我说一声，我帮你安排出发（journey_go_to）；想再歇几天也说一声（journey_stay）。我就不自己上车了。`;
          await this.push(
            'journey.stay',
            `depart-reminder-${local.dateKey}`,
            reminderText,
            'debounce',
          );
          return;
        }
        if (departMode === 'ask_user') {
          await this.askToDepart(homeNow);
          return;
        }
        // H2：通知未决期间暂停自动购票；冲突暂停约须整趟重验通过并清 autoPaused 后才放行。
        const autoPledge = this.activePledge(homeNow);
        if (autoPledge && this.pendingInviteNoticeIds.has(autoPledge.inviteId)) return;
        if (autoPledge?.autoPaused && !this.recheckPausedPledge(homeNow, autoPledge)) return;
        await this.depart(homeNow);
        return;
      }
      if (this.st.phase === 'traveling') {
        await this.travelTick(now);
        this.prunePledge(now);
        return;
      }
      await this.stayTick(now);
    } catch (e) {
      this.log?.warn(`巡游巡检出错：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.ticking = false;
    }
  }


  /**
   * 这一趟的休息期到哪一刻结束。`null` = 没有休息期（不在家 / 天数为 0 / 老状态没记）。
   *
   * ## 为什么是算出来的，不是存下来的
   *
   * 2026-11-06 的一份 bug 报告（「逐光的光道虫」，v0.7.5）：
   *
   * > 「这个扩展在某次回来之后就定死了 11 月 7 号才能出发，间隔改 0 也没法让它手动出门」
   *
   * 查下来确实如此，而且比报告说的还硬一点 —— `restingUntil` 是**到家那一瞬**
   * 用当时的 `restDays` 算好、盖死在 `state.json` 里的。之后把「在家歇几天」
   * 改成 0，没有任何代码会去改它，而 `stillResting()` 是唯一判据：
   * 定时巡检被它挡、面板上「让她出发」也被它挡，用户点了只看到一句
   * 「她还在休息，还没到能走的日子」，而设置里明明写着 0。
   *
   * 现在改成派生值：**到家时刻 + 当前配置**。配置一改就生效，
   * 不需要去接「配置变更」那种容易漏掉一个入口的回调。
   *
   * `homeAt` 是 0.7.9 之后才有的字段；老状态没有它就退回那条盖章的记录，
   * 行为与升级前一致（不会因为升级就把人家的休息期清零）。
   */
  private restEndsAt(): Date | null {
    const days = Math.max(0, this.cfg.restDays);
    if (days <= 0) return null;
    const since = this.st.homeAt;
    if (since) {
      const t = Date.parse(since);
      if (Number.isFinite(t)) return new Date(t + days * 86_400_000);
    }
    const until = this.st.restingUntil;
    if (!until) return null;
    const u = Date.parse(until);
    return Number.isFinite(u) ? new Date(u) : null;
  }


  private stillResting(now: Date): boolean {
    const end = this.restEndsAt();
    return !!end && now.getTime() < end.getTime();
  }


  /**
   * 休息期到哪天哪一刻，按**她那边的**时区算（`11-07 10:47`）。
   *
   * 原来面板显示的是 `restingUntil.slice(5, 10)` —— 那是 UTC 日期；
   * 后来只取 `MM-DD` 丢了钟点，「日期到了但钟点未到」的大半天里会显得自相矛盾。
   */
  private restDayLabel(): string | null {
    const end = this.restEndsAt();
    if (!end) return null;
    const tz = this.st.phase === 'home'
      ? this.resolveHome().city.tz
      : (this.cityOrNull(this.st.hereId)?.tz ?? this.resolveHome().city.tz);
    const m = localMoment(end, tz);
    const hh = String(m.hour).padStart(2, '0');
    const mm = String(m.minute).padStart(2, '0');
    return `${m.dateKey.slice(5)} ${hh}:${mm}`;
  }


  /* ---------------- 出发 ---------------- */

  /**
   * 歌名里提到的城市，自动进「想去」。
   *
   * 这是**字面能确定**的那部分（《成都》《回到拉萨》），交给代码；
   * 「许巍该不该让人想起西安」那种联想交给 `journey_draw_to` 让她自己说。
   * 两条路分开，是因为硬编联想一定会编错，而字面匹配不会。
   */
  private maybeSongWish(np: NowPlaying | null): void {
    if (!np) return;
    const c = cityMentioned(np.title);
    if (!c || c.id === this.st.hereId) return;
    if (this.st.wishes.includes(c.id)) return;
    this.st = { ...this.st, wishes: [...this.st.wishes, c.id] };
    this.log?.info(`歌里提到${c.name}，记进想去的地方。`);
  }


  /**
   * 出发。
   *
   * `manual` = 他在面板上按了「让她出发」。手动那一下**跳过两个门禁**：
   * 加载宽限、以及 7–21 点的出门窗口。理由很简单 —— 他明确要求现在走，
   * 这时候再跟他说「现在不是出门的点」就是抬杠。
   */
  /**
   * 看一眼现在放的是什么，换了歌就处理一次。
   *
   * 只做「歌名里字面提到的城市」→ 进想去清单（`maybeSongWish` 里有去重）。
   * **不放事件、不催她说话** —— 理由写在 `tick()` 里的注释：
   * 音乐扩展负责「换歌必说一句」，这边负责「她心里多了一个想去的地方」。
   */
  private syncSongWish(): void {
    const np = this.currentSong();
    const title = np?.title ?? null;
    if (!title || title === this.lastSongTitle) return;
    this.lastSongTitle = title;
    this.maybeSongWish(np);
  }


  private async depart(
    now: Date,
    manual = false,
    /**
     * 明确指定的目的地 / 交通方式（`journey_go_to` 传进来）。
     *
     * 不传就是老样子：她自己挑去哪、掷骰子决定怎么去。
     * 传了就不许被 `pickDestination` / `pickMode` 覆盖 —— 用户点名要坐高铁，
     * 结果安排她蹬自行车，就是这个反馈的原始现场。
     */
    opts: {
      to?: City;
      mode?: TravelMode;
      modeWord?: string;
      pledgeInviteId?: string | null;
      originPhase?: 'home' | 'staying' | 'traveling';
      originCityId?: string | null;
    } = {},
  ): Promise<void> {
    /*
     * ---- 生活层还在收尾：这一趟先排着，到点再走（2026-12-11 Mr.Q）----
     *
     * 三处入口都要挡：自动巡检（tick 里挡）、他点名（`journey_go_to` 里挡）、
     * 以及「他在面板上点了好」那一路（`journey_ask` → 这里）——
     * 最后一处没有文字回执可给，所以挡在这里，记进 pending 让巡检补发。
     */
    const realNowMs = this.realNow().getTime();
    const lifeBusyMs = this.lifeBusyUntilMs();
    if (lifeBusyMs > realNowMs) {
      if (opts.to && this.st.phase === 'home') {
        this.st = {
          ...this.st,
          pendingDepart: {
            kind: 'depart',
            toId: opts.to.id,
            modeId: opts.mode?.id ?? null,
            modeWord: opts.modeWord ?? null,
            afterMs: lifeBusyMs,
            reason: '生活层还在收尾',
            ...(opts.pledgeInviteId ? {
              pledgeInviteId: opts.pledgeInviteId,
              originPhase: opts.originPhase ?? this.st.phase,
              originCityId: opts.originCityId ?? this.resolveHome().city.id,
            } : {}),
          },
        };
        this.persist();
      }
      this.log?.info(
        `生活层还没收尾，这一趟（去${opts.to?.name ?? '她挑的下一站'}）先排着，`
        + `等 ${Math.max(1, Math.ceil((lifeBusyMs - realNowMs) / 60_000))} 分钟后再说。`,
      );
      return;
    }
    if (this.st.phase === 'home') {
      const sick = this.sickUntil();
      if (sick.untilMs > this.realNow().getTime()) {
        this.log?.info(`她这会儿在家生病静养（${sick.reason}），不能出家门。`);
        return;
      }
    }
    // G4/P10：同步最新家并重取当前世界钟，再判 [7,21) 出门窗与后续约冲突。
    if (this.st.phase === 'home') this.syncHomeCityIfChanged();
    now = this.worldNow();
    const home = this.resolveHome().city;
    const from = this.st.phase === 'home' ? home : (this.cityOrNull(this.st.hereId) ?? home);
    if (!manual) {
      if (this.realNow().getTime() - this.bootedAt < BOOT_GRACE_MS) return;
      const boot = localMoment(now, from.tz).decimal;
      if (boot < 7 || boot >= 21) return;
    }

    this.maybeSongWish(this.currentSong());
    let to: City;
    let km: number;
    /*
     * **手上有一份还没到期的约定，就去那座城。**
     *
     * 2026-11-06 加的。原来只有「接了邀约那一瞬间正好在城里、由 `moveOn` 带走」
     * 这一条路能兑现约定；而 `journey_accept` 现在允许**在家**接（见那里的说明），
     * 从家出发走的是这个 `depart` —— 没有这一条，她会答应人家去成都，
     * 第二天早上却按自己的口味去了乌鲁木齐，而且没有任何一处报错。
     */
    if (opts.pledgeInviteId) {
      const boundActive = this.activePledge(now);
      const conflictHome = this.st.phase === 'home' && hasHomePledgeConflict(boundActive, home.id);
      if (!boundActive || boundActive.inviteId !== opts.pledgeInviteId || conflictHome) {
        this.skipHomeAutoThisTick = true;
        this.clearConflictingBoundAsk(opts.pledgeInviteId);
        this.log?.warn(`绑定约定（${opts.pledgeInviteId}）已取消或与当前家冲突，不再发车。`);
        if (boundActive && conflictHome) {
          await this.push(
            'journey.pledge',
            `pledge-home-conflict-${boundActive.inviteId}-${home.id}`,
            `手上去${this.cityName(boundActive.cityId)}${boundActive.meetCityId && !boundActive.meetArrivedAt ? `（在${this.cityName(boundActive.meetCityId)}碰头）` : ''}的约定与当前常住地${home.name}重合，已停止发车 —— 不会买零程票、标记假到达或擅自退团。`,
            'flush',
          );
        }
        return;
      }
    }
    const pledged = opts.to ? null : this.activePledge(now);
    if (!manual && !opts.to && pledged && this.pendingInviteNoticeIds.has(pledged.inviteId)) return;
    if (!manual && !opts.to && pledged?.autoPaused && !this.recheckPausedPledge(now, pledged)) return;
    if (this.st.phase === 'home' && hasHomePledgeConflict(pledged, home.id)) {
      this.skipHomeAutoThisTick = true;
      this.clearConflictingBoundAsk(pledged!.inviteId);
      await this.push(
        'journey.pledge',
        `pledge-home-conflict-${pledged.inviteId}-${home.id}`,
        `手上去${this.cityName(pledged.cityId)}${pledged.meetCityId && !pledged.meetArrivedAt ? `（在${this.cityName(pledged.meetCityId)}碰头）` : ''}的约定与当前常住地${home.name}重合，已停止发车 —— 不会买零程票、标记假到达或擅自退团。`,
        'flush',
      );
      return;
    }
    /*
     * 赴约的第一段是**见面城**，不是最终那座城（2026-11-07）。
     * 原来直接取 `pledged.cityId` —— 加了见面城之后，那等于跳过会合点直奔目的地，
     * 「一起走」就成了各走各的。
     */
    const pledgedCity = pledged ? cityById(this.pledgeStop(pledged)) : null;
    if (opts.to) {
      to = opts.to;
      km = Math.round(distanceKm(from, to));
      if (this.st.phase === 'home' && to.id === from.id) {
        this.log?.warn(`指定目的地（${to.name}）与当前家重合，不买零程票出发。`);
        return;
      }
    } else if (pledgedCity) {
      to = pledgedCity;
      km = Math.round(distanceKm(from, pledgedCity));
      if (this.st.phase === 'home' && to.id === from.id) {
        this.log?.warn(`目的地/碰头城（${to.name}）与当前家重合，不买零程票出发。`);
        return;
      }
      this.log?.info(`手上有约：往${pledgedCity.name}走（${this.whoOfPledge(pledged!)}）。`);
    } else {
      const picked = this.pickNextLeg(from);
      if (!picked) {
        this.log?.warn('没有可去的地方，这一趟不出发。');
        return;
      }
      to = picked.city;
      km = picked.km;
      if (!manual) {
        if (this.travelWillingLeft() !== null) {
          const wc = this.travelWillingCheck({
            legs: this.travelWillingLegs(from, to, km, true),
            days: STAY_DAYS_MIN,
            to,
            kind: 'depart',
          });
          if (!wc.ok) {
            const dayKey = localMoment(now, from.tz).dateKey;
            if (this.lastLowBudgetLogDay !== dayKey) {
              this.lastLowBudgetLogDay = dayKey;
              this.log?.info(`手头可动用旅费仅 ${wc.left} 元，不够往返${to.name}吃住（约需 ${wc.need} 元），先在家攒钱（${wc.tier} 档，下限 ${wc.floor} 元）。`);
            }
            return;
          }
        } else {
          const afford = this.homeDepartAffordable(from, to, km);
          if (!afford.ok) {
            const dayKey = localMoment(now, from.tz).dateKey;
            if (this.lastLowBudgetLogDay !== dayKey) {
              this.lastLowBudgetLogDay = dayKey;
              this.log?.info(`手头可动用旅费仅 ${afford.left} 元，不够往返${to.name}吃住（约需 ${afford.need} 元），先在家攒钱。`);
            }
            return;
          }
        }
      }
    }
    /*
     * 单 25：意愿分档接入 `depart()`（含 pledgedCity 出发前复检）。
     * 用户点名（goTo/answerAsk）已先检查过，这里再兜一次底，防止中途跌档。
     * R2：复检前先解析约定的走法（`opts.to` 时也可能经 `pledgeFor(to)` 找回约定），
     * 否则约定里记的飞机在 short 档不会触发 NO_FLY 的 dropPledge 分支。
     */
    const tripPledge = pledged ?? this.pledgeFor(to);
    const plannedMode = opts.mode ?? this.pledgedMode(tripPledge, from, to, km);
    if (!this.lifeTravelGateCheck('depart').ok) return;
    if (this.travelWillingLeft() !== null) {
      const wc = this.travelWillingCheck({
        legs: this.travelWillingLegs(from, to, km, true),
        days: tripPledge?.days ?? STAY_DAYS_MIN,
        to,
        kind: 'depart',
        modeId: plannedMode?.id,
      });
      if (!wc.ok) {
        if (tripPledge && this.pledgeStop(tripPledge) === to.id) {
          this.dropPledge(now, `去${to.name}那趟旅费不够（${wc.reason}），跟${this.whoOfPledge(tripPledge)}说好的那趟只能算了。`);
        }
        this.log?.info(`去${to.name}这一趟按旅费分档先不走：${wc.reason}`);
        return;
      }
    }
    const willingNoFly = typeof this.travelWillingNoFly === 'function' && this.travelWillingNoFly();
    const mode = plannedMode
      // 约定里点过走法就照它 —— 那是他自己说的「买机票吧」，不该被掷骰子盖掉。
      // 他这次又点了名（`opts.to`）但没再说方式时，`pledged` 是 null，要靠 `pledgeFor` 找回来。
      ?? pickMode(from, to, km, Math.random, this.isTight(), this.noFly() || willingNoFly, this.affordMode(km, 0.5, from.country !== to.country, { from, to }), !this.effectiveHasLicense(), this.effectiveLifeEnergy());
    if (mode && mode.id === 'plane' && (willingNoFly || this.noFly()) && !opts.mode) {
      if (tripPledge && this.pledgeStop(tripPledge) === to.id) {
        this.dropPledge(now, `去${to.name}那趟当前旅费档位不坐飞机，跟${this.whoOfPledge(tripPledge)}说好的那趟只能算了。`);
      } else {
        this.log?.info(`当前旅费档位不坐飞机，去${to.name}这一趟先不飞。`);
      }
      return;
    }
    if (!mode) {
      /*
       * **「没有可用交通方式」和「买不起」是两件事，原来都说成前一句。**
       *
       * 2026-11-05 的 money 档抓到一条：`兰州 → 迪拜 没有可用交通方式，换一个目的地`。
       * 迪拜有机场、飞机飞得到 —— 真实原因是余钱只够这一趟的一半，买不起那张票。
       * 级别也不该是 warn：路是通的，只是今天不走，明天钱够了就走。
       * 写成 warn，日志里会跟「城市表里根本没有路」这种真问题混在一起。
       */
      if (!canTravel(from, to)) {
        this.log?.warn(`${from.name} → ${to.name} 没有可用交通方式，换一个目的地。`);
      } else {
        this.log?.info(`买不起去${to.name}的票（${km} 公里），这一轮不出发。`);
      }
      return;
    }

    const grade = this.pickSeatFor(mode.id, km, this.legCrossBorder({ fromId: from.id, toId: to.id } as Journey), opts.modeWord ?? '', { from, to });
    const isCamper = mode.id === 'car' && grade?.id === 'campervan';
    let externalRv: import('./rv-bridge.ts').RvBookData | null = null;
    if (isCamper && !this.st.car) {
      const rv = await this.tryRentRvExternal({
        pickupCity: from,
        returnCity: to,
        days: 5,
        worldNow: now,
        note: `从${from.name}房车自驾前往${to.name}，预计租期 5 天`,
      });
      if (rv.outcome === 'booked') externalRv = rv.data;
    }
    // 走鱼鱼出行租房车成交时，租金已由对方单源入账：跨城路费仅按普通油电费 1.0x 结算，不再叠加 1.5x 房车溢价。
    const buyGrade = externalRv && grade ? { ...grade, mult: 1 } : grade;
    // 单 41 复核：回滚基点必须在 buyTicket / 租车 addSpent 之前捕获，含本次 spent 与 car。
    const purchaseState = this.st;
    const purchasePlan = this.plan;
    const leg = this.buyTicket(buildJourney({ from, to, mode, km, at: now, speed: this.speedNow(), grade: buyGrade }));
    // 记下这一趟是从哪个家出发的 —— 用户途中改家时，面板要靠它说清「人没跟家一起搬」。
    this.st = { ...this.st, tripHomeId: home.id };
    /*
     * **自驾 = 这趟有车了**（2026-11-06）。
     *
     * 用户来信：「如果是自驾那么这次全程应该都是自驾，去景点也是自驾」。
     * 所以车不是「一段路的交通方式」，是跟着她走的东西 —— 记进 state，
     * 之后每天排日程时（`planDay` 的 `car`）就开车去景点，油钱按公里。
     *
     * 从家出发开的是自己的车（不花钱）；在外面出发要租 —— 日租 200，
     * 按三天算一笔（房车自驾按五天），还车时不该退的那部分就当折旧。
     * 走鱼鱼出行房车成交时跳过内置 600 租金，避免重复扣费。
     */
    if (mode.id === 'car') {
      if (!this.st.car) {
        // 单 41 退修：本腿新租标记（local/内置/外部都算），撤改只释放本腿新租、保留既有车。
        Object.assign(leg, { carRentedHere: true });
        const fuel: 'oil' | 'ev' = Math.random() < 0.4 ? 'ev' : 'oil';
        if (externalRv) {
          this.st = {
            ...this.st,
            car: {
              fuel,
              days: externalRv.days,
              km: 0,
              tier: 'camper',
              camper: true,
              rentalId: externalRv.rentalId,
              rentalSource: 'fish-ride',
              ...(externalRv.plate ? { plate: externalRv.plate } : {}),
              dailyRate: externalRv.dailyRate,
              rentalTotal: externalRv.total,
              pickupCityId: from.id,
              returnCityId: to.id,
            },
          };
        } else {
          const fromHome = from.id === home.id;
          if (!fromHome && this.cfg.moneyEnabled) {
            // 单 41：内置租车与车票同绑本腿，退款时按同一稳定 ID 精准退回。
            const carId = transportCarId(leg.id);
            const carRef = this.addSpent(600, '租车', { pendingId: carId, deferTicket: true });
            if (carRef) this.deferredTransportTickets.push({ id: carId, amount: 600, note: '租车' });
            Object.assign(leg, {
              ...(carRef ? { carSpendPendingId: carId, origCarStatus: 'pending' } : {}),
              carFare: 600,
            });
          }
          this.st = {
            ...this.st,
            car: {
              fuel,
              days: fromHome ? 0 : (isCamper ? 5 : 3),
              km: 0,
              ...(isCamper ? { tier: 'camper' as const, camper: true, rentalSource: 'builtin' as const } : {}),
            },
          };
        }
      } else if (isCamper && !this.st.car.camper) {
        this.st = { ...this.st, car: { ...this.st.car, camper: true } };
      }
    }
    const tripVisited = this.st.tripVisited.includes(to.id)
      ? this.st.tripVisited
      : [...this.st.tripVisited, to.id];

    this.st = {
      ...this.st,
      phase: 'traveling',
      pendingReturnChoice: null,
      ask: null,
      hereId: from.id,
      leg,
      ask: null,
      tripStartedAt: this.st.tripStartedAt ?? now.toISOString(),
      tripId: this.st.tripStartedAt
        ? (this.st.tripId ?? newTripId(now.getTime()))
        : newTripId(now.getTime()),
      tripVisited,
      lastBeatKey: null, sentBeatKeys: [],
      roadMarks: [],
      stayDateKey: null,
      stayStartedAt: null,
      decidedOn: null,
      // 人都离开这座城了，昨天宣布的那一趟自然作废。
      announceDepartOn: null,
      announceCityId: null,
      announceModeId: null,
      announceModeWord: null,
      announceReturn: false,
      spotDaysConsumed: 0,
      coreSpotDayKey: null,
      dayDigests: [],
    };
    this.awayReviewMs = 0;
    this.pendingReviewDateKey = null;
    this.pendingBackfillPhoto = null;
    this.st = { ...this.st, eveningStayCheckedKey: null };
    this.plan = null;
    if (!this.persistPurchase(purchaseState, purchasePlan)) return;
    void this.syncHubJourneyProfile(true);

    const via = leg.viaIds.map((id) => this.cityName(id));
    const viaText = via.length
      ? `，路上会经过${via.slice(0, 4).join('、')}一带`
      : '';
    /*
     * 「火车」两个字后面接车次号，整件事立刻有了画面。
     *
     * 班次是**按线路和日期算出来的**（见 `timetable.ts`）：同一段路同一天固定，
     * 她今天说 G2028、晚上写日记还是 G2028。没有真实时刻表可用 —— 12306 不开放 ——
     * 但把车次、席别、站台写对，读的人不会觉得是编的。
     */
    const departLocal = localMoment(now, from.tz);
    const sched = makeSchedule(
      mode.id, from, to, departLocal.dateKey, leg.km, leg.durationWorldHours, leg.seat,
    );
    const how = scheduleText(mode.id, sched) || mode.name;
    await this.push(
      'journey.depart',
      `depart-${leg.id}`,
      /*
       * 事件正文不用「她」自称（2026-11-16 读者报告，见 world-photo.ts 的 journey.photo）。
       * 这条事件经 external_event_frame 投递，那一区的语义是「别人的话」——
       * 里面出现「她」，模型会拿它当第三方，同一段 reasoning 里人称来回跳。
       */
      `出发了。${from.name}当地 ${fmtHour(departLocal.decimal)}，`
      + `${from.name} → ${to.name}，${how}，直线约 ${leg.km} 公里，`
      + `这一趟要走 ${humanHours(leg.durationWorldHours)}${viaText}。`
      + `\n${mode.feel}`
      + `\n（${to.name}那边这会儿是 ${this.localClock(now, to)}。到了自然就知道。）`
      /*
       * **一起去的那一趟，车上不止一个人。**（2026-11-07 Mr.Q）
       *
       * 判据：已经跟人在见面城碰上了（`meetArrivedAt` 有值）、还没到约定的目的地
       * （`arrivedAt` 为空）、而且这一趟正是从见面城出发的。三条缺一条都不说 ——
       * 人还没见着就说「挨着坐」，那是替她编。
       */
      + (this.st.pledge && !this.st.pledge.arrivedAt && this.st.pledge.meetCityId === from.id
        && this.st.pledge.meetArrivedAt
          ? `\n${travelWith(this.whoOfPledge(this.st.pledge), mode.name, seedOf(`${leg.id}|go`), this.warmthOf(this.st.pledge))}`
          : '')
      + (this.cfg.withUser
          ? `\n这一趟是他跟你一块出发（叙事同行，聊天和日记里自然说「我们」）。\n${withUserTogetherNote(true)}`
          : withUserTogetherNote(false))
      + songLine(this.currentSong()),
      'flush',
    );
  }


  /* ---------------- 等他点头 ---------------- */

  /**
   * 想出门，但开关要求先问 —— 那就问。
   *
   * ## 为什么必须落成一条可见的东西
   *
   * 「征求意见」如果只在她脑子里，用户永远不知道她在等。所以这里做的是
   * **写一张待批单**（`st.ask`）+ 推一条消息。面板读到这张单，就在「她此刻」
   * 顶上画一张卡片和两个按钮（好 / 不好）。
   *
   * ## 三个不变量
   *
   * 1. **同一时刻只有一张单。** 已经有了就不重复问 —— 催第二遍不叫礼貌。
   * 2. **问出去的东西会过期。** 挂过 20 小时就当作没人答，进冷却，不常驻面板。
   * 3. **被回绝之后要冷一天。** 否则下一轮巡检立刻重问，还问同一座城。
   */
  /** G3：统一校验三类确认卡来源（home 对最新家，staying 对当前停留城，缺来源一律失效）。 */
  private isAskOriginValid(a: Ask, phase: Phase, homeId: string, hereId: string): boolean {
    if (a.originPhase === 'home') return phase === 'home' && homeId === a.originCityId;
    if (a.originPhase === 'staying') return phase === 'staying' && hereId === a.originCityId;
    return false;
  }

  /** H2：冲突暂停约自动恢复前重验忙休、门禁与最新整趟可达/意愿/预算；通过则清 autoPaused，否则停驶保约。 */
  private recheckPausedPledge(now: Date, pledge: Pledge): boolean {
    const realNowMs = this.realNow().getTime();
    if (this.lifeBusyUntilMs() > realNowMs) return false;
    if (this.sickUntil().untilMs > realNowMs) return false;
    if (this.st.phase === 'home' && this.stillResting(now)) return false;
    if (this.st.returning || this.st.work || this.st.pendingDepart) return false;
    const home = this.resolveHome().city;
    if (this.st.phase === 'home' && hasHomePledgeConflict(pledge, home.id)) return false;
    if (!this.lifeTravelGateCheck('accept').ok) return false;
    const dest = cityById(pledge.cityId);
    if (!dest) return false;
    const fromHere = this.st.phase === 'home' ? home : (this.cityOrNull(this.st.hereId) ?? home);
    const useMeet = pledge.meetCityId && !pledge.meetArrivedAt && fromHere.id !== dest.id
      ? cityById(pledge.meetCityId)
      : null;
    const returnHome = this.st.phase === 'home' ? home : this.activeReturnHome();
    const legs = buildTripLegs(fromHere, useMeet, dest, returnHome);
    if (!pledge.arrivedAt && legs.length && !checkPledgeLegsCore(this, legs).ok) return false;
    const wc = this.travelWillingCheck({
      legs,
      days: pledge.days,
      to: dest,
      kind: 'accept',
      // K2：暂停恢复复用用户改签偏好 modeId 或接约时显式方式附注 willingModeId（不用于强买机票）。
      ...((pledge.modeId ?? pledge.willingModeId) ? { modeId: pledge.modeId ?? pledge.willingModeId } : {}),
    });
    if (!wc.ok) return false;
    if (!this.pledgeAffordable(legs, pledge.days + 1, dest).ok) return false;
    if (this.st.pledge?.inviteId === pledge.inviteId && this.st.pledge.autoPaused) {
      const { autoPaused: _cleared, ...rest } = this.st.pledge;
      this.st = { ...this.st, pledge: rest };
      this.persist();
    }
    return true;
  }

  /** H6 / G4 P8：共用保约冲突拦停逻辑（清失效绑定卡与待办、停拍、推冲突、保约零票零退团）。 */
  private async blockHomePledgeGoTo(holdingPledge: Pledge, home: City): Promise<{ text: string; isError: boolean }> {
    this.skipHomeAutoThisTick = true;
    this.clearConflictingBoundAsk(holdingPledge.inviteId);
    if (this.st.pendingDepart?.pledgeInviteId === holdingPledge.inviteId) {
      this.st = { ...this.st, pendingDepart: null };
      this.persist();
    }
    await this.push(
      'journey.pledge',
      `pledge-home-conflict-${holdingPledge.inviteId}-${home.id}`,
      `手上去${this.cityName(holdingPledge.cityId)}${holdingPledge.meetCityId && !holdingPledge.meetArrivedAt ? `（在${this.cityName(holdingPledge.meetCityId)}碰头）` : ''}的约定与当前常住地${home.name}重合，已停止保约出发 —— 不会买票、标记假到达或擅自退团。`,
      'flush',
    );
    return {
      text: `这趟保约出发已拦下：约定终点/碰头城与当前常住地${home.name}重合，已保留约定未买票未退团，请先手动核对处理（如放弃该约用 journey_give_up）。`,
      isError: true,
    };
  }

  /** G4/P9：在家与约定冲突时同步废弃仍绑定本约且失效的出发卡（绝不动后来新卡或有效排队卡）。 */
  private clearConflictingBoundAsk(inviteId: string): boolean {
    if (this.st.ask && this.st.ask.kind === 'depart' && this.st.ask.pledgeInviteId === inviteId) {
      this.st = { ...this.st, ask: null };
      this.persist();
      return true;
    }
    return false;
  }

  /** 单 41 退修：异地 ask_user 的到期预告必须先落持久确认卡，用户点确认后才执行。 */
  private async requestAwayDepartConfirm(now: Date): Promise<void> {
    let replaced = false;
    if (this.st.ask) {
      const homeId = this.resolveHome().city.id;
      const age = now.getTime() - Date.parse(this.st.ask.askedAt);
      const expired = !Number.isFinite(age) || age >= ASK_TTL_MS;
      if (!expired && this.isAskOriginValid(this.st.ask, this.st.phase, homeId, this.st.hereId)) return;
      this.st = { ...this.st, ask: null };
      this.persist();
      replaced = true;
    }
    const isReturn = Boolean(this.st.announceReturn);
    const destId = isReturn ? '' : (this.st.announceCityId ?? '');
    const nextSeq = (this.st.askSeq ?? 0) + 1;
    this.st = {
      ...this.st,
      askSeq: nextSeq,
      ask: {
        askId: newAskId(),
        kind: 'away_depart',
        cityId: destId,
        days: null,
        inviteId: null,
        withPet: null,
        note: null,
        askedAt: now.toISOString(),
        pledgeInviteId: null,
        originPhase: this.st.phase,
        originCityId: this.st.hereId,
        requireAskId: Boolean(replaced || nextSeq >= 2 || this.st.askNoAt),
      },
    };
    this.persist();
    const label = isReturn
      ? '按昨天说好的，今天该回家了'
      : (destId ? `昨天说好今天出发去${this.cityName(destId)}` : '昨天说好的今天出发');
    await this.push(
      'journey.ask',
      `ask-away-${now.toISOString()}`,
      `${label} —— 要走的话在面板上点确认；不点就先留在这儿。`,
      'flush',
    );
  }

  /** 执行昨天已说好的那一趟（用户确认或 auto/pet 履行时调用）。 */
  private async executeAnnouncedDeparture(now: Date): Promise<void> {
    const here = this.cityOrNull(this.st.hereId) ?? this.resolveHome().city;
    const moment = localMoment(now, here.tz);
    if (this.st.announceReturn) {
      const reason = this.st.returnReason ?? 'done';
      this.st = {
        ...this.st,
        announceDepartOn: null,
        announceCityId: null,
        announceModeId: null,
        announceModeWord: null,
        announceReturn: false,
      };
      this.persist();
      await this.goHome(now, here, reason);
      return;
    }
    const dest = this.st.announceCityId ? this.cityOrNull(this.st.announceCityId) : null;
    const plannedMode = this.st.announceModeId ? modeById(this.st.announceModeId as ModeId) : undefined;
    const plannedWord = this.st.announceModeWord ?? undefined;
    let chosenMode = plannedMode;
    let blockedReason = '';
    if (dest && chosenMode) {
      const km = distanceKm(here, dest);
      const usable = usableModesFor(here, dest, km);
      const afford = this.affordMode(km, 0.5, here.country !== dest.country, { from: here, to: dest });
      if (!usable.some((m) => m.id === chosenMode!.id)) {
        chosenMode = undefined;
        blockedReason = '原定方式眼下走不通';
      } else if (chosenMode.id === 'plane' && this.noFly()) {
        chosenMode = undefined;
        blockedReason = '眼下盘缠吃紧，暂不坐飞机';
      } else if (chosenMode.id === 'car' && !this.effectiveHasLicense()) {
        chosenMode = undefined;
        blockedReason = '眼下未持有效驾照';
      } else if (afford && !afford(chosenMode)) {
        chosenMode = undefined;
        blockedReason = `眼下盘缠不够买${plannedMode!.name}`;
      }
    }
    if (plannedMode && !chosenMode && dest) {
      const km = distanceKm(here, dest);
      const afford = this.affordMode(km, 0.5, here.country !== dest.country, { from: here, to: dest });
      const fallback = pickMode(here, dest, km, Math.random, this.isTight(), this.noFly(), afford, !this.effectiveHasLicense(), this.effectiveLifeEnergy());
      if (!fallback) {
        this.st = { ...this.st, announceDepartOn: null, announceCityId: null, announceModeId: null, announceModeWord: null, announceReturn: false };
        this.persist();
        await this.push(
          'journey.stay',
          `announce-blocked-${moment.dateKey}-${dest.id}`,
          `本来约好今天去${dest.name}（原计划坐${plannedMode.name}），但${blockedReason}，其他方式也暂时买不起，只好先留在${here.name}。`,
          'debounce',
        );
        return;
      }
      chosenMode = fallback;
      await this.push(
        'journey.departing',
        `announce-fallback-${moment.dateKey}-${dest.id}`,
        `原定今天坐${plannedMode.name}去${dest.name}，但${blockedReason}，已改乘${fallback.name}出发。`,
        'debounce',
      );
    }
    this.st = { ...this.st, announceDepartOn: null, announceCityId: null, announceModeId: null, announceModeWord: null, announceReturn: false };
    this.persist();
    await this.moveOn(now, here, {
      ...(dest ? { to: dest } : {}),
      ...(chosenMode ? { mode: chosenMode } : {}),
      ...(chosenMode && plannedMode && chosenMode.id === plannedMode.id && plannedWord ? { modeWord: plannedWord } : {}),
    });
  }

  private async askToDepart(now: Date): Promise<void> {
    // G4/P10：同步最新家并重取世界钟，防止等待跨 21:00 或迁入已入夜时区。
    if (this.st.phase === 'home') this.syncHomeCityIfChanged();
    now = this.worldNow();
    if (this.st.phase === 'home' && this.sickUntil().untilMs > this.realNow().getTime()) return;
    const pledged = this.activePledge(now);
    const homeNow = this.resolveHome().city;
    const from = this.st.phase === 'home'
      ? homeNow
      : (this.cityOrNull(this.st.hereId) ?? homeNow);
    const cur = this.st.ask;
    let replacedCard = false;
    let expiredPledgeClear = false;
    let staleInvalidClear = false;
    if (cur) {
      const age = now.getTime() - Date.parse(cur.askedAt);
      const isExpired = !Number.isFinite(age) || age >= ASK_TTL_MS;
      if (!isExpired) {
        // G3/P5：三类卡统一验来源；无来源或因搬家/换城失效的占位卡均无冷却清理并重建强校验新卡。
        const originInvalid = !this.isAskOriginValid(cur, this.st.phase, homeNow.id, this.st.hereId);
        const departPledgeInvalid = cur.kind === 'depart'
          && Boolean(cur.pledgeInviteId)
          && (!pledged || pledged.inviteId !== cur.pledgeInviteId || this.pledgeStop(pledged) !== cur.cityId);
        const departOriginInvalid = originInvalid || departPledgeInvalid;
        if (departOriginInvalid || (pledged && cur.kind === 'depart' && cur.pledgeInviteId !== pledged.inviteId)) {
          replacedCard = true;
          if (departOriginInvalid) staleInvalidClear = true;
        } else {
          return;
        }
      } else if (pledged) {
        // 已过期且手上有赴约：清掉过期卡但绝不写入拒 X 冷却，直接尝试弹赴约新卡（置 requireAskId）。
        expiredPledgeClear = true;
        replacedCard = true;
      } else {
        // 过期 = 一直没人理。按被回绝处理：清卡、进冷却，别在面板上留一块化石。
        this.st = { ...this.st, ask: null, askNoAt: now.toISOString(), askNoInviteId: cur.inviteId ?? null };
        this.persist();
        this.log?.info('她问的那件事一直没回音，按没人答处理。');
        return;
      }
    }
    const clearExpiredOnly = () => {
      if (!expiredPledgeClear && !staleInvalidClear) return;
      this.st = { ...this.st, ask: null };
      this.persist();
    };
    if (this.st.askNoAt) {
      const since = now.getTime() - Date.parse(this.st.askNoAt);
      const coolingThis = pledged ? this.st.askNoInviteId === pledged.inviteId : true;
      if (coolingThis && Number.isFinite(since) && since < ASK_COOLDOWN_MS) {
        clearExpiredOnly();
        return;
      }
    }

    /*
     * 只在她那边的**白天**问。
     *
     * 凌晨三点弹一张「让我出门吧」的卡片，对他来说是打扰，对她来说是没常识。
     * 挡住的这一轮直接 return，下一轮巡检自然等到早上 —— 和 `depart` 那个
     * 7–21 点的窗口是同一个道理，只是这里连问都不该在半夜问。
     */
    const hour = localMoment(now, from.tz).decimal;
    if (hour < 7 || hour >= 21) {
      clearExpiredOnly();
      return;
    }

    // F6：同时复核终点与仍待会合点是否与当前家重合，任一重合即推冲突事件并停拍。
    if (pledged && this.st.phase === 'home' && (
      pledged.cityId === from.id
      || (pledged.meetCityId && !pledged.meetArrivedAt && pledged.meetCityId === from.id)
    )) {
      this.skipHomeAutoThisTick = true;
      clearExpiredOnly();
      await this.push(
        'journey.pledge',
        `pledge-home-conflict-${pledged.inviteId}-${from.id}`,
        `手上去${this.cityName(pledged.cityId)}${pledged.meetCityId && !pledged.meetArrivedAt ? `（在${this.cityName(pledged.meetCityId)}碰头）` : ''}的约定与当前常住地${from.name}重合，不弹出发确认卡 —— 不会买零程票、标记假到达或擅自退团。`,
        'flush',
      );
      return;
    }

    const pledgedCity = pledged ? cityById(this.pledgeStop(pledged)) : null;
    const picked = pledgedCity
      ? { city: pledgedCity, km: Math.round(distanceKm(from, pledgedCity)) }
      : this.pickNextLeg(from);
    if (!picked) {
      this.log?.warn('没有可去的地方，这一轮连问都不用问。');
      clearExpiredOnly();
      return;
    }
    if (!this.lifeTravelGateCheck('ask').ok) {
      clearExpiredOnly();
      return;
    }
    if (this.travelWillingLeft() !== null) {
      const wc = this.travelWillingCheck({
        legs: this.travelWillingLegs(from, picked.city, picked.km, true),
        days: pledged?.days ?? STAY_DAYS_MIN,
        to: picked.city,
        kind: 'ask',
      });
      if (!wc.ok) {
        const dayKey = localMoment(now, from.tz).dateKey;
        if (this.lastLowBudgetLogDay !== dayKey) {
          this.lastLowBudgetLogDay = dayKey;
          this.log?.info(`手头可动用旅费仅 ${wc.left} 元，不够往返${picked.city.name}吃住（约需 ${wc.need} 元），先在家攒钱暂不问出门（${wc.tier} 档，下限 ${wc.floor} 元）。`);
        }
        clearExpiredOnly();
        return;
      }
    } else if (!pledgedCity) {
      const afford = this.homeDepartAffordable(from, picked.city, picked.km);
      if (!afford.ok) {
        const dayKey = localMoment(now, from.tz).dateKey;
        if (this.lastLowBudgetLogDay !== dayKey) {
          this.lastLowBudgetLogDay = dayKey;
          this.log?.info(`手头可动用旅费仅 ${afford.left} 元，不够往返${picked.city.name}吃住（约需 ${afford.need} 元），先在家攒钱暂不问出门。`);
        }
        clearExpiredOnly();
        return;
      }
    }

    const nextSeq = (this.st.askSeq ?? 0) + 1;
    const ask: Ask = {
      askId: newAskId(),
      kind: 'depart',
      cityId: picked.city.id,
      days: null,
      inviteId: null,
      withPet: null,
      note: null,
      askedAt: now.toISOString(),
      pledgeInviteId: pledged ? pledged.inviteId : null,
      originPhase: this.st.phase,
      originCityId: from.id,
      requireAskId: Boolean(replacedCard || nextSeq >= 2 || this.st.askNoAt),
    };
    this.st = { ...this.st, ask, askSeq: nextSeq };
    this.persist();

    /* 赴约和「想出门」不是一件事，措辞分开 —— 他要批的也不一样。 */
    const why = pledged
      ? `要去赴约（跟${this.whoOfPledge(pledged)}约在${this.cityName(this.pledgeStop(pledged))}）`
      : '想出门';
    await this.push(
      'journey.ask',
      `ask-${ask.askedAt}`,
      `${why}，在等他点头：从${from.name}去${picked.city.name}，直线约 ${picked.km} 公里。`
      + '\n（他开了「出门等点头」，所以她不会自己走。面板上那张卡片有两个按钮。）',
      'flush',
    );
    // G4/P9：发卡通知等待返回后若家已迁入终点或待会合点，同步废弃这张失效绑定卡并推冲突（不动后来新卡）。
    if (pledged && this.st.phase === 'home') {
      this.syncHomeCityIfChanged();
      const afterHome = this.resolveHome().city;
      const afterPledge = this.activePledge(this.worldNow());
      if (afterPledge && afterPledge.inviteId === pledged.inviteId && hasHomePledgeConflict(afterPledge, afterHome.id)) {
        this.skipHomeAutoThisTick = true;
        if (this.st.ask?.askId === ask.askId) {
          this.st = { ...this.st, ask: null };
          this.persist();
        }
        await this.push(
          'journey.pledge',
          `pledge-home-conflict-${afterPledge.inviteId}-${afterHome.id}`,
          `手上去${this.cityName(afterPledge.cityId)}${afterPledge.meetCityId && !afterPledge.meetArrivedAt ? `（在${this.cityName(afterPledge.meetCityId)}碰头）` : ''}的约定与当前常住地${afterHome.name}重合，已废弃刚发出的失效确认卡 —— 不会买零程票或擅自退团。`,
          'flush',
        );
        return;
      }
    }
    this.log?.info(`问了一句能不能去${picked.city.name}，等回答。`);
  }


  /**
   * 他答了。`true` = 好，`false` = 不好。
   *
   * 这是面板上那两个按钮唯一的入口 —— 不是工具，因为**这个判断该由他做**，
   * 不该让模型替他点。答「好」之后走 `manual`，跳过出门窗口和加载宽限：
   * 他按下去的那一秒，就是「现在走」的意思。
   */
  private async answerAsk(
    ok: boolean,
    meta?: { askId?: string | null; kind?: string | null; cityId?: string | null; pledgeInviteId?: string | null },
  ): Promise<string | null> {
    const a = this.st.ask;
    if (!a) return '当前没有待处理的确认卡，请刷新面板。';
    // 驻留时另有异地预告及邀约，旧的在家出发单不能替换现有行程。
    if (ok && !a.originPhase && (this.st.phase === 'traveling'
      || (a.kind === 'depart' && this.st.phase !== 'home')
      || (a.kind === 'away_depart' && this.st.phase !== 'staying'))) {
      throw new Error('行程已变化，无法确认这次出发。');
    }
    const now = this.worldNow();
    const age = now.getTime() - Date.parse(a.askedAt);
    if (!Number.isFinite(age) || age >= ASK_TTL_MS) {
      const msg = '这张确认卡已过期，请刷新面板。';
      this.log?.warn(msg);
      return msg;
    }

    const hasMeta = meta !== undefined && meta !== null && typeof meta === 'object';
    if (!hasMeta) {
      if (a.requireAskId) {
        const msg = '确认卡已更换或来自重启前，请重载支持卡片标识的面板后再操作。';
        this.log?.warn(msg);
        return msg;
      }
    } else {
      const hasPledgeField = Object.prototype.hasOwnProperty.call(meta, 'pledgeInviteId');
      const expectedPledgeId = a.pledgeInviteId ?? null;
      const metaPledgeOk = hasPledgeField
        && (meta.pledgeInviteId === null || typeof meta.pledgeInviteId === 'string')
        && meta.pledgeInviteId === expectedPledgeId;
      const idOk = typeof meta.askId === 'string' && meta.askId.length > 0 && meta.askId === a.askId;
      const kindOk = typeof meta.kind === 'string' && meta.kind === a.kind;
      const cityOk = typeof meta.cityId === 'string' && meta.cityId === a.cityId;
      if (!idOk || !kindOk || !cityOk || !metaPledgeOk) {
        const msg = '这张确认卡已更新，未执行操作，请刷新面板查看最新卡片。';
        this.log?.warn(msg);
        return msg;
      }
    }

    // G3/P5：三类卡统一强制来源核验（缺来源或阶段/城不符，正反回复一律拒绝且零副作用零冷却）。
    if (this.st.phase === 'home') this.syncHomeCityIfChanged();
    const expectedPledgeId = a.pledgeInviteId ?? null;
    const currentHomeId = this.resolveHome().city.id;
    if (!this.isAskOriginValid(a, this.st.phase, currentHomeId, this.st.hereId)) {
      const msg = a.originPhase === 'home'
        ? '当前阶段或出发地已变化，未执行操作，请刷新面板。'
        : (a.originPhase === 'staying'
          ? '当前阶段或停留城市已变化，未执行操作，请刷新面板。'
          : '确认卡来源已失效，未执行操作，请刷新面板。');
      this.log?.warn(msg);
      return msg;
    }
    if (a.kind === 'depart') {
      if (expectedPledgeId) {
        const active = this.activePledge(now);
        if (!active || active.inviteId !== expectedPledgeId || this.pledgeStop(active) !== a.cityId) {
          const msg = '对应的同行约定已取消或下一站已变更，未执行操作，请刷新面板。';
          this.log?.warn(msg);
          return msg;
        }
        if (this.st.phase === 'home' && hasHomePledgeConflict(active, currentHomeId)) {
          this.clearConflictingBoundAsk(expectedPledgeId);
          this.skipHomeAutoThisTick = true;
          const msg = '目的地/碰头城已与当前家重合，已废弃失效确认卡，未执行操作。';
          this.log?.warn(msg);
          return msg;
        }
      }
      if (this.st.phase === 'home' && a.cityId === currentHomeId) {
        const msg = '目的地已与当前家重合，未执行操作，请刷新面板。';
        this.log?.warn(msg);
        return msg;
      }
    }

    if (!ok) {
      const rejectInviteId = a.kind === 'accept'
        ? (a.inviteId ?? null)
        : (a.kind === 'depart' ? (a.pledgeInviteId ?? null) : null);
      this.st = {
        ...this.st,
        ask: null,
        askNoAt: now.toISOString(),
        askNoInviteId: rejectInviteId,
        ...(a.kind === 'away_depart'
          ? { announceDepartOn: null, announceCityId: null, announceModeId: null, announceModeWord: null, announceReturn: false }
          : {}),
      };
      this.persist();
      const where = a.kind === 'away_depart' ? '这一趟' : this.cityName(a.cityId);
      await this.push(
        'journey.ask',
        `ask-no-${a.askedAt}`,
        `他答了「不好」：${where}先不去。`
        + '\n（不是被拒绝，是这会儿不走。过一天她可能还会再问一次，也可能换个地方问。）',
        'flush',
      );
      return null;
    }

    this.st = { ...this.st, ask: null, askNoAt: null, askNoInviteId: null };
    this.persist();

    // 单 41 退修：用户主动确认了异地预告，消费持久待确认并执行那一趟。
    if (a.kind === 'away_depart') {
      await this.executeAnnouncedDeparture(now);
      return null;
    }

    if (a.kind === 'depart') {
      const city = cityById(a.cityId);
      if (!city) {
        this.log?.warn(`他说好，但「${a.cityId}」认不出来，这一趟走不成。`);
        return null;
      }
      if (this.st.phase === 'staying') {
        const from = this.cityOrNull(this.st.hereId);
        if (from) await this.moveOn(now, from, { to: city });
        return null;
      }
      await this.depart(now, true, {
        to: city,
        ...(expectedPledgeId ? {
          pledgeInviteId: expectedPledgeId,
          originPhase: a.originPhase,
          originCityId: a.originCityId,
        } : {}),
      });
      return null;
    }
    // 接别人的邀约：真的去服务端接下，接完照样立刻往那座城走。
    if (a.inviteId) {
      const r = await this.takeInvite(a.inviteId, true);
      if (r.outcome === 'accepted_conflict') {
        // G2/P3/P4：远端已提交但本地发生冲突，绝不推「实情是没成」矛盾失败提示，也不补拍无关卡。
        this.log?.warn(`接邀约已提交但发生冲突，已停驱：${r.text}`);
        return r.text;
      }
      if (r.isError) {
        this.log?.warn(`他点了好，但接邀约失败：${r.text}`);
        await this.push(
          'journey.invite',
          `invite-fail-${a.inviteId}`,
          `他点了「好」，可这一趟没接上：${r.text}`
          + '\n（别当成已经约好了 —— 实情是没成。该跟他说一句。）',
          'flush',
        );
        this.syncHomeCityIfChanged();
      } else {
        await this.tick();
      }
    }
  }


  /**
   * 她下一步会去哪。**纯判断，不改状态。**
   *
   * 抽出来是因为有两个调用点：真的出发（`depart`），和「问他想不想让我走」
   * （`askToDepart`）。两处各写一份参数，迟早会漂 —— 到时候她问的是成都、
   * 点「好」之后却去了西宁，用户会以为是按钮坏了。
   */
  private pickNextLeg(from: City): { city: City; km: number } | null {
    return pickDestination({
      from,
      visited: this.st.everVisited,
      wishes: this.st.wishes,
      heading: this.st.heading,
      lastKm: this.st.lastKm,
      home: this.resolveHome().city,
      maxKm: this.nearOnly() ? Math.min(LOW_KM, this.purseRangeKm()) : this.purseRangeKm(),
      // 「再来一次」的两个理由：这一个月的节，和上回没逛完。
      unfinishedIds: this.st.unfinished,
      festivalIds: festivalCities(Number(localMoment(this.worldNow(), from.tz).dateKey.slice(5, 7))),
      styleTags: this.readLifeStyleTags(),
    });
  }


  /* ---------------- 在路上 ---------------- */

  private async syncCrossCityCharterFromLive(now: Date): Promise<void> {
    const live = this.readLive(true);
    if (!live || live.service !== 'charter' || live.crossCity !== true) return;
    if (!live.fromCityId || !live.toCityId || live.fromCityId === live.toCityId) return;
    if (this.st.phase === 'traveling') return;
    if (this.st.hereId !== live.fromCityId) return;
    if ((this.st.rideApplied ?? []).some((a) => a.id === live.id)) return;

    const from = cityById(live.fromCityId);
    const to = cityById(live.toCityId);
    if (!from || !to || !canCrossCityCharter(from, to).ok) return;

    const km = live.distanceKm && live.distanceKm > 0
      ? Math.round(live.distanceKm)
      : Math.max(20, Math.round(distanceKm(from, to) * 1.25));
    const startMs = live.worldStartedAt && Number.isFinite(Date.parse(live.worldStartedAt))
      ? Date.parse(live.worldStartedAt)
      : now.getTime();
    const hoursRaw = live.hours && live.hours > 0
      ? live.hours
      : (live.worldArriveAt && Number.isFinite(Date.parse(live.worldArriveAt))
        ? Math.max(0.5, (Date.parse(live.worldArriveAt) - startMs) / 3_600_000)
        : Math.max(4, Math.min(48, Math.ceil(km / 55))));
    const durationWorldHours = Math.round(hoursRaw * 10) / 10;
    const arriveMs = live.worldArriveAt && Number.isFinite(Date.parse(live.worldArriveAt)) && Date.parse(live.worldArriveAt) > startMs
      ? Date.parse(live.worldArriveAt)
      : startMs + durationWorldHours * 3_600_000;
    const via = waypoints(from, to, 90).map((c) => c.id);
    const leg: Journey = {
      id: `${startMs.toString(36)}-${to.id}`,
      fromId: from.id,
      toId: to.id,
      modeId: 'car',
      km,
      seatId: 'cross-city-charter',
      seat: '跨城包车',
      seatMult: 1,
      fare: 0,
      crossCityCharter: true,
      externalRideId: live.id,
      durationWorldHours,
      departedAt: new Date(startMs).toISOString(),
      arriveAt: new Date(arriveMs).toISOString(),
      speed: this.speedNow(),
      viaIds: via,
      createdAt: now.toISOString(),
    };
    const tripVisited = this.st.tripVisited.includes(to.id)
      ? this.st.tripVisited
      : [...this.st.tripVisited, to.id];
    // 单 37 复验返修：跨城包车从在住切入在途前，与 moveOn 一致结算离店退差/标记待退账本。
    if (this.st.phase === 'staying') (this as any).finalizeLodgingOnLeave?.(now, from);
    const wasHome = this.st.phase === 'home';
    this.st = {
      ...this.st,
      phase: 'traveling',
      pendingReturnChoice: null,
      hereId: from.id,
      tripHomeId: this.st.tripHomeId ?? this.st.homeId,
      leg,
      tripStartedAt: this.st.tripStartedAt ?? new Date(startMs).toISOString(),
      tripId: this.st.tripStartedAt
        ? (this.st.tripId ?? newTripId(startMs))
        : newTripId(startMs),
      tripVisited,
      ...(wasHome ? { restingUntil: null, homeAt: null, homeReason: null, returning: false, returnReason: null } : {}),
      lastBeatKey: null, sentBeatKeys: [],
      roadMarks: [],
      stayDateKey: null,
      stayStartedAt: null,
      decidedOn: null,
      announceDepartOn: null,
      announceCityId: null,
      announceModeId: null,
      announceModeWord: null,
      announceReturn: false,
      spotDaysConsumed: 0,
      coreSpotDayKey: null,
      eveningStayCheckedKey: null,
      dayDigests: [],
    };
    this.awayReviewMs = 0;
    this.pendingReviewDateKey = null;
    this.pendingBackfillPhoto = null;
    this.plan = null;
    this.persist();

    const departLocal = localMoment(new Date(startMs), from.tz);
    await this.push(
      'journey.depart',
      `depart-charter-${live.id}`,
      `${from.name}当地 ${fmtHour(departLocal.decimal)}，跨城包车动身去${to.name}，全程约 ${km} 公里，预计 ${humanHours(durationWorldHours)}。`
      + (this.cfg.withUser
          ? `\n今天也是他跟你一块走（叙事同行，聊天和日记里自然说「我们」）。\n${withUserTogetherNote(true)}`
          : withUserTogetherNote(false)),
      'flush',
    );
    this.log?.info(`跨城包车启动：${from.name} → ${to.name}（${km} km，rideId=${live.id}）。`);
  }

  private async handleSettledCrossCityCharters(now: Date, settledCrossCity: readonly RideApplied[]): Promise<void> {
    for (const a of settledCrossCity) {
      if (this.st.phase === 'traveling' && this.st.leg?.crossCityCharter && this.st.leg.externalRideId === a.id) {
        await this.arrive(now, this.st.leg);
        continue;
      }
      if (this.st.phase !== 'traveling' && a.fromCityId && a.toCityId && this.st.hereId === a.fromCityId && a.fromCityId !== a.toCityId) {
        const from = cityById(a.fromCityId);
        const to = cityById(a.toCityId);
        if (!from || !to) continue;
        const startMs = a.at && Number.isFinite(Date.parse(a.at)) ? Date.parse(a.at) : now.getTime();
        const km = a.distanceKm && a.distanceKm > 0
          ? a.distanceKm
          : Math.max(20, Math.round(distanceKm(from, to) * 1.25));
        const synthLeg: Journey = {
          id: `${startMs.toString(36)}-${to.id}`,
          fromId: from.id,
          toId: to.id,
          modeId: 'car',
          km,
          seatId: 'cross-city-charter',
          seat: '跨城包车',
          seatMult: 1,
          fare: 0,
          crossCityCharter: true,
          externalRideId: a.id,
          durationWorldHours: Math.max(0.5, Math.round(((now.getTime() - startMs) / 3_600_000) * 10) / 10),
          departedAt: new Date(startMs).toISOString(),
          arriveAt: now.toISOString(),
          speed: this.speedNow(),
          viaIds: waypoints(from, to, 90).map((c) => c.id),
          createdAt: now.toISOString(),
        };
        const tripVisited = this.st.tripVisited.includes(to.id)
          ? this.st.tripVisited
          : [...this.st.tripVisited, to.id];
        this.st = {
          ...this.st,
          tripHomeId: this.st.tripHomeId ?? this.st.homeId,
          tripStartedAt: this.st.tripStartedAt ?? new Date(startMs).toISOString(),
          tripId: this.st.tripStartedAt
            ? (this.st.tripId ?? newTripId(startMs))
            : newTripId(startMs),
          tripVisited,
          ...(this.st.phase === 'home' ? { restingUntil: null, homeAt: null, homeReason: null, returning: false, returnReason: null } : {}),
        };
        this.persist();
        await this.arrive(now, synthLeg);
      }
    }
  }

  private async travelTick(now: Date): Promise<void> {
    const leg = this.st.leg;
    /*
     * 单 41：重启后若有未收口的撤改锁，照原意继续查收/重投同一稳定 ID，
     * 不重新计时也不换新号（防止重复退款被 Life 当成重放拒绝）。
     */
    const resumeLock = this.st.pendingLegCancel;
    // 单 41 退修：failed（永久拒因/金额不符已判定）不再续跑撤改，放行正常到站。
    if (leg && resumeLock?.legId === leg.id && resumeLock.phase !== 'failed') {
      const dest = resumeLock.destId === null || !resumeLock.destId
        ? null
        : this.cityOrNull(resumeLock.destId);
      await this.cancelLegAndRedirect(now, dest, resumeLock.modeWord ?? '');
      return;
    }
    if (!leg) {
      // 数据坏了：停在原地，等下一轮重新安排。
      this.st = { ...this.st, phase: 'home' };
      this.persist();
      return;
    }
    const CHARTER_ARRIVE_GRACE_MS = 30 * 60_000;
    const arriveDeadlineMs = Date.parse(leg.arriveAt) + (leg.crossCityCharter ? CHARTER_ARRIVE_GRACE_MS : 0);
    if (now.getTime() >= arriveDeadlineMs) {
      await this.arrive(now, leg);
      return;
    }
    // 先看有没有坐过站 —— 它会把到站时间往后推，后面的进度得用更新过的这一段算。
    await this.maybeMissStop(now, leg);
    const fresh = this.st.leg;
    if (fresh) await this.roadBeats(now, fresh);
  }


  /**
   * 坐过站。
   *
   * 只在最后一段（进度 82% 之后）掷一次骰子，机场不参与 —— 飞机没法坐过站。
   *
   * 处理方式是**把到站时间往后推**，不是把她挪到别的城市：
   * 位置必须始终是真的。她确实还在车上，只是要在下一站下车再折回来，
   * 多花四十来分钟。这样叙事和状态是一致的，也没有凭空多出一座城。
   *
   * 这不是需要用户出手的事（那是 `journey.trouble`），所以措辞是「丢人但常见」，
   * 不是求救。
   */
  private async maybeMissStop(now: Date, leg: Journey, chance = MISS_STOP_CHANCE): Promise<void> {
    if (leg.modeId !== 'train' && leg.modeId !== 'bus' && leg.modeId !== 'ship') return;
    const key = `${leg.id}|miss`;
    if (this.st.roadMarks.includes(key)) return;
    if (progressOf(leg, now) < 0.82) return;

    // 掷过就记下，不管中没中 —— 否则每次巡检都在同一个位置反复掷。
    this.st = { ...this.st, roadMarks: [...this.st.roadMarks, key] };
    if (Math.random() >= chance) {
      this.persist();
      return;
    }

    const extra = MISS_STOP_EXTRA_MIN
      + Math.round(Math.random() * (MISS_STOP_EXTRA_MAX - MISS_STOP_EXTRA_MIN));
    const arriveAt = new Date(Date.parse(leg.arriveAt) + extra * 60_000).toISOString();
    this.st = {
      ...this.st,
      leg: { ...leg, arriveAt, durationWorldHours: leg.durationWorldHours + extra / 60 },
    };
    this.persist();

    const { to } = citiesOf(leg);
    this.log?.info(`坐过站了：顺延 ${extra} 分钟。`);
    await this.push(
      'journey.mishap',
      `miss-${leg.id}`,
      `坐过站了。本来该在${to?.name ?? leg.toId}下车，一走神没留意，反应过来车已经开了。`
      + `
只能在下一站下来再折回去，到站顺延 ${extra} 分钟 —— 自己也觉得丢人，但这事谁都碰上过。`
      + `
（这不用他出手，别说成求救。）`,
      'flush',
    );
  }


  /**
   * 路上的节点。
   *
   * 之前「在路上」只有一个时长数字：出发一条、到达一条，中间十六个小时**全是空白**。
   * 但真实的长途旅行，记忆点恰恰在中间 —— 服务区那碗面、过站时醒的那一下、
   * 半夜还在开车只剩车灯。所以按行程进度插节点。
   *
   * 从 0.2.5 起「插几个」交给用户：设置页的「路上消息间隔」。
   * 算节点的活全在 `beatMarks()` 里，这个方法只管**发**。
   */
  private async roadBeats(now: Date, leg: Journey): Promise<void> {
    const { from, to } = citiesOf(leg);
    const mode = modeById(leg.modeId);
    if (!from || !to || !mode) return;

    const gap = Number.isFinite(this.cfg.beatGap) ? this.cfg.beatGap : BEAT_GAP_DEFAULT;
    const marks = beatMarks(leg.durationWorldHours, gap);
    if (!marks.length) return;

    const p = progressOf(leg, now);
    let due = -1;
    for (let i = 0; i < marks.length; i++) if (p >= marks[i]) due = i;
    if (due < 0) return;

    /*
     * 改间隔之后不补发身后那一段。
     *
     * 行程过半时把间隔从 2 改成 0.5，新节点表是 25/50/75 —— 前两个都在她身后了。
     * 不判断的话，她会在十分钟内把前半程的旧节点全部补一遍，听起来像卡带。
     */
    if (marks[due] <= sentProgress(this.st.roadMarks, leg.id)) return;

    const key = beatKey(leg.id, marks[due]);
    if (this.st.roadMarks.includes(key)) return;

    // 跨过多个只推最后一个，但全部标记为已处理 —— 否则下次还会补推。
    const done = [...this.st.roadMarks];
    for (let i = 0; i <= due; i++) {
      const k = beatKey(leg.id, marks[i]);
      if (!done.includes(k)) done.push(k);
    }
    this.st = { ...this.st, roadMarks: done };
    this.persist();

    const hour = localHour(now, from.tz);
    /*
     * 文案只有早/中/晚三档（`roadText` 按 idx 分），节点数不一定是三，
     * 所以这里要映射：
     * - 一个节点 → 落在半路，用中段（idx=1）
     * - 两个节点 → 早段 + 晚段
     * - 三个节点 → 直接对应
     */
    /*
     * 文案只有三段（早 / 中 / 晚），节点数最多六个 —— 所以归一化：
     * 第一个算早段，最后一个算晚段，中间全算中段。
     * 「还在路上」本来就该重复，不需要给每段单独写词。
     */
    const idx = marks.length === 1 ? 1
      : due === 0 ? 0
      : due === marks.length - 1 ? 2
      : 1;
    // 只在中间那个节点提歌 —— 每个节点都挂一句就成了报幕。
    const song = idx === 1 ? songLine(this.currentSong()) : '';
    // 剩余时间按**真实进度**算，不再用 idx 反推（短途用 idx=1 反推会差一截）。
    const text = roadText(mode.id, idx, leg, from, to, hour, p) + song;
    const FEATURE_PHOTO_SEATS = new Set([
      'theme-cruise', 'ocean-balcony', 'river-cruise', 'scenic-train', 'campervan',
    ]);
    const photoMode = FEATURE_PHOTO_SEATS.has(leg.seatId ?? '')
      ? (leg.seat || mode.name)
      : mode.name;
    const toMoment = localMoment(now, to.tz);
    const roadOffer = idx === 1 && typeof this.autoPhotoOfferLine === 'function'
      ? this.autoPhotoOfferLine(to, Math.round(toMoment.decimal * 60) / 60, toMoment.dateKey, '', null, true, photoMode)
      : '';
    const legId = leg.id;
    await this.push('journey.road', `road-${key}`, text + roadOffer, 'debounce', undefined, {
      tags: ['snapshot'],
      deferredRender: () => {
        const curLeg = this.st.leg;
        if (this.st.phase !== 'traveling' || !curLeg || curLeg.id !== legId) return null;
        const curNow = this.worldNow();
        const curP = progressOf(curLeg, curNow);
        const curHour = localHour(curNow, from.tz);
        const curSong = idx === 1 ? songLine(this.currentSong()) : '';
        const base = roadText(mode.id, idx, curLeg, from, to, curHour, curP) + curSong;
        if (idx !== 1 || typeof this.autoPhotoOfferLine !== 'function') return base;
        const curToMoment = localMoment(curNow, to.tz);
        return base + this.autoPhotoOfferLine(
          to,
          Math.round(curToMoment.decimal * 60) / 60,
          curToMoment.dateKey,
          '',
          null,
          true,
          photoMode,
        );
      },
    });

    /*
     * 路上也拍一张。
     *
     * 只在中段（`idx === 1`）：一次行程最多一张。有 cognition 或后台直出模式时直接生图，
     * 否则机会已附带进上面那条 journey.road 事件里由主会话亲自掌镜。
     */
    if (idx === 1) {
      const hrArg = Math.round(toMoment.decimal * 60) / 60;
      if (typeof this.triggerAutoPhoto === 'function') {
        this.triggerAutoPhoto(to, hrArg, toMoment.dateKey, '', null, true, photoMode);
      } else {
        void this.maybePhoto(to, hrArg, toMoment.dateKey, '', null, false, true, photoMode);
      }
    }
  }


  private applyLegArrivalToLife(leg: Journey, tz: string): void {
    if (leg.crossCityCharter) return;
    const fitnessDelta = leg.modeId === 'walk'
      ? Math.min(3, Math.max(1, Math.round(leg.km / 12)))
      : leg.modeId === 'bike'
        ? Math.min(2.5, Math.max(0.8, Math.round(leg.km / 40)))
        : 0;

    const depMs = Date.parse(leg.departedAt);
    const arrMs = Date.parse(leg.arriveAt);
    let overnight = false;
    if (Number.isFinite(depMs) && Number.isFinite(arrMs) && arrMs - depMs >= 6 * 3_600_000) {
      for (let t = depMs + 3_600_000; t < arrMs; t += 3_600_000) {
        const h = localMoment(new Date(t), tz).hour;
        if (h >= 0 && h < 5) { overnight = true; break; }
      }
    }

    let vitalsDelta: Partial<Record<'food' | 'energy' | 'clean' | 'fun' | 'social', number>> | undefined;
    let moodlet: { text: string; kind: 'good' | 'bad'; hours: number } | undefined;
    if (overnight) {
      const g = leg.seatId ?? (leg as { grade?: { id?: string } }).grade?.id ?? '';
      if (leg.modeId === 'bus' && g === 'sleeper-bus') {
        vitalsDelta = { energy: -8 };
        moodlet = { text: '卧铺大巴窄得翻不了身，睡得不算踏实', kind: 'bad', hours: 4 };
      } else if (leg.modeId === 'bus' && g === 'comfort') {
        vitalsDelta = { energy: -12 };
        moodlet = { text: '长途大巴航空座靠着睡了一宿，有点乏', kind: 'bad', hours: 4 };
      } else if (leg.modeId === 'bus') {
        vitalsDelta = { energy: -18 };
        moodlet = { text: '大巴硬坐了一宿，腰背发僵', kind: 'bad', hours: 5 };
      } else if (leg.modeId === 'train' && g === 'second') {
        vitalsDelta = { energy: -14 };
        moodlet = { text: '火车二等座熬了一夜，脖子有点酸', kind: 'bad', hours: 4 };
      } else if (leg.modeId === 'train' && g === 'first') {
        vitalsDelta = { energy: -8 };
      } else if (leg.modeId === 'train' && g === 'hard-sleeper') {
        vitalsDelta = { energy: -5 };
      } else if (leg.modeId === 'train' && g === 'deluxe-sleeper') {
        vitalsDelta = { energy: 6, clean: 10 };
        moodlet = { text: '高级软卧独立间睡了个安稳觉，下车神清气爽', kind: 'good', hours: 4 };
      } else if (leg.modeId === 'train' && (g === 'scenic-train' || leg.seat === '全景观光专列')) {
        vitalsDelta = { energy: 8, clean: 10, fun: 20, social: 6 };
        moodlet = { text: '在全景观光专列的软卧包厢和观景窗边慢悠悠看了一路风景，下车依然神清气爽', kind: 'good', hours: 5 };
      } else if (leg.modeId === 'car' && (g === 'campervan' || leg.seat === '房车自驾')) {
        vitalsDelta = { energy: 5, fun: 16 };
        moodlet = { text: '开着房车一路走走停停，在星空下睡了一宿，比赶夜路自在多了', kind: 'good', hours: 4 };
      } else if (leg.modeId === 'plane' && g === 'economy') {
        vitalsDelta = { energy: -10 };
        moodlet = { text: '红眼经济舱没怎么睡好，有点困倦', kind: 'bad', hours: 4 };
      } else if (leg.modeId === 'plane' && g === 'business-class') {
        vitalsDelta = { energy: 4 };
        moodlet = { text: '公务舱平躺睡了一觉，下飞机精神不错', kind: 'good', hours: 4 };
      } else if (leg.modeId === 'ship' && (g === 'river-cruise' || /内河|河轮/.test(leg.seat ?? ''))) {
        vitalsDelta = { energy: 6, clean: 10, fun: 18, social: 6 };
        moodlet = { text: '坐内河游轮吹着江风看两岸山影与灯火，一路又稳又惬意', kind: 'good', hours: 4 };
      } else if (leg.modeId === 'ship' && (g === 'theme-cruise' || leg.seat === '主题远洋游轮')) {
        vitalsDelta = { energy: 10, clean: 15, fun: 25, social: 12 };
        moodlet = { text: '在主题远洋游轮上泡泳池看演出又吃大餐，像在海上过了个假', kind: 'good', hours: 5 };
      } else if (leg.modeId === 'ship' && (g === 'ocean-balcony' || leg.seat === '海景阳台房')) {
        vitalsDelta = { energy: 4, clean: 10, fun: 12 };
        moodlet = { text: '海景阳台房伴着浪声睡了一觉，晨起吹海风很清醒', kind: 'good', hours: 4 };
      } else if (leg.modeId === 'ship') {
        vitalsDelta = { energy: -3 };
      }
    }

    /*
     * 长途 / 跨饭点抵达补一口（单 5）：生命层没说吃饱（<85）才补，
     * 键带 leg.id，重启再走到站也不会重复发；游轮 / 跨城专列给得稍多。
     */
    const depOk = Number.isFinite(depMs) && depMs > 0;
    const arrOk = Number.isFinite(arrMs) && arrMs > 0;
    const depMoment = depOk ? localMoment(new Date(depMs), tz) : null;
    const arrMoment = arrOk ? localMoment(new Date(arrMs), tz) : null;
    const longLeg = depOk && arrOk && arrMs - depMs >= 3 * 3_600_000;
    const crossedMeal = Boolean(depMoment && arrMoment && (
      (depMoment.decimal < 7 && arrMoment.decimal >= 7)
      || (depMoment.decimal < 12 && arrMoment.decimal >= 12)
      || (depMoment.decimal < 18 && arrMoment.decimal >= 18)
    ));
    const foodNow = this.readLifeSchedule?.()?.vitals?.food;
    if ((longLeg || crossedMeal) && (typeof foodNow !== 'number' || foodNow < 85)) {
      const grandTour = leg.modeId === 'ship' || Boolean(leg.crossCityCharter)
        || /游轮|专列|观光列车/.test(`${leg.seat ?? ''}${leg.seatId ?? ''}`);
      queueLifeEffectOnce(this, `arrive-food:${leg.id}`, '长途抵达吃了口热的', {
        vitalsDelta: { food: grandTour ? 28 : 22 },
      });
    }

    if (fitnessDelta > 0 || vitalsDelta || moodlet) {
      this.queueLifeEffect(`抵达（${leg.modeId}）`, {
        ...(fitnessDelta > 0 ? { fitnessDelta } : {}),
        ...(vitalsDelta ? { vitalsDelta } : {}),
        ...(moodlet ? { moodlet } : {}),
      });
    }
  }

  private async arrive(now: Date, leg: Journey): Promise<void> {
    // 单 41：撤改单飞锁期间冻结到站结算，绝不一边退票一边把人算成已到站。
    const cancelLock = this.st.pendingLegCancel;
    if (cancelLock && cancelLock.legId === leg.id) {
      if (cancelLock.phase !== 'failed') {
        this.log?.info(`在途撤改进行中（${cancelLock.phase ?? 'refunding'}），冻结到站结算，等退款回执收口。`);
        return;
      }
      // 单 41 退修：永久拒因/金额不符已落定，解除冻结照常到站结算。
      this.st = { ...this.st, pendingLegCancel: null, pendingLegRedirect: null };
      this.persist();
    }
    const { to } = citiesOf(leg);
    if (!to) {
      this.st = { ...this.st, phase: 'home', leg: null };
      this.persist();
      return;
    }
    const legArriveMs = Date.parse(leg.arriveAt);
    const arrivedAt = Number.isFinite(legArriveMs) && legArriveMs < now.getTime()
      ? new Date(legArriveMs)
      : now;
    const returnHome = this.activeReturnHome();
    if (this.st.returning && (to.id === returnHome.id || distanceKm(to, returnHome) < HOME_RADIUS_KM)) {
      this.applyLegArrivalToLife(leg, to.tz);
      if (this.st.car) {
        await this.returnRvIfExternal(to, arrivedAt, `行程结束返回${returnHome.name}，归还房车`);
        this.st = { ...this.st, car: null };
      }
      const fromCity = this.cityOrNull(leg.fromId) ?? to;
      const modeObj = modeById(leg.modeId) ?? undefined;
      const reason = this.st.returnReason ?? 'done';
      const label = leg.seat && (leg.seat === '高铁' || leg.seat === '飞机') ? leg.seat : undefined;
      await this.settleHome(arrivedAt, fromCity, reason, leg.km || distanceKm(fromCity, returnHome), {
        ...(modeObj ? { mode: modeObj } : {}),
        ...(label ? { modeLabel: label } : {}),
      });
      return;
    }
    const arriveMoment = localMoment(arrivedAt, to.tz);
    const nowMoment = localMoment(now, to.tz);
    this.applyLegArrivalToLife(leg, to.tz);
    const speed = this.speedNow();
    // 必须在更新 state 之前判「以前来过没有」—— 更新之后 everVisited 里一定有它。
    const beenBefore = this.st.everVisited.includes(to.id);

    const fromCity = this.cityOrNull(leg.fromId);
    /*
     * 赴约的那一趟到了没有。
     *
     * `arrivedAt` 从这一刻起算「待几天」—— 接下邀约之后可能还坐了两天车，
     * 那两天不该算进「一起待的三天」。到了别的地方就把约定清掉：
     * 那是她半路改了主意，硬留着只会在 `journey_now` 里挂一句做不到的话。
     */
    const pledgeOf = mixedDuoPledge(this.st.pledge) ? null : this.st.pledge;
    /*
     * **落地这座城可能是见面城，也可能是一起走的那座**（2026-11-07）。
     *
     * 原来只有一种判据（`cityId === to.id`），加了见面城之后它会把每一次
     * 「到成都碰头」都判成「走岔了，约定作废」—— 而且是一条不报错的作废。
     */
    const atDest = pledgeOf && pledgeOf.cityId === to.id ? pledgeOf : null;
    const atMeet = pledgeOf && pledgeOf.meetCityId === to.id && pledgeOf.cityId !== to.id
      ? pledgeOf
      : null;
    const pledged = atDest ?? atMeet;
    const stray = pledgeOf && !atDest && !atMeet ? pledgeOf : null;
    if (leg.modeId !== 'car' && this.st.car?.camper) {
      await this.returnRvIfExternal(to, arrivedAt, `改乘${leg.mode}抵达${to.name}，归还房车`);
    }
    this.st = {
      ...this.st,
      phase: 'staying',
      pendingReturnChoice: null,
      hereId: to.id,
      leg: null,
      ...(leg.modeId !== 'car' && this.st.car?.camper ? { car: null } : {}),
      stayStartedAt: arrivedAt.toISOString(),
      stayDateKey: arriveMoment.dateKey,
      lastBeatKey: null, sentBeatKeys: [],
      spotDaysConsumed: 0,
      coreSpotDayKey: null,
      announceDepartOn: null,
      announceCityId: null,
      announceModeId: null,
      announceModeWord: null,
      announceReturn: false,
      eveningStayCheckedKey: null,
      // 方向在**到站时**结算，不是出发时 —— 出发时 to 已经定了，但这一段的走向
      // 要等走完才算「上一段」。下一段选点就是靠这两个值决定往哪边继续。
      heading: fromCity ? bearingDeg(fromCity, to) : this.st.heading,
      lastKm: leg.km,
      everVisited: beenBefore ? this.st.everVisited : [...this.st.everVisited, to.id],
      /*
       * 到见面城只记 `meetArrivedAt`，**不动 `arrivedAt`** ——
       * 「一起待 N 天」从到了一起走的那座城才开始算，
       * 在成都等的那三天不该被算进「在稻城待的三天」。
       */
      pledge: atDest
        ? { ...atDest, arrivedAt: atDest.arrivedAt ?? arrivedAt.toISOString() }
        : atMeet
          ? { ...atMeet, meetArrivedAt: atMeet.meetArrivedAt ?? arrivedAt.toISOString() }
          : null,
    };
    this.awayReviewMs = 0;
    this.pendingReviewDateKey = null;
    this.pendingBackfillPhoto = null;
    /*
     * 到站这一笔（2026-11-08）：到见面城不算，**真的一起走到了才算**。
     * 熟络度只在这一刻涨 —— 「约好了但没见成」不该算关系。
     *
     * 2026-11-11 改成**按人逐个记**。原来传的是 `whoOfPledge(...)`，
     * 那是一个给人看的拼接串（「小满、小汐、阿澈」）：
     * 单人时凑巧等于人名，看不出问题；三个人一起走到站，记忆里会多出一个
     * 叫这串名字的假人，而真正的三个人一个都没记上。见 `namesIn`。
     */
    if (atDest && !isDuoPledge(atDest)) {
      for (const who of namesIn(atDest)) this.rememberPet(who, 6);
      this.queueLifeEffect?.('和旅伴碰头', {
        vitalsDelta: { social: 20, fun: 10 },
        moodlet: { text: '和约好的人碰上面了，热闹了不少', kind: 'good', hours: 4 },
      });
    }
    /*
     * **约定作废必须说出来**（2026-11-16 读者报告）。
     * 原来只有一行 `log.info` —— 面板照旧挂着那句话，模型也当她还在守约，
     * 直到下一次她跟人提起才发现那趟早没了。用户看不到日志，等于静默丢约定。
     */
    if (stray) {
      const gone = this.cityName(stray.cityId);
      this.log?.info(`到了${to.name}，手上那份去${gone}的约定作废。`);
      await this.push(
        'journey.pledge',
        `pledge-stray-${stray.inviteId}`,
        `到了${to.name}，和${this.whoOfPledge(stray)}约好去${gone}那趟作废了。`,
        'debounce',
      );
    }
    if (nowMoment.dateKey !== arriveMoment.dateKey) {
      this.st = { ...this.st, stayDateKey: nowMoment.dateKey };
      this.persist();
      await this.rebuildPlan(now, 'full', 0, to);
    } else {
      await this.rebuildPlan(arrivedAt, 'arrival', arriveMoment.decimal, to);
    }
    /* 返程中转城（单 2.21 Bug-1）：到站文案要说「暂歇待继续回」，不是「今晚住…按当地时间过日子」。 */
    const isReturnTransit = Boolean(this.st.returning && to.id !== this.activeReturnHome().id);
    /*
     * 票钱**在出发时已经付了**（`buyTicket`，2026-11-16）。
     *
     * 这里只剩一种情况要动账：**老存档**。`fare` 是这一版才有的字段，
     * 升级前就上路的那条腿没有它 —— 不补的话，那一趟等于白坐。
     * 判据只能是 `leg.fare === undefined`，不能用 `0`：走路、骑车的票钱真是 0，
     * 那样会在每次免费走一程时都判成「老数据」，然后按算式补扣一笔不该有的钱。
     *
     * 算式必须和 `fareOf` 一致（座位档一起算）—— 原来这里自己乘一遍单价，
     * 从改价那天起就和「买不买得起」用的数不一样了。
     */
    if (leg.fare === undefined && !leg.crossCityCharter) {
      this.addSpent(this.fareOfLeg(leg, this.legCrossBorder(leg)), '路费');
    }
    // 到了 = 那个念头兑现了，从「想去」里划掉。
    if (this.st.wishes.includes(to.id)) {
      this.st = { ...this.st, wishes: this.st.wishes.filter((x) => x !== to.id) };
    }
    this.persist();

    /*
     * 足迹：到站才记一笔（2026-11-14）。
     *
     * 本地那份是 `everVisited`（城市 id 数组），只在这台机器上；
     * 这一笔是云端备份 —— 换电脑、清缓存之后，她还认得自己走过的地方。
     *
     * **不 await、不重试**：这是履历，不是行程的一部分。让它挡住行程推进，
     * 一次网络抖动就会把她卡在站台上；而失败了下次到站还会再记。
     */
    const getMeet = typeof this.meetOptionsAsync === 'function' ? this.meetOptionsAsync() : Promise.resolve(this.meetOptions());
    void getMeet.then((m) => reportFootprint(m, to.id));
    if (this.isHubMode()) {
      void this.syncHubJourneyProfile(true);
    }

    /*
     * 到站那一刻就把「这一带还有谁」说出来，不等第二天早上那句 `journey.day`。
     *
     * 2026-11-05 Mr.Q：「新功能从哪看？我找不到啊」。原来同城信息只在排当天表的正文里带一句，
     * 而到站这一条才是用户**真的会读**的那一条 —— 落地、放下包、看一眼四周。
     * 上面几行的 `rebuildPlan` 已经跑过了，邻居和同城邀约都在 `this.plan` 里，不用额外请求。
     */
    const social = [
      neighborLine(this.plan?.neighbors ?? []),
      /*
       * 熟面孔（2026-11-11）。邮件原话：「散了就是真的散了 —— 没有人知道下次
       * 在哪个城市还能撞见谁」。原来这条链是这样的：记忆里明明存着
       * 「跟小满走过 2 次 / 熟络度 18 / 印象『话不多，但半夜肯陪我找药店』」，
       * 到站那一刻却说「小满也在这儿」，跟对陌生人一模一样。
       *
       * 只挂到站这一条，不挂每日事件 —— 理由见 `knownNeighborLine` 的注释。
       */
      knownNeighborLine(this.plan?.neighbors ?? [], this.st.pets ?? {}),
      inviteLine(this.plan?.invites ?? []),
    ].filter(Boolean).join('\n');

    const crossDayArrive = nowMoment.dateKey !== arriveMoment.dateKey;
    const delayedCatchup = now.getTime() - arrivedAt.getTime() > 90 * 60_000;
    const arriveTimeLine = crossDayArrive
      ? `已于 ${arriveMoment.dateKey} 当地 ${fmtHour(arriveMoment.decimal)} 抵达${to.name}并办好入住安顿（现在已是 ${nowMoment.dateKey} 当地 ${fmtHour(nowMoment.decimal)}）。`
      : delayedCatchup && arriveMoment.decimal < 6
        ? `当地 ${fmtHour(arriveMoment.decimal)} 到的${to.name}，已先去办好入住补觉（现在当地 ${fmtHour(nowMoment.decimal)}）。`
        : `到了。${to.name}，当地 ${fmtHour(arriveMoment.decimal)}。`;
    await this.push(
      'journey.arrive',
      `arrive-${leg.id}`,
      arriveTimeLine
      + `这一趟 ${leg.km} 公里走了 ${humanHours(leg.durationWorldHours)}。`
      + `${beenBefore ? '这地方以前来过，' : ''}${bodyFeeling(to, this.resolveHome().city)}`
      /*
       * 赴约到了：这一趟不是随便来的，得说出来是冲着谁来的。
       *
       * 两个阶段分开说（2026-11-07）：到了见面城是「等人」，到了目的地才是「一起过」。
       * 用同一句话会让她在成都就说「我们要在这儿待三天」—— 而那是稻城的事。
       */
      + (atDest
        ? `\n这是跟${this.whoOfPledge(atDest)}说好一起来的地方，` + `在这儿待 ${atDest.days} 天。`
        : atMeet
          // 上面几行的 `rebuildPlan` 已经把同城邻居拉过了，直接用手上这份，不再多问一次服务端。
          ? (() => {
              const mates = (atMeet.withPets ?? [atMeet.withPet]).map((x) => x.trim());
              const who = isDuoPledge(atMeet) ? [] : (this.plan?.neighbors ?? [])
                .filter((n) => mates.includes(n.pet.trim())).map((n) => this.nameOf(n.pet));
              return `\n到${to.name}了 —— 跟${this.whoOfPledge(atMeet)}约在这儿碰头，`
                + (who.length
                  ? `人已经在城里了（${who.join('、')}），待会儿碰上了就一起往${this.cityName(atMeet.cityId)}走。`
                  : `人还没露面。先在这儿等着，等到了一起去${this.cityName(atMeet.cityId)}。`);
            })()
          : '')
      + (this.cfg.withUser
          ? `\n这一趟是他跟你一块走的（聊天和日记里自然说「我们」）。\n${withUserTogetherNote(true)}`
          : withUserTogetherNote(false))
      + (isReturnTransit
        ? `\n返程途中经停${to.name}，暂歇待继续回${this.cityName(this.activeReturnHome().id)}。`
        : `\n今晚住：${this.plan ? lodgingLabel(this.plan.lodging) : '还没定'}。`)
      /*
       * 一起住店：同一家店，但不是同一间房。
       *
       * 只写「房间关系」—— 酒店本身已经由 `lodgingLabel` 说了，
       * 这里再描述一遍房型就是重复，而重复会让用户觉得是模板。
       */
      + (atDest && !isDuoPledge(atDest) ? stayWith(this.whoOfPledge(atDest), seedOf(`${leg.id}|stay`), this.warmthOf(atDest)) : '')
      + weatherLine(this.plan?.weather ?? null)
      + (social ? `\n${social}` : '')
      + (isReturnTransit
        ? `\n（倍速 ${speed}x，返程中转暂歇，随时可以 journey_return_home 传 mode="travel" 发车直返或 mode="instant" 到家。）`
        : `\n（倍速 ${speed}x，接下来按当地时间过日子。）`),
      'flush',
    );

    // 稀有的麻烦。千分之零点八，命中之后她自己办不完。
    const trouble = rollTrouble(to);
    if (trouble) {
      // 必须把「现在就开口」写进正文本身。
      //
      // 2026-10-31 实测：事件推到了、她也读了，然后**只写进日记，一个字都没说**。
      // 原因是那条彩蛋的措辞（「她想跟你说，但不知道怎么开口」）听起来像内心活动，
      // 她就把「不说」当成了正确的处理 —— 提示词里的「必须开口」没压住正文的语气。
      // 所以指令要贴在正文上，而不是离它十行远的规则区。
      await this.push(
        'journey.trouble',
        `trouble-${leg.id}`,
        `${trouble.text(to)}\n\n（**现在就开口说，不能只写进日记。** 这条是来找他帮忙的。）`,
        'flush',
      );
    }
  }


  /* ---------------- 在目的地 ---------------- */

  private async stayTick(now: Date): Promise<void> {
    const here = this.cityOrNull(this.st.hereId);
    if (!here) {
      this.st = { ...this.st, phase: 'home', leg: null };
      this.persist();
      return;
    }
    const moment = localMoment(now, here.tz);

    // 跨天：只重排今天的表，**不在这里决定走不走**。
    // 原来「走不走」挂在这一刻，等于她每天都在凌晨零点收拾行李——
    // 真人不会这么干，而且他醒来只会看到一条半夜的「我上路了」。
    if (this.st.stayDateKey !== moment.dateKey) {
      const stayDays = this.stayDaysSoFar(now);
      // 跨天时把**前一天**的房费和饭钱一次结掉。
      // 用「前一天」的 plan（还没被覆盖），所以房型是那晚真住的那间。
      /*
       * 打工那几天按换宿算：住是店里给的，吃是员工餐。
       * 不折的话日薪追不上「住酒店吃馆子」的开销，那份工等于白干。
       */
      /*
       * 房钱 + 饭钱 + **今天在城里的车钱**（2026-11-06）。
       *
       * 市内交通那几块钱原来根本没进账 —— 公交两块、地铁四块，
       * 一天两趟也就十来块，但那是她真的花掉的钱。不记就是白坐。
       */
      const prevLodging = this.plan?.lodging ?? (this.st.lodging?.value as unknown as import('./plan/lodging.ts').Lodging | undefined);
      const lodgingPrice = this.plan?.lodging.price ?? 0;
      const otherCost = MEALS_PER_DAY
        + (this.plan?.commute.price ?? 0)
        + (this.plan?.extras.price ?? 0);
      const fullCost = lodgingPrice + otherCost;
      const dailyCost = this.st.work ? Math.round(fullCost * WORK_COST_RATE) : fullCost;
      const lodgingAmt = this.st.work ? Math.round(lodgingPrice * WORK_COST_RATE) : lodgingPrice;
      const otherAmt = Math.max(0, dailyCost - lodgingAmt);
      /* 单 37：住宿逐夜扣费统一走 life-pending（travel_basic）；餐饮/市内交通仍按原口径。 */
      if (this.cfg.moneyEnabled && typeof (this as any).chargeStayNight === 'function' && prevLodging && this.st.lodging) {
        if (otherAmt > 0) this.addSpent(otherAmt, '餐饮与市内交通');
        const prevDateKey = this.st.stayDateKey ?? this.plan?.dateKey ?? moment.dateKey;
        (this as any).chargeStayNight(prevDateKey, prevLodging, here, now, lodgingAmt);
      } else {
        this.addSpent(this.st.work ? Math.round(fullCost * WORK_COST_RATE) : fullCost, '住宿和三餐');
      }
      // 还在打工就先结今天的工钱，再谈省不省 —— 顺序反了会算成「穷到换房」.
      if (this.st.work) this.earn(this.st.work.pay);
      // 钱紧的时候**换一家**。原来 `rebuildPlan` 里是 `this.plan?.lodging ?? roll()`，
      // 只要 plan 还在就永远复用第一天的房型 —— 结果预算早超了还在住「这几天最贵的一间」。
      // 正常情况不换（一个地方住几天本来就该是同一家），只有紧了才重新掷。
      if (this.plan && this.plan.dateKey === this.st.stayDateKey) {
        this.archiveDayDigest(this.plan, here, now);
      } else if (this.st.stayDateKey && this.st.lastDayDigest?.dateKey === this.st.stayDateKey) {
        this.archiveDayDigest(null, here, now, this.st.lastDayDigest);
      }
      if (this.isTight()) this.plan = null;
      /*
       * 租的车走一天（2026-11-06）。
       *
       * `days` 这个字段从 0.7.22 就写在 state 里，**却从来没被读过** ——
       * 「租三天」永远不到期，等于异地出发那 600 块买了个无限期。
       * 现在它真的会走：自己的车 `days === 0`（不递减），租的车到期自动还。
       *
       * 还车要**说出来**。静默清掉的话，她第二天会发现城里几个点突然要走过去，
       * 而手上没有任何解释 —— 到时候只能编一个。
       */
      let carBack = '';
      if (this.st.car && this.st.car.days > 0) {
        const left = this.st.car.days - 1;
        if (left > 0) {
          this.st = { ...this.st, car: { ...this.st.car, days: left } };
        } else {
          await this.returnRvIfExternal(here, now, `在${here.name}房车租期到期归还`);
          carBack = `租的车到期了，还回去。在${here.name}城里接下来靠公交和两条腿`
            + '（想再开就说一声，再去租）。';
          this.st = { ...this.st, car: null };
        }
      }
      /*
       * 有赴约在身（要去下一站、在见面城等伴、或约定已满期待走）时，
       * 离线跨过早上八点也不把今天锁死 —— 否则周末关机后周一开机还要干等到周二，直接把赶路窗口拖穿。
       */
      const urgentPledge = (() => {
        const p = this.activePledge(now);
        if (!p) return false;
        if (p.meetCityId && !p.arrivedAt && p.meetArrivedAt) return true;
        if (here.id !== this.pledgeStop(p)) return true;
        if (p.arrivedAt && here.id === p.cityId && this.pledgeDone(now, p)) return true;
        return false;
      })();
      /*
       * **今天这一天已经不在了，别补判。**（判据见 `tick()` 里的 `awayCrossedDecide`）
       *
       * 例外照旧：打工期间、以及有急约在身，宁可当天就动身也不把今天锁死。
       */
      const hasDueAnnounce = Boolean(this.st.announceDepartOn && this.st.announceDepartOn !== moment.dateKey);
      const lockToday = this.awayCrossedDecide && !this.st.work && !urgentPledge && !hasDueAnnounce;
      this.st = {
        ...this.st,
        stayDateKey: moment.dateKey,
        lastBeatKey: null, sentBeatKeys: [],
        eveningStayCheckedKey: null,
        decidedOn: lockToday ? moment.dateKey : null,
      };
      if (lockToday) {
        const mins = Math.max(1, Math.round(this.awayCrossedMs / 60_000));
        this.log?.info(
          `离线 ${mins} 分钟，跨过了当地 ${DECIDE_HOUR} 点的发车决策点`
          + ` —— 今天不补判，留在${here.name}。`,
        );
      }
      await this.rebuildPlan(now, 'full', 0, here);
      this.persist();
      if (carBack) {
        await this.push(
          'journey.car',
          `car-return-${moment.dateKey}-${here.id}`,
          carBack,
          'flush',
        );
      }
      /*
       * 这几天是不是跟人一起过（2026-11-06 加）。
       *
       * 原来只有到达那一条说「跟XX说好来的，待 N 天」，之后的 `journey.day`
       * 一个字不提 —— 于是那 N 天里她真的会忘。Mr.Q 的原话：「日记肯定要体现啊」，
       * 而她写日记时手上没有任何「今天和谁在一起」的事实，只能写风景。
       *
       * 只在 `arrivedAt` 有值（人已经到了）且城对得上时说。人还在路上说这句
       * 就是替她提前见面。
       */
      const mate = this.mateLine(this.st.pledge, here.id, stayDays, now);

      await this.push(
        'journey.day',
        `day-${moment.dateKey}-${here.id}`,
        /*
         * **带上时刻**（2026-11-07）。
         *
         * 原来只写「当地 2026-11-07」，不说几点。而 `journey.day` 是在当地
         * 刚过零点那一刻推的 —— 用户那边可能还是 23:5x，她看到日期突然变成
         * 第二天，只能拿上下文里的旧时间去对，于是得出「日期跳了」的错觉，
         * 甚至怀疑时区（Mr.Q 当天就问「时区出问题了？」）。
         *
         * 宿主**不给她当前时间**（`/api/prompts/prefix` 里没有任何时间戳），
         * 所以这条事件是她唯一的机会。
         */
        `${here.name}的第 ${stayDays + 1} 天，当地 ${moment.dateKey}`
        + `${moment.decimal < 0.2 ? '，刚过零点' : `，${fmtHour(moment.decimal)}`}。`
        // 一起过的那几天：每天提一次，别指望她记得一周前那条到达通知。
        + (mate ? `\n${mate}` : '')
        + (this.cfg.withUser
          ? `\n今天也是他跟你一块走（叙事同行，聊天和日记里自然说「我们」）。\n${withUserTogetherNote(true)}`
          : withUserTogetherNote(false))
        // 这一带还有谁。没有就是空串，不占地方。
        + (neighborLine(this.plan?.neighbors ?? []) ?? '')
        + (inviteLine(this.plan?.invites ?? []) ?? '')
        + (this.plan?.sunriseHour !== null && this.plan?.sunriseHour !== undefined
          ? `日出 ${fmtHour(this.plan.sunriseHour)}，日落 ${fmtHour(this.plan.sunsetHour ?? 0)}。`
          : '这一带今天没有正常的日出日落。'),
        'flush',
      );
      if (this.awayReviewMs >= 90 * 60_000 && moment.decimal >= 9) {
        this.pendingReviewDateKey = moment.dateKey;
        await this.advanceBeats(now, here, moment.decimal, moment.dateKey);
      }
      return;
    }

    /*
     * 单 41：发车决策之前先同步 Life 并推进到期节拍（含早饭重试），再做离店判定。
     * 早饭投递失败 / 没装 Life 但节拍未实际发出时，成功键不被占死，这一拍压住发车；
     * 只有确认成功，或到 `lunchHour - 0.5` 的超时兜底，才放行离店。
     */
    const lifeSch = this.readLifeSchedule?.() ?? null;
    if (!this.plan || this.plan.dateKey !== moment.dateKey) await this.rebuildPlan(now, 'full', 0, here);
    const earlyAdjusted = await this.syncPlanWithLife(now, here, lifeSch);
    await this.advanceBeats(now, here, moment.decimal, moment.dateKey);
    this.cleanupSpendTickets?.();
    const schedToday = resolveDaySchedule(this.cfg);
    // 单 41 退修：重启后从持久化的可重试记录恢复等待态（内存标志不落盘）。
    const pbdToday = this.st.pendingBreakfastDelivery;
    if (pbdToday && pbdToday.dateKey === moment.dateKey && pbdToday.cityId === here.id) {
      this.breakfastAttemptPendingKey = pbdToday.periodKey;
    }
    const pendingKey = this.breakfastAttemptPendingKey;
    /*
     * 单 41 退修：今天计划里有早餐时，未到时刻/未尝试不等于已确认 —— 到点前必须等成功键或超时，
     * 不能因为还没到早餐钟点就先发车；到点后若投递失败仍由 pendingKey 继续压住并保留重试。
     */
    const breakfastAt = this.plan?.beats?.find((b) => b.kind === 'breakfast')?.at ?? null;
    const beforeBreakfast = breakfastAt !== null && moment.decimal < breakfastAt;
    const breakfastPending = Boolean(pendingKey) || beforeBreakfast;
    const breakfastConfirmed = breakfastPending ? isBreakfastConfirmed(this, moment.dateKey, here.id) : true;
    const breakfastTimedOut = breakfastPending && moment.decimal >= schedToday.lunchHour - 0.5;
    if (breakfastTimedOut) {
      this.breakfastAttemptPendingKey = null;
      if (pbdToday && pbdToday.dateKey === moment.dateKey) {
        this.st = { ...this.st, pendingBreakfastDelivery: null };
        this.persist();
      }
      this.log?.info('早餐超时放行：早饭投递未获确认，已过午饭前半小时，不再等这顿，照常处理离店。');
    }
    const breakfastHolds = breakfastPending && !breakfastConfirmed && !breakfastTimedOut;
    if (breakfastHolds) this.log?.info(`今天的早饭还没确认落实，先不走，留着名额重试（${fmtHour(moment.decimal)}）。`);

    // 决策点：当地早上八点到九点之间，一天只决定一次；21:00 后不再新开自动发车决策。
    // 放在早饭之后，这样「今天走不走」是在吃过饭、喘过气之后才想的。
    // 若此刻正在睡觉或忙生活动作，跳过发车决策（不占 decidedOn），但继续往下跑当天作息协同。
    const decideNowMs = this.realNow().getTime();
    const busyForDepart = this.asleepUntil() > decideNowMs || lifeBusyUntilFromView(lifeSch, decideNowMs) > decideNowMs;
    const canDecideHour = this.st.work ? true : moment.decimal < 21;
    /*
     * 上一拍名单**没查成**，今天这一趟判定已经还给下一次了（2026-11-23）。
     * 冷却没到之前只跳过**发车决策分支** —— 绝不能在 stayTick 顶层 return，
     * 否则整整 30 分钟内下面的 `syncPlanWithLife` 与 `advanceBeats` 都会被冻结。
     */
    const meetCooling = this.meetRetry.day === moment.dateKey && this.meetRetry.at > decideNowMs;
    // 单 41：由鱼自主决定时，自动发车决策一律停在「温和提醒」；已确认返程、已约定的同行、
    // 以及昨天已宣布、今天只履行的那一趟不受影响（用户此前已拍板）。
    const departMode = resolveDepartMode(this.cfg);
    const hasCommittedTrip = Boolean(
      this.st.returning
      || this.st.announceDepartOn
      || this.currentReturnChoice()
      || this.activePledge(now),
    );
    const earlyPledge = this.activePledge(now);
    const pendingNoticeHold = Boolean(earlyPledge && this.pendingInviteNoticeIds.has(earlyPledge.inviteId));
    const pausedPledgeHold = Boolean(
      earlyPledge?.autoPaused && !earlyPledge.arrivedAt && !this.st.work && !this.st.returning
      && !this.recheckPausedPledge(now, earlyPledge),
    );
    const petDecidesHold = departMode === 'pet_decide' && !hasCommittedTrip;
    if (!petDecidesHold && !pendingNoticeHold && !pausedPledgeHold && !breakfastHolds && !this.currentReturnChoice() && !meetCooling && moment.decimal >= DECIDE_HOUR && canDecideHour && this.st.decidedOn !== moment.dateKey && !busyForDepart) {

      this.st = { ...this.st, decidedOn: moment.dateKey };
      this.persist();
      const startedDaysAgo = this.cfg.waitMode
        ? this.effectiveTripDays(now)
        : this.st.tripStartedAt
          ? (now.getTime() - Date.parse(this.st.tripStartedAt)) / 86_400_000
          : 0;
      // 按周算：一周七天，和设置项的单位对上（2026-11-04 由「月」改成「周」）。
      const overWeeks = this.cfg.maxTripWeeks > 0 && startedDaysAgo / 7 >= this.cfg.maxTripWeeks;
      const stayDays = this.cfg.waitMode ? this.effectiveStayDays(now) : this.stayDaysSoFar(now);
      /*
       * 回程中转过夜判据按**当地日历自然日**算，不按满 24 小时算（单 2.21 Bug-1）。
       * 白天落地中转城，次日 08:00 只过了十几个小时，`stayDaysSoFar` 仍是 0 ——
       * 原来那一档会再占掉一天的 `decidedOn` 却不发车，一路拖到第三天才走。
       * `stayDayIndex` 是现成的「第几个当地自然日」，睡过一夜次日即 >= 1。
       */
      const returnNightsHere = this.stayDayIndex(now);

      /*
       * 打工期间：今天不走。到点了才收工。
       *
       * **顺序挪到「回家路上」之前了**（2026-11-15）。
       *
       * 原来写在后面，理由是「回家的路要一路走到底，不会在半路停下来打工」。
       * 可 Mr.Q 那天定的是「钱不够你坐大巴也行，打工也行，瞬移也太出戏了」——
       * 不让打工，回程买不起票就只有两条假路：瞬移，或者钉在原地每天试一次。
       * 后者更糟：钱一分不涨，她会在同一座城里一直「准备回家」。
       *
       * 现在回程也会停一天打工，挣到路费再走。工钱还没结的时候谁都别放她走。
       */
      if (this.st.work) {
        await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
        if (now.getTime() >= Date.parse(this.st.work.until)) await this.endWork(now, here);
        return;
      }

      // 回家路上：走得更急。每站住一晚就走，不看「待够没有」——
      // 赶路的人不会在途经的城市住三天。这个状态**不受出门月数限制**，
      // 否则到期那一刻会直接弹回家，前面走的几站全白算。
      if (this.st.returning) {
        /*
         * 回程走完 —— 但「当初为什么回」是几天前定的事，得从 `returnReason` 里捞。
         * 走到家这一刻手上已经没有这个信息，不留这一笔就一律算成「待够了」。
         */
        await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
        // 中转城次日发车必须直返家：不传 direct 会落回 pickDestination 按距离档随机拆站，
        // 未访中转城（×3）还能压过已访的家（×1），大连→北京会被绕去承德/秦皇岛。
        if (returnNightsHere >= 1) {
          await this.goHome(now, here, this.st.returnReason ?? 'done', { direct: true });
        }
        return;
      }

      /*
       * 单 25：旅费落到 stay 档（< 1000）—— 停止开新行程，先在这座城打短工攒钱；
       * 打过够多次还是没攒起来就回家（`broke`）。**只拦新行程，不拦上面的返程。**
       */
      if (this.travelWillingLeft() !== null && this.travelWillingIsStay()) {
        await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
        if (overWeeks) {
          if (this.cfg.waitMode) {
            if (!this.st.announceDepartOn) await this.announceReturnHome(now, here, 'limit');
          } else {
            await this.goHome(now, here, 'limit');
          }
          return;
        }
        const holdPledge = this.activePledge(now);
        if (holdPledge) {
          this.dropPledge(now, `手头旅费只剩 ${this.travelWillingLeft()} 元（低于 ${this.travelWillingConfig().stay} 元），去${this.cityName(holdPledge.cityId)}那趟只能先算了。`);
        }
        if (this.st.workStints >= MAX_WORK_STINTS) {
          await this.goHome(now, here, 'broke');
          return;
        }
        await this.startWork(now, here);
        return;
      }

      /*
       * 钱见底了：先找活，别继续往外走。
       *
       * 这一条替代的是「今天走不走」——钱只够明天一顿饭的时候，
       * 往前挪一座城不是勇敢，是把路走死。真实的背包客会先停下来挣。
       */
      if (this.purseStage() === 'empty') {
        await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
        /*
         * 这一趟已经打过够多次工了：钱还是不够，那就先回去。
         * 不加这一条的话她永远不回家 —— 模拟里 144 天打了 17 次工。
         */
        if (this.st.workStints >= MAX_WORK_STINTS) {
          // 打过这么多次工还是见底 —— 这是「撑不下去」，不是「待够了」。
          await this.goHome(now, here, 'broke');
          return;
        }
        await this.startWork(now, here);
        return;
      }

      const stayedLongEnough = stayDays >= STAY_DAYS_MIN
        && (stayDays >= STAY_DAYS_MAX || Math.random() > STAY_ONE_MORE);

      /*
       * 手上有一份答应了要去的约定。
       *
       * 两件事：**还没到就动身**，**到了就按天数待着**。
       * 待满之后直接走人 —— 不走 `stayedLongEnough` 那套随机：
       * 约定了三天就是三天，第三天早上收拾东西，这件事本身没有掷骰子的余地。
       */
      const pledge = this.activePledge(now);
      if (pledge) {
        /*
         * **在见面城等人**（2026-11-07，Mr.Q：「继续等」）。
         *
         * 判据是「同城今天有没有他们」—— 这个系统里两个人之间没有消息通道，
         * 只有「谁在哪座城」这张表。看见了就一起走，看不见就再等一天。
         *
         * 放在「动身」那一支**之前**：不然她到了成都当天就会往下走，
         * 所谓「见面」就只是路过。
         *
         * 等不下去的那一头交给 `MEET_WAIT_WINDOW_MS` + `prunePledge`：
         * 三天见不着人，算这趟没成，她自己接着走（并且说出为什么）。
         */
        if (pledge.meetCityId && !pledge.arrivedAt && pledge.meetArrivedAt) {
          let mates: { names: string[]; ok: boolean };
          if (pledge.meetSeenAt && !isDuoPledge(pledge)) {
            mates = { names: namesIn(pledge), ok: true };
          } else {
            const ps = await this.checkPartyStatus(pledge, now);
            if (ps.mode === 'bailed') {
              return;
            }
            if (ps.mode === 'arrived') {
              mates = { names: ps.arrivedNames, ok: true };
            } else if (ps.mode === 'en_route' || ps.mode === 'waiting' || ps.mode === 'stale') {
              mates = { names: [], ok: true };
            } else if (ps.mode === 'fallback_404' || ps.mode === 'not_hub') {
              mates = await this.matesHere(pledge, here, now);
            } else {
              mates = { names: [], ok: false };
            }
          }
          if (!mates.names.length) {
            /*
             * **查不成和没人要分开说**（2026-11-17，zzy1053 报的）。
             *
             * 原来这两种情况返回的东西一模一样，他 11-16 全天断连，
             * 早上那次判定被当成「人没露面」—— 他自己翻日志都分不出来。
             * 现在至少日志里留一句，用户按时间对得上。
             */
            if (!mates.ok) {
              /*
               * **没查成不等于今天判过了**（2026-11-23）。
               *
               * `decidedOn` 在上面已经写成今天，而它的语义是「这天已经判过了」——
               * 可这一次压根没判成，只是一次网络抖动。原来这一支就那么放着，
               * 于是一天的机会被一次失败吃掉，对方看到的是「她明明在这座城里，
               * 就是不来见」（zzy1053 11-22、11-23 连续两天都是这样）。
               *
               * 现在把今天还回去，30 分钟后重试，最多两次。次数是硬上限：
               * 服务器真挂了一天，也不该在这里无限循环。
               */
              const retry = this.meetRetry.day === moment.dateKey
                ? this.meetRetry
                : { day: moment.dateKey, left: MEET_RETRY_MAX, at: 0 };
              if (retry.left > 0) {
                retry.left -= 1;
                retry.at = decideNowMs + MEET_RETRY_GAP_MS;
                this.meetRetry = retry;
                this.st = { ...this.st, decidedOn: null };
                this.persist();
                this.log?.warn(
                  `在${here.name}没查成碰面名单（碰面服务器连不上）—— 今天这次判定先不算，`
                  + `${Math.round(MEET_RETRY_GAP_MS / 60_000)} 分钟后重试（还剩 ${retry.left} 次）。`,
                );
              } else {
                this.meetRetry = retry;
                this.log?.warn(`在${here.name}没查成碰面名单（碰面服务器连不上），今天先不动。`);
              }
            }
            return;   // 人还没露面（或者没查成），今天不动
          }
          this.log?.info(`在${here.name}见着${mates.names.join('、')}了，一起往${this.cityName(pledge.cityId)}走。`);
          await this.moveOn(now, here);
          return;
        }
        if (here.id !== this.pledgeStop(pledge)) {
          // `moveOn` 会把目的地定成约定的下一站，这里只负责「今天该动身了」。
          await this.moveOn(now, here);
          return;
        }
        if (this.pledgeDone(now, pledge)) {
          /*
           * 天数满了：走。**约定先不清** —— 交给 `moveOn` 在真正动身那一刻结掉，
           * 出发那句话才说得出「跟谁说好的几天到了」。
           * 买不起票走不成时它还在，明天接着试。
           */
          /*
           * **散伙要单独说一句**（2026-11-12）。
           *
           * 原来这件事只藏在 `journey.depart` 的一句从句里（「跟某某说好的 3 天到了，动身」）——
           * 说完就上车了，听上去像「合同到期」，不像「跟人道别」。
           * Mr.Q：「旅游完了再解散……怎么从来没见过」。
           *
           * 放在 `moveOn` **之前**：那一刻 `pledge` 还在，说得出跟谁；
           * 进了 `moveOn` 它就结掉了，之后再想说话手里已经没人名。
           */
          await this.push(
            'journey.part',
            `part-${pledge.inviteId}-${pledge.arrivedAt}`,
            isDuoPledge(pledge) ? `在${here.name}待满了约定的 ${pledge.days} 天，今天继续自己的行程。`
            : `跟${this.whoOfPledge(pledge)}在${here.name}待满 ${pledge.days} 天，今天各走各的。`
            + `\n${partWith(this.whoOfPledge(pledge), seedOf(`${pledge.inviteId}|part`), this.warmthOf(pledge))}`
            + `\n（这一段到此为止 —— 接下来自己往下走，对方走对方的。）`,
            'flush',
          );
          /*
           * 约守完了，但出门已经到上限 —— **直接往回走，不再挑下一站。**
           *
           * 2026-11-15 Mr.Q 定的顺序：「守完这趟约再不去下个地方，直接往回赶。」
           * 所以这里不走 `moveOn(afterPledge)`（那是「接着玩下一站」），
           * 而是交给 `goHome('limit')` 收尾。
           */
          await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
          if (overWeeks) {
            if (this.cfg.waitMode) await this.announceReturnHome(now, here, 'limit');
            else await this.goHome(now, here, 'limit');
            return;
          }
          await this.moveOn(now, here, { afterPledge: pledge });
          return;
        }
        // 天数没满：今天不走，等它满。
        await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
        return;
      }

      // 等你模式下前一天已经预告了今天回家：按约定执行返程，不再被后续 overWeeks 二次延迟。
      if (this.st.announceDepartOn && this.st.announceDepartOn !== moment.dateKey && this.st.announceReturn) {
        await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
        // 单 41 退修：ask_user 异地返程预告也必须先经用户确认，不得次日自动发车。
        if (resolveDepartMode(this.cfg) === 'ask_user') {
          await this.requestAwayDepartConfirm(now);
          return;
        }
        await this.executeAnnouncedDeparture(now);
        return;
      }

      if (overWeeks) {
        await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
        if (this.cfg.waitMode) {
          if (!this.st.announceDepartOn) await this.announceReturnHome(now, here, 'limit');
        } else {
          await this.goHome(now, here, 'limit');
        }
        return;
      }

      /*
       * **昨天说好的那一趟：今天执行，不再掷骰子。**（2026-11-15）
       *
       * 说了就走。否则「宣布」成了空话 —— 她会在同一座城里天天宣布、天天不走，
       * 用户看到的是一句永远不兑现的预告，比原来更难受。
       *
       * 放在「待够没有」之前：这一趟昨天已经判过了，今天只是履行。
       * 也放在回家那两支之前：说好了去 X，第二天不能改口回家。
       */
      if (this.st.announceDepartOn) {
        if (this.st.announceDepartOn !== moment.dateKey) {
          await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
          // 单 41 退修：ask_user 远程预告不是随机公告 —— 先挂持久确认卡，等用户确认回调再执行。
          if (resolveDepartMode(this.cfg) === 'ask_user') {
            await this.requestAwayDepartConfirm(now);
            return;
          }
          await this.executeAnnouncedDeparture(now);
          return;
        }
        // 今天刚宣布或约好的次日行程：当天不再重摇也不提前发车，继续过完今日城内日程。
      } else if (departMode === 'ask_user') {
        // 单 41 退修：异地 ask_user 不做随机公告/自动发车 —— 待够了就发问，在家/异地都要用户确认。
        if (stayedLongEnough && !this.cfg.waitMode) {
          await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
          await this.askToDepart(now);
          return;
        }
      } else {
        if (stayedLongEnough && Math.random() < GO_HOME_CHANCE) {
          await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
          if (this.cfg.waitMode) await this.announceReturnHome(now, here, 'done');
          else await this.goHome(now, here, 'done');
          return;
        }
        if (stayedLongEnough) {
          await this.flushPendingStayReview(now, here, moment.decimal, moment.dateKey, lifeSch);
          await this.announceDepart(now, here);
          return;
        }
      }
    }

    // 由鱼自主决定：把「掷中自动发车」换成一句温和提醒，不 announce、不买票、不写公告位。
    if (petDecidesHold && !breakfastHolds && moment.decimal >= DECIDE_HOUR && this.st.decidedOn !== moment.dateKey && !busyForDepart && !meetCooling) {
      this.st = { ...this.st, decidedOn: moment.dateKey };
      this.persist();
      await this.push(
        'journey.stay',
        `depart-reminder-${moment.dateKey}-${here.id}`,
        `在${here.name}待够了。想去下一站、想回家、或想再留几天，你说一声我照办；我就先不自己买票上车了。`,
        'debounce',
      );
    }

    if (
      departMode !== 'pet_decide'
      && !this.currentReturnChoice()
      && this.cfg.waitMode
      && this.st.decidedOn === moment.dateKey
      && !this.st.announceDepartOn
      && !this.st.work
      && !this.st.returning
      && !this.activePledge(now)
      && this.purseStage() !== 'empty'
      && !busyForDepart
      && !meetCooling
    ) {
      const waitDays = this.effectiveStayDays(now);
      const waitKey = `${moment.dateKey}|${waitDays}`;
      if (waitDays >= STAY_DAYS_MIN && this.st.eveningStayCheckedKey !== waitKey) {
        this.st = { ...this.st, eveningStayCheckedKey: waitKey };
        this.persist();
        const tripDays = this.effectiveTripDays(now);
        const overLimit = this.cfg.maxTripWeeks > 0 && tripDays / 7 >= this.cfg.maxTripWeeks;
        const shouldMove = waitDays >= STAY_DAYS_MAX || Math.random() > STAY_ONE_MORE;
        if (overLimit || (shouldMove && Math.random() < GO_HOME_CHANCE)) {
          await this.announceReturnHome(now, here, overLimit ? 'limit' : 'done');
        } else if (shouldMove) {
          await this.announceDepart(now, here);
        }
      }
    }

    // 早饭等待已经在决策前跑过一次；这里只补一次同步结果，绝不重复推进节拍。
    const prevSpot = this.atSpotNow()?.name ?? '';
    const prevWayObj = this.onWayNow();
    const prevWay = prevWayObj ? `${prevWayObj.what}|${prevWayObj.from ?? ''}|${prevWayObj.to ?? ''}|${prevWayObj.arriveAt}` : '';
    const adjusted = earlyAdjusted;
    const curSpot = this.atSpotNow()?.name ?? '';
    const curWayObj = this.onWayNow();
    const curWay = curWayObj ? `${curWayObj.what}|${curWayObj.from ?? ''}|${curWayObj.to ?? ''}|${curWayObj.arriveAt}` : '';
    if (adjusted || curSpot !== prevSpot || curWay !== prevWay) {
      this.writePublic();
    }
  }


  /* ---------------- 回家 / 换地方 ---------------- */

  private returnBusy = false;

  private currentReturnChoice() {
    const q = this.st.pendingReturnChoice;
    if (!q || this.st.phase === 'home' || q.fromCityId !== this.st.hereId) return null;
    const home = q.toCurrentHome ? this.resolveHome().city : this.activeReturnHome();
    if ((q.homeId && q.homeId !== home.id) || (q.tripId && q.tripId !== this.st.tripId)
      || (q.legId && q.legId !== this.st.leg?.id)) return null;
    return { ...q, id: q.id ?? q.askedAtIso, home: home.name };
  }

  private async beginReturn(now: Date, opts: ReturnOptions = {}) {
    if (this.returnBusy) return { ok: false, text: '正在处理返程，请勿重复提交。', isError: true };
    this.returnBusy = true;
    try {
      return await this.performReturn(now, opts);
    } finally {
      this.returnBusy = false;
    }
  }

  /**
   * 让他把她叫回来。**面板按钮和聊天里的「回来吧」共用这一段。**
   *
   * **2026-11-15 改：叫回来是当场买票飞回，不再一站一站走。**
   *
   * Mr.Q：「叫回也应该是当场坐飞机回来（钱不够允许她借钱，回来报销）。」
   * 跟另外三种收场不是一回事 —— 上限、钱、待够都是她自己的节奏，走回去是给她留一段路；
   * 被叫回来是「有人在等」，路上不该再耗几天。
   *
   * 打工中途叫回来：工先撂下。工钱是按天结过的，不会少，只是没干满。
   */
  private async performReturn(
    now: Date,
    opts: ReturnOptions,
  ): Promise<{ ok: boolean; text: string; isError?: boolean }> {
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return { ok: false, text: '不知道她此刻在哪，叫不回来' };
    if (this.st.phase === 'home') return { ok: false, text: '她已经在家了' };
    const currentHome = this.resolveHome().city;
    let returnHome = this.activeReturnHome();
    const pending = this.currentReturnChoice();
    const cfgMode = this.cfg.returnHomeMode ?? 'ask';
    const panelAsk = opts.panel && !opts.mode && cfgMode === 'ask';
    const reason = opts.reason ?? (pending?.reason === 'called' ? 'called' : opts.respectAsk ? 'done' : 'called');

    /*
     * 原地到家自愈（2026-12-31 单 288）：
     * 人已经站在当前常住新家里（phase === 'staying' && here.id === currentHome.id），
     * 不论 tripHomeId 仍冻结着旧家还是同城，都不该再把她送回旧家或弹询问框，
     * 直接 0 公里、0 路费就地收程到家并同步 Hub。
     */
    if (!panelAsk && this.st.phase === 'staying' && here.id === currentHome.id) {
      if (this.st.work) this.st = { ...this.st, work: null };
      if (this.st.pledge) {
        const dropMsg = reason === 'called'
          ? `你叫我回来，跟${this.whoOfPledge(this.st.pledge)}说好的那趟只能算了。`
          : `已经在${currentHome.name}收程到家了，跟${this.whoOfPledge(this.st.pledge)}说好的那趟只能算了。`;
        this.dropPledge(now, dropMsg);
      }
      if (this.st.car) {
        await this.returnRvIfExternal(here, now, `已在${currentHome.name}原地收程，归还房车`);
        this.st = { ...this.st, car: null };
      }
      this.st = { ...this.st, pendingReturnChoice: null, tripHomeId: null };
      await this.settleHome(now, here, reason, 0, { targetHome: currentHome, zeroLeg: true });
      return { ok: true, text: `她人已经在${currentHome.name}了，直接原地收程到家。` };
    }

    /*
     * 显式要求回当前新家（2026-12-31 单 288）：
     * 仅在 opts.toCurrentHome 为真且搬过家时改钉 tripHomeId 到 currentHome，
     * 保持未搬家或自动回程的既有 activeReturnHome() 契约不变。
     */
    const toCurrentHome = opts.toCurrentHome || pending?.toCurrentHome || here.id === currentHome.id && this.st.phase === 'staying';
    if (toCurrentHome && currentHome.id !== returnHome.id) {
      if (!panelAsk) {
        this.st = { ...this.st, tripHomeId: currentHome.id };
        this.persist();
      }
      returnHome = currentHome;
    }

    // 默认叫回仍回「本趟出发时的家」，除非上面显式切往新家。
    const home = returnHome;
    const km = Math.round(distanceKm(here, home));
    const effectiveMode: 'ask' | 'travel' | 'instant' = opts.mode
      ?? (opts.respectAsk ? cfgMode : (cfgMode === 'travel' ? 'travel' : 'instant'));

    // 工具发起的待选沿用原公告清理规则，面板取消要保留原预告。
    if (effectiveMode === 'ask') {
      if (!pending) {
        this.st = {
          ...this.st,
          ...(panelAsk ? {} : {
            announceDepartOn: null, announceCityId: null, announceModeId: null,
            announceModeWord: null, announceReturn: false,
          }),
          pendingReturnChoice: {
            id: randomBytes(12).toString('hex'),
            tripId: this.st.tripId ?? undefined,
            legId: this.st.leg?.id,
            homeId: home.id,
            toCurrentHome,
            askedAtIso: this.realNow().toISOString(),
            fromCityId: here.id,
            reason,
          },
        };
        this.persist();
      }
      if (panelAsk) return { ok: true, text: '请选择回家方式。' };
    } else if (this.st.pendingReturnChoice) {
      // 用户明确选了走法 —— 悬着的问答到此结束。
      this.st = { ...this.st, pendingReturnChoice: null };
      this.persist();
    }

    /*
     * 重发判定放在 `effectiveMode` 解析之后（单 2.21 Bug-1）。
     *
     * 原来一刀切 `if (this.st.returning || ...) return '她已经在往回走了'`，
     * 连 `returning && staying && leg === null`（人滞留在返程中转城、还没上车）也救不了 ——
     * 那句话与实际滞留自相矛盾。现在只拦「已经在直返家的那一段路上」的**重复发车**：
     * travel / ask 不放行；`mode="instant"` 仍要能一步到家（人已经决定立刻回）。
     */
    if (effectiveMode !== 'instant') {
      if (this.st.phase === 'traveling' && this.st.leg?.toId === home.id) {
        return { ok: false, text: '她已经在往回走了（正往家的路上，不用再发一趟车；如需立刻到家请传 `mode="instant"`）。' };
      }
      if (this.st.returning && this.st.phase === 'staying') {
        /* 中转停留态：还没上车，travel 就是「现在发车直返」，不能报「已经在往回走」。 */
        if (effectiveMode === 'ask') {
          return {
            ok: false,
            text: `当前停留在返程中转城${here.name}（尚未上车）。`
              + '可传 `mode="travel"` 立刻发车直返家，或 `mode="instant"` 立刻到家。',
          };
        }
      } else if (effectiveMode === 'ask') {
        return {
          ok: false,
          text: `她现在在${here.name}，离${home.name}约 ${km} 公里。当前回家方式为「先问用户」，还没有动身，也没有结算或扣票。`
            + `\n请先询问用户希望怎么回家，等他选定后再带 \`mode\` 调用 \`journey_return_home\`：`
            + `\n- \`mode="travel"\`：真实在途走回程（坐高铁/飞机或沿途往回赶，按真实路程耗时，不会 0 秒瞬移）；`
            + `\n- \`mode="instant"\`：立刻飞回（一步到家并结算本趟行程）。`
            + `\n（若是我自己想回家传 \`reason="done"\`，若是他开口叫我回去传 \`reason="called"\`。）`,
        };
      }
      /* 返程在途、但还没到中转城：travel 只记下「落地后直返」，不重复买票。 */
      if (this.st.returning && this.st.phase === 'traveling' && this.st.leg && this.st.leg.toId !== home.id) {
        return {
          ok: true,
          text: `好，记下了：现在正赶往${this.cityName(this.st.leg.toId)}，落地后直返家（若想立刻到家可传 \`mode="instant"\`）。`,
        };
      }
    }

    if (this.st.work) this.st = { ...this.st, work: null };
    /*
     * 回家压过手上的同行约定。
     */
    if (this.st.pledge) {
      const dropMsg = reason === 'called'
        ? `你叫我回来，跟${this.whoOfPledge(this.st.pledge)}说好的那趟只能算了。`
        : `打算回${home.name}了，跟${this.whoOfPledge(this.st.pledge)}说好的那趟只能算了。`;
      this.dropPledge(now, dropMsg);
    }

    // 若已在前往别处的途中且选择真实在途回程：不重复买票，先标记 returning 等落地后接续往回走
    if (effectiveMode === 'travel' && this.st.phase === 'traveling') {
      this.st = {
        ...this.st,
        returning: true,
        returnReason: reason,
        announceDepartOn: null,
        announceCityId: null,
        announceModeId: null,
        announceModeWord: null,
        announceReturn: false,
      };
      this.persist();
      void this.syncHubJourneyProfile(true);
      return { ok: true, text: `好，已记下往回走。现在正赶往${this.cityName(this.st.leg?.toId ?? here.id)}，落地后继续往${home.name}回程（离家约 ${km} 公里）。` };
    }

    this.st = { ...this.st, returnReason: reason };
    await this.goHome(now, here, reason, { travelMode: effectiveMode, ...(effectiveMode === 'travel' ? { direct: true } : {}) });
    /*
     * 两种结果，回执要分开说。
     */
    if (this.st.phase === 'home') {
      return { ok: true, text: `好，回${home.name}了。这一趟到这儿。` };
    }
    if (this.st.phase === 'traveling' && this.st.leg) {
      const toName = this.cityName(this.st.leg.toId);
      const modeName = modeById(this.st.leg.modeId)?.name ?? this.st.leg.modeId;
      return {
        ok: true,
        text: `好，往回走了。从${here.name}出发去${toName}（${modeName}，预计 ${humanHours(this.st.leg.durationWorldHours)}），离${home.name} ${km} 公里。`,
      };
    }
    return { ok: true, text: `好，往回走了。现在在${here.name}，离家 ${km} 公里。` };
  }


  private async goHome(
    now: Date,
    from: City,
    reason: HomeReason,
    opts: { travelMode?: 'travel' | 'instant'; direct?: boolean } = {},
  ): Promise<void> {
    // 回程目的地冻结在本趟出发时的家（tripHomeId），不是每次重算当前家乡。
    const home = this.activeReturnHome();
    const km = distanceKm(from, home);

    /*
     * **回家这件事压过一切约定。**
     */
    if (this.st.pledge) {
      const name = this.cityName(this.st.pledge.cityId);
      // 走 `dropPledge` 而不是直接清 —— 它负责给对岸留那句话（2026-11-15）。
      this.dropPledge(now, `开始往回走了，去${name}那趟去不成了。`);
    }

    const useInstant = opts.travelMode === 'instant'
      || (opts.travelMode === undefined && reason === 'called');

    if (useInstant) {
      if (this.st.car) {
        await this.returnRvIfExternal(from, now, `行程结束返回${home.name}，归还房车`);
        this.st = { ...this.st, car: null };
      }
      const fast = this.fastHomeLeg(from, home, km);
      await this.settleHome(now, from, reason, km, {
        flyRegardless: true,
        ...(fast ? { mode: fast.mode, modeLabel: fast.label } : {}),
      });
      return;
    }

    // 进了同城范围（六十公里内）才算到家，收尾这一趟。
    if (km < HOME_RADIUS_KM) {
      // 到家就还车/停车：这趟结束了，车不该跟着进屋。
      if (this.st.car) {
        await this.returnRvIfExternal(from, now, `抵达${home.name}附近结束行程，归还房车`);
        this.st = { ...this.st, car: null };
      }
      await this.settleHome(now, from, reason, km);
      return;
    }

    this.st = {
      ...this.st,
      returning: true,
      announceDepartOn: null,
      announceCityId: null,
      announceModeId: null,
      announceModeWord: null,
      announceReturn: false,
      returnReason: reason,
    };
    this.persist();
    this.log?.info(`决定回家了，还差 ${Math.round(km)} 公里，一路往回走。`);

    /*
     * 直达优先（单 2.21 Bug-1）：`called`、显式 `journey_return_home(mode="travel")`
     * 或返程中转城二次发车，能直达就直接把目的地钉成家，别再按距离档随机拆站 ——
     * 原来深圳→北京会被 `pickDestination` 掷到渤海对岸的大连，绕一大圈。
     * 只有「确实无直达路」或「直达票买不起」才回退到沿途一站站往回赶。
     */
    if (reason === 'called' || opts.direct) {
      const fast = this.fastHomeLeg(from, home, km);
      if (fast && canTravel(from, home)) {
        const afford = this.affordMode(km, 0.5, from.country !== home.country, { from, to: home });
        /*
         * 被叫回沿用原口径 —— 有人在等，票钱不够也照走（到家那一趟才放宽上限）。
         * 只有显式 `mode="travel"` 才要求直达票买得起，买不起才回退一站站往回赶。
         */
        if (reason === 'called' || !afford || afford(fast.mode)) {
          await this.moveOn(now, from, {
            toward: home,
            to: home,
            mode: fast.mode,
            modeWord: fast.label,
          });
          return;
        }
      }
    }

    await this.moveOn(now, from, { toward: home });
  }


  /** 真正到家：结掉这一趟，进休息期。 */
  /**
   * **他叫回来的这一趟坐什么**（2026-11-18，用户报的）。
   *
   * `goHome('called')` 的注释写的是「当场买最近一班飞回」，但 `flyRegardless` 只免了票价 ——
   * 交通方式仍由 `pickMode` 从 `usableModes` 里加权随机。于是 189 公里从苏州回兰州
   * （苏州 `air: false` 没有机场、`port: true` 有港口）掷中了慢速档，
   * 和她的规则「他叫回 = 当天航班，落地就是家」直接矛盾 —— 她在思考记录里专门停下来
   * 处理了这个龃龉，那段推理对用户是不可见的成本。
   *
   * 叫回的场景是「有人在等」，不该让她在路上再耗几天：**短途高铁，长途飞机**。
   *
   * 两种都不可用（无铁路、无机场）才返回 null，让调用方回退到原来的权重表 ——
   * **不能为了文案好看把她困在某座城里**。
   */
  private fastHomeLeg(from: City, to: City, km: number): { mode: TravelMode; label: string } | null {
    const pool = usableModesFor(from, to, km);
    const train = pool.find((m) => m.id === 'train');
    const plane = pool.find((m) => m.id === 'plane');
    if (km <= 1200 && train) return { mode: train, label: '高铁' };
    if (plane) return { mode: plane, label: '飞机' };
    if (train) return { mode: train, label: '高铁' };
    return null;
  }

  private async settleHome(
    now: Date,
    from: City,
    reason: HomeReason,
    km: number,
    opts: { flyRegardless?: boolean; mode?: TravelMode; modeLabel?: string; targetHome?: City; zeroLeg?: boolean } = {},
  ): Promise<void> {
    // 抵家时落的还是本趟出发时的家 —— 途中搬家不该把终点改成新家（仅零腿原地自愈传 targetHome）。
    const home = opts.targetHome ?? this.activeReturnHome();
    const effectiveKm = opts.zeroLeg ? 0 : km;
    // 回家这一趟是一次性支出，钱的上限放宽到八成（`goHome` 已经先判过一遍）。
    // `flyRegardless` = 被叫回来：票钱不够也照买（这一版还没落欠账，见 `goHome`）。
    const picked = opts.zeroLeg
      ? null
      : (opts.mode ?? (effectiveKm < 30 ? null : pickMode(
        from, home, effectiveKm, Math.random, this.isTight(), this.noFly(),
        opts.flyRegardless
          ? undefined
          : this.affordMode(effectiveKm, 0.8, from.country !== home.country, { from, to: home }),
        !this.effectiveHasLicense(),
        this.effectiveLifeEnergy(),
      )));
    /*
     * 叫回时调用方会给「高铁 / 飞机」这种更紧的说法（见 `fastHomeLeg`）。
     *
     * 直接盖在 `name` 上，下面所有文案（事件、日记、`journey_now`）自动跟着走 ——
     * 不用每一处再判断一次是什么场景。
     */
    const mode = picked && opts.modeLabel ? { ...picked, name: opts.modeLabel } : picked;
    const restUntil = new Date(now.getTime() + Math.max(0, this.cfg.restDays) * 86_400_000);
    const visited = this.st.everVisited.length;
    /*
     * 打工次数要在清账之前抓出来。
     *
     * 下面的 `this.st` 里 `workStints: 0` —— 直接读就永远是 0，
     * 而「打了 5 次工还是没钱」这句话恰好只能说给「被迫回家」那一种听。
     */
    const stints = this.st.workStints;
    if (this.st.phase === 'staying' && typeof (this as any).finalizeLodgingOnLeave === 'function') {
      (this as any).finalizeLodgingOnLeave(now, from);
    }
    /*
     * 单 37 睡眠仲裁：在途睡眠切片以「到家」收口时，**先记一段有效睡眠**再置 active:false，
     * 口径与 `updateTravelSleepSlice` 完全一致（该函数按 sessionId+时刻幂等，重复调用不重复记）。
     */
    if (this.st.travelSleepSlice?.active && typeof (this as any).recordValidSleepSegment === 'function') {
      (this as any).recordValidSleepSegment(this.st.travelSleepSlice, this.realNow().getTime(), 'home');
    }
    /*
     * 本趟到访城市快照要在清空 tripVisited **之前**截下来 ——
     * 回家后 `journey-public.json` 仍要能告诉模拟鱼生「上一趟去过哪些城」，
     * 归途赠礼合照按 `lastTripId / lastTripCities` 找回本趟带回的纪念品。
     */
    const prevTripId = this.st.tripId;
    const visitedForBundle = [...this.st.tripVisited];
    const lastTripCities = this.st.tripVisited.flatMap((id) => {
      const c = cityById(id);
      return c ? [{ id: c.id, name: c.name }] : [];
    });
    const returnBundle = typeof (this as any).buildReturnBundle === 'function'
      ? (this as any).buildReturnBundle(prevTripId, home.id, visitedForBundle, this.st.tripStartedAt ?? null)
      : null;
    const pendingReturnBundles = typeof (this as any).appendReturnBundle === 'function'
      ? (this as any).appendReturnBundle(returnBundle)
      : (this.st.pendingReturnBundles ?? []);

    this.st = {
      ...this.st,
      phase: 'home',
      ...(opts.zeroLeg ? { homeId: home.id } : {}),
      hereId: home.id,
      // 这一趟收了，冻结的起点作废；下趟出发会重新钉上（新家）。
      tripHomeId: null,
      pendingReturnChoice: null,
      leg: null,
      tripStartedAt: null,
      tripId: null,
      lastTripId: prevTripId,
      lastTripCities,
      pendingReturnBundles,
      travelSleepSlice: this.st.travelSleepSlice
        ? { ...this.st.travelSleepSlice, active: false, endedAtMs: this.realNow().getTime(), endReason: 'home' as const }
        : null,
      tripVisited: [],
      /* 单 33：回家后新一趟不继承景点访问账本与当日排布标记。 */
      spotVisits: [],
      spotPlanMarkers: {},
      workStints: 0,
      /*
       * 账也结清。**预算是「这一趟」的，不是一辈子的。**
       *
       * 2026-11-02 模拟抓到的口径冲突：打工次数按趟清零、花销却一路累计，
       * 于是 144 天跑出「净值 4562 / 预算 3000」—— 每趟都能再打四次工，
       * 预算就成了一个永远追不上的软目标。
       *
       * 回家 = 这一趟结束。下次出门带的是「重新算的这份预算」。
       */
      spent: 0,
      earned: 0,
      // 回到家 = 这一趟结束，方向作废。下次出门是**新的一趟**，
      // 不该被上一趟「往南走」的惯性带着继续往南。
      heading: null,
      lastKm: 0,
      returning: false,
      // 这一趟结束了，手上那份约定也到期 —— 下一趟是新的。
      pledge: null,
      // 这一趟是怎么收的 —— 记下来。日记、`journey_now`、以及「回家后要不要再出门」都读它。
      homeReason: reason,
      // 回程走完了，这一笔不再需要。
      returnReason: null,
      restingUntil: this.cfg.restDays > 0 ? restUntil.toISOString() : null,
      // 到家的时刻。休息期是从这一格**算**出来的（`restEndsAt`），
      // 所以改配置能立刻生效，不用重写上面那条戳。
      homeAt: now.toISOString(),
      lastBeatKey: null, sentBeatKeys: [],
      roadMarks: [],
      stayDateKey: null,
      stayStartedAt: null,
      decidedOn: null,
      // 人都离开这座城了，昨天宣布的那一趟自然作废。
      announceDepartOn: null,
      announceCityId: null,
      announceModeId: null,
      announceModeWord: null,
      announceReturn: false,
      spotDaysConsumed: 0,
      coreSpotDayKey: null,
      eveningStayCheckedKey: null,
    };
    this.awayReviewMs = 0;
    this.pendingReviewDateKey = null;
    this.pendingBackfillPhoto = null;
    this.plan = null;
    this.persist();
    void this.syncHubJourneyProfile(true);

    /*
     * 四种收场，正文就得四种写法。
     *
     * 2026-11-04 之前这里只有两种（`forced` 真 / 假），而实际有四条路：
     * 自己待够、到上限、打工打到没钱、他叫回来。后两种一律被写成「这一趟到头了」，
     * 于是她晚上写日记时，把「钱撑不下去」和「他叫我回来」都记成了
     * 「我自己想回来了」—— 群里那条反馈说的就是这件事。
     */
    const way = opts.zeroLeg
      ? `已在${home.name}原地收程，0 公里`
      : `${from.name} → ${home.name}${mode ? `，坐${mode.name}` : ''}，${Math.round(effectiveKm)} 公里`;
    let text: string;
    if (reason === 'limit') {
      text = `出门到上限了（${this.cfg.maxTripWeeks} 周），她回${home.name}了。${way}。`
        + `这一趟去过 ${visited} 个地方。\n先在家待 ${this.cfg.restDays} 天。`;
    } else if (reason === 'broke') {
      text = `钱撑不到下一站了：这一趟打了 ${stints} 次短工还是不够，只能先回${home.name}。${way}。`
        + `这一趟去过 ${visited} 个地方。\n先在家待 ${this.cfg.restDays} 天。`;
    } else if (reason === 'called') {
      text = `他开口叫她回来，这一趟就收在这儿。${way}。这一趟去过 ${visited} 个地方。`
        + `\n在家歇 ${this.cfg.restDays} 天。`;
    } else {
      text = `这一趟到头了，是她自己待够了。${way}。这一趟去过 ${visited} 个地方。`
        + `\n在家歇 ${this.cfg.restDays} 天再动。`;
    }

    await this.push(
      'journey.home',
      `home-${now.getTime().toString(36)}`,
      text + (this.cfg.withUser ? `\n${withUserTogetherNote(true)}` : withUserTogetherNote(false)),
      'flush',
    );
  }



  /**
   * 「打算走了」—— 只是说一声，今天不动身。（2026-11-15）
   *
   * 用户来信：她刚说完「大连才第三天，我还没待够」，后台同一分钟就把车票买了。
   * 原来的流程是「掷中 → 立刻 `moveOn` → 推 `journey.depart`」，两件事在同一拍里做完，
   * 她连一句话都插不进去。现在拆成两拍：今天说，明天走。
   *
   * 中间那一晚就是她的余地 —— 想留就 `journey_stay`，不想留就什么都不用做。
   * 目的地在这一刻算好存进 state：隔一夜再挑，会出现「昨天说秦皇岛、今天去了锦州」，
   * 而那句「打算去秦皇岛」是她说出口的，不能说变就变。
   *
   * **只挡「去下一站」，不挡回家**：回家是「这趟结束了」，不是「换座城接着玩」。
   * 而且周数到期、他叫回、钱见底那几条都在待够之前，各自有各自的语气。
   */
  private async announceDepart(now: Date, here: City): Promise<void> {
    // 单 41：还在等用户选回家方式，或默认由鱼自主决定时，绝不写随机公告位。
    if (this.currentReturnChoice() || resolveDepartMode(this.cfg) === 'pet_decide') return;
    const picked = this.pickNextLeg(here);
    if (!picked) {
      /*
       * 挑不出下一站：留在原地，明天再判。
       * 这里**不能当成已经宣布** —— 宣布了却没有目的地，明天那一拍会拿一座不存在的城去 moveOn。
       */
      this.log?.info('待够了，但眼下挑不出下一站，今天留在原地。');
      return;
    }
    /* 单 25：不宣布超出当前旅费档位的下一站（钱不够就先不预告，明天再看）。 */
    if (!this.lifeTravelGateCheck('announce').ok) return;
    if (this.travelWillingLeft() !== null) {
      const wc = this.travelWillingCheck({
        legs: this.travelWillingLegs(here, picked.city, picked.km, true),
        days: STAY_DAYS_MIN,
        to: picked.city,
        kind: 'announce',
      });
      if (!wc.ok) {
        this.log?.info(`待够了，但当前旅费档位（${wc.tier}，下限 ${wc.floor} 元）不适合宣布去${picked.city.name}（约需 ${wc.need} 元、手上 ${wc.left} 元），今天不预告。`);
        return;
      }
    }
    const local = localMoment(now, here.tz);
    const waitKey = `${local.dateKey}|${this.effectiveStayDays(now)}`;
    this.st = {
      ...this.st,
      announceDepartOn: local.dateKey,
      announceCityId: picked.city.id,
      announceModeId: null,
      announceModeWord: null,
      announceReturn: false,
      returnReason: null,
      eveningStayCheckedKey: waitKey,
    };
    this.persist();
    await this.push(
      'journey.departing',
      `depart-plan-${local.dateKey}-${picked.city.id}`,
      `打算走了。${here.name}待够了，下一站${picked.city.name}，直线约 ${picked.km} 公里，明天早上动身。`
      + '\n（还没上车。她要是不想走，说一声就留下 —— 不说的话，明天这个点照原计划走。）',
      'flush',
    );
    this.log?.info(`打算明天从${here.name}去${picked.city.name}，先等一晚。`);
  }

  /** 等你模式下：即使触发回家，也先给一晚缓冲预告，次日 08:00 后再走 `goHome`。 */
  private async announceReturnHome(now: Date, here: City, reason: HomeReason): Promise<void> {
    // 返程预告也得报本趟的目的地：搬家北京后预告的仍是「回兰州」。
    const home = this.activeReturnHome();
    const local = localMoment(now, here.tz);
    const waitKey = `${local.dateKey}|${this.effectiveStayDays(now)}`;
    this.st = {
      ...this.st,
      announceDepartOn: local.dateKey,
      announceCityId: home.id,
      announceModeId: null,
      announceModeWord: null,
      announceReturn: true,
      returnReason: reason,
      eveningStayCheckedKey: waitKey,
    };
    this.persist();
    const reasonNote = reason === 'limit'
      ? `这一趟有效陪伴也到 ${this.cfg.maxTripWeeks} 周上限了，打算明天早上往${home.name}回。`
      : `${here.name}也待得差不多了，打算明天早上动身回${home.name}。`;
    const altAction = reason === 'limit'
      ? ''
      : '；要改去别处也可用 `journey_go_to`';
    await this.push(
      'journey.departing',
      `depart-return-${local.dateKey}-${here.id}`,
      `${reasonNote}\n（还没买票上车。如果还想多逛一天，用 \`journey_stay\` 说一声就能留下${altAction}。）`,
      'flush',
    );
    this.log?.info(`等你模式下预告明天从${here.name}回${home.name}（原因：${reason}）。`);
  }

  private async stayOneMoreDay(reason: string): Promise<string> {
    const why = reason.trim();
    if (!why) return '（想再待一天，但得说清为什么 —— 一句话就行。）';
    if (!this.st.announceDepartOn) {
      return '（眼下没有等着走的那一趟，不用撤。）';
    }
    const now = this.worldNow();
    const here = this.cityOrNull(this.st.hereId);
    const where = here?.name ?? '这儿';
    const local = here ? localMoment(now, here.tz) : null;
    const waitKey = local ? `${local.dateKey}|${this.effectiveStayDays(now)}` : this.st.eveningStayCheckedKey ?? null;
    const wasReturn = Boolean(this.st.announceReturn);
    const destName = wasReturn
      ? this.activeReturnHome().name
      : this.st.announceCityId
        ? this.cityName(this.st.announceCityId)
        : '下一站';
    this.st = {
      ...this.st,
      announceDepartOn: null,
      announceCityId: null,
      announceModeId: null,
      announceModeWord: null,
      announceReturn: false,
      eveningStayCheckedKey: waitKey,
      ...(wasReturn ? { returnReason: null } : {}),
    };
    this.persist();
    const msgLead = wasReturn
      ? `明天回${destName}的那趟先撤了，在${where}再待一天。`
      : `那一趟撤了：不去${destName}了，在${where}再待一天。`;
    await this.push(
      'journey.stay',
      `stay-${now.getTime().toString(36)}`,
      `${msgLead}`
      + `\n自己的说法：${why}`
      + '\n（明天会再看一眼情况 —— 到时候可能还是走。）',
      'debounce',
    );
    return wasReturn
      ? `明天回${destName}的安排先撤了，在${where}再多待一阵。`
      : `那一趟撤了，在${where}再待一天。明天早上再定走不走。`;
  }


  /**
   * 刚接下一条约 —— **今天重新给一次决策机会**（2026-11-20，Mr.Q 报的）。
   *
   * ## 报的是什么
   *
   * 「她说约好了逛完早上的景点马上动身，可是行程还是没改。」
   * 截图里两句话同时成立：消息说「把这边山上剩的半截走完就动身」，
   * 「接下来」那栏还是这座城市的一整天 —— 大盘鸡、戈壁滩、滑沙。
   *
   * ## 根因：「一天判一次」的闸管不住外部事件，代价却全由那个闸付
   *
   * 「今天走不走」只在当地 8–9 点判一次，判过就把 `decidedOn` 记成今天
   * （`stayTick` 那个 gate）。她上午十点接了约，`pledge` 确实写进了状态，
   * 但**今天已经没有第二个决策点**：`here.id !== pledgeStop` 那一支
   * 要等明天早上八点才会被读到。中间这十几个小时她照原计划逛完全天，
   * 而台词是模型读着 `pledge` 现说的 —— 于是「说了要走」和「没走」同时成立。
   *
   * 邀约是**外部事件**，不该等下一次日切。接了就重开今天这一拍，
   * 下一轮巡检（60 秒内）自然读到 pledge、走 `moveOn` 动身。
   *
   * ## 三种不用重开的
   *
   * - **今天还没判过**（当地 8 点前）：八点那一拍自己会读到 pledge，什么都不用做。
   * - **太晚**（21 点后）：`depart` 本来就有 7–21 这个窗口，`moveOn` 却没有 ——
   *   不在这儿挡，22 点接一条约，下一拍她就半夜买票走人。
   * - **在睡 / 已经在这座城**：睡着不做决定（和 `stayTick` 那条同一个理由）；
   *   已经在目的地就没什么可动身的，重开只是白判一次。
   *
   * @returns 三态，回执要按这个说实话 —— 说错就是这句话本身变成了新的假话：
   *   - `reopened`：重开了，下一拍就走（钱、路仍可能拦下）
   *   - `at-hour`：今天的决策点还没到（当地 8 点前），那一拍自己会读到
   *   - `later`：太晚、在睡、或者本来就在那座城 —— 今天不安排动身
   */
  private reopenTodayDecision(now: Date): 'reopened' | 'at-hour' | 'here' | 'later' {
    if (this.st.phase !== 'staying') return 'later';
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return 'later';
    /* 约定的下一站就是脚下这座城（或在见面城干等、尚未看见同伴）—— 本来就在，不用赶车。 */
    const pledge = this.activePledge(now);
    if (pledge && (this.pledgeStop(pledge) === here.id
      || (pledge.meetCityId && !pledge.arrivedAt && pledge.meetArrivedAt && !pledge.meetSeenAt && here.id === pledge.meetCityId))) {
      return 'here';
    }
    const moment = localMoment(now, here.tz);
    /*
     * 21 点之后不重开。`depart` 本身有 7–21 这个窗口，`moveOn` 却没有 ——
     * 不在这儿挡，22 点接一条约，下一拍她就半夜买票走人了。
     */
    if (moment.decimal >= 21) return 'later';
    const nowMs = this.realNow().getTime();
    if (this.asleepUntil() > nowMs || this.lifeBusyUntilMs() > nowMs) return 'later';
    /*
     * 今天的决策点还没到（当地八点前）：不用清，那一拍自己会读到 pledge。
     * **但也不能说「今天不动身」** —— 那是另一句错话。
     */
    if (moment.decimal < DECIDE_HOUR) return 'at-hour';
    /* 八点已过且今天还没判过：下一拍会立刻进决策并动身，语义等同 reopened。 */
    if (this.st.decidedOn !== moment.dateKey) return 'reopened';

    this.st = { ...this.st, decidedOn: null };
    this.persist();
    this.log?.info('接下约定，今天重新判一次走不走 —— 不等明天早上八点。');
    return 'reopened';
  }


  /** 去下一站。和 depart 的区别：不出家门，直接从当前城市走。 */
  private async moveOn(
    now: Date,
    from: City,
    /**
     * `toward` 是往家走；`afterPledge` 是**约定的天数满了、该走了**。
     *
     * 后者要把那份约定传进来，只为一件事：**出发那句话得说对**。
     * 原来是先清状态再调用，于是「跟小满说好的三天到了」被写成
     * 「在这儿待够了，动身」—— 那是她自己想换地方的语气，两件事听起来不一样。
     */
    opts: { toward?: City; afterPledge?: Pledge; to?: City; mode?: TravelMode; modeWord?: string } = {},
  ): Promise<void> {
    // 回程方向、离家距离都认本趟冻结的家，不认途中搬去的新家。
    const home = this.activeReturnHome();
    // 先记「这一城逛完没有」，再决定下一步去哪 —— 顺序反了，记的就是下一城的账。
    this.markVisitDepth(from, now);
    const target = opts.toward ?? null;
    const fulfilled = opts.afterPledge ?? null;
    /*
     * 手上有没有一份答应了要去的地方。
     *
     * **回程时不看它** —— 他开口叫她回来，那比一个约定重要（`beginReturn` 里
     * 也会把约定清掉，这里是第二道）。约定已经待满时也不看：那是要走，不是要去。
     */
    const pledge = fulfilled || target ? null : this.activePledge(now);
    if (pledge && !opts.to && this.pendingInviteNoticeIds.has(pledge.inviteId)) return;
    if (pledge?.autoPaused && !opts.to && !pledge.arrivedAt && !this.recheckPausedPledge(now, pledge)) return;
    let to: City | null = opts.to ?? null;
    let km = to ? Math.round(distanceKm(from, to)) : 0;
    const pledgeStopId = pledge ? this.pledgeStop(pledge) : '';
    if (!to && pledge && pledgeStopId !== from.id) {
      const dest = cityById(pledgeStopId);
      if (dest && canTravel(from, dest)) {
        to = dest;
        km = Math.round(distanceKm(from, dest));
      } else {
        /*
         * 答应了却到不了 —— 这是最该被说出来的一种失败。
         * 静默清掉，她下一步就会自己挑一个地方走，而用户记得她「说好了要去拉萨」。
         */
        this.dropPledge(now, `${dest?.name ?? pledgeStopId}从这儿去不了，跟${this.whoOfPledge(pledge)}说好的那趟只能算了。`);
      }
    }
    if (!to) {
      const picked = pickDestination({
        from,
        visited: this.st.everVisited,
        wishes: this.st.wishes,
        // 回家路上，方向由「家在哪」决定，不是上一段的惯性。
        heading: target ? bearingDeg(from, target) : this.st.heading,
        // 「再来一次」的两个理由：这一个月的节，和上回没逛完。
        unfinishedIds: this.st.unfinished,
        festivalIds: festivalCities(Number(localMoment(this.worldNow(), from.tz).dateKey.slice(5, 7))),
        lastKm: this.st.lastKm,
        home,
        toward: target ?? undefined,
        // 钱只够走近处时，连「离家更近但隔着半个中国」的候选都不该出现。
        /*
         * **回家路上不受这条管。**
         *
         * 2026-11-05 抓到的死锁：钱花光 + 人在曼谷 + `returning`。`purseRangeKm` 在
         * 「空了」时返回 `LOW_KM`（两百公里），于是朝家找下一站**一个候选都没有**，
         * 而 `returning` 又让每天早上的决策直接走回程分支 —— 她就地躺平，
         * 一躺一百四十多天：账从 6000 花到 38000，一步没动，所有工具还都以
         * 「正在往回走」拒掉。回家是这一趟的收尾，不该被「还剩多少钱」卡住。
         */
        maxKm: this.st.returning
          ? undefined
          : this.nearOnly() ? Math.min(LOW_KM, this.purseRangeKm()) : this.purseRangeKm(),
        styleTags: this.readLifeStyleTags(),
      });
      if (!picked) {
        /*
         * 选不出地方 —— 但**别急着传送**。
         *
         * 2026-11-03 查出来的：钱只够两百块的时候，可走的范围算出来只有两百多公里，
         * 附近一座城都选不到，于是这里兜底直接把她放回家 —— 用户看到的是瞬移。
         *
         * 现在只在「真的没有路」时才兜底：canTravel 为假，说明她困在
         * 孤岛或城市表覆盖不到的地方，除了算一趟到家没别的办法。
         * 有路但走不动的（钱不够），就留在原地 —— 明天还能再试，或者去打工挣。
         */
        if (target && !canTravel(from, target)) {
          // 兜底到家也是回程的一种，得把「当初为什么回」传下去 ——
          // 否则走到家那一刻只会按「待够了」记（见判据：无路兜底透传）。
          await this.settleHome(now, from, this.st.returnReason ?? 'done', distanceKm(from, target));
        }
        return;
      }
      to = picked.city;
      km = picked.km;
    }
    /*
     * 单 25：普通换城/赴约前做旅费意愿判定。
     * **回落 / `returning` / `toward home` 一律豁免** —— 不能把她困在外面回不了家。
     */
    const willExempt = Boolean(target) || this.st.returning || to.id === home.id;
    /* 单 43：自有资金出游硬门槛，只拦新出发/换城，返程同上豁免。 */
    if (!willExempt && !this.lifeTravelGateCheck('move_on').ok) {
      this.log?.info(`自有资金未到出游门槛，换下一站先不走，留在${from.name}。`);
      return;
    }
    if (!willExempt && this.travelWillingLeft() !== null) {
      const wc = this.travelWillingCheck({
        legs: this.travelWillingLegs(from, to, km, true),
        days: pledge?.days ?? STAY_DAYS_MIN,
        to,
        kind: 'move_on',
        modeId: opts.mode?.id,
      });
      if (!wc.ok) {
        if (pledge) {
          this.dropPledge(now, `去${to.name}那趟旅费不够（${wc.reason}），跟${this.whoOfPledge(pledge)}说好的那趟只能算了。`);
        } else {
          this.log?.info(`换下一站不达标，先留在${from.name}（${wc.reason}）`);
        }
        return;
      }
    }
    const willingNoFly = !willExempt && typeof this.travelWillingNoFly === 'function' && this.travelWillingNoFly();
    // 他点名了怎么去就用那个；约定里点过也照它；都没说才照旧掷骰子。
    const mode = opts.mode
      ?? this.pledgedMode(target ? null : (pledge ?? this.pledgeFor(to)), from, to, km)
      ?? pickMode(from, to, km, Math.random, this.isTight(), this.noFly() || willingNoFly, this.affordMode(km, 0.5, from.country !== to.country, { from, to }), !this.effectiveHasLicense(), this.effectiveLifeEnergy());
    if (mode && mode.id === 'plane' && (willingNoFly || this.noFly()) && !willExempt) {
      if (pledge) {
        this.dropPledge(now, `去${to.name}那趟当前旅费档位不坐飞机，跟${this.whoOfPledge(pledge)}说好的那趟只能算了。`);
      } else {
        this.log?.info(`当前旅费档位不坐飞机，去${to.name}这一趟先不走。`);
      }
      return;
    }
    if (!mode) {
      /*
       * 买不起票 ≠ 没有路。但如果这一趟是**为了赴约**，那就不能一直卡在原地：
       * 明天、后天都会重试，而约定只有三天。到点还是没走成，就该说清楚。
       */
      if (pledge) {
        this.dropPledge(now, `去${to.name}的票买不起，跟${this.whoOfPledge(pledge)}说好的那趟只能算了。`);
        return;
      }
      // 同上面那条：买不起票不等于没有路。只有真的没路才传送回家。
      if (target && !canTravel(from, target)) {
        // 同上：没票又没路可走时兜底，回程原因不能在这里丢掉。
        await this.settleHome(now, from, this.st.returnReason ?? 'done', distanceKm(from, target));
        return;
      }
      /*
       * 回程买不起票 —— **就地打一天工，明天再走。**（2026-11-15）
       *
       * Mr.Q 定：「钱不够你坐大巴也行，打工也行，瞬移也太出戏了。」
       *
       * 不打工会死锁：`returning` 每天早上重试一次、每天再失败一次，
       * 钱一分不涨，人就钉在这座城里一直「准备回家」——
       * 2026-11-05 那次曼谷死锁是同一个形状，只是当时坏在选城上。
       * 打工是这条路唯一能自己走出去的口子。
       */
      if (this.st.returning && this.st.workStints < MAX_WORK_STINTS) {
        await this.startWork(now, from);
      }
      return;
    }
    const grade = this.pickSeatFor(mode.id, km, this.legCrossBorder({ fromId: from.id, toId: to.id } as Journey), opts.modeWord ?? '', { from, to });

    let nextCar = this.st.car;
    if (mode.id !== 'car' && nextCar?.camper) {
      await this.returnRvIfExternal(from, now, `改乘${mode.name}离开${from.name}前归还房车`);
      nextCar = null;
    }

    const isCamper = mode.id === 'car' && grade?.id === 'campervan';
    let externalRv: import('./rv-bridge.ts').RvBookData | null = null;
    if (isCamper && !nextCar) {
      const rv = await this.tryRentRvExternal({
        pickupCity: from,
        returnCity: to,
        days: 5,
        worldNow: now,
        note: `从${from.name}房车自驾前往${to.name}，预计租期 5 天`,
      });
      if (rv.outcome === 'booked') externalRv = rv.data;
    }

    const buyGrade = externalRv && grade ? { ...grade, mult: 1 } : grade;
    // 单 41 复核：回滚基点必须在 buyTicket / 租车 addSpent 之前捕获，含本次 spent 与 car。
    const purchaseState = this.st;
    const purchasePlan = this.plan;
    const leg = this.buyTicket(buildJourney({ from, to, mode, km, at: now, speed: this.speedNow(), grade: buyGrade }));

    if (mode.id === 'car') {
      if (!nextCar) {
        // 单 41 退修：本腿新租标记（local/内置/外部都算），撤改只释放本腿新租、保留既有车。
        Object.assign(leg, { carRentedHere: true });
        const fuel: 'oil' | 'ev' = Math.random() < 0.4 ? 'ev' : 'oil';
        if (externalRv) {
          nextCar = {
            fuel,
            days: externalRv.days,
            km: 0,
            tier: 'camper',
            camper: true,
            rentalId: externalRv.rentalId,
            rentalSource: 'fish-ride',
            ...(externalRv.plate ? { plate: externalRv.plate } : {}),
            dailyRate: externalRv.dailyRate,
            rentalTotal: externalRv.total,
            pickupCityId: from.id,
            returnCityId: to.id,
          };
        } else {
          if (this.cfg.moneyEnabled) {
            const carId = transportCarId(leg.id);
            const carRef = this.addSpent(600, '租车', { pendingId: carId, deferTicket: true });
            if (carRef) this.deferredTransportTickets.push({ id: carId, amount: 600, note: '租车' });
            Object.assign(leg, {
              ...(carRef ? { carSpendPendingId: carId, origCarStatus: 'pending' } : {}),
              carFare: 600,
            });
          }
          nextCar = {
            fuel,
            days: isCamper ? 5 : 3,
            km: 0,
            ...(isCamper ? { tier: 'camper' as const, camper: true, rentalSource: 'builtin' as const } : {}),
          };
        }
      } else if (isCamper && !nextCar.camper) {
        nextCar = { ...nextCar, camper: true };
      }
    }

    if (this.st.phase === 'staying') (this as any).finalizeLodgingOnLeave?.(now, from);
    this.st = {
      ...this.st,
      phase: 'traveling',
      pendingReturnChoice: null,
      leg,
      ask: null,
      car: nextCar,
      tripVisited: this.st.tripVisited.includes(to.id) ? this.st.tripVisited : [...this.st.tripVisited, to.id],      lastBeatKey: null, sentBeatKeys: [],
      roadMarks: [],
      stayDateKey: null,
      stayStartedAt: null,
      decidedOn: null,
      // 人都离开这座城了，昨天宣布的那一趟自然作废。
      announceDepartOn: null,
      announceCityId: null,
      announceModeId: null,
      announceModeWord: null,
      announceReturn: false,
      spotDaysConsumed: 0,
      coreSpotDayKey: null,
      // 赴约那一趟**真的走了**，约定才结掉。买不起票那种情况留在 `st.pledge` 里，
      // 明天接着试 —— 她答应了的事，不该因为今天没钱就悄悄消失。
      ...(fulfilled ? { pledge: null } : {}),
      eveningStayCheckedKey: null,
    };
    this.awayReviewMs = 0;
    this.pendingReviewDateKey = null;
    this.pendingBackfillPhoto = null;
    this.plan = null;
    if (!this.persistPurchase(purchaseState, purchasePlan)) return;
    void this.syncHubJourneyProfile(true);

    await this.push(
      'journey.depart',
      `depart-${leg.id}`,
      // 回程和普通换城市的语气不一样：一个是「想再走走」，一个是「往回走了」。
      // 赴约又是第三种：这一趟不是为了玩，是为了**去碰那个人**。
      // 待满之后走，是第四种：约定走完了，不是「待腻了」。
      (target
        ? `${from.name}当地 ${fmtHour(localMoment(now, from.tz).decimal)}，往${home.name}的方向走。`
          + `下一站${to.name}，${mode.name}，${leg.km} 公里，${humanHours(leg.durationWorldHours)}。`
          + `\n离家还有 ${Math.round(distanceKm(to, home))} 公里。`
        : fulfilled
          /*
           * 散伙那句已经由 `journey.part` 单独说过了（2026-11-12），
           * 这里只交代「上车」。原来两边都写「跟某某说好的 3 天到了」，
           * 同一件事在一个下午说两遍，听起来像系统在提醒她。
           */
          ? `${from.name}当地 ${fmtHour(localMoment(now, from.tz).decimal)}，散了之后动身。`
            + `去${to.name}，${mode.name}，${leg.km} 公里，`
            + `${humanHours(leg.durationWorldHours)}。`
          : pledge && to.id === pledgeStopId
            /*
             * 赴约有两种走法，说法不一样（2026-11-07）：
             * 往见面城是「去碰头」，从见面城出发是「一起走」。混成一句，
             * 她到了成都还在说「我正往稻城去」，用户看着就是一句话对不上。
             */
            ? (pledge.meetCityId && !pledge.meetArrivedAt
              ? `${from.name}当地 ${fmtHour(localMoment(now, from.tz).decimal)}，动身去${to.name} —— `
                + `跟${this.whoOfPledge(pledge)}约在那儿碰头。${mode.name}，${leg.km} 公里，`
                + `${humanHours(leg.durationWorldHours)}。`
                + `\n碰上了再一起去${this.cityName(pledge.cityId)}。`
              : pledge.meetCityId
                ? `${from.name}当地 ${fmtHour(localMoment(now, from.tz).decimal)}，`
                  + `跟${this.whoOfPledge(pledge)}一起出发去${to.name}。${mode.name}，${leg.km} 公里，`
                  + `${humanHours(leg.durationWorldHours)}。`
                  + `\n到了在那儿待 ${pledge.days} 天。`
                : `${from.name}当地 ${fmtHour(localMoment(now, from.tz).decimal)}，动身去${to.name} —— `
                  + `跟${this.whoOfPledge(pledge)}说好的那趟。${mode.name}，${leg.km} 公里，`
                  + `${humanHours(leg.durationWorldHours)}。`
                  + `\n到了在那儿待 ${pledge.days} 天。`)
            : `${from.name}当地 ${fmtHour(localMoment(now, from.tz).decimal)}，在这儿待够了，动身。`
              + `去${to.name}，${mode.name}，${leg.km} 公里，${humanHours(leg.durationWorldHours)}。`)
      + (this.cfg.withUser
          ? `\n这一趟是他跟你一块出发（叙事同行，聊天和日记里自然说「我们」）。\n${withUserTogetherNote(true)}`
          : withUserTogetherNote(false)),
      'flush',
    );
  }


  /* ---------------- 输出 ---------------- */

  /**
   * 推一条事件。`blobs` 是随事件走的附件（照片），字节由宿主落进 `data/media/`，
   * 事件里只留 `log:` 句柄 —— 返回的信封里能拿到句柄。
   *
   * ## 同一个 senderKey 只推一次（2026-11-14）
   *
   * 起因是 144 天 money 长跑挂了一条不变量：
   * `part-0000000000000007-2027-01-21T06:55:00.000Z` 推了两次。
   *
   * 根因在「约定到期该散伙」那条路：天数满了 → 推一句「各走各的」→ 进 `moveOn`，
   * 而 `moveOn` 买不起票会**原地返回、不清约定**（设计如此，明天接着试）。
   * 于是下一个 tick 又落进同一分支，同一句话再推一遍。
   *
   * **重放的代价比少说一句大得多**：她会把这个源判定成「会重放旧事件的东西」，
   * 然后开始忽略它 —— 一次重复，等于后面所有事件的可信度打折。
   *
   * 为什么放在 `push` 这一层而不是那条分支里：key 的语义本来就是「这件事的身份」，
   * 同一个 key 推两次在任何分支上都是 bug，不是那一处的特殊情况。
   *
   * 内存集合够用：重启后 `pledge` 已经落盘结清，不会重新走到那里。
   * 真需要跨重启去重时再落盘 —— 现在加上只会让 state 多一份要维护的东西。
   */
  async push(
    type: string,
    senderKey: string,
    text: string,
    trigger: TriggerMode,
    blobs?: BlobInput[],
    opts?: { dedupe?: boolean; tags?: EventTag[]; deferredRender?: () => string | null; skipTogether?: boolean },
  ): Promise<EventEnvelope | null> {
    const host = this.host;
    if (!host) return null;
    // shortcut: skipTogether 的事件只走搭车队列（没 Key、睡着时直接推会白烧一次），没有 pushDeferred 的老宿主就不投。
    if (opts?.skipTogether && typeof host.pushDeferred !== 'function') return null;
    if (opts?.dedupe !== false) {
      if (this.pushedKeys.has(senderKey)) {
        this.log?.info(`跳过重复事件：${type} ${senderKey}`);
        return null;
      }
      this.pushedKeys.add(senderKey);
    }
    if (opts?.deferredRender && typeof host.pushDeferred === 'function' && (opts.skipTogether || host.pushDeferred.length > 0) && !(blobs && blobs.length)) {
      const renderFn = opts.deferredRender;
      host.pushDeferred({
        type,
        senderKey,
        ...(opts.tags?.length ? { tags: opts.tags } : {}),
        render: () => {
          const out = renderFn();
          if (!out) return null;
          if (opts.skipTogether) return { text: out };
          const together = withUserTogetherNote(Boolean(this.cfg.withUser));
          return { text: together && !out.includes('我们在一块儿') ? `${out}\n${together}` : out };
        },
      }, { trigger });
      return null;
    }
    const rawFinalText = opts?.deferredRender ? opts.deferredRender() : text;
    if (!rawFinalText) return null;
    const together = withUserTogetherNote(Boolean(this.cfg.withUser));
    const finalText = together && !rawFinalText.includes('我们在一块儿')
      ? `${rawFinalText}\n${together}`
      : rawFinalText;
    return await host.pushEvent({
      type,
      source: this.id,
      senderKey,
      // 事件时间戳用真实时刻：宿主用它排序和补投，跟世界时间不是一条轴。
      ts: this.realNow().toISOString(),
      text: finalText,
      ...(opts?.tags?.length ? { tags: opts.tags } : {}),
      ...(blobs && blobs.length ? { blobs } : {}),
    }, { trigger });
  }


  /** 单 41 返修：购票/租车落盘失败时回滚内存，保证「零票零脏状态」。 */
  private persistPurchase(oldState: TripState, oldPlan?: unknown): boolean {
    // 到位了：这次 persist 才允许把稳定票文件真正写出来。
    this.suppressDeferredFlush = false;
    if (this.persist()) return true;
    // 回滚基点必须在 buyTicket / 租车 addSpent 之前捕获，否则 spent 增量会残留。
    this.st = oldState;
    if (oldPlan !== undefined) this.plan = oldPlan as typeof this.plan;
    this.deferredTransportTickets = [];
    this.suppressDeferredFlush = false;
    this.log?.warn('购票状态没能落盘，已回滚内存，没有写出任何交通票。');
    return false;
  }

  private persist(): boolean {
    if ((this as any)._suppressPersist) return true;
    const err = this.store.save(this.st);
    if (err) {
      /*
       * 单 37 返修：存盘失败时绝不写公开投影/记忆/后续状态投影 —— 成功前保持旧文件与旧内存一致。
       * 调用方负责恢复内存对象（这一步没法替它决定）。
       */
      this.log?.warn(err);
      // 单 41 返修：状态没落盘就绝不写交通票，丢弃本轮待投递队列（调用方负责回滚内存）。
      this.deferredTransportTickets = [];
      return false;
    }
    /*
     * 记忆单独一份文件。
     *
     * 挂在 persist 后面而不是另设定时器：状态变了记忆才可能变，
     * 两个写点分开就会有一段「记忆落后于状态」的窗口 —— 那段时间换机器，丢的就是这几天。
     */
    const bad = this.travelMemory.save({
      everVisited: this.st.everVisited,
      wishes: this.st.wishes,
      spent: this.st.spent,
      earned: this.st.earned,
      // 伙伴记忆和上面几样同源：少传这一项，`save` 就会沿用文件里那份（它自己兜着）。
      pets: this.st.pets,
      taste: this.st.taste,
    });
    if (bad) this.log?.warn(bad);
    // 公开快照跟着一起写。三个写点同一个出口，才不会出现「快照落后于状态」的窗口。
    this.writePublic();
    /*
     * 单 41 返修：状态（含 leg / paidVia / spent / 稳定 ID）落盘成功后才写交通票文件。
     * 崩溃在「save 之后、写票之前」时，重启巡检按同一稳定 ID 幂等补投（见 ensureTransportTickets）。
     */
    if (!this.suppressDeferredFlush) {
      const pending = this.deferredTransportTickets;
      this.deferredTransportTickets = [];
      // 单 41 退修：交通票走能回分账终态的 life-pending 渠道（旧 life-spend 仅兼容存量）。
      for (const t of pending) {
        writeTransportBuyTicket(this.opts.dataDir, t.id, t.amount, t.note, this.realNow().toISOString());
      }
    }
    return true;
  }


  private prefsFile(): string {
    return join(this.opts.dataDir, 'journey-prefs.json');
  }

  private savePayFromLifePref(val: boolean): void {
    const file = this.prefsFile();
    const tmp = `${file}.tmp-${process.pid}`;
    try {
      mkdirSync(this.opts.dataDir, { recursive: true });
      writeFileSync(tmp, JSON.stringify({ payFromLife: val, updatedAt: this.realNow().toISOString() }, null, 2));
      renameSync(tmp, file);
    } catch (e) {
      this.log?.warn(`保存旅费偏好失败：${e instanceof Error ? e.message : String(e)}`);
      try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
    }
  }

  private syncPayFromLifePref(): void {
    const rawVal = this.cfg.payFromLife as unknown;
    // 宿主显式传入布尔值（false 或 true）时一律尊重宿主配置，绝不在冷启动把显式关闭的 false 覆写回 true。
    if (typeof rawVal === 'boolean') {
      this.savePayFromLifePref(rawVal);
      return;
    }
    // 仅当配置缺键（undefined）时，沿用 journey-prefs.json 中记录的历史偏好。
    try {
      if (existsSync(this.prefsFile())) {
        const saved = JSON.parse(readFileSync(this.prefsFile(), 'utf8')) as { payFromLife?: unknown };
        if (typeof saved?.payFromLife === 'boolean') {
          this.cfg.payFromLife = saved.payFromLife;
          this.opts.persist?.({ payFromLife: saved.payFromLife });
          if (saved.payFromLife) {
            this.log?.info('沿用你之前选好的「旅行花她的钱」设置（开启）。');
          }
          return;
        }
      }
    } catch { /* ignore broken prefs file */ }
    this.cfg.payFromLife = false;
    this.savePayFromLifePref(false);
  }

  private warnIfPayFromLifeBlocked(): void {
    if (!this.cfg.moneyEnabled && this.cfg.payFromLife && this.lifeAllowance() !== null) {
      if (!this.moneyDisabledWarned) {
        this.moneyDisabledWarned = true;
        this.log?.warn('已开启「旅行花她的钱」，但「记花销」当前为关闭状态，所以预算上限与模拟鱼生扣款尚未生效；如需按余额约束并扣费，请在设置中同时打开「记花销」。');
      }
    } else if (this.cfg.moneyEnabled) {
      this.moneyDisabledWarned = false;
    }
  }

  private localClock(at: Date, city: City): string {
    const m = localMoment(at, city.tz);
    return `${m.dateKey} ${fmtHour(m.decimal)}`;
  }


  /* ---------------- 工具 ---------------- */

  tools(): ToolDef[] {
    const declOf = (name: string) => {
      const hit = TOOL_DECLS.find((d) => d.name === name);
      if (!hit) throw new Error(`TOOL_DECLS missing tool: ${name}`);
      return hit;
    };
    const make = (
      name: string,
      handler: ToolDef['handler'],
      extra?: Partial<Omit<ToolDef, 'name' | 'description' | 'parameters' | 'tags' | 'handler'>>,
    ): ToolDef => {
      const d = declOf(name);
      return {
        name: d.name,
        description: d.description,
        parameters: d.parameters,
        tags: [...d.tags],
        ...extra,
        handler,
      };
    };
    return [
      make('journey_now', async () => ({ text: this.nowSummary() })),
      make('journey_diary_write', async (args) => {
        const a = (args ?? {}) as { body?: string; dateKey?: string };
        return this.writeDiary(a.body ?? '', a.dateKey);
      }),
      make('journey_diary_read', async (args) => {
        const a = (args ?? {}) as { days?: number; month?: string; dateKey?: string };
        const one = String(a.dateKey ?? '').trim();
        if (one) {
          const e = this.diary.read(one.slice(0, 10));
          if (!e) return { text: `日记里没有 ${one.slice(0, 10)} 这天。` };
          return { text: `${e.dateKey} · ${e.cityName}\n${e.body}` };
        }
        const mon = String(a.month ?? '').trim();
        if (mon) {
          const list = this.diary.month(mon.slice(0, 7));
          if (!list.length) return { text: `${mon.slice(0, 7)} 这个月没有日记。` };
          return {
            text: `${mon.slice(0, 7)} 共 ${list.length} 天：\n`
              + list.map((e) => `${e.dateKey} · ${e.cityName} · ${gist(e.body)}`).join('\n')
              + '\n（要看某一天的全文，用 dateKey 取。）',
          };
        }
        const days = Number(a.days ?? 7);
        const entries = this.diary.recent(Math.max(1, Math.min(60, days)));
        if (!entries.length) return { text: '日记还是空的，一天都还没写。' };
        return {
          text: entries
            .map((e) => `${e.dateKey} · ${e.cityName}\n${e.body}`)
            .join('\n\n---\n\n')
            + (this.diary.count() > entries.length
              ? `\n\n（这里只是最近 ${entries.length} 天，一共写了 ${this.diary.count()} 天。更早的按月看：month=YYYY-MM。）`
              : ''),
        };
      }),
      make('journey_stats', async (args) => {
        const a = (args ?? {}) as { scope?: string; period?: string; month?: string; year?: string };
        const scope = String(a.scope ?? 'summary').trim().toLowerCase();
        if (scope === 'monthly') return await this.writeMonthlyReport(String(a.period ?? a.month ?? ''));
        if (scope === 'yearly') return this.writeYearlyReport(String(a.period ?? a.year ?? ''));
        return { text: this.statsSummary() };
      }),
      make('journey_draw_to', async (args) => {
        const a = (args ?? {}) as { city?: string; why?: string };
        return this.addWish(a.city ?? '', a.why);
      }),
      make('journey_return_home', async (args) => {
        const a = (args ?? {}) as { mode?: string; reason?: string };
        const rawMode = typeof a.mode === 'string' ? a.mode.trim().toLowerCase() : '';
        if (rawMode && rawMode !== 'travel' && rawMode !== 'instant') {
          return {
            text: `\`mode\` 只能填 \`travel\`（真实在途走回程）或 \`instant\`（立刻飞回一步到家），不能填「${a.mode}」。`,
            isError: true,
          };
        }
        const rawReason = typeof a.reason === 'string' ? a.reason.trim().toLowerCase() : '';
        if (rawReason && rawReason !== 'done' && rawReason !== 'called') {
          return {
            text: `\`reason\` 只能填 \`done\`（自己决定回家）或 \`called\`（他开口叫回），不能填「${a.reason}」。`,
            isError: true,
          };
        }
        const r = await this.beginReturn(this.worldNow(), {
          ...(rawMode ? { mode: rawMode as 'travel' | 'instant' } : {}),
          ...(rawReason ? { reason: rawReason as 'done' | 'called' } : {}),
          respectAsk: true,
        });
        return { text: r.text, ...(r.isError ? { isError: true } : {}) };
      }),
      make('journey_photo', async (args, ctx) => {
        if (this.st.phase === 'home' && (this as unknown as { lifeActive?: () => boolean }).lifeActive?.() === true) {
          return {
            text: '你现在在家，而且「模拟鱼生」正在运行 —— 居家拍照请改用 life_photo（由生活侧出图开关与留影策略管）。journey_photo 只负责出门旅游途中（traveling / staying）的留影。',
            isError: true,
          };
        }
        const a = (args ?? {}) as { view?: string; subject?: string; focus?: string; describe?: string; prompt?: string; title?: string; outfit?: string };
        const subject = (a.subject ?? (a.view === 'sky' ? 'sky' : 'ground')) as PhotoSubject;
        const view = (a.view === 'sky' || subject === 'sky' ? 'sky' : 'ground') as 'ground' | 'sky';
        return this.takePhotoForUser(view, subject, a.focus ?? '', a.describe ?? '', ctx?.signal, a.prompt ?? '', a.title ?? '', a.outfit ?? '');
      }, { interruptible: true }),
      make('journey_invite', async (args) => {
        const a = (args ?? {}) as { to?: string; days?: number; note?: string; meet?: string };
        return await this.inviteSomeone(a.to ?? '', a.days, a.note ?? '', a.meet);
      }),
      make('journey_accept', async (args) => {
        const a = (args ?? {}) as { id?: string };
        const id = String(a.id ?? '').trim();
        return id ? await this.takeInvite(id) : await this.listNearbyInvites();
      }),
      make('journey_go_to', async (args) => {
        const a = (args ?? {}) as { city?: string; mode?: string; when?: string };
        return await this.goTo(a.city ?? '', a.mode ?? '', a.when);
      }),
      make('journey_pet', async (args) => {
        const a = (args ?? {}) as { name?: string; impression?: string };
        return this.petMemory(a.name ?? '', a.impression ?? '');
      }),
      make('journey_taste', async (args) => {
        const a = (args ?? {}) as { kind?: string; name?: string; note?: string; like?: boolean };
        return this.taste(a.kind, a.name, a.note, a.like);
      }),
      make('journey_lodging', async (args) => {
        const a = (args ?? {}) as { change?: boolean; want?: string; reason?: string };
        if (!a.change) return this.lodgingInfo();
        return await this.changeLodging(a.want ?? 'any', a.reason ?? '');
      }),
      make('journey_rent_car', async (args) => {
        const a = (args ?? {}) as { days?: number; ev?: boolean; tier?: string };
        return await this.rentCar(a.days ?? 3, a.ev, a.tier as CarTier | undefined);
      }),
      make('journey_rest', async (args) => {
        const a = (args ?? {}) as { reason?: string };
        return await this.restNow(a.reason ?? '');
      }),
      make('journey_plan_change', async (args) => {
        const a = (args ?? {}) as { spot?: string; instead?: string };
        return await this.changePlan(a.spot ?? '', a.instead ?? '');
      }),
      make('journey_hotel_night', async (args) => {
        const a = (args ?? {}) as { what?: string };
        return await this.hotelNight(a.what ?? '');
      }),
      make('journey_spot_ride', async (args) => {
        const a = (args ?? {}) as { how?: string; spot?: string };
        return await this.spotRide(a.how ?? '', a.spot ?? '');
      }),
      make('journey_set_slot', async (args) => {
        const a = (args ?? {}) as { time?: string; what?: string; spot?: string; period?: string; until?: string };
        const time = String(a.time ?? '').trim();
        const what = String(a.what ?? '').trim();
        const spot = String(a.spot ?? '').trim();
        const period = String(a.period ?? '').trim();
        const until = String(a.until ?? '').trim();
        const hasPeriod = Boolean(period);
        const hasUntil = Boolean(until);
        /*
         * 单 33 双分支：
         * A（legacy `time`+`what` 且无 period/until）→ 100% 走原 setSlot，不写 marker；
         * B（`spot` 必填且 `period` 或 `time` 至少一个）→ scheduleSpot 全逻辑。
         */
        if (!hasPeriod && !hasUntil && !spot) return this.setSlot(time, what, '');
        if (!hasPeriod && !hasUntil && time && what) return this.setSlot(time, what, spot);
        if (!spot) {
          return {
            text: '按景点排布需要 spot（本城景点名），并至少给 period（morning/afternoon）或 time（HH:MM）；旧式改格请传 time + what。',
            isError: true,
          };
        }
        if (!hasPeriod && !time) {
          return {
            text: '按景点排布除了 spot 还要给 period（morning/afternoon）或 time（HH:MM）其中一个。',
            isError: true,
          };
        }
        return this.scheduleSpot({ time, what, spot, period, until });
      }),
      make('journey_eat', async (args) => {
        const a = (args ?? {}) as { dish?: string; time?: string };
        return await this.eat(a.dish ?? '', a.time ?? '');
      }),
      make('journey_signpost', async (args) => {
        const a = (args ?? {}) as { text?: string; city?: string };
        return this.signpost(a.text ?? '', a.city ?? '');
      }),
      make('journey_stay', async (args) => {
        const a = (args ?? {}) as { reason?: string };
        return await this.stayOneMoreDay(a.reason ?? '');
      }),
      make('journey_give_up', async (args) => {
        const a = (args ?? {}) as { reason?: string };
        return this.giveUpPledge(this.worldNow(), a.reason ?? '');
      }),
      ...(this.cfg.allowModelEditPrompts ? createPromptEditorTools(this.promptEditor) : []),
    ];
  }


  /* ---------------- 单 41：在途 15 分钟安全撤改 ---------------- */

  /**
   * 单 41 返修：崩溃在「状态 save 成功、票文件写入前」时，巡检按同一稳定 ID 补投一次。
   * 已有票文件、已有终态回执、或支付渠道不是 life（off/local）时一律不重发、不重复扣。
   */
  private ensureTransportTickets(): void {
    const leg = this.st.leg;
    if (!leg || leg.paidVia !== 'life') return;
    if (typeof this.hasLifeSpendChannel === 'function' && !this.hasLifeSpendChannel()) return;
    const nowIso = this.realNow().toISOString();
    const ensure = (id: string | undefined, amount: number | undefined, note: string): void => {
      if (!id || !Number.isFinite(amount)) return;
      // writeTransportBuyTicket 自带稳定 ID 幂等：已有票/终态回执/旧渠道记录都不重发。
      writeTransportBuyTicket(this.opts.dataDir, id, amount ?? 0, note, nowIso);
    };
    if (leg.spendPendingId && leg.origTicketStatus === 'pending') {
      ensure(leg.spendPendingId, leg.ticketFare ?? leg.fare, '路费');
    }
    if (leg.carSpendPendingId && leg.origCarStatus === 'pending') {
      ensure(leg.carSpendPendingId, leg.carFare, '租车');
    }
  }

  /** 某张票的终态：先查 Life 持久已退终态，再查新渠道回执，再兼容旧 life-spend 简表与长期 pendingPayments。 */
  private transportTerminalOf(id: string | undefined, expectedAmount?: number): {
    status: 'applied' | 'rejected';
    ownPaid?: number; allowancePaid?: number; reason?: string;
    fromLegacy: boolean;
    lifeTerminal?: boolean;
  } | null {
    if (!id) return null;
    const term = readLifePaymentTerminal(this.opts.dataDir, id, expectedAmount);
    if (term.status === 'conflict') {
      this.log?.warn(`票据 ${id} Life 持久终态证据冲突（${term.reason}），暂停核账并保留原记录。`);
      return null;
    }
    if (term.status === 'terminal') {
      const label = term.terminalStatus === 'refunded' ? '全额退款' : term.terminalStatus === 'cancelled' ? '撤销' : '拒绝';
      return { status: 'rejected', reason: `LIFE_TERMINAL_${term.terminalStatus.toUpperCase()}:原支付已${label}`, fromLegacy: true, lifeTerminal: true };
    }
    const loc = readTerminalReceipts(this.opts.dataDir).find((l) => l.receipt.pendingId === id);
    if (loc) {
      const v = validateLifeTerminalReceipt(loc.receipt, {
        id, kind: 'travel_basic', ...(expectedAmount !== undefined ? { amount: expectedAmount } : {}),
      });
      if (!v.ok) {
        this.log?.warn(`票据 ${id} 终态回执与请求不一致（${v.reason}），暂停核账并保留原记录。`);
        return null;
      }
      return {
        status: loc.receipt.status,
        ...(Number.isFinite(loc.receipt.ownPaid) ? { ownPaid: loc.receipt.ownPaid } : {}),
        ...(Number.isFinite(loc.receipt.allowancePaid) ? { allowancePaid: loc.receipt.allowancePaid } : {}),
        ...(loc.receipt.reason ? { reason: loc.receipt.reason } : {}),
        fromLegacy: false,
      };
    }
    const legacy = readLegacySpendStatus(this.opts.dataDir, id);
    const ev = readLifePendingPaymentEvidence(this.opts.dataDir, id, expectedAmount);
    if (ev.status === 'refunded' || ev.status === 'cancelled' || ev.status === 'rejected') {
      const label = ev.status === 'refunded' ? '全额退款' : ev.status === 'cancelled' ? '撤销' : '拒绝';
      return { status: 'rejected', reason: `LIFE_TERMINAL_${ev.status.toUpperCase()}:原支付已${label}`, fromLegacy: true, lifeTerminal: true };
    }
    if (ev.status === 'conflict') {
      this.log?.warn(`票据 ${id} 长期支付台账证据冲突（${ev.reason}），暂停核账并保留原记录。`);
      return null;
    }
    if (legacy.settled === 'rejected') {
      // 简表说拒了、长期台账却另有同 ID 支付记录：冲突时暂停核账，保留原记录。
      if (ev.status !== 'none') {
        this.log?.warn(`旧渠道票据 ${id} 简表为 rejected 但长期支付台账显示已支付，暂停核账并保留原记录。`);
        return null;
      }
      return { status: 'rejected', ...(legacy.reason ? { reason: legacy.reason } : {}), fromLegacy: true };
    }
    if (legacy.settled === 'applied') {
      // 简表已滚掉时仍凭长期 pendingPayments 恢复原分账；份额/来源/金额对不上就暂停，绝不盲退。
      if (ev.status !== 'paid') {
        this.log?.warn(`旧渠道票据 ${id} 简表已 applied 但长期支付台账缺失，暂停核账并保留原记录。`);
        return null;
      }
      return { status: 'applied', ownPaid: ev.ownPaid, allowancePaid: ev.allowancePaid, fromLegacy: true };
    }
    if (ev.status === 'paid') {
      // 短简表/120 条判重随其他支付滚掉，但长期 pendingPayments 仍证明这笔旧渠道票已扣过。
      return { status: 'applied', ownPaid: ev.ownPaid, allowancePaid: ev.allowancePaid, fromLegacy: true };
    }
    return null;
  }

  private paidTotalsOf(leg: Journey, which: 'buy' | 'car'): { own: number; allow: number; total: number } {
    if (which === 'buy') {
      const own = Number.isFinite(leg.ownPaid) ? (leg.ownPaid as number) : 0;
      const allow = Number.isFinite(leg.allowancePaid) ? (leg.allowancePaid as number) : 0;
      const total = own + allow > 0 ? own + allow : Math.round(leg.ticketFare ?? leg.fare ?? 0);
      return { own, allow, total };
    }
    const own = Number.isFinite(leg.carOwnPaid) ? (leg.carOwnPaid as number) : 0;
    const allow = Number.isFinite(leg.carAllowancePaid) ? (leg.carAllowancePaid as number) : 0;
    const total = own + allow > 0 ? own + allow : Math.round(leg.carFare ?? 0);
    return { own, allow, total };
  }

  /**
   * 撤改前的原票/租车票终态：新渠道 receipts 与旧 life-spend 简表都读；
   * 买票和租车票各自独立回写正确份额字段（都用 ownPaid/allowancePaid），先落盘再归档。
   */
  private captureTransportOrigReceipt(leg: Journey): void {
    const matched: { loc: (ReturnType<typeof readTerminalReceipts>[number]) }[] = [];
    const snapshot = { ...leg };
    let changed = false;
    const expectedForSide = (isCar: boolean): number | undefined => {
      const savedOwn = isCar ? leg.carOwnPaid : leg.ownPaid;
      const savedAllow = isCar ? leg.carAllowancePaid : leg.allowancePaid;
      const hasSaved = Number.isFinite(savedOwn) || Number.isFinite(savedAllow);
      const savedTotal = hasSaved ? (Number(savedOwn) || 0) + (Number(savedAllow) || 0) : 0;
      if (savedTotal > 0) return Math.round(savedTotal * 100) / 100;
      const alreadyApplied = isCar ? leg.origCarStatus === 'applied' : leg.origTicketStatus === 'applied';
      if (alreadyApplied) return undefined;
      const fare = isCar ? leg.carFare : (leg.ticketFare ?? leg.fare);
      return Number.isFinite(fare) ? Math.round(fare * 100) / 100 : undefined;
    };
    const terminalOfSide = (id: string | undefined, expectedAmount: number | undefined) => {
      if (!id) return { block: false, terminal: null as null | ReturnType<typeof readLifePaymentTerminal> };
      const t = readLifePaymentTerminal(this.opts.dataDir, id, expectedAmount);
      if (t.status === 'conflict') {
        this.log?.warn(`票据 ${id} Life 持久终态证据冲突（${t.reason}），暂停核账并保留原记录。`);
        return { block: true, terminal: null };
      }
      return { block: false, terminal: t.status === 'terminal' ? t : null };
    };
    const buyTerm = terminalOfSide(leg.spendPendingId, expectedForSide(false));
    const carTerm = terminalOfSide(leg.carSpendPendingId, expectedForSide(true));
    const applyTerminalOverride = (isCar: boolean, term: NonNullable<typeof buyTerm.terminal>): void => {
      const curStatus = isCar ? leg.origCarStatus : leg.origTicketStatus;
      if (curStatus === 'applied') return; // 已捕获原票实付、等待退款收口：保留 applied
      const label = term.terminalStatus === 'refunded' ? '全额退款' : term.terminalStatus === 'cancelled' ? '撤销' : '拒绝';
      Object.assign(leg, isCar
        ? { origCarStatus: 'rejected', carReason: `LIFE_TERMINAL_${term.terminalStatus.toUpperCase()}:原支付已${label}，不再重复退款` }
        : { origTicketStatus: 'rejected', ticketReason: `LIFE_TERMINAL_${term.terminalStatus.toUpperCase()}:原支付已${label}，不再重复退款` });
      changed = true;
    };
    if (buyTerm.terminal) applyTerminalOverride(false, buyTerm.terminal);
    if (carTerm.terminal) applyTerminalOverride(true, carTerm.terminal);
    for (const loc of readTerminalReceipts(this.opts.dataDir)) {
      const rc = loc.receipt;
      const isBuy = rc.pendingId === leg.spendPendingId;
      const isCar = Boolean(leg.carSpendPendingId && rc.pendingId === leg.carSpendPendingId);
      if (!isBuy && !isCar) continue;
      if ((isBuy && buyTerm.block) || (isCar && carTerm.block)) continue;
      const expectedAmount = expectedForSide(isCar);
      const v = validateLifeTerminalReceipt(rc, {
        id: rc.pendingId, kind: 'travel_basic', ...(expectedAmount !== undefined ? { amount: expectedAmount } : {}),
      });
      if (!v.ok) {
        this.log?.warn(`票据 ${rc.pendingId} 终态回执与请求不一致（${v.reason}），暂停核账并保留原记录。`);
        continue;
      }
      const term = isBuy ? buyTerm.terminal : carTerm.terminal;
      if (term) {
        // 已有持久已退终态：不把回执当 paid 覆盖，只归档该过期回执（已 applied 的保留原状）。
        matched.push({ loc });
        changed = true;
        continue;
      }
      Object.assign(leg, isBuy
        ? {
            origTicketStatus: rc.status,
            ...(Number.isFinite(rc.ownPaid) ? { ownPaid: rc.ownPaid } : {}),
            ...(Number.isFinite(rc.allowancePaid) ? { allowancePaid: rc.allowancePaid } : {}),
            ...(typeof rc.reason === 'string' && rc.reason ? { ticketReason: rc.reason } : {}),
          }
        : {
            origCarStatus: rc.status,
            ...(Number.isFinite(rc.ownPaid) ? { carOwnPaid: rc.ownPaid } : {}),
            ...(Number.isFinite(rc.allowancePaid) ? { carAllowancePaid: rc.allowancePaid } : {}),
            ...(typeof rc.reason === 'string' && rc.reason ? { carReason: rc.reason } : {}),
          });
      matched.push({ loc });
      changed = true;
    }
    // 旧 life-spend 渠道兼容：读简表 + Life pendingPayments 份额，绝不换渠道重扣。
    const legacyTerm = (id: string | undefined, isCar: boolean, expectedAmount: number | undefined): void => {
      if (!id) return;
      if ((isCar ? carTerm.block : buyTerm.block)) return;
      const t = this.transportTerminalOf(id, expectedAmount);
      if (!t || !t.fromLegacy) return;
      if (t.lifeTerminal) {
        const curStatus = isCar ? leg.origCarStatus : leg.origTicketStatus;
        if (curStatus === 'applied') return;
        Object.assign(leg, isCar
          ? { origCarStatus: 'rejected', ...(t.reason ? { carReason: t.reason } : {}) }
          : { origTicketStatus: 'rejected', ...(t.reason ? { ticketReason: t.reason } : {}) });
        changed = true;
        return;
      }
      Object.assign(leg, isCar
        ? {
            origCarStatus: t.status,
            ...(t.ownPaid !== undefined ? { carOwnPaid: t.ownPaid } : {}),
            ...(t.allowancePaid !== undefined ? { carAllowancePaid: t.allowancePaid } : {}),
            ...(t.reason ? { carReason: t.reason } : {}),
          }
        : {
            origTicketStatus: t.status,
            ...(t.ownPaid !== undefined ? { ownPaid: t.ownPaid } : {}),
            ...(t.allowancePaid !== undefined ? { allowancePaid: t.allowancePaid } : {}),
            ...(t.reason ? { ticketReason: t.reason } : {}),
          });
      changed = true;
    };
    legacyTerm(leg.spendPendingId, false, expectedForSide(false) ?? leg.ticketFare ?? leg.fare);
    legacyTerm(leg.carSpendPendingId, true, expectedForSide(true) ?? leg.carFare);
    if (!changed) return;
    /*
     * 单 41 返修：先把状态与份额/拒因落盘，只有 persist 成功才归档回执。
     * persist 失败则回滚内存、保留回执文件，下一轮巡检重试，绝不丢凭据。
     */
    if (!this.persist()) {
      for (const k of Object.keys(leg) as (keyof Journey)[]) {
        if (!(k in snapshot)) delete (leg as Record<string, unknown>)[k as string];
      }
      Object.assign(leg, snapshot);
      return;
    }
    for (const { loc } of matched) archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
  }

  /**
   * 单 41 审计：正常巡检也要收口在途原票/租车票终态回执（原先只在撤改路径收），
   * 并归档无主的历史 lp-tr-buy 与 lp-tr-car 终态回执（到站后腿已清）；未知状态不碰。
   */
  private reconcileTransportOrigReceipts(): void {
    const leg = this.st.leg;
    if (leg?.paidVia === 'life') this.captureTransportOrigReceipt(leg);
    const live = new Set<string>();
    if (leg?.spendPendingId) live.add(leg.spendPendingId);
    if (leg?.carSpendPendingId) live.add(leg.carSpendPendingId);
    for (const loc of readTerminalReceipts(this.opts.dataDir)) {
      if (loc.source !== 'receipts') continue;
      const pid = loc.receipt.pendingId;
      const isOrigCar = pid.startsWith('lp-tr-car-') && !pid.startsWith('lp-tr-car-refund-');
      if ((!pid.startsWith('lp-tr-buy-') && !isOrigCar) || live.has(pid)) continue;
      archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
    }
  }

  /** 用持久化的稳定 ID 发票；已到终态就不发；崩溃后重入见文件已在不重发，绝不换新号。 */
  private writeTransportRefundTicket(leg: Journey, id: string, refundKey: string, refPendingId: string, amount: number): void {
    if (existsSync(pendingTicketPath(this.opts.dataDir, id))) return;
    // 先查终态：已有终态回执（含拒回执）就不再重投/补票。
    if (readTerminalReceipts(this.opts.dataDir).some((l) => l.receipt.pendingId === id)) return;
    const ticket: PendingTicket = {
      id,
      at: this.realNow().toISOString(),
      source: 'journey',
      kind: 'travel_refund',
      amount: Math.max(0, Math.round(amount)),
      note: '在途撤改退票',
      // 交通票没有住宿三键；住宿对账器按 lp-tr- 前缀整类跳过。
      refundKey,
      refPendingId,
      legId: leg.id,
    };
    writePendingTicket(this.opts.dataDir, ticket);
  }

  /** 撤改结清：解锁、清腿，持久化改道意图，再回 home 或从 leg.fromId 改道。 */
  private async finishLegCancel(
    now: Date,
    leg: Journey,
    from: City,
    dest: City | null,
    modeWord: string,
    how: 'none' | 'local' | 'life',
    archiveAfter?: ReturnType<typeof readTerminalReceipts>,
    mode?: TravelMode | null,
  ): Promise<{ text: string; isError?: boolean }> {
    const back = how === 'local'
      ? Math.max(0, Math.round((leg.ticketFare ?? leg.fare ?? 0) + (leg.carFare ?? 0)))
      : 0;
    const snapshot = this.st;
    const home = this.activeReturnHome();
    const isHome = !dest || dest.id === home.id;
    /*
     * 单 41 退修：只释放本腿新租的车，保留此前已有车。
     * 旧档没有 carRentedHere，但 carSpendPendingId 对上本腿且当前是内置车（非外租房车）时同样释放。
     */
    const builtinCarForThisLeg = Boolean(
      leg.carRentedHere
      || (leg.carSpendPendingId && leg.carSpendPendingId === transportCarId(leg.id)
        && this.st.car && !this.st.car.rentalId && this.st.car.rentalSource !== 'fish-ride'),
    );
    this.st = {
      ...this.st,
      phase: 'staying',
      pendingReturnChoice: null,
      hereId: from.id,
      leg: null,
      car: builtinCarForThisLeg ? null : this.st.car,
      pendingLegCancel: null,
      pendingLegRedirect: {
        destId: isHome ? null : dest!.id,
        ...(mode?.id ? { modeId: mode.id } : {}),
        ...(modeWord.trim() ? { modeWord: modeWord.trim() } : {}),
        startedRealMs: now.getTime(),
      },
      ...(back > 0 ? { spent: Math.max(0, this.st.spent - back) } : {}),
      lastBeatKey: null,
      sentBeatKeys: [],
      stayDateKey: null,
      stayStartedAt: null,
      decidedOn: null,
      announceDepartOn: null,
      announceCityId: null,
      announceModeId: null,
      announceModeWord: null,
      announceReturn: false,
    };
    if (!this.persist()) {
      // 单 41 退修：最终保存失败必须完整回滚内存，与盘上旧状态保持一致。
      this.st = snapshot;
      this.log?.warn('撤改结清落盘失败，内存回滚到盘上旧状态，下轮重试。');
      return { text: '撤改状态没能落盘，先原地停住，不会重复扣退。', isError: true };
    }
    // 单 41 返修：解锁/份额落盘成功后才归档退款回执；失败则回执留着下轮重试。
    for (const loc of archiveAfter ?? []) archiveConsumedReceipt(this.opts.dataDir, loc.filePath, loc.source);
    void this.syncHubJourneyProfile?.(true);
    const refundNote = how === 'local'
      ? `本地账上把 ${back} 元路费/租车费冲减回去了。`
      : how === 'life'
        ? '车票/租车已按原账户份额退回。'
        : '这一趟没产生实际扣款，无需退款。';
    const moved = await this.executePendingLegRedirect(now);
    if (isHome) {
      return {
        text: moved
          ? `已经把这一趟撤了，从${from.name}立刻回${home.name}。${refundNote}`
          : `这一趟撤了，但回程还没走成，先留在${from.name}（意图已记下，下一轮继续）。${refundNote}`,
      };
    }
    return {
      text: moved
        ? `这一趟撤了，从${from.name}改道去${dest!.name}。${refundNote}`
        : `这一趟撤了，但改道去${dest!.name}没走成，先留在${from.name}（意图已记下，下一轮继续）。${refundNote}`,
      ...(moved ? {} : { isError: true }),
    };
  }

  /** 执行/续跑已持久化的撤改后改道意图，直到真正完成才清掉。 */
  private async executePendingLegRedirect(now: Date): Promise<boolean> {
    const pr = this.st.pendingLegRedirect;
    if (!pr) return false;
    const home = this.activeReturnHome();
    const dest = pr.destId ? this.cityOrNull(pr.destId) : null;
    const from = this.cityOrNull(this.st.hereId) ?? this.resolveHome().city;
    if (!dest || dest.id === home.id) {
      await this.goHome(now, from, 'called', { travelMode: 'instant' });
      const okHome = this.st.phase === 'home' || this.st.phase === 'staying';
      if (okHome) {
        this.st = { ...this.st, pendingLegRedirect: null };
        this.persist();
      }
      return okHome;
    }
    const mode = pr.modeId ? modeById(pr.modeId as ModeId) ?? undefined : undefined;
    await this.moveOn(now, from, {
      to: dest,
      ...(mode ? { mode } : {}),
      ...(pr.modeWord ? { modeWord: pr.modeWord } : {}),
    });
    const ok = this.st.phase === 'traveling' && Boolean(this.st.leg);
    if (ok) {
      this.st = { ...this.st, pendingLegRedirect: null };
      this.persist();
    }
    return ok;
  }

  /** 解析用户点名的交通方式并校验：非法/走不通/禁飞/没钱都在撤改前拒绝，绝不随机换方式。 */
  private resolveModeWordForLeg(from: City, dest: City, modeWord: string): { mode?: TravelMode; error?: string } {
    const wanted = modeWord.trim();
    if (!wanted) return {};
    const id = modeIdOf(wanted);
    if (!id) return { error: `「${wanted}」不是她认得的交通方式，撤改未执行。` };
    const km = Math.round(distanceKm(from, dest));
    const usable = usableModesFor(from, dest, km);
    const mode = usable.find((m) => m.id === id);
    if (!mode) {
      const why = modeById(id);
      const reason = why && why.maxKm && km > why.maxKm
        ? `${km} 公里，${why.name}跑不了这么远`
        : why?.needs === 'air' ? '没有机场'
          : why?.needs === 'rail' ? '不通铁路'
            : why?.needs === 'port' ? '没有码头'
              : '这条路线走不通';
      return { error: `改道坐不了${why?.name ?? wanted}：${reason}。撤改未执行。` };
    }
    if (mode.id === 'plane' && this.noFly()) return { error: '眼下盘缠吃紧不坐飞机，撤改未执行。' };
    if (mode.id === 'car' && !this.effectiveHasLicense()) return { error: '还没考下驾照，不能自驾，撤改未执行。' };
    const afford = this.affordMode(km, 0.5, from.country !== dest.country, { from, to: dest });
    if (afford && !afford(mode)) return { error: `钱不够坐${mode.name}，撤改未执行。` };
    return { mode };
  }

  /**
   * 在途改道/回家的统一入口（单 41）：
   * 15 分钟内按购票期 paidVia 分流退票，冻结到站与重复撤改；退款成功后崩溃复用原 ID。
   */
  private async cancelLegAndRedirect(
    now: Date,
    dest: City | null,
    modeWord: string,
    mode?: TravelMode | null,
  ): Promise<{ text: string; isError?: boolean }> {
    const leg = this.st.leg;
    if (!leg) return { text: '这一段已经不在路上了，没得撤。', isError: true };
    const from = this.cityOrNull(leg.fromId);
    if (!from) return { text: '这一段的起点认不出来了，撤不了。', isError: true };
    if (leg.crossCityCharter || leg.externalRideId) {
      return { text: '这是外部包车/房车那一段，中途撤改不了 —— 等落地再说。', isError: true };
    }
    const plan = refundPlanForLeg(leg);
    if (plan.mode === 'refuse') return { text: plan.reason ?? '这张票不能安全自动退。', isError: true };

    const realNowMs = this.realNow().getTime();
    const existing = this.st.pendingLegCancel?.legId === leg.id ? this.st.pendingLegCancel : null;
    // 单 41 退修：只对新建锁验 15 分钟窗口；重启后的旧锁绝不重验，避免超窗永冻。
    if (!existing && !isWithinCancelWindow(realNowMs, leg.departedRealMs)) {
      return { text: '这一趟已经开出 15 分钟以上，过了安全撤改窗口，只能等落地再改。', isError: true };
    }
    // 目标城/方式在撤票前解析校验：非法或走不通不得先撤票再宣称成功。
    const effectiveWord = modeWord.trim();
    const effectiveDest = existing?.destId !== undefined
      ? (existing.destId === null ? null : (cityById(existing.destId) ?? dest))
      : dest;
    let resolvedMode: TravelMode | null | undefined = mode ?? (effectiveWord ? undefined : null);
    const homeCityNow = this.activeReturnHome();
    if (effectiveDest && effectiveDest.id !== homeCityNow.id) {
      if (!resolvedMode && existing?.modeId) resolvedMode = modeById(existing.modeId as ModeId) ?? null;
      if (resolvedMode === undefined && effectiveWord) {
        const rm = this.resolveModeWordForLeg(from, effectiveDest, effectiveWord);
        if (rm.error) return { text: rm.error, isError: true };
        resolvedMode = rm.mode ?? null;
      }
    }
    const lockModeWord = existing?.modeWord ?? effectiveWord;
    const lock = existing ?? {
      legId: leg.id,
      refundPendingId: transportRefundId(leg.id),
      cancelKey: `leg-cancel:${leg.id}`,
      ...(leg.carSpendPendingId ? { carRefundPendingId: transportCarRefundId(leg.id) } : {}),
      startedRealMs: realNowMs,
      phase: 'refunding' as const,
      destId: effectiveDest?.id ?? null,
      ...(resolvedMode?.id ? { modeId: resolvedMode.id } : {}),
      modeWord: lockModeWord,
    };
    if (!existing) {
      const old = this.st;
      this.st = { ...this.st, pendingLegCancel: lock };
      if (!this.persist()) {
        this.st = old;
        return { text: '撤改状态没能落盘，这一趟先原样保留，没发票也没扣退。', isError: true };
      }
    }

    if (plan.mode === 'none' || plan.mode === 'local') {
      return await this.finishLegCancel(now, leg, from, effectiveDest, lockModeWord, plan.mode, undefined, resolvedMode);
    }

    // life：车票与租车票各自独立跟踪终态（pending/applied/rejected 与各自实付份额）。
    this.captureTransportOrigReceipt(leg);
    const buyStatus = leg.spendPendingId ? (leg.origTicketStatus ?? 'pending') : null;
    const carStatus = leg.carSpendPendingId ? (leg.origCarStatus ?? 'pending') : null;
    if (buyStatus === 'pending' || carStatus === 'pending') {
      this.st = { ...this.st, pendingLegCancel: { ...lock, phase: 'awaiting_orig_receipt' } };
      this.persist();
      return {
        text: `已经把这一趟冻住了：原票/租车票还没到终态，不删票、不重复买。等回执到了自动衔接退票，再从${from.name}改道。`,
      };
    }
    const buyApplied = buyStatus === 'applied';
    const carApplied = carStatus === 'applied';
    if (!buyApplied && !carApplied) {
      return await this.finishLegCancel(now, leg, from, effectiveDest, lockModeWord, 'none', undefined, resolvedMode);
    }

    // 只对 applied 的票按各自实付份额发退款；未 applied（拒/无）的绝不多发。
    const expected: { id: string; refId: string; own: number; allow: number; total: number; label: string }[] = [];
    if (buyApplied && leg.spendPendingId) {
      const paid = this.paidTotalsOf(leg, 'buy');
      expected.push({ id: lock.refundPendingId, refId: leg.spendPendingId, own: paid.own, allow: paid.allow, total: paid.total, label: '车票' });
    }
    if (carApplied && leg.carSpendPendingId) {
      const paid = this.paidTotalsOf(leg, 'car');
      expected.push({
        id: lock.carRefundPendingId ?? transportCarRefundId(leg.id),
        refId: leg.carSpendPendingId, own: paid.own, allow: paid.allow, total: paid.total, label: '租车',
      });
    }
    for (const ex of expected) {
      this.writeTransportRefundTicket(
        leg, ex.id, ex.label === '租车' ? `${lock.cancelKey}:car` : lock.cancelKey, ex.refId, ex.total,
      );
    }
    const locs: ReturnType<typeof readTerminalReceipts> = [];
    for (const l of readTerminalReceipts(this.opts.dataDir)) {
      const ex = expected.find((e) => e.id === l.receipt.pendingId);
      if (!ex) continue;
      const v = validateLifeTerminalReceipt(l.receipt, { id: ex.id, kind: 'travel_refund', amount: ex.total });
      if (!v.ok) {
        const reason = `退票回执与请求不一致（${ex.label}：${v.reason}）`;
        this.log?.warn(`退款回执 ${ex.id} ${v.reason}，暂停核账并保留原记录。`);
        this.st = { ...this.st, pendingLegCancel: { ...lock, phase: 'failed', failureReason: reason } };
        this.persist();
        return { text: `${reason}。这一趟不会宣称已全退，到站照常结算。`, isError: true };
      }
      locs.push(l);
    }
    const byId = (id: string) => locs.find((l) => l.receipt.pendingId === id)?.receipt;
    for (const ex of expected) {
      const rec = byId(ex.id);
      if (rec?.status === 'rejected') {
        const reason = rec.reason || '无原因';
        this.st = { ...this.st, pendingLegCancel: { ...lock, phase: 'failed', failureReason: `退款被拒：${ex.label} ${reason}` } };
        this.persist();
        return { text: `退票被拒（${ex.label}：${reason}），这一趟不再自动改，到站照常结算。请自己定夺。`, isError: true };
      }
    }
    for (const ex of expected) {
      const rec = byId(ex.id);
      if (!rec || rec.status !== 'applied') {
        this.st = { ...this.st, pendingLegCancel: { ...lock, phase: 'refunding' } };
        this.persist();
        return { text: '退票单已经递出，等回执到账后自动完成改道；这段期间不会重复扣退。' };
      }
      const gotOwn = Number.isFinite(rec.ownBack) ? (rec.ownBack as number) : 0;
      const gotAllow = Number.isFinite(rec.allowBack) ? (rec.allowBack as number) : 0;
      const gotTotal = Math.round((gotOwn + gotAllow) * 100) / 100;
      const expTotal = Math.round(ex.total * 100) / 100;
      const amountOk = (ex.own + ex.allow) > 0
        ? Math.abs(gotOwn - ex.own) <= 0.005 && Math.abs(gotAllow - ex.allow) <= 0.005
        : Math.abs(gotTotal - expTotal) <= 0.005;
      if (!amountOk) {
        const reason = `实退 ${gotTotal}（自有 ${gotOwn}/零花 ${gotAllow}）与实付 ${expTotal}（自有 ${ex.own}/零花 ${ex.allow}）不一致`;
        this.st = { ...this.st, pendingLegCancel: { ...lock, phase: 'failed', failureReason: `退款金额不符：${ex.label} ${reason}` } };
        this.persist();
        return { text: `退票金额对不上（${ex.label}）：${reason}。这一趟不会宣称已全退，到站照常结算。`, isError: true };
      }
    }
    return await this.finishLegCancel(now, leg, from, effectiveDest, lockModeWord, 'life', locs, resolvedMode);
  }

  private async goTo(cityName: string, modeWord: string, when?: string): Promise<{ text: string; isError?: boolean }> {
    const now = this.worldNow();
    const rawWhen = typeof when === 'string' ? when.trim().toLowerCase() : '';
    if (rawWhen && rawWhen !== 'now' && rawWhen !== 'tomorrow') {
      return {
        text: `\`when\` 只能填 \`now\` 或 \`tomorrow\`，不能填「${when}」。想现在出发请省略 \`when\` 或传 \`now\`，想明天早上出发请传 \`tomorrow\`。`,
        isError: true,
      };
    }
    const departWhen = rawWhen === 'tomorrow' ? 'tomorrow' : 'now';
    const name = cityName.trim();
    if (!name) return { text: '他说了去哪吗？没听清就别动，问一句。', isError: true };

    const dest = cityByName(name);
    if (!dest) {
      /*
       * **景点名当目的地**（2026-11-25 读者来信：「鲸鲸想去涠洲岛，被买船票拦住」）。
       *
       * 涠洲岛是北海 `SPOTS` 里的一个地方，不是一座城 —— 走 `cityByName`
       * 只会得到一句「编一个不存在的地方没意义」，而她那边正在说去买船票。
       * 用户看到的就是「想上岛，被票卡住」，而真正缺的是「岛在哪座城」这一步。
       *
       * 现在的处理：**改去它所属的城，并在回执第一行说清为什么**。
       * 她能到的只有城，到了城里再安排去那个地方 —— 这也是现实里的走法。
       */
      const owner = cityOfSpot(name);
      if (owner) {
        if (this.st.hereId === owner.id) {
          return {
            text: `「${name}」就在${owner.name}城里，不用为它买票挪地方 —— 想去看，在城里安排一天过去就行。`,
            isError: true,
          };
        }
        const r = await this.goTo(owner.name, modeWord, departWhen);
        /*
         * 措辞按两种输入分开：「涠洲岛」→「涠洲岛在北海」；
         * 「北海涠洲岛」→ 不要写成「北海涠洲岛在北海」，那是自己绕自己。
         */
        const head = name.includes(owner.name)
          ? `${name} —— 先到${owner.name}，到了再安排去那个地方。`
          : `「${name}」在${owner.name}。先到${owner.name}，到了再安排去那儿。`;
        return { ...r, text: `${head}\n${r.text}` };
      }
      if (this.st.phase !== 'traveling') {
        const errandTip = dailyErrandHint(name);
        if (errandTip) {
          return { text: errandTip, isError: true };
        }
      }
      return {
        text: `内置城市表里没有「${name}」。换个说法，或者给个近一点的大城市 —— 编一个不存在的地方没意义。`,
        isError: true,
      };
    }

    if (this.st.phase === 'traveling' && departWhen === 'tomorrow') {
      const next = this.st.leg?.toId ?? '';
      const nextName = next ? (cityById(next)?.name ?? next) : '下一站';
      return {
        text: `还在赶往${nextName}的路上，眼下没法预先定死「明天去${dest.name}」—— 到站安顿后再定下一站，或者省略 \`when\` 先记进心愿。`,
        isError: true,
      };
    }

    if (this.st.phase === 'traveling' && this.st.leg && this.st.leg.toId === dest.id) {
      if (this.st.leg.crossCityCharter) {
        return {
          text: `她正坐跨城包车赶往${dest.name}，这一趟外部包车中途没法改签 —— 等到达安顿后再说。`,
          isError: true,
        };
      }
      /*
       * **改签，不是掉头**（2026-11-16 读者报告第 1 条）。
       *
       * 他说的那座城就是她这一段的目的地，那这句「买机票吧」根本没有改变去向 ——
       * 改变的是走法。原来这种情况会落到下面那条「在路上点了名」的分支：
       * 记进 `wishes`，回一句「掉不了头」，用户要的改签就此消失。
       */
      return await this.rebookLeg(now, dest, modeWord);
    }

    /*
     * 单 41：在途去家 / 短窗改道优先于「掉不了头」。
     * 15 分钟安全窗内按购票期支付渠道退票后，从 leg.fromId 改道；回家则直接结清回 step。
     */
    if (this.st.phase === 'traveling' && this.st.leg) {
      const lock = this.st.pendingLegCancel;
      if (lock?.legId === this.st.leg.id) {
        const storedDest = lock.destId === null ? null : (lock.destId ? cityById(lock.destId) ?? null : dest);
        return await this.cancelLegAndRedirect(now, storedDest, lock.modeWord ?? modeWord);
      }
      const homeCity = this.activeReturnHome();
      const inWindow = isWithinCancelWindow(this.realNow().getTime(), this.st.leg.departedRealMs);
      if (dest.id === homeCity.id || inWindow) {
        // 单 41 审计：非回家改道先过自有资金门槛，拒绝时保留原在途腿/票，不撤不改道。
        if (dest.id !== homeCity.id) {
          const gate = this.lifeTravelGateCheck('go_to');
          if (!gate.ok) return { text: gate.reason, isError: true };
        }
        // 单 41 退修：改道前先解析并校验指定交通方式，非法/走不通/禁飞/没钱直接拒绝。
        let resolved: TravelMode | undefined;
        if (dest.id !== homeCity.id && modeWord.trim()) {
          const fromCity = cityById(this.st.leg.fromId) ?? homeCity;
          const rm = this.resolveModeWordForLeg(fromCity, dest, modeWord);
          if (rm.error) return { text: rm.error, isError: true };
          resolved = rm.mode;
        }
        return await this.cancelLegAndRedirect(now, dest.id === homeCity.id ? null : dest, modeWord, resolved);
      }
    }

    if (this.st.phase === 'traveling') {
      /*
       * 在路上他点了名 —— **不能掉头，但也不能把他的话丢掉**（2026-11-15）。
       *
       * 起因是一封来信：「将『回家后歇几天』设为 0 后，我刚跟她说要不要去西安，
       * 她就被拉到去西双版纳的车上」。歇 0 天意味着她到家就能立刻出发，
       * 于是他的那句话和她自己的出发撞在同一分钟 —— 原来的实现是一句硬拒绝
       * 「她已经在路上了」，他的目的地就此蒸发，他看到的只有「她去了别处」。
       *
       * 掉头的代价是真的（车上、票已买、`moveOn` 那条路会把钱烧掉），
       * 但**「听不见」不是掉头**。记进 `wishes`：到站之后排下一站时它权重更高。
       */
      const next = this.st.leg?.toId ?? '';
      const nextName = next ? (cityById(next)?.name ?? next) : '下一站';
      if (this.st.wishes.includes(dest.id)) {
        return {
          text: `她正往${nextName}走，这一段停不下来；${dest.name}她本来就记着，`
            + '到了那边会优先排上。跟他说清楚：不是不去，是这一程改不了。',
          isError: true,
        };
      }
      this.st = { ...this.st, wishes: [...this.st.wishes, dest.id] };
      this.persist();
      return {
        text: `她正往${nextName}走，这一段掉不了头。但「${dest.name}」记下了 —— `
          + '到了那边排下一站时会优先考虑。**跟他说清楚**：这一程去不了，下一程去。',
      };
    }

    if (this.st.phase === 'home') this.syncHomeCityIfChanged();
    const from = this.cityOrNull(this.st.hereId) ?? this.resolveHome().city;
    const home = this.resolveHome().city;
    // H6：迁入会合点或终点后立即 go_to 该城时，先核保约冲突清理失效绑定卡与待办，再走普通同城早退。
    if (this.st.phase === 'home') {
      const holdingEarly = this.activePledge(now);
      const sameTripEarly = holdingEarly && (
        dest.id === holdingEarly.cityId
        || (holdingEarly.meetCityId !== undefined && dest.id === holdingEarly.meetCityId)
      );
      if (sameTripEarly && hasHomePledgeConflict(holdingEarly, home.id)) {
        return this.blockHomePledgeGoTo(holdingEarly, home);
      }
    }
    if (dest.id === from.id) return { text: `她就在${dest.name}，不用往那儿走。`, isError: true };
    if (dest.id === home.id) {
      /*
       * 旅途中搬了新家后主动要求去新家（2026-12-31 单 288）：
       * 不再报「回家请改走 journey_return_home」导致死锁（因为默认回程还钉在旧家），
       * 直接改走 beginReturn(..., toCurrentHome: true) 往新家回程。
       */
      if (this.st.phase !== 'home' && home.id !== this.activeReturnHome().id) {
        const r = await this.beginReturn(now, { respectAsk: true, reason: 'called', toCurrentHome: true });
        return { text: r.text, ...(r.isError ? { isError: true } : {}) };
      }
      return {
        text: `${dest.name}是她家 —— 回家请改走 \`journey_return_home\`（可选 \`mode="travel"\` 真实在途走回程，或 \`mode="instant"\` 立刻飞回一步到家；到家这一趟就结束、结账、进休息期），`
          + '这个工具只负责「去别的地方」。',
        isError: true,
      };
    }
    if (this.st.phase === 'home' && this.stillResting(now)) {
      return {
        text: `她还在家歇着，${this.restDayLabel() ?? '过几天'} 才再动。这会儿叫她出门不合适 —— 跟他说一声。`,
        isError: true,
      };
    }
    if (this.st.phase === 'home') {
      const sick = this.sickUntil();
      if (sick.untilMs > this.realNow().getTime()) {
        return {
          text: `她这会儿在家生病静养（${sick.reason}），最多只能在家照料菜园动植物，出不了家门 —— 等病好透了再出发。`,
          isError: true,
        };
      }
    }
    /*
     * **正在往回走：不开新的一趟。**
     *
     * 2026-11-05 第二轮排查出来的三种连带错误，都出在「回程里塞一段私人行程」上：
     *   ① `affordMode` 在回程只留大巴和步行 —— 明明还有钱，却回她「买不起机票」；
     *   ② 到了那儿第二天一早，`stayTick` 的回程分支（排在一切判断之前）又让她接着走，
     *      那一趟只待了一天，还得再绕回来；
     *   ③ `noFly` 在回程是「允许飞」，于是一段本该省钱的归途变成了绕路。
     * 与其把这三条各修一遍，不如说清：回程是一条独立的线，走到家为止。
     */
    if (this.st.returning) {
      // 别写死「他叫回来的」—— returning 有四种来路，只有一种是他开的口。
      const why = this.st.returnReason === 'called' ? '（他叫回来的）' : '';
      return {
        text: `她已经在往回走了${why}，这条路走到家为止 —— 这会儿拐去别处，`
          + '明天一早还是得掉头。跟他说：先到家，歇完再安排下一趟。',
        isError: true,
      };
    }
    /*
     * **出门到上限了：不开新的一趟。**
     *
     * `stayTick` 里 `overWeeks` 排在约定之前，是最硬的一条：下一个决策点她一定回家。
     * 这会儿让她去别处，等于**花一天时间坐车去一座城，第二天一早再掉头回家**。
     * 顺序也和 `stayTick` 对齐 —— 上限压过约定。
     */
    if (this.st.tripStartedAt && this.cfg.maxTripWeeks > 0) {
      const weeks = this.cfg.waitMode
        ? this.effectiveTripDays(now) / 7
        : (now.getTime() - Date.parse(this.st.tripStartedAt)) / (7 * 86_400_000);
      if (weeks >= this.cfg.maxTripWeeks) {
        return {
          text: `这一趟已经走了 ${Math.floor(weeks)} 周，到了「最多 ${this.cfg.maxTripWeeks} 周」的上限 ——`
            + '下一个早上她就会往家走，这会儿去别处也只能待一夜。'
            + '跟他说：该回家了（`journey_return_home`），到家歇完再开下一趟。',
          isError: true,
        };
      }
    }
    /*
     * **人还没动身，而他说的地方正是她本来就答应要去的 —— 那他在改走法。**
     *
     * 读者报告里的真实场景：她答应和小岸去苏州（`phase: staying`，人在成都，
     * 下午的日程都排好了），用户说「买机票吧，别再坐大半天火车」。
     * 原来唯一能表达「飞机」的入口是 `journey_go_to`，而它一调就动身 ——
     * 于是「改走法」只能被理解成「立刻出发」，她当场宣布登机。
     *
     * 现在：只把走法记进约定（`Pledge.modeId`），动身时按它走。
     * 判据是**下一段的目标**（有见面城时是见面城）+ **点名了方式**；没点名就正常出发。
     *
     * **排在「打工」之前**（2026-11-16 长跑抓到的）：打工期间她走不了，
     * 但「他说要坐飞机」这句话不该连同打工一起被挡回来 —— 排在后面的结果是
     * 工做完她按自己挑的方式走，用户的要求凭空消失。约定还在，走法记下来不冲突。
     */
    if (departWhen === 'tomorrow' && this.st.phase === 'home') {
      return {
        text: `目前还在家里（${from.name}），\`when="tomorrow"\` 仅用于旅途留驻期间定好明天下一站；在家要出门请直接省略 \`when\`（或先记进心愿）。`,
        isError: true,
      };
    }
    if (modeWord.trim() && departWhen !== 'tomorrow') {
      const planned = this.activePledge(now);
      const stop = planned ? this.pledgeStop(planned) : '';
      if (planned && stop === dest.id) {
        const r = await this.rebookMode(now, planned, dest, modeWord.trim());
        if (r) return r;
      }
    }
    /*
     * **正在打短工：不走。**
     *
     * `stayTick` 里「打工期间」那一支排在「走不走」之前，到点才收工。这会儿放她走：
     * `work` 留在状态里带去了下一座城 —— 每天照旧记员工餐、照旧领那笔工钱（钱是白发的），
     * 而新的那座城里她六天动不了。宁可让她把工做完。
     */
    if (this.st.work) {
      const left = Math.max(1, Math.ceil((Date.parse(this.st.work.until) - now.getTime()) / 86_400_000));
      return {
        text: `她在${this.cityName(this.st.work.cityId)}打短工（${this.st.work.gig}），还有 ${left} 天，`
          + '工钱是按天结的 —— 半路走了这几天白干。跟他说：等工做完再动身。',
        isError: true,
      };
    }

    /* 单 43：自有资金出游硬门槛——赶在引导跨城包车之前拦；返程回家在上面已分流、不受影响。 */
    const ownGate = this.lifeTravelGateCheck('go_to');
    if (!ownGate.ok) return { text: ownGate.reason, isError: true };

    if (isCrossCityCharterWord(modeWord)) {
      if (departWhen === 'tomorrow') {
        return {
          text: '跨城包车暂不支持预约明天出发，请到出发时再即时确认。',
          isError: true,
        };
      }
      const routeChk = canCrossCityCharter(from, dest);
      if (!routeChk.ok) {
        return { text: routeChk.reason ?? `${from.name}到${dest.name}没法跨城包车。`, isError: true };
      }
      const road = await estimateRoadKm(from, dest, this.cfg.amapKey);
      if (road.km < 20) {
        return {
          text: `${from.name}到${dest.name}公路里程约 ${road.km} 公里，不到跨城包车 20 公里起步门槛，市内打车或公交过去就行。`,
          isError: true,
        };
      }
      if (road.km > 5000) {
        return {
          text: `${from.name}到${dest.name}公路里程约 ${road.km} 公里，超出跨城包车 5000 公里上限，改坐飞机或分段走吧。`,
          isError: true,
        };
      }
      const srcHint = road.source === 'amap' ? '高德驾车里程' : '按公路系数估算';
      return {
        text: `跨城包车由「鱼鱼出行」接单，这里先不开启普通行程也不会重复扣路费（${from.name} → ${dest.name}，${srcHint} ${road.km} 公里）：\n`
          + `请改用鱼鱼出行依次调用（携带 \`service="charter"\`、\`to="${dest.name}"\`、\`toCityId="${dest.id}"\`、\`distanceKm=${road.km}\`）：\n`
          + `1. \`ride_quote\` 查跨城报价；\n`
          + `2. \`ride_request\` 向用户申请；\n`
          + `3. 用户同意后调用 \`ride_confirm\`（带 \`confirmCharter: true\`）。\n`
          + `包车启动后环游世界会自动进入在途并在结束时结算与切城，请勿再重复调用 \`journey_go_to\`。`,
      };
    }
    /*
     * 手上有约定。用 `activePledge` 而不是裸的 `st.pledge`：
     * 超过寻人窗口的那份约定别的分支一律当它不存在（`moveOn` 也不看），
     * 只有这里还认它的话，她就永远走不了 —— 一份早该作废的约定把她钉在原地。
     */
    const holdingPledge = this.activePledge(now);
    /** 目的地跟她答应过的是同一座城：约定不动，出发后推一条说清「只是换了走法」。 */
    let keptPledge: typeof holdingPledge = null;
    let shouldYieldPledge = false;
    if (holdingPledge) {
      const sameTrip = dest.id === holdingPledge.cityId
        || (holdingPledge.meetCityId !== undefined && dest.id === holdingPledge.meetCityId);
      if (sameTrip) {
        // G4/P8：保约手动出发前先核对终点/待会合点是否已迁入当前常住地，重合则保约停拍推冲突，零票零扣费零离队。
        if (this.st.phase === 'home' && hasHomePledgeConflict(holdingPledge, home.id)) {
          return this.blockHomePledgeGoTo(holdingPledge, home);
        }
        keptPledge = holdingPledge;
        if (departWhen === 'tomorrow') {
          return {
            text: `手头上已经跟${this.whoOfPledge(holdingPledge)}约好了要去${this.cityName(holdingPledge.cityId)}（赴约会自动安排出发，不用再用 \`when="tomorrow"\` 另立明天日程；若要改交通方式，省略 \`when\` 即可）。`,
            isError: true,
          };
        }
      } else {
        shouldYieldPledge = true;
      }
    }

    const km = Math.round(distanceKm(from, dest));
    const usable = usableModesFor(from, dest, km);
    if (!usable.length) {
      return {
        text: `${dest.name}从${from.name}这儿去不了（隔着海，或者两边没有能连上的交通）。`,
        isError: true,
      };
    }

    /* ---- 方式：他点名的、或者她自己挑 ---- */
    const wanted = modeWord.trim();
    let mode = null as (typeof usable)[number] | null;
    if (wanted) {
      const id = modeIdOf(wanted);
      if (!id) {
        return {
          text: `「${wanted}」不是她认得的交通方式。能用的有：${usable.map((m) => m.name).join('、')}。`,
          isError: true,
        };
      }
      mode = usable.find((m) => m.id === id) ?? null;
      if (mode?.id === 'car' && !this.effectiveHasLicense()) {
        const vehicle = /房车|旅居车/i.test(wanted) ? '开房车' : '自驾';
        return {
          text: this.hasLifeInstalled()
            ? `她在「模拟鱼生」里还没考下驾照，没法${vehicle}——得先去把驾照考出来，或者换别的交通方式。`
            : `还没考下驾照，没法${vehicle}——先在设置里开启有驾照，或者换别的交通方式。`,
          isError: true,
        };
      }
      if (!mode) {
        /*
         * 点名的那个不可用 —— **必须说清为什么**，而不是换成另一种。
         * 用户抱怨的正是「说好坐高铁，结果蹬自行车」。
         */
        const why = modeById(id);
        const reason = why && why.maxKm && km > why.maxKm
          ? `${km} 公里，${why.name}跑不了这么远（上限 ${why.maxKm} 公里）`
          : why?.needs === 'air'
            ? `${from.name}或${dest.name}没有机场`
            : why?.needs === 'rail'
              ? `${from.name}或${dest.name}不通铁路`
              : why?.needs === 'port'
                ? `${from.name}或${dest.name}没有码头`
                : '这一对城市之间这种走法不成立';
        return {
          text: `坐不了${why?.name ?? wanted}：${reason}。这趟能用的：${usable.map((m) => m.name).join('、')}。`
            + '换一种告诉他，别自己改。',
          isError: true,
        };
      }
    }

    const cross = from.country !== dest.country;
    const afford = this.affordMode(km, 0.5, cross, { from, to: dest });
    if (mode && afford && !afford(mode)) {
      return {
        text: `钱不够坐${mode.name}（${km} 公里）。跟他说一声，或者挑便宜点的走法：`
          + `${usable.filter((m) => !afford || afford(m)).map((m) => m.name).join('、') || '眼下都买不起，得先在当地找份活'}。`,
        isError: true,
      };
    }

    if (departWhen === 'tomorrow' && mode?.id === 'plane' && this.noFly()) {
      return {
        text: '眼下盘缠吃紧，明天暂时没法订机票。换别的交通方式，或等手头宽裕些再安排吧。',
        isError: true,
      };
    }

    /*
     * 单 25（R1）：旅费意愿判定必须在任何状态写入之前跑完
     * （`shouldYieldPledge` 清约定、忙时写 `pendingDepart`、`tomorrow` 写预告都排在后面）。
     * `mode` 此时已解析完，失败直接 return isError 并给三条路。
     */
    let wcPass: { left: number | null; need: number; tier: string; floor: number } | null = null;
    if (this.travelWillingLeft() !== null) {
      const wc = this.travelWillingCheck({
        legs: this.travelWillingLegs(from, dest, km, true),
        days: STAY_DAYS_MIN,
        to: dest,
        kind: 'go_to',
        modeId: mode?.id,
      });
      if (!wc.ok) {
        if (departWhen === 'tomorrow') {
          return {
            text: `旅费档位不够，明天去${dest.name}这趟也先不排：${wc.reason}`
              + `（手上 ${wc.left} 元、约需 ${wc.need} 元、当前 ${wc.tier} 档、下限 ${wc.floor} 元）。`
              + '\n三条路，让他挑一条：① 换近一点的城；② 他补上差额（或把旅费档位调高）；③ 等她先攒钱/调低门槛再排。',
            isError: true,
          };
        }
        const leftNow = wc.left ?? 0;
        const gap = Math.max(0, wc.need - leftNow);
        const ledgerLine = `这趟账：往返路费加最少 ${STAY_DAYS_MIN} 天吃住约需 ${wc.need} 元，手上 ${leftNow} 元`
          + (gap > 0 ? `，差 ${gap} 元（当前 ${wc.tier} 档，下限 ${wc.floor} 元）。` : `，走完大约还剩 ${leftNow - wc.need} 元。`);
        const path3 = '三条路，让他挑一条：① 换近一点的城（当前档位能走的更近）；② 他补上差额（或把旅费档位调高）；③ 调低门槛/先在家攒钱再出门。';
        const lead = wc.tier === 'stay'
          ? `钱不够，这趟先不走：${wc.reason}`
          : `旅费档位不够，这趟先不走：${wc.reason}`;
        return {
          text: `${lead}\n${ledgerLine}\n${path3}`
            + '\n跟他说清当前档位与差额，别自己硬走 —— 走到一半钱不够，房和票都得退，那不是省钱，是折腾。',
          isError: true,
        };
      }
      wcPass = wc;
    }

    /*
     * **这地方她以前到过没有**（2026-11-24 读者报告：「反复去同一个地方硬说自己没去过」）。
     *
     * 出发之后 `everVisited` 才会更新，所以要在动身之前问。
     * 回执里点一句，省得她把回访说成头一回 —— 那是她随口编，不是世界给的事实。
     */
    if (shouldYieldPledge && holdingPledge) {
      const where = this.cityName(holdingPledge.cityId);
      const who = this.whoOfPledge(holdingPledge);
      const clearAsk = Boolean(this.st.ask && (
        (this.st.ask.kind === 'depart' && this.st.ask.pledgeInviteId === holdingPledge.inviteId)
        || (this.st.ask.kind === 'accept' && this.st.ask.inviteId === holdingPledge.inviteId)
      ));
      const clearPending = Boolean(this.st.pendingDepart?.pledgeInviteId === holdingPledge.inviteId);
      this.st = {
        ...this.st,
        pledge: null,
        ...(clearAsk ? { ask: null } : {}),
        ...(clearPending ? { pendingDepart: null } : {}),
      };
      // F1：用户手动改道让位清约时，同步阻断同拍自动兜底（防止认领推送等待期间先买随机票）。
      this.skipHomeAutoThisTick = true;
      this.persist();
      await this.push(
        'journey.pledge',
        `pledge-yield-${holdingPledge.inviteId}`,
        `他改了目的地，和${who}约好去${where}那趟只能推了。`,
        'debounce',
      );
    }

    const beenThere = this.st.everVisited.includes(dest.id);

    if (departWhen === 'tomorrow') {
      const local = localMoment(now, from.tz);
      this.st = {
        ...this.st,
        announceDepartOn: local.dateKey,
        announceCityId: dest.id,
        announceModeId: mode?.id ?? null,
        announceModeWord: wanted || null,
        announceReturn: false,
        returnReason: null,
      };
      this.persist();
      const modeLabel = mode ? `坐${mode.name}` : '按路上情况选合适交通';
      await this.push(
        'journey.departing',
        `depart-plan-${local.dateKey}-${dest.id}-${mode?.id ?? 'auto'}`,
        `约好明天走了。今天继续留在${from.name}，明天早上从${from.name}去${dest.name}（${modeLabel}，直线约 ${km} 公里）。`
          + '\n（还没上车，要改去向可再说，想多留一天就用 journey_stay。）',
        'debounce',
      );
      return {
        text: `已定好明天动身：明天从${from.name}前往${dest.name}（${modeLabel}，约 ${km} 公里）。今天继续留在${from.name}，明天当地 08:00 后再按这个安排出发；还没买票上车，如需变更可用 \`journey_stay\` 撤回或重定。`
          + (beenThere ? `\n（${dest.name}之前到过 —— 到了也是「又来」，不是头一回。）` : ''),
      };
    }

    /*
     * ---- 生活层还没收尾：等她做完再走（2026-12-11 Mr.Q）----
     *
     * 原话：「life 里还在吃饭，journey 一出发 life 这边还在吃饭……
     * 接到 journey 旅行命令后至少把 life 这边的活干完啊」。
     *
     * 自动出发那条路早就挡了（tick 的 home 分支里 `lifeBusyUntilMs() > nowMs → return`），
     * 可他点名走的是这条 `manual` 路 —— 一条挡都没有，于是人饭吃到一半就上车了。
     *
     * **挡回来不等于把他的命令丢掉**：记进 `pendingDepart`，等她这一格到点，
     * 巡检自己补发这一趟。他不用再说第二遍。
     */
    const realNowMs = this.realNow().getTime();
    const lifeBusyMs = this.lifeBusyUntilMs();
    if (lifeBusyMs > realNowMs) {
      const sch = this.readLifeSchedule();
      const doing = sch?.asleepUntilMs > realNowMs
        ? '还在睡'
        : `正在「${sch?.activity?.label ?? '忙生活里的事'}」`;
      const waitMin = Math.max(1, Math.ceil((lifeBusyMs - realNowMs) / 60_000));
      /* 在家出发：记进 pending，到点由巡检补发 —— 他不用再说一遍。 */
      if (this.st.phase === 'home') {
        this.st = {
          ...this.st,
          pendingDepart: {
            kind: 'depart',
            toId: dest.id,
            modeId: mode?.id ?? null,
            modeWord: wanted || null,
            afterMs: lifeBusyMs,
            reason: doing,
            ...(keptPledge ? {
              pledgeInviteId: keptPledge.inviteId,
              originPhase: 'home' as const,
              originCityId: home.id,
            } : {}),
          },
        };
        this.persist();
        return {
          text: `她这会儿${doing}，还有约 ${waitMin} 分钟才收尾 —— 这一趟先不动身。`
            + `\n去${dest.name}已经排上了：等她这一格做完，巡检会自己补发，不用你再说一遍。`
            + '\n跟他讲清：不是不去，是等她把手头这件事做完。别把「还没走」说成「不想去」。',
        };
      }
      /*
       * 人在异地（`stay`）：这一段路要重排当天行程、退房、退车，不是记一格就能补的，
       * 所以不排 pending，明说「等她收尾再叫」—— 别留下一个永远不该补发的待办。
       */
      return {
        text: `她这会儿${doing}，还有约 ${waitMin} 分钟才收尾。人在${this.cityName(this.st.hereId)}，`
          + '这一趟要退房退车、重排今天剩下的事，不是记一笔就能补的 —— 等她做完再叫她一次，这段先不动。'
          + '\n跟他讲清：不是不去，是等她把手头这件事做完。',
      };
    }

    /*
     * ---- 出门前的账本体检（2026-12-11 Mr.Q：「肥鱼出去旅游都不看自己有多少钱嘛」）----
     *
     * 原来这条 `manual` 路上只有 `affordMode` 判「这张票买不买得起」，
     * 判据是余钱的一半 —— 票钱过了就出发，**整趟要吃要住要玩的钱没人算**，
     * 也不告诉她（更不告诉他）。于是出现「钱还没攒够人就走了，他反过来补零花钱」。
     *
     * 这里补一版整趟账：往返路费 + 最少停留天数的吃住。
     * 两条线的处理不一样：
     *  · 差得远（连一半都凑不上）→ **不走**，把差额和三条路摆给他，别硬撑；
     *  · 差一点 → 照走（他点名的），但回执里必须把账摊开，让他知道走完还剩多少。
     */
    let ledgerLine: string;
    if (wcPass) {
      const leftNow = wcPass.left ?? 0;
      const gap = Math.max(0, wcPass.need - leftNow);
      ledgerLine = `这趟账：往返路费加最少 ${STAY_DAYS_MIN} 天吃住约需 ${wcPass.need} 元，手上 ${leftNow} 元`
        + (gap > 0 ? `，差 ${gap} 元（当前 ${wcPass.tier} 档，下限 ${wcPass.floor} 元）。` : `，走完大约还剩 ${leftNow - wcPass.need} 元。`);
    } else {
      const budget = this.homeDepartAffordable(from, dest, km);
      ledgerLine = budget.left === null
        ? '（没记账：这趟不按钱算，别跟他报预算。）'
        : budget.ok
          ? `这趟账：往返路费加最少 ${STAY_DAYS_MIN} 天吃住约需 ${budget.need} 元，手上 ${budget.left} 元，走完大约还剩 ${budget.left - budget.need} 元。`
          : `这趟账：往返路费加最少 ${STAY_DAYS_MIN} 天吃住约需 ${budget.need} 元，手上只有 ${budget.left} 元，差 ${budget.need - budget.left} 元。`;
      if (budget.left !== null && !budget.ok && budget.left < budget.need * 0.5) {
        return {
          text: `钱差得太远，这趟先不走：往${dest.name}往返路费加最少 ${STAY_DAYS_MIN} 天吃住约需 ${budget.need} 元，`
            + `她手上只有 ${budget.left} 元，差 ${budget.need - budget.left} 元。`
            + '\n三条路，让他挑一条：① 换座近一点的城；② 到了只待一两天就回；③ 他补上差额（或把「旅行花她的钱」关掉、由他出）。'
            + '\n别自己硬走 —— 走到一半钱不够，房和票都得退，那不是省钱，是折腾。',
          isError: true,
        };
      }
    }

    if (this.st.phase === 'home') {
      await this.depart(now, true, {
        to: dest,
        mode: mode ?? undefined,
        modeWord: wanted,
        ...(keptPledge ? {
          pledgeInviteId: keptPledge.inviteId,
          originPhase: 'home',
          originCityId: home.id,
        } : {}),
      });
    } else {
      await this.moveOn(now, from, { to: dest, mode: mode ?? undefined, modeWord: wanted });
    }

    if (this.st.phase !== 'traveling' || !this.st.leg) {
      return { text: `没能动身（${from.name} → ${dest.name}）。看一眼日志，别自己编一句「出发了」。`, isError: true };
    }

    const leg = this.st.leg;
    const real = modeById(leg.modeId);
    /*
     * 同一座城、只换了走法：约定留着，但要留一条痕迹。
     * 不推的话，面板和模型都以为「什么都没发生」，而同行那条线其实还在。
     * 只在点明了交通方式时推 —— 没点名就只是又去了一趟同一座城，说它没意义。
     */
    if (keptPledge && wanted) {
      await this.push(
        'journey.pledge',
        `pledge-keep-${keptPledge.inviteId}`,
        `目的地没变，还是${dest.name}；改坐${real?.name ?? leg.modeId}去，`
          + `和${this.whoOfPledge(keptPledge)}的同行还作数。`,
        'debounce',
      );
    }
    return {
      text: `出发了：${from.name} → ${dest.name}，${real?.name ?? leg.modeId}，${leg.km} 公里，`
        + `${humanHours(leg.durationWorldHours)}。`
        + (beenThere ? `\n（${dest.name}她以前到过 —— 这是「又来」，不是头一回。）` : '')
        + (wanted && leg.modeId !== modeIdOf(wanted) ? '（他要的那种走法用不了，已换成这种，记得说一声。）' : '')
        /*
         * 账要跟她一起出门：钱够也报、差一点也报。
         * 报出来他才看得见「这趟花的是谁的钱、走完还剩多少」，不用等余额见底才发现。
         */
        + `\n${ledgerLine}`
        + '这件事该跟他说一句 —— 说清去哪、怎么去、大概多久、这趟花多少。',
    };
  }


  /**
   * 改签 —— 她已经在这段路上，目的地不变，换一种走法（2026-11-16）。
   *
   * ## 为什么这件事必须有退票
   *
   * 票在出发时买了（`buyTicket`）。改签意味着**旧票作废、新票另买**，
   * 所以这一路必然一次 `refundFare` + 一次 `buyTicket`。
   * 退多少由 `refundFare` 定：全额，不扣手续费（Mr.Q：「全退吧，这个不必模仿现实」）。
   *
   * ## 新腿按此刻重算
   *
   * `arriveAt` 会跟着走法变（成都→苏州高铁 11 小时、飞机 2.5 小时）——
   * 沿用旧腿的到达时刻就是「换了飞机却还按火车的时刻到」。
   * 人还在出发地，所以 `departedAt = now` 不违和：她的新车就是这时候开的。
   */
  private async rebookLeg(
    now: Date,
    dest: City,
    modeWord: string,
  ): Promise<{ text: string; isError?: boolean }> {
    const leg = this.st.leg;
    const from = leg ? this.cityOrNull(leg.fromId) : null;
    if (!leg || !from) {
      return { text: '她这一段的起点认不出来了，改不了 —— 跟他说一声。', isError: true };
    }
    const here = modeById(leg.modeId)?.name ?? leg.modeId;
    const wanted = modeWord.trim();
    if (!wanted) {
      /*
       * 只报了一次同一座城、没说要换走法。
       * 这里**不能默默什么都不做** —— 她会以为「他知道我在路上了」，而用户以为改签生效了。
       */
      return {
        text: `她正在往${dest.name}的路上（${here}），这一段本来就是去那儿。`
          + '要换走法就把方式说出来（`mode`），不说就这一程不动。',
        isError: true,
      };
    }
    const id = modeIdOf(wanted);
    if (!id) {
      return { text: `「${wanted}」不是她认得的交通方式。`, isError: true };
    }
    if (id === leg.modeId) {
      return { text: `这一程本来就是${here}，不用改签。`, isError: true };
    }
    const usable = usableModesFor(from, dest, leg.km);
    const mode = usable.find((m) => m.id === id);
    if (mode?.id === 'car' && !this.effectiveHasLicense()) {
      const vehicle = /房车|旅居车/i.test(wanted) ? '房车' : '自驾';
      return {
        text: this.hasLifeInstalled()
          ? `她在「模拟鱼生」里还没考下驾照，改签不了${vehicle}——先考下驾照再开，这一程换别的走法。`
          : `还没考下驾照，改签不了${vehicle}——先考下驾照再开，这一程换别的走法。`,
        isError: true,
      };
    }
    if (!mode) {
      const why = modeById(id);
      const reason = why?.maxKm && leg.km > why.maxKm
        ? `${leg.km} 公里，${why.name}跑不了这么远（上限 ${why.maxKm} 公里）`
        : why?.needs === 'air'
          ? `${from.name}或${dest.name}没有机场`
          : why?.needs === 'rail'
            ? `${from.name}或${dest.name}不通铁路`
            : why?.needs === 'port'
              ? `${from.name}或${dest.name}没有码头`
              : '这一对城市之间这种走法不成立';
      return {
        text: `这段改不了${why?.name ?? wanted}：${reason}。`
          + `这一程能用的：${usable.map((m) => m.name).join('、')}。跟他说清楚，别自己换个方式。`,
        isError: true,
      };
    }
    /*
     * 买不买得起新票 —— 按**现价**判，不是按旧票抵完之后的余钱。
     * 退款是结果，不是筹码：先看这一张买不买得起，买不起就别退旧票。
     */
    /* 单 43：自有资金出游硬门槛，返程票改签豁免。 */
    const rebookGate = this.st.returning || this.st.leg?.toId === this.resolveHome().city.id
      ? null : this.lifeTravelGateCheck('rebook');
    if (rebookGate && !rebookGate.ok) return { text: rebookGate.reason, isError: true };
    /* 单 25：stay 档不接新段；short 及以下不改坐飞机、不升舱。 */
    const willInfo = typeof this.travelWillingTierInfo === 'function' ? this.travelWillingTierInfo() : null;
    if (willInfo?.tier === 'stay') {
      return {
        text: `当前旅费 ${willInfo.left} 元属于 stay 宅家档（下限 ${willInfo.c.stay} 元）：这段先不改签，也别接新的一段 —— 先攒钱或补差额。`,
        isError: true,
      };
    }
    if (willInfo && (willInfo.tier === 'near' || willInfo.tier === 'short') && mode.id === 'plane') {
      return {
        text: `当前旅费 ${willInfo.left} 元属于 ${willInfo.tier} 档（下限 ${willInfo.tier === 'short' ? willInfo.c.short : willInfo.c.stay} 元）：本档不坐飞机，这段改不了飞机票，继续坐原来的走法。`,
        isError: true,
      };
    }
    const afford = this.affordMode(leg.km, 0.5, from.country !== dest.country, { from, to: dest });
    if (afford && !afford(mode)) {
      return {
        text: `改签的钱不够：这一段${mode.name}要 `
          + `${Math.round(this.fareOf(mode.id, leg.km, from.country !== dest.country))} 块，`
          + '眼下账上不够。跟他说一声 —— 原来那张票她先留着。',
        isError: true,
      };
    }

    const refund = this.refundFare(leg);
    const noUpgrade = Boolean(willInfo && (willInfo.tier === 'near' || willInfo.tier === 'short'));
    const grade = noUpgrade
      ? gradesFor(mode, leg.km, { from, to: dest })[0]
      : this.pickSeatFor(mode.id, leg.km, this.legCrossBorder({ fromId: from.id, toId: dest.id } as Journey), wanted, { from, to: dest });
    // 单 41 复核：回滚基点必须在 buyTicket 之前捕获（buyTicket 内部 addSpent 已改 spent）。
    const purchaseState = this.st;
    const purchasePlan = this.plan;
    const fresh = this.buyTicket(buildJourney({
      from, to: dest, mode, km: leg.km, at: now, speed: this.speedNow(), grade,
    }));
    this.st = { ...this.st, leg: fresh };
    if (!this.persistPurchase(purchaseState, purchasePlan)) {
      return { text: '改签状态没能落盘，这一趟原样保留，没有写新票。', isError: true };
    }

    const left = humanHours(fresh.durationWorldHours);
    await this.push(
      'journey.rebook',
      `rebook-${fresh.id}`,
      `改签了：${from.name} → ${dest.name} 从${here}换成${mode.name}。`
        + (refund > 0 ? `原来那张票退了 ${refund} 块，退的全额。` : '')
        + `剩下的路 ${left}。`,
      'flush',
    );
    return {
      text: `改签好了：${from.name} → ${dest.name}，${here} → ${mode.name}，`
        + (refund > 0 ? `旧票退了 ${refund} 块（全额），` : '')
        + `新票 ${Math.round(fresh.fare ?? 0)} 块，还要 ${left}。`
        + '跟他说一句：换成了什么、什么时候到。',
    };
  }

  /**
   * 只记走法，不动身 —— 他还说了要不要走，只是把「怎么去」定下来。
   *
   * 返回 `null` 表示这次记不下来（走法不可用 / 买不起），由调用方按正常出发处理 ——
   * 不在这里替她决定，也不静默吞掉他的话。
   */
  private async rebookMode(
    now: Date,
    pledge: Pledge,
    dest: City,
    modeWord: string,
  ): Promise<{ text: string; isError?: boolean } | null> {
    const from = this.cityOrNull(this.st.hereId) ?? this.resolveHome().city;
    const km = Math.round(distanceKm(from, dest));
    const id = modeIdOf(modeWord);
    if (!id) return { text: `「${modeWord}」不是她认得的交通方式。`, isError: true };
    const usable = usableModesFor(from, dest, km);
    const mode = usable.find((m) => m.id === id);
    if (mode?.id === 'car' && !this.effectiveHasLicense()) {
      const vehicle = /房车|旅居车/i.test(modeWord) ? '房车' : '自驾';
      return {
        text: this.hasLifeInstalled()
          ? `她在「模拟鱼生」里还没考下驾照，去${dest.name}定不了${vehicle}——先考下驾照再定，或者换别的走法。`
          : `还没考下驾照，去${dest.name}定不了${vehicle}——先考下驾照再定，或者换别的走法。`,
        isError: true,
      };
    }
    if (!mode) {
      const why = modeById(id);
      return {
        text: `去${dest.name}坐不了${why?.name ?? modeWord}：`
          + `这一程能用的有 ${usable.map((m) => m.name).join('、')}。`
          + '他只是说走法，那就把能用的告诉他 —— **别改成立刻出发**。',
        isError: true,
      };
    }
    /* 单 43：自有资金出游硬门槛，返程走法豁免。 */
    const modeGate = this.st.returning ? null : this.lifeTravelGateCheck('rebook_mode');
    if (modeGate && !modeGate.ok) return { text: modeGate.reason, isError: true };
    /* 单 25：记走法前过意愿分档（stay 不接新段；short 及以下不选飞机/超档）。 */
    if (typeof this.travelWillingTierInfo === 'function' && this.travelWillingTierInfo()) {
      const wc = this.travelWillingCheck({
        legs: this.travelWillingLegs(from, dest, km, true),
        days: pledge.days,
        to: dest,
        kind: 'rebook',
        modeId: mode.id,
      });
      if (!wc.ok) {
        return {
          text: `当前旅费档位不答应这种走法：${wc.reason}`
            + `（当前 ${wc.tier} 档、下限 ${wc.floor} 元，手上 ${wc.left} 元、约需 ${wc.need} 元）。`,
          isError: true,
        };
      }
    }
    const afford = this.affordMode(km, 0.5, from.country !== dest.country, { from, to: dest });
    if (afford && !afford(mode)) {
      return {
        text: `${mode.name}这一程要 ${Math.round(this.fareOf(mode.id, km, from.country !== dest.country))} 块，`
          + '账上不够。跟他说实话，别答应下来。',
        isError: true,
      };
    }
    this.st = { ...this.st, pledge: { ...pledge, modeId: mode.id } };
    this.persist();
    return {
      text: `记下了：去${dest.name}那一趟按${mode.name}走，跟${this.whoOfPledge(pledge)}的约定还作数。`
        + `**她还没动身** —— 别顺口说她已经在路上了。`,
    };
  }

  /**
   * 某一趟的目标正好就是约定里那一站 → 返回那份约定。
   *
   * 为什么需要它：`depart` / `moveOn` 里那个 `pledged` 变量在**他点了名**时是 `null`
   * （`opts.to ? null : activePledge(...)`）。于是「他先说过坐飞机、后来又点了同一座城
   * 但没再提方式」时，记下的走法就丢了（2026-11-16 自查）。
   */
  private pledgeFor(to: City): Pledge | null {
    const p = this.activePledge(this.worldNow());
    if (!p) return null;
    return this.pledgeStop(p) === to.id ? p : null;
  }

  /**
   * 约定里点名的走法，可用就照它走。
   *
   * 为什么还要校验：约定可能是几天前记下的，中间城市数据或钱都变了。
   * 不可用就退回 `null`，让 `pickMode` 正常挑 —— 计划落空不该卡住整趟行程。
   */
  private pledgedMode(
    pledge: Pledge | null,
    from: City,
    to: City,
    km: number,
  ): TravelMode | null {
    if (!pledge?.modeId) return null;
    const usable = usableModesFor(from, to, km);
    const mode = usable.find((m) => m.id === pledge.modeId);
    if (!mode) return null;
    // 单 41 退修：约定里记的走法也要服从禁飞/驾照，不能绕过 pickMode 的约束。
    if (mode.id === 'plane' && this.noFly()) return null;
    if (mode.id === 'car' && !this.effectiveHasLicense()) return null;
    const afford = this.affordMode(km, 0.5, from.country !== to.country, { from, to });
    if (afford && !afford(mode)) return null;
    return mode;
  }


  /* ---------------- 指示灯 ---------------- */

  /**
   * 四条链路的状态。
   *
   * 宿主的灯每 500ms 轮询一次，所以这里必须极轻 —— 只读内存里的标记，
   * 听歌那条因为要读文件，加了 2 秒缓存（否则每 500ms 做六次 statSync）。
   *
   * **注意灯不是健康检查。** 它说的是「上一次发生了什么」：
   * 天气没网时也会是红，照片没配接口是灰而不是红（那不是故障，是没启用）。
   */
  private accumulateOnlineMs(now: Date, realNowMs: number): void {
    const prev = this.lastOnlineCountMs;
    this.lastOnlineCountMs = realNowMs;
    if (prev <= 0 || this.st.phase !== 'staying') return;
    const delta = realNowMs - prev;
    if (delta <= 0 || delta > AWAY_CROSS_MIN_MS) return;
    const city = this.cityOrNull(this.st.hereId) ?? this.resolveHome().city;
    const dateKey = localMoment(now, city.tz).dateKey;
    const scaledDelta = delta * this.speedNow();
    const curMap = { ...(this.st.onlineDayMs ?? {}) };
    curMap[dateKey] = Math.min(86_400_000, (curMap[dateKey] ?? 0) + scaledDelta);
    const maxKeep = Math.max(400, (Number(this.cfg.maxTripWeeks) || 12) * 7 + 14);
    const keys = Object.keys(curMap).sort();
    if (keys.length > maxKeep) {
      for (const k of keys.slice(0, keys.length - maxKeep)) delete curMap[k];
    }
    this.st = { ...this.st, onlineDayMs: curMap };
  }

  private async flushPendingStayReview(
    now: Date,
    here: City,
    localNow: number,
    dateKey: string,
    lifeSch: ReturnType<JourneyWorld['readLifeSchedule']> | null,
  ): Promise<void> {
    if (this.awayReviewMs < 90 * 60_000) return;
    if (!this.plan || this.plan.dateKey !== dateKey) {
      await this.rebuildPlan(now, 'full', 0, here);
    }
    await this.syncPlanWithLife(now, here, lifeSch);
    await this.advanceBeats(now, here, localNow, dateKey);
  }

  private willEmitStayReview(now: Date): boolean {
    if (this.st.phase !== 'staying' || this.awayReviewMs < 90 * 60_000) return false;
    const here = this.cityOrNull(this.st.hereId);
    if (!here) return false;
    const moment = localMoment(now, here.tz);
    if (this.st.stayDateKey !== moment.dateKey) {
      return moment.decimal >= 9;
    }
    const plan = this.plan;
    if (!plan) return false;
    const r = this.st.rest;
    const resting = r && r.dateKey === moment.dateKey;
    const due = plan.beats.filter((b) => b.at <= moment.decimal && !(resting && b.kind === 'activity' && b.at >= r.from));
    if (!due.length) return false;
    const last = due[due.length - 1];
    if (last.kind === 'arrive') return false;
    const key = `${moment.dateKey}|${last.kind}|${last.at}`;
    if (key === this.st.lastBeatKey) return false;
    /* 与 advanceBeats 同口径：持久去重 + 同日单调水位，避免特殊重建下预判与实际投递打架。 */
    if ((this.st.sentBeatKeys ?? []).includes(key)) return false;
    const prevParts = this.st.lastBeatKey ? String(this.st.lastBeatKey).split('|') : null;
    const pushedAt = prevParts && prevParts[0] === moment.dateKey && Number.isFinite(Number(prevParts[2]))
      ? Number(prevParts[2]) : null;
    if (pushedAt !== null && last.at <= pushedAt + 1e-6) return false;
    const prevKey = this.st.lastBeatKey;
    let fullMissed = due;
    if (prevKey && prevKey.startsWith(`${moment.dateKey}|`)) {
      const prevIdx = due.findIndex((b) => `${moment.dateKey}|${b.kind}|${b.at}` === prevKey);
      if (prevIdx >= 0) fullMissed = due.slice(prevIdx + 1);
      else {
        const prevAt = Number(prevKey.split('|')[2]);
        fullMissed = Number.isFinite(prevAt) ? due.filter((b) => b.at > prevAt) : due;
      }
    } else {
      fullMissed = due.filter((b) => b.kind !== 'wake' && b.kind !== 'arrive');
    }
    const hasDayContent = fullMissed.some(
      (b) => b.kind === 'activity' || b.kind === 'sunrise' || b.kind === 'breakfast' || b.kind === 'lunch' || b.kind === 'dinner',
    );
    return hasDayContent && (
      fullMissed.length >= 2
      || (fullMissed.length === 1 && fullMissed[0].kind === 'activity' && moment.decimal - fullMissed[0].at >= 1.5)
    );
  }

  private npCache: { at: number; value: NowPlaying | null } | null = null;

}

Object.assign(
  JourneyWorld.prototype,
  socialMethods,
  photoMethods,
  planMethods,
  purseMethods,
  duoBridgeMethods,
  webUiMethods,
  dlc2Methods,
  mailTripMethods,
);
