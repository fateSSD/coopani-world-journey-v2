#!/usr/bin/env node
/*
 * 从 TourMind 公开个人接口（/skill/toc/*）拉取核心城区真实酒店数据，落成 `data/hotel-facts.json`。
 *
 * ## 2026-12-31 Item 290 加固（修复三重结构性缺陷）
 *
 * 1. `regionsOf()` 强校验候选区域坐标与目标城市核心坐标的直线距离与国家归属，
 *    杜绝岳阳→汨罗、克鲁姆洛夫→摩拉瓦克鲁姆洛夫、伊斯坦布尔→Arnavutköy、瓜纳华托→圣米格尔等跨城错配。
 * 2. 拉店改为目标核心城区坐标 Nearby 模式（`latitude`, `longitude`, `radius_km` 从 3 km 起、
 *    不足再扩至 5 km，并补充中高价档探测），对列表项与详情页双向硬校验经纬度距离、国家码与行政区边界
 *    （对澳门强制拦截广东珠海/拱北；对奈良拦截大阪/京都跨城），杜绝新市政府/机场/高铁远郊偏移。
 * 3. 重写 `pickPerTier()`：废除按低价 `sorted[0]` 抽样捞进远郊廉价店的逻辑，改为核心距离优先、
 *    按价格四分位均衡覆盖 `dingy/budget/view/luxury` 四档并避开 `TIER_BLOCK` 档名冲突。
 *
 * ## 用法
 *
 *   npx tsx tools/fetch-hotel-facts.mjs --refresh kunming,changsha,nara
 *   npx tsx tools/fetch-hotel-facts.mjs --only kunming --date 2027-01-12
 *   npx tsx tools/fetch-hotel-facts.mjs --index-only --only nara
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT = join(ROOT, 'data', 'hotel-facts.json');

const BASE_URL = 'https://api.tourmind.com';
const EARTH_RADIUS_KM = 6371;

/* ---------------------------------------------------------------- 地理与边界守卫 */

const rad = (deg) => (deg * Math.PI) / 180;

