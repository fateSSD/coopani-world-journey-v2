/**
 * 面板数据 —— 页签看到的那一份「她现在怎么样」。
 *
 * ## 为什么单独一个文件
 *
 * `world.ts` 已经够长了，而这一坨的职责很窄：把散在状态、作息表、照片簿里的东西
 * **整理成前端能直接画的样子**。纯数据，不碰网络，测试可以直接喂假数据验形状。
 *
 * ## 一条原则：这里不新算事实
 *
 * 时间轴上的每一项、进度、剩余时长，全部来自已经在跑的那套算术
 * （`plan.beats`、`progressOf`、`localMoment`）。面板只负责把它们排好序、起好人话名字。
 * 面板上出现一个别处算不出来的数字，就意味着两份真相 —— 那种错最难查。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrateLegacyFile } from './data-migration.ts';

/** 时间轴上的一条。`kind` 给前端挑颜色，不给它猜语义。 */
export interface UiTimelineItem {
  /** 当地时刻，`19:49`。 */
  readonly at: string;
  readonly what: string;
  readonly kind: string;
  /** 已经在身后的节点，灰掉。 */
  readonly past: boolean;
}

/** 别人叫的车。字段与 `src/bridge.ts` 的 `LiveRide` 同形，这里是给前端看的那份。 */
export interface UiRide {
  readonly id: string;
  /** `hailing` / `charter`，原样透传。**空串或没见过的值都按叫车显示。** */
  readonly service: string;
  /** `assigned` / `arriving` / `in_trip` / `arrived`，原样透传。 */
  readonly status: string;
  readonly car: string;
  readonly plate: string;
  readonly from: string;
  readonly to: string;
  readonly cityName: string;
  readonly fare: number;
  /** 0–100。别人算好的，这里不重算。 */
  readonly progress: number;
  readonly secondsToPickup: number;
  readonly secondsToDropoff: number;
}

export interface UiLeg {
  readonly from: string;
  readonly to: string;
  readonly mode: string;
  /** 车次/航班号连同席别，如「G2028 次，二等座，5 站台」。自驾是空串。 */
  readonly code: string;
  readonly seatId?: string;
  readonly seat?: string;
  readonly seatMult?: number;
  readonly fare?: number;
  readonly km: number;
  readonly hours: number;
  /** 0–100。 */
  readonly progress: number;
  /** 「还有 1 小时 20 分」这种话，已经算好。 */
  readonly left: string;
  /** 到站时的**当地**时刻。 */
  readonly eta: string;
}

export interface UiPhoto {
  readonly handle: string;
  readonly title: string;
  readonly city: string;
  readonly dateKey: string;
  /**
   * 媒体库里那个文件名（句柄去掉 `log:` 之类的前缀）。
   *
   * 2026-11-01 群友问「照片页能不能点开文件位置」。宿主没给外部打开文件的 API，
   * 所以这里是**让他能自己找到**：相册上显示文件名，配一个复制按钮，
   * 粘到资源管理器里就能定位。比编一个「打开」按钮诚实。
   */
  readonly file: string;
  /**
   * 生成这张用的提示词（2026-11-11）。
   *
   * 空串 = 这张拍得早、那会儿还不存提示词，相册上「按这段重拍」置灰。
   * 给空串而不是 `undefined`，前端少一个分支。
   */
  readonly prompt: string;
  /** 生成这张用过的参考图文件名（旧记录为 undefined）。 */
  readonly refs?: readonly string[];
  /** IPC/1 提示词执行回执（旧记录为 undefined）。 */
  readonly promptMeta?: unknown;
  /** 历史重拍代次（旧记录为 undefined）。 */
  readonly generations?: readonly unknown[];
}

/**
 * 一起走过的人（2026-11-11）。
 *
 * 数据来自 `travel-memory.json` 的 `pets` —— 那份是**跨设备**的，
 * 换台电脑她也还是记得谁跟她走过。面板上这一页只是把已经存在的东西露出来：
 * 在这之前她心里有数，用户一个字都看不到，只能靠开口问她。
 *
 * 名字做 key，是因为服务端刻意不发 uid（见 `meet.ts` 那条「能看见，摸不着」的线）。
 * 代价：对方改一次名，同一个人会变成两条记录。这是已知的、接受的。
 */
