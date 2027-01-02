/**
 * 行程状态 —— **只在本机**，永远不进同步盘。
 *
 * ## 为什么必须分开存
 *
 * 状态回答的是「她现在在哪」。两台机器共写这一份，后果不是报错，是**幻觉**：
 * 回家打开电脑，看到的是公司那台三天前的位置，还在把真正的位置盖掉。
 * 音乐扩展那边踩过同一个坑（两条机器共写「她以为你在听什么」），结论一样：
 *
 *   日记（发生过的事）→ 可以跟着人走
 *   行程（现在怎么样）→ 只在本机
 *
 * ## 写入一律原子
 *
 * 先写 `.tmp` 再 rename。断电或强杀落在中间时，读者看到的要么是旧文件、要么是新文件，
 * 不会看到半个 JSON。半截 JSON 的后果不是「丢了今天」，是**她突然不知道自己在哪**，
 * 然后从家里重新出发。
 */
import { clipText } from './text.ts';
import {
  existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { migrateLegacyFile, type FileMigrationResult } from './data-migration.ts';
import type { Journey } from './plan/journey.ts';
import { cityById, cityByName } from './geo/cities.ts';
import type { ModeId } from './geo/modes.ts';
import { modeById } from './geo/modes.ts';
import { normalizeMailTripsState, normalizeMailTripInboxIds, type MailTripRecord } from './mail-trip.ts';
import { APPLIED_KEEP, type RideApplied } from './bridge.ts';
import { toCents, type LifeTravelGatePolicy } from './travel-gate.ts';
// 伙伴记忆跟着人走，和「去过 / 想去 / 花销」同一份文件。
import {
  normalizePets, normalizeTaste, emptyTaste,
  type PetsMap, type TasteMap,
} from './travel-memory.ts';
import { ROOM_TYPE_IDS, roomTypeForTier, roomTypeOf, type RoomTypeId } from './plan/lodging.ts';
import { TRAVEL_SLEEP_TTL_MS, type TravelSleepSlice, type ValidSleepSegment } from './sleep-arbitration.ts';

export type Phase = 'home' | 'traveling' | 'staying';

/**
 * 世界时钟基准。
 *
 * ## 为什么需要它
 *
 * 第一版把倍速只用在「路程时长」上（`到达 = 出发 + 时长/倍速`），于是 24x 下
 * 她坐车十七分钟就到了，然后在目的地按**真实时间**待两三天 —— 那个「加速」是假的，
 * 只让车跑得快而已。真正要压的是整个世界的时间流。
 *
 * 做法：世界时刻 = 基准世界时刻 + (真实时刻 - 基准真实时刻) × 倍速。
 * 所有旅行相关的计算（当地几点、是否到站、待了几天）全部用世界时刻，
 * 真实时刻只用于事件时间戳和日志。
 *
 * 改倍速时重设基准，且**保持世界时间连续** —— 否则 1x 切 24x 会让她瞬间跳过两周。
 */
export interface ClockBase {
  readonly realEpoch: string;
  readonly worldEpoch: string;
  readonly speed: number;
}

/**
 * 正在打的那份短工。
 *
 * 只在「记账开着 + 填了预算 + 钱快到见底」时才会出现。
 *
 * 为什么要这个东西：预算原来是**软约束** —— 它只影响住哪家、坐什么车，
 * 不影响总量。2026-11-02 用模拟跑 144 个世界天，预算 3000 花掉 16.9 万，
 * 因为她照样一趟趟坐跨洲航班。钱见底之后真实的背包客不会继续飞，
 * 会先省（住便宜、坐硬座），再停下干几天活，攒够了接着走。
 */
export interface WorkStay {
  /** 在哪儿干。**不跟着走** —— 换城市就没有「打零工」这回事了。 */
  readonly cityId: string;
  /** 开工那天（当地日期）。面板上「第几天」靠它算。 */
  readonly startedOn: string;
  /** 干到这个**世界时刻**（ISO）收工。到点自动结束，不需要再看钱。 */
  readonly until: string;
  /** 日薪（元）。跨天结算，直接从 spent 里扣。 */
  readonly pay: number;
  /** 干的什么活。开工那天定下，之后不再变 —— 不然每天换个说法就成了样板戏。 */
  readonly gig: string;
}

/**
 * 这一趟是怎么结束的。详见 `TripState.homeReason`。
 *
 * 单独提成类型，是因为它要被三处读到：事件正文、`journey_now`、以及
 * 「回家后马上又出门」那条判断 —— 各写各的字符串迟早会漂。
 */
export type HomeReason = 'done' | 'limit' | 'broke' | 'called';

const HOME_REASONS: readonly string[] = ['done', 'limit', 'broke', 'called'];

/** 存盘里读回来的原因要验一遍：认不出的就当没有，别让一个坏值一路传到日记里。 */
export const isHomeReason = (x: unknown): x is HomeReason =>
  typeof x === 'string' && HOME_REASONS.includes(x);

/**
 * 答应了谁的邀约 —— **这是一份承诺，不是一条消息**。
 *
 * ## 为什么要落盘
 *
 * 邀约这件事的语义是「我明天跟你一起去拉萨，在那儿待三天」。它不是一次对话，
 * 而是一个要持续好几天、跨好几个巡检、还可能跨一次重启的**安排**。
 * 只放在内存里，重启之后她照样自己挑目的地，「答应」这件事就凭空消失了 ——
 * 而用户那边记得清清楚楚。
 *
 * 和 `wishes` 的区别：`wishes` 是「我想去」，这个是「我说好了要去」。
 * 前者可以一直不兑现，后者有期限、有天数、有对象。
 *
 * ## 三个时刻
 *
 * ```
 * acceptedAt   接下来（本地时刻，世界时间轴）
 * arrivedAt    到那儿了 —— 从这一刻起算「待几天」
 * （没有字段） 天数待满就走，算的时候现算
 * ```
 *
 * `days` 从**到达**起算而不是从接下起算：接完可能还要坐两天车，
 * 那两天不该算进「一起待的三天」里。
 */
export type PartyCheckStatus = 'arrived' | 'en_route' | 'bailed' | 'stale' | 'waiting';

export interface PartyCheckSnapshot {
  readonly checkedAt: string;
  readonly status: PartyCheckStatus;
  readonly summary: string;
}

export interface Pledge {
  /** 要去的那座城。 */
  readonly cityId: string;
  /** 在那儿待几天。 */
  readonly days: number;
  /** 谁邀的。**只有名字** —— 服务端也没给更多。 */
  readonly withPet: string;
  /**
   * 一起走的所有人（含上面那个）。
   *
   * 2026-11-05 之前一条邀约只能成一对，所以只存一个名字就够。现在一条邀约可以让
   * 最多三只鱼接（`MAX_PARTY - 1`），于是这里是一个列表。
   *
   * **老数据没有这一段** —— 读的时候当「只有 `withPet` 一个人」，不要拿空数组去覆盖。
   */
  readonly withPets?: readonly string[];
  /** 同行伙伴的 Hub petId 列表（按 petId 精准识别，不受昵称变更或同城 Top-20 截断限制）。 */
  readonly withPetIds?: readonly string[];
  /** 已完成 `metPet` 记忆记账的同伴 petId 列表（F5：与实时在场 `withPetIds` 彻底解耦）。 */
  readonly rememberedPetIds?: readonly string[];
  /** 旧档迁移时超出 `withPets` 展示名数量、尚待结合记忆与同行簿确认的历史成员 petId（H7）。 */
  readonly legacyUnverifiedPetIds?: readonly string[];
  /** 通知期或提交后发生冲突待核对时暂停自动调度（H2：恢复前须重验整趟）。 */
  readonly autoPaused?: boolean;
  /** 最近一次 Hub party-status 实时位置巡检快照。 */
  readonly partyCheck?: PartyCheckSnapshot;
  /** 那条邀约的编号。留在本地只是为了排查，不再回传。 */
  readonly inviteId: string;
  /** 接下这条的时刻（世界时刻 ISO）。过了期限还没到，就当没这回事。 */
  readonly acceptedAt: string;
  /** 接单的真实 UTC 毫秒（单 41）：发起方 90 分钟认领宽限用它，绝不用 worldNow()。 */
  readonly acceptedAtRealMs?: number;
  /** 已播报过的退队 petId（单 41）：增量播报新增退队者，不重播历史。 */
  readonly notifiedBailedPetIds?: readonly string[];
  /** 已知成员 petId（单 41）：主动同步新入队者进 withPets。 */
  readonly knownMemberPetIds?: readonly string[];
  /** 到那儿的时刻（世界时刻 ISO）。`null` = 还在路上或还没动身。 */
  readonly arrivedAt: string | null;
  /**
   * 约在哪儿见面（城市 id）。**缺省 = 就在 `cityId` 见**（加这一级之前的行为）。
   *
   * 2026-11-07。Mr.Q：「约好在哪个城市见面，然后一起走，最后从哪个城市一起分开」。
   * 三段里只多这一个字段：`cityId` 就是「一起走的那座城」，也就是最后分开的地方。
   *
   * 为什么要分开存：`cityId` 只够说「往哪儿走」，说不了「先去哪儿会合」。
   * 没有它，两个人各自按自己的路线往目的地走，到的时候可能差好几天，
   * 那就不叫「一起走」了。
   */
  readonly meetCityId?: string;
  /**
   * 到见面城的时刻。`null` = 还没到，还在等（或在往那儿赶）。
   *
   * 和 `arrivedAt` 分开记：到了见面城不等于「一起走」开始了 ——
   * 人可能在 M 等三天，那三天里 `arrivedAt` 还是 null。
   */
  readonly meetArrivedAt?: string | null;
  /** 在见面城里已经于同城名单看见约定同伴的时刻（排表/探针命中即记下，防早八点对方离线错失）。 */
  readonly meetSeenAt?: string | null;
  /** 赶路阶段累计扣除的大段停机离线世界毫秒数（单次停机 > 12 小时）。 */
  readonly pausedTravelMs?: number;
  /** 见面城等伴阶段累计扣除的大段停机离线世界毫秒数（单次停机 > 12 小时）。 */
  readonly pausedWaitMs?: number;
  /**
   * 他点名要的走法（缺省 = 动身时她自己挑）。
   *
   * 2026-11-16 读者报告引出来的。原来约定里**完全没有交通方式**：
   * 她答应和小岸一起去苏州，用户说「买机票吧，别再坐大半天火车」，
   * 唯一能表达的入口是 `journey_go_to`，而那玩意儿一调就动身 ——
   * 于是「改走法」只能被理解成「立刻出发」，人在成都安排好的下午全作废。
   *
   * 有了这一格，「同城 + 点名方式」才能落成「记下来，动身时按这个走」。
   * **它只是偏好，不是票**：动身时若那种走法不可用或买不起，仍按 `pickMode` 挑，
   * 并在回执里说清换了什么。
   */
  /** 单 37：同行期间当前住宿房型（换房/回滚同步刷新）。 */
  readonly roomTypeId?: string;
  readonly modeId?: ModeId;
  /** K2：接约时对方显式填写的交通方式标准化附注，仅供暂停恢复的意愿复核使用（绝不用于强买飞机票）。 */
  readonly willingModeId?: ModeId;
}

/**
 * 她问出口、但还没等到回答的一件事。
 *
 * ## 为什么要有这个
 *
 * 开了「出门等点头」（`askBeforeDepart`）之后，原来 `tick()` 里只有一句
 * `if (askBeforeDepart) return` —— 她**一次都不会自己走**，而且什么都不说。
 * 用户看到的是「这条鱼在家躺了半个月」。开关的本意是「先问我」，不是「永远不走」，
 * 而「问」这个动作在原来的代码里根本不存在。
 *
 * ## 为什么要落盘
 *
 * 问出去之后可能隔一整夜才被看见。只放内存，宿主一重启这张单子就没了 ——
 * 她会重新问一遍，或者干脆不问。两种都像坏了。
 */
export function newAskId(): string {
  return `ask-${randomBytes(8).toString('hex')}`;
}

function legacyAskId(o: Record<string, unknown>): string {
  const seed = [
    String(o.kind ?? ''),
    String(o.cityId ?? ''),
    String(o.inviteId ?? ''),
    String(o.pledgeInviteId ?? ''),
    String(o.askedAt ?? ''),
  ].join('|');
  return `ask-legacy-${createHash('sha256').update(seed).digest('hex').slice(0, 16)}`;
}

export interface Ask {
  /** 唯一卡片标识（R4 防换卡/跨窗口串卡误消费）。 */
  readonly askId: string;
  /** `depart` = 自己想出门；`accept` = 想接别人的邀约。 */
  readonly kind: 'depart' | 'accept' | 'away_depart';
  /** 想去的那座城。 */
  readonly cityId: string;
  /** 待几天（只有 `accept` 有）。 */
  readonly days: number | null;
  /** 邀约编号（只有 `accept` 有，留着排查，不回传）。 */
  readonly inviteId: string | null;
  /** 对方的名字（只有 `accept` 有）。 */
  readonly withPet: string | null;
  /** 对方留的那句话（只有 `accept` 有）。 */
  readonly note: string | null;
  /** 问出去的时刻（世界时刻 ISO）。 */
  readonly askedAt: string;
  /** `depart` 卡绑定的约定编号（普通出发为 null）。 */
  readonly pledgeInviteId?: string | null;
  /** 建卡时的阶段，用于复核卡片来源。 */
  readonly originPhase?: 'home' | 'staying' | 'traveling';
  /** 建卡时的出发城 ID（在家 = 当时家，停留 = 当时停留城）。 */
  readonly originCityId?: string | null;
  /** 经换卡、重建或读档恢复后为 true：禁止无标识单参盲消费。 */
  readonly requireAskId?: boolean;
}

/**
 * 租来的车分三档（2026-11-07）。
 *
 * Mr.Q：「租车也和酒店一样划分等级」。原来的租车只有一个价（200/天），
 * 无论她要的是代步还是想开得舒服一点，都是同一辆。
 *
 * 三个档的差别是**真的**：日租、油耗、以及她说出口时那辆车的名字。
 * `days === 0` 的白驾车（从家开出来的）没有档，按 `comfort` 算。
 */
export type CarTier = 'economy' | 'comfort' | 'luxury' | 'camper';

/**
 * 一格被改过的行程。
 *
 * `at` 是定位键 —— 同一份 `dateKey` + `cityId` 下，`at`（当地小数小时）就够唯一了：
 * 一天里不会有两个活动排在同一刻。
 */
/**
 * 一条「我们一起商量好想去」的行程。
 *
 * 只表达意向，不执行：她读到之后自己排进行程（判据见 `TripState.ownerPlans`）。
 * 城市已经过 `cityById` 校验，写不进不存在的地名。
 */
export interface OwnerPlanSegment {
  readonly id: string;
  readonly cityId: string;
  readonly cityName: string;
  /** 想待几天；0 = 看她自己。 */
  readonly days: number;
  /** 想去的地方 / 想做的事（自由文字，比如「坐一次地中海邮轮」）。 */
  readonly spot: string;
  readonly note: string;
  /** 谁提的：`owner` = 用户写的，`both` = 一起商量的。 */
  readonly source: 'owner' | 'both';
  readonly createdAt: string;
}

export interface PlanPatch {
  readonly dateKey: string;
  readonly cityId: string;
  /** 被改的那一格是几点（当地小数小时）。 */
  readonly at: number;
  /** 改成什么（`下午，故宫` 这种，带时段前缀）。 */
  readonly what: string;
  /** 新的地名。 */
  readonly spot: string;
  /**
   * 被换掉的那个地名。
   *
   * 重算之后「坐公交去颐和园」那格是照旧地名生成的，得靠它去找、再替换成新的 ——
   * 只改活动那格会留下「坐公交去颐和园」+「下午，故宫」这种自相矛盾的两行。
   */
  readonly fromSpot?: string;
  /**
   * 这一笔改的是哪一类格（2026-11-10 加）。
   *
   * 原来只认活动（`activity`）—— 一天里那两处景点。可「中午别吃面了」
   * 「早上别七点起」这些话同样落不了地，跟「想改景点改不了」是同一个毛病。
   *
   * 填了就按「时间 + 类型」精确改那一格；**不填仍按活动处理**，
   * 老状态文件读进来行为一个字不变。
   */
  readonly kind?: string;
  /**
   * 这一格挂的稳定预约餐 id（单 5）。顺延时原地更新 `at`、id 不变；
   * 改成非餐饮活动时清掉，防止重排后按旧预约继续结算。
   */
  readonly mealId?: string;
  /** 这一格是否已经递过一次五维反哺（单 5，随补丁贴回，重启不重发）。 */
  readonly lifeEffectSent?: boolean;
  /** 这一格待到几点（单 33：景点排布活动）。 */
  readonly until?: number;
  /** 是否为超时兜底写入的行程（单 33）。 */
  readonly fallback?: boolean;
  /**
   * 单 33 返修 R3：这条用户景点替换链最初替换掉的自动景点名。
   *
   * 连续替换且带自定义 `time` 时，`fromSpot` 只记上一手用户景点；
   * `rebuildPlan` 的 fresh 自动表里仍是**最初**自动景点，不带上它会认不出
   * 旧自动簇，导致 `rebuildPlan` 后旧景点与通勤/中段复活。老存档没有此字段。
   */
  readonly autoOriginSpot?: string;
}

/** 单 33：景点级访问账本条目。 */
export interface SpotVisit {
  readonly dateKey: string;
  readonly cityId: string;
  readonly spot: string;
}

/** 单 33：某天某半天的景点排布标记（提醒 / 兜底幂等）。 */
export interface SpotPlanMarker {
  readonly cityId: string;
  readonly reminderSentAt?: string;
  readonly fallbackPlannedAt?: string;
  readonly fallbackSpot?: string;
  readonly fallbackBeatAt?: number;
  readonly userPlannedAt?: string;
  readonly fallbackReplacedAt?: string;
}

/**
 * 旅途向 life 五维反哺的当日账本（单 5）。
 *
 * 必须落盘：行程会因刷新 / 换店重排，不持久化就会在重启后把同一顿饭、同一次泡澡
 * 再发一遍。键里带当地自然日，三个月前的旧项在 load 时统一清掉，防止 state 膨胀。
 */
export interface LifeEffectLedger {
  /** 已发过反哺的稳定键（预约餐用 `meal:${mealId}`，绝不拿易变的钟点当唯一键）。 */
  sentKeys: string[];
  /** 当天某城已经发过主洗浴（含常规洗漱保底）的键 `${dateKey}|${cityId}`。 */
  bathDoneDays: string[];
  /** 显式预约、待到点结算的进餐意图。 */
  scheduledMeals: Array<{
    mealId: string;
    dateKey: string;
    cityId: string;
    /** 当前计划钟点；顺延时原地更新。 */
    at: number;
    slotKind: 'breakfast' | 'lunch' | 'dinner' | 'beat';
    label: string;
    foodGain: number;
    socialGain: number;
    moodText?: string;
    /** 单 2.21 Bug-3：菜名与正餐归属，改餐次时据此认出「同一顿」原地改点（旧存档缺字段即向后兼容）。 */
    dish?: string;
    mealPeriod?: 'breakfast' | 'lunch' | 'dinner';
  }>;
}

/**
 * 这一次入住定下的那家店（2026-11-09）。
 *
 * ## 为什么必须记住
 *
 * 用户报的：「他怎么又自动改酒店」「改成锦江之星了」—— **他没让换。**
 *
 * 查下来：`plan` 会在日切、钱紧度变化时被清掉重建，而酒店是
 * `rollLodging(种子)` + `withHotel(附近查到的店)` 现算的，种子还含 `isTight()`。
 * 于是**过了零点就重新掷一次骰子** —— 同一家旅店住三晚，第二晚换了牌子。
 *
 * 判据：**酒店是「她住进去」这个动作的结果，不是每天重算的参数。**
 * 定了就定住，只有三种情况该变：用户让她换（`journey_lodging`）、换城市、她重新入住。
 */
/** 单 37：逐夜在途差价/退差。 */
export interface StayNightPendingDelta {
  readonly pendingId: string;
  readonly delta: number;
  readonly changeVersion: number;
  readonly targetRoomTypeId: string;
  readonly targetPrice: number;
}

/** 单 37 续验二轮：在途逐夜扣费/补结票据的持久化数据（崩溃后可按原 ID 幂等补写票文件）。 */
export interface PendingChargeRecord {
  amount: number;
  dateKey: string;
  changeVersion: number;
  note?: string;
  at?: string;
  tripId?: string;
  roomTypeId?: string;
  /** 该票是否由已住待结夜补结产生（被拒后可保留欠额有界重试）。 */
  settleDebt?: boolean;
  /** 已住待结补款此前被拒次数（用于有界重试）。 */
  settleRetryCount?: number;
  /** 原在途换房/补差 pendingId（审计关联）。 */
  settlePendingId?: string;
}

/** 单 37：逐夜计费台账（严格区分已确认实付与在途待付）。 */
export interface StayNightRecord {
  roomTypeId: string;
  price: number;
  confirmedPaidAmount: number;
  confirmedPendingIds: string[];
  refundedAmount: number;
  pendingDelta?: StayNightPendingDelta | null;
  consumed?: boolean;
  /** 在途的日常逐夜扣费（尚未收到 Life 终态回执）。 */
  pendingChargeIds?: string[];
  /** pendingChargeId → 该票原始金额、日期与完整待发数据（回执对账/补投用）。 */
  pendingCharges?: Record<string, PendingChargeRecord>;
  /** 单 37 续验二轮：在途换房/补差期间新建夜保存的换房前有效价/房型（rejected 回滚依据）。 */
  basePriceBeforePending?: number;
  baseRoomTypeBeforePending?: string;
}

/** 单 37：当前住宿挂起的换房（串行门控 + 失败/拒绝回滚快照）。 */
export interface PendingLodgingChange {
  readonly pendingId: string;
  readonly kind: 'travel_basic' | 'travel_refund';
  readonly stayKey: string;
  readonly changeVersion: number;
  readonly delta: number;
  readonly fromLodging: Record<string, unknown>;
  readonly toLodging: Record<string, unknown>;
  readonly targetRoomTypeId: string;
  readonly targetPrice: number;
  readonly nightDateKeys: string[];
  readonly paymentRefs?: { pendingId: string; dateKey: string }[];
  readonly refundKey?: string;
  readonly compKey?: string;
  readonly requestedAtMs: number;
  readonly rollbackSnapshot: {
    readonly lodging: StayLodging | null;
    readonly planLodging: Record<string, unknown> | null;
    readonly spent: number;
    readonly stayNights: Record<string, StayNightRecord>;
    readonly pledgeRoomTypeId: string | null;
    readonly hadPledge: boolean;
  };
}

/** 单 37：多趟离线归途带回队列条目（只写文字摘要与场景标签，不暴露像素）。 */
export interface ReturnBundleItem {
  readonly bundleItemId: string;
  readonly kind: 'souvenir' | 'photo' | 'tasteNote' | 'specialtyPack';
  readonly [k: string]: unknown;
}

export interface ReturnBundle {
  readonly tripId: string;
  readonly returnAt: string;
  readonly homeCityId: string;
  readonly souvenirs: readonly ReturnBundleItem[];
  readonly photos: readonly ReturnBundleItem[];
  readonly tasteNotes: readonly ReturnBundleItem[];
  readonly specialtyPacks: readonly ReturnBundleItem[];
}

/** 单 37 续验返修：待结夜（在途换房/补差期间跨零点已住但未结算的夜；终态后按最终有效价格补结欠额）。 */
export interface PendingSettleNight {
  readonly dateKey: string;
  /** 标记待结时所属在途换房/补差 pendingId（审计匹配；终态后按 rec.price 最终有效价结算）。 */
  readonly pendingId?: string;
  readonly changeVersion?: number;
  /** 单 37 续验二轮：补款被拒后的已重试次数（有界重试；跨重启保真）。 */
  readonly retryCount?: number;
  readonly lastRejectReason?: string;
  readonly lastAttemptId?: string;
  /**
   * 单 37 终验返修 P0：三次上限耗尽且同宿仍有未住实付可退时，欠额转入休眠待退款态。
   * 休眠期间巡检/重启只保留欠额依据、不发票；退款到账回执落地才唤醒并预留一次新尝试。
   */
  readonly awaitingRefund?: boolean;
}

export interface StayLodging {
  readonly cityId: string;
  /** 这次入住的标识（城市 + 落脚时刻）。变了就是新的一次入住。 */
  readonly stayKey: string;
  /** 单 37 续验二轮：该账本所属 tripId（迟到补款/退差仅同趟才调整当前 spent，不污染已归家/新旅费）。 */
  readonly tripId?: string;
  /** 单 37：最近一次换房版本号（从 0 起，每次成功发起换房 +1）。 */
  readonly changeVersion?: number;
  /** 单 37：逐夜已付/待付台账。 */
  readonly stayNights?: Record<string, StayNightRecord>;
  /** 单 37：挂起中、尚未收到终态回执的换房。 */
  readonly pendingLodgingChange?: PendingLodgingChange | null;
  /** 单 37 复验返修：离店（归家/换城归档）时刻；在途换房期间离店也保留账本直到退差结清。 */
  readonly leftAtMs?: number | null;
  /** 单 37 复验返修：离店后仍有未住预付夜待退（含 lp-leave 被拒后待重试）；显式 false = 已终止/无需向 Life 退差。 */
  readonly needsLeaveRefund?: boolean;
  /** 单 37 复验返修：离店退差票被拒累计尝试次数（永久错或达上限后置 needsLeaveRefund=false 停止重发）。 */
  readonly leaveRefundAttempts?: number;
  /** 单 37 后续返修：在途换房跨日时已住夜的待结消费日（终态回执落地补标 consumed=true；退差入口视同已消费不可退）。 */
  readonly pendingConsumeDateKeys?: readonly string[];
  /** 单 37 续验返修：已住未结清夜清单（终态后按最终有效价格逐夜补结欠额；跨重启/保留账本保真）。 */
  readonly pendingSettleNights?: readonly PendingSettleNight[];
  readonly value: {
    readonly tier: string;
    readonly roomTypeId?: string;
    readonly priceQuality?: string;
    readonly kind: string;
    readonly name?: string;
    readonly address?: string;
    readonly price: number;
    readonly feel: string;
    /*
     * 设施与周边（2026-11-12 补）。
     *
     * 这两样 2026-11-09 就由 `withHotel` 构造出来了，`feel` 里那句
     * 「顶层有个小酒吧」正是从 `amen=['bar']` 生成的 —— 可它们**从来没被存过**：
     * 写入只挑了 tier/kind/price/feel/name/address，读回又是一道白名单。
     *
     * 结果：到达事件说楼上有酒吧，`journey_hotel_night` 查 `lod.amen` 得空数组，
     * 回「这家没这个，今晚能干的：泡澡、在房间待着」（2026-11-12 西安智选假日实测）。
     * 同一份事实，念的和校验的不是一个东西。
     */
    readonly amen?: readonly string[];
    readonly around?: readonly { readonly n: string; readonly km: number }[];
  };
}

/** 单 34：双宠协商桥接持久化状态。 */
export interface DuoBridgePendingStop {
  stopIndex: number;
  cityId: string;
  city: string;
  days: number;
  preferredSpots: string[];
}

export interface DuoBridgePendingRoute {
  agreementId: string;
  tripId?: string;
  meta: {
    withPetId: string;
    withPetName: string;
    withPetIds: string[];
    withPetNames: string[];
    transportMode: string;
    budgetSplit: string;
  };
  stops: DuoBridgePendingStop[];
  nextIndex: number;
  acceptedAtIso: string;
}

export interface DuoBridgePreferredSpotEntry {
  agreementId: string;
  spots: string[];
  recordedAtIso: string;
}

export interface DuoBridgeReceipt {
  agreementId: string;
  stopIndex: number;
  status: 'applied' | 'rejected' | 'ignored';
  code?: string;
  reason?: string;
  cityId?: string;
  appliedAtMs: number;
  worldAtMs: number;
}

export interface DuoBridgeState {
  appliedAgreementIds: string[];
  pendingRoutes: DuoBridgePendingRoute[];
  preferredSpots: Record<string, DuoBridgePreferredSpotEntry>;
  receipts: DuoBridgeReceipt[];
}

export interface TripState {
  readonly version: 1;
  /** 世界时钟基准。`null` = 还没建立，第一次巡检时建立。 */
  clock: ClockBase | null;
  /** 现在处在这一趟的哪一段。 */
  phase: Phase;
  /** 此刻所在的城市 id。`traveling` 时指的是**出发地**，真正的目的地看 `leg.toId`。 */
  hereId: string;
  /** 家。出发地永远是它，除非用户改了配置。 */
  homeId: string;
  /**
   * **这一趟**是从哪个家出发的。
   *
   * 和 `homeId` 分开，是因为用户可以在旅途中改家：家搬到石家庄了，但这一趟是
   * 从兰州出发的 —— 面板上「兰州 · 家石家庄 · 兰州→天水」如果不点破，
   * 读起来就是三个互相打架的地名。
   *
   * 在家时清空（这一趟还没开始）；出发时写入当时的家。
   */
  tripHomeId: string | null;
  /** 正在走的一段。`phase==='traveling'` 时非空。 */
  leg: Journey | null;
  /** 这一趟什么时候开始的（ISO）。`staying` 和 `traveling` 都有。 */
  tripStartedAt: string | null;
  /**
   * 到达**当前这个城市**的时刻（ISO）。
   *
   * 单独存它，是因为「在这儿待了几天」不能从 `tripStartedAt` 推 ——
   * 这一趟已经走了三个月、刚到新城市第二天，两个数一减会得出「待了九十天」。
   */
  stayStartedAt: string | null;
  /** 这一趟已经去过的城市 id，用来给「来时路过」「又来了」这类判断。 */
  tripVisited: readonly string[];
  /**
   * 当前这一趟的稳定编号。
   *
   * 出发生成、跨重启不变、同趟换城不变；回家结算清空（下次出发换新 id）。
   * 只用于跨扩展（模拟鱼生）把一趟行程里的纪念品与归途赠礼照归到同一趟。
   */
  tripId: string | null;
  /** 上一趟的 tripId（回家结算时从 tripId 转存，直到下一趟回家再覆盖）。 */
  lastTripId: string | null;
  /** 上一趟到访城市快照（回家清空 tripVisited 之前截取）。 */
  lastTripCities: Array<{ id: string; name: string }>;
  /** 历史上待过的所有城市，只增不减。挑目的地时的「没去过优先」靠它。 */
  everVisited: readonly string[];
  /**
   * 去过、但**没逛完**的城市。
   *
   * 2026-11-05 Mr.Q：「这次逛过一个地点之后，如果没逛完所有景点她也许还想来」。
   * 判据是待的天数够不够把点名的景点走完（一天两格，见 `dayplan.ts` 的 `seq`）。
   * 逛完了就摘掉 —— 否则「没逛完」会永久贴着，她一辈子都在往回跑。
   */
  unfinished: readonly string[];
  /**
   * 想去的地方（因为某首歌、某个念头）。挑目的地时权重更高。
   *
   * 和 `everVisited` 是两回事：那个是「去过」，这个是「想去」。
   * 去过之后从这儿删掉 —— 想头了就兑现了。
   */
  wishes: readonly string[];
  /**
   * 接下的那份邀约。`null` = 没有约定。
   *
   * 见 `Pledge` 的注释：它是「说好了要去」，和「想去」不是一回事。
   */
  pledge: Pledge | null;
  /**
   * 这趟手上有车。`null` = 没有。
   *
   * **原来 TripState 里根本没写这个字段** —— `this.st.car` 一直能跑，是因为
   * 项目用 tsx 直接跑 TS，不做类型检查。2026-11-07 加租车分档时才发现，
   * 补上顺便把 `tier` 也定死，省得以后又靠猜。
   */
  car: {
    fuel: 'oil' | 'ev';
    days: number;
    km: number;
    tier?: CarTier;
    camper?: boolean;
    /** 鱼鱼出行房车租赁单号（还车时必传）。 */
    rentalId?: string;
    /** 房车租赁来源：fish-ride（外接鱼鱼出行）或 builtin（内置租车）。 */
    rentalSource?: 'fish-ride' | 'builtin';
    plate?: string;
    dailyRate?: number;
    rentalTotal?: number;
    pickupCityId?: string;
    returnCityId?: string;
  } | null;
  /**
   * 今天剩下的时间不出去逛了（2026-11-07）。
   *
   * 用户 ro-berry 的反馈（v0.7.1）：
   * 「发现不能让她安排自己的作息。她说累了要歇着，接下来还是按照作息出门了。」
   *
   * 这是**空话**问题，跟「等端上来我就拍给你看」同一种：她说出口的事，
   * 世界里没有对应的动作，于是那句话永远兑现不了。所以她需要一个真能落地的开关。
   *
   * `from` 是当时的小数小时（比如 14.5）。只砍**这个时刻之后**的 `activity` 节点 ——
   * 早饭午饭晚饭和回酒店都保留：歇着不等于绝食。
   */
  rest?: { dateKey: string; from: number; reason: string } | null;
  /**
   * 已经认领过的邀约编号（最近 20 条）。
   *
   * **没有这个就去不了重。** 服务端的 `myTakenInvites` 问的是「我发出去的邀约
   * 有谁接了」，它不知道本地认领过没有 —— 同一条会一直回给你。而
   * `claimTakenInvite` 原来的判据只有「手上没有 pledge」，于是：
   *
   *   pledge 一被清（待满走了、过期作废），下轮排表又从头认领同一条 →
   *   推第二遍「XX 接了她说的话」→ pledge 又被占上。
   *
   * 2026-11-06 的 144 天跑到 `invite-taken-0000000000000001` 重复推送，
   * 而且那 30 天里 pledge 从来没空过 —— 她一次都没机会去接别人的邀约。
   *
   * 老数据没有这一段，读成空数组即可（无非是历史那几条会再认领一次）。
   */
  claimedInvites?: readonly string[];
  /**
   * 累计花销（元）。记账关着时永远是 0。
   *
   * **不因打工而减少。** 2026-11-02 跑模拟发现：原来挣的钱直接从这里扣，
   * 预算 500 跑 48 天，最后显示「花销 0」—— 她明明住了几十晚、吃了上百顿，
   * 账面上却一分没花。那个数字是失真的。
   */
  spent: number;
  /** 打工挣的（元）。和花销分开记，判断钱够不够时用 `spent - earned`。 */
  earned: number;
  /** 最近一次同日换酒店扣款条子（用于跨重启后同日退差价时关联 `ref`）。 */
  lastLodgingSpend?: { readonly id: string; readonly dateKey: string } | null;
  /**
   * 第三方打车扩展交上来的车费（2026-11-10，车费桥）。
   *
   * ## 为什么不是一份独立文件
   *
   * 结算要同时做两件事：加钱、记下「这条已经加过了」。分两个文件写，崩在中间就是
   * **重复扣钱**（加了钱、没记账）或者白坐车（记了账、没加钱）。放同一个结构里，
   * 一次原子写就都进去了，跨文件不可能不一致。
   *
   * ## 为什么它同时是日记的素材
   *
   * 对方看到 `settled` 就会删掉自己的待结算文件 —— 删完那些字就只剩这里一份。
   * 日记段落要「每次重写都从事实重建」，所以 `note` 必须存下来。
   *
   * 容量见 `bridge.ts` 的 `APPLIED_KEEP`：按条数滚，不按时间滚（`at` 是世界时刻，
   * 倍速下「30 天」没有稳定含义）。老状态里没有这一段，读成空数组即可。
   */
  rideApplied: readonly RideApplied[];

  /**
   * 一起走过的人：次数、上次什么时候、她怎么看这个人。
   *
   * 跟人走（进 `travel-memory.json`），不是位置那类东西。key 是名字 ——
   * 他改了名就是两条记录，这是已知代价，见 `PetMemory`。
   */
  pets: PetsMap;
  /**
   * 口味：喜欢 / 不喜欢的地方、吃食、景色。
   *
   * 跟人走（进 `travel-memory.json`）。**不进 `state.json` 的快照对比** ——
   * 它和「去过 / 想去」一样属于记忆，不属于位置。
   */
  taste: TasteMap;
  /**
   * 正在打的短工。`null` = 没在打工。
   *
   * 只在本机有意义：它跟「现在在哪」是一类东西（位置），不是「去过哪」那类记忆。
   * 所以不进 `travel-memory.json`。
   */
  work: WorkStay | null;
  /**
   * 这一趟已经打过几次短工。回家清零。
   *
   * 2026-11-02 模拟跑出来的：144 个世界天打了 17 次工 —— 因为她永远不回家，
   * 钱花完就再打一份。那不叫旅行，叫在外地常年打工。
   * 给个上限：同一趟打到第 N 次还是见底，就该收摊回家了。
   */
  workStints: number;
  /** 回家后要休息到什么时候（ISO）。`home` 且未到点 = 正在休息。 */
  restingUntil: string | null;
  /**
   * 这一趟到家的时刻（世界时刻 ISO）。`null` = 老状态没记过，或者她没在家。
   *
   * ## 为什么要它
   *
   * 2026-11-06 的一份 bug 报告：`restingUntil` 是**到家那一瞬按当时的 `restDays`
   * 算好、盖死**的，之后把「在家歇几天」改成 0 也不重算 —— 用户只能干等到那个日期，
   * 连面板上「让她出发」都点不动，因为 `stillResting()` 拿的是那个旧戳。
   *
   * 现在休息期是**派生值**：`homeAt + 当前 cfg.restDays`。实时算，
   * 配置一改就生效，不需要「配置变更回调」那种容易漏的联动。
   * `restingUntil` 保留下来只作两件事：老状态的兜底、以及面板/文案的原始记录。
   */
  homeAt: string | null;
  /**
   * 她问出口、还等他点头的那一件事。`null` = 没有待批的事。
   *
   * 只有开了 `askBeforeDepart` 才会有值 —— 开关关着时她自己走，不需要问。
   */
  ask: Ask | null;
  /**
   * 上一回「他答了不好」的时刻（世界时刻 ISO）。
   *
   * 冷却用。没有它的话，一次回绝之后下一轮巡检（几十秒后）会再问一遍，
   * 而且问的还是同一座城 —— 那不叫征求意见，叫骚扰。
   */
  askNoAt: string | null;
  /** 最近一次拒绝确认卡所绑定的约定 ID（按约隔离冷却；普通/接约拒绝为 null 或旧 inviteId）。 */
  askNoInviteId?: string | null;
  /** 确认卡单调代次（F4：>=2 一律强制 requireAskId，防止清空重建/换卡后越权单参消费）。 */
  askSeq?: number;
  /**
   * 最后一条已经推过的作息节点，格式 `<dateKey>|<kind>|<at>`。
   *
   * 这个字段是**去重的唯一依据**：重启后不能把同一个「早饭」再推一遍。
   * 只放内存就是每次重启都重放一遍昨天。
   */
  lastBeatKey: string | null;
  /**
   * 当日已推过的 `journey.beat` 键（单 2.21 Bug-2），格式 `${dateKey}|${kind}|${at}`。
   *
   * `lastBeatKey` 只记最后一条，重排/重启把尾项回落到旧时刻时挡不住重发；
   * 这里记一批（上限 64 条），跨日 / 换城 / 回家 / 校准时随 `lastBeatKey` 同口径清空。
   */
  sentBeatKeys: string[];
  /**
   * **上一次巡检的真实时刻**（2026-11-11）。
   *
   * 只有一个用途：开机时算「他多久没在了」，好在第一条事件里带一段汇总 ——
   * 「你不在的这 14 个小时，她睡了、吃了早饭、去了西街」。
   *
   * 为什么要这个字段：更早的版本里 Core 一关就断，开机时那些过期事件会
   * **堆在队列里一起推**，用户看到的就是「冒出一堆关机期间的信息」。
   * 后来架构改成就地现算（只推当前那一个节点），副作用一起消失了 ——
   * 好处是不再堆事件，代价是**关机那段时间的事他一点都看不到了**。
   *
   * 用户这次问的正是这个：「以前关电脑的时候，鱼会在启动的时候冒出一堆
   * 电脑关机时候的信息，现在这个功能怎么没有了。」
   *
   * 所以补一条，但**不是把事件堆回来**（那会把她变成报站机），
   * 而是在开机第一条事件前面加一段「这段时间她自己过着」的摘要。
   *
   * 老状态里没有这个字段 → 当作第一次运行，不算离线。
   *
   * ⚠️ **2026-11-13 起不再参与「他离开了多久」的计算。** 它的语义是「上一次她真的
   * 说过话」，但实际只在「触发了离开提示」时才写回 —— 于是它退化成每 6 小时响一次的
   * 定时器（日志实测间隔 6h00m03s–6h00m56s）。基准改用 `lastSeenAt`。
   * 字段留着只是为了老 state.json 读进来不报错。
   */
  lastTickAt: string | null;
  /**
   * 上一次**巡检**真的跑过的时刻（2026-11-13）。
   *
   * ## 为什么不能拿「她上次说话」当基准
   *
   * 读者在 Discussion #586 报：「他离开了 6 个小时，刚回到屏幕前」每 6 小时来一次，
   * 每次她都说「你回来啦」，可他一直在电脑前，白高兴一场。
   *
   * 根因是基准选错了：`lastTickAt` 只在触发提示时写回，平时说话不写，
   * 于是 `现在 − lastTickAt` 量的是「距上次触发这条提示多久」，不是「他离开多久」。
   *
   * ## 为什么这个基准成立
   *
   * 巡检是本进程的定时器。**Core 在跑 ⇒ 这一项每轮都在刷新**，差值永远只有几分钟；
   * 只有进程停摆（关掉 Coopani、合盖休眠、被挂起）才会让它变旧。
   * 而「进程停摆」正是这个功能唯一能诚实观测到的东西 ——
   * 宿主 `WorldHost` 里**没有任何** idle / 用户输入 / 电源状态的接口（`core/types.ts:687`），
   * 一个出行扩展本来就不该冒充系统级的「用户在场」检测。
   *
   * 拿不到的信号就不假装拿得到：宁可少说一句，也不说一句假的。
   */
  lastSeenAt: string | null;
  /**
   * 她改过的行程格（2026-11-09）。
   *
   * ## 为什么必须落盘
   *
   * 用户来信（清风乱域）：「我的鱼说想更改安排，发现更改不了。本来她想去故宫，
   * 但是被安排推着去了颐和园。」
   *
   * 改一格本身不难，难的是**改完别被冲掉**：日程会被重算（刷新面板、钱紧了、
   * 换酒店、换 `shape`），`buildPlan` 每次都重新调 `planDay`。
   * 不记账的话，她说「改好了」，下一次重算就变回去 ——
   * 用户收到的是第二次「改了没用」，那比根本没有这个功能更坏。
   *
   * 只留当天：跨天没意义（第二天本来就要重排），每次写之前先清掉别的日期。
   */
  planPatches: PlanPatch[];
  /**
   * 用户和她一起商量的行程（2026-12-05，读者建议）。
   *
   * 只写「想去哪、待几天、想做什么」，**不是传送指令**：面板不给「立刻就送她去」，
   * 她读到之后自己决定什么时候排进行程。判据见 `world-webui.ts` 面板注释 ——
   * 没人在设置页点一下就能替她决定去哪。
   *
   * 城市必须是城里真实存在的那座（`cityById` 校验过）；凑不出真名字就不准写。
   */
  ownerPlans: OwnerPlanSegment[];
  /** 这次入住住的是哪家（2026-11-09）。空 = 还没定下来。 */
  lodging: StayLodging | null;
  /** 单 37：多趟离线归途带回队列（按 tripId 追加，绝不互相覆盖；Life ACK 后裁剪已确认趟）。 */
  pendingReturnBundles: readonly ReturnBundle[];
  /** 单 37：P1 旅行睡眠切片（固定起点 14h TTL，后续 tick 绝不顺延滑动）。 */
  travelSleepSlice: TravelSleepSlice | null;
  /** 单 37 返修：同次有效睡段历史（自然到点醒/早醒区间，醒来按历史有效区间幂等结算恢复一次）。 */
  validSleepSegments?: readonly ValidSleepSegment[];
  /** 单 37 返修：离开住宿/换城/归家后仍保留待回执或待退差的住宿账本（按 stayKey 索引，终态后移除）。 */
  preservedStayLedgers?: Readonly<Record<string, StayLodging>>;
  /** 单 37 对齐补丁：已处理/已通知过的终态回执 pendingId（按 pendingId 去重 rejected 终态回执与旧 failed 双写，跨重启持久）。 */
  handledPendingReceiptIds?: readonly string[];
  /**
   * 上一段的行进方向（度，0 = 正北）。
   *
   * 没有它，选目的地就是纯随机游走 —— 2026-10-31 实测走出过
   * 九寨沟 → 南宁 → 银川 这种 Z 字路线，每一段单独看都「合理」（都在中档距离），
   * 连起来是个折返跑。真人旅行有惯性：既然往南走了，就再往南走几个地方。
   *
   * 回家时清空（新的一趟重新定方向），离家第一段不约束。
   */
  heading: number | null;
  /** 上一段走了多少公里。让「长途之后走短途」，而不是连着横穿。 */
  lastKm: number;
  /**
   * 正在回家的路上。
   *
   * 回家**不是一步传送**。决定回去之后，她会一站一站往家走，
   * 途中每站都算真的到过（有路上事件、有日记、有花费）。
   * 2026-10-31 之前 `hereId` 是直接改成家的，中间不经过任何城市 ——
   * 所以「南宁 → 银川」看着像回程，其实银川是随机挑的另一个目的地。
   */
  returning: boolean;
  /**
   * 这一趟是怎么收的。`null` = 还在路上，或者还没出过门。
   *
   * 2026-11-04 加的，起因是群里一条反馈：「『回家』和『被上限撵回家』得分得清，
   * 不然写日记的时候情绪是错的」。
   *
   * 原来两条路只在**事件正文**里差一句话（`forced ? '出门到上限了' : '这一趟到头了'`），
   * 而那句话只活在推送的那一刻。她晚上写日记时读不到它，`journey_now` 也不提 ——
   * 四种完全不同的收场就被写成了同一种情绪。
   *
   * 实际有四种，比反馈里说的还多两种：
   * - `done`   自己待够了 —— 满足，可以有点舍不得
   * - `limit`  出门到上限 —— 被掐断，不是她选的
   * - `broke`  打了太多次工钱还是不够 —— 比上限更狼狈，是撑不下去
   * - `called` 他叫她回来 —— 听他的话，不是她自己的决定
   */
  homeReason: HomeReason | null;
  /**
   * 正在回家的路上时，记着「为什么回」。
   *
   * 回家要走好几天，走到家那一天 `goHome` 才真正调用 —— 那时候手上已经没有
   * 「当初为什么决定回」这个信息了。不留这一笔，回程走完一律算成「待够了」，
   * 而他按着按钮叫回来的那趟会被写成「我自己想回来了」。**比没写更糟**。
   */
  returnReason: HomeReason | null;
  /**
   * 这一趟路上已经推过的节点（形如 `<legId>|0`、`<legId>|1`）。
   *
   * 单独存，不能借用 `lastBeatKey` —— 那个是单个值，路上节点和当地作息节点会互相覆盖，
   * 结果是「服务区」被推两遍或者「午饭」被吞掉。出发时清空。
   */
  roadMarks: readonly string[];
  /**
   * 已经单独给「模拟鱼生」喂过五维的那几顿（键 `<dateKey>|<kind>|<at>`）。
   *
   * `journey_eat` 是「现在就去吃」，所以当场就递条子了；可它的时刻如果落在
   * 今天某个还没走到的三餐格上，节拍走到时又会自动加一次 —— 一顿饭算两回。
   * 这里记一笔，节拍那边看到就跳过。跨天不影响：键里带日期。
   */
  ateKeys: readonly string[];
  /** 旅途向 life 五维反哺的防重账本（单 5，落盘，重启重排后仍不重复结算）。 */
  lifeEffectLedger: LifeEffectLedger;
  /** `journey_rest` 已经发过回精的那一天（单 5，同日含重启最多一次）。 */
  restLifeEffectOn: string | null;
  /**
   * 「他说走，可生活层那件事还没做完」——等她收尾之后要补的那一趟。
   *
   * 2026-12-11 Mr.Q 报：「life 里还在吃饭，journey 一出发 life 这边还在吃饭……
   * 接到 journey 旅行命令后至少把 life 这边的活干完啊」。
   *
   * 病根：自动出发那条路上早就挡了 `lifeBusyUntilMs()`，可**他开口点名
   * （`journey_go_to` / 他说「好」）走的是 `manual` 那条**，一条没挡 ——
   * 于是她饭吃到一半提包上车，生活层还在「吃顿好的」。
   *
   * 挡回来不等于把他的命令吞掉：记在这里，等她这一格到点，巡检自己补发。
   */
  pendingDepart: {
    /** `depart` = 从家出门；`moveOn` = 人在异地，换下一座城。 */
    kind: 'depart' | 'moveOn';
    toId: string;
    modeId: string | null;
    modeWord: string | null;
    /** 真实时刻（ms）：生活层这一格做完、能动身的最早时间。 */
    afterMs: number;
    /** 在等什么（回执与事后复盘用，例如「正在『吃顿好的』」）。 */
    reason: string;
    /** 若由已批准赴约排队而来，保存绑定的约定编号与建单来源（F2）。 */
    pledgeInviteId?: string | null;
    originPhase?: 'home' | 'staying' | 'traveling';
    originCityId?: string | null;
  } | null;
  /** 正在待的那一天（当地日期键）。跨天时要重排作息表。 */
  stayDateKey: string | null;
  /**
   * 「今天走不走」这件事在哪一天已经决定过了（当地日期键）。
   *
   * 决策点必须放在早上 —— 第一版挂在跨天那一刻，结果是**她总在凌晨零点收拾行李出发**。
   * 真人不会这么干，而且那个点他多半已经睡了，醒来看到一条半夜的「我上路了」很怪。
   */
  decidedOn: string | null;
  /**
   * 「已经说了要走」是哪一天说的（当地日期键），以及当时挑好的下一站。
   *
   * 2026-11-15 加。起因是用户来信：她刚说完「大连才第三天，我还没待够」，
   * 后台同一分钟就把车票买了。发车这件事**不再在掷中的那一拍执行**，
   * 而是当场说出来、第二天早上再走 —— 中间隔着一整晚，够她改主意。
   *
   * 两个字段一起出现、一起清：`announceDepartOn` 非空就代表「有一趟等着走」，
   * `announceCityId` 是那一趟的目的地（宣布时算好的，免得第二天挑出另一座城，
   * 她说的是秦皇岛、去的却是锦州）。
   */
  announceDepartOn: string | null;
  announceCityId: string | null;
  /** 本次预告/预约动身时指定好的交通方式（可选）；次日按此方式出发，不重摇。 */
  announceModeId: string | null;
  /** 本次预告/预约动身时用户点名的具体细分交通词（如房车/高铁/游轮，可选）。 */
  announceModeWord: string | null;
  /** 预告「明天动身回家」标记；与 announceDepartOn 配套，次日调用 goHome('done') 而非 moveOn。 */
  announceReturn?: boolean;
  /**
   * 单 41：`returnHomeMode='ask'` 且未传 mode 时挂起的「怎么回家」问答。
   * 非空期间冻结全部 5 个公告字段，直到用户明确 travel/instant 或取消才清除。
   */
  pendingReturnChoice?: {
    id?: string;
    tripId?: string;
    legId?: string;
    homeId?: string;
    toCurrentHome?: boolean;
    askedAtIso: string;
    fromCityId: string;
    reason: string;
  } | null;
  /**
   * 单 41：在途撤改单飞锁。落盘后冻结 `arrive()` 到站与重购/重复撤改，
   * 退款凭据固定复用同一组稳定 ID（崩溃重启不换号）。
   */
  pendingLegCancel?: {
    legId: string;
    refundPendingId: string;
    cancelKey: string;
    carRefundPendingId?: string;
    startedRealMs: number;
    /** 原票未决时冻结到站，等终态回执才衔接退票。 */
    phase?: 'awaiting_orig_receipt' | 'refunding' | 'settled' | 'failed' | 'redirecting';
    failureReason?: string;
    /** 撤改目标（null = 回家），崩溃重启后照原意继续。 */
    destId?: string | null;
    modeId?: string;
    modeWord?: string;
  } | null;
  /** 撤改结清后待执行的改道意图；持久化到真正执行完成才清。 */
  pendingLegRedirect?: {
    destId: string | null;
    modeId?: string;
    modeWord?: string;
    startedRealMs?: number;
  } | null;
  /** 单 41 退修：早餐失败的可重试待投递记录（含无 Life 节拍推送），重启可续、超时清理。 */
  pendingBreakfastDelivery?: {
    dateKey: string;
    cityId: string;
    periodKey: string;
    mealKey: string;
    at: number;
    vitalsDelta: Record<string, number>;
    needPush: boolean;
    text?: string;
    attempts?: number;
  } | null;
  /** 等你模式下当日夜间重摇/撤回的持久化防抖键（`dateKey|waitDays`），避免重启或 60 秒后反悔重判。 */
  eveningStayCheckedKey?: string | null;
  /** 最近 1–2 天的日摘要归档（供跨天后在 nowSummary 里补写前日日记用）。 */
  dayDigests?: readonly DayDigest[];
  /** 最近一次当天排程的紧凑快照，用于跨天冷重启 `rebuildPlan` 覆盖内存前补救归档前日摘要。 */
  lastDayDigest?: DayDigest | null;
  /** 按当地日期键累计的真实在线陪伴毫秒数（不计入关机离线时段）。 */
  onlineDayMs?: Readonly<Record<string, number>>;
  /** 当前所在城市已走完的核心地标排程天数（进新城 / 回家清零）。 */
  spotDaysConsumed?: number;
  /** 当天已按核心地标排程的当地 dateKey，跨天或次日重排时兑现进 spotDaysConsumed。 */
  coreSpotDayKey?: string | null;
  /** 单 33：景点级访问账本（本趟已逛过的景点；回家清零，新一趟不继承）。 */
  spotVisits?: readonly SpotVisit[];
  /** 单 33：景点排布提醒/兜底幂等标记，键 `${dateKey}|${half}`（保留最近 60 个）。 */
  spotPlanMarkers?: Readonly<Record<string, SpotPlanMarker>>;
  /** 单 34：同行约定偏好景点与桥接状态（含单 33 preferredSpots 置顶）。 */
  duoBridge?: DuoBridgeState | null;
  /** life 信箱行程约定桥（2026-12-24）：键为 Hub tripId，含 CANCELLED 墓碑防旧事件复活。 */
  mailTrips?: Readonly<Record<string, MailTripRecord>>;
  /** 已处理落盘的 Hub inbox 事件 id（去重，最多留最近 400 个）。 */
  mailTripInboxIds?: readonly string[];
  /** journey 域 inbox 增量游标（跨重启续拉）。 */
  journeyInboxAfterId?: number;
  /** 单 43：从模拟鱼生同步来的自有资金出游门槛（防 Life 停摆/文件丢失后退回不限制）。 */
  lifeTravelGatePolicy?: LifeTravelGatePolicy | null;
  /**
   * 已经**提醒过她**的邀约 id（每条只提醒一次，最多留 50 条）。
   *
   * 2026-11-06 加的。原来她只在排表那一刻（每天第一次醒来 / 刚到一座城）才看到邀约列表，
   * 别人中午发的，她可能等到第二天早上才发现 —— 而邀约 24 小时就过期。
   */
  inviteSeen: readonly string[];
  /**
   * 今天推过几条邀约提醒。
   *
   * 推一条事件 = 她会开口说一句 = **一次模型调用**。所以要封顶（`INVITE_NOTICE_PER_DAY`），
   * 不能「有新的就推」。这个字段就是那个计数器。
   */
  /** 当日最近一次明确换装/出镜穿搭记忆（经 `journey-public.json` 与模拟鱼生双向同步）。 */
  currentOutfit?: { hint: string; text?: string; dateKey: string; updatedAt: string } | null;
  inviteNotice: { day: string; n: number } | null;
}

export interface DayDigest {
  readonly dateKey: string;
  readonly cityId: string;
  readonly cityName: string;
  readonly spots: readonly string[];
  readonly meals: readonly string[];
  readonly mate?: string | null;
  readonly archivedAt: string;
}

export function initialState(homeId: string): TripState {
  return {
    version: 1,
    clock: null,
    phase: 'home',
    hereId: homeId,
    homeId,
    tripHomeId: null,
    leg: null,
    tripStartedAt: null,
    stayStartedAt: null,
    tripVisited: [],
    tripId: null,
    lastTripId: null,
    lastTripCities: [],
    everVisited: [],
    unfinished: [],
    restingUntil: null,
    // 老状态里没有这一格：没有就退回 `restingUntil` 那条盖章的记录（见 `stillResting`）。
    homeAt: null,
    // 老状态里没有这两个字段，读不到就是「没有待批的事、也没被回绝过」。
    ask: null,
    askNoAt: null,
    askNoInviteId: null,
    askSeq: 0,
    wishes: [],
    pledge: null,
    spent: 0,
    earned: 0,
    lastLodgingSpend: null,
    // 没装打车扩展时它永远是空的，不占地方。
    rideApplied: [],
    pets: {},
    taste: emptyTaste(),
    work: null,
    workStints: 0,
    heading: null,
    lastKm: 0,
    returning: false,
    homeReason: null,
    returnReason: null,
    lastBeatKey: null,
    sentBeatKeys: [],
    lastTickAt: null,
    lastSeenAt: null,
    planPatches: [],
    ownerPlans: [],
    lodging: null,
    pendingReturnBundles: [],
    travelSleepSlice: null,
    validSleepSegments: [],
    preservedStayLedgers: {},
    handledPendingReceiptIds: [],
    roadMarks: [],
    ateKeys: [],
    lifeEffectLedger: { sentKeys: [], bathDoneDays: [], scheduledMeals: [] },
    restLifeEffectOn: null,
    pendingDepart: null,
    stayDateKey: null,
    decidedOn: null,
    announceDepartOn: null,
    announceCityId: null,
    announceModeId: null,
    announceModeWord: null,
    announceReturn: false,
    pendingReturnChoice: null,
    pendingLegCancel: null,
    pendingLegRedirect: null,
    pendingBreakfastDelivery: null,
    eveningStayCheckedKey: null,
    dayDigests: [],
    lastDayDigest: null,
    onlineDayMs: {},
    spotDaysConsumed: 0,
    coreSpotDayKey: null,
    spotVisits: [],
    spotPlanMarkers: {},
    duoBridge: null,
    car: null,
    currentOutfit: null,
    inviteSeen: [],
    inviteNotice: null,
  };
}

/** 单 37：旧 StayLodging 迁移与逐夜台账/挂起换房白名单读回。 */
function normalizeStayLodging(raw: unknown, depth = 0): StayLodging | null {
  const o = raw as Partial<StayLodging> | null | undefined;
  if (!o || typeof o !== 'object') return null;
  const v = o.value as Partial<StayLodging['value']> | null | undefined;
  if (!v || typeof v !== 'object') return null;
  if (typeof o.cityId !== 'string' || typeof o.stayKey !== 'string') return null;
  if (typeof v.kind !== 'string' || typeof v.price !== 'number' || !Number.isFinite(v.price) || typeof v.feel !== 'string') return null;
  const tierRaw = String(v.tier ?? 'budget');
  const tier = tierRaw === 'budget' || tierRaw === 'view' || tierRaw === 'luxury' || tierRaw === 'dingy'
    ? tierRaw
    : 'budget';
  const roomTypeId = typeof v.roomTypeId === 'string' && (ROOM_TYPE_IDS as readonly string[]).includes(v.roomTypeId)
    ? v.roomTypeId
    : roomTypeForTier(tier).id;
  const amen = Array.isArray(v.amen)
    ? (v.amen as unknown[]).filter((x): x is string => typeof x === 'string')
    : [];
  const around = Array.isArray(v.around)
    ? (v.around as unknown[]).flatMap((x) => {
        const a = x as { n?: unknown; km?: unknown } | null;
        return a && typeof a.n === 'string' && typeof a.km === 'number'
          ? [{ n: a.n, km: a.km }]
          : [];
      })
    : [];
  const changeVersion = Number.isFinite(Number(o.changeVersion)) && Number(o.changeVersion) >= 0
    ? Math.floor(Number(o.changeVersion))
    : 0;
  const stayNights = normalizeStayNights((o as { stayNights?: unknown }).stayNights, roomTypeId);
  const pendingLodgingChange = depth > 0 ? null : normalizePendingLodgingChange((o as { pendingLodgingChange?: unknown }).pendingLodgingChange);
  const pendingConsumeDateKeys = Array.isArray(o.pendingConsumeDateKeys)
    ? [...new Set((o.pendingConsumeDateKeys as unknown[])
        .filter((x): x is string => typeof x === 'string' && !!x.trim())
        .map((x) => x.trim().slice(0, 40)))]
    : [];
  const pendingSettleNights: PendingSettleNight[] = (() => {
    if (!Array.isArray(o.pendingSettleNights)) return [];
    const out: PendingSettleNight[] = [];
    const seen = new Set<string>();
    for (const rawItem of o.pendingSettleNights as unknown[]) {
      let dk = '';
      let pendingId: string | undefined;
      let changeVersion: number | undefined;
      let retryCount: number | undefined;
      let lastRejectReason: string | undefined;
      let lastAttemptId: string | undefined;
      let awaitingRefund: boolean | undefined;
      if (typeof rawItem === 'string') {
        dk = rawItem.trim().slice(0, 40);
      } else if (rawItem && typeof rawItem === 'object' && !Array.isArray(rawItem)) {
        const r = rawItem as Record<string, unknown>;
        dk = typeof r.dateKey === 'string' ? r.dateKey.trim().slice(0, 40) : '';
        if (typeof r.pendingId === 'string' && r.pendingId) pendingId = r.pendingId.slice(0, 120);
        if (Number.isFinite(Number(r.changeVersion))) changeVersion = Math.max(0, Math.floor(Number(r.changeVersion)));
        if (Number.isFinite(Number(r.retryCount)) && Number(r.retryCount) >= 0) retryCount = Math.floor(Number(r.retryCount));
        if (typeof r.lastRejectReason === 'string' && r.lastRejectReason) lastRejectReason = r.lastRejectReason.slice(0, 120);
        if (typeof r.lastAttemptId === 'string' && r.lastAttemptId) lastAttemptId = r.lastAttemptId.slice(0, 120);
        if (r.awaitingRefund === true) awaitingRefund = true;
      }
      if (!dk || seen.has(dk)) continue;
      seen.add(dk);
      out.push({
        dateKey: dk,
        ...(pendingId ? { pendingId } : {}),
        ...(changeVersion !== undefined ? { changeVersion } : {}),
        ...(retryCount !== undefined ? { retryCount } : {}),
        ...(lastRejectReason ? { lastRejectReason } : {}),
        ...(lastAttemptId ? { lastAttemptId } : {}),
        ...(awaitingRefund ? { awaitingRefund: true } : {}),
      });
      if (out.length >= 200) break;
    }
    return out;
  })();
  return {
    cityId: o.cityId,
    stayKey: o.stayKey,
    ...(typeof o.tripId === 'string' && o.tripId.trim() ? { tripId: o.tripId.trim().slice(0, 120) } : {}),
    changeVersion,
    stayNights,
    pendingLodgingChange,
    ...(Number.isFinite(Number(o.leftAtMs)) && Number(o.leftAtMs) > 0 ? { leftAtMs: Math.round(Number(o.leftAtMs)) } : {}),
    ...(o.needsLeaveRefund === true ? { needsLeaveRefund: true } : o.needsLeaveRefund === false ? { needsLeaveRefund: false } : {}),
    ...(Number.isFinite(Number(o.leaveRefundAttempts)) && Number(o.leaveRefundAttempts) > 0
      ? { leaveRefundAttempts: Math.floor(Number(o.leaveRefundAttempts)) }
      : {}),
    ...(pendingConsumeDateKeys.length ? { pendingConsumeDateKeys } : {}),
    ...(pendingSettleNights.length ? { pendingSettleNights } : {}),
    value: {
      tier,
      roomTypeId,
      priceQuality: 'unverified',
      kind: v.kind,
      ...(typeof v.name === 'string' && v.name ? { name: v.name } : {}),
      ...(typeof v.address === 'string' && v.address ? { address: v.address } : {}),
      price: v.price,
      feel: v.feel,
      ...(amen.length ? { amen } : {}),
      ...(around.length ? { around } : {}),
    },
  };
}

function normalizeStayNights(raw: unknown, fallbackRoomTypeId: string): Record<string, StayNightRecord> {
  const out: Record<string, StayNightRecord> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [dk, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!dk || typeof val !== 'object' || val === null || Array.isArray(val)) continue;
    const r = val as Record<string, unknown>;
    const price = Number(r.price);
    const rt = typeof r.roomTypeId === 'string' && (ROOM_TYPE_IDS as readonly string[]).includes(r.roomTypeId)
      ? r.roomTypeId
      : fallbackRoomTypeId;
    const confirmedPendingIds = Array.isArray(r.confirmedPendingIds)
      ? [...new Set((r.confirmedPendingIds as unknown[]).filter((x): x is string => typeof x === 'string' && !!x))]
      : [];
    const pdRaw = r.pendingDelta;
    let pendingDelta: StayNightPendingDelta | null = null;
    if (pdRaw && typeof pdRaw === 'object' && !Array.isArray(pdRaw)) {
      const p = pdRaw as Record<string, unknown>;
      if (typeof p.pendingId === 'string' && p.pendingId) {
        pendingDelta = {
          pendingId: p.pendingId,
          delta: Number.isFinite(Number(p.delta)) ? Math.round(Number(p.delta)) : 0,
          changeVersion: Number.isFinite(Number(p.changeVersion)) ? Math.floor(Number(p.changeVersion)) : 0,
          targetRoomTypeId: typeof p.targetRoomTypeId === 'string' && p.targetRoomTypeId ? p.targetRoomTypeId : rt,
          targetPrice: Number.isFinite(Number(p.targetPrice)) ? Math.round(Number(p.targetPrice)) : Math.max(0, Math.round(Number.isFinite(price) ? price : 0)),
        };
      }
    }
    const pendingChargeIds = Array.isArray(r.pendingChargeIds)
      ? [...new Set((r.pendingChargeIds as unknown[]).filter((x): x is string => typeof x === 'string' && !!x))]
      : [];
    const pendingCharges: Record<string, PendingChargeRecord> = {};
    if (r.pendingCharges && typeof r.pendingCharges === 'object' && !Array.isArray(r.pendingCharges)) {
      for (const [pid, pc] of Object.entries(r.pendingCharges as Record<string, unknown>)) {
        if (!pid || !pc || typeof pc !== 'object') continue;
        const c = pc as Record<string, unknown>;
        const pcOut: PendingChargeRecord = {
          amount: Number.isFinite(Number(c.amount)) ? Math.round(Number(c.amount)) : 0,
          dateKey: typeof c.dateKey === 'string' && c.dateKey ? c.dateKey : dk,
          changeVersion: Number.isFinite(Number(c.changeVersion)) ? Math.floor(Number(c.changeVersion)) : 0,
          ...(typeof c.note === 'string' && c.note ? { note: c.note.slice(0, 200) } : {}),
          ...(typeof c.at === 'string' && c.at ? { at: c.at.slice(0, 40) } : {}),
          ...(typeof c.tripId === 'string' && c.tripId ? { tripId: c.tripId.slice(0, 120) } : {}),
          ...(typeof c.roomTypeId === 'string' && (ROOM_TYPE_IDS as readonly string[]).includes(c.roomTypeId)
            ? { roomTypeId: c.roomTypeId }
            : {}),
          ...(c.settleDebt === true ? { settleDebt: true } : {}),
          ...(Number.isFinite(Number(c.settleRetryCount)) && Number(c.settleRetryCount) >= 0
            ? { settleRetryCount: Math.floor(Number(c.settleRetryCount)) }
            : {}),
          ...(typeof c.settlePendingId === 'string' && c.settlePendingId
            ? { settlePendingId: c.settlePendingId.slice(0, 120) }
            : {}),
        };
        pendingCharges[pid] = pcOut;
      }
    }
    const numOr0 = (x: unknown): number => (Number.isFinite(Number(x)) && Number(x) > 0 ? Number(x) : 0);
    out[dk] = {
      roomTypeId: rt,
      price: Number.isFinite(price) && price >= 0 ? price : 0,
      confirmedPaidAmount: numOr0(r.confirmedPaidAmount),
      confirmedPendingIds,
      refundedAmount: numOr0(r.refundedAmount),
      pendingDelta,
      consumed: r.consumed === true,
      ...(pendingChargeIds.length ? { pendingChargeIds } : {}),
      ...(Object.keys(pendingCharges).length ? { pendingCharges } : {}),
      ...(Number.isFinite(Number(r.basePriceBeforePending)) && Number(r.basePriceBeforePending) >= 0
        ? { basePriceBeforePending: Math.round(Number(r.basePriceBeforePending)) }
        : {}),
      ...(typeof r.baseRoomTypeBeforePending === 'string' && (ROOM_TYPE_IDS as readonly string[]).includes(r.baseRoomTypeBeforePending)
        ? { baseRoomTypeBeforePending: r.baseRoomTypeBeforePending }
        : {}),
    };
  }
  return out;
}

