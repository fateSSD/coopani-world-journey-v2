import type { ConfigGroup } from 'cortico/core/config-schema.ts';
import type { WorldSection } from 'cortico/world.ts';

export const JOURNEY_ID = 'journey';

/** 一天作息的三餐与起床/睡觉时间（输入原样，支持数字、0.5 步长与 HH:MM 字符串）。 */
export interface DayScheduleConfig {
  wakeHour?: number | string;
  sleepHour?: number | string;
  breakfastHour?: number | string;
  lunchHour?: number | string;
  dinnerHour?: number | string;
}

/** 归一化后的作息表：严格单调，杜绝「先吃饭后起床」。 */
export interface ResolvedDaySchedule {
  wakeHour: number;
  sleepHour: number;
  breakfastHour: number;
  lunchHour: number;
  dinnerHour: number;
}

export const DAY_SCHEDULE_DEFAULTS: Readonly<ResolvedDaySchedule> = {
  wakeHour: 7,
  sleepHour: 23,
  breakfastHour: 7.5,
  lunchHour: 12.5,
  dinnerHour: 18.5,
};

/**
 * 解析单个作息字段：数字或 `HH:MM` 字符串。
 *
 * 非法输入返回 `undefined`，由 `resolveDaySchedule` 决定回退默认。
 */
function parseScheduleHour(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!text) return undefined;
  const hm = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (hm) {
    const h = Number(hm[1]);
    const m = Number(hm[2]);
    if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 26 || m < 0 || m >= 60) return undefined;
    return h + m / 60;
  }
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

const clampHour = (v: number, lo: number, hi: number): number =>
  Math.round(Math.min(hi, Math.max(lo, v)) * 10_000) / 10_000;

/**
 * 归一化一天的作息与三餐时间（纯函数）。
 *
 * 兼容两种形状：直接传 `{ wakeHour, ... }`，或传整段配置 `{ schedule: { ... }, ... }`；
 * 嵌套 `schedule` 优先，扁平字段兜底。所有值都按第 1.2 节严格钳制：
 * 非有限/非法值回退默认；`wakeHour ∈ [4, 11]`、`sleepHour ∈ [max(20, wake+8), 26]`；
 * 三餐强制严格时序（绝不出现「七点半吃饭、八点半起床」）。
 */
export function resolveDaySchedule(raw?: unknown): ResolvedDaySchedule {
  const src: Record<string, unknown> = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const nested: Record<string, unknown> =
    src.schedule && typeof src.schedule === 'object' && !Array.isArray(src.schedule)
      ? src.schedule as Record<string, unknown>
      : {};
  const pick = (key: keyof DayScheduleConfig): { present: boolean; value: number | undefined } => {
    if (Object.hasOwn(nested, key) && nested[key] !== undefined) {
      return { present: true, value: parseScheduleHour(nested[key]) };
    }
    if (Object.hasOwn(src, key) && src[key] !== undefined) {
      return { present: true, value: parseScheduleHour(src[key]) };
    }
    return { present: false, value: undefined };
  };

  const wakePick = pick('wakeHour');
  const wakeRaw = wakePick.present ? (wakePick.value ?? DAY_SCHEDULE_DEFAULTS.wakeHour) : DAY_SCHEDULE_DEFAULTS.wakeHour;
  const wakeHour = clampHour(wakeRaw, 4, 11);

  const sleepPick = pick('sleepHour');
  let sleepRaw = sleepPick.present ? (sleepPick.value ?? DAY_SCHEDULE_DEFAULTS.sleepHour) : DAY_SCHEDULE_DEFAULTS.sleepHour;
  // 兼容输入 0..2：视为次日 00:00..02:00。
  if (sleepRaw >= 0 && sleepRaw <= 2) sleepRaw += 24;
  const sleepHour = clampHour(sleepRaw, Math.max(20, wakeHour + 8), 26);

  const breakfastPick = pick('breakfastHour');
  const breakfastRaw = breakfastPick.present
    ? (breakfastPick.value ?? DAY_SCHEDULE_DEFAULTS.breakfastHour)
    : wakeHour + 0.5;
  const breakfastHour = clampHour(
    breakfastRaw,
    wakeHour + 0.25,
    Math.min(11.5, sleepHour - 6),
  );

  const lunchPick = pick('lunchHour');
  const lunchRaw = lunchPick.present ? (lunchPick.value ?? DAY_SCHEDULE_DEFAULTS.lunchHour) : DAY_SCHEDULE_DEFAULTS.lunchHour;
  const lunchHour = clampHour(
    lunchRaw,
    Math.max(10.5, breakfastHour + 1.5),
    Math.min(15.5, sleepHour - 4),
  );

  const dinnerPick = pick('dinnerHour');
  const dinnerRaw = dinnerPick.present ? (dinnerPick.value ?? DAY_SCHEDULE_DEFAULTS.dinnerHour) : DAY_SCHEDULE_DEFAULTS.dinnerHour;
  const dinnerHour = clampHour(
    dinnerRaw,
    Math.max(16.5, lunchHour + 2),
    Math.min(22, sleepHour - 1),
  );

  return { wakeHour, sleepHour, breakfastHour, lunchHour, dinnerHour };
}

/**
 * `config.json` 里 `worlds.journey` 这一段，同时也是设置页的取值来源。
 *
 * 字段少的那些是**故意不做的**：目的地、交通方式、住哪家店，都由她自己定，
 * 做成配置就等于把旅行的决定权又收回给了用户 —— 那不是这个扩展。
 */