export interface UiMate {
  readonly name: string;
  /** 一起走过几次。 */
  readonly times: number;
  /** 上次一起的日子，`2026-11-06`。空串 = 不知道（老数据）。 */
  readonly last: string;
  /** 她写的一句话。空串 = 还没写 —— 面板上不该显示成「无印象」，那像判了她冷漠。 */
  readonly impression: string;
  /** 熟络度 0–100。 */
  readonly warmth: number;
}

export interface UiSnapshot {
  /** 她那边的日期与时刻。**不是用户这边的。** */
  readonly dateKey: string;
  readonly clock: string;
  /**
   * 她那边的时区，`UTC+9` 这种。
   *
   * 2026-11-02 换掉面板上那句「比你快 1 天 21 小时」：那句只在世界时钟漂移时
   * 才有意义，平时读起来像界面算错了。时区是稳定信息，扫一眼就知道她那边几点、和你差几个钟头。
   */
  readonly tzLabel: string;
  readonly mode: 'home' | 'traveling' | 'staying';
  /** 单 33：景点排布模式（默认 free = 由鱼自行排布；auto = 自动排满）。 */
  readonly spotSchedulingMode?: 'free' | 'auto';
  /**
   * 你们一起商量好的行程（2026-12-05）。
   *
   * 面板只读展示 + 增删入口；**没有「立刻送她去」** —— 什么时候走由她定。
   */
  readonly ownerPlans?: readonly {
    readonly id: string;
    readonly cityName: string;
    readonly days: number;
    readonly spot: string;
    readonly note: string;
    readonly source: 'owner' | 'both';
  }[];
  readonly place: {
    readonly id: string;
    readonly name: string;
    readonly region: string;
    readonly tz: string;
    readonly lat: number;
    readonly lon: number;
  };
  /** 她在这儿的身体感觉。一句话。 */
  readonly feeling: string;
  readonly weather: string;
  readonly leg: UiLeg | null;
  /**
   * 别人叫的车（2026-11-10）：第三方打车扩展写的那张卡。
   *
   * 面板只负责画，不自己跑倒计时 —— 每次轮询拿到的是当前值，
   * 本地计时器会和轮询打架，进度条一抖一抖。
   */
  readonly ride: UiRide | null;
  /** 今晚住哪。她不在目的地时是 null。 */
  readonly lodging: {
    readonly kind: string;
    readonly price: number;
    /** 高德查到的真店名。空串 = 没查到，只说类别。 */
    readonly name: string;
    readonly address: string;
  } | null;
  /** 日出时刻，`06:42`。看不到日出就是 null。 */
  readonly sunrise: string | null;
  readonly timeline: readonly UiTimelineItem[];
  readonly trip: {
    readonly days: number;
    readonly stayDays?: number;
    readonly waitMode?: boolean;
    readonly visited: number;
    readonly spent: number;
    readonly budget: number;
    readonly moneyOn: boolean;
    readonly payFromLife?: boolean;
    readonly hasLife?: boolean;
  };
  /** 出发地认不出来时的说明。 = 正常。 */
  readonly homeProblem: string | null;
  readonly diary: {
    /** 有没有指到同步盘。true 时面板底部显示路径，让用户能确认设置生效。 */
    readonly shared: boolean;
    readonly dir: string; readonly days: number; readonly problem: string | null;
    readonly enabled?: boolean;
  };
  /**
   * 正在打的短工。`null` = 没在打工。
   *
   * 面板上要能一眼看出来，否则用户看到的只是「她三天没动」——
   * 那读起来像坏了，而不像在攒路费。
   */
  /** 正在往回走。面板据此把「叫她回来」换成「正在回来」，不让连点。 */
  readonly returning: boolean;
  /** 回家方式配置：ask 先问用户 / travel 真实在途 / instant 立刻飞回。 */
  readonly pendingReturnChoice?: { id: string; home: string } | null;
  readonly pendingDepartCity?: string | null;
  readonly returnHomeMode?: 'ask' | 'travel' | 'instant';
  /** 发车模式（单 41）：内部值 + 中文标签 + 中文选项列表。 */
  readonly departMode?: 'pet_decide' | 'ask_user' | 'auto';
  readonly departModeLabel?: string;
  readonly departModeOptions?: readonly { value: 'pet_decide' | 'ask_user' | 'auto'; label: string }[];
  readonly work: {
    readonly city: string;
    readonly gig: string;
    readonly pay: number;
    /** 还差几天收工。0 = 今天就完。 */
    readonly daysLeft: number;
  } | null;
  readonly photos: readonly UiPhoto[];
  /**
   * 一起走过的人，最近的排前面（2026-11-11）。
   *
   * 空数组 = 还没跟谁走过。**不要用 null** —— 那要多一个分支，
   * 而「没有」和「没有这一页」本来就是同一件事。
   */
  readonly mates: readonly UiMate[];
  /**
   * 同城有谁 + 她手上的约定。**都没配、也没约人时是 `null`** —— 那一行整条不出现。
   *
   * 2026-11-05 Mr.Q：「新功能从哪看？我找不到啊」。查下来是真的没有入口：
   * 联机这一块界面上一个按钮都没有，用户不知道有这功能，也就永远不去用。
   * 这一行就是那个入口 —— 不解释功能，只把**现在的事实**摆出来：
   * 这座城还有几个、有没有人在找伴、她跟谁约好了还剩几天。
   */
  readonly social: {
    /** 碰面服务器最近一次是否连上（false = 没连上，不能当成没人）。 */
    readonly online?: boolean;
    /** 同城、同时段还有几个人。0 = 没人（不是坏了）。 */
    readonly nearby: number;
    /** 今天这座城一共来过多少只（不含自己）。 */
    readonly here?: number;
    /** 同城有几个人在找伴走一段。 */
    readonly invites: number;
    /** 这个池子今天一共多少只（不分城市）。0 = 服务器没回这个字段（旧版）。 */
    readonly pool: number;
    readonly urlIssue?: string;
    readonly urlNote?: string;
    /** 是否走 Hub v1 多城总服模式。 */
    readonly hubMode?: boolean;
    /** Hub 统一身份（脱敏展示）。 */
    readonly hubPetId?: string;
    /** Hub 身份认领或鉴权阻断说明（如 409 防裂号）。 */
    readonly authError?: string;
    /** 她手上那份约定。`here` = 已经到那儿了。 */
    readonly pledge: {
      readonly withPet: string;
      /** 一起走的所有人；老数据没有这一段，面板就按 withPet 显示。 */
      readonly withPets?: readonly string[];
      readonly city: string;
      readonly days: number;
      readonly daysLeft: number;
      readonly here: boolean;
      readonly partyCheck?: {
        readonly checkedAt: string;
        readonly status: 'arrived' | 'en_route' | 'bailed' | 'stale' | 'waiting';
        readonly summary: string;
      } | null;
    } | null;
  } | null;