function toFiniteNumber(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const a1 = toFiniteNumber(lat1);
  const o1 = toFiniteNumber(lon1);
  const a2 = toFiniteNumber(lat2);
  const o2 = toFiniteNumber(lon2);
  if (a1 === null || o1 === null || a2 === null || o2 === null) return Infinity;
  const dLat = rad(a2 - a1);
  const dLon = rad(o2 - o1);
  const h =
    Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a1)) * Math.cos(rad(a2)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** 显式核心游览/老城锚点（覆盖部分主城中心偏移或微调点位）。 */
const CORE_COORDS = {
  kunming: { lat: 25.0435, lon: 102.7068, label: '昆明五华区', maxKm: 5.5 },
  changsha: { lat: 28.1945, lon: 112.9765, label: '长沙五一广场', maxKm: 5.5 },
  yueyang: { lat: 29.3755, lon: 113.0950, label: '岳阳楼区', maxKm: 5.5 },
  krumlov: { lat: 48.8109, lon: 14.3152, label: 'Cesky Krumlov', maxKm: 5.0 },
  istanbul: { lat: 41.0082, lon: 28.9784, label: 'Istanbul Fatih', maxKm: 5.5 },
  guanajuato: { lat: 21.0190, lon: -101.2574, label: 'Guanajuato Centro', maxKm: 5.0 },
  fuzhou: { lat: 26.0825, lon: 119.2975, label: '福州鼓楼区', maxKm: 5.5 },
  haikou: { lat: 20.0440, lon: 110.3418, label: '海口骑楼老街', maxKm: 5.5 },
  dali: { lat: 25.6948, lon: 100.1627, label: '大理古城', maxKm: 5.0 },
  jinan: { lat: 36.6615, lon: 117.0209, label: '济南趵突泉', maxKm: 5.5 },
  luoyang: { lat: 34.6820, lon: 112.4567, label: '洛阳老城', maxKm: 5.5 },
  aomen: { lat: 22.1937, lon: 113.5416, label: '澳门半岛', maxKm: 5.0 },
  nara: { lat: 34.6851, lon: 135.8048, label: 'Nara City Center', maxKm: 5.0 },
};

/** 城市级跨区/跨城/远郊污染硬拦截表。 */
const CITY_BLOCK_RE = {
  kunming: /呈贡|昆明南站|高铁南站|实力心城|七彩云南第壹城|吴家营/i,
  changsha: /黄花机场|黄花国际|干杉|临空|黄兴镇|长沙机场/i,
  yueyang: /汨罗|湘阴|新墙|荣家湾|临湘|华容|平江/i,
  krumlov: /摩拉瓦|布尔诺|Moravsk|Brno/i,
  istanbul: /Arnavutk|阿尔纳武特|Esenyurt|Beylikd|Basaksehir|Başakşehir|新机场|Istanbul Airport/i,
  guanajuato: /克雷塔罗|Quer[eé]taro|圣米格尔|San Miguel|塞拉亚|Celaya/i,
  fuzhou: /闽侯|冻品|蔬菜批发|南通镇|建新镇|仓山南郊/i,
  haikou: /长流|澄迈|西海岸|新海港|盈滨|长影环球/i,
  dali: /下关|大理站|大理高铁|经开区|洱海公园|满江/i,
  jinan: /龙奥|奥体中心|全运村|高新区|汉峪/i,
  luoyang: /洛龙|龙门高铁|龙门站|伊滨/i,
  aomen: /珠海|拱北|横琴|湾仔|香洲|广东|Zhuhai|Gongbei|Guangdong/i,
  nara: /大阪|京都|Osaka|Kyoto/i,
};

const CLOSED_OR_BAD_RE = /暂停营业|已关闭|停业|装修中|歇业|(大堂|宴会厅|多功能厅|会议厅|餐厅|停车场|前台|售票处|汤泉|水疗|足浴|洗衣)$/;

const TAIWAN_IDS = new Set(['taibei', 'taizhong', 'tainan', 'gaoxiong', 'hualian']);

function expectedCountryCode(city) {
  if (city.id === 'aomen') return 'MO';
  if (city.id === 'xianggang') return 'HK';
  if (TAIWAN_IDS.has(city.id)) return 'TW';
  return city.country;
}

function coreOf(city) {
  const ov = CORE_COORDS[city.id];
  if (ov) return ov;
  return { lat: city.lat, lon: city.lon, label: city.name, maxKm: 5.5 };
}

function isBlockedText(cityId, text) {
  if (!text) return false;
  if (CLOSED_OR_BAD_RE.test(text)) return true;
  const re = CITY_BLOCK_RE[cityId];
  return Boolean(re && re.test(text));
}

function nextOffSeasonTuesday(now = new Date()) {
  // 未来第 10–16 天内的周二（避开当天关房，也避开远期国内小店未开库存）
  const d = new Date(now.getTime() + 10 * 86_400_000);
  const diff = (2 - d.getUTCDay() + 7) % 7; // 2 = Tuesday
  d.setUTCDate(d.getUTCDate() + diff);
  const out = new Date(d.getTime() + 86_400_000);
  const iso = (x) => x.toISOString().slice(0, 10);
  return { checkIn: iso(d), checkOut: iso(out) };
}

/* ---------------------------------------------------------------- 上游调用 */

async function postJson(path, body, timeout = 45000) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 200)}`);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Invalid JSON ${path}: ${text.slice(0, 200)}`);
  }
  return parsed;
}