function normalizePendingLodgingChange(raw: unknown): PendingLodgingChange | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.pendingId !== 'string' || !o.pendingId) return null;
  if (o.kind !== 'travel_basic' && o.kind !== 'travel_refund') return null;
  if (typeof o.stayKey !== 'string' || !o.stayKey) return null;
  const rs = o.rollbackSnapshot && typeof o.rollbackSnapshot === 'object'
    ? (o.rollbackSnapshot as Record<string, unknown>)
    : {};
  const rsLodging = normalizeStayLodging(rs.lodging, 1);
  const rsPlanLodging = rs.planLodging && typeof rs.planLodging === 'object' && !Array.isArray(rs.planLodging)
    ? (rs.planLodging as Record<string, unknown>)
    : null;
  const refs = Array.isArray(o.paymentRefs)
    ? (o.paymentRefs as unknown[]).flatMap((x) => {
        if (!x || typeof x !== 'object') return [];
        const r = x as Record<string, unknown>;
        return typeof r.pendingId === 'string' && r.pendingId && typeof r.dateKey === 'string' && r.dateKey
          ? [{ pendingId: r.pendingId, dateKey: r.dateKey }]
          : [];
      })
    : undefined;
  return {
    pendingId: o.pendingId,
    kind: o.kind,
    stayKey: o.stayKey,
    changeVersion: Number.isFinite(Number(o.changeVersion)) ? Math.floor(Number(o.changeVersion)) : 0,
    delta: Number.isFinite(Number(o.delta)) ? Math.round(Number(o.delta)) : 0,
    fromLodging: o.fromLodging && typeof o.fromLodging === 'object' && !Array.isArray(o.fromLodging)
      ? (o.fromLodging as Record<string, unknown>)
      : {},
    toLodging: o.toLodging && typeof o.toLodging === 'object' && !Array.isArray(o.toLodging)
      ? (o.toLodging as Record<string, unknown>)
      : {},
    targetRoomTypeId: typeof o.targetRoomTypeId === 'string' && o.targetRoomTypeId
      ? o.targetRoomTypeId
      : roomTypeForTier('budget').id,
    targetPrice: Number.isFinite(Number(o.targetPrice)) ? Math.round(Number(o.targetPrice)) : 0,
    nightDateKeys: Array.isArray(o.nightDateKeys)
      ? (o.nightDateKeys as unknown[]).filter((x): x is string => typeof x === 'string' && !!x)
      : [],
    ...(refs?.length ? { paymentRefs: refs } : {}),
    ...(typeof o.refundKey === 'string' && o.refundKey ? { refundKey: o.refundKey } : {}),
    ...(typeof o.compKey === 'string' && o.compKey ? { compKey: o.compKey } : {}),
    requestedAtMs: Number.isFinite(Number(o.requestedAtMs)) ? Number(o.requestedAtMs) : 0,
    rollbackSnapshot: {
      lodging: rsLodging,
      planLodging: rsPlanLodging,
      spent: Number.isFinite(Number(rs.spent)) ? Math.round(Number(rs.spent)) : 0,
      stayNights: normalizeStayNights(rs.stayNights, rsLodging?.value?.roomTypeId ?? roomTypeForTier('budget').id),
      pledgeRoomTypeId: typeof rs.pledgeRoomTypeId === 'string' && rs.pledgeRoomTypeId ? rs.pledgeRoomTypeId : null,
      hadPledge: rs.hadPledge === true,
    },
  };
}