  /** 照片字节所在的目录。相册页顶部显示它，方便用户直接去翻。 */
  readonly photoDir: string;
  /**
   * 上一次没拍成的原因（余额不足、密钥错、超时）。成功一次就清掉。
   *
   * 2026-11-01：用户点了「补一张」，什么也没发生 —— 失败只进日志，
   * 相册里一片空白，人只能以为按钮坏了。日志是给开发看的，界面得给人看。
   */
  readonly photoError: string | null;
  /** 想去还没去的地方。歌里提到的会进这儿，所以它也是联动的一个证据。 */
  readonly wishes: readonly string[];

  /** 配置里的家。 */
  /**
   * 她此刻听到的歌（如果装了「一起听歌」并且正在放）。
   *
   * 单独拿出来显示，是因为**联动坏掉时一点动静都没有**：Music 扩展换了快照路径，
   * 这边读到空、当作「没在听歌」，于是 7 个小时没人发现。面板上有一行字，
   * 用户一眼就知道这条线通不通。
   */
  readonly music: { readonly title: string; readonly artist: string } | null;

  /** 「出门等他点头」开着没有。 */
  readonly askBeforeDepart: boolean;
  /**
   * 她想做、但要他先点头的那件事。`null` = 没有待批的事。
   *
   * 2026-11-06 加。开了「出门等点头」之后，原来的实现是**什么都不发生** ——
   * 那条鱼从此再没出过门，也不说一句话。开关的意思是「先问我」，
   * 面板上这张卡片就是「问」这个动作本身：一句话 + 两个按钮（好 / 不好）。
   */
  readonly ask: {
    readonly askId: string;
    readonly kind: 'depart' | 'accept' | 'away_depart';
    readonly cityId: string;
    readonly pledgeInviteId: string | null;
    readonly originPhase?: 'home' | 'staying' | 'traveling';
    readonly originCityId?: string | null;
    /** 想去的那座城。 */
    readonly city: string;
    /** 待几天（只有接邀约才有）。 */
    readonly days: number | null;
    /** 谁邀的（只有接邀约才有）。 */
    readonly withPet: string | null;
    readonly note: string | null;
    /** 她问的那句话，已经拼好，前端直接贴。 */
    readonly line: string;
  } | null;
  /**
   * 现在能不能手动让她出发。
   *
   * 2026-11-06 起**只有 `phase === 'home'` 一个条件** —— 休息期不再置灰。
   * 那份 bug 报告的原话是「间隔改 0 也没法让它手动出门」：判据盖死那层已经修了
   * （休息期改成按配置实时算），但还剩一种情形 —— 她确实在歇，而他想现在让她走。
   * 休息期间的说明走 `restUntil`，按钮照样能按。
   */
  readonly canDepart: boolean;
  /** 还在休息的话，歇到哪天（`11-03`）。按钮旁边那句就靠它说清「原计划到哪天」。 */
  readonly restUntil: string | null;