async function retry(fn, times = 3) {
  let last;
  for (let i = 0; i < times; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw last;
}

/* ---------------------------------------------------------------- 设施与周边提取 */

const FLAGS = [
  ['pool', /swimming pool|indoor pool|outdoor pool|游泳池|泳池/i, '泳池'],
  ['onsen', /hot spring|温泉|onsen/i, '温泉'],
  ['spa', /\bspa\b|massage|sauna|steam room|温泉浴|桑拿/i, '桑拿/SPA'],
  ['gym', /fitness|health club|gym|健身房/i, '健身房'],
  ['restaurant', /restaurant|餐厅|breakfast|早餐/i, '餐厅'],
  ['bar', /\bbar\b|lounge|酒吧/i, '酒吧'],
  ['parking', /parking|停车/i, '停车场'],
  ['shuttle', /shuttle|airport|接送|机场/i, '接送'],
  ['laundry', /laundry|dry cleaning|洗衣/i, '洗衣'],
  ['front24', /24-hour front desk|24小时前台/i, '24小时前台'],
  ['luggage', /luggage|porter|bellhop|行李/i, '行李寄存'],
  ['elevator', /elevator|lift|电梯/i, '电梯'],
  ['ac', /air condition|空调/i, '空调'],
  ['wifi', /\bwi-?fi\b|wireless|上网|网络/i, 'WiFi'],
  ['meeting', /meeting|banquet|conference|会议室/i, '会议室'],
  ['nosmoke', /smoke-free|non-smoking|无烟|禁烟/i, '无烟'],
  ['pet', /pet friendly|pets allowed|宠物/i, '可带宠物'],
];

function flagsOf(hotel) {
  const names = [
    ...(hotel.amenities_hotel ?? []),
    ...(hotel.amenities_room ?? []),
    ...(hotel.amenities ?? []),
  ].map((x) => String(typeof x === 'string' ? x : x?.name ?? ''));

  const positive = names.filter((n) => n && !/–\s*no$/i.test(n) && !/^no\s/i.test(n));
  const blob = positive.join(' | ');
  const out = [];
  for (const [key, re, label] of FLAGS) if (re.test(blob)) out.push({ key, label });
  return out;
}

function aroundOf(hotel) {
  const raw = String(hotel.descriptions?.Attractions ?? '');
  if (!raw) return [];
  const out = [];
  const seen = new Set();
  for (const piece of raw.split(/<br\s*\/?>|\n/i)) {
    const clean = piece.replace(/<[^>]+>/g, ' ').trim();
    const m = /^(.+?)\s*[-–—]\s*([\d.]+)\s*km/i.exec(clean);
    if (!m) continue;
    const name = m[1].trim();
    const km = Math.round(Number(m[2]) * 10) / 10;
    if (!name || !Number.isFinite(km) || km < 0 || seen.has(name)) continue;
    seen.add(name);
    out.push({ n: name, km });
  }
  out.sort((a, b) => a.km - b.km);
  return out.slice(0, 10);
}

function shrink(hotel, listItem) {
  const fs = flagsOf(hotel);
  return {
    id: String(hotel.hotel_id ?? listItem?.hotel_id ?? ''),
    name: String(hotel.name_cn || hotel.name || listItem?.hotel_name_cn || listItem?.hotel_name || '').trim(),
    star: Number(hotel.star_rating ?? listItem?.star_rating ?? 0) || 0,
    price: Number(listItem?.min_price ?? 0) || 0,
    addr: String(hotel.address_cn || hotel.address || listItem?.address_cn || listItem?.address || '').trim(),
    flags: fs.map((f) => f.key),
    amen: fs.map((f) => f.label),
    around: aroundOf(hotel),
  };
}

/* ---------------------------------------------------------------- 分档与核心距离优选 */

const PER_TIER = 3;

const TIER_BLOCK_LOCAL = {
  luxury: [
    '宾馆', '招待所', '旅馆', '旅社', '旅店', '公寓', '招待', '小院', '农家',
    'OYO', '7天', '七天', '如家', '汉庭', '布丁', '城市便捷', '99优选', '格林豪泰',
    '尚客优', '派酒店', '轻住', '速8', '莫泰', '锦江之星', '宜必思', '青旅', '青年旅舍',
  ],
  view: [
    '宾馆', '招待所', '旅社', '旅馆', '公寓', '农家', '快捷', '连锁', '青年旅舍',
    'OYO', '7天', '七天', '如家', '汉庭', '布丁', '城市便捷', '99优选', '格林豪泰',
    '尚客优', '派酒店', '轻住', '速8', '莫泰', '锦江之星', '宜必思',
  ],
  dingy: ['国际', '大酒店', '五星', '豪华', '山庄', '度假', '精品', '客栈', '民宿', '庄园'],
  budget: ['五星', '豪华', '国际', '大酒店', '总统', '行政', '度假', '山庄', '庄园', '精品', '温泉'],
};

function stemOf(name) {
  return String(name || '')
    .replace(/[（(][^）)]*[)）]/g, '')
    .replace(/\s*[-—·]\s*[^-—·]*$/, '')
    .replace(/(大堂|宴会厅|多功能厅|会议厅|餐厅|停车场|前台|售票处|汤泉|水疗|足浴|洗衣)$/g, '')
    .trim();
}