export interface JourneyConfigSection extends WorldSection {
  /** 从哪出发。填城市名（兰州）或 id（lanzhou）。留空则用最后一次的位置，首次为空不出发。 */
  homeCity: string;
  /**
   * 时间倍速。1 = 真实速度（火车开 11 小时就真的 11 小时）。
   *
   * 这个数是**唯一的体验旋钮**：调大不改变行程内容，只改变「一天过得多快」。
   * 半小时一跳的巡检里她仍然按真实时间线算位置，所以 24x 下一天会走完
   * 好几个作息节点，而不是把时间线算错。
   */
  speed: number;
  /**
   * 路上多久冒一句话（小时）。
   *
   * 这个数是**她路上的话密度**：2 小时＝一趟长途里大约每两小时一个节点
   * （服务区、过站、餐车）。0 ＝ 一路安静，只在出发和到站开口。
   *
   * 上限三条的理由在 `beatMarks()` 里写清了：文案只有早/中/晚三档，
   * 再多就只能重复同一句。
   */
  beatGap: number;
  /** 是否启用旅行日记（默认开；关闭后不再提醒或写入旅行日记，防止与其他插件日记重叠，已有日记仍可读）。 */
  diaryEnabled: boolean;
  /** 日记目录。留空＝跟着这台机器（本机数据目录）。填同步盘则多设备共用一份。 */
  memoryDir: string;
  /** 回家后休息几天再出发。0 = 当天就又能走。 */
  restDays: number;
  /**
   * 出门要你点头。
   *
   * 关（默认）：她按自己的节奏走 —— 歇够了就走，不问你。
   * 开：她就在家等着，直到你在面板上按「让她出发」。
   *
   * 为什么做成开关而不是直接改默认：**两种人都存在**。有人要的是「打开就能看见她自己
   * 过日子」，有人要的是「我按了她才动」。默认关，是因为自动的那一套才是这个扩展的主张；
   * 想自己掌控的人打开就是。
   */
  askBeforeDepart: boolean;
  /**
   * 发车模式（单 41）：`pet_decide` 由鱼自主决定（默认，只提醒不私自买票）、
   * `ask_user` 出发前先问用户（覆盖离家与异地换城/返程）、`auto` 保留旧自动逻辑。
   *
   * 老配置没这一格时按 `askBeforeDepart` 折算（见 `resolveDepartMode`）。
   */
  departMode?: 'pet_decide' | 'ask_user' | 'auto';
  /** 一次连续旅行最多几个月，到了就强制回家。压住「一直旅行半年」这个上限。 */
  /**
   * 一次出门最多在外几周。
   *
   * 2026-11-04 Mr.Q：「能把一次出游的时间改成周来算嘛？最少一个月确实有点长了」。
   * 原来按「月」算、最小 1 个月 —— 想试一趟三五天的短旅行时，这个档位根本落不下来。
   * 换成周：1 周就是 7 天，短途也配得上。
   */
  maxTripWeeks: number;
  /**
   * 碰面服务器的地址。留空＝这个功能整个不工作（默认）。
   *
   * 2026-11-04 起：填上之后，她到站会报一声「我在这儿」，排作息时拉一次同城同时段的
   * 其他人（最多三个），把「谁也在这」写进那天的叙事里。**只能看，不能说话。**
   *
   * 为什么只用一个开关而不是「看别人」+「被人看」两个：只开一半是占便宜 ——
   * 你看得见别人、别人看不见你。要么都开，要么都关。
   *
   * ## 为什么是 `string | string[]`（2026-11-21）
   *
   * 为联邦留位置。设置页只有一个输入框，所以**实际填法仍是字符串**，多台用
   * 空格/逗号/分号分隔；手改 `config.json` 写成数组也认。
   * 当前运行时只连第一台（见 `normalizeMeetTargets`），多台是 L2 的事。
   *
   * 宿主 schema 那边仍是 `type: 'string'` —— 它的 `array` 只认二元数值区间，
   * 承载不了地址列表（`cortico/src/core/config-schema.ts:25,114-117`）。
   */
  meetUrl: string | string[];
  /**
   * Coopanion Hub v1 统一总服地址（选填，留空时回退老服 meetUrl 或纯单机）。
   * 支持多扩展共享身份（<dataDir>/coopanion-hub-auth.json）、全时段同行查重、
   * 显式认领与同行解锁鱼间私信。推荐公共总服：https://hub.cooppetsjourney.top
   */
  hubUrl: string;
  /**
   * 让宠物主跟着一块走。
   *
   * 打开后：日记用「我们」而不是「我」，事件正文会提到同行的那个人；
   * 晚上回酒店、早上出门这些节点会留一个「他还在不在」的钩子。
   * **她不会替你做任何事，也不会因此多出一个「你也在场」的假数据源。**
   */
  withUser: boolean;
  /**
   * 记账开关。
   *
   * 关着的时候**一分钱都不记**，`journey_now` 里也不会出现花销那一行。
   * 默认关：有人不想要这个维度，账目也会让人分心。
   */
  moneyEnabled: boolean;
  /**
   * 这趟谁出钱（2026-11-15 Mr.Q）。
   *
   * 默认 **false = 你请**：旅行不花她的钱。这正是「journey 没开钱」那种用法的说法 ——
   * 不是「不记账」，是「这笔我出」。
   *
   * 打开 = 每笔路费房费从**她那本账**里扣。前提是装了「模拟鱼生」（`life-state.json` 在场）：
   * 没有那本账就没有可扣的地方，这时退回本扩展自己的 `budget`。
   *
   * ⚠ 账本只有一个写者：journey **不写** `life-state.json`，只往 `life-spend/<id>.json`
   * 递条子，life 下次 tick 自己扣（见 `references/20-跨扩展联动.md` 的三条铁律）。
   */
  payFromLife: boolean;
  /**
   * 预算。0 = 不限。
   *
   * 只在记账打开时有效。钱见底时她会**自己降级**（住便宜的、少坐飞机），
   * 而不是硬撑着 —— 那才是真实的人在外面会做的事。
   */
  budget: number;
  /**
   * 旅费意愿分档开关（2026-12-17，单 25）。
   *
   * 打开（默认）后，按她手头可用旅费（模拟鱼生广播的 `ledger.travelAllowance`，
   * 读不到时退回手填预算）分出 stay/near/short/long/far 五档：低于 `willStayFloor`
   * 不出去玩、别人叫也婉拒；只有达到对应门槛才肯短途/长途/跨境远行。
   * 与「谁掏钱」（`payFromLife`）独立：请客只影响扣款，不豁免意愿分档。
   * 记账关闭（`moneyEnabled=false`）或没有任何可用旅费口径时不启用。
   */
  willingnessEnabled: boolean;
  /** 意愿分档：宅家门槛（默认 1000；填 0 或关闭 switches 即关分档）。低于它不主动出门、不接约、不发约。 */
  willStayFloor: number;
  /** 意愿分档：短途门槛（默认 3000）。达到它才肯 ≤3 天、≤600km、不坐飞机的短期游。 */
  willShort: number;
  /** 意愿分档：长途门槛（默认 6000）。达到它才走 ≤7 天、≤2500km 的国内长途。 */
  willLong: number;
  /** 意愿分档：远行门槛（默认 12000）。达到它才放开跨境/远洋/飞机。 */
  willFar: number;
  /**
   * 车费桥（2026-11-10）：把第三方打车扩展的车费接进来。
   *
   * 三个分开的开关，因为坏起来的后果不同 —— 记账错了是钱的事，
   * 日记多一段是文风的事，首页多一张卡是好不好看的事。
   */
  bridgeSpend: boolean;
  bridgeDiary: boolean;
  bridgeLive: boolean;
  /**
   * 房车租赁来源（2026-12-04，对接「鱼鱼出行」v2 契约）。
   * 默认 `fish-ride`：检测到 `rv-rental/ready.json` 在线时由鱼鱼出行报价、下单、单源记账，
   * 未装或未就绪时零延迟回退内置；设为 `builtin` 则强制只走内置房车逻辑。
   */
  rvRentalSource: 'fish-ride' | 'builtin';
  /**
   * 她有驾照吗。
   *
   * 2026-11-06 Mr.Q 问「驾照怎么获得」。答案是不获得 —— **默认她有**。
   * 真实的驾照要几个月（科目一到四、练车），而她在外面一趟也就几十天：
   * 硬塞一个「考驾照」进去，要么三天拿证（假），要么她这趟哪儿也去不了（更假）。
   * 一个成年人在外面跑，会开车是最普通的设定。
   *
   * 关掉就是「她不会开车」：永远不选自驾，也不租车。想让她不会开车，一句话的事；
   * 想让她会，不用演一遍。
   */
  hasLicense: boolean;
  /**
   * 照片存哪儿。**留空 = 默认的 `data/media`**。
   *
   * 2026-11-06 一位用户要的：「图片媒体库是否能自己指定目录。想与日记指定到同一位置，方便保存」。
   * 日记早就能指定目录（同步盘），照片却不能 —— 一个想备份的人得记两个路径。
   */
  photoDir: string;
  /**
   * 负向提示词。**留空 = 什么都不加**。
   *
   * 2026-11-06 同一位用户：「小宠在婺源，每次生成都有油菜花，但此季节不该有；
   * 目前只有正向提示词节点入口，无法排除不该存在的景观」。
   *
   * 这是 ComfyUI 那条路专用的（OpenAI 的 images/generations 没有 negative 这个字段）。
   */
  comfyNegative: string;
  /**
   * 负向提示词在 workflow 里的节点 id。**留空 = 自动找**。
   *
   * 自动找的办法：看哪个节点被某个采样器的 `negative` 输入指着，且它有 `text`。
   * 找不到就跳过，不报错 —— 不是每份 workflow 都有负向节点。
   */
  comfyNegativeNode: string;
  /**
   * 出图最多等多少秒。**0 = 用默认值**（本地 ComfyUI 180 秒，云端 90 秒）。
   *
   * 2026-11-06 一位用户来信：「180 秒的渲染超时是否能扩展一些时间，有概率会图没渲染完导致失效」。
   * 大图、多步、加载了大模型的时候，180 秒确实不够 —— 那不是失败，是还没画完。
   */
  imageTimeoutSec: number;
  /**
   * 高德 key。**留空不算「没有天气」** —— 自动改走 Open-Meteo（免密钥、按经纬度）。
   *
   * 两条路的分工：高德分昼夜、中文天气名更自然，代价是个人 key 的 QPS 很低；
   * Open-Meteo 覆盖全球、不用 key，但它的日预报只有一个 weather_code，
   * 夜里只能沿用白天的值。所以有人愿意填，但**不填必须照样能走**。
   */
  amapKey: string;
  /**
   * 生图走哪条协议：`openai`（云端）或 `comfyui`（本地）。
   *
   * **必须由人明确选，不许自动判断。** 两条路的请求形状毫无关系（一个是
   * `POST /images/generations` 带 prompt 参数，一个是 `POST /prompt` 带整份
   * workflow），猜错的表现不是报错而是静默卡住 —— 正是用户抱怨的那种。
   *
   * 2026-11-14 改成下拉。原来是个自由文本框，得手打 `openai` / `comfyui` 两个词 ——
   * 打错了不报错，只是拍不出来。
   *
   * `imageApi` 这个字段名是历史遗留：它现在表示「服务根地址」，
   * 填 `https://api.openai.com/v1` 或 `http://127.0.0.1:8188` 都行，
   * 取决于这一项选的是什么。
   */
  imageProtocol: string;
  /**
   * 生图提示词来源（IPC/1）：`builtin` = 本扩展原有模块/方案/经典提示词；
   * `center` = 只读外部「生图提示词中心」发布包。升级默认 builtin，
   * 只有用户显式切换才改变行为；v2 文件存在也不会自动切。
   */
  imagePromptSource: 'builtin' | 'center';
  /**
   * 云端服务商预设（2026-11-14）。
   *
   * 选一个就把「接口地址 / 模型 ID / 合规尺寸」三样填好，用户只需要贴密钥。
   * 只在本项协议是云端时有意义；手填的 `imageApi` / `imageModel` / `imageSize`
   * 仍然优先 —— 预设是兜底，不是覆盖。
   *
   * 取值：`doubao` / `qwen`（2026-11-23 加）/ `openai` / `custom`。
   * **千问那一档同时决定协议**：选它就走 DashScope 的 `multimodal-generation`
   * （路径、请求体、返回都和 OpenAI 那条不同，见 `photo.ts` 的 `shootPhoto`）。
   */
  imagePreset: string;
  /**
   * ComfyUI 的 workflow JSON 原文（「Save (API Format)」导出的那份）。
   *
   * 只在协议选 ComfyUI 时用。提示词会被写进其中一个节点的 `inputs.text`，
   * 节点由 `imagePromptNode` 指定，留空自动找。
   */
  imageWorkflow: string;
  /** ComfyUI 里写提示词的那个节点 id。留空自动找；找不准会报错，不会瞎猜。 */
  imagePromptNode: string;
  /**
   * 生图接口根地址。留空＝不拍。
   *
   * - OpenAI 兼容：填到 `/v1` 或 `/api/v3` 为止，如 `https://api.openai.com/v1`
   * - **千问（百炼 / Token Plan）：只填域名**，如 `https://dashscope.aliyuncs.com`
   *   或 `https://token-plan.maas.qianwenaiapi.com` —— 后面的
   *   `/api/v1/services/aigc/multimodal-generation/generation` 由程序自己补
   * - ComfyUI：服务地址，如 `http://127.0.0.1:8188`
   */
  imageApi: string;
  /**
   * **极简提示词：只写「城市 + 景点 + 光」，不加锚点、季节、机位**（2026-11-11）。
   *
   * 起因是用户沃兔的实测：「我在豆包**只写地名和景点、不加其它提示词**的话，
   * 出现的就是正常的景点照片，建筑也能对上。」
   *
   * 本机能复现这个方向：同 workflow 同种子，281 字画成江南水乡，60 字画对川西。
   * 也就是说**模型本来就认识这些地方**，我按「一座城的平均长相」写的形容词，
   * 套到具体景点上反而把它带偏。
   *
   * 打开后跳过城市锚点、景点锚点、季节句、否定句、机位、体感、地区模板，
   * 只留地点、时段、天气、她写的内容、一条极短硬约束。
   *
   * 默认关：绝大多数人用的模型不认识那些小众地方，全靠我们补的描述。
   * 什么时候该开 —— 用的模型本身知道这些地方（豆包、Seedream 这类大模型），
   * 而且发现「画出来总是那一座标志性建筑」。
   */
  imageMinimal: boolean;
  /**
   * 画面风格。留空 = 真实旅行照片；`none` = 不指定风格；其他 = 原话当前缀。
   *
   * 接本地 ComfyUI / 二次元底模的人，提示词里写死「胶片质感」会跟底模打架。
   */
  imageStyle: string;
  /**
   * 照片里出不出人。**留空 = 画面里没有人**（默认，拍的是她眼前的景）。
   *
   * 2026-11-04 加的，起因是接了本地 ComfyUI 之后有人问「能不能让照片里有她」。
   * 原来提示词里写死一句「画面里没有人物」，接二次元底模的人想拍角色出镜，
   * 那句话等于每次都在跟底模对着干。
   *
   * 填了就把这段当人物描述拼进画面，并且把「没有人」换成「只有这一个人」。
   * 注意这只是**描述**，不是让她长得稳定的办法 —— 换底模、换种子都会变样；
   * 要稳定得靠 LoRA。
   */
  imageCast: string;
  /**
   * **有人出镜那几张，用另一套风格**（2026-11-17，读者「左圳杰」问的）。
   *
   * 他想要的场景：风景照写实、自拍二次元 —— 而 `imageStyle` 是全局单值，做不到。
   *
   * 留空 = 回退到 `imageStyle`（老行为一个字不变）。填了之后：
   * 有人出镜的照片用它，没人的照片仍用 `imageStyle`。
   *
   * 为什么要和 `imageCast` 分开：**风格是风格，有没有人是另一回事**。
   * 有人 + 写实（她站在风景里）和 有人 + 二次元（画出来的她）都是合理需求，
   * 用两个字段把这两件事拆开，不用逼用户在「全写实」和「全二次元」之间二选一。
   */
  imageStyleCast: string;
  /**
   * 有人的照片占几成（0–1）。**默认 1 = 每张都有**（老行为）。
   *
   * 填 0.3 就是「三成有她、七成是景」。判定按 `dateKey + 场景` 播种，
   * 所以同一张重拍不会一会儿有人一会儿没人 —— 看到的照片是稳定的。
   *
   * 只在 `imageCast` 填了的时候有意义。
   */
  imageCastChance: number;
  /**
   * **补拍不覆盖当天那张，相册里全留着**（2026-11-20，读者报的）。
   *
   * 原来点「补一张」是「同城同日只留一条」：新拍的把当天那条挤掉，旧图还躺在磁盘上、
   * 但相册里再也看不到它。一天拍两次（早上一张、傍晚一张）是很自然的事，
   * 被悄悄收掉一张，用户只会觉得「照片丢了」。
   *
   * 默认 **false = 老行为**（一天一张，卡片不堆同一天的图）。
   * 打开之后：补拍一律新增，谁也不挤谁 —— 相册变成真正的流水账。
   *
   * 只影响**补拍**。她自己的自动拍照仍是「一天一座城一张」的成本闸，
   * 两件事不要混：一个是省钱，一个是记录。
   */
  imageKeepAll: boolean;
  /**
   * **参考图总开关，默认关**（2026-11-20）。
   *
   * 开了之后：命中的图鉴条目（`characters / outfits / scenes`）里的 `ref-*.png`
   * 会被读出来、压到长边 1600、base64 塞进生图请求。**图会离开这台机器**，
   * 发给云端服务商并过它的内容审核 —— 所以必须由人主动打开，不能默认替人决定。
   *
   * 火山方舟系（`imagePreset: 'doubao'`，或域名/模型名指向方舟）与阿里千问（`imagePreset: 'qwen'` / `qwen` 协议）会真的发图；
   * 其余服务商发了会被拒，代码会跳过并写日志。本地 ComfyUI 不走这条（它有自己的 workflow）。
   */
  imageUseRefs: boolean;
  /**
   * 手填的参考图路径，**每行一个**。图鉴为主、这里是补充。
   *
   * 为什么手填不是主路：路径是本机的，换台设备就断；而图鉴库跟着
   * `libraryDir` 走（可以指到同步盘），换设备也还在。手填只留给没装模拟鱼生的人。
   *
   * **默认只在「这张有她」时发**（2026-11-20）：手填的图没法按目录分类，
   * 所以跟人物图鉴同一条闸 —— 否则空镜也会带上人物参考图，出来「有时有她有时没有」。
   * 想让某个文件任何一张都带上（画风参考之类），**行首加一个 `*`**。
   *
   * 图片文件大小无限制；PNG 会自动缩到长边 1600，JPEG/WebP 原样发。
   */
  imageRefs: string;
  /**
   * 出图尺寸，`宽x高`，如 `1664x928`。留空 = `1024x1024`（老行为）。
   *
   * 2026-11-04 Mr.Q：「画布写死的正方形，手机拍出来的照片基本是竖的 3:4、
   * 横的 16:9，方图一眼就看得出是生成的」。实测同一句提示词、同一颗种子，
   * 方形像海报，16:9 就像手机拍的风景照 —— 构图本身在暗示「这是作品」。
   *
   * 两条协议都认这一项：
   * - 云端：原样进 `size` / `image_size` 字段（各家合法值不同，400 会降级）
   * - 本地 ComfyUI：写进 workflow 里那个 latent 节点的 width/height
   */
  imageSize: string;
  /**
   * 底边那条「AI生成」水印怎么处理。
   *
   * - `auto`（默认）：云端服务商裁掉，本地 ComfyUI 不动
   * - `off`：一律不裁
   * - `crop`：一律裁
   *
   * 2026-11-04 Mr.Q：「右下角模型自带的 AI生成 水印，看能不能压掉或者后处理掉」。
   * 提示词压不掉 —— 那是**出图之后**盖上去的一层，`watermark: false` 这种请求参数
   * 对强制加水印的免费模型无效（Kolors 实测）。只能从像素上裁。
   *
   * `auto` 按协议判断而不是靠图像识别：**本地 ComfyUI 出的图不可能有水印**，
   * 这个事实比任何 OCR 都可靠，而且不花钱。
   */
  imageWatermark: 'auto' | 'off' | 'crop';
  /** 生图密钥。只存本机配置，不进日记目录、不落盘到日志。 */
  imageKey: string;
  /**
   * 生图模型 id。留空＝用所选预设自带的模型（豆包 Seedream / 千问 qwen-image-3.0-pro /
   * OpenAI gpt-image-1）；预设也没选就还是空，请求会失败并在日志里说明。
   * 换服务商通常只需要改这一项。
   */
  imageModel: string;
  /**
   * **画面描述（`describe`）用哪种语言写**（2026-11-18，zzy1053 报的）。
   *
   * 原来工具说明里写死「必须英文」，理由是本地的 SDXL CLIP 读不了中文。
   * 那个理由**只对 CLIP 系成立**：用 Qwen-Image / Kolors 这类中文原生模型的人，
   * 被逼着写英文，反而在丢细节 —— 后来已把 `describe` 上限放宽到 120 字符，
   * 英文不易再被半途砍断，而中文的信息密度仍远高于英文（原本 60 字限制下常有英文词被拦腰截断），
   * 中文「雪花落在路灯和房檐上，暖黄灯光」十几个字就说完了。
   *
   * `en` = 老行为（默认，不动任何人）；`zh` = 中文优先。
   */
  imagePromptLang: 'en' | 'zh';
  /**
   * 自动拍照谁来写画面词（方案 A + 方案 B）。
   *
   * - `template`（默认·后台直出）：到达景点或长途中段由插件内置规则在后台稳出图，
   *   挂机不漏拍；聊天时她仍可随时自己写完整 `prompt` 调 `journey_photo` 掌镜或重拍。
   * - `auto`（内核主导）：有宿主后台认知 `cognition` 时由内核在后台写词直出；
   *   若宿主暂未开放 `cognition`，只在到达景点或长途中段提醒主对话，由她亲自决定是否拍。
   */
  imageDirector: 'auto' | 'template';
  /**
   * 面板底部「说两句」那一栏发给谁。**空 = 整块不显示。**
   *
   * 默认是作者自己的地址：这个扩展就是给谁用、反馈就发给谁，
   * 装了的人不用先翻设置就能报 bug。发出去的是**使用者自己写的信**，
   * 内容带上版本号和她当时所在的城市（见 `feedbackSection`），
   * 不会自己发任何东西 —— 点了才有。
   *
   * 想换成别人的（二次分发、团队内部版），改这一项就行。
   */
  feedbackEmail: string;
  /** 切换生图模型时自动套用匹配的提示词方案（frost77r 提示词管理整合）。 */
  promptAutoSwitch: boolean;
  /** 生图提示词历史备份保留条数（5–200）。 */
  promptMaxSnapshots: number;
  /** 允许模型通过工具直接修改生图提示词与多模型方案（默认关闭以省 Token，面板编辑器始终可用）。 */
  allowModelEditPrompts: boolean;
  /** 离线错过当天白天景点时，开机自动补拍一张留影（按当时计划时段出图；方案 A 无后台认知时改为事件附带拍照提示）。 */
  offlineBackfillPhoto: boolean;
  /** 等你模式（陪玩留存）：按真实在线陪过的有效天数计算一城停留与出门周数上限，并在达标后先预告次日离开。 */
  waitMode: boolean;
  /** 等你模式下，单个自然日累计在线满多少分钟才记为「陪过 1 个有效日」。 */
  waitDayMinMinutes: number;
  /** 工作日（周一至周五）白天排程模式：normal 正常排地标 / casual 闲逛不占核心景点名额 / meals_only 仅三餐与夜宿。 */
  weekdaySpotMode: 'normal' | 'casual' | 'meals_only';
  /** 白天景点排布模式（单 33）：free 只排作息骨架、由鱼看候选池自排（运行时默认）/ auto 自动排满。 */
  spotSchedulingMode?: 'free' | 'auto';
  /** 回家方式：ask 默认先问用户选真实在途或立刻飞回 / travel 默认真实在途 / instant 默认立刻飞回。 */
  returnHomeMode: 'ask' | 'travel' | 'instant';
  /** 作息与三餐时间（可选嵌套块；扁平字段同样兼容，缺省保持 7 / 7.5 / 12.5 / 18.5 / 23）。 */
  schedule?: DayScheduleConfig;
  /** 兼容扁平配置：起床时间（默认 7，范围 4..11，支持 0.5 步长或 HH:MM）。 */
  wakeHour?: number | string;
  /** 兼容扁平配置：睡觉时间（默认 23，范围 20..26；24..26 表示次日 00:00..02:00，输入 0..2 自动 +24）。 */
  sleepHour?: number | string;
  /** 兼容扁平配置：早饭时间（默认 7.5）。 */
  breakfastHour?: number | string;
  /** 兼容扁平配置：午饭时间（默认 12.5）。 */
  lunchHour?: number | string;
  /** 兼容扁平配置：晚饭时间（默认 18.5）。 */
  dinnerHour?: number | string;
}