  readonly home: string;
  /**
   * 这一趟是从哪个家出发的。
   *
   * 改过出发地之后它会和 `home` 不一样 —— 她还在外面，人没跟着搬，但以后回的是新家。
   */
  readonly tripHome: string;
  /** 家搬了、这一趟的起点没变。面板靠它多写一句解释。 */
  readonly homeChanged: boolean;
  /** 手动填的出发地覆盖了模拟鱼生常住城时的冲突信息；无冲突为 null。 */
  readonly homeConflict: { readonly cfgHome: string; readonly lifeHome: string } | null;
  readonly speed: number;
  /**
   * 她的钟比用户快多少毫秒。正数 = 她跑在前面。
   *
   * 面板上那行「比你快 3 天 4 小时」由它算。**给毫秒，不给格式化好的字** ——
   * 这句话要分中英文，那是前端的事；后端只搬事实。
   */
  readonly clockDriftMs: number;
  /**
   * **此刻在城里移动**（打车 / 公交 / 骑车去下一个点），不在路上时是 `null`。
   *
   * 2026-11-11 Mr.Q：「把路上的时间段得加上去，不然 sub 扩展没法搞了」。
   *
   * 面板原来只有「此刻在X」和「下一个点 14:34 在兵马俑」两条，
   * 中间那 34 分钟两条都不命中 —— 别的扩展读这个快照，拿到的是
   * 「她不在任何地方」，于是没法做「路上」这一档。
   *
   * `leftMin` 是**还剩几分钟**，不是总时长；总时长请用
   * `leftMin + 已经过去的分钟` 反推，或者直接读 `arriveAt`。
   * 后端只搬事实：格式化（「还有 21 分钟」「21 min left」）是调用方的事。
   */
  readonly onWay: {
    readonly what: string;
    readonly from: string;
    readonly to: string;
    readonly mode: string;
    readonly departAt: string;
    readonly arriveAt: string;
    readonly totalMin: number;
    readonly leftMin: number;
    readonly progress: number;
  } | null;
  /**
   * 这几天没有天气，是因为她的日期跑出了预报窗口。
   *
   * 单占一个布尔，不跟 `weather` 的空串混着：空串说不出是没网还是超窗，
   * 而这两件事的处置完全相反 —— 一个等一会儿就好，一个只能把时间拉回来。
   */
  readonly weatherOutOfRange: boolean;
  /** 行程旧档迁移被阻塞时的重试提示；无异常为 null。 */
  readonly migrationProblem?: string | null;
  /** 新手引导看过没有。没看过就顶在最上面。 */
  readonly guideSeen: boolean;
  /**
   * 扩展版本，`0.5.2` 这种。
   *
   * 面板上本来不显示版本，但反馈信里必须有 —— 没有版本号的 bug 单，
   * 第一件事就是回头问「你装的哪版」。
   */
  readonly version: string;
  /**
   * npm 上的最新版（2026-11-08）。**查不到就是空串** ——
   * 空串和「已经是最新」必须分开：前者是不知道，后者是确认过。
   */
  readonly latestVersion: string;
  /** 确实知道有新版才为 true。查不到时一律 false。 */
  readonly versionOutdated: boolean;
  /**
   * 反馈收件地址。**空串 = 面板上不显示那一栏**，不是显示一个空的输入框。
   *
   * 留空是默认状态：这个扩展谁装都行，收件人由装的人自己填。
   */
  readonly feedbackEmail: string;
  /** 单 30：当前生效的作息与三餐时间（已归一化）。 */
  readonly schedule?: {
    readonly wakeHour: number;
    readonly sleepHour: number;
    readonly breakfastHour: number;
    readonly lunchHour: number;
    readonly dinnerHour: number;
  };
  /** Staying 期间预约的「明天动身」计划；非 staying 或无预约时为 null。 */
  readonly announce?: {
    readonly on: string;
    readonly city: string;
    readonly mode: string | null;
    readonly isReturn?: boolean;
  } | null;
}