function normalizeTravelSleepSlice(raw: unknown): TravelSleepSlice | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.sleepSessionId !== 'string' || !o.sleepSessionId) return null;
  const startedAtMs = Number(o.startedAtMs);
  if (!Number.isFinite(startedAtMs)) return null;
  const expiresAtMs = Number.isFinite(Number(o.expiresAtMs)) ? Number(o.expiresAtMs) : startedAtMs + TRAVEL_SLEEP_TTL_MS;
  const endReason = o.endReason === 'early_wake' || o.endReason === 'natural_wake' || o.endReason === 'expired' || o.endReason === 'home' || o.endReason === 'session_replaced'
    ? o.endReason
    : null;
  return {
    active: o.active === true,
    sleepSessionId: o.sleepSessionId,
    sleepTag: typeof o.sleepTag === 'string' ? o.sleepTag : '',
    roomTypeId: typeof o.roomTypeId === 'string' && o.roomTypeId ? o.roomTypeId : null,
    ...(typeof o.modeId === 'string' && o.modeId ? { modeId: o.modeId } : {}),
    ...(typeof o.legId === 'string' && o.legId ? { legId: o.legId.slice(0, 80) } : {}),
    ...(typeof o.rideId === 'string' && o.rideId ? { rideId: o.rideId.slice(0, 80) } : {}),
    startedAtMs: Math.round(startedAtMs),
    expiresAtMs: Math.round(expiresAtMs),
    ...(Number.isFinite(Number(o.plannedWakeAtMs)) ? { plannedWakeAtMs: Math.round(Number(o.plannedWakeAtMs)) } : {}),
    ...(Number.isFinite(Number(o.endedAtMs)) ? { endedAtMs: Number(o.endedAtMs) } : { endedAtMs: null }),
    endReason,
  };
}

