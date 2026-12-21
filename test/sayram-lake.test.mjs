/**
 * 单 42：第 267 城「赛里木湖（sailimuhu）」数据与旧伊犁持久化存档迁移。
 *
 * 两件事最容易被漏掉，所以单独钉在这里：
 *   1. 十二张表 + SPOT_LOOK/SPOT_META 要随 CITIES 一起补齐，pets 静态页要重新生成；
 *   2. 老存档里「赛里木湖（博州）（整天）」还留在 planPatches / spotVisits /
 *      duoBridge.preferredSpots / 日记里，读盘与重建必须原样保留，且新日能排剩余伊犁景点。
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { CITIES, cityById, VISTA, spotLook, spotMetaOf } = await import('../src/geo/cities.ts');
const { canTravel } = await import('../src/plan/journey.ts');
const { planDay } = await import('../src/plan/dayplan.ts');
const { rollLodging } = await import('../src/plan/lodging.ts');
const { pickFood } = await import('../src/plan/dayplan.ts');

const origFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('offline'); };
after(() => { globalThis.fetch = origFetch; });

const OLD_SPOT = '赛里木湖（博州）（整天）';
const NOW = new Date('2026-11-05T02:00:00Z');
const ROOTS = ['lanzhou', 'beijing', 'shanghai', 'guangzhou', 'chengdu', 'xian', 'yili'];
const NOT_BREAKFAST = /宴|火锅|水席|啤酒|葡萄酒|威士忌|伏特加|清酒|烧酒|白酒|烤鸭|烤全羊|烤肉|烧鹅|烧腊|叉烧|刺身|生蚝|牛排|steak|猪肘|拼盘|青口锅|干锅|焖锅|地锅|石锅|汤锅|三下锅|一品锅|浑锅|大盘鸡|锅包肉/i;
const BAN_VISTA = ['很美', '令人惊叹', '别具风情', '充满异国情调', '值得一去', '如画'];

function fakeHost(events) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { events.push(e); return { ...e, blobs: [] }; },
    pushDeferred() {}, store: {}, drainPendingEvents: async () => [],
  };
}

function bootStaying(hereId, overrides = {}, cfgOverrides = {}, dir = null) {
  dir = dir ?? mkdtempSync(join(tmpdir(), 'jr-sayram-'));
  const seed = {
    ...initialState('lanzhou'),
    phase: 'staying', hereId,
    stayDateKey: '2026-11-05',
    stayStartedAt: '2026-11-02T00:00:00Z',
    tripStartedAt: '2026-11-01T00:00:00Z',
    decidedOn: '2026-11-05',
    ...overrides,
  };
  new StateStore(dir).save(seed);
  const events = [];
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...cfgOverrides },
    dataDir: dir, botName: '大肥鱼', now: () => NOW,
  });
  return { w, dir, events };
}

/* ------------------------------------------------------------------ */
/* 判据 1：267 城 + 十二张表自洽                                        */
/* ------------------------------------------------------------------ */

test('CITIES.length === 267，赛里木湖坐标/枢纽/价格/地形/原型/气候齐全', () => {
  assert.equal(CITIES.length, 267);
  const c = cityById('sailimuhu');
  assert.ok(c, '找不到赛里木湖');
  assert.equal(c.name, '赛里木湖');
  assert.equal(c.region, '新疆');
  assert.equal(c.country, 'CN');
  assert.equal(c.lat, 44.60);
  assert.equal(c.lon, 81.17);
  assert.equal(c.air, false, '湖边不设机场');
  assert.equal(c.rail, true, '依托博乐/伊宁站接入铁路网');
  assert.equal(c.priceIdx, 1.15);
  assert.deepEqual(c.terrain, { sea: false, mountain: true, lake: true });
  assert.equal(c.archetype, 'mountain');
  assert.equal(c.climate, 'cold');
  assert.ok(c.lore?.includes('净海'));
  assert.ok(c.night, '夜间去处缺失');
  assert.ok(c.festivals.length >= 1);
});