/** 引导只看一次。清掉它（换浏览器、重装）会再看一遍，不是坏事。 */
export const GUIDE_VERSION = 1;

/**
 * 面板上的时刻：`19:49`。
 *
 * **不要用提示词那个 `fmtHour()`** —— 它返回「十九点四十九分」，那是她嘴里念出来的话。
 * 面板上要的是能一眼扫过去的数字。这两个场景以前共用一个函数，
 * 结果时间轴一列全是「二十一点十三分」，读起来像小说。
 */
export function hm(decimal: number): string {
  const h = Math.max(0, Math.min(23.999, decimal));
  const whole = Math.floor(h);
  const m = Math.round((h - whole) * 60);
  // 23:59 + 进位会变成 24:00，夹回 23:59。
  const hh = m === 60 ? Math.min(23, whole + 1) : whole;
  const mm = m === 60 ? 59 : m;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/** 面板上的剩余时长：`1 小时 19 分`。比「1 个半小时」适合放在进度条旁边。 */
export function remainText(hours: number): string {
  const total = Math.max(0, Math.round(hours * 60));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h <= 0) return `${Math.max(0, m)} 分`;
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

interface UiFile {
  guideSeenAt: string | null;
  guideVersion: number;
}

/** 面板自己的小状态。和行程状态分开存 —— 看没看过引导不影响她在哪。 */
export class UiStore {
  private readonly file: string;
  private data: UiFile = { guideSeenAt: null, guideVersion: 0 };

  constructor(dir: string) {
    this.file = join(dir, 'journey-ui.json');
    migrateLegacyFile(this.file, join(dir, 'ui.json'), {
      dataDir: dir,
      category: 'ui',
    });
    this.load();
  }

  /** 看过引导没有。版本变了要重新看（引导内容改过就得再讲一遍）。 */
  get guideSeen(): boolean {
    return !!this.data.guideSeenAt && this.data.guideVersion === GUIDE_VERSION;
  }

  markGuideSeen(now = new Date()): void {
    this.data = { guideSeenAt: now.toISOString(), guideVersion: GUIDE_VERSION };
    this.save();
  }

  /** 重新放一遍引导。面板上那个「再看一次」会用。 */
  resetGuide(): void {
    this.data = { guideSeenAt: null, guideVersion: 0 };
    this.save();
  }

  private load(): void {
    if (!existsSync(this.file)) return;
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8').replace(/^\uFEFF/, '')) as Partial<UiFile>;
      this.data = {
        guideSeenAt: typeof raw.guideSeenAt === 'string' ? raw.guideSeenAt : null,
        guideVersion: typeof raw.guideVersion === 'number' ? raw.guideVersion : 0,
      };
    } catch { /* 坏了就当没看过，重新讲一遍引导，没什么损失 */ }
  }

  private save(): void {
    try {
      mkdirSync(join(this.file, '..'), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      renameSync(tmp, this.file);
    } catch { /* 存不下就下次再讲一遍 */ }
  }
}
