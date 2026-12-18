/**
 * 日出日落 —— 用 NOAA 的近似算法在本地算。
 *
 * 为什么不查接口：需求里「想看黄山日出就只能夜爬」这件事，取决于**明天几点天亮**。
 * 这个数每天每地都要用一次，而且一旦拿不到就整条作息表排不出来。用公式算，
 * 误差一两分钟，够用来决定四点起还是四点半起；而且离线也算得出来。
 *
 * 参考：NOAA Solar Calculator 的 simplified equations（Brooks 2017）。
 * 适用范围：南北纬 72° 以内。再往极圈走会有极昼极夜，这里显式返回 null，
 * 让上层去说「今天没有日出」——而不是算出一个假的时间。
 */

const rad = (d: number): number => (d * Math.PI) / 180;

export interface SunTimes {
  /** UTC 时刻。当地几点看 clock.ts。 */
  readonly sunriseUtc: Date;
  readonly sunsetUtc: Date;
  /** 白昼长度（小时）。可以用来判断「这天是不是很短」。 */
  readonly daylightHours: number;
}

/** 一年中的第几天，1 起。 */
function dayOfYear(d: Date): number {
  const start = Date.UTC(d.getUTCFullYear(), 0, 1);
  return Math.floor((d.getTime() - start) / 86_400_000) + 1;
}

/**
 * 某地某天的日出日落。
 *
 * `dayUtc` 只用它的年月日；时分秒会被忽略。返回的日期以 UTC 计，
 * **可能与传入的日期不是同一天**（东边国家日出早、跨日），这是对的，别去归一化。
 *
 * 极昼/极夜（`cos` 项超出 [-1,1]）返回 null —— 那不是「没有数据」，是**那天真的没有日出**。
 */
export function sunTimes(lat: number, lon: number, dayUtc: Date): SunTimes | null {
  const doy = dayOfYear(dayUtc);
  const gamma = (2 * Math.PI / 365) * (doy - 1);

  const eqTime =
    229.18 * (
      0.000075
      + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma)
      - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma)
    );
  const decl =
    0.006918
    - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma)
    - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma)
    - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);

  // 90.833° 而不是 90°：多出来的 0.833 是大气的折射和日面半径，不加上去会早算几分钟。
  const cosHa =
    Math.cos(rad(90.833)) / (Math.cos(rad(lat)) * Math.cos(decl))
    - Math.tan(rad(lat)) * Math.tan(decl);
  if (cosHa > 1) return null;   // 极夜
  if (cosHa < -1) return null;  // 极昼

  const ha = Math.acos(cosHa);
  const sunriseMin = 720 - 4 * (lon + (ha * 180) / Math.PI) - eqTime;
  const sunsetMin = 720 - 4 * (lon - (ha * 180) / Math.PI) - eqTime;

  const base = Date.UTC(dayUtc.getUTCFullYear(), dayUtc.getUTCMonth(), dayUtc.getUTCDate());
  const sunriseUtc = new Date(base + sunriseMin * 60_000);
  const sunsetUtc = new Date(base + sunsetMin * 60_000);

  return {
    sunriseUtc,
    sunsetUtc,
    daylightHours: Math.round(((sunsetUtc.getTime() - sunriseUtc.getTime()) / 3_600_000) * 10) / 10,
  };
}

/**
 * 一个地方在某个日期是否值得排「看日出」。
 *
 * 两个条件：**天亮得够早**（当地 7 点前）以及 **白昼不是短得没得看**。
 * 纬度高的地方夏天三点多就亮，冬天十点才亮 —— 后者排日出等于让她黑着等。
 */
export function sunriseWorthIt(localSunriseHour: number): boolean {
  return localSunriseHour >= 3 && localSunriseHour <= 7;
}

