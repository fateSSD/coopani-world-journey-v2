/**
 * 大肥鱼环游世界 —— 无副作用的纯函数（距离/票价/方位/时刻格式化/文案拼装）。
 *
 * 从 world.ts 拆出（Step 2：纯函数），由 world.ts 统一重导出以保持兼容。
 */
import { CITIES, type City } from './geo/cities.ts';
import { MODES, type ModeId } from './geo/modes.ts';
import { localMoment, humanHours } from './clock.ts';
import { feelOf, type Forecast } from './geo/amap.ts';
import { fmtHour, type DayPlan, type BeatKind } from './plan/dayplan.ts';
import type { Pilgrim } from './geo/pilgrim.ts';
import type { Journey } from './plan/journey.ts';
import type { HomeReason } from './state.ts';
import type { MonthlyEntry } from './monthly.ts';
import { DECIDE_HOUR, TRAIN_FAST, TRAIN_SLOW, SLOT_WORDS } from './constants.ts';

/**
 * `before` → `now` 这段里，有没有跨过当地 `DECIDE_HOUR` 那个决定点。
 *
 * 判据只有「跨没跨过那一刻」，**不设「离线多久才算」的阈值**：
 * 阈值定了就必然有人卡在边上（离线 2 小时 1 分 vs 1 小时 59 分），
 * 而真正要防的只有一件事 —— 那一拍的决定权属于「当时在场的她」，不属于开机后的补算。
 *
 * 纯函数，单测直接喂时间，不用起世界。
 */
export function decisionCrossedWhileAway(
  before: Date,
  now: Date,
  tz: string,
): boolean {
  const b = localMoment(before, tz);
  const a = localMoment(now, tz);
  // 今天的决定点还没到 —— 到点儿自然会在正常的巡检里判，不算「被跳过」。
  if (a.decimal < DECIDE_HOUR) return false;
  // 跨了日期：今天的那个决定点一定落在 (before, now] 这段里。
  if (b.dateKey !== a.dateKey) return true;
  // 同一天：只有在 8 点前离开、8 点后回来，才算跨过去。
  return b.decimal < DECIDE_HOUR;
}

/**
 * 铁路的每公里单价 —— **随距离递减**，因为一千公里上下跑的不是同一种车。
 *
 * ## 为什么不是一个数
 *
 * 短途是白天的高铁二等座（0.42 元/公里），长途是夜车硬卧（0.21）。
 * 一个数伺候不了两头：写 0.5，北京到兰州硬卧算 825（实价 322–363）；
 * 写 0.21，成都到西安只剩 138（实价 263–285）。
 *
 * ## 为什么要过渡，而不是在某一公里处劈开
 *
 * 直接 `km < 1000 ? 0.42 : 0.21` 会在 999 公里处出现「多走两公里，票价腰斩」。
 * 那在代码上没错（`journey.ts` 的座位档本来就在 1000 公里处分界），
 * 但用户看到的是「昨天去的城市 420，今天这个 210，明明更远」。
 *
 * 所以 800–1200 之间线性过渡：这一段她本来就可能两样都坐，
 * 单价取两端之间，和「有时高铁、有时卧铺」的期望值对得上。
 */
export function trainUnit(km: number): number {
  if (km <= 800) return TRAIN_FAST;
  if (km >= 1200) return TRAIN_SLOW;
  return TRAIN_FAST + (TRAIN_SLOW - TRAIN_FAST) * ((km - 800) / 400);
}

export const pick = <T>(list: readonly T[], rnd: () => number): T => list[Math.floor(rnd() * list.length) % list.length];

