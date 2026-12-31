/**
 * 纪念品双仓桥接 —— Journey 侧（单 22 v3 第 1.1 节 / 判据 1）。
 *
 * 覆盖：
 * 1. 出发（含 3 处 tripStartedAt 出发点：普通出发 / 跨城包车 ride-live / 跨城包车 ride-pending 合成）生成并持久化 tripId；
 * 2. 同趟换城 tripId 不变、读档重启 tripId 不变（含老存档无 tripId 时的稳定补号）；
 * 3. settleHome 在清空 tripVisited 之前截取 lastTripCities，并写 lastTripId / homeAt，清空当前 tripId；
 * 4. journey-public.json 正确广播 tripId / homeAt / lastTripId / lastTripCities / city.country / city.tags，
 *    新出发换新 tripId，回家后 tripId 省略、lastTripId / lastTripCities 保留。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { JourneyWorld } from '../src/world.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { StateStore, initialState } from '../src/state.ts';
import { BRIDGE_SCHEMA, LIVE_FILE, PENDING_DIR, PUBLIC_FILE } from '../src/bridge.ts';
import { cityById } from '../src/geo/cities.ts';

function fakeHost(events = []) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { events.push(e); return { ...e, blobs: [] }; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const tool = (world, name) => world.tools().find((t) => t.name === name).handler;

async function boot({
  dir = mkdtempSync(join(tmpdir(), 'jr-souvenir-')),
  clock = { v: new Date('2026-11-05T02:00:00.000Z') },
  state,
  homeId = 'lanzhou',
  homeCity = '兰州',
  cfg = {},
} = {}) {
  if (state) new StateStore(dir).save({ ...initialState(homeId), ...state });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  const events = [];
  const world = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      homeCity,
      restDays: 0,
      bridgeDiary: false,
      ...cfg,
    },
    dataDir: dir,
    botName: '测试',
    now: () => clock.v,
  });
  await world.start(fakeHost(events));
  events.length = 0;
  return {
    dir,
    clock,
    world,
    events,
    pub: () => readJson(join(dir, PUBLIC_FILE)),
    disk: () => readJson(join(dir, 'journey-state.json')),
    stop: async () => {
      globalThis.fetch = origFetch;
      await world.stop?.();
    },
  };
}

test('出发生成持久化 tripId，同趟换城不变，并广播当前城 country/tags', async () => {
  const t = await boot();
  try {
    const goTo = tool(t.world, 'journey_go_to');
    const r1 = await goTo({ city: '西安', mode: '高铁' });
    assert.ok(!r1.isError, r1.text);
    assert.equal(t.world.st.phase, 'traveling');
    const tripId = t.world.st.tripId;
    assert.match(String(tripId), /^trip-/, '出发生成的 tripId 形状不对');
    const startedAt = t.world.st.tripStartedAt;
    assert.equal(t.disk().tripId, tripId, 'tripId 没持久化进 state.json');
    assert.equal(t.disk().tripStartedAt, startedAt);

    const pub1 = t.pub();
    assert.equal(pub1.tripId, tripId, '在途 journey-public 没广播 tripId');
    // 在途的当前城是出发地（hereId=from.id），country/tags 跟着当前城广播
    assert.equal(pub1.city.id, 'lanzhou');
    assert.equal(pub1.city.country, cityById('lanzhou').country);
    assert.deepEqual(pub1.city.tags, [...cityById('lanzhou').tags]);

    // 到站停留：仍是同一趟；当前城切到目的地
    const leg = t.world.st.leg;
    const arriveAt = new Date(Date.parse(leg.arriveAt) + 60_000);
    t.clock.v = arriveAt;
    await t.world.arrive(arriveAt, leg);
    assert.equal(t.world.st.phase, 'staying');
    assert.equal(t.world.st.hereId, 'xian');
    assert.equal(t.world.st.tripId, tripId);
    assert.equal(t.world.st.tripStartedAt, startedAt);
    const pubStay = t.pub();
    assert.equal(pubStay.tripId, tripId);
    assert.equal(pubStay.city.id, 'xian');
    assert.equal(pubStay.city.country, cityById('xian').country);
    assert.deepEqual(pubStay.city.tags, [...cityById('xian').tags]);

    // 同趟换城去下一座城
    const r2 = await goTo({ city: '成都', mode: '高铁' });
    assert.ok(!r2.isError, r2.text);
    assert.equal(t.world.st.phase, 'traveling');
    assert.equal(t.world.st.leg.toId, 'chengdu');
    assert.equal(t.world.st.tripId, tripId, '同趟换城不该换 tripId');
    assert.equal(t.world.st.tripStartedAt, startedAt, '同趟换城不该重钉 tripStartedAt');
    assert.equal(t.world.st.tripVisited.includes('xian'), true);
    assert.equal(t.disk().tripId, tripId);
    assert.equal(t.pub().tripId, tripId);
  } finally {
    await t.stop();
    rmSync(t.dir, { recursive: true, force: true });
  }
});

test('读档重启 tripId 不变', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-souvenir-'));
  const clock = { v: new Date('2026-11-05T02:00:00.000Z') };
  try {
    const t1 = await boot({ dir, clock });
    const r = await tool(t1.world, 'journey_go_to')({ city: '西安', mode: '高铁' });
    assert.ok(!r.isError, r.text);
    const tripId = t1.world.st.tripId;
    assert.match(String(tripId), /^trip-/);
    await t1.stop();

    const t2 = await boot({ dir, clock });
    try {
      assert.equal(t2.world.st.tripId, tripId, '重启后 tripId 变了');
      assert.equal(t2.pub().tripId, tripId);
    } finally {
      await t2.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('老存档在途/停留无 tripId：按 tripStartedAt 稳定补号，跨重启不换', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-souvenir-'));
  const clock = { v: new Date('2026-11-05T02:00:00.000Z') };
  const legacyState = {
    phase: 'staying',
    hereId: 'xian',
    tripStartedAt: '2026-11-01T00:00:00.000Z',
    stayStartedAt: '2026-11-02T00:00:00.000Z',
    stayDateKey: '2026-11-04',
    tripVisited: ['xian'],
  };
  try {
    const t1 = await boot({ dir, clock, state: legacyState });
    let tripId;
    try {
      tripId = t1.world.st.tripId;
      assert.match(String(tripId), /^legacy-/);
      assert.equal(t1.pub().tripId, tripId);
    } finally {
      await t1.stop();
    }

    const t2 = await boot({ dir, clock });
    try {
      assert.equal(t2.world.st.tripId, tripId, '老存档重启补号不一致');
      assert.equal(t2.pub().tripId, tripId);
    } finally {
      await t2.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('settleHome 在清 tripVisited 前截取 lastTripCities，写 lastTripId/homeAt 并正确广播；新出发换新 tripId', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-souvenir-'));
  const t = await boot({
    dir,
    state: {
      phase: 'staying',
      hereId: 'xian',
      tripStartedAt: '2026-11-01T00:00:00.000Z',
      stayStartedAt: '2026-11-02T00:00:00.000Z',
      stayDateKey: '2026-11-04',
      tripVisited: ['luoyang', 'xian'],
      tripId: 'trip-old-1',
    },
  });
  try {
    assert.equal(t.pub().tripId, 'trip-old-1');

    const res = await tool(t.world, 'journey_return_home')({ mode: 'instant', reason: 'called' });
    assert.ok(!res.isError, res.text);
    assert.equal(t.world.st.phase, 'home');
    assert.equal(t.world.st.hereId, 'lanzhou');
    assert.equal(t.world.st.tripId, null, '回家后当前 tripId 应清空');
    assert.deepEqual(t.world.st.tripVisited, []);
    assert.equal(t.world.st.lastTripId, 'trip-old-1');
    assert.deepEqual(t.world.st.lastTripCities, [
      { id: 'luoyang', name: '洛阳' },
      { id: 'xian', name: '西安' },
    ]);
    assert.ok(t.world.st.homeAt && Number.isFinite(Date.parse(t.world.st.homeAt)));

    const disk = t.disk();
    assert.equal(disk.tripId, null);
    assert.deepEqual(disk.tripVisited, []);
    assert.equal(disk.lastTripId, 'trip-old-1');
    assert.deepEqual(disk.lastTripCities, t.world.st.lastTripCities);
    assert.equal(disk.homeAt, t.world.st.homeAt);

    const pub = t.pub();
    assert.equal('tripId' in pub, false, '回家后 journey-public 不应再广播 tripId');
    assert.equal(pub.lastTripId, 'trip-old-1');
    assert.deepEqual(pub.lastTripCities, [
      { id: 'luoyang', name: '洛阳' },
      { id: 'xian', name: '西安' },
    ]);
    assert.equal(pub.homeAt, t.world.st.homeAt);
    assert.equal(pub.city.id, 'lanzhou');
    assert.equal(pub.city.country, cityById('lanzhou').country);
    assert.deepEqual(pub.city.tags, [...cityById('lanzhou').tags]);

    // 新出发：新 tripId，上一趟的 lastTripId/lastTripCities 保留到下次结算
    const goRes = await tool(t.world, 'journey_go_to')({ city: '成都', mode: '高铁' });
    assert.ok(!goRes.isError, goRes.text);
    const newTripId = t.world.st.tripId;
    assert.match(String(newTripId), /^trip-/);
    assert.notEqual(newTripId, 'trip-old-1', '新出发应换新 tripId');
    assert.equal(t.world.st.lastTripId, 'trip-old-1');
    assert.deepEqual(t.world.st.lastTripCities, [
      { id: 'luoyang', name: '洛阳' },
      { id: 'xian', name: '西安' },
    ]);
    assert.equal(t.disk().tripId, newTripId);

    const pub2 = t.pub();
    assert.equal(pub2.tripId, newTripId);
    assert.equal(pub2.lastTripId, 'trip-old-1');
    assert.deepEqual(pub2.lastTripCities, [
      { id: 'luoyang', name: '洛阳' },
      { id: 'xian', name: '西安' },
    ]);
    // 新出发刚离兰州：当前城是出发地兰州，country/tags 照当前城广播
    assert.equal(pub2.city.id, 'lanzhou');
    assert.equal(pub2.city.country, cityById('lanzhou').country);
    assert.deepEqual(pub2.city.tags, [...cityById('lanzhou').tags]);
  } finally {
    await t.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('跨城包车 ride-live 进入在途也生成并持久化 tripId', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-souvenir-'));
  const clock = { v: new Date('2026-12-10T02:00:00.000Z') };
  const t = await boot({ dir, clock, homeId: 'chengdu', homeCity: '成都' });
  try {
    assert.equal(t.world.st.tripId, null, '在家不应有当前 tripId');
    writeFileSync(join(dir, LIVE_FILE), JSON.stringify({
      schema: BRIDGE_SCHEMA,
      active: true,
      id: 'cc-souvenir-live',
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
    }), 'utf8');
    clock.v = new Date('2026-12-10T02:05:00.000Z');
    await t.world.tick();

    assert.equal(t.world.st.phase, 'traveling');
    assert.equal(t.world.st.leg?.crossCityCharter, true);
    const tripId = t.world.st.tripId;
    assert.match(String(tripId), /^trip-/, 'ride-live 出发点没生成 tripId');
    assert.equal(t.world.st.tripStartedAt, '2026-12-10T02:00:00.000Z');
    assert.equal(t.disk().tripId, tripId);
    const pub = t.pub();
    assert.equal(pub.tripId, tripId);
    assert.equal(pub.city.id, 'chengdu');
    assert.equal(pub.city.country, cityById('chengdu').country);
    assert.deepEqual(pub.city.tags, [...cityById('chengdu').tags]);
  } finally {
    await t.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('跨城包车 ride-pending 合成切城路径也生成并持久化 tripId', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-souvenir-'));
  const clock = { v: new Date('2026-12-10T06:05:00.000Z') };
  const t = await boot({ dir, clock, homeId: 'chengdu', homeCity: '成都' });
  try {
    assert.equal(t.world.st.tripId, null);
    mkdirSync(join(dir, PENDING_DIR), { recursive: true });
    writeFileSync(join(dir, PENDING_DIR, 'cc-souvenir-synth.json'), JSON.stringify({
      schema: BRIDGE_SCHEMA,
      id: 'cc-souvenir-synth',
      at: '2026-12-10T06:00:00.000Z',
      cityId: 'chengdu',
      fare: 1540,
      kind: 'special',
      crossCity: true,
      fromCityId: 'chengdu',
      toCityId: 'chongqing',
      distanceKm: 308,
      note: '跨城包车合成切城：成都 → 重庆。',
    }), 'utf8');
    await t.world.tick();

    assert.equal(t.world.st.phase, 'staying');
    assert.equal(t.world.st.hereId, 'chongqing');
    const tripId = t.world.st.tripId;
    assert.match(String(tripId), /^trip-/, 'ride-pending 合成出发点没生成 tripId');
    assert.equal(t.world.st.tripStartedAt, '2026-12-10T06:00:00.000Z');
    assert.equal(t.disk().tripId, tripId);
    const pub = t.pub();
    assert.equal(pub.tripId, tripId);
    assert.equal(pub.city.id, 'chongqing');
    assert.equal(pub.city.country, cityById('chongqing').country);
    assert.deepEqual(pub.city.tags, [...cityById('chongqing').tags]);
  } finally {
    await t.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