function tierCompatible(name, price, tier) {
  const stem = stemOf(name);
  if (TIER_BLOCK_LOCAL[tier].some((w) => stem.includes(w))) return false;
  if (tier === 'luxury' && !(price >= 300)) return false;
  return true;
}

/**
 * 废除按低价 `sorted[0]` 抽样捞进远郊廉价店的旧逻辑。
 * 在已通过核心距离过滤的候选池内，按价格四分位分 4 档（与 `hotel-facts.ts` 一致），
 * 每档优先挑：1) 不触发该档 `TIER_BLOCK` 冲突；2) 距城市核心最近（`distance_km` 最小）。
 */
export function pickPerTier(list, maxKm = 5.5) {
  const valid = list.filter((h) => {
    const p = toFiniteNumber(h.min_price) ?? 0;
    const d = toFiniteNumber(h.distance_km);
    const name = String(h.hotel_name_cn || h.hotel_name || '').trim();
    return Boolean(name) && p > 0 && (d === null || d <= maxKm);
  });
  if (!valid.length) return [];

  const prices = valid.map((h) => Number(h.min_price)).sort((a, b) => a - b);
  const q = (p) => prices[Math.min(Math.floor(prices.length * p), prices.length - 1)];
  const q25 = q(0.25);
  const q50 = q(0.5);
  const q75 = q(0.75);

  const buckets = { dingy: [], budget: [], view: [], luxury: [] };
  for (const h of valid) {
    const p = Number(h.min_price);
    if (p <= q25) buckets.dingy.push(h);
    else if (p <= q50) buckets.budget.push(h);
    else if (p <= q75) buckets.view.push(h);
    else buckets.luxury.push(h);
  }

  const chosen = [];
  const seen = new Set();
  for (const tier of ['dingy', 'budget', 'view', 'luxury']) {
    const bucket = buckets[tier];
    const rank = (a, b) => {
      const na = String(a.hotel_name_cn || a.hotel_name || '');
      const nb = String(b.hotel_name_cn || b.hotel_name || '');
      const ca = tierCompatible(na, Number(a.min_price), tier) ? 0 : 1;
      const cb = tierCompatible(nb, Number(b.min_price), tier) ? 0 : 1;
      if (ca !== cb) return ca - cb;
      const da = toFiniteNumber(a.distance_km) ?? 99;
      const db = toFiniteNumber(b.distance_km) ?? 99;
      if (Math.abs(da - db) > 0.25) return da - db;
      // 距离相近时：高端档偏好略高价/高星，低端档偏好有星级
      return tier === 'luxury' || tier === 'view'
        ? Number(b.min_price) - Number(a.min_price)
        : da - db;
    };
    const sorted = [...bucket].sort(rank);
    let took = 0;
    for (const h of sorted) {
      const id = String(h.hotel_id);
      if (seen.has(id)) continue;
      seen.add(id);
      chosen.push(h);
      took++;
      if (took >= PER_TIER) break;
    }
  }
  return chosen;
}

/* ---------------------------------------------------------------- 区域校验与核心周边搜索 */

