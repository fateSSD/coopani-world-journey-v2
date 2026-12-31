/**
 * 单 16（第六批 P0）：日本 6 城补齐 + 递图参考图大小无限制。
 *
 * 判据 1：CITIES 256 座、日本 10 座、那霸不生成铁路 / 金泽不做出发机场、
 *         6 城的行程与巡礼数据齐备、无 hotel-facts 时按 priceIdx 平滑且不 null。
 * 判据 2：单张 >5MiB、多张合计 >15MiB 的合法图片全进 data URI，
 *         0 张因字节数被丢弃；垃圾文件与不存在的路径仍被安全跳过。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const { CITIES, cityById, VISTA } = await import('../src/geo/cities.ts');
const { usableModesFor, canCrossCityCharter, canTravel } = await import('../src/plan/journey.ts');
const { ferryTo } = await import('../src/geo/cities.ts');
const { pilgrimsOf } = await import('../src/geo/pilgrim.ts');
const { factsFor } = await import('../src/geo/hotel-facts.ts');
const { playSpots } = await import('../src/geo/city-play.ts');
const { rollLodging, withHotel } = await import('../src/plan/lodging.ts');
const { planDay } = await import('../src/plan/dayplan.ts');
const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');

const NEW_IDS = ['fukuoka', 'naha', 'kanazawa', 'hiroshima', 'nagoya', 'sendai'];
const JP_IDS = ['tokyo', 'osaka', 'sapporo', 'kyoto', 'nara', ...NEW_IDS];

function makeWorld(dir, cityId) {
  new StateStore(dir).save(initialState('lanzhou'));
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', memoryDir: join(dir, 'diary') },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date('2026-07-09T03:00:00.000Z'),
  });
  w.st = {
    ...w.st,
    phase: 'staying',
    hereId: cityId,
    stayDateKey: '2026-07-09',
    tripStartedAt: '2026-07-01T00:00:00.000Z',
  };
  return w;
}

/* ---------- 最小 PNG / 合法 JPEG 生成器（不引任何依赖） ---------- */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = (CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)) >>> 0;
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const v = new DataView(out.buffer);
  v.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
function joinBytes(parts) {
  const size = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(size);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
/** 小尺寸 PNG，挂一个巨大的 tEXt 辅助块 —— scalePng 不会重编码小图，字节完整保留。 */
function bigPng(payloadBytes) {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, 8); v.setUint32(4, 8);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = new Uint8Array(8 * (8 * 4 + 1));
  const text = new Uint8Array(payloadBytes);
  text.set(Buffer.from('Comment\0'), 0);
  return joinBytes([
    Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', new Uint8Array(deflateSync(Buffer.from(raw)))),
    chunk('tEXt', text),
    chunk('IEND', new Uint8Array(0)),
  ]);
}
/** 结构合法的 JPEG（SOI + APP0/JFIF + 若干 COM + EOI），sniffImage 认得出且不重编码。 */
function bigJpeg(targetBytes) {
  const parts = [Uint8Array.from([0xff, 0xd8])]; // SOI
  parts.push(Uint8Array.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
    0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ])); // APP0 JFIF
  let left = targetBytes - 20 - 2;
  while (left > 6) {
    const seg = Math.min(left - 4, 65000);
    const body = new Uint8Array(2 + seg); // 2 字节长度字段 + 数据
    new DataView(body.buffer).setUint16(0, seg + 2);
    parts.push(Uint8Array.from([0xff, 0xfe]), body); // COM
    left -= seg + 4;
  }
  parts.push(Uint8Array.from([0xff, 0xd9])); // EOI
  return joinBytes(parts);
}

/* ---------- 判据 1 ---------- */

test('判据 1a：268 城 / 日本 11 城 / 枢纽与枚举对齐 / 跨海交通', () => {
  assert.equal(CITIES.length, 268, '城市总数该是 268');
  const jp = CITIES.filter((c) => c.country === 'JP');
  assert.equal(jp.length, 11, `日本该有 11 座城，实际 ${jp.length}`);
  assert.deepEqual(jp.map((c) => c.id).sort(), [...JP_IDS].sort());

  const naha = cityById('naha');
  const kanazawa = cityById('kanazawa');
  assert.equal(naha.rail, false, '那霸跨城不该生成铁路班次');
  assert.equal(kanazawa.air, false, '金泽不该作为起飞机场');
  assert.equal(cityById('nagoya').archetype, 'metropolis', '名古屋 archetype 应映射到已有枚举');
  assert.equal(naha.climate, 'humid-hot', '那霸 climate 应映射到已有枚举');
  assert.equal(cityById('sendai').climate, 'temperate', '仙台 climate 应映射到已有枚举');

  // 那霸是海岛：任何日本城市到它都不该有铁路方式，也不该跨城包车
  for (const from of CITIES.filter((c) => c.country === 'JP' && c.id !== 'naha')) {
    assert.ok(
      usableModesFor(from, naha).every((m) => m.needs !== 'rail'),
      `${from.id}→naha 不该有铁路班次`,
    );
    assert.equal(canCrossCityCharter(from, naha).ok, false, `${from.id}→naha 不该跨城包车`);
  }
  assert.equal(canTravel(cityById('tokyo'), naha), true, '东京到那霸应能飞/坐船');
  assert.equal(canTravel(kanazawa, cityById('tokyo')), true, '金泽应能陆路到东京');

  // 宫岛 / 严岛神社是渡轮景点，必须登记
  assert.ok(ferryTo('hiroshima', '严岛神社'), '严岛神社应登记渡轮');
});