function normalizeValidSleepSegments(raw: unknown): ValidSleepSegment[] {
  if (!Array.isArray(raw)) return [];
  const out: ValidSleepSegment[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object' || Array.isArray(x)) continue;
    const o = x as Record<string, unknown>;
    if (typeof o.sleepSessionId !== 'string' || !o.sleepSessionId.trim()) continue;
    const startedAtMs = Number(o.startedAtMs);
    const endedAtMs = Number(o.endedAtMs);
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(endedAtMs)) continue;
    const wakeReason = o.wakeReason === 'early_wake' || o.wakeReason === 'home' || o.wakeReason === 'expired'
      ? o.wakeReason
      : 'natural_wake';
    out.push({
      sleepSessionId: o.sleepSessionId.trim().slice(0, 120),
      startedAtMs: Math.round(startedAtMs),
      endedAtMs: Math.round(endedAtMs),
      roomTypeId: typeof o.roomTypeId === 'string' && o.roomTypeId ? o.roomTypeId.slice(0, 64) : null,
      sleepTag: typeof o.sleepTag === 'string' ? o.sleepTag.slice(0, 80) : '',
      ...(typeof o.legId === 'string' && o.legId ? { legId: o.legId.slice(0, 80) } : {}),
      wakeReason,
    });
  }
  return out.slice(-100);
}