export async function regionsOf(city, core = coreOf(city)) {
  const res = await retry(() => postJson('/skill/toc/search_location', { keyword: city.name }, 45000));
  const regions = res?.data?.regions ?? [];
  const wantCC = expectedCountryCode(city);

  const scored = [];
  for (const r of regions) {
    const rLat = toFiniteNumber(r.latitude);
    const rLon = toFiniteNumber(r.longitude);
    if (rLat === null || rLon === null) continue;
    const distKm = haversineKm(core.lat, core.lon, rLat, rLon);
    // 硬过滤：无有效坐标或直线距离超过 25 km 的同名/下辖县/错城区域直接剔除
    if (!Number.isFinite(distKm) || distKm > 25) continue;
    const countryStr = String(r.country ?? '');
    if (wantCC === 'MO' && countryStr && !/macao|macau|澳门/i.test(countryStr + String(r.full_name_cn ?? ''))) continue;
    if (wantCC === 'CN' && countryStr && !/china|中国/i.test(countryStr)) continue;
    if (wantCC !== 'CN' && wantCC !== 'MO' && wantCC !== 'HK' && wantCC !== 'TW' && /^china$/i.test(countryStr)) continue;
    const fullName = String(r.full_name_cn || r.name_cn || r.name || '');
    if (isBlockedText(city.id, fullName)) continue;

    let n = 0;
    if (r.name_cn === city.name) n += 100;
    else if (String(r.name_cn ?? '').includes(city.name)) n += 40;
    if (r.region_type === 'City' || r.region_type === 'Neighborhood') n += 20;
    if (Number.isFinite(distKm)) n += Math.max(0, 30 - distKm);
    scored.push({
      regionId: String(r.region_id),
      regionName: fullName,
      distKm: Number.isFinite(distKm) ? Math.round(distKm * 10) / 10 : null,
      score: n,
    });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 3);
}

async function searchNearbyProbe(city, core, dates, radiusKm, extra = {}) {
  const res = await retry(() => postJson('/skill/toc/search_hotels', {
    latitude: core.lat,
    longitude: core.lon,
    radius_km: radiusKm,
    location_name: core.label,
    check_in_date: dates.checkIn,
    check_out_date: dates.checkOut,
    adults: 1,
    room_count: 1,
    ...extra,
  }, 60000));
  if (!res?.ok) return [];
  return res?.data?.hotels ?? [];
}

function filterListHotel(city, core, h) {
  const name = String(h.hotel_name_cn || h.hotel_name || '').trim();
  const addr = String(h.address_cn || h.address || '').trim();
  if (!name || name.length > 50) return false;
  if (isBlockedText(city.id, `${name} ${addr}`)) return false;
  const dist = toFiniteNumber(h.distance_km);
  if (dist !== null && dist > core.maxKm) return false;
  const lat = toFiniteNumber(h.latitude);
  const lon = toFiniteNumber(h.longitude);
  if (lat !== null && lon !== null) {
    const km = haversineKm(core.lat, core.lon, lat, lon);
    if (!Number.isFinite(km) || km > core.maxKm) return false;
  } else if (dist === null) {
    return false;
  }
  return true;
}

async function hotelsOfCore(city, core, dates) {
  const byId = new Map();
  const merge = (arr) => {
    for (const h of arr) {
      if (!filterListHotel(city, core, h)) continue;
      const id = String(h.hotel_id);
      if (!byId.has(id)) byId.set(id, h);
    }
  };

  // 1) 从 3 km 核心圈起步
  merge(await searchNearbyProbe(city, core, dates, 3));
  // 2) 不足 12 家再扩至 5 km
  if (byId.size < 12) {
    merge(await searchNearbyProbe(city, core, dates, 5));
  }
  // 3) 若缺少中高价档（>= 320 元不足 4 家），补一轮核心区高档探测，避免 view/luxury 空缺
  const highCount = [...byId.values()].filter((h) => Number(h.min_price ?? 0) >= 320).length;
  if (highCount < 4) {
    merge(await searchNearbyProbe(city, core, dates, 3, { lowest_price: 320 }));
    const highCount2 = [...byId.values()].filter((h) => Number(h.min_price ?? 0) >= 320).length;
    if (highCount2 < 4) {
      merge(await searchNearbyProbe(city, core, dates, 5, { lowest_price: 320 }));
    }
  }
  // 4) 若缺少经济档（<= 220 元不足 3 家），补一轮核心区低价探测，避免 dingy/budget 空缺
  const lowCount = [...byId.values()].filter((h) => Number(h.min_price ?? 0) > 0 && Number(h.min_price ?? 0) <= 220).length;
  if (lowCount < 3 && city.country === 'CN') {
    merge(await searchNearbyProbe(city, core, dates, 3, { highest_price: 220 }));
  }

  return [...byId.values()].sort((a, b) => Number(a.distance_km ?? 99) - Number(b.distance_km ?? 99));
}