test('环湖景点 ≥6、slots ≥6、无互为子串、无吃食词开头；SPOT_LOOK / SPOT_META 命中', () => {
  const c = cityById('sailimuhu');
  assert.ok(c.spots.length >= 6);
  assert.ok(c.slots.length >= 6);
  for (let i = 0; i < c.spots.length; i++) {
    for (let j = i + 1; j < c.spots.length; j++) {
      assert.equal(
        c.spots[i].includes(c.spots[j]) || c.spots[j].includes(c.spots[i]),
        false,
        `景点互为子串：${c.spots[i]} / ${c.spots[j]}`,
      );
    }
  }
  assert.equal(c.spots.some((s) => /^(一碗|一份|一锅|一顿|一桌|一笼|一客|一串|一个|一块|一根|一壶|一碟|路边摊|早市|街头)/.test(s)), false);
  for (const s of c.spots) {
    assert.ok(spotLook('sailimuhu', s), `缺 SPOT_LOOK：${s}`);
    assert.ok(spotMetaOf('sailimuhu', s), `缺 SPOT_META：${s}`);
  }
});

test('FOODS ≥4 且含早饭安全项；VISTA 20–45 字纯客观、不含本城景点名', () => {
  const c = cityById('sailimuhu');
  assert.ok(c.foods.length >= 4);
  for (const d of ['2027-03-29', '2027-03-30', '2027-03-31']) {
    assert.doesNotMatch(pickFood(c, 0, d), NOT_BREAKFAST, `早饭是硬菜：${pickFood(c, 0, d)}`);
  }
  const v = VISTA.sailimuhu;
  assert.ok(v, '缺 VISTA');
  const n = [...v].length;
  assert.ok(n >= 20 && n <= 45, `VISTA 长度越界：${n}`);
  for (const b of BAN_VISTA) assert.equal(v.includes(b), false, `VISTA 含评价词：${b}`);
  for (const s of c.spots) assert.equal(v.includes(s), false, `VISTA 含本城景点名：${s}`);
});

test('旧伊犁重复景点已清理：yili 仍有 ≥5 景点、slots ≥6', () => {
  const yili = cityById('yili');
  assert.equal(yili.spots.includes(OLD_SPOT), false, '伊犁还留着重复的赛里木湖');
  assert.ok(yili.spots.length >= 5);
  assert.ok(yili.slots.length >= 6);
});

test('city-play 有 2 条夜间去处；hotel-facts 未编造假酒店；pets 两页同步 267 城', () => {
  const play = JSON.parse(readFileSync(new URL('../data/city-play.json', import.meta.url), 'utf8'));
  assert.equal(play.sailimuhu?.length, 2);
  for (const p of play.sailimuhu) assert.ok(p.n?.trim() && p.d?.trim());
  const facts = readFileSync(new URL('../data/hotel-facts.json', import.meta.url), 'utf8');
  assert.equal(facts.includes('sailimuhu') || facts.includes('赛里木湖'), false, '严禁手编酒店');

  const html = readFileSync(new URL('../site/pets.html', import.meta.url), 'utf8');
  const table = JSON.parse(/var CITY = (\{.*?\});/.exec(html)[1]);
  assert.equal(Object.keys(table).length, 267);
  assert.equal(table.sailimuhu, '赛里木湖');
  const cloud = readFileSync(new URL('../cloud/sight-cf/src/pets-page.js', import.meta.url), 'utf8');
  assert.ok(cloud.includes('sailimuhu'), 'cloud pets 页没同步');
});

/* ------------------------------------------------------------------ */
/* 判据 2：7 城可达 + journey_go_to + 完整多日日程                       */
/* ------------------------------------------------------------------ */