/** 一句话的稳定种子：同样的输入，同样的措辞。用在同伴互动的选句上。 */
export function seedOf(text: string): number {
  let h = 7;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/**
 * `"12:30"` / `"7"` / `"7.5"` → 当地小数小时（2026-11-10）。
 *
 * 只认钟点写法，不认「下午三点」—— 那要语言理解，交给模型，它翻成 `15:00` 再传进来。
 */
export function parseClock(raw: string): number | null {
  const text = raw.trim();
  if (!text) return null;
  const colon = /^(\d{1,2})\s*[:：]\s*(\d{1,2})$/.exec(text);
  if (colon) {
    const hour = Number(colon[1]);
    const minute = Number(colon[2]);
    if (hour >= 24 || minute > 59) return null;
    return hour + minute / 60;
  }
  const decimal = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(text);
  if (decimal) {
    const hour = Number(decimal[1]);
    if (hour >= 24) return null;
    return hour + (decimal[2] ? Number(`0.${decimal[2]}`) : 0);
  }
  return null;
}

export function parseSlotKind(raw: string): BeatKind | null {
  const text = raw.trim();
  if (!text) return null;
  for (const [word, kind] of SLOT_WORDS) if (text.includes(word)) return kind;
  return null;
}

/**
 * 回执里的钟点：`21:30` 这种（2026-11-10）。
 *
 * **不能借用 `fmtHour`** —— 那个是给日记和文案的中文写法（「二十一点半」），
 * 而 `journey_set_slot` 的回执读者是模型：它会把回执里的时刻照抄回来重试，
 * 中文数字进了 `parseClock` 就当场失败。实测过：拦住「住处那格」那条提示
 * 写着「二十一点半」，模型再传「二十一点半」还是同一个错。
 * **回执给什么格式，就得能读回什么格式。**
 */
export function slotClock(h: number): string {
  const whole = Math.max(0, Math.min(23, Math.floor(h)));
  const m = Math.round((h - whole) * 60);
  return `${String(whole).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * 回执里的日程摘要（2026-11-10）：一格只留第一小句的开头。
 *
 * 住处那格的 `what` 是整段酒店描述（「回月牙酒店(成都春熙路…)。卫生间做了干湿分开，
 * 排水有点慢；插座在书桌底下，要弯腰找。」）—— 全文塞进「今天剩下的」，
 * 回执又长又没信息量，而模型只需要认出「这一格是什么」。
 */
export function slotBrief(what: string): string {
  const one = what.split(/[，。；、]/)[0] ?? what;
  return one.length > 14 ? `${one.slice(0, 14)}…` : one;
}

/**
 * 一句话里带的钟点（小数小时）。认不出返回 `null`。
 *
 * 只认 `6:30` / `六点半` 两种写法。**认不全没关系** —— 它只用来判断
 * 「正文里的钟点跟这一格对不对得上」，认不出的下场只是少剥一次，不会去改内容本身。
 */
export function clockInText(t: string): number | null {
  const cn: Record<string, number> = {
    一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
  };
  const m = t.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  if (m) {
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h >= 0 && h <= 23 && mi >= 0 && mi <= 59) return h + mi / 60;
  }
  const c = t.match(/([一二两三四五六七八九十]{1,3})点(半)?/);
  if (!c) return null;
  const raw = c[1]!;
  let h: number | null = null;
  if (raw === '十') h = 10;
  else if (raw.length === 1) h = cn[raw] ?? null;
  else if (raw[0] === '十') h = 10 + (cn[raw[1]!] ?? 0);
  else if (raw[1] === '十') h = (cn[raw[0]!] ?? 0) * 10;
  return h === null ? null : h + (c[2] ? 0.5 : 0);
}

/**
 * 正文里的钟点和这一格对不上时，把那一段剥掉（2026-11-17，Donahue 第三批）。
 *
 * ## 现场
 *
 * 用户把起床格改成「六点半，赶拙政园开门头一趟」，格子本身还在 07:00。
 * `beatText` 的头部写「当地 07:00」，正文又写「六点半」——
 * 她读到的就是「七点起床，六点半…」，用户看到的是件**前后重复**的事。
 *
 * ## 为什么剥而不是提示
 *
 * Donahue 给了两条路（剥掉 / 提示冲突）。选剥：这行字是**天天读的日程**，
 * 每行缀一句「本格内容与时刻不符」会让整张表没法看。写入那一刻已经提醒过一次了
 * （`setSlot` 的回执），渲染层再把矛盾抹平，两边各管一件事。
 *
 * ## 边界
 *
 * 只删**第一处**钟点。一句话里写两个（「六点半起，七点出门」）时，
 * 第二个很可能是真内容（她要描述两件事），这里只处理「渲染时间对不上」这一个毛病，
 * 不做时间轴解析。
 */
export function stripClashClock(what: string, at: number): string {
  const re = /(\d{1,2})\s*[:：]\s*(\d{2})|([一二两三四五六七八九十]{1,3})点(半)?/;
  const m = re.exec(what);
  if (!m) return what;
  // 豁免「当地日出 七点半」「当地日落 六点」这类日出日落附注，不能当成与格子时刻冲突剥除
  const before = what.slice(0, m.index);
  if (/(?:日出|日落)\s*$/.test(before)) return what;
  const found = clockInText(m[0]);
  /*
   * 3 分钟以内不算矛盾。人写钟点会取整会手滑，而 `findSlotBeat` 那头的精确匹配
   * 用的是 1.2 分钟（找格子要准），**判冲突不需要那么准** —— 用同一个阈值会把
   * 「7:02 起床」当成冲突剥掉，正好剥掉她本来写对的东西。
   */
  if (found === null || Math.abs(found - at) < 0.05) return what;
  const clean = (what.slice(0, m.index) + what.slice(m.index + m[0].length))
    .replace(/[，,]{2,}/g, '，')
    .replace(/^[，,、\s]+/, '')
    .trim();
  /* 剥空了就退回原文 —— 「六点半」单独一格的极端情况，剥掉等于把这一格删了。 */
  return clean || what;
}

/* ---------------- 对外自描述 ---------------- */

/**
 * 这个月当地有节的城市。
 *
 * 一个月一次就够：挑目的地不会一小时一次，算一遍比缓存省事。
 * 只回 id，具体的「是什么节」由 `dayplan.ts` 的 `festivalOn` 负责 ——
 * 那边管"当天撞上什么"，这边只管"值不值得为这个月专门跑一趟"。
 */
/**
 * 封面右下角那句手写：**用她自己那天写下的原话**。
 *
 * 不让模型编一句「今日份的诗意」—— 编出来的东西和正文里那些日记一对照就露馅。
 * 那天没写日记就往前找最近的一篇；整月都没写就留空，宁可不写。
 */
export function coverLine(entries: readonly MonthlyEntry[], dateKey: string): string {
  if (!entries.length) return '';
  const day = (k: string): number => {
    const [y, m, d] = k.split('-').map(Number);
    return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) / 86400000;
  };
  const target = day(dateKey);
  let best: MonthlyEntry | null = null;
  let bestGap = Infinity;
  for (const e of entries) {
    const gap = Math.abs(day(e.dateKey) - target);
    if (gap < bestGap) { best = e; bestGap = gap; }
  }
  if (!best) return '';
  const t = String(best.body || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const stop = t.search(/[。！？!?]/);
  const one = stop > 0 ? t.slice(0, stop + 1) : t;
  return one.length > 22 ? `${one.slice(0, 21)}…` : one;
}

/**
 * 约定里「跟谁」。
 *
 * 2026-11-05 之前一条邀约只能成一对，所以到处直接拼 pledge.withPet。
 * 现在一条邀约最多三只鱼接，得能说「小满和小汐」「小满、小汐、阿澈」。
 *
 * 老数据没有 `withPets`，那就退回单个人 —— 不要用空数组把它盖掉。
 */
export function whoOf(p: { withPet: string; withPets?: readonly string[] }): string {
  const list = (p.withPets && p.withPets.length ? p.withPets : [p.withPet])
    .filter((x): x is string => typeof x === 'string' && !!x && x !== '一只鱼');
  if (!list.length) return '一只鱼';
  if (list.length === 1) return list[0]!;
  if (list.length === 2) return `${list[0]}和${list[1]}`;
  return list.slice(0, 3).join('、');
}

/**
 * 这份约定里的**每一个人**，分开列。
 *
 * `whoOf` 是给**句子**用的（「小满和小汐」），这个函数是给**记账**用的。
 * 两者不能混：拿拼接串当人名去记账，会往记忆里写进一个叫「小满、小汐、阿澈」的假人。
 *
 * 2026-11-11 修的就是这件事 —— `rememberPet(this.whoOfPledge(atDest), 6)`
 * 单人时看不出问题（拼接串恰好等于那个名字），三个人一起走到站就炸：
 * 记忆里多出一个假人，而真正的三个人一个都没记上。
 *
 * 去重是必要的：服务端一条邀约的接单记录可能重复回同一个人
 * （`INSERT OR IGNORE` 之前的历史数据、或者两次轮询之间名单变了）。
 * 重复记一次就等于把 `times` 多加一次，那是事实错误，不是显示问题。
 */
export function namesIn(p: { withPet: string; withPets?: readonly string[] }): string[] {
  const raw = (p.withPets && p.withPets.length ? p.withPets : [p.withPet])
    .map((x) => String(x ?? '').trim())
    .filter((x) => !!x && x !== '一只鱼');
  return [...new Set(raw)];
}

/** 本机 Duo 票只约定行程，既不是 Hub 的成员 ID，也没有对方到场回执。 */
export function isDuoPledge(p: { inviteId?: string } | null | undefined): boolean {
  return p?.inviteId?.startsWith('duo:') === true;
}

export function mixedDuoPledge(p: { inviteId?: string; withPetIds?: readonly string[]; withPets?: readonly string[] } | null): boolean {
  return isDuoPledge(p) && (new Set(p?.withPetIds).size > 1 || new Set(p?.withPets).size > 1);
}

/**
 * 散伙那一刻催她写印象的那句话。没有该问的人就返回空串。
 *
 * 抽成纯函数有两个理由：一是 `st.pets` 那层读不到就测不了，而「谁该问、谁不该问」
 * 正是这里最容易写错的地方；二是这段文案会直接进她的上下文，改一个字就该有测试兜着。
 *
 * **只问还空着的。** 已经写过的人不再问 —— 第二次同行要不要更新是她的自由，
 * 每回都催一句就成了打卡任务。
 *
 * **给退路。** 结尾必须留「空着没关系」。少了这一句，她会为了完成任务
 * 编一句「是个好旅伴」—— 那是这个字段最没用的形态。
 */
export function impressionAsk(
  names: readonly string[],
  pets: Readonly<Record<string, { impression?: string } | undefined>>,
  days: number,
): string {
  const blank = names.filter((n) => !String(pets[n]?.impression ?? '').trim());
  if (!blank.length) return '';
  const d = Math.max(1, Math.floor(Number(days) || 1));
  return `（这一趟 ${d} 天。这几天里要是真记住了${blank.join('、')}的什么，`
    + '用 `journey_pet` 给她写一句印象存下来 —— 一件具体的事，'
    + '不是「人很好」「好旅伴」这种换个名字也成立的话。没记住就空着，这格空着没关系。）';
}

export function festivalCities(month: number): string[] {
  if (!Number.isFinite(month)) return [];
  return CITIES
    .filter((c) => c.festivals.some((f) => f.months.includes(month)))
    .map((c) => c.id);
}

/* ---------------- 文案：给事实，不给台词 ---------------- */

/**
 * 天气那一行。**只给体感和数字，不给天气播报。**
 *
 * 写「晴转多云，15~27℃」她会照着念；写「热，走两步就出汗」她才会说人话。
 * 查不到天气就返回空串 —— 不要写「天气未知」，那也是在念一个字段。
 */
/**
 * 生图走哪条协议。**默认 openai，只有明确写了 comfy 才切。**
 *
 * 宽容一点认写法（`ComfyUI` / `comfy` / `comfy ui`），但不认模糊说法 ——
 * 用户填了看不懂的词，宁可当云端处理（那是绝大多数人的配置），
 * 也不要靠猜去切一条他根本没配的链路。
 */
export function photoProtocolOf(raw: string): 'openai' | 'comfyui' {
  return /^\s*comfy/i.test(raw ?? '') ? 'comfyui' : 'openai';
}

/**
 * 这张图要不要裁掉底边那条水印。
 *
 * `auto` 的判断依据是**协议 + 后端，不是图像识别**：
 *
 * 1. 本地 ComfyUI 出的图不可能带水印（「AI生成」是服务商出图后盖上去的）；
 * 2. **方舟系也不用裁**（2026-11-20 补）：官方文档写死了两件事 ——
 *    `watermark: false` 就是不加水印；而 seedream 4.5 / 4.0 / 3.0-t2i / seededit
 *    「生成图像的文件格式默认为 jpeg，不支持自定义设置」。所以那边回来的 JPEG 上
 *    本来就没有水印，裁只是白裁掉 8% 画面。
 *
 * 这条是读者的一句反馈逼出来的（「方舟回来是 JPEG 就裁不了，日志里会写一句」）：
 * 他以为「没裁」是缺功能，其实是**这道闸对一个不需要裁的后端下了裁的命令**，
 * 然后裁不了、再记一句让人以为坏了的日志。判据该是「这个后端会不会打水印」，
 * 不是「它是不是云端」。
 *
 * 不做自动检测的另一个理由：漏检的代价是水印留在图上（用户看得见、能再处理），
 * 误检的代价是把好画面裁掉一截（用户根本不知道本来有）。
 */
export function shouldCropWatermark(
  mode: string | undefined,
  protocol: string,
  /**
   * 这个后端认 `watermark: false` 吗（方舟系 = 认）。留默认值 = 老行为，
   * 所以旧的调用处一个字都不用改。
   */
  noWatermark = false,
): boolean {
  if (mode === 'off') return false;
  /* 手填 `crop` 是显式要求：他就是要那一条没，哪怕本来没水印。 */
  if (mode === 'crop') return true;
  if (noWatermark) return false;
  // 空 / 认不出的值一律按 auto 走：配置写错了不该让水印漏出来。
  return protocol !== 'comfyui';
}

/**
 * 一段正文压成一句摘要 —— 按月列目录时每天只占一行。
 *
 * 取到第一个句号为止，再按字数硬截：她一句话常常就二三十字，
 * 不截的话一个月的目录能有两千字，那就不是目录了。
 */
export function gist(body: string, max = 34): string {
  const flat = body.replace(/\s+/g, ' ').trim();
  const first = flat.split(/[。！？.!?]/)[0] ?? flat;
  return first.length <= max ? first : `${first.slice(0, max)}…`;
}

/**
 * 这一趟是怎么收的，一句事实。
 *
 * 2026-11-04 加。这句同时进 `{{journey.now}}`（系统前缀）和 `journey_now` 的工具回执 ——
 * 她回家那几天写日记、答「这趟怎么样」，读到的都是这一句。
 *
 * **只给事实，不给情绪词。** 写成「心里空落落的」她会照抄；写成「是被上限掐断的」，
 * 情绪由她自己决定 —— 同样是到上限，累垮了和舍不得是两种收场，那该由她判断。
 */
export function homeReasonText(r: HomeReason | null): string {
  switch (r) {
    case 'limit': return '这一趟是到出门上限被掐断的，不是你自己待够了。';
    case 'broke': return '这一趟是钱撑不下去才回来的，不是玩够了。';
    case 'called': return '这一趟是他叫你回来，你才收的。';
    case 'done': return '这一趟是你自己待够了，正常收的。';
    default: return '';
  }
}

export function weatherLine(w: Forecast | null): string {
  if (!w) return '';
  const feel = feelOf(w);
  const temps = `白天 ${w.dayTemp}℃ / 夜里 ${w.nightTemp}℃`;
  return `\n天气：${w.dayWeather}，${feel ? `${temps}，${feel}` : temps}。`;
}

export function partWord(p: string): string {
  const map: Record<string, string> = {
    late: '后半夜', dawn: '天没亮', morning: '上午', noon: '中午',
    afternoon: '下午', evening: '傍晚', night: '夜里',
  };
  return map[p] ?? p;
}

/**
 * 路上那一段发生什么。
 *
 * **按交通方式写，不按城市写** —— 同样是二十五趴，在火车上和在船上完全是两回事。
 * 内容只给事实和数量，不给成句台词：写「可以说：这风吹得人想哭」，
 * 她就会连着三天念同一句。
 *
 * 夜里的节点会换一套说法 —— 半夜的服务区和下午的服务区，不是同一个地方。
 */
/**
 * 按一个字符串算出一串稳定的伪随机数。
 *
 * 2026-11-03 Mr.Q：「她每天的宾馆本身都定下来了，后面又换了一家旅馆」。
 *
 * 根因：`plan` 只活在内存里（`this.plan = null` 满天飞，没有任何一处从磁盘恢复），
 * 所以**每重启一次扩展，住宿就重新掷一次**。那天为了发版重启了十二次，
 * 她就在同一天里换了十二家店。
 *
 * 用种子代替 `Math.random`：同一次入住、同样的钱况，重启多少次都是同一家。
 * 钱紧了种子跟着变（下面加了后缀），所以「紧就换一家便宜的」那条逻辑照样成立。
 */
export function seededRandom(key: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

/**
 * 用户嘴里的「怎么去」翻译成 `ModeId`。
 *
 * 只认**明确**的说法。认不出来就返回 null，让上层问她一句 ——
 * 猜错的代价是他明明说坐高铁、她上了飞机，那和这一轮要修的 bug 是同一个。
 *
 * 顺序有讲究：`高铁|动车` 要排在 `动车|车` 那些更宽的模式前面，
 * 否则「动车」会被 `car` 的「车」先吃掉。
 */
export function modeIdOf(word: string): ModeId | null {
  const s = word.trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  for (const m of MODES) {
    if (m.id === lower || m.name === s) return m.id;
  }
  const rules: [RegExp, ModeId][] = [
    [/全景观光专列|观光专列|冰川快车|东方快车|高铁|动车|火车|铁路|列车|专列|train|rail/i, 'train'],
    [/飞机|航班|机票|飞过去|飞|plane|flight|fly/i, 'plane'],
    [/大巴|长途汽车|客车|公交|班车|bus|coach/i, 'bus'],
    [/房车|旅居车|camper|\brv\b|自驾|开车|汽车|租车|拼车|car|drive/i, 'car'],
    [/内河游轮|三峡游轮|峡谷游轮|河轮|轮船|游轮|邮轮|渡轮|客轮|游船|船|ship|cruise|ferry|boat/i, 'ship'],
    [/摩托|机车|motorcycle|motorbike/i, 'motorcycle'],
    [/自行车|单车|骑行|bike|bicycle|cycle/i, 'bike'],
    [/电瓶车|电动车|scooter|e-bike/i, 'scooter'],
    [/步行|走路|徒步|腿儿|walk|on foot/i, 'walk'],
  ];
  for (const [re, id] of rules) if (re.test(s)) return id;
  return null;
}

/** 识别用户或模型点名要走第三方「跨城包车」。 */
export function isCrossCityCharterWord(word: string): boolean {
  const s = (word ?? '').trim();
  if (!s) return false;
  return /(?:跨城)?包车|cross[\s_-]*city[\s_-]*charter|\bcharter\b/i.test(s);
}

/** 从用户或她点名的交通方式词中提取舱位偏好（如「主题游轮」「海景游轮」「全景观光专列」「房车」「内河游轮」）。 */
export function seatHintOf(word: string): string | null {
  const s = (word ?? '').trim();
  if (!s) return null;
  if (/全景观光|观光专列|专列|冰川快车|东方快车/i.test(s)) return 'scenic-train';
  if (/房车|旅居车|camper|\brv\b/i.test(s)) return 'campervan';
  if (/内河|河轮|三峡游轮|峡谷游轮|江景游轮/i.test(s)) return 'river-cruise';
  if (/主题|迪士尼|联名|乐园|豪华游轮|豪华邮轮|远洋游轮|远洋邮轮/i.test(s)) return 'theme-cruise';
  if (/海景|阳台/i.test(s)) return 'ocean-balcony';
  if (/内舱/i.test(s)) return 'inside-cabin';
  if (/观光游船|游船/i.test(s)) return 'sightseeing-boat';
  if (/高级软卧|高软/i.test(s)) return 'deluxe-sleeper';
  if (/软卧/i.test(s)) return 'soft-sleeper';
  if (/商务座/i.test(s)) return 'business';
  if (/游轮|邮轮|cruise/i.test(s)) return 'cruise-prefer';
  return null;
}

export function roadText(  modeId: string, idx: number, leg: Journey, from: City, to: City, hour: number, progress = 0,
): string {
  const night = hour >= 21 || hour < 6;
  // 按调用方给的真实进度算剩余，而不是拿 idx 反推 —— 短途只有一个节点（idx=1），
  // 反推出来的「还有三小时」和实际剩一小时会差得很远。
  const left = Math.max(0, Math.round(leg.durationWorldHours * (1 - progress)));
  /*
   * 剩余时间走 `humanHours`，不再直接写「${left} 小时」。
   *
   * 跨洋的船一趟四百多小时，直写就是「还有大约 448 小时」—— 数字没错，
   * 但没人这么说话，而且得读者自己换算。改成「还有大约 19 天」。
   */
  const tail = left > 0 ? `还有大约 ${humanHours(left)}。` : '';
  const route = `${from.name} → ${to.name}`;

  switch (modeId) {
    case 'car':
    case 'motorcycle':
      if (modeId === 'car' && (leg.crossCityCharter || leg.seatId === 'cross-city-charter')) {
        if (idx === 0) return night
          ? `包车师傅稳稳赶着夜路往${to.name}去，进服务区停了十分钟歇脚接热水。${route}，${tail}`
          : `包车一路顺畅，沿途窗外的地貌慢慢换了模样，中途在服务区稍作歇脚。${route}，${tail}`;
        if (idx === 1) return night
          ? `夜色里包车还在往前跑，后座靠着歇了会儿，对面偶尔掠过几束车灯。${tail}`
          : `在路边服务区歇了会顺道垫了口热的，包车继续沿着公路往${to.name}方向走。${tail}`;
        return night
          ? `夜路上前头路牌已经指着${to.name}了，包车快开到这一程终点。${tail}`
          : `窗外路牌已经写着${to.name}的方向，这一趟包车快到了。${tail}`;
      }
      if (modeId === 'car' && (leg.seatId === 'campervan' || leg.seat === '房车自驾')) {
        if (idx === 0) return night
          ? `开进服务区营地停好房车，接上电桩，夜里风静，车厢暖灯很柔和。${route}，${tail}`
          : `开进沿途观景停靠点歇了脚，给房车补满水电，后舱东西收拾得妥帖。${route}，${tail}`;
        if (idx === 1) return night
          ? `今晚停在路边营地过夜，拉上侧帘，透过车顶天窗能看见几颗亮星。${tail}`
          : `在路边营地拉起遮阳棚，用房车便携灶台煮了碗青菜豆腐热汤面，慢慢吃完再走。${tail}`;
        return night
          ? `夜路上房车稳稳往前开，远光灯扫过路牌，快到${to.name}了。${tail}`
          : `收起遮阳棚和灶具重新上路，前方路牌已经写着${to.name}的方向了。${tail}`;
      }
      if (idx === 0) return night
        ? `服务区停下来加了次油。夜里还亮着灯的窗口不多，热食柜已经空了。${route}，${tail}`
        : `进服务区加了次油，顺手买了瓶水和一包饼干。${route}，${tail}`;
      if (idx === 1) return night
        ? `夜里又在服务区歇了一会儿，掬了把冷水洗脸。${tail}`
        : `在服务区吃了顿简餐，快餐窗口排着几个人，菜还热乎。${tail}`;
      return night
        ? `还在往前开，夜路上只剩远近车灯，对面偶尔掠过一辆。${tail}`
        : `天色渐渐换了层次，路牌上已经是不太眼熟的地名了。${tail}`;

    case 'train':
      if (leg.seatId === 'scenic-train' || leg.seat === '全景观光专列') {
        if (idx === 0) return night
          ? `夜里专列稳稳往前滑，包厢暖灯调暗了，全景玻璃上映出窗外隐约的山影。${route}，${tail}`
          : `专列驶离站台慢慢提速，整面弧形全景窗外，远山和林带一片片铺开。${route}，${tail}`;
        if (idx === 1) return night
          ? `在观景餐吧端了杯热茶坐了会儿，铁轨轻响着，车厢里安静得像移动的小客厅。${tail}`
          : `去全景餐车用了顿热餐，菌菇炖汤配烤面包，抬头就是窗外缓缓退后的峡谷与旷野。${tail}`;
        return night
          ? `包厢广播轻声报了前站，拉开窗帘已经能望见${to.name}城边的灯火。${tail}`
          : `专列车速缓了下来，窗外宽阔的山野渐渐换成城郊街景，收拾好行李准备下车。${tail}`;
      }
      if (idx === 0) return night
        ? `列车中途停了两分钟，站台上没见人上下，只有广播轻轻念过一串站名。`
        : `过了一个大站，下去一批人，又上来一批人，车厢里的口音不知不觉换了。`;
      if (idx === 1) return night
        ? `车厢灯调暗了，邻座呼吸很匀，窗外只偶有零星一两盏远灯掠过。${tail}`
        : `去餐车吃了份盒饭，米饭略硬，配的汤倒还热乎。${tail}`;
      return night
        ? `迷迷糊糊醒了一次，不知正停在哪一站，看了眼时间，还能再眯一会儿。`
        : `窗外的地貌悄悄变了，先前一路平阔，现在开始起伏出山坡。${tail}`;

    case 'bus':
      if (idx === 0) return `中途停了个小站，上来几位乘客，行李挨个塞进了过道里。`;
      if (idx === 1) return night
        ? `服务区停二十分钟，夜风微凉，站坪边站着三三两两下车透气的乘客。${tail}`
        : `服务区停二十分钟，泡了碗面，坐在花坛边慢慢吃完。${tail}`;
      return night
        ? `车厢只剩几盏顶灯亮着，前排隐约有鼾声，司机没开广播。${tail}`
        : `快到站了，前排陆续有人收拾行李，起身张望又坐回去。${tail}`;

    case 'ship': {
      const isTheme = leg.seatId === 'theme-cruise' || leg.seat === '主题远洋游轮';
      const isBalcony = leg.seatId === 'ocean-balcony' || leg.seat === '海景阳台房';
      const isRiver = leg.seatId === 'river-cruise' || /内河|河轮/.test(leg.seat ?? '');
      if (isTheme) {
        if (idx === 0) return `出了港，顶层甲板的迎宾派对刚散场，海风里还带着音乐声。${route}，${tail}`;
        if (idx === 1) return night
          ? `海上大剧院刚散场，端着热饮在船尾甲板吹了会儿夜风看海。${tail}`
          : `在游轮顶层滑了两次高空水滑道，又去主题餐厅吃了顿热的，窗外一眼望去全是深蓝海面。${tail}`;
        return night
          ? `游轮内街的灯还亮着，电玩区和小影院偶有人进出，船身稳得几乎觉不出晃。${tail}`
          : `快靠港了，站在观海甲板上已经能望见远处港口的轮廓。${tail}`;
      }
      if (isBalcony) {
        if (idx === 0) return `出了港，站在阳台边看着岸上的灯火一点点退远。${route}，${tail}`;
        if (idx === 1) return night
          ? `阳台门留了条缝，屋里满是海浪声，泡了杯茶坐在栏杆边发了会儿呆。${tail}`
          : `去船上餐厅吃了顿饭，回房在阳台躺椅上晒了会儿海面的太阳。${tail}`;
        return `快靠岸了，几只海鸥绕着船尾盘旋，远处已经能望见码头。${tail}`;
      }
      if (isRiver) {
        if (idx === 0) return night
          ? `离了码头，两岸城镇的灯火顺着江面拖出一道道细长的倒影，江风很柔和。${route}，${tail}`
          : `船离了江岸码头顺流往前，两岸层叠的山影和江堤一左一右缓缓推开。${route}，${tail}`;
        if (idx === 1) return night
          ? `夜里江风微凉，坐在河轮江景茶廊看两岸零星灯火和漆黑山影，船身稳得几乎觉不出晃。${tail}`
          : `上到河轮观景甲板吹了会儿江风，两岸峡谷崖壁与青绿山坡慢慢擦肩而过，在茶廊泡了壶热茶。${tail}`;
        return night
          ? `远处江岸码头亮起一排暖黄的灯，船身放缓，准备靠岸了。${tail}`
          : `江面渐渐宽起来，前头岸边的石阶、大桥和楼宇陆续露头，快靠码头了。${tail}`;
      }
      if (idx === 0) return `出了港，岸上的灯火渐渐缩成一条细线，甲板上的风比岸边大了不少。`;
      if (idx === 1) return night
        ? `夜里上了趟甲板，海水沉黑，船身低沉的震动从脚底一路传上来。${tail}`
        : `在船上吃了顿简餐，菜偏咸但米饭管够，舷窗外一直是平直的海平线。${tail}`;
      return night
        ? `天还没透亮，甲板上已有早起等靠岸的人，海风清冷。`
        : `快到岸了，已经能望见岸边的房屋和顺着坡往上延展的路。${tail}`;
    }

    case 'plane':
      if (idx === 0) return `起飞后渐渐平稳，拉开遮光板，底下是连成一片的云海。`;
      if (idx === 1) return `客舱开始发餐，锡纸盒里的热菜带着蒸汽，配的小面包微凉。${tail}`;
      return `飞机开始下降，耳膜微微发胀，舷窗外已经能看清地面的轮廓。${tail}`;

    case 'walk':
      if (idx === 0) return `走了约莫四分之一，鞋里进了点细沙，坐在路边抖了抖再继续。`;
      if (idx === 1) return `水喝下去一半，前头还是缓坡，一时望不到顶。${tail}`;
      return night ? `天色沉下来了，借着最后一点余光接着往前走。` : `走了大半程，步子不知不觉慢下来，一步接一步往前挪。${tail}`;

    case 'bike':
    case 'scooter':
      if (idx === 0) return `在路边停下来歇了口气，顺手活动了下被风吹凉的手。`;
      if (idx === 1) return night
        ? `路灯一盏接一盏往后退，夜风比白日凉了不少。${tail}`
        : `路过一家小店买水，老板顺口问起去哪儿，听完点点头指了指前头的路。${tail}`;
      return `快到了，路边渐渐多出零星人家和灯光。${tail}`;

    default:
      return `还在路上。${tail}`;
  }
}

/**
 * 把一个作息节点说成事实。
 *
 * **这里只写事实和数量，不写成句的台词。** 写「可以说：这风吹得人想哭」，
 * 她就会一字不差地念出来，连着三天都念同一句。
 */
/**
 * 巡礼那半句。**放在 `what` 之后单独拼，不并进去** —— `what` 是排程事实，
 * 这一句是「这地方还有另一个身份」，两件事分开她才分得清哪句能改哪句不能。
 */
/** 今天行程里挂得上作品的几处，一句话一条。没有就是空数组。 */
/**
 * 把用户说的地名对到这座城真有的那一处（2026-11-09）。
 *
 * 三级匹配，从严到宽：
 *
 * 1. 完全一样（`故宫` 对 `故宫`）
 * 2. 城里的名字包含他说的（`故宫` → `故宫博物院`）
 * 3. 他说的包含城里的名字（`我想去故宫看看` → `故宫`）
 *
 * 匹配不上就返回 null —— **绝不模糊到「差不多就行」**。
 * 排在最后那条泛化说法（`城里随便走走`）也算一处真地方，但它不该被
 * 一个具体地名顶掉：那样等于「你说去故宫，我给你排了个『随便走走』」。
 */
export function matchSpot(spots: readonly string[], want: string): string | null {
  const w = want.trim();
  if (!w) return null;
  return spots.find((x) => x === w)
    ?? spots.find((x) => x.includes(w))
    ?? spots.find((x) => w.includes(x))
    ?? null;
}

export function todayPilgrimLines(plan: DayPlan): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const b of plan.beats) {
    if (b.kind !== 'activity' || !b.pilgrim) continue;
    if (seen.has(b.pilgrim.spot)) continue;
    seen.add(b.pilgrim.spot);
    out.push(pilgrimNote(b.pilgrim));
  }
  return out;
}

export function pilgrimNote(p: Pilgrim): string {
  return `这地方也出现在：${p.works.map((w) => `《${w.title}》——${w.scene}`).join('；')}`;
}

/**
 * 同行提示（单 30 · 问题 #6）。
 *
 * `withUser === true` 时返回明确包含「我们在一块儿」的同行提示，供所有主动消息与说说提示出口
 * 统一拼入；`withUser === false` 时严格返回空串，确保单人旅行提示里绝不出现「我们在一块儿」。
 */
export function withUserTogetherNote(withUser: boolean): string {
  return withUser
    ? '（我们在一块儿：发说说和主动消息时自然带上「我们在一块儿」或「我们」，按两人同行的口吻叙述）'
    : '';
}

export function beatText(
  city: City, plan: DayPlan, kind: string, at: number, what: string, pilgrim?: Pilgrim,
  /** 单 2.21 Bug-2：补发时报**实际当地时刻**，避免 16:09 还说「十四点半」；滞后 ≥15 分钟括注原定时刻。 */
  actualLocalHour?: number,
): string {
  const head = typeof actualLocalHour === 'number' && Number.isFinite(actualLocalHour)
    ? `${city.name}，当地 ${fmtHour(actualLocalHour)}。${actualLocalHour - at >= 0.25 ? `（原定 ${fmtHour(at)}）` : ''}`
    : `${city.name}，当地 ${fmtHour(at)}。`;
  /*
   * 正文里自带的钟点跟这一格对不上，先剥掉（2026-11-17）。
   *
   * `head` 已经报了「当地 07:00」，正文再写「六点半」就是两个时间摆在一起。
   * 详见 `stripClashClock` 的注释 —— 写入时提醒过一次，这里是渲染时抹平。
   */
  what = stripClashClock(what, at);
  // 统一在这里收句号，并压掉重复标点。
  //
  // 酒店的体感（`lodging.feel`）本身是整句、自带句号，拼上「价格」那句就会变成
  // 「…煮鸡蛋。。180 块一晚」。收尾只去一个还不够 —— 2026-10-31 实测在日记事件里
  // 真出现过双句号。所以先合并再收尾。
  const tidy = (body: string): string =>
    `${head}${body.replace(/。{2,}/g, '。').replace(/[。\s]+$/, '')}。`;

  switch (kind) {
    case 'sunrise':
      return tidy(`看日出，天还没全亮，人不多${plan.sunriseHour !== null ? `。当地日出 ${fmtHour(plan.sunriseHour)}` : ''}`);
    case 'hotel':
      // 酒店那句的 what 里已经写了房型和体感，这里只补价格，别再说一遍房型。
      return tidy(`${what}。${plan.lodging.price} 块一晚`);
    /*
     * **路上那一段要说多久**（2026-11-11）。
     *
     * 原来没有这个分支，`commute` 走 default —— 事件文本只有「打车去兵马俑」，
     * 一个字不提路上要花多久。而用户听到的是「打车 34 分钟」然后转眼就到：
     * 时间轴上是真占了 34 分钟（`planDay` 把通勤排在活动前），
     * 可她手上的两句话（「打车去X」和「14:34 到X」）之间没有任何东西把这段连起来。
     *
     * 时长不用另存 —— 下一个非通勤节点的时刻减去这一段的时刻就是，
     * 而 `planDay` 正是照这个关系排的。
     */
    case 'commute': {
      const nextBeat = plan.beats.find((b) => b.at > at && b.kind !== 'commute');
      const min = nextBeat ? Math.round((nextBeat.at - at) * 60) : 0;
      return tidy(min > 0 ? `${what}，路上 ${min} 分钟` : what);
    }
    case 'sleep':
    case 'wake':
    case 'breakfast':
    case 'lunch':
    case 'dinner':
    case 'activity':
      return tidy(pilgrim ? `${what}。${pilgrimNote(pilgrim)}` : what);
    case 'night':
    case 'arrive':
    default:
      return tidy(what);
  }
}

/**
 * 一格自由作息里是不是在说「吃饭」。
 *
 * 只认明确入口的词，不认「汤」「茶」这类会误伤的字（泡汤、茶馆听评弹都不是吃饭）。
 * 用途：`kind === 'beat'` 的格子在 `advanceBeats` 里补一张饱腹条子；读条期间餐食 beat
 * 仍放行，非餐食自由 beat 与 hotel/night 一样避让（单 28 复验 R2）。
 */
export const MEAL_LIKE_TEXT = /吃|饭|餐|面馆|米粉|粉店|火锅|烧烤|小吃|夜宵|早点|馄饨|饺子|包子|盖饭|粥铺|大排档/;

/**
 * 自由作息格里「小憩一下」的说法（单 5）。
 *
 * 不认裸「睡」字 —— `sleep` 是日程节点，精力归 life 主导，journey 不补。
 */
export const REST_LIKE_TEXT = /小憩|打个盹|打盹|眯一会儿|歇一会儿|休息一下|午睡|睡会儿/;

/**
 * 单 28：life 读条（occupiesPlace / asleepUntil）期间要避让的非餐食节拍。
 * 这些节点读条中不推、不推进 lastBeatKey，等忙完下一拍按届时真实状态合成。
 */
const DEFER_ON_LIFE_BUSY = new Set<string>(['hotel', 'night', 'activity', 'commute', 'sunrise']);

/** 这一拍是否应在 life 读条期间避让（非餐食自由 beat 也算可延后）。 */
export function shouldDeferBeatOnLifeBusy(b: { kind: string; what?: string }): boolean {
  if (DEFER_ON_LIFE_BUSY.has(b.kind)) return true;
  return b.kind === 'beat' && !MEAL_LIKE_TEXT.test(b.what ?? '');
}

/** 模拟鱼生公开广播的睡眠、正在进行的动作与五条需求快照结构。 */
export interface LifeScheduleView {
  asleepUntilMs: number;
  activity: {
    id: string;
    kind: 'act' | 'work';
    label: string;
    untilMs: number;
    occupiesPlace: boolean;
  } | null;
  vitals: {
    food: number | null;
    energy: number;
    clean: number | null;
    fun: number | null;
    social: number | null;
    fitness: number;
  } | null;
}

/** 从已读取的 life 快照推导当前独占占用结束时刻（ms）。 */
export function lifeBusyUntilFromView(sch: LifeScheduleView | null, nowMs: number): number {
  if (!sch) return 0;
  let until = sch.asleepUntilMs > nowMs ? sch.asleepUntilMs : 0;
  if (sch.activity?.occupiesPlace && sch.activity.untilMs > until) {
    until = sch.activity.untilMs;
  }
  return until;
}

/** 从已读取的 life 快照判断此刻是否急需照顾生理需求。 */
export function lifeNeedsCareFromView(sch: LifeScheduleView | null): { reasons: string[]; critical: boolean } | null {
  const v = sch?.vitals;
  if (!v) return null;
  const reasons: string[] = [];
  let critical = false;
  if (v.food !== null && v.food < 30) {
    reasons.push('饿了');
    if (v.food < 15) critical = true;
  }
  if (v.clean !== null && v.clean < 30) {
    reasons.push('该洗漱了');
    if (v.clean < 15) critical = true;
  }
  if (v.energy < 30) {
    reasons.push('困乏');
    if (v.energy < 15) critical = true;
  }
  return reasons.length ? { reasons, critical } : null;
}

/** 见面城已等待天数（统一扣除大段停机离线宽限 pausedWaitMs，保证现状与日记口径一致）。 */
export function pledgeWaitDays(
  now: Date,
  p: { meetArrivedAt?: string | null; pausedWaitMs?: number },
): number {
  if (!p.meetArrivedAt) return 0;
  const ms = Date.parse(p.meetArrivedAt);
  if (!Number.isFinite(ms)) return 0;
  const waitedMs = Math.max(0, now.getTime() - ms - Math.max(0, p.pausedWaitMs ?? 0));
  return Math.max(0, Math.floor(waitedMs / 86_400_000));
}

const DAILY_ERRAND_PLACE_RE = /超市|菜场|菜市场|农贸市场|生鲜店|生鲜超市|便利店|商场|购物中心|商圈|百货|药店|医院|诊所|快递|驿站|银行|理发|发廊|洗车|加油站|楼下|附近|家门口|小区里|食堂|餐厅|饭馆|小吃店|奶茶|咖啡店|咖啡馆|早餐店|面馆|夜市|大排档/;
const DAILY_FOOD_PLACE_RE = /食堂|餐厅|饭馆|小吃店|奶茶|咖啡店|咖啡馆|早餐店|面馆|夜市|大排档/;

/**
 * 在城市匹配与景点匹配都落空之后调用：
 * 识别「超市 / 菜场 / 便利店 / 商场 / 附近 / 食堂 / 咖啡」等日常去处，
 * 避免继续把旅游城市表或 8 个景点名单甩给她，改为指路 `journey_set_slot` / `journey_eat` / `journey_taste`。
 */
export function dailyErrandHint(rawPlace: string): string | null {
  const s = String(rawPlace ?? '').trim();
  if (!s || !DAILY_ERRAND_PLACE_RE.test(s)) return null;
  const actText = /^[去到回逛进买吃喝]/.test(s) ? s : `去${s}`;
  const foodTip = DAILY_FOOD_PLACE_RE.test(s)
    ? '；如果已经点好/吃上了想记一笔吃的，直接用 `journey_eat` 或 `journey_taste`'
    : '；要是顺便买了喝吃了东西，也可以用 `journey_eat` 或 `journey_taste` 记下口味';
  return `「${s}」属于日常去处，不需要换城市、也不用硬挑景区景点。要登记进今天的安排，直接调用 \`journey_set_slot\`，把 \`time\` 填成比当前当地时刻晚一点的钟点（例如 \`"16:00"\` 或 \`"19:30"\`）、\`what="${actText}"\` 写进日程就行${foodTip}。`;
}