export const JOURNEY_DEFAULTS = (): JourneyConfigSection => ({
  enabled: false,
  homeCity: '',
  speed: 1,
  beatGap: 2,
  diaryEnabled: true,
  memoryDir: '',
  restDays: 3,
  askBeforeDepart: false,
  departMode: 'pet_decide',
  // 26 周 ≈ 半年，和原来的「6 个月」等价。
  maxTripWeeks: 26,
  meetUrl: '',
  hubUrl: '',
  withUser: false,
  /*
   * 记账默认**开**（2026-11-17）。
   *
   * 关着的时候「想去洛杉矶」和「想在家门口转」在她账上没差别 ——
   * 而 Mr.Q 要的是「想去哪儿就得先赚出那笔钱」。记账是这条因果的地基：
   * 不记，她永远不知道自己走不起。
   * 没装「模拟鱼生」的人不受影响：`purseLeft()` 拿不到生活层余额、预算又是 0，
   * 一律按「不记账」处理，不替任何人省钱。
   */
  moneyEnabled: true,
  /*
   * 花她的钱默认**关**（2026-11-27 调整）。
   *
   * 关着的时候「这趟你请」，打开就从她在「模拟鱼生」的钱包里扣（需同时打开「记花销」）。
   * 用户一旦在配置里改过这一项，会同步记忆在 `journey-prefs.json` 与 `config.json` 中，
   * 后续扩展升级不会把用户已选好的状态拉回默认。
   */
  payFromLife: false,
  budget: 0,
  willingnessEnabled: true,
  willStayFloor: 1000,
  willShort: 3000,
  willLong: 6000,
  willFar: 12000,
  bridgeSpend: true,
  bridgeDiary: true,
  bridgeLive: true,
  rvRentalSource: 'fish-ride',
  hasLicense: true,
  photoDir: '',
  comfyNegative: '',
  comfyNegativeNode: '',
  imageTimeoutSec: 0,
  amapKey: '',
  /*
   * 默认走 OpenAI 兼容那条：绝大多数人配的是云端服务商。
   * 选 ComfyUI 是明确动作，不会因为地址长得像本地就被切成另一条协议。
   */
  imageProtocol: 'openai',
  imagePromptSource: 'builtin',
  /*
   * 默认「自定义」：什么都不预设，地址模型全手填 —— 老配置升上来就是这一档。
   *
   * **不能写成空串**（2026-11-14 当场踩到）：这一项有 `enum`，而空串不在枚举里，
   * 宿主拿默认值去校验，一保存就弹「只能是 doubao / openai / custom」。
   * 有这个 enum 的字段，默认值必须在枚举里。
   */
  imagePreset: 'custom',
  imageWorkflow: '',
  imagePromptNode: '',
  imageApi: '',
  /* 默认关。见 `imageMinimal` 的定义：多数人用的模型不认识那些小众地方。 */
  imageMinimal: false,
  imageStyle: '',
  imageCast: '',
  /* 留空 = 跟着 `imageStyle`（老行为）。 */
  imageStyleCast: '',
  /* 1 = 每张都有她。填了 `imageCast` 才生效。 */
  imageCastChance: 1,
  /* 默认关 = 老行为（同城同日只留一张）。见 `imageKeepAll` 的定义。 */
  imageKeepAll: false,
  /* 参考图默认关：图会离开本机，得由人自己开。 */
  imageUseRefs: false,
  imageRefs: '',
  imageSize: '',
  imageWatermark: 'auto',
  imageKey: '',
  imageModel: '',
  /* 默认英文 = 老行为，一个字节都不变。中文系的本地模型由用户自己切到 `zh`。 */
  imagePromptLang: 'en',
  /* 默认后台直出（template），保住挂机自动出图不漏拍；宿主接通 cognition 后再切换 auto。 */
  imageDirector: 'template',
  /*
   * 作者本人收反馈的地址。写成字面量而不是读 package.json 的 author 字段：
   * `author` 里是名字不是邮箱，而这里要的就是一个能发信的地方。
   */
  feedbackEmail: '623263325@qq.com',
  promptAutoSwitch: true,
  promptMaxSnapshots: 30,
  allowModelEditPrompts: false,
  offlineBackfillPhoto: true,
  waitMode: false,
  waitDayMinMinutes: 60,
  weekdaySpotMode: 'normal',
  spotSchedulingMode: 'free',
  returnHomeMode: 'ask',
  wakeHour: DAY_SCHEDULE_DEFAULTS.wakeHour,
  sleepHour: DAY_SCHEDULE_DEFAULTS.sleepHour,
  breakfastHour: DAY_SCHEDULE_DEFAULTS.breakfastHour,
  lunchHour: DAY_SCHEDULE_DEFAULTS.lunchHour,
  dinnerHour: DAY_SCHEDULE_DEFAULTS.dinnerHour,
});