test('兰州/北京/上海/广州/成都/西安/伊犁 7 城：canTravel + journey_go_to 均可', async () => {
  const dest = cityById('sailimuhu');
  for (const id of ROOTS) {
    const from = cityById(id);
    assert.equal(canTravel(from, dest), true, `${from.name} 到不了赛里木湖`);
    const { w, dir } = bootStaying(id);
    try {
      await w.start(fakeHost([]));
      const out = await w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '赛里木湖' });
      assert.ok(!out.isError, `${from.name} journey_go_to 失败：${out.text}`);
      assert.equal(w.st.leg?.toId, 'sailimuhu', `${from.name} 的目的地不对`);
    } finally {
      w.stop?.(); rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('赛里木湖完整多日日程：三餐、景点、无子串、SPOT_LOOK 命中、无假酒店', () => {
  const c = cityById('sailimuhu');
  for (let day = 0; day < 3; day++) {
    const plan = planDay({
      city: c, dateKey: `2026-12-${21 + day}`, shape: 'full', dayIndex: day,
      lodging: rollLodging(() => 0.2), weather: null,
    });
    for (const kind of ['breakfast', 'lunch', 'dinner']) {
      assert.ok(plan.beats.some((b) => b.kind === kind), `第 ${day + 1} 天缺 ${kind}`);
    }
    const spots = plan.beats.filter((b) => b.kind === 'activity').map((b) => b.spot).filter(Boolean);
    assert.ok(spots.length >= 2, `第 ${day + 1} 天没排景点`);
    for (const s of new Set(spots)) {
      assert.ok(c.spots.includes(s), `排了不在表里的景点：${s}`);
      assert.ok(spotLook('sailimuhu', s), `景点没命中 SPOT_LOOK：${s}`);
    }
    const hotel = plan.beats.find((b) => b.kind === 'hotel');
    assert.ok(hotel, `第 ${day + 1} 天没排落脚`);
    assert.doesNotMatch(hotel.what, /赛里木湖大饭店|赛湖迎宾馆/, '酒店是编的');
  }
});

/* ------------------------------------------------------------------ */
/* 判据 3：旧伊犁持久化存档迁移保真                                     */
/* ------------------------------------------------------------------ */

test('旧伊犁持久化 planPatches / spotVisits / duoBridge.preferredSpots / 日记：历史零丢失、重建不抛错、新日排剩余景点', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-sayram-migrate-'));
  const diary = join(dir, 'diary', '2026-11.md');
  try {
    const overrides = {
      planPatches: [{ dateKey: '2026-11-05', cityId: 'yili', at: 9.5, what: `上午，${OLD_SPOT}`, spot: OLD_SPOT, kind: 'activity' }],
      spotVisits: [{ dateKey: '2026-11-04', cityId: 'yili', spot: OLD_SPOT }],
      duoBridge: {
        appliedAgreementIds: [], pendingRoutes: [],
        preferredSpots: { yili: { agreementId: 'ag-1', spots: [OLD_SPOT, '那拉提草原'], recordedAtIso: '2026-11-01T00:00:00Z' } },
        receipts: [],
      },
    };
    const { w } = bootStaying('yili', overrides, { spotSchedulingMode: 'auto' }, dir);
    // 补日记：bootStaying 只建了 dataDir，没有 diary 子目录。
    mkdirSync(join(dir, 'diary'), { recursive: true });
    writeFileSync(diary, `---\ndate: 2026-11-04\ncity: 伊犁\ncityId: yili\n---\n今天去了${OLD_SPOT}，湖水很蓝。\n`, 'utf8');

    const events = [];
    await w.start(fakeHost(events)); // 读盘 + 首次 rebuildPlan，必须不抛错

    // 当期（11-05）日程重建成功：三餐齐全，用户当天自己贴的那条补丁照旧生效（不丢当日安排）
    for (const kind of ['breakfast', 'lunch', 'dinner']) assert.ok(w.plan.beats.some((b) => b.kind === kind), `当期日程缺 ${kind}`);
    assert.ok(w.plan.beats.some((b) => b.spot === OLD_SPOT), '当期日程丢了用户当天贴的补丁');

    // 三字段 + 日记全部原样保留
    assert.ok(w.st.spotVisits.some((v) => v.spot === OLD_SPOT), 'spotVisits 丢了旧景点');
    assert.ok(w.st.planPatches.some((p) => p.spot === OLD_SPOT), 'planPatches 丢了旧景点');
    assert.ok(w.st.duoBridge.preferredSpots.yili.spots.includes(OLD_SPOT), 'preferredSpots 丢了旧景点');
    assert.ok(readFileSync(diary, 'utf8').includes(OLD_SPOT), '日记丢了旧景点');

    // 新日 rebuild：零抛错，排的是剩余伊犁景点，不再出现旧景点
    const later = new Date('2026-11-06T02:00:00Z');
    await w.rebuildPlan(later, 'full', 0);
    const acts = w.plan.beats.filter((b) => b.kind === 'activity').map((b) => b.spot).filter(Boolean);
    assert.ok(acts.length >= 2, '新日没排景点');
    assert.equal(acts.some((s) => s.includes('赛里木湖')), false, '新日又排了旧景点');
    assert.ok(cityById('yili').spots.includes(acts[0]), '新日没用伊犁剩余景点');

    // 重建后历史仍在
    assert.ok(w.st.spotVisits.some((v) => v.spot === OLD_SPOT), 'rebuild 后 spotVisits 丢了');
    assert.ok(readFileSync(diary, 'utf8').includes(OLD_SPOT), 'rebuild 后日记丢了');
    w.stop?.();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
