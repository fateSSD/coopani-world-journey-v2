/**
 * 跨城包车（鱼鱼出行 × 大肥鱼环游世界）全链路专项回归测试。
 *
 * 覆盖待办清单与关键边界：
 * 1. `CROSS_CITY_FARE_MAX` (50_000) 与 `FARE_MAX` (20_000) 差异化校验及字段白名单；
 * 2. `parseLive` 跨城包车字段解析与校验；
 * 3. `canCrossCityCharter` 跨海/同岛判别 & `estimateRoadKm`（高德 mocked fetch + 1.25x 估算兜底 + 缓存）；
 * 4. `journey_go_to(mode="跨城包车")` 引导鱼鱼出行、不建内置行程、不扣内置路费、跨海/`tomorrow`/在途互锁；
 * 5. `ride-live.json` → `traveling`（`fare: 0`, `crossCityCharter: true`, 不建 `st.car`）→ `ride-pending` 到站切城、单次计费、`life-spend`、`journey-public.json`、`uiSnapshot`；
 * 6. 高倍速单 tick 快进直结（`handleSettledCrossCityCharters` 合成并完成到站切城）；
 * 7. 防瞬移：人已乘常规交通去 C 城或持不同 `externalRideId` 时不因滞后 `ride-pending` 瞬移；
 * 8. 超时兜底：`worldArriveAt + 30m` 兜底到站，且不额外收取内置路费；
 * 9. 冷重启持久化：`StateStore.load()` 完整保留 `fare: 0`、`crossCityCharter`、`externalRideId` 及 `rideApplied` 跨城字段；
 * 10. `charterNow()` 忽略跨城单（不污染市内日程）及 `rideParagraph()` 单段渲染防重复前缀/防重复车费。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  BRIDGE_SCHEMA, CROSS_CITY_FARE_MAX, FARE_MAX, PENDING_DIR, PUBLIC_FILE, LIVE_FILE,
  parseLive, rideParagraph, settle, validateRide,
} from '../src/bridge.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { cityById } from '../src/geo/cities.ts';
import { clearRoadKmCache, estimateRoadKm } from '../src/geo/amap.ts';
import { distanceKm } from '../src/geo/distance.ts';
import { canCrossCityCharter } from '../src/plan/journey.ts';
import { initialState, StateStore } from '../src/state.ts';
import { JourneyWorld } from '../src/world.ts';

function fakeHost(events = []) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { events.push(e); return { ...e, blobs: [] }; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

function makeTmpDir() {
  return mkdtempSync(join(tmpdir(), 'jr-cc-'));
}

function writeJson(path, obj) {
  writeFileSync(path, JSON.stringify(obj, null, 2), 'utf8');
}

async function bootWorld(dir, stOver = {}, clockRef = { iso: '2026-12-10T02:00:00.000Z' }, cfgOver = {}) {
  const base = initialState('chengdu');
  new StateStore(dir).save({
    ...base,
    phase: 'staying',
    hereId: 'chengdu',
    tripStartedAt: '2026-12-08T00:00:00.000Z',
    stayStartedAt: '2026-12-09T00:00:00.000Z',
    stayDateKey: '2026-12-10',
    ...stOver,
  });
  const events = [];
  const world = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      departMode: 'auto',
      enabled: true,
      homeCity: '兰州',
      moneyEnabled: true,
      payFromLife: true,
      budget: 8000,
      amapKey: '',
      hubUrl: '',
      sightUrl: '',
      ...cfgOver,
    },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date(clockRef.iso),
  });
  await world.start(fakeHost(events));
  return { world, events };
}

test('1. validateRide 与 parseLive 区分普通单 20000 上限与跨城单 50000 上限', () => {
  const ctx = {
    tripStartedAt: '2026-12-01T00:00:00.000Z',
    worldNow: Date.parse('2026-12-10T06:00:00.000Z'),
    cityExists: (id) => id === 'chengdu' || id === 'chongqing',
    tzOf: () => 'Asia/Shanghai',
  };
  const wrap = (value) => ({
    id: value.id,
    path: `x/${value.id}.json`,
    mtimeMs: Date.parse('2026-12-10T06:00:00.000Z'),
    broken: false,
    value,
  });

  // 普通单 > FARE_MAX 被拒
  const normalOver = validateRide(wrap({
    schema: BRIDGE_SCHEMA,
    id: 'n-over',
    at: '2026-12-10T05:00:00.000Z',
    cityId: 'chengdu',
    fare: FARE_MAX + 1,
    kind: 'normal',
    note: '超额打车',
  }), ctx);
  assert.equal(normalOver.ok, false);

  // 普通单携带未知字段时按 7 字段白名单剥离，不透传 crossCity 字段
  const normalOk = validateRide(wrap({
    schema: BRIDGE_SCHEMA,
    id: 'n-ok',
    at: '2026-12-10T05:00:00.000Z',
    cityId: 'chengdu',
    fare: 88,
    kind: 'normal',
    note: '正常打车',
    fromCityId: 'chengdu',
    toCityId: 'chongqing',
  }), ctx);
  assert.equal(normalOk.ok, true);
  assert.equal('toCityId' in normalOk.rec, false);

  // 跨城单 45000 放行，50001 拒绝
  const ccOk = validateRide(wrap({
    schema: BRIDGE_SCHEMA,
    id: 'cc-45k',
    at: '2026-12-10T05:00:00.000Z',
    cityId: 'chengdu',
    fare: 45_000,
    kind: 'special',
    crossCity: true,
    fromCityId: 'chengdu',
    toCityId: 'chongqing',
    distanceKm: 308,
    note: '成都跨城包车到重庆',
  }), ctx);
  assert.equal(ccOk.ok, true);
  assert.equal(ccOk.rec.crossCity, true);
  assert.equal(ccOk.rec.fromCityId, 'chengdu');
  assert.equal(ccOk.rec.toCityId, 'chongqing');
  assert.equal(ccOk.rec.distanceKm, 308);

  const ccOver = validateRide(wrap({
    schema: BRIDGE_SCHEMA,
    id: 'cc-over',
    at: '2026-12-10T05:00:00.000Z',
    cityId: 'chengdu',
    fare: CROSS_CITY_FARE_MAX + 1,
    kind: 'special',
    crossCity: true,
    fromCityId: 'chengdu',
    toCityId: 'chongqing',
    distanceKm: 308,
    note: '超上限',
  }), ctx);
  assert.equal(ccOver.ok, false);

  // parseLive 解析跨城字段
  const nowMs = Date.parse('2026-12-10T03:00:00.000Z');
  const live = parseLive({
    schema: BRIDGE_SCHEMA,
    active: true,
    id: 'live-cc-1',
    service: 'charter',
    status: 'in_trip',
    crossCity: true,
    fromCityId: 'chengdu',
    toCityId: 'chongqing',
    distanceKm: 308,
    hours: 4,
    fare: 45_000,
    worldStartedAt: '2026-12-10T02:00:00.000Z',
    worldArriveAt: '2026-12-10T06:00:00.000Z',
    expiresAt: '2026-12-10T07:00:00.000Z',
  }, nowMs);
  assert.ok(live);
  assert.equal(live.crossCity, true);
  assert.equal(live.fromCityId, 'chengdu');
  assert.equal(live.toCityId, 'chongqing');
  assert.equal(live.distanceKm, 308);
  assert.equal(live.hours, 4);
  assert.equal(live.fare, 45_000);
});

test('2. 跨海拦截与公路里程估算（高德驾车 API + 直线 × 1.25 兜底 + 缓存）', async () => {
  clearRoadKmCache();
  const chengdu = cityById('chengdu');
  const chongqing = cityById('chongqing');
  const guangzhou = cityById('guangzhou');
  const haikou = cityById('haikou');
  const sanya = cityById('sanya');

  assert.equal(canCrossCityCharter(chengdu, chongqing).ok, true);
  assert.equal(canCrossCityCharter(guangzhou, haikou).ok, false);
  assert.equal(canCrossCityCharter(haikou, sanya).ok, true);

  // 无 key 兜底直线 × 1.25
  const est = await estimateRoadKm(chengdu, chongqing, '');
  assert.equal(est.source, 'estimate');
  assert.equal(est.km, Math.max(1, Math.round(distanceKm(chengdu, chongqing) * 1.25)));

  // 有 key 命中高德驾车距离并缓存
  clearRoadKmCache();
  let fetchCalls = 0;
  const fakeFetch = async () => {
    fetchCalls += 1;
    return {
      ok: true,
      async json() {
        return {
          status: '1',
          route: { paths: [{ distance: '308400' }] },
        };
      },
    };
  };
  const r1 = await estimateRoadKm(chengdu, chongqing, 'test-amap-key', fakeFetch);
  const r2 = await estimateRoadKm(chengdu, chongqing, 'test-amap-key', fakeFetch);
  assert.equal(r1.source, 'amap');
  assert.equal(r1.km, 308);
  assert.equal(r2.km, 308);
  assert.equal(fetchCalls, 1, '同起终点+key应命中内存缓存');
  clearRoadKmCache();
});

test('3. journey_go_to(mode="跨城包车") 引导鱼鱼出行，不建内置 leg、不扣内置路费且跨海/在途拦截', async () => {
  const dir = makeTmpDir();
  const clock = { iso: '2026-12-10T02:00:00.000Z' };
  const { world } = await bootWorld(dir, {}, clock);
  try {
    const goTo = world.tools().find((t) => t.name === 'journey_go_to').handler;

    const okRes = await goTo({ city: '重庆', mode: '跨城包车' });
    assert.equal(okRes.isError, undefined, okRes.text);
    assert.match(okRes.text, /toCityId="chongqing"/);
    assert.match(okRes.text, /distanceKm=/);
    assert.match(okRes.text, /ride_quote/);
    assert.match(okRes.text, /ride_confirm/);
    assert.equal(world.st.phase, 'staying');
    assert.equal(world.st.leg, null);
    assert.equal(world.st.spent, 0);

    const tomRes = await goTo({ city: '重庆', mode: '跨城包车', when: 'tomorrow' });
    assert.equal(tomRes.isError, true);

    const seaRes = await goTo({ city: '海口', mode: '跨城包车' });
    assert.equal(seaRes.isError, true);
    assert.equal(world.st.phase, 'staying');
  } finally {
    world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('4. 完整跨城包车生命周期：ride-live 切在途 → ride-pending 到站切城、单次入账与快照校验', async () => {
  const dir = makeTmpDir();
  writeJson(join(dir, 'life-state.json'), { cash: 10000 });
  writeJson(join(dir, 'life-public.json'), { schema: 2, updatedAt: new Date().toISOString(), certs: ['驾照'] });
  const clock = { iso: '2026-12-10T02:00:00.000Z' };
  const { world, events } = await bootWorld(dir, {}, clock);
  try {
    // 写入 ride-live.json，模拟鱼鱼出行已确认发车（成都 → 重庆，4 小时）
    writeJson(join(dir, LIVE_FILE), {
      schema: BRIDGE_SCHEMA,
      active: true,
      id: 'cc-trip-001',
      service: 'charter',
      status: 'in_trip',
      crossCity: true,
      fromCityId: 'chengdu',
      toCityId: 'chongqing',
      distanceKm: 308,
      hours: 4,
      worldStartedAt: '2026-12-10T02:00:00.000Z',
      worldArriveAt: '2026-12-10T06:00:00.000Z',
      expiresAt: '2026-12-10T10:00:00.000Z',
    });

    clock.iso = '2026-12-10T02:05:00.000Z';
    await world.tick();

    assert.equal(world.st.phase, 'traveling');
    assert.equal(world.st.leg?.modeId, 'car');
    assert.equal(world.st.leg?.seatId, 'cross-city-charter');
    assert.equal(world.st.leg?.seat, '跨城包车');
    assert.equal(world.st.leg?.fare, 0);
    assert.equal(world.st.leg?.crossCityCharter, true);
    assert.equal(world.st.leg?.externalRideId, 'cc-trip-001');
    assert.equal(world.st.car, null, '跨城包车不得伪造自有租车 st.car');
    assert.equal(world.st.spent, 0, '出发阶段不得预扣内置车费');

    const pub = JSON.parse(readFileSync(join(dir, PUBLIC_FILE), 'utf8'));
    assert.equal(pub.leg?.modeId, 'charter');
    const snap = world.uiSnapshot();
    assert.equal(snap.leg?.mode, '跨城包车');

    // 在途互锁：同目的地不可改签内置交通；另点他城不掉头仅记入心愿
    const goTo = world.tools().find((t) => t.name === 'journey_go_to').handler;
    const rebookRes = await goTo({ city: '重庆', mode: '高铁' });
    assert.equal(rebookRes.isError, true);
    assert.equal(world.st.leg?.crossCityCharter, true);
    const wishRes = await goTo({ city: '西安', mode: '高铁' });
    assert.equal(wishRes.isError, undefined);
    assert.equal(world.st.leg?.toId, 'chongqing');
    assert.equal(world.st.wishes.includes('xian'), true);

    // 2 小时后尚未到站，也无 ride-pending：继续在途
    clock.iso = '2026-12-10T04:00:00.000Z';
    await world.tick();
    assert.equal(world.st.phase, 'traveling');

    // 4 小时后鱼鱼出行落盘 ride-pending 并清掉 ride-live
    clock.iso = '2026-12-10T06:01:00.000Z';
    rmSync(join(dir, LIVE_FILE), { force: true });
    mkdirSync(join(dir, PENDING_DIR), { recursive: true });
    writeJson(join(dir, PENDING_DIR, 'cc-trip-001.json'), {
      schema: BRIDGE_SCHEMA,
      id: 'cc-trip-001',
      at: '2026-12-10T06:00:00.000Z',
      cityId: 'chengdu',
      fare: 1540,
      kind: 'special',
      crossCity: true,
      fromCityId: 'chengdu',
      toCityId: 'chongqing',
      distanceKm: 308,
      note: '从成都跨城包车到重庆，共 308 公里。',
    });

    await world.tick();

    assert.equal(world.st.phase, 'staying');
    assert.equal(world.st.hereId, 'chongqing');
    assert.equal(world.st.leg, null);
    assert.equal(world.st.car, null);
    assert.equal(world.st.spent, 1540, '仅按实结车费记一笔，绝不叠扣内置交通费');
    assert.ok(events.some((e) => e.type === 'journey.arrive' && /重庆/.test(e.text)));

    const spendDir = join(dir, 'life-spend');
    const tickets = readdirSync(spendDir).filter((f) => f.endsWith('.json'));
    assert.equal(tickets.length, 1);
    assert.equal(JSON.parse(readFileSync(join(spendDir, tickets[0]), 'utf8')).amount, 1540);

    // 再次 tick 幂等，不重复扣费
    clock.iso = '2026-12-10T06:02:00.000Z';
    await world.tick();
    assert.equal(world.st.spent, 1540);
  } finally {
    world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. 高倍速单 tick 快进：未及监听 ride-live 直接收到 ride-pending 仍完成切城与记账', async () => {
  const dir = makeTmpDir();
  const clock = { iso: '2026-12-10T02:00:00.000Z' };
  const { world } = await bootWorld(dir, {}, clock);
  try {
    mkdirSync(join(dir, PENDING_DIR), { recursive: true });
    writeJson(join(dir, PENDING_DIR, 'cc-fast-01.json'), {
      schema: BRIDGE_SCHEMA,
      id: 'cc-fast-01',
      at: '2026-12-10T06:00:00.000Z',
      cityId: 'chengdu',
      fare: 1540,
      kind: 'special',
      crossCity: true,
      fromCityId: 'chengdu',
      toCityId: 'chongqing',
      distanceKm: 308,
      note: '高倍速快进跨城包车：成都 → 重庆。',
    });

    clock.iso = '2026-12-10T06:05:00.000Z';
    await world.tick();

    assert.equal(world.st.phase, 'staying');
    assert.equal(world.st.hereId, 'chongqing');
    assert.equal(world.st.leg, null);
    assert.equal(world.st.spent, 1540);
  } finally {
    world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('6. 防瞬移保护：用户已改道他城 C 时，旧跨城 ride-pending 只入账不瞬移回 B 城', async () => {
  const dir = makeTmpDir();
  const clock = { iso: '2026-12-10T02:00:00.000Z' };
  const { world } = await bootWorld(dir, { hereId: 'xian', phase: 'staying' }, clock);
  try {
    mkdirSync(join(dir, PENDING_DIR), { recursive: true });
    writeJson(join(dir, PENDING_DIR, 'cc-stale-01.json'), {
      schema: BRIDGE_SCHEMA,
      id: 'cc-stale-01',
      at: '2026-12-10T06:00:00.000Z',
      cityId: 'chengdu',
      fare: 1540,
      kind: 'special',
      crossCity: true,
      fromCityId: 'chengdu',
      toCityId: 'chongqing',
      distanceKm: 308,
      note: '延迟到达的旧跨城账单。',
    });

    clock.iso = '2026-12-10T06:05:00.000Z';
    await world.tick();

    assert.equal(world.st.hereId, 'xian', '已到西安后不得被旧成都→重庆包车单瞬移走');
    assert.equal(world.st.phase, 'staying');
    assert.equal(world.st.spent, 1540);
  } finally {
    world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('7. 超时兜底：worldArriveAt + 30 世界分钟未收到 ride-pending 时自动到站，且不扣内置路费', async () => {
  const dir = makeTmpDir();
  const clock = { iso: '2026-12-10T02:00:00.000Z' };
  const { world } = await bootWorld(dir, {}, clock);
  try {
    writeJson(join(dir, LIVE_FILE), {
      schema: BRIDGE_SCHEMA,
      active: true,
      id: 'cc-timeout-01',
      service: 'charter',
      status: 'in_trip',
      crossCity: true,
      fromCityId: 'chengdu',
      toCityId: 'chongqing',
      distanceKm: 308,
      hours: 4,
      worldStartedAt: '2026-12-10T02:00:00.000Z',
      worldArriveAt: '2026-12-10T06:00:00.000Z',
      expiresAt: '2026-12-10T06:10:00.000Z',
    });

    await world.tick();
    assert.equal(world.st.phase, 'traveling');

    // 到点后 20 分钟仍在宽限期内
    rmSync(join(dir, LIVE_FILE), { force: true });
    clock.iso = '2026-12-10T06:20:00.000Z';
    await world.tick();
    assert.equal(world.st.phase, 'traveling');

    // 到点后 31 分钟触发兜底到站
    clock.iso = '2026-12-10T06:31:00.000Z';
    await world.tick();
    assert.equal(world.st.phase, 'staying');
    assert.equal(world.st.hereId, 'chongqing');
    assert.equal(world.st.spent, 0, '兜底到站同样不得收取内置交通费');
  } finally {
    world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('8. 冷重启持久化：StateStore.load 保留 fare=0 / crossCityCharter / externalRideId 及 rideApplied 跨城字段', async () => {
  const dir = makeTmpDir();
  try {
    const store = new StateStore(dir);
    store.save({
      ...initialState('chengdu'),
      phase: 'traveling',
      hereId: 'chengdu',
      leg: {
        id: 'leg-cc-persist-01',
        fromId: 'chengdu',
        toId: 'chongqing',
        modeId: 'car',
        km: 308,
        durationWorldHours: 4,
        departedAt: '2026-12-10T02:00:00.000Z',
        arriveAt: '2026-12-10T06:00:00.000Z',
        speed: 1,
        viaIds: [],
        createdAt: '2026-12-10T02:00:00.000Z',
        fare: 0,
        seatId: 'cross-city-charter',
        seat: '跨城包车',
        seatMult: 1,
        crossCityCharter: true,
        externalRideId: 'cc-persist-01',
      },
      rideApplied: [{
        id: 'cc-prev',
        at: '2026-12-09T06:00:00.000Z',
        dateKey: '2026-12-09',
        cityId: 'xian',
        fare: 920,
        kind: 'special',
        crossCity: true,
        fromCityId: 'xian',
        toCityId: 'chengdu',
        distanceKm: 740,
        note: '西安到成都包车',
        status: 'applied',
      }],
    });

    const { state: reloaded, problem } = new StateStore(dir).load('chengdu');
    assert.equal(problem, null);
    assert.equal(reloaded.leg?.fare, 0);
    assert.equal(reloaded.leg?.crossCityCharter, true);
    assert.equal(reloaded.leg?.externalRideId, 'cc-persist-01');
    assert.equal(reloaded.rideApplied[0]?.crossCity, true);
    assert.equal(reloaded.rideApplied[0]?.toCityId, 'chengdu');
    assert.equal(reloaded.rideApplied[0]?.distanceKm, 740);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('9. charterNow 隔离跨城包车，且 rideParagraph 单段渲染特殊事件不重复前缀或重复金额', async () => {
  const dir = makeTmpDir();
  const clock = { iso: '2026-12-10T02:00:00.000Z' };
  const { world } = await bootWorld(dir, {}, clock);
  try {
    writeJson(join(dir, LIVE_FILE), {
      schema: BRIDGE_SCHEMA,
      active: true,
      id: 'cc-live-iso',
      service: 'charter',
      status: 'in_trip',
      crossCity: true,
      fromCityId: 'chengdu',
      toCityId: 'chongqing',
      distanceKm: 308,
      hours: 4,
      expiresAt: '2026-12-10T10:00:00.000Z',
    });
    const ch = world.charterNow(new Date(clock.iso), true);
    assert.equal(ch, null, '跨城包车不得混入市内 charterNow 干扰当日通勤');

    const para = rideParagraph([
      {
        id: 'r1',
        at: '2026-12-10T01:00:00.000Z',
        dateKey: '2026-12-10',
        cityId: 'chengdu',
        fare: 28,
        kind: 'normal',
        note: '成都酒店 → 宽窄巷子，4.2 公里。',
        status: 'applied',
      },
      {
        id: 'cc1',
        at: '2026-12-10T06:00:00.000Z',
        dateKey: '2026-12-10',
        cityId: 'chengdu',
        fare: 1540,
        kind: 'special',
        crossCity: true,
        fromCityId: 'chengdu',
        toCityId: 'chongqing',
        distanceKm: 308,
        note: '**特殊事件**：从成都跨城包车去重庆，车费 1540 元。',
        status: 'applied',
      },
      {
        id: 'cc2',
        at: '2026-12-10T09:00:00.000Z',
        dateKey: '2026-12-10',
        cityId: 'chongqing',
        fare: 680,
        kind: 'special',
        crossCity: true,
        fromCityId: 'chongqing',
        toCityId: 'guiyang',
        distanceKm: 350,
        note: '重庆包车南下贵阳',
        status: 'applied',
      },
    ], '2026-12-10');

    assert.match(para, /（今天叫了 1 次车：.*车费 28 块。）/);
    assert.equal((para.match(/\*\*特殊事件\*\*/g) ?? []).length, 2);
    assert.doesNotMatch(para, /\*\*特殊事件\*\*：\*\*特殊事件\*\*/);
    assert.equal((para.match(/1540/g) ?? []).length, 1, '原 note 已含 1540 时不得重复追加车费');
    assert.match(para, /\*\*特殊事件\*\*：重庆包车南下贵阳。车费 680 元。/);
  } finally {
    world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