test('判据 1b：6 城数据齐备、行程正常、巡礼点精确匹配、酒店按 priceIdx 平滑兜底', () => {
  for (const id of NEW_IDS) {
    const c = cityById(id);
    assert.ok(c, `找不到 ${id}`);
    assert.ok(c.spots.length >= 5 && c.foods.length >= 1 && c.shows.length >= 1 && c.festivals.length >= 1,
      `${id} 的景点/美食/演出/节日不齐`);
    assert.ok(c.night && c.lore && VISTA[id], `${id} 的夜生活/背景/视觉锚点不齐`);

    // city-play：每城 2 条，字段与字符规范
    const plays = playSpots(id);
    assert.equal(plays.length, 2, `${id} 该有 2 条夜去处，实际 ${plays.length}`);
    for (const s of plays) {
      assert.ok(s.n?.trim() && s.d?.trim(), `${id} 有空字段`);
      assert.doesNotMatch(s.n + s.d, /[<>《》|]|object Object|undefined|NaN/, `${id} 有解析残留`);
    }

    // 巡礼点必须精确落在 spots 上，描述够长
    const ps = pilgrimsOf(id);
    assert.ok(ps.length >= 1, `${id} 没有巡礼点`);
    for (const p of ps) {
      assert.ok(c.spots.includes(p.spot), `${id} 巡礼点「${p.spot}」不在 spots 里`);
      for (const w of p.works) assert.ok(w.scene.length > 6, `${id} 巡礼描述太短`);
    }

    // planDay：景点、餐食、夜生活都排得出来
    const lodging = rollLodging(() => 0.2, false, c.priceIdx);
    const day = planDay({ city: c, dateKey: '2026-07-09', shape: 'full', lodging, dayIndex: 0 });
    assert.ok(day.beats.some((b) => b.kind === 'activity'), `${id} 没排出景点`);
    assert.ok(day.beats.some((b) => ['breakfast', 'lunch', 'dinner'].includes(b.kind)), `${id} 没排出餐食`);
    assert.ok(day.nightOption, `${id} 没有夜间去处`);

    // nowSummary / uiSnapshot 都不抛错、不返回空壳
    const dir = mkdtempSync(join(tmpdir(), 'japan6-'));
    try {
      const w = makeWorld(dir, id);
      const summary = w.nowSummary();
      assert.equal(typeof summary, 'string');
      assert.ok(summary.trim().length > 0, `${id} 的 nowSummary 是空的`);
      const snap = w.uiSnapshot();
      assert.equal(snap.place.id, id, `${id} 的 uiSnapshot 没认出城市`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // 酒店兜底：无真店数据、不编造、按 priceIdx 平滑估价，不返回 null
    assert.equal(factsFor(id).length, 0, `${id} 不该有编造的 hotel-facts`);
    const base = rollLodging(() => 0.2, false, c.priceIdx, false, true);
    assert.ok(base && Number.isFinite(base.price) && base.price > 0, `${id} 住宿基准价无效`);
    const afterFallback = withHotel(base, factsFor(id), () => 0.2, c.priceIdx, true);
    assert.ok(afterFallback && Number.isFinite(afterFallback.price) && afterFallback.price > 0,
      `${id} 无真店时不该变成 null/无效价`);
    assert.equal(afterFallback.price, base.price, `${id} 无真店时不该改基准价`);
    assert.ok(!afterFallback.name, `${id} 无真店时不该挂出一个酒店名`);
  }
});

/* ---------- 判据 2 ---------- */

test('判据 2：参考图大小无限制（>5MiB 单张、>15MiB 合计），垃圾仍跳过', () => {
  const dir = mkdtempSync(join(tmpdir(), 'japan6-refs-'));
  try {
    const big = join(dir, 'big.png');
    writeFileSync(big, bigPng(5.5 * 1024 * 1024));
    assert.ok(statSync(big).size > 5 * 1024 * 1024, '单张 PNG 没造到 >5MiB');

    const jpegs = ['a.jpg', 'b.jpg', 'c.jpg'].map((n) => join(dir, n));
    for (const f of jpegs) writeFileSync(f, bigJpeg(6 * 1024 * 1024));
    const total = jpegs.reduce((s, f) => s + statSync(f).size, 0);
    assert.ok(total > 15 * 1024 * 1024, `多张合计没到 >15MiB：${total}`);

    const junk = join(dir, 'junk.jpg');
    writeFileSync(junk, Buffer.from('not an image at all'));
    const missing = join(dir, 'missing.jpg');

    const w = makeWorld(dir, 'fukuoka');

    const one = w.loadRefDataUrls([big]);
    assert.equal(one.dropped.length, 0, '单张 >5MiB 不得因体积丢弃');
    assert.equal(one.urls.length, 1);
    assert.ok(one.urls[0].startsWith('data:image/png;base64,'), '大 PNG 该完整进 data URI');

    const many = w.loadRefDataUrls(jpegs);
    assert.equal(many.dropped.length, 0, '合计 >15MiB 不得因体积丢弃');
    assert.equal(many.urls.length, 3);
    assert.ok(many.urls.every((u) => u.startsWith('data:image/jpeg;base64,')));

    const mixed = w.loadRefDataUrls([junk, missing, big]);
    assert.equal(mixed.urls.length, 1, '只有那张大图能用');
    assert.equal(mixed.dropped.length, 2, '垃圾文件 + 不存在路径仍各记一条');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