/**
 * 设置页的三组。
 *
 * ## 为什么拆成三组
 *
 * 原来十二个字段平铺在一组里，描述每条两三行 —— 打开设置页看到的就是一堵字墙，
 * 想改倍速得先扫过生图密钥。拆开之后：**最常改的在最上面，一辈子不动一次的沉到底**。
 *
 * 分组的边界不是按「技术上属于什么」，是按**用户来这儿想干什么**：
 * 1. 她要怎么走 —— 改完立刻能感觉到
 * 2. 她的日子怎么过 —— 叙事和账
 * 3. 要不要接外部服务 —— 不填也完整
 *
 * ## 文案的分寸
 *
 * 每条控制在一行内，**说明「留空会怎样」而不是解释原理**。
 * 原理写在 README 和源码注释里，设置页上没人读长段。
 */
export function journeyConfigGroups(): ConfigGroup[] {
  return [
    {
      id: 'journey.pace',
      owner: `world:${JOURNEY_ID}`,
      schema: {
        type: 'object',
        title: '出发与节奏',
        description: '她怎么走、多久歇一次。这几项改完最明显。',
        properties: {
          'worlds.journey.homeCity': {
            type: 'string',
            title: '从哪儿出发',
            description: '城市名就行：兰州、西安、成都。留空就沿用她上次出发的地方。',
          },
          'worlds.journey.speed': {
            type: 'number',
            title: '时间倍速',
            description: '1 是真实速度，火车开十一小时就真的十一小时。24 是一天压成一小时。',
            enum: [1, 4, 24],
            'x-hot': true,
          },
          'worlds.journey.departMode': {
            type: 'string',
            title: '发车模式？',
            description: '由鱼自主决定（默认）：休整期满只温和提醒，由鱼自己调用工具决定，绝不私自买票发车；'
              + '出发前先问我：离家与异地换城/返程都先在你面板确认再走；'
              + '按天自动发车（旧模式）：沿用原来的自动发车逻辑。问号处说明三种模式的区别。',
            enum: ['pet_decide', 'ask_user', 'auto'],
            // 单 41 退修：枚举值仍是内部英文键，但给面板提供中文选项名实际渲染，不直接露原值。
            enumLabels: {
              pet_decide: '由鱼自主决定',
              ask_user: '出发前先问我',
              auto: '按天自动发车（旧模式）',
            },
            default: 'pet_decide',
            'x-hot': true,
          },
          'worlds.journey.askBeforeDepart': {
            type: 'boolean',
            title: '出门等你点头（旧开关）',
            description: '老配置的兼容开关：只在没设「发车模式」时生效，打开等同于「出发前先问我」。已经选过发车模式的以模式为准。',
            'x-hot': true,
          },
          'worlds.journey.beatGap': {
            type: 'number',
            title: '路上消息间隔',
            description: '路上隔多久冒一句话。0 = 一路安静，只在出发和到站开口。条数上限看行程长短：短途 3、中程 6、长途 10。',
            minimum: 0,
            maximum: 12,
            multipleOf: 0.5,
            'x-suffix': '小时',
            'x-hot': true,
          },
          'worlds.journey.restDays': {
            type: 'integer',
            title: '回家后歇几天',
            description: '到家隔几天再出门。0 = 当天就能再走。',
            minimum: 0,
            maximum: 60,
            'x-suffix': '天',
          },
          'worlds.journey.maxTripWeeks': {
            type: 'integer',
            title: '一次最多在外多久',
            description: '到点就强制回家歇一阵。按周算：1 周起，想试三五天的短途也配得上；想让她一直在外面就调大。',
            minimum: 1,
            maximum: 52,
            'x-suffix': '周',
          },
          'worlds.journey.waitMode': {
            type: 'boolean',
            title: '等你模式（陪玩留存）',
            description: '默认关（按世界日历算天数）。打开后改按你实际在线陪过的「有效日」判一城待够没有和出门周数，且待够或打算回家先预告明天、不悄悄直接走。',
            default: false,
            'x-hot': true,
          },
          'worlds.journey.waitDayMinMinutes': {
            type: 'integer',
            title: '有效陪伴日门槛',
            description: '仅打开「等你模式」后生效：一个自然日累计在线满多少分钟才算陪她过完一天。调小适合晚间短玩，调大适合长期陪跑。',
            minimum: 15,
            maximum: 240,
            default: 60,
            'x-suffix': '分钟',
            'x-hot': true,
          },
          'worlds.journey.weekdaySpotMode': {
            type: 'string',
            title: '工作日白天景点策略',
            description: '默认正常逛地标（normal）。选闲逛占位（casual）工作日改逛日常街区、不耗核心景点且保留补记和照片；选仅三餐（meals_only）工作日不排白天景点。',
            enum: ['normal', 'casual', 'meals_only'],
            default: 'normal',
            'x-hot': true,
          },
          'worlds.journey.spotSchedulingMode': {
            type: 'string',
            title: '景点排布模式',
            description: '默认「由鱼自行排布（free）」：代码只排作息与三餐骨架，白天景点留白、由她看候选池自己排；「自动排满（auto）」沿用旧的固定排表。',
            enum: ['free', 'auto'],
            default: 'free',
            'x-hot': true,
          },
          'worlds.journey.returnHomeMode': {
            type: 'string',
            title: '回家方式',
            description: '默认先问你（ask）：准备回家或被叫回时先问你选「真实在途走回程（travel）」还是「立刻飞回一步到家（instant）」；选 travel 则默认真实在途不瞬移；选 instant 则默认立刻飞回。',
            enum: ['ask', 'travel', 'instant'],
            default: 'ask',
            'x-hot': true,
          },
        },
      },
    },
    {
      id: 'journey.schedule',
      owner: `world:${JOURNEY_ID}`,
      schema: {
        type: 'object',
        title: '作息与三餐时间',
        description: '她每天几点起床、几点睡、三顿饭什么时候吃。改完保存即生效；时间会按起床→早饭→午饭→晚饭→睡觉的顺序自动顺延，不会倒挂。',
        properties: {
          'worlds.journey.wakeHour': {
            type: 'number',
            title: '起床时间（点）',
            description: '默认 7。允许 4 到 11，支持 0.5 小时步长（手改配置也认 07:30 这种 HH:MM 写法）。',
            minimum: 4,
            maximum: 11,
            multipleOf: 0.5,
            default: 7,
            'x-hot': true,
          },
          'worlds.journey.sleepHour': {
            type: 'number',
            title: '睡觉时间（点）',
            description: '默认 23。允许 20 到 26，24 到 26 表示次日 00:00 到 02:00；填 0 到 2 会自动折算成次日。',
            minimum: 20,
            maximum: 26,
            multipleOf: 0.5,
            default: 23,
            'x-hot': true,
          },
          'worlds.journey.breakfastHour': {
            type: 'number',
            title: '早饭时间（点）',
            description: '默认 7.5。会自动排在起床之后，并与午饭留出间隔。',
            minimum: 4,
            maximum: 12,
            multipleOf: 0.5,
            default: 7.5,
            'x-hot': true,
          },
          'worlds.journey.lunchHour': {
            type: 'number',
            title: '午饭时间（点）',
            description: '默认 12.5。会自动排在早饭之后，并与晚饭留出间隔。',
            minimum: 10,
            maximum: 16,
            multipleOf: 0.5,
            default: 12.5,
            'x-hot': true,
          },
          'worlds.journey.dinnerHour': {
            type: 'number',
            title: '晚饭时间（点）',
            description: '默认 18.5。会自动排在午饭之后、睡觉之前。',
            minimum: 16,
            maximum: 22,
            multipleOf: 0.5,
            default: 18.5,
            'x-hot': true,
          },
        },
      },
    },
    {
      id: 'journey.life',
      owner: `world:${JOURNEY_ID}`,
      schema: {
        type: 'object',
        title: '她的日子',
        description: '叙事口径和花销。关掉的开关，她一个字都不会提。',
        properties: {
          'worlds.journey.withUser': {
            type: 'boolean',
            title: '让你跟着一块走',
            description: '打开后她会在聊天与旅行日记里把你当同行者、自然说「我们」，旅途中热切换立即生效。只是叙事上的同行，她不会因此知道你现实里在干什么。',
            'x-hot': true,
          },
          'worlds.journey.moneyEnabled': {
            type: 'boolean',
            title: '记花销',
            description: '打开才累计交通、房费、三餐，并按可用旅费分档（低于门槛不出门、达到门槛才肯短途/长途/远行）约束行程。关着一分不记，也不会按钱拦她出门；读她的旅费分档只需打开这一项，不再要求同时打开「旅行花她的钱」。',
            'x-hot': true,
          },
          'worlds.journey.hasLicense': {
            type: 'boolean',
            title: '她有驾照（仅独立运行时生效）',
            description: '仅在单独启用「大肥鱼环游世界」、未同开「模拟鱼生」时生效；同开「模拟鱼生」时自动以你在生活里是否考下「驾照」为准——考了就能自驾/租车/开房车，没考就会拦住。',
          },
          'worlds.journey.payFromLife': {
            type: 'boolean',
            title: '旅行花她的钱',
            description: '只决定谁掏钱，是否出门看旅费分档：关掉（默认）= 这趟你请，绝不扣她的钱包、面板标成你请客照记花销，但装了她生活层时仍按她广播的可用旅费分档决定愿不愿意出门。'
              + '打开 = 路费房费每笔从她在「模拟鱼生」的钱包里扣（需同时打开「记花销」才会扣）。'
              + '你修改后的选择会随存档记住，后续版本更新不会改回默认；要装了「模拟鱼生」才有生活层钱包可扣，没装就走这里自己的预算或按不拦处理。',
            'x-hot': true,
          },
          'worlds.journey.budget': {
            type: 'integer',
            title: '预算（可留空）',
            description: '0 = 不限。见底后她走近处、不坐飞机，再紧就在当地打几天短工攒路费。填多少，决定她能走多远；装了生活层时优先按她广播的可用旅费分档。',
            minimum: 0,
            'x-suffix': '元',
          },
          'worlds.journey.willingnessEnabled': {
            type: 'boolean',
            title: '按旅费分档决定愿不愿意出门',
            description: '默认打开：按她手头可用旅费（模拟鱼生的 travelAllowance，读不到时退回手填预算；广播超过 30 分钟未更新按未知处理）分 stay/near/short/long/far 五档决定出不出门、接不接约；与「谁掏钱」独立，请客只影响扣款。记账关着时不会生效。',
            'x-hot': true,
          },
          'worlds.journey.willStayFloor': {
            type: 'integer',
            title: '宅家门槛（元）',
            description: '默认 1000，填 0 等于关闭分档。可用旅费低于它时不出门、不接约也不发约，先攒钱或请对方先补差额。',
            minimum: 0,
            'x-suffix': '元',
          },
          'worlds.journey.willShort': {
            type: 'integer',
            title: '短途门槛（元）',
            description: '默认 3000。达到它才肯走 ≤3 天、≤600km、不坐飞机的短期游；此前 1000–2999 只够周边微旅行且不发/不接跨城约。',
            minimum: 0,
            'x-suffix': '元',
          },
          'worlds.journey.willLong': {
            type: 'integer',
            title: '长途门槛（元）',
            description: '默认 6000。达到它才走 ≤7 天、≤2500km 的国内长途（单趟开销不超过可用旅费一半）。',
            minimum: 0,
            'x-suffix': '元',
          },
          'worlds.journey.willFar': {
            type: 'integer',
            title: '远行门槛（元）',
            description: '默认 12000。达到它才放开跨境/远洋/飞机，仍受既有余额档位与不坐飞机规则约束。',
            minimum: 0,
            'x-suffix': '元',
          },
          /*
           * 车费桥（2026-11-10）。
           *
           * 三个开关分开，因为它们坏起来的后果不一样：记账错了是钱的事，
           * 日记多一段是文风的事，首页多一张卡是好看不好看的事。
           * 合成一个总开关，用户想关一张卡就得连记账一起关掉。
           */
          'worlds.journey.bridgeSpend': {
            type: 'boolean',
            title: '接别的扩展叫的车',
            description: '装了「鱼鱼出行」这类打车扩展时，把车费记进旅行花销，城里的出租车也让给它。'
              + '没装就没有任何变化。',
          },
          'worlds.journey.bridgeDiary': {
            type: 'boolean',
            title: '把叫车写进旅行日记',
            description: '当天叫过车，日记末尾多一行账目（用括号和她的正文分开）。',
          },
          'worlds.journey.bridgeLive': {
            type: 'boolean',
            title: '首页显示「正在打车」',
            description: '她上了车，首页顶上多一张进度卡；车到了自己消失。',
          },
          'worlds.journey.rvRentalSource': {
            type: 'string',
            title: '房车租赁来源',
            enum: ['fish-ride', 'builtin'],
            default: 'fish-ride',
            'x-hot': true,
            description: '鱼鱼出行（fish-ride，默认）：检测到鱼鱼出行房车服务在线时由其报价下单并单源记账，不重复扣费；未装或超时自动回退内置。选 builtin 则强制使用环游世界内置租车。',
          },
          'worlds.journey.hubUrl': {
            type: 'string',
            title: 'Hub 总服地址（二期联机 · 推荐）',
            'x-hot': true,
            description: 'Coopanion 多扩展统一总服地址（与「模拟鱼生」共用同一只鱼身份、同行后可直接在鱼间信箱互寄明信片）。'
              + '推荐公共总服：https://hub.cooppetsjourney.top 。'
              + '首次连接会自动认领本机老服 meet-uid 并保存统一凭据；填好即时热生效，不想接入或需退回老服时留空即可。',
            default: '',
          },
          'worlds.journey.meetUrl': {
            type: 'string',
            title: '碰面（老服兼容地址）',
            /*
             * 2026-11-04 Mr.Q：有人说「加群才能用这个功能」。
             *
             * 其实不用 —— 这个地址就是个普通的 HTTP 接口，谁都能自己起一个。
             * 原文案只写「填群主给的地址」，等于默认了"你得先有个群"。
             * （2026-11-14：服务端源码不随包发布，文案里不再引导「自己搭」，见 README。）
             *
             * 顺带修掉：原文案里的 `**…**` 是 markdown，而设置页不解析 markdown，
             * 用户看到的是两个星号本身。这个界面里只有纯文本。
             */
            /*
             * 2026-11-05 改口径：以前这段让人「自己起一个」，而实际上作者一直在跑一台公共的。
             * 矛盾很清楚 —— 每个人都自建，就永远碰不到人，「联机」只剩自己跟自己。
             *
             * 现在把公共地址摆在最前面（一键可用），自建降为「不想被别人看见」的选项。
             * **默认值仍然是空**：不替用户决定「把宠物名和行踪放进公共池」这件事。
             * 设置页不解析 markdown，所以这段是纯文本，不要写星号和换行。
             */
            description: '若上方 Hub 总服留空，可填老服碰面地址，她到站就能看见同城同时段还有谁。'
              + '老服公共地址：https://cooppetsjourney.top —— 填上就能碰上别人的桌宠，不用自己搭。'
              /*
               * 2026-11-13：读者报「名片一直填不了」「约鱼发不出去」。
               * 查下来是这一栏漏了 https:// 时 fetch 直接抛，被压成「没连上碰面服务器」——
               * 代码那边已经会自己补、也会说清原因；文案这边补两句，让人一开始就填对。
               */
              + '只填域名也行，前面的 https:// 会自动补上；地址粘错了（多了 /sight/xxx、带了 ? #）也会自动剪掉。'
              + '这一栏同时管「碰到别的鱼」和「名片」—— 名片存在服务器上，这一栏空着就存不了。'
              + '不想被别人看见就留空 —— 照常旅行，只是永远一个人。'
              + '不填＝照常旅行，只是永远一个人，其它功能一点不受影响。'
              + '填了之后会被别人看到的是：宠物名、在哪座城、这个时段在干嘛 —— 只给同城同时段的人看，'
              + '24 小时过期，只能看不能聊；反过来，你在这边也会被别人看见。'
              + '填好之后面板上会多一行「同城还有几个人」；她到站那天会顺口提一句这一带还有谁；'
              + '要是跟人约好一起走，面板上还能看到「跟谁、还剩几天」。'
              + '填完不用重启，下次到站就生效。'
              + '只有你一个人用的时候，「谁也在这儿」那句永远不出现，那是正常的 —— 不是坏了。',
            default: '',
          },
          'worlds.journey.diaryEnabled': {
            type: 'boolean',
            title: '启用旅行日记',
            description: '关闭后不再提醒她写旅行日记，也不再通过 journey_diary_write 写入新条目（装了多个带日记功能的扩展时可按需关闭防重叠；已写好的日记照常可读）。',
            default: true,
            'x-hot': true,
          },
          'worlds.journey.memoryDir': {
            type: 'string',
            title: '多设备同步（日记与旅行记忆）',
            /*
             * 2026-11-03 Mr.Q：「多设备同步还是不知道怎么设置」。
             *
             * 原来标题叫「日记保存位置」—— 两个问题：
             *   ① 只提日记，没人会想到「去过哪、想去哪、花了多少」也一起走；
             *   ② 最要紧的那句没说：**两台电脑要填同一个路径**。
             * 只在一台上填，另一台看到的还是本机那份，表现就是「同步没生效」。
             */
            description: '两台电脑共用同一份：填同一个同步盘子目录，两台填完全一样的路径。注意别两台同时开着（会互相覆盖）。留空＝只在这台机器上。',
            'x-path': { kind: 'directory' },
          },
        },
      },
    },
    {
      /*
       * **单独一组放「照片」**（2026-11-18）。生图那十几项都搬去面板的「生图设置」了，
       * 这一项破例留在配置页：它不需要面板，而且改了立刻能看出差别，放在配置页反而好找。
       */
      id: 'journey.image',
      owner: `world:${JOURNEY_ID}`,
      schema: {
        type: 'object',
        title: '照片',
        description: '只影响她自己写的那句画面描述。地点、时段、天气这些事实仍由程序定，改这里不会让照片偏离她真看到的。',
        properties: {
          'worlds.journey.imagePromptLang': {
            type: 'string',
            title: '画面描述用哪种语言',
            description: '中文系的本地模型（Qwen-Image / Kolors）选中文 —— 中文信息密度高，'
              + '120 字上限内能写完整；英文写多句细节相对更容易逼近 120 字符上限。'
              + 'SDXL / SD1.5 / Flux 这类 CLIP 系必须英文，写中文会出乱码和画笔字水印。'
              + '不确定就保持英文。',
            enum: ['en', 'zh'],
            default: 'en',
          },
          'worlds.journey.imageDirector': {
            type: 'string',
            title: '自动拍照方式',
            description: '到达景点或长途途中自动留影时谁来构思画面。'
              + '后台直出（template，默认）：到点直接由插件内置规则静默出图，挂机不漏拍；聊天时她仍可随时自写 prompt 重拍或另拍。'
              + '内核主导（auto）：宿主支持后台认知时由内核直接写词出图；暂不支持时只在到达景点或长途中段提醒主对话，由她亲自决定是否调 journey_photo（挂机不聊天时可能不出图）。',
            enum: ['template', 'auto'],
            default: 'template',
          },
          'worlds.journey.offlineBackfillPhoto': {
            type: 'boolean',
            title: '开机补拍错过景点照片',
            description: '打开（默认）时，离线错过当天白天景点会在上线补记时顺手补拍一张白天留影（方案 A 改为附带留影机会）；关掉则只补文字不补图。',
            default: true,
            'x-hot': true,
          },
          'worlds.journey.promptAutoSwitch': {
            type: 'boolean',
            title: '切换生图模型时自动套用对应提示词方案',
            description: '开启后，当你在「生图与提示词」切换生图模型或服务商（如从 Kolors 切到千问、豆包或 ComfyUI）时，自动先备份当前提示词并套用对应模型的提示词方案（外部提示词中心模式下休眠）。',
            default: true,
            'x-hot': true,
          },
          'worlds.journey.promptMaxSnapshots': {
            type: 'integer',
            title: '生图提示词最多保留备份条数',
            description: '每次修改提示词、应用方案或回滚前都会自动留一份备份，超出上限时自动清理最早的记录。',
            minimum: 5,
            maximum: 200,
            default: 30,
            'x-hot': true,
          },
          'worlds.journey.allowModelEditPrompts': {
            type: 'boolean',
            title: '允许模型在对话中直接管理生图提示词与多模型方案',
            description: '开启后允许她通过工具直接读取、修改或切换生图提示词与多模型方案；默认关闭，你仍可在「生图与提示词」面板自由编辑（外部中心模式下写通道自动锁定），每轮可节省约 2,700 token。',
            default: false,
          },
        },
      },
    },
    {
      id: 'journey.services',
      owner: `world:${JOURNEY_ID}`,
      schema: {
        type: 'object',
        title: '可选接口',
        description: '不填也能完整旅行：距离、时区、日出日落本地算，天气走 Open-Meteo。这一组只为两个加分项：更准的天气、以及她拍的照。',
        properties: {
          'worlds.journey.amapKey': {
            type: 'string',
            title: '高德密钥',
            description: '填了用高德：分昼夜、中文天气名准。留空自动用 Open-Meteo，不填也有天气。'
              + '填过一次就会搬到部署目录的 .env（只有本人可读），这一栏随之变空 —— 那是搬走了，不是丢了。要换密钥就在这儿填新的。',
          },
        },
      },
    },
    {
      id: 'journey.feedback',
      owner: `world:${JOURNEY_ID}`,
      schema: {
        type: 'object',
        title: '反馈',
        description: '面板最下面那一栏发给谁。默认是作者，想换个收件的就改这里；清空则不显示。',
        properties: {
          'worlds.journey.feedbackEmail': {
            type: 'string',
            title: '反馈邮箱',
            description: '面板底部那一栏「说两句」发给谁 —— 报 bug、提想加的地方，点开是一封已经写好的信，带着版本和她当时在哪儿。清空就不显示这一栏。',
          },
        },
      },
    },
  ];
}