function verifyDetailHotel(city, core, h) {
  const wantCC = expectedCountryCode(city);
  const cc = String(h.country_code ?? '').toUpperCase();
  if (cc && wantCC && cc !== wantCC) {
    return { ok: false, why: `国家码不符(${cc} != ${wantCC})` };
  }
  const lat = toFiniteNumber(h.latitude);
  const lon = toFiniteNumber(h.longitude);
  if (lat === null || lon === null) {
    return { ok: false, why: '详情缺少有效经纬度坐标' };
  }
  const km = haversineKm(core.lat, core.lon, lat, lon);
  if (!Number.isFinite(km) || km > core.maxKm) {
    return { ok: false, why: `超距(${Number.isFinite(km) ? km.toFixed(2) : 'NaN'}km > ${core.maxKm}km)` };
  }
  const blob = [
    h.name_cn, h.name, h.address_cn, h.address, h.region_name_long_cn, h.region_name_long,
  ].filter(Boolean).join(' ');
  if (isBlockedText(city.id, blob)) {
    return { ok: false, why: `命中跨区/污染拦截(${blob.slice(0, 60)})` };
  }
  return { ok: true, km: Number.isFinite(km) ? Math.round(km * 100) / 100 : null };
}

/* ---------------------------------------------------------------- 并发池 */

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      try {
        out[i] = await fn(items[i], i);
      } catch (e) {
        out[i] = { error: e.message };
      }
    }
  });
  await Promise.all(workers);
  return out;
}

