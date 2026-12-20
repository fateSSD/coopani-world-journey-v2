/**
 * 二期大 DLC 单 38：动态风格画像（styleTags）的 Journey 侧只读消费工具。
 *
 * 约定：
 * - Life 是唯一写者，Journey 只读 `life-public.json` 的 `styleTags`；
 * - 只接受四维白名单枚举，非法 / 未知 / 非字符串一律忽略，总数截断 <= 4；
 * - 任一消费点在没有可用标签时必须保持原行为（尤其随机序列逐项不变）。
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const STYLE_AXES = ['outfit', 'living', 'taste', 'travel'] as const;
export type StyleAxis = (typeof STYLE_AXES)[number];

export const STYLE_TAGS: Readonly<Record<StyleAxis, readonly string[]>> = Object.freeze({
  outfit: ['moto_sleek', 'wa_relaxed', 'forest_casual', 'campus_neat'],
  living: ['reed_calm', 'warm_wood', 'retro_cozy'],
  taste: ['spicy_savory', 'light_sweet', 'noodle_carb', 'fresh_light'],
  travel: ['heritage', 'nature', 'street_food', 'slow_chill'],
});

const ALL_STYLE_TAGS = new Set<string>(
  STYLE_AXES.flatMap((axis) => STYLE_TAGS[axis]),
);

const AXIS_TAG_SETS: Readonly<Record<StyleAxis, ReadonlySet<string>>> = {
  outfit: new Set(STYLE_TAGS.outfit),
  living: new Set(STYLE_TAGS.living),
  taste: new Set(STYLE_TAGS.taste),
  travel: new Set(STYLE_TAGS.travel),
};

/** 过滤出合法白名单标签（去重、保序、不截断）。非数组返回 []。 */
function validStyleTags(raw: unknown): string[] {
  const arr: readonly unknown[] = Array.isArray(raw) ? raw : [];
  const out: string[] = [];
  for (const item of arr) {
    if (typeof item !== 'string') continue;
    const tag = item.trim();
    if (!ALL_STYLE_TAGS.has(tag) || out.includes(tag)) continue;
    out.push(tag);
  }
  return out;
}

/** 只读解析消费入口：过滤坏标签并截断到最多 4 个。 */
export function normalizeStyleTags(raw: unknown): string[] {
  return validStyleTags(raw).slice(0, 4);
}

/** 取某一维度的合法标签（同样过滤坏标签、去重、截断 <= 4）。 */
export function tagsOfAxis(raw: unknown, axis: StyleAxis): string[] {
  const allow = AXIS_TAG_SETS[axis];
  return validStyleTags(raw).filter((t) => allow.has(t)).slice(0, 4);
}

/**
 * 读取 `{dataDir}/life-public.json` 的 `styleTags`。
 * 文件缺失 / JSON 损坏 / 非数组 / 含非法未知标签 / `[]` 均零抛错地过滤返回合法标签（可能为空）。
 */
export function readLifeStyleTags(dataDir: string): string[] {
  try {
    if (!dataDir || typeof dataDir !== 'string') return [];
    const raw = JSON.parse(readFileSync(join(dataDir, 'life-public.json'), 'utf8')) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
    return normalizeStyleTags((raw as Record<string, unknown>).styleTags);
  } catch {
    return [];
  }
}

const TRAVEL_STYLE_PATTERNS: Readonly<Record<string, RegExp>> = {
  heritage: /宫堡|古城|古都|老城|古城墙|古迹|古建|历史|博物馆|博物院|石窟|壁画|寺庙|寺院|教堂|城堡|要塞|城墙|宫殿|王宫|故宫|皇家|园林|遗址|故居|古镇|关城|城楼|塔|祠|庙|陵|长城|兵马俑|摩崖|造像|丝路|西夏|三国|纳西|民国|古罗马|古希腊|拜占庭|文艺复兴|巴洛克|哥特|中世纪|帝国|王朝|世界遗产|文化遗产|文化之都|老街|古街|古港/,
  nature: /水面|地质景观|雪山|高山|峡谷|湖|海|海滨|海岸|海湾|海岛|岛屿|群岛|峡湾|草原|沙漠|戈壁|丹霞|雅丹|高原|火山|冰川|瀑布|雨林|森林|国家公园|公园|自然|湿地|山|江|河|溪|泉|峰|石林|梯田|牧场|阳光|沙滩|滑雪|极光|日落|日出|云海|油菜花|花海|竹筏|山水|溶洞|天坑|沙丘|盐湖|田野|山谷|山城/,
  street_food: /街区|市场|美食|小吃|夜市|市集|早茶|早市|早市|火锅|烧烤|面食|面条|米粉|米线|拉面|螺蛳粉|粤菜|鲁菜|闽菜|傣味|酸汤|钵子菜|潮汕|披萨|牛排|菜|吃|市场|鱼市|屋台|茶馆|咖啡|啤酒|葡萄酒|酒吧|茶|饮食|餐|面食|街边/,
  slow_chill: /慢生活|慢|安静|度假|温泉|海岛|海滨|海岸|沙滩|阳光|暖冬|避暑|舒适|浴场|咖啡|茶|书店|书屋|公园|园林|庭园|花园|水乡|古镇|田园|小城|Hygge|Fika|江南|评弹|泛舟|散步|闲|悠|惬意|日落|海|湖/,
};