function normalizePreservedStayLedgers(raw: unknown): Record<string, StayLodging> {
  const out: Record<string, StayLodging> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let count = 0;
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 30) break;
    // 保留账本自身仍可挂 pendingLodgingChange（含离店退差待回执），不能按内嵌快照 depth=1 丢弃。
    const ledger = normalizeStayLodging(val, 0);
    if (!ledger) continue;
    const stayKey = ledger.stayKey || key;
    if (!stayKey) continue;
    out[stayKey] = { ...ledger, stayKey };
    count += 1;
  }
  return out;
}

function normalizeReturnBundles(raw: unknown): ReturnBundle[] {
  if (!Array.isArray(raw)) return [];
  const out: ReturnBundle[] = [];
  const usedItemIds = new Set<string>();
  const normItem = (x: unknown, kind: ReturnBundleItem['kind'], tripId: string, idx: number): ReturnBundleItem | null => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
    const o = x as Record<string, unknown>;
    let id = typeof o.bundleItemId === 'string' ? o.bundleItemId.trim() : '';
    if (!id) id = `${tripId}:${kind}:${idx}:${String(o.instanceId ?? o.photoId ?? o.itemId ?? o.dishName ?? '').slice(0, 40)}`;
    if (usedItemIds.has(id)) return null;
    usedItemIds.add(id);
    const rec: Record<string, unknown> = { bundleItemId: id, kind };
    for (const [k, v] of Object.entries(o)) {
      if (k === 'bundleItemId' || k === 'kind') continue;
      if (typeof v === 'string') rec[k] = v.slice(0, 2000);
      else if (typeof v === 'number' && Number.isFinite(v)) rec[k] = v;
      else if (typeof v === 'boolean') rec[k] = v;
      else if (Array.isArray(v)) rec[k] = v.filter((y): y is string => typeof y === 'string').slice(0, 50);
    }
    return rec as ReturnBundleItem;
  };
  for (const rawBundle of raw) {
    if (!rawBundle || typeof rawBundle !== 'object' || Array.isArray(rawBundle)) continue;
    const b = rawBundle as Record<string, unknown>;
    if (typeof b.tripId !== 'string' || !b.tripId.trim()) continue;
    const tripId = b.tripId.trim().slice(0, 80);
    if (out.some((x) => x.tripId === tripId)) continue;
    const list = (key: string, kind: ReturnBundleItem['kind']): ReturnBundleItem[] => {
      const arr = Array.isArray(b[key]) ? (b[key] as unknown[]) : [];
      return arr.map((x, i) => normItem(x, kind, tripId, i)).filter((x): x is ReturnBundleItem => !!x);
    };
    out.push({
      tripId,
      returnAt: typeof b.returnAt === 'string' && b.returnAt ? b.returnAt : new Date(0).toISOString(),
      homeCityId: typeof b.homeCityId === 'string' ? b.homeCityId : '',
      souvenirs: list('souvenirs', 'souvenir'),
      photos: list('photos', 'photo'),
      tasteNotes: list('tasteNotes', 'tasteNote'),
      specialtyPacks: list('specialtyPacks', 'specialtyPack'),
    });
  }
  return out;
}

export class StateStore {
  private readonly file: string;
  private readonly legacyFile: string;
  private readonly migration: FileMigrationResult;
  private migrationHoldProblem: string | null = null;

  constructor(private readonly dir: string) {
    this.file = join(dir, 'journey-state.json');
    this.legacyFile = join(dir, 'state.json');
    this.migration = migrateLegacyFile(this.file, this.legacyFile, {
      dataDir: dir,
      category: 'state',
    });
  }

  /** 若旧 `state.json` 存在但因占用/权限无法迁移且不可读，返回阻塞提示并暂停写入空新档。 */
  get migrationProblem(): string | null {
    return this.migrationHoldProblem;
  }

  /** 用户主动确认清空行程状态时解除迁移写保护。 */
  clearMigrationHold(): void {
    this.migrationHoldProblem = null;
  }

  /**
   * 读。文件不在、读坏了、版本不对、字段荒谬 —— 一律回到初始状态**并且说出来**。
   *
   * 这里最要紧的是最后一条：**不认识的字段当没看见，但认识而荒谬的值必须拒绝**。
   * 一个 `hereId` 指到不存在的城市，会让她整天说「我在 undefined」。
   */
  load(homeId: string): { state: TripState; problem: string | null; migrationHold?: boolean } {
    const base = initialState(homeId);
    // 传入的出发地本身不认识就没法工作了。这里必须**喊出来**：
    // 上一个版本因为收下了 undefined，一路静默到 start() 末尾才炸，
    // 报错位置离真正的原因隔了四十行。
    if (!cityById(homeId)) {
      return { state: base, problem: `出发地「${String(homeId)}」认不出来，行程按空白开始。` };
    }
    let readTarget = this.file;
    let fallbackNotice: string | null = null;
    if (!existsSync(this.file)) {
      if (this.migration.status === 'failed' && this.migration.ledgerUnreadable) {
        // 迁移账本暂不可读：fail-closed 既不导入可能已清空的旧 state.json，也不写出空白新档遮盖老存档
        this.migrationHoldProblem = this.migration.error
          ?? '迁移账本（journey-migration.json）暂时不可读，已暂停旧档导入与空白新档落盘；请解除占用后重启重试。';
        return { state: base, problem: this.migrationHoldProblem, migrationHold: true };
      }
      if (this.migration.status === 'failed' && existsSync(this.legacyFile)) {
        // 旧档存在但迁往 journey-state.json 失败：先尝试只读旧档保住原行程；
        // 若旧档也彻底打不开（如 Windows 独占占用），暂停写入空新档，防止永久遮盖老存档。
        readTarget = this.legacyFile;
        fallbackNotice = `旧行程存档（state.json）暂未能迁至 journey-state.json（${this.migration.error ?? '文件被占用或目录不可写'}），已按只读方式加载原行程；解除占用后重启即可完成迁移。`;
      } else {
        return { state: base, problem: null };
      }
    }
    let raw: unknown;
    try {
      // 必须去 BOM：用户拿记事本 / PowerShell 的 `Set-Content -Encoding utf8` 存过一遍，
      // 文件头就会多个 U+FEFF，而 JSON.parse 直接抛错。
      // 2026-10-31 实测踩到：我自己写的重置脚本就带了 BOM，日志里变成
      // 「行程状态文件读不出来」—— 用户手动改一下也会这样，行程当场清零。
      const text = readFileSync(readTarget, 'utf8').replace(/^\uFEFF/, '');
      raw = JSON.parse(text);
    } catch (e) {
      if (readTarget === this.legacyFile) {
        const reason = e instanceof Error ? e.message : String(e);
        this.migrationHoldProblem = `检测到旧行程存档（state.json）暂时无法读取或迁移（${this.migration.error ?? reason}），已暂停创建空白 journey-state.json 以免覆盖老存档；请解除占用后重启扩展重试迁移。`;
        return { state: base, problem: this.migrationHoldProblem, migrationHold: true };
      }
      return { state: base, problem: '行程状态文件读不出来，已从家里重新开始。' };
    }
    if (!raw || typeof raw !== 'object') {
      return { state: base, problem: '行程状态文件不是对象，已重新开始。' };
    }
    const r = raw as Record<string, unknown>;
    if (r.version !== 1) {
      return { state: base, problem: `行程状态版本不认识（${String(r.version)}），已重新开始。` };
    }

    const here = typeof r.hereId === 'string' ? cityById(r.hereId) : null;
    if (!here) {
      return { state: base, problem: '行程状态里的城市认不出来了，已从家里重新开始。' };
    }
    const home = typeof r.homeId === 'string' && cityById(r.homeId) ? r.homeId : homeId;

    const phase: Phase =
      r.phase === 'traveling' || r.phase === 'staying' ? r.phase : 'home';

    // 在路上的那一段必须自洽：城市认得出、时间能解析、到达晚于出发。
    // 不自洽就当没在走 —— 停在半路的行程比没有行程更难解释。
    let leg: Journey | null = null;
    if (phase === 'traveling' && r.leg && typeof r.leg === 'object') {
      const L = r.leg as Record<string, unknown>;
      const ok =
        typeof L.fromId === 'string' && cityById(L.fromId)
        && typeof L.toId === 'string' && cityById(L.toId)
        && typeof L.departedAt === 'string' && Number.isFinite(Date.parse(L.departedAt))
        && typeof L.arriveAt === 'string' && Date.parse(L.arriveAt) > Date.parse(L.departedAt);
      if (ok) {
        /*
         * `fare` 单独验一遍（2026-11-16）。
         *
         * 上面是整体强转 —— 老状态里根本没有这一格，而新状态里它是一笔真钱。
         * 强转意味着一个手改过的存档能塞进任意值，而 `refundFare` 会照着退。
         * 认不出就当没有（`undefined`），到站时补记一次，不静默吞掉这一趟的票钱。
         */
        const fare = Number((L as Record<string, unknown>).fare);
        const crossCityCharter = (L as Record<string, unknown>).crossCityCharter === true;
        const extIdRaw = (L as Record<string, unknown>).externalRideId;
        const externalRideId = typeof extIdRaw === 'string' && extIdRaw.trim() ? extIdRaw.trim().slice(0, 64) : undefined;
        /*
         * 单 41：在途撤改凭据跨重启保真。购票期锁死的 paidVia 认不出的值一律落 `legacy`
         * （拒自动退票，绝不跨票盲退），其余稳定 ID / 份额原样带回，供崩溃后复用同一号。
         */
        const paidViaRaw = L.paidVia;
        const paidVia: Journey['paidVia'] = paidViaRaw === 'life' || paidViaRaw === 'local'
          || paidViaRaw === 'untracked' || paidViaRaw === 'legacy'
          ? paidViaRaw
          : L.spendPendingId ? 'legacy' : undefined;
        const stableId = (v: unknown): string | undefined =>
          typeof v === 'string' && v.startsWith('lp-tr-') ? v : undefined;
        const numField = (v: unknown): number | undefined =>
          typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
        const statusField = (v: unknown): Journey['origTicketStatus'] =>
          v === 'applied' || v === 'rejected' || v === 'pending' ? v : undefined;
        leg = {
          ...(L as unknown as Journey),
          fare: Number.isFinite(fare) && fare >= 0 ? Math.round(fare) : undefined,
          ...(crossCityCharter ? { crossCityCharter: true } : {}),
          ...(externalRideId ? { externalRideId } : {}),
          ...(paidVia ? { paidVia } : {}),
          ...(stableId(L.spendPendingId) ? { spendPendingId: stableId(L.spendPendingId) } : {}),
          ...(stableId(L.carSpendPendingId) ? { carSpendPendingId: stableId(L.carSpendPendingId) } : {}),
          ...(numField(L.ticketFare) !== undefined ? { ticketFare: numField(L.ticketFare) } : {}),
          ...(numField(L.carFare) !== undefined ? { carFare: numField(L.carFare) } : {}),
          ...(numField(L.departedRealMs) !== undefined ? { departedRealMs: numField(L.departedRealMs) } : {}),
          ...(numField(L.ownPaid) !== undefined ? { ownPaid: numField(L.ownPaid) } : {}),
          ...(numField(L.allowancePaid) !== undefined ? { allowancePaid: numField(L.allowancePaid) } : {}),
          ...(statusField(L.origTicketStatus) ? { origTicketStatus: statusField(L.origTicketStatus) } : {}),
          ...(statusField(L.origCarStatus) ? { origCarStatus: statusField(L.origCarStatus) } : {}),
        };
      }
    }

    const arr = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!cityById(x)) : [];