/* ---------------------------------------------------------------- 主流程 */

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true) : undefined;
  };
  const only = flag('only') ? String(flag('only')).split(',').map((s) => s.trim()).filter(Boolean) : null;
  const indexOnly = flag('index-only') === true;
  const refresh = flag('refresh') ? String(flag('refresh')).split(',').map((s) => s.trim()).filter(Boolean) : [];
  const CONC = Number(flag('concurrency') ?? 4);
  const customDate = flag('date');
  const dates = customDate
    ? {
      checkIn: String(customDate),
      checkOut: new Date(new Date(`${customDate}T00:00:00Z`).getTime() + 86_400_000).toISOString().slice(0, 10),
    }
    : nextOffSeasonTuesday();

  if (!existsSync(dirname(OUT))) mkdirSync(dirname(OUT), { recursive: true });
  const db = existsSync(OUT)
    ? JSON.parse(readFileSync(OUT, 'utf8'))
    : { version: 1, fetchedAt: null, cities: {} };

  const { CITIES } = await import('../src/geo/cities.ts').catch(() => {
    console.error('需要 tsx：npx tsx tools/fetch-hotel-facts.mjs');
    process.exit(1);
  });

  let targets = CITIES.filter((c) => !only || only.includes(c.id));
  if (refresh.length) targets = CITIES.filter((c) => refresh.includes(c.id));

  const needIndex = targets.filter((c) => {
    const cur = db.cities[c.id];
    return !cur || !cur.pool?.length || refresh.includes(c.id);
  });

  console.log(`入住窗口 ${dates.checkIn}→${dates.checkOut}（1成人1间 CNY）｜目标 ${targets.length} 城，需建索引 ${needIndex.length} 城`);

  const indexed = await pool(needIndex, CONC, async (city) => {
    const core = coreOf(city);
    const regions = await regionsOf(city, core).catch(() => []);
    const region = regions[0] ?? {
      regionId: `nearby:${core.lat.toFixed(4)},${core.lon.toFixed(4)}`,
      regionName: core.label,
    };

    const hotels = await hotelsOfCore(city, core, dates);
    if (!hotels.length) {
      if (refresh.includes(city.id)) delete db.cities[city.id];
      return { id: city.id, ok: false, why: '核心圈内无可订合规房源' };
    }

    const chosen = pickPerTier(hotels, core.maxKm);
    db.cities[city.id] = {
      regionId: region.regionId,
      regionName: region.regionName,
      poolSize: hotels.length,
      pool: hotels.map((h) => ({
        id: String(h.hotel_id),
        name: String(h.hotel_name_cn || h.hotel_name || ''),
        star: Number(h.star_rating ?? 0),
        price: Number(h.min_price ?? 0),
        km: Number.isFinite(Number(h.distance_km)) ? Math.round(Number(h.distance_km) * 100) / 100 : undefined,
      })),
      picked: chosen.map((h) => ({
        id: String(h.hotel_id),
        name: String(h.hotel_name_cn || h.hotel_name || ''),
        star: Number(h.star_rating ?? 0),
        price: Number(h.min_price ?? 0),
        km: Number.isFinite(Number(h.distance_km)) ? Math.round(Number(h.distance_km) * 100) / 100 : undefined,
      })),
      hotels: refresh.includes(city.id) ? [] : (db.cities[city.id]?.hotels ?? []),
    };
    return { id: city.id, ok: true, n: chosen.length, pool: hotels.length, region: region.regionName };
  });

  const failed = indexed.filter((x) => !x?.ok);
  console.log(`索引完成：成功 ${indexed.length - failed.length}，失败 ${failed.length}`);
  for (const r of indexed) {
    if (r?.ok) console.log(`  ✓ ${r.id} (${r.region}): pool=${r.pool}, picked=${r.n}`);
    else console.log(`  × ${r?.id}: ${r?.why || r?.error}`);
  }

  writeFileSync(OUT, JSON.stringify(db, null, 2) + '\n', 'utf8');

  if (!indexOnly) {
    const jobs = [];
    for (const city of targets) {
      const cur = db.cities[city.id];
      if (!cur?.picked?.length) continue;
      const have = new Set((cur.hotels ?? []).map((h) => String(h.id)));
      for (const p of cur.picked) if (!have.has(String(p.id))) jobs.push({ city, item: p });
    }
    console.log(`需要拉详情 ${jobs.length} 家`);

    let done = 0;
    let dropped = 0;
    const t0 = Date.now();
    await pool(jobs, CONC, async (job) => {
      const res = await retry(() => postJson('/skill/toc/get_hotel_detail', { hotel_id: String(job.item.id) }, 60000));
      const h = res?.data?.hotel;
      if (!h) throw new Error('详情为空');
      const core = coreOf(job.city);
      const v = verifyDetailHotel(job.city, core, h);
      if (!v.ok) {
        dropped++;
        console.log(`  [剔除] ${job.city.id} #${job.item.id} ${job.item.name}: ${v.why}`);
        return;
      }
      const rec = shrink(h, {
        hotel_id: job.item.id,
        hotel_name_cn: job.item.name,
        star_rating: job.item.star,
        min_price: job.item.price,
      });
      const entry = db.cities[job.city.id];
      entry.hotels = [...(entry.hotels ?? []).filter((x) => String(x.id) !== String(rec.id)), rec];
      done++;
      if (done % 20 === 0) {
        writeFileSync(OUT, JSON.stringify(db, null, 2) + '\n', 'utf8');
        const rate = done / ((Date.now() - t0) / 1000);
        console.log(`  ${done}/${jobs.length} 剩余约 ${Math.round((jobs.length - done) / Math.max(rate, 0.01))}s`);
      }
    });

    // 清理详情全部被剔除后的空城
    for (const city of targets) {
      if (db.cities[city.id] && !(db.cities[city.id].hotels?.length)) {
        delete db.cities[city.id];
      }
    }

    db.fetchedAt = new Date().toISOString();
    writeFileSync(OUT, JSON.stringify(db, null, 2) + '\n', 'utf8');
    console.log(`详情完成：入库 ${done} 家，拦截剔除 ${dropped} 家`);
  }

  const stat = Object.values(db.cities);
  console.log(
    `完成。城市 ${stat.length}，带酒店数据 ${stat.filter((c) => c.hotels?.length).length}，`
    + `酒店 ${stat.reduce((n, c) => n + (c.hotels?.length ?? 0), 0)} 家`,
  );
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === join(process.argv[1]).toLowerCase();
if (isMain) {
  await main();
}