/** 文本命中的 travel 标签个数（只计当前 styleTags 里的合法 travel 标签）。 */
export function travelStyleMatchCount(text: string, styleTags: unknown): number {
  const tags = tagsOfAxis(styleTags, 'travel');
  if (!tags.length) return 0;
  let n = 0;
  for (const tag of tags) {
    if (TRAVEL_STYLE_PATTERNS[tag]?.test(text)) n += 1;
  }
  return n;
}

/**
 * 目的地 / 景点的软权重：未命中或空标签时严格返回 1（不扰动原权重与随机序列）。
 */
export function travelStyleWeight(text: string, styleTags: unknown, perMatch = 0.35): number {
  const n = travelStyleMatchCount(text, styleTags);
  return n > 0 ? 1 + perMatch * n : 1;
}

const TASTE_STYLE_PATTERNS: Readonly<Record<string, RegExp>> = {
  spicy_savory: /辣|麻|椒|红油|火锅|串|烤|卤|酱|香锅|干锅|酸汤|剁椒|泡椒|花椒|水煮|冒菜|香辣|麻辣|蒜|姜|葱|醋|臭|腌|腊|熏|重口|口味虾|毛血旺|口水鸡|担担面|麻婆豆腐|酸辣|椒盐|孜然|咖喱|沙爹|叻沙|冬阴功|泡菜|部队锅|辣炒|石锅|烤肉|烧烤|涮|卤煮|炒肝|爆|香煎|干煸|回锅肉|宫保|酸菜|泡萝卜/,
  light_sweet: /甜|糖|蜜|奶|蛋糕|糕|布丁|冰淇淋|雪糕|汤圆|豆花|糖水|奶茶|果|莓|桃|椰|莲|酥|曲奇|饼|派|可颂|华夫|巧克力|蜂蜜|酒酿|米酒|糍粑|蛋挞|帕芙洛娃|提拉米苏|班戟|双皮奶|龟苓膏|冰|年糕|芒果|红豆|焦糖|布丁|司康|松饼/,
  noodle_carb: /面|粉|米线|河粉|粉丝|饺|馄饨|抄手|云吞|包|馒头|饼|馍|饭|粥|土豆|薯|年糕|糍粑|锅贴|烧麦|烧饼|面窝|粿|肠粉|凉皮|面皮|馕|意面|披萨|面包|吐司|三明治|汉堡|碳水|饺子|包子|粽子|糯米|油条|大饼|锅盔|饵块|饵丝|煎饼/,
  fresh_light: /菜|蔬|青菜|沙拉|豆腐|豆花|清蒸|白灼|水煮菜|汤|粥|蒸|果|水果|鲜|清炒|清淡|凉拌|茶|藕|笋|蘑菇|菌|海鲜|虾|蟹|鱼|贝|轻食|炖|煲|蒸鱼|白切|椰子|番茄|黄瓜|萝卜|木耳|海带|豆芽|蔬菜|白粥|清汤/,
};

/** 文本命中的 taste 标签个数（只计当前 styleTags 里的合法 taste 标签）。 */
export function tasteStyleMatchCount(dish: string, styleTags: unknown): number {
  const tags = tagsOfAxis(styleTags, 'taste');
  if (!tags.length) return 0;
  let n = 0;
  for (const tag of tags) {
    if (TASTE_STYLE_PATTERNS[tag]?.test(dish)) n += 1;
  }
  return n;
}

/**
 * 餐食软权重：未命中或空标签时严格返回 1。忌口判断由调用方先完成，
 * 调用方负责不让被拉黑的菜拿到加权。
 */
export function tasteStyleWeight(dish: string, styleTags: unknown, perMatch = 0.75): number {
  const n = tasteStyleMatchCount(dish, styleTags);
  return n > 0 ? 1 + perMatch * n : 1;
}

/** 稳定哈希 → [0, 1)，用于确定性的加权抽样（同 key 同权重必同结果）。 */
export function styleHashUnit(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 确定性加权抽取；调用方保证 items 非空。 */
export function pickWeightedDeterministic<T>(
  items: readonly T[],
  weightOf: (item: T, index: number) => number,
  key: string,
): T {
  const weights = items.map((item, i) => {
    const w = Number(weightOf(item, i));
    return Number.isFinite(w) && w > 0 ? w : 0;
  });
  const total = weights.reduce((sum, w) => sum + w, 0);
  if (!(total > 0)) {
    return items[Math.min(items.length - 1, Math.floor(styleHashUnit(key) * items.length))]!;
  }
  let target = styleHashUnit(key) * total;
  for (let i = 0; i < items.length; i += 1) {
    target -= weights[i]!;
    if (target < 0) return items[i]!;
  }
  return items[items.length - 1]!;
}

/** outfit 风格标签 → 温和的软参考短语（仅 fallback 时拼到基础衣着提示后面）。 */
export const OUTFIT_STYLE_HINTS: Readonly<Record<string, string>> = Object.freeze({
  moto_sleek: '偏利落的机车感线条：短款皮夹克配修身骑行风单品，酷感干练',
  wa_relaxed: '偏和风闲适的松弛轮廓：宽松棉麻和风上衣与柔和垂坠的线条',
  forest_casual: '偏森系休闲的柔和层次：棉麻材质与大地色系的自然叠穿',
  campus_neat: '偏学院风的清爽整洁：干净衬衫配针织单品，线条利落乖巧',
});

export function outfitStyleHint(tag: string): string {
  return OUTFIT_STYLE_HINTS[tag] ?? '';
}