    const effectivePhase: Phase = leg ? 'traveling' : phase === 'traveling' ? 'home' : phase;
    const tripStartedAt = isoOrNull(r.tripStartedAt);
    const stayStartedAt = isoOrNull(r.stayStartedAt);
    /*
     * 老存档没有 tripId：在途/停留时给一个由本趟时间派生的稳定编号。
     * 不能每次启动随机生成 —— 否则重启一次就换了趟，跨扩展会把同一趟记成两趟。
     */
    const storedTripId = typeof r.tripId === 'string' && r.tripId.trim()
      ? r.tripId.trim().slice(0, 80)
      : null;
    const tripId = effectivePhase === 'home'
      ? null
      : (storedTripId ?? `legacy-${tripStartedAt
        ? Date.parse(tripStartedAt).toString(36)
        : (stayStartedAt ? Date.parse(stayStartedAt).toString(36) : effectivePhase)}`);
    const lastTripCities = Array.isArray(r.lastTripCities)
      ? (r.lastTripCities as unknown[]).flatMap((x) => {
          if (!x || typeof x !== 'object') return [];
          const o = x as Record<string, unknown>;
          const id = typeof o.id === 'string' ? o.id.trim() : '';
          if (!id || !cityById(id)) return [];
          const name = typeof o.name === 'string' && o.name.trim()
            ? o.name.trim().slice(0, 40)
            : (cityById(id)?.name ?? '');
          return name ? [{ id, name }] : [];
        }).slice(0, 300)
      : [];