/* ------------------------------------------------------------------
 * 高纬度通用昼夜 / 白夜 / 极光规则（2026-12-18 第九批单 31）
 *
 * 只按**纬度 + 月份 + 时段 + 天气**判，零单城 if。北欧、冰岛、阿拉斯加、
 * 摩尔曼斯克、漠河这些高纬城市共用同一套规则。
 *
 * 判据（执行规格书 10_journey.md 第二节第 2 项）：
 *  - lat >= 55 && month ∈ [6,7] && slot === 'night' → white_night_twilight
 *  - lat >= 66 && month ∈ [11,12,1] && slot ∈ ['morning','afternoon'] → polar_blue_hour
 *  - lat >= 65 && month ∈ [10,11,12,1,2,3] && slot === 'night' && clear → aurora_eligible
 *
 * 纯室内景点（indoor === true，如冰酒店 / Arktikum）由调用方负责屏蔽
 * aurora 与所有室外雨雪词 —— 本函数只回答「这座城市此刻的纬度/月份条件成不成立」。
 * ------------------------------------------------------------------ */

export type HighLatitudeSlot = 'morning' | 'afternoon' | 'night';

export type HighLatitudeLabel = 'white_night_twilight' | 'polar_blue_hour' | 'aurora_eligible';

export interface HighLatitudeLighting {
  /** 命中的通用标签（可能同时命中多条）。 */
  readonly labels: readonly HighLatitudeLabel[];
  /** 可直接注入生图提示词的英文光影短语（含极光；室内由调用方取 `baseSetting`）。 */
  readonly lightingSetting: string;
  /** 不含极光的英文光影短语（纯室内也可安全使用，但仍建议室内整体不注入天空句）。 */
  readonly baseSetting: string;
  /** 极光短语（未命中时为空串），供调用方决定是否注入。 */
  readonly auroraSetting: string;
  readonly whiteNightTwilight: boolean;
  readonly polarBlueHour: boolean;
  readonly auroraEligible: boolean;
}

export const HIGH_LATITUDE_LIGHTING_HINTS = {
  whiteNightTwilight: 'luminous Nordic summer midnight twilight sky',
  polarBlueHour: 'low-angle Arctic winter blue-hour horizon glow',
  aurora: 'faint shimmering green northern lights ribbon across dark starry Arctic sky',
} as const;

/** 天气文案 / 天气代码 → 是否晴朗。`clear` 与「晴」「晴朗」都认。 */
function isClearWeather(weatherCode: string | undefined): boolean {
  const raw = String(weatherCode ?? '').trim();
  if (!raw) return false;
  if (/^(clear|sunny|fair)$/i.test(raw)) return true;
  return /晴/.test(raw) && !/阴|云|雨|雪|雾|霾|沙|尘/.test(raw);
}

/**
 * 高纬度通用光照规则。纯函数，不读城市表、不写单城特例。
 *
 * @param lat 纬度（北纬正、南纬负；规则按北纬写，南纬不会误触发）
 * @param month 公历月份 1–12
 * @param slot 早/午/夜三档
 * @param weatherCode 天气代码或文案；极光只在晴夜（clear/晴）触发
 */
export function resolveHighLatitudeLighting(
  lat: number,
  month: number,
  slot: HighLatitudeSlot,
  weatherCode?: string,
): HighLatitudeLighting {
  const labels: HighLatitudeLabel[] = [];
  const basePhrases: string[] = [];
  let auroraSetting = '';

  const whiteNightTwilight = lat >= 55 && (month === 6 || month === 7) && slot === 'night';
  if (whiteNightTwilight) {
    labels.push('white_night_twilight');
    basePhrases.push(HIGH_LATITUDE_LIGHTING_HINTS.whiteNightTwilight);
  }

  const polarBlueHour = lat >= 66 && (month === 11 || month === 12 || month === 1)
    && (slot === 'morning' || slot === 'afternoon');
  if (polarBlueHour) {
    labels.push('polar_blue_hour');
    basePhrases.push(HIGH_LATITUDE_LIGHTING_HINTS.polarBlueHour);
  }

  const auroraEligible = lat >= 65 && [10, 11, 12, 1, 2, 3].includes(month)
    && slot === 'night' && isClearWeather(weatherCode);
  if (auroraEligible) {
    labels.push('aurora_eligible');
    auroraSetting = HIGH_LATITUDE_LIGHTING_HINTS.aurora;
  }

  const baseSetting = basePhrases.join(', ');
  const lightingSetting = [baseSetting, auroraSetting].filter(Boolean).join(', ');
  return {
    labels,
    lightingSetting,
    baseSetting,
    auroraSetting,
    whiteNightTwilight,
    polarBlueHour,
    auroraEligible,
  };
}