/**
 * 发车模式的唯一解析口（单 41）。显式 `departMode` 优先；老配置没这一格时
 * 按 `askBeforeDepart` 折算：开过「出门等你点头」＝「出发前先问我」，否则由鱼自主决定。
 */
export function resolveDepartMode(
  cfg: Pick<JourneyConfigSection, 'departMode' | 'askBeforeDepart'>,
): 'pet_decide' | 'ask_user' | 'auto' {
  const explicit = cfg.departMode;
  if (explicit === 'pet_decide' || explicit === 'ask_user' || explicit === 'auto') return explicit;
  return cfg.askBeforeDepart === true ? 'ask_user' : 'pet_decide';
}

/** 单 41 退修：发车模式中文选项（面板/设置页实际渲染用，内部值只在 value 里）。 */
export const DEPART_MODE_OPTIONS: readonly { value: 'pet_decide' | 'ask_user' | 'auto'; label: string }[] = [
  { value: 'pet_decide', label: '由鱼自主决定' },
  { value: 'ask_user', label: '出发前先问我' },
  { value: 'auto', label: '按天自动发车（旧模式）' },
];
export function departModeLabel(mode: 'pet_decide' | 'ask_user' | 'auto'): string {
  return DEPART_MODE_OPTIONS.find((o) => o.value === mode)?.label ?? '由鱼自主决定';
}