    const state: TripState = {
      version: 1,
      clock: parseClock(r.clock),
      phase: effectivePhase,
      hereId: here.id,
      homeId: home,
      // 老状态里没有这个字段：那就当这一趟从当前的家出发。
      tripHomeId: typeof r.tripHomeId === 'string' && cityById(r.tripHomeId) ? r.tripHomeId : null,
      leg,
      tripStartedAt,
      stayStartedAt,
      tripVisited: arr(r.tripVisited),
      tripId,
      lastTripId: typeof r.lastTripId === 'string' && r.lastTripId.trim()
        ? r.lastTripId.trim().slice(0, 80)
        : null,
      lastTripCities,
      everVisited: arr(r.everVisited),
      unfinished: arr(r.unfinished),
      // 老状态里没有这一段：`normalizePets` 收到 undefined 就返回空表。
      pets: normalizePets(r.pets),
      // 老状态里没有这一段：`normalizeTaste` 收到 undefined 返回空表。
      taste: normalizeTaste((r as Record<string, unknown>).taste),
      restingUntil: isoOrNull(r.restingUntil),
      homeAt: isoOrNull(r.homeAt),
      /*
       * 待批的那件事。老状态里没有 —— 读不到就是没有，不是坏了。
       * 逐字段验，理由和 `pledge` 一样：一座认不出来的城会让面板上那句
       * 「想去 X」变成「想去 undefined」，而按钮还是能点。
       */
      ask: (() => {
        const a = r.ask;
        if (!a || typeof a !== 'object') return null;
        const o = a as Record<string, unknown>;
        if (o.kind !== 'depart' && o.kind !== 'accept' && o.kind !== 'away_depart') return null;
        // away_depart 可能回家（cityId 为空串），其余仍要求合法城市。
        if (o.kind !== 'away_depart' && (typeof o.cityId !== 'string' || !cityById(o.cityId))) return null;
        if (o.kind === 'away_depart' && typeof o.cityId !== 'string') return null;
        if (typeof o.askedAt !== 'string' || !Number.isFinite(Date.parse(o.askedAt))) return null;
        const askId = typeof o.askId === 'string' && o.askId.trim()
          ? o.askId.trim().slice(0, 64)
          : legacyAskId(o);
        const pledgeInviteId = typeof o.pledgeInviteId === 'string' && o.pledgeInviteId.trim()
          ? o.pledgeInviteId.trim().slice(0, 64)
          : (o.pledgeInviteId === null ? null : undefined);
        const originPhase = o.originPhase === 'home' || o.originPhase === 'staying' || o.originPhase === 'traveling'
          ? o.originPhase
          : undefined;
        const originCityId = typeof o.originCityId === 'string' && o.originCityId.trim()
          ? o.originCityId.trim().slice(0, 64)
          : (o.originCityId === null ? null : undefined);
        return {
          askId,
          kind: o.kind,
          cityId: o.cityId,
          days: Number.isFinite(Number(o.days)) ? Math.min(14, Math.max(1, Math.round(Number(o.days)))) : null,
          inviteId: typeof o.inviteId === 'string' ? o.inviteId.slice(0, 64) : null,
          withPet: typeof o.withPet === 'string' ? clipText(o.withPet, 24) : null,
          note: typeof o.note === 'string' ? clipText(o.note, 60) : null,
          askedAt: o.askedAt,
          ...(pledgeInviteId !== undefined ? { pledgeInviteId } : {}),
          ...(originPhase !== undefined ? { originPhase } : {}),
          ...(originCityId !== undefined ? { originCityId } : {}),
          // 读档恢复后归属不明，一律要求显式 askId 才能消费。
          requireAskId: true,
        };
      })(),
      askNoAt: isoOrNull(r.askNoAt),
      askNoInviteId: typeof r.askNoInviteId === 'string' && r.askNoInviteId.trim()
        ? r.askNoInviteId.trim().slice(0, 64)
        : null,
      askSeq: (() => {
        const rawSeq = Number.isFinite(Number(r.askSeq)) && Number(r.askSeq) > 0
          ? Math.floor(Number(r.askSeq))
          : 0;
        const hasRawAsk = Boolean(r.ask && typeof r.ask === 'object');
        const hasAskNo = Boolean(isoOrNull(r.askNoAt)) || (typeof r.askNoInviteId === 'string' && Boolean(r.askNoInviteId.trim()));
        return (hasRawAsk || hasAskNo) ? Math.max(1, rawSeq) : rawSeq;
      })(),
      wishes: Array.isArray(r.wishes)
        ? (r.wishes as unknown[]).filter((x): x is string => typeof x === 'string' && !!cityById(x))
        : [],
      /*
       * 承诺。老状态里没有这个字段 —— 读不到就是「没有约定」，不是坏了。
       * 逐字段验而不是整个信：一个 `cityId` 认不出来的承诺，会让她天天
       * 朝一座不存在的城市走（`moveOn` 里强制目的地那条分支），而且不报错。
       */
      pledge: (() => {
        const p = r.pledge;
        if (!p || typeof p !== 'object') return null;
        const o = p as Record<string, unknown>;
        const pledgeCity = typeof o.cityId === 'string'
          ? (cityById(o.cityId) ?? cityByName(o.cityId))
          : null;
        if (!pledgeCity) return null;
        if (typeof o.acceptedAt !== 'string' || !Number.isFinite(Date.parse(o.acceptedAt))) return null;
        const arrived = typeof o.arrivedAt === 'string' && Number.isFinite(Date.parse(o.arrivedAt))
          ? o.arrivedAt
          : null;
        /*
         * 见面城。**认不出来的 id 一律当没这一级**（退回老口径：就在 cityId 见），
         * 而不是整条承诺作废 —— 一座写错的见面城不该让她把约人也丢了。
         */
        const meetCityId = typeof o.meetCityId === 'string' && cityById(o.meetCityId)
          ? o.meetCityId
          : undefined;
        const meetArrived = typeof o.meetArrivedAt === 'string' && Number.isFinite(Date.parse(o.meetArrivedAt))
          ? o.meetArrivedAt
          : null;
        const meetSeenAt = typeof o.meetSeenAt === 'string' && Number.isFinite(Date.parse(o.meetSeenAt))
          ? o.meetSeenAt
          : null;
        // 认不出的走法当「没点名」—— 动身时她自己挑，比卡在一个已删掉的 modeId 上好。
        const modeId = typeof o.modeId === 'string' && modeById(o.modeId as ModeId) ? o.modeId as ModeId : undefined;
        const willingModeId = typeof o.willingModeId === 'string' && modeById(o.willingModeId as ModeId) ? o.willingModeId as ModeId : undefined;
        const pausedTravelMs = Number.isFinite(Number(o.pausedTravelMs)) && Number(o.pausedTravelMs) > 0
          ? Math.round(Number(o.pausedTravelMs))
          : undefined;
        const pausedWaitMs = Number.isFinite(Number(o.pausedWaitMs)) && Number(o.pausedWaitMs) > 0
          ? Math.round(Number(o.pausedWaitMs))
          : undefined;
        const withPetIds = Array.isArray(o.withPetIds)
          ? [...new Set(
            o.withPetIds
              .filter((x): x is string => typeof x === 'string' && !!x.trim())
              .map((x) => x.trim().slice(0, 64)),
          )].slice(0, 8)
          : undefined;
        const rawPets = r.pets && typeof r.pets === 'object'
          ? (r.pets as Record<string, { times?: unknown } | undefined>)
          : null;
        const explicitRemembered = Array.isArray(o.rememberedPetIds)
          ? [...new Set(
            o.rememberedPetIds
              .filter((x): x is string => typeof x === 'string' && !!x.trim())
              .map((x) => x.trim().slice(0, 64)),
          )].slice(0, 16)
          : undefined;
        const explicitLegacyUnverified = Array.isArray(o.legacyUnverifiedPetIds)
          ? [...new Set(
            o.legacyUnverifiedPetIds
              .filter((x): x is string => typeof x === 'string' && !!x.trim())
              .map((x) => x.trim().slice(0, 64)),
          )].slice(0, 16)
          : undefined;
        // G5/P7 + H7：缺 rememberedPetIds 的旧档，仅将前 withPets.length 个且记忆库已印证 times>0 的历史成员迁入已确认账本；
        // 超出展示名上限的旧成员（第 4～8 位）保留进 legacyUnverifiedPetIds，待后续认领结合记忆与同行簿核实。
        const legacyMigration = (() => {
          if (explicitRemembered !== undefined || !withPetIds?.length) {
            return { remembered: undefined, unverified: undefined };
          }
          const namesArr = Array.isArray(o.withPets) && o.withPets.length
            ? o.withPets.filter((x): x is string => typeof x === 'string').map((x) => x.trim())
            : (typeof o.withPet === 'string' && o.withPet.trim() ? [o.withPet.trim()] : []);
          const ids: string[] = [];
          const unverified: string[] = [];
          for (let i = 0; i < withPetIds.length; i++) {
            const name = namesArr[i];
            if (name) {
              if (rawPets && Number(rawPets[name]?.times) > 0) ids.push(withPetIds[i]);
            } else {
              unverified.push(withPetIds[i]);
            }
          }
          return {
            remembered: ids.length ? [...new Set(ids)].slice(0, 16) : undefined,
            unverified: unverified.length ? [...new Set(unverified)].slice(0, 16) : undefined,
          };
        })();
        const rememberedPetIds = explicitRemembered ?? legacyMigration.remembered;
        const legacyUnverifiedPetIds = explicitLegacyUnverified ?? legacyMigration.unverified;
        const rawPc = o.partyCheck && typeof o.partyCheck === 'object'
          ? (o.partyCheck as Record<string, unknown>)
          : null;
        const pcStatuses = new Set(['arrived', 'en_route', 'bailed', 'stale', 'waiting']);
        const partyCheck = rawPc
          && typeof rawPc.checkedAt === 'string'
          && Number.isFinite(Date.parse(rawPc.checkedAt))
          && typeof rawPc.status === 'string'
          && pcStatuses.has(rawPc.status)
          && typeof rawPc.summary === 'string'
          ? {
              checkedAt: rawPc.checkedAt,
              status: rawPc.status as PartyCheckStatus,
              summary: rawPc.summary.slice(0, 160),
            }
          : undefined;
        return {
          cityId: pledgeCity.id,
          days: Number.isFinite(Number(o.days)) ? Math.min(30, Math.max(1, Math.round(Number(o.days)))) : 1,
          withPet: typeof o.withPet === 'string' ? clipText(o.withPet, 24) : '一只鱼',
          // 没有就是老数据：undefined，由 `whoOf` 退回单人口径。
          withPets: Array.isArray(o.withPets)
            ? o.withPets.filter((x): x is string => typeof x === 'string' && !!x)
                .slice(0, 3).map((x) => clipText(x, 24))
            : undefined,
          ...(withPetIds?.length ? { withPetIds } : {}),
          ...(rememberedPetIds ? { rememberedPetIds } : {}),
          ...(legacyUnverifiedPetIds?.length ? { legacyUnverifiedPetIds } : {}),
          ...(o.autoPaused === true ? { autoPaused: true } : {}),
          ...(partyCheck ? { partyCheck } : {}),
          inviteId: typeof o.inviteId === 'string' ? o.inviteId.slice(0, 32) : '',
          acceptedAt: o.acceptedAt,
          acceptedAtRealMs: typeof o.acceptedAtRealMs === 'number' && Number.isFinite(o.acceptedAtRealMs)
            ? o.acceptedAtRealMs
            : (Number.isFinite(Date.parse(o.acceptedAt)) ? Date.parse(o.acceptedAt) : undefined),
          notifiedBailedPetIds: Array.isArray(o.notifiedBailedPetIds)
            ? o.notifiedBailedPetIds.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 16)
            : undefined,
          knownMemberPetIds: Array.isArray(o.knownMemberPetIds)
            ? o.knownMemberPetIds.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 16)
            : undefined,
          arrivedAt: arrived,
          ...(meetCityId ? { meetCityId, meetArrivedAt: meetArrived, ...(meetSeenAt ? { meetSeenAt } : {}) } : {}),
          ...(modeId ? { modeId } : {}),
          ...(willingModeId ? { willingModeId } : {}),
          ...(pausedTravelMs ? { pausedTravelMs } : {}),
          ...(pausedWaitMs ? { pausedWaitMs } : {}),
          ...(typeof o.roomTypeId === 'string' && o.roomTypeId ? { roomTypeId: o.roomTypeId.slice(0, 32) } : {}),
        };
      })(),
      claimedInvites: (() => {
        if (!Array.isArray(r.claimedInvites)) return [];
        const seen = new Set<string>();
        const out: string[] = [];
        for (let i = r.claimedInvites.length - 1; i >= 0; i--) {
          const raw = r.claimedInvites[i];
          if (typeof raw !== 'string') continue;
          const id = raw.trim().slice(0, 64);
          if (!id || seen.has(id)) continue;
          seen.add(id);
          out.push(id);
          if (out.length >= 20) break;
        }
        return out.reverse();
      })(),
      spent: Number.isFinite(Number(r.spent)) && Number(r.spent) >= 0 ? Math.round(Number(r.spent)) : 0,
      earned: Number.isFinite(Number(r.earned)) && Number(r.earned) >= 0
        ? Math.round(Number(r.earned))
        : 0,
      lastLodgingSpend: (() => {
        const ls = r.lastLodgingSpend as { id?: unknown; dateKey?: unknown } | null | undefined;
        return ls && typeof ls === 'object' && typeof ls.id === 'string' && ls.id && typeof ls.dateKey === 'string' && ls.dateKey
          ? { id: ls.id, dateKey: ls.dateKey }
          : null;
      })(),
      /*
       * 车费桥的判重表（2026-11-10）。老状态里没有这一段 —— 读成空数组，不是「坏了」。
       *
       * **逐条校验，坏条丢掉而不是整表丢。** 整表丢的后果是「所有历史车费重新可以被记一遍」，
       * 那比丢一条严重得多。只认得出形状的字段：没有 id 或 dateKey 的行一律丢，
       * 因为这两样后面每处都要用。
       */
      rideApplied: Array.isArray(r.rideApplied)
        ? (r.rideApplied as unknown[])
          .filter((a): a is RideApplied => {
            if (!a || typeof a !== 'object') return false;
            const o = a as Record<string, unknown>;
            return typeof o.id === 'string' && o.id !== ''
              && typeof o.dateKey === 'string'
              && (o.status === 'applied' || o.status === 'rejected')
              && Number.isFinite(Number(o.fare));
          })
          .map((a) => {
            const o = a as unknown as Record<string, unknown>;
            const kind = o.kind === 'normal' || o.kind === 'rare' || o.kind === 'special' || o.kind === 'rental'
              ? o.kind
              : undefined;
            const crossCity = o.crossCity === true;
            const fromCityId = typeof o.fromCityId === 'string' && o.fromCityId ? o.fromCityId : undefined;
            const toCityId = typeof o.toCityId === 'string' && o.toCityId ? o.toCityId : undefined;
            const distanceKmVal = Number(o.distanceKm);
            return {
              id: a.id,
              at: typeof a.at === 'string' ? a.at : '',
              fare: Math.round(Number(a.fare)),
              dateKey: a.dateKey,
              status: a.status,
              ...(kind ? { kind } : {}),
              ...(crossCity ? { crossCity: true } : {}),
              ...(fromCityId ? { fromCityId } : {}),
              ...(toCityId ? { toCityId } : {}),
              ...(Number.isInteger(distanceKmVal) && distanceKmVal > 0 ? { distanceKm: distanceKmVal } : {}),
              ...(typeof a.reason === 'string' ? { reason: a.reason } : {}),
              ...(a.atClamped === true ? { atClamped: true } : {}),
              ...(typeof a.note === 'string' && a.note ? { note: a.note } : {}),
            };
          })
          .slice(-APPLIED_KEEP)
        : [],
      /*
       * 短工。老状态里没有这个字段 —— 读不到就 null，不是「坏了」。
       * 逐字段校验而不是整个信：一个 until 写坏了的 work，会让她永远在打工、永远不完工。
       */
      work: (() => {
        const w = r.work;
        if (!w || typeof w !== 'object') return null;
        const o = w as Record<string, unknown>;
        if (typeof o.cityId !== 'string' || !cityById(o.cityId)) return null;
        if (typeof o.until !== 'string' || !Number.isFinite(Date.parse(o.until))) return null;
        if (!Number.isFinite(Number(o.pay))) return null;
        return {
          cityId: o.cityId,
          startedOn: typeof o.startedOn === 'string' ? o.startedOn : '',
          until: o.until,
          pay: Math.max(0, Math.round(Number(o.pay))),
          gig: typeof o.gig === 'string' && o.gig ? o.gig : '短工',
        };
      })(),
      workStints: Number.isFinite(Number(r.workStints)) && Number(r.workStints) > 0
        ? Math.round(Number(r.workStints))
        : 0,      // **必须判类型，不能只判 Number.isFinite(Number(x))** ——
      // `Number(null)` 是 0、`Number('')` 也是 0，于是「没有方向」被读成「正北」，
      // 她从家出发第一段就只能往北挑。这个坑 2026-10-31 在真机上一次就撞上了：
      // state.json 里 heading 是 null，读出来变成了 0。
      heading: typeof r.heading === 'number' && Number.isFinite(r.heading) ? r.heading : null,
      lastKm: Number.isFinite(Number(r.lastKm)) && Number(r.lastKm) >= 0 ? Number(r.lastKm) : 0,
      returning: r.returning === true,
      // 老状态里没有这两个字段 —— 读不到就是「不知道」，不是「待够了」。
      homeReason: isHomeReason(r.homeReason) ? r.homeReason : null,
      returnReason: isHomeReason(r.returnReason) ? r.returnReason : null,
      lastBeatKey: typeof r.lastBeatKey === 'string' ? r.lastBeatKey : null,
      sentBeatKeys: Array.isArray(r.sentBeatKeys)
        ? (r.sentBeatKeys as unknown[]).filter((x): x is string => typeof x === 'string' && x.length <= 120).slice(-64)
        : [],
      /*
       * 老状态里没有这个字段 → null = 第一次运行，不算「他离开了很久」。
       * **这一行必须加**：load 是逐字段构造的，只改类型和默认值不顶用 ——
       * 2026-11-11 我漏了它，结果写进文件的值读回来永远是 null。
       */
      lastTickAt: isoOrNull(r.lastTickAt),
      /*
       * 老状态里没有这一项 → null = 「不知道他离开多久」，这一轮不报。
       * 升级后的第一次巡检会把它写成当前时刻，从此正常滚动。
       * 这样老用户不会因为「上次写盘是几小时前」白挨一次假的「你离开了 N 小时」。
       */
      lastSeenAt: isoOrNull(r.lastSeenAt),
      /*
       * 老状态里没有这一项 —— 读不到就是「没改过」，不是空对象。
       * 逐项校验而不是整包信任：这份文件用户能手改，一个坏项不该让整份 state 报废。
       */
      /*
       * 老状态里没有这一项 —— 读不到就是「还没定」，不是「没住过」。
       * 校验到字段一级：这份文件用户能手改，一个坏项不该让整份 state 报废。
       */
      lodging: normalizeStayLodging(r.lodging),
      /* 单 37：多趟离线归途队列与 P1 旅行睡眠切片。 */
      pendingReturnBundles: normalizeReturnBundles(r.pendingReturnBundles),
      travelSleepSlice: normalizeTravelSleepSlice(r.travelSleepSlice),
      validSleepSegments: normalizeValidSleepSegments(r.validSleepSegments ?? r.sleepSegments),
      sleepSegments: normalizeValidSleepSegments(r.sleepSegments ?? r.validSleepSegments),
      preservedStayLedgers: normalizePreservedStayLedgers(r.preservedStayLedgers),
      handledPendingReceiptIds: Array.isArray(r.handledPendingReceiptIds)
        ? [...new Set((r.handledPendingReceiptIds as unknown[])
            .filter((x): x is string => typeof x === 'string' && !!x.trim())
            .map((x) => x.trim().slice(0, 120)))].slice(-1000)
        : [],
      planPatches: Array.isArray(r.planPatches)
        ? (r.planPatches as unknown[]).filter((x): x is PlanPatch => {
            const o = x as Partial<PlanPatch> | null;
            return !!o
              && typeof o.dateKey === 'string'
              && typeof o.cityId === 'string'
              && typeof o.at === 'number' && Number.isFinite(o.at)
              && typeof o.what === 'string'
              && typeof o.spot === 'string'
              /* 2026-11-10：`kind` 可以没有（老存档），有就必须是字符串 ——
                 类型不对的补丁带进来会静默贴不上，比丢掉更难查。 */
              && (o.kind === undefined || typeof o.kind === 'string')
              /* 单 5：预约餐 id 与反哺标记随补丁贴回，类型不对的单独丢掉这一条。 */
              && (o.mealId === undefined || typeof o.mealId === 'string')
              && (o.lifeEffectSent === undefined || typeof o.lifeEffectSent === 'boolean')
              && (o.until === undefined || (typeof o.until === 'number' && Number.isFinite(o.until)))
              && (o.fallback === undefined || typeof o.fallback === 'boolean')
              /* 单 33 返修 R3：连续替换链的原始自动景点名；老存档缺省兼容。 */
              && (o.autoOriginSpot === undefined
                || (typeof o.autoOriginSpot === 'string' && !!o.autoOriginSpot.trim()));
          })
        : [],
      ownerPlans: Array.isArray(r.ownerPlans)
        ? (r.ownerPlans as unknown[])
          .filter((x): x is OwnerPlanSegment => {
            const o = x as Partial<OwnerPlanSegment> | null;
            return !!o
              && typeof o.id === 'string' && !!o.id
              && typeof o.cityId === 'string' && !!o.cityId;
          })
          .map((o) => ({
            id: o.id,
            cityId: o.cityId,
            cityName: typeof o.cityName === 'string' && o.cityName ? o.cityName : o.cityId,
            days: Math.max(0, Math.min(90, Math.round(Number(o.days) || 0))),
            spot: typeof o.spot === 'string' ? clipText(o.spot, 60) : '',
            note: typeof o.note === 'string' ? clipText(o.note, 140) : '',
            source: o.source === 'both' ? 'both' : 'owner',
            createdAt: typeof o.createdAt === 'string' && o.createdAt ? o.createdAt : new Date(0).toISOString(),
          }))
          .slice(-12)
        : [],
      roadMarks: Array.isArray(r.roadMarks)
        ? (r.roadMarks as unknown[]).filter((x): x is string => typeof x === 'string')
        : [],
      // 老状态里没有这一格 → 空表 = 「还没单独喂过哪一顿」，与旧行为逐位一致。
      ateKeys: Array.isArray(r.ateKeys)
        ? (r.ateKeys as unknown[]).filter((x): x is string => typeof x === 'string').slice(-24)
        : [],
      /*
       * 单 5：五维反哺账本逐字段校验，3 天前旧项直接丢。
       * `load()` 是逐字段构造的 —— 只加类型和默认值不读回来，等于没做。
       */
      lifeEffectLedger: (() => {
        const o = (r.lifeEffectLedger ?? {}) as Partial<LifeEffectLedger>;
        /*
         * 3 天滚动的基准取账本里**最新的一天**，不取墙上时钟：
         * 世界时钟可以被倍速 / 测试冻结在过去，拿 Date.now() 当基准会把昨天的预约
         * 当场清掉。生产里最新一天≈今天，滚动效果一样。
         */
        const allKeys = [
          ...(Array.isArray(o.sentKeys) ? o.sentKeys : []),
          ...(Array.isArray(o.bathDoneDays) ? o.bathDoneDays : []),
          ...(Array.isArray(o.scheduledMeals)
            ? o.scheduledMeals.flatMap((x) => [String((x as { dateKey?: unknown })?.dateKey ?? '')]) : []),
        ] as unknown[];
        const dates = allKeys
          .flatMap((k) => String(k).match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? [])
          .sort();
        const latest = dates[dates.length - 1] ?? new Date(0).toISOString().slice(0, 10);
        const cutoff = new Date(Date.parse(`${latest}T00:00:00Z`) - 3 * 86_400_000).toISOString().slice(0, 10);
        const recent = (key: string): boolean => {
          const d = String(key).match(/(\d{4}-\d{2}-\d{2})/)?.[1];
          return !d || d >= cutoff;
        };
        const sentKeys = Array.isArray(o.sentKeys)
          ? (o.sentKeys as unknown[]).filter((x): x is string => typeof x === 'string' && recent(x)).slice(-200)
          : [];
        const bathDoneDays = Array.isArray(o.bathDoneDays)
          ? (o.bathDoneDays as unknown[]).filter((x): x is string => typeof x === 'string' && recent(x)).slice(-60)
          : [];
        const scheduledMeals = Array.isArray(o.scheduledMeals)
          ? (o.scheduledMeals as unknown[]).flatMap((x): LifeEffectLedger['scheduledMeals'] => {
              const m = x as Partial<LifeEffectLedger['scheduledMeals'][number]>;
              if (!m || typeof m !== 'object' || typeof m.mealId !== 'string' || !m.mealId) return [];
              if (typeof m.dateKey !== 'string' || m.dateKey < cutoff) return [];
              if (typeof m.cityId !== 'string' || typeof m.at !== 'number' || !Number.isFinite(m.at)) return [];
              const slotKind = m.slotKind === 'breakfast' || m.slotKind === 'lunch' || m.slotKind === 'dinner'
                ? m.slotKind
                : 'beat';
              return [{
                mealId: m.mealId,
                dateKey: m.dateKey,
                cityId: m.cityId,
                at: m.at,
                slotKind,
                label: typeof m.label === 'string' ? m.label.slice(0, 60) : '',
                foodGain: Number.isFinite(Number(m.foodGain)) ? Number(m.foodGain) : 0,
                socialGain: Number.isFinite(Number(m.socialGain)) ? Number(m.socialGain) : 0,
                ...(typeof m.moodText === 'string' ? { moodText: m.moodText.slice(0, 140) } : {}),
                ...(typeof m.dish === 'string' ? { dish: m.dish.slice(0, 20) } : {}),
                ...(m.mealPeriod === 'breakfast' || m.mealPeriod === 'lunch' || m.mealPeriod === 'dinner'
                  ? { mealPeriod: m.mealPeriod } : {}),
              }];
            }).slice(-60)
          : [];
        return { sentKeys, bathDoneDays, scheduledMeals };
      })(),
      restLifeEffectOn: typeof r.restLifeEffectOn === 'string' ? r.restLifeEffectOn : null,
      // 老状态里没有这一格 → `null` = 「没有在等的那一趟」，与旧行为逐位一致。
      pendingDepart: (() => {
        const p = r.pendingDepart as Record<string, unknown> | null | undefined;
        if (!p || typeof p !== 'object') return null;
        const toId = typeof p.toId === 'string' ? p.toId.trim() : '';
        const afterMs = Number(p.afterMs);
        if (!toId || !Number.isFinite(afterMs) || afterMs <= 0) return null;
        const pledgeInviteId = typeof p.pledgeInviteId === 'string' && p.pledgeInviteId.trim()
          ? p.pledgeInviteId.trim().slice(0, 64)
          : (p.pledgeInviteId === null ? null : undefined);
        const originPhase = p.originPhase === 'home' || p.originPhase === 'staying' || p.originPhase === 'traveling'
          ? p.originPhase
          : undefined;
        const originCityId = typeof p.originCityId === 'string' && p.originCityId.trim()
          ? p.originCityId.trim().slice(0, 64)
          : (p.originCityId === null ? null : undefined);
        return {
          kind: p.kind === 'moveOn' ? 'moveOn' as const : 'depart' as const,
          toId,
          modeId: typeof p.modeId === 'string' && p.modeId ? p.modeId : null,
          modeWord: typeof p.modeWord === 'string' && p.modeWord ? p.modeWord : null,
          afterMs,
          reason: typeof p.reason === 'string' ? p.reason : '',
          ...(pledgeInviteId !== undefined ? { pledgeInviteId } : {}),
          ...(originPhase !== undefined ? { originPhase } : {}),
          ...(originCityId !== undefined ? { originCityId } : {}),
        };
      })(),
      stayDateKey: typeof r.stayDateKey === 'string' ? r.stayDateKey : null,
      decidedOn: typeof r.decidedOn === 'string' ? r.decidedOn : null,
      // 老状态里没有这两格：当作「没有等着走的那一趟」。
      announceDepartOn: typeof r.announceDepartOn === 'string' ? r.announceDepartOn : null,
      announceCityId: typeof r.announceCityId === 'string' ? r.announceCityId : null,
      announceModeId: typeof r.announceModeId === 'string' && r.announceModeId && modeById(r.announceModeId as ModeId) ? r.announceModeId : null,
      announceModeWord: typeof r.announceModeWord === 'string' && r.announceModeWord ? r.announceModeWord : null,
      announceReturn: r.announceReturn === true,
      pendingReturnChoice: (() => {
        const o = r.pendingReturnChoice;
        if (!o || typeof o !== 'object') return null;
        const q = o as Record<string, unknown>;
        if (typeof q.askedAtIso !== 'string' || !Number.isFinite(Date.parse(q.askedAtIso))) return null;
        if (typeof q.fromCityId !== 'string' || !cityById(q.fromCityId)) return null;
        return {
          ...(typeof q.id === 'string' ? { id: q.id } : {}),
          ...(typeof q.tripId === 'string' ? { tripId: q.tripId } : {}),
          ...(typeof q.legId === 'string' ? { legId: q.legId } : {}),
          ...(typeof q.homeId === 'string' ? { homeId: q.homeId } : {}),
          ...(q.toCurrentHome === true ? { toCurrentHome: true } : {}),
          askedAtIso: q.askedAtIso,
          fromCityId: q.fromCityId,
          reason: typeof q.reason === 'string' ? q.reason.slice(0, 32) : 'done',
        };
      })(),
      pendingLegCancel: (() => {
        const o = r.pendingLegCancel;
        if (!o || typeof o !== 'object') return null;
        const q = o as Record<string, unknown>;
        if (typeof q.legId !== 'string' || !q.legId) return null;
        if (typeof q.refundPendingId !== 'string' || !q.refundPendingId.startsWith('lp-tr-')) return null;
        if (typeof q.cancelKey !== 'string' || !q.cancelKey.startsWith('leg-cancel:')) return null;
        return {
          legId: q.legId,
          refundPendingId: q.refundPendingId,
          cancelKey: q.cancelKey,
          ...(typeof q.carRefundPendingId === 'string' && q.carRefundPendingId.startsWith('lp-tr-')
            ? { carRefundPendingId: q.carRefundPendingId } : {}),
          ...(q.phase === 'awaiting_orig_receipt' || q.phase === 'refunding' || q.phase === 'settled' || q.phase === 'failed' || q.phase === 'redirecting'
            ? { phase: q.phase } : {}),
          ...(typeof q.failureReason === 'string' && q.failureReason ? { failureReason: q.failureReason.slice(0, 160) } : {}),
          ...(q.destId === null ? { destId: null }
            : typeof q.destId === 'string' && cityById(q.destId) ? { destId: q.destId } : {}),
          ...(typeof q.modeId === 'string' && q.modeId ? { modeId: q.modeId.slice(0, 24) } : {}),
          ...(typeof q.modeWord === 'string' && q.modeWord ? { modeWord: q.modeWord.slice(0, 24) } : {}),
          startedRealMs: typeof q.startedRealMs === 'number' && Number.isFinite(q.startedRealMs)
            ? q.startedRealMs : 0,
        };
      })(),
      pendingLegRedirect: (() => {
        const o = r.pendingLegRedirect;
        if (!o || typeof o !== 'object') return null;
        const q = o as Record<string, unknown>;
        if (q.destId !== null && !(typeof q.destId === 'string' && cityById(q.destId))) return null;
        return {
          destId: q.destId === null ? null : String(q.destId),
          ...(typeof q.modeId === 'string' && q.modeId ? { modeId: q.modeId.slice(0, 24) } : {}),
          ...(typeof q.modeWord === 'string' && q.modeWord ? { modeWord: q.modeWord.slice(0, 24) } : {}),
          ...(typeof q.startedRealMs === 'number' && Number.isFinite(q.startedRealMs) ? { startedRealMs: q.startedRealMs } : {}),
        };
      })(),
      pendingBreakfastDelivery: (() => {
        const o = r.pendingBreakfastDelivery;
        if (!o || typeof o !== 'object') return null;
        const q = o as Record<string, unknown>;
        if (typeof q.dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(q.dateKey)) return null;
        if (typeof q.cityId !== 'string' || !cityById(q.cityId)) return null;
        if (typeof q.periodKey !== 'string' || !q.periodKey) return null;
        const vdRaw = q.vitalsDelta && typeof q.vitalsDelta === 'object' ? q.vitalsDelta as Record<string, unknown> : {};
        const vitalsDelta: Record<string, number> = {};
        for (const [k, v] of Object.entries(vdRaw)) {
          const n = Number(v);
          if (Number.isFinite(n)) vitalsDelta[k] = n;
        }
        return {
          dateKey: q.dateKey,
          cityId: q.cityId,
          periodKey: q.periodKey.slice(0, 120),
          mealKey: typeof q.mealKey === 'string' ? q.mealKey.slice(0, 120) : '',
          at: Number.isFinite(Number(q.at)) ? Number(q.at) : 0,
          vitalsDelta,
          needPush: q.needPush === true,
          ...(typeof q.text === 'string' ? { text: q.text.slice(0, 400) } : {}),
          ...(Number.isFinite(Number(q.attempts)) ? { attempts: Number(q.attempts) } : {}),
        };
      })(),
      eveningStayCheckedKey: typeof r.eveningStayCheckedKey === 'string' && r.eveningStayCheckedKey
        ? r.eveningStayCheckedKey
        : null,
      dayDigests: Array.isArray(r.dayDigests)
        ? (r.dayDigests as unknown[])
          .flatMap((x): DayDigest[] => {
            if (!x || typeof x !== 'object') return [];
            const o = x as Record<string, unknown>;
            if (typeof o.dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.dateKey)) return [];
            if (typeof o.cityId !== 'string' || !o.cityId) return [];
            const spots = Array.isArray(o.spots)
              ? o.spots.filter((s): s is string => typeof s === 'string' && !!s.trim()).slice(0, 4)
              : [];
            const meals = Array.isArray(o.meals)
              ? o.meals.filter((m): m is string => typeof m === 'string' && !!m.trim()).slice(0, 3)
              : [];
            return [{
              dateKey: o.dateKey,
              cityId: o.cityId,
              cityName: typeof o.cityName === 'string' && o.cityName ? o.cityName : (cityById(o.cityId)?.name ?? o.cityId),
              spots,
              meals,
              ...(typeof o.mate === 'string' && o.mate ? { mate: o.mate.slice(0, 40) } : {}),
              archivedAt: typeof o.archivedAt === 'string' ? o.archivedAt : '',
            }];
          })
          .slice(-2)
        : [],
      lastDayDigest: (() => {
        const x = r.lastDayDigest;
        if (!x || typeof x !== 'object') return null;
        const o = x as Record<string, unknown>;
        if (typeof o.dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.dateKey)) return null;
        if (typeof o.cityId !== 'string' || !o.cityId) return null;
        const spots = Array.isArray(o.spots)
          ? o.spots.filter((s): s is string => typeof s === 'string' && !!s.trim()).slice(0, 4)
          : [];
        const meals = Array.isArray(o.meals)
          ? o.meals.filter((m): m is string => typeof m === 'string' && !!m.trim()).slice(0, 3)
          : [];
        return {
          dateKey: o.dateKey,
          cityId: o.cityId,
          cityName: typeof o.cityName === 'string' && o.cityName ? o.cityName : (cityById(o.cityId)?.name ?? o.cityId),
          spots,
          meals,
          ...(typeof o.mate === 'string' && o.mate ? { mate: o.mate.slice(0, 40) } : {}),
          archivedAt: typeof o.archivedAt === 'string' ? o.archivedAt : '',
        };
      })(),
      onlineDayMs: (() => {
        const m = r.onlineDayMs;
        if (!m || typeof m !== 'object' || Array.isArray(m)) return {};
        const out: Record<string, number> = {};
        for (const [k, v] of Object.entries(m as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).slice(-400)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) {
            out[k] = Math.min(86_400_000, Math.round(v));
          }
        }
        return out;
      })(),
      spotDaysConsumed: Number.isFinite(Number(r.spotDaysConsumed)) && Number(r.spotDaysConsumed) >= 0
        ? Math.min(999, Math.floor(Number(r.spotDaysConsumed)))
        : 0,
      coreSpotDayKey: typeof r.coreSpotDayKey === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.coreSpotDayKey)
        ? r.coreSpotDayKey
        : null,
      /* 单 33：景点级访问账本（校验字符串、按 dateKey|cityId|spot 去重、保留最新 200 条）。 */
      spotVisits: (() => {
        if (!Array.isArray(r.spotVisits)) return [] as SpotVisit[];
        const valid: SpotVisit[] = [];
        for (const x of r.spotVisits as unknown[]) {
          if (!x || typeof x !== 'object') continue;
          const o = x as Record<string, unknown>;
          if (typeof o.dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.dateKey)) continue;
          if (typeof o.cityId !== 'string' || !o.cityId.trim()) continue;
          if (typeof o.spot !== 'string' || !o.spot.trim()) continue;
          valid.push({ dateKey: o.dateKey, cityId: o.cityId.trim().slice(0, 64), spot: clipText(o.spot.trim(), 60) });
        }
        const seen = new Set<string>();
        const out: SpotVisit[] = [];
        for (let i = valid.length - 1; i >= 0 && out.length < 200; i--) {
          const v = valid[i]!;
          const key = `${v.dateKey}|${v.cityId}|${v.spot}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push(v);
        }
        return out.reverse();
      })(),
      /* 单 33：提醒/兜底标记（逐字段校验，按 dateKey 降序保留最近 60 个 key）。 */
      spotPlanMarkers: (() => {
        const rawMarkers = r.spotPlanMarkers;
        if (!rawMarkers || typeof rawMarkers !== 'object' || Array.isArray(rawMarkers)) return {} as Record<string, SpotPlanMarker>;
        const parsed: Record<string, SpotPlanMarker> = {};
        for (const [key, v] of Object.entries(rawMarkers as Record<string, unknown>)) {
          if (!/^\d{4}-\d{2}-\d{2}\|(morning|afternoon)$/.test(key)) continue;
          if (!v || typeof v !== 'object' || Array.isArray(v)) continue;
          const o = v as Record<string, unknown>;
          if (typeof o.cityId !== 'string' || !o.cityId.trim()) continue;
          const marker: Record<string, unknown> = { cityId: o.cityId.trim().slice(0, 64) };
          for (const field of ['reminderSentAt', 'fallbackPlannedAt', 'fallbackSpot', 'userPlannedAt', 'fallbackReplacedAt'] as const) {
            if (typeof o[field] === 'string' && o[field].trim()) marker[field] = o[field].trim().slice(0, 64);
          }
          if (typeof o.fallbackBeatAt === 'number' && Number.isFinite(o.fallbackBeatAt)) marker.fallbackBeatAt = o.fallbackBeatAt;
          parsed[key] = marker as unknown as SpotPlanMarker;
        }
        const keys = Object.keys(parsed).sort((a, b) => b.slice(0, 10).localeCompare(a.slice(0, 10))).slice(0, 60);
        const kept: Record<string, SpotPlanMarker> = {};
        for (const k of keys) kept[k] = parsed[k]!;
        return kept;
      })(),
      lifeTravelGatePolicy: (() => {
        const g = r.lifeTravelGatePolicy;
        if (!g || typeof g !== 'object' || Array.isArray(g)) return null;
        const minCents = toCents(g.minOwnCash);
        const syncedAtMs = g.syncedAtMs;
        if (minCents === null) return null;
        if (typeof syncedAtMs !== 'number' || !Number.isSafeInteger(syncedAtMs) || syncedAtMs < 0) return null;
        return { minOwnCash: minCents / 100, syncedAtMs, lifeSeen: g.lifeSeen === true };
      })(),
      duoBridge: (() => {
        const d = r.duoBridge;
        if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
        const o = d as Record<string, unknown>;
        const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
        const appliedAgreementIds = [...new Set(
          (Array.isArray(o.appliedAgreementIds) ? o.appliedAgreementIds : [])
            .filter((x): x is string => typeof x === 'string' && !!x.trim())
            .map((x) => x.trim().slice(0, 120)),
        )].slice(-200);

        const pendingRoutes: DuoBridgePendingRoute[] = [];
        if (Array.isArray(o.pendingRoutes)) {
          for (const raw of o.pendingRoutes) {
            if (pendingRoutes.length >= 2) break;
            if (!raw || typeof raw !== 'object') continue;
            const pr = raw as Record<string, unknown>;
            const agreementId = clip(pr.agreementId, 120);
            if (!agreementId) continue;
            const metaRaw = pr.meta && typeof pr.meta === 'object' ? (pr.meta as Record<string, unknown>) : {};
            const ids = Array.isArray(metaRaw.withPetIds)
              ? metaRaw.withPetIds.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 64)).slice(0, 8)
              : [];
            const names = Array.isArray(metaRaw.withPetNames)
              ? metaRaw.withPetNames.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim().slice(0, 40)).slice(0, 8)
              : [];
            const meta = {
              withPetId: clip(metaRaw.withPetId, 64) || ids[0] || '',
              withPetName: clip(metaRaw.withPetName, 40) || names[0] || '',
              withPetIds: ids,
              withPetNames: names,
              transportMode: clip(metaRaw.transportMode, 20) || '高铁',
              budgetSplit: clip(metaRaw.budgetSplit, 20) || 'AA',
            };
            const stops: DuoBridgePendingStop[] = [];
            for (const sr of Array.isArray(pr.stops) ? pr.stops : []) {
              if (stops.length >= 3) break;
              if (!sr || typeof sr !== 'object') continue;
              const so = sr as Record<string, unknown>;
              const cityId = clip(so.cityId, 64);
              const city = clip(so.city, 40);
              if (!cityId || !city) continue;
              const canonicalCityId = cityById(cityId)?.id ?? cityByName(city)?.id ?? cityId;
              const rawDays = Number(so.days);
              if (!Number.isFinite(rawDays)) continue;
              const days = Math.min(14, Math.max(1, Math.floor(rawDays)));
              const spots = [...new Set((Array.isArray(so.preferredSpots) ? so.preferredSpots : [])
                .filter((x): x is string => typeof x === 'string' && !!x.trim())
                .map((x) => x.trim().slice(0, 40)))].slice(0, 12);
              const idx = Number.isInteger(Number(so.stopIndex)) ? Math.max(0, Number(so.stopIndex)) : stops.length;
              stops.push({ stopIndex: idx, cityId: canonicalCityId, city, days, preferredSpots: spots });
            }
            if (!stops.length) continue;
            const nextIndex = Math.max(0, Math.min(stops.length, Number.isFinite(Number(pr.nextIndex)) ? Math.floor(Number(pr.nextIndex)) : 0));
            pendingRoutes.push({
              agreementId,
              ...(clip(pr.tripId, 120) ? { tripId: clip(pr.tripId, 120) } : {}),
              meta,
              stops,
              nextIndex,
              acceptedAtIso: clip(pr.acceptedAtIso, 64) || new Date(0).toISOString(),
            });
          }
        }

        const preferredSpots: Record<string, DuoBridgePreferredSpotEntry> = {};
        const rawPref = o.preferredSpots;
        if (rawPref && typeof rawPref === 'object' && !Array.isArray(rawPref)) {
          let count = 0;
          for (const [cityId, entry] of Object.entries(rawPref as Record<string, unknown>)) {
            if (count >= 40) break;
            const key = clip(cityId, 64);
            if (!key) continue;
            const canonicalKey = cityById(key)?.id ?? cityByName(key)?.id ?? key;
            let list: unknown = entry;
            let agreementId = '';
            let recordedAtIso = '';
            if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
              const eo = entry as Record<string, unknown>;
              list = eo.spots;
              agreementId = clip(eo.agreementId, 120);
              recordedAtIso = clip(eo.recordedAtIso, 64);
            }
            if (!Array.isArray(list)) continue;
            const spots = [...new Set(list
              .filter((x): x is string => typeof x === 'string' && !!x.trim())
              .map((x) => x.trim().slice(0, 40)))].slice(0, 40);
            if (!spots.length) continue;
            preferredSpots[canonicalKey] = { agreementId, spots, recordedAtIso };
            count += 1;
          }
        }

        const receipts: DuoBridgeReceipt[] = [];
        if (Array.isArray(o.receipts)) {
          for (const raw of o.receipts) {
            if (!raw || typeof raw !== 'object') continue;
            const ro = raw as Record<string, unknown>;
            const agreementId = clip(ro.agreementId, 120);
            if (!agreementId) continue;
            const stopIndex = Number(ro.stopIndex);
            if (!Number.isInteger(stopIndex) || stopIndex < 0) continue;
            const status = ro.status === 'applied' || ro.status === 'rejected' || ro.status === 'ignored' ? ro.status : null;
            if (!status) continue;
            const appliedAtMs = Number.isFinite(Number(ro.appliedAtMs)) ? Math.floor(Number(ro.appliedAtMs)) : 0;
            const worldAtMs = Number.isFinite(Number(ro.worldAtMs)) ? Math.floor(Number(ro.worldAtMs)) : 0;
            receipts.push({
              agreementId,
              stopIndex,
              status,
              ...(clip(ro.code, 60) ? { code: clip(ro.code, 60) } : {}),
              ...(clip(ro.reason, 300) ? { reason: clip(ro.reason, 300) } : {}),
              ...(clip(ro.cityId, 64) ? { cityId: clip(ro.cityId, 64) } : {}),
              appliedAtMs,
              worldAtMs,
            });
          }
        }
        const keptReceipts = receipts.slice(-100);
        const hasAny = appliedAgreementIds.length > 0
          || pendingRoutes.length > 0
          || Object.keys(preferredSpots).length > 0
          || keptReceipts.length > 0;
        if (!hasAny) return null;
        return { appliedAgreementIds, pendingRoutes, preferredSpots, receipts: keptReceipts };
      })(),
      // 老状态里没有这一格：当她手上没车。
      car: (() => {
        const v = r.car;
        if (!v || typeof v !== 'object') return null;
        const o = v as Record<string, unknown>;
        const fuel = o.fuel === 'ev' ? 'ev' : o.fuel === 'oil' ? 'oil' : null;
        if (!fuel) return null;
        const tier = o.tier === 'economy' || o.tier === 'luxury' || o.tier === 'camper'
          ? o.tier
          : o.tier === 'comfort'
            ? 'comfort'
            : undefined;
        const rentalSource = o.rentalSource === 'fish-ride' || o.rentalSource === 'builtin'
          ? o.rentalSource
          : undefined;
        const dailyRate = Number(o.dailyRate);
        const rentalTotal = Number(o.rentalTotal);
        return {
          fuel,
          days: Math.max(0, Math.round(Number(o.days) || 0)),
          km: Math.max(0, Math.round(Number(o.km) || 0)),
          /* 老状态里没有这一格 —— 当 `comfort`（就是原来那个 200/天的价），不编新的。 */
          ...(tier ? { tier } : {}),
          ...(o.camper === true ? { camper: true } : {}),
          ...(typeof o.rentalId === 'string' && o.rentalId.trim() ? { rentalId: o.rentalId.trim() } : {}),
          ...(rentalSource ? { rentalSource } : {}),
          ...(typeof o.plate === 'string' && o.plate.trim() ? { plate: o.plate.trim() } : {}),
          ...(Number.isFinite(dailyRate) && dailyRate > 0 ? { dailyRate: Math.round(dailyRate) } : {}),
          ...(Number.isFinite(rentalTotal) && rentalTotal > 0 ? { rentalTotal: Math.round(rentalTotal) } : {}),
          ...(typeof o.pickupCityId === 'string' && o.pickupCityId.trim() ? { pickupCityId: o.pickupCityId.trim() } : {}),
          ...(typeof o.returnCityId === 'string' && o.returnCityId.trim() ? { returnCityId: o.returnCityId.trim() } : {}),
        };
      })(),
      // 老状态里没有这两格：当她还没被提醒过任何邀约。
      currentOutfit: (() => {
        const o = r.currentOutfit as { hint?: unknown; text?: unknown; dateKey?: unknown; updatedAt?: unknown } | null | undefined;
        if (!o || typeof o !== 'object') return null;
        const hint = typeof o.hint === 'string' ? o.hint.trim().slice(0, 160) : '';
        const dateKey = typeof o.dateKey === 'string' ? o.dateKey.trim() : '';
        const updatedAt = typeof o.updatedAt === 'string' ? o.updatedAt.trim() : '';
        if (!hint || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !Number.isFinite(Date.parse(updatedAt))) return null;
        const text = typeof o.text === 'string' && o.text.trim() ? o.text.trim().slice(0, 320) : undefined;
        return { hint, ...(text ? { text } : {}), dateKey, updatedAt };
      })(),
      mailTrips: normalizeMailTripsState(r.mailTrips),
      mailTripInboxIds: normalizeMailTripInboxIds(r.mailTripInboxIds),
      journeyInboxAfterId: Number.isFinite(Number(r.journeyInboxAfterId)) && Number(r.journeyInboxAfterId) > 0
        ? Math.floor(Number(r.journeyInboxAfterId))
        : 0,
      inviteSeen: Array.isArray(r.inviteSeen)
        ? r.inviteSeen.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 50)
        : [],
      inviteNotice: (() => {
        const v = r.inviteNotice;
        if (!v || typeof v !== 'object') return null;
        const o = v as Record<string, unknown>;
        const n = Number(o.n);
        return typeof o.day === 'string' && Number.isFinite(n) ? { day: o.day, n } : null;
      })(),
    };
    const problem = phase === 'traveling' && !leg
      ? '上次的行程数据不完整，已停在原地重新安排。'
      : fallbackNotice;
    return { state, problem };
  }

  save(state: TripState): string | null {
    if (this.migrationHoldProblem) {
      return this.migrationHoldProblem;
    }
    try {
      mkdirSync(this.dir, { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
      renameSync(tmp, this.file);
      return null;
    } catch (e) {
      return `行程状态写不进去：${e instanceof Error ? e.message : String(e)}`;
    }
  }
}

/** 时钟基准的合理性校验：三个字段都在、倍速为正、两个时刻能解析。 */
function parseClock(v: unknown): ClockBase | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as Record<string, unknown>;
  if (typeof c.realEpoch !== 'string' || !Number.isFinite(Date.parse(c.realEpoch))) return null;
  if (typeof c.worldEpoch !== 'string' || !Number.isFinite(Date.parse(c.worldEpoch))) return null;
  const speed = Number(c.speed);
  if (!Number.isFinite(speed) || speed <= 0 || speed > 10_000) return null;
  return { realEpoch: c.realEpoch, worldEpoch: c.worldEpoch, speed };
}

function isoOrNull(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? v : null;
}
