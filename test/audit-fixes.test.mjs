import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { dailyErrandHint } = await import('../src/helpers.ts');
const { planDay } = await import('../src/plan/dayplan.ts');

const WUHAN = cityById('wuhan');
assert.ok(WUHAN);

function utcFromBeijing(year, month, day, hour, minute = 0) {
  return new Date(Date.UTC(year, month - 1, day, hour - 8, minute, 0));
}

function makeHost(events = []) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      events.push(e);
      return { ...e, blobs: [] };
    },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

test('J-P0-1 & J-P1-11 & J-P2-2: dailyErrandHint 不误伤回家、不给出 time="现在" 死路，途中也不给设槽误导', async () => {
  assert.equal(dailyErrandHint('回家'), null);
  assert.equal(dailyErrandHint('家里'), null);
  const tip = dailyErrandHint('楼下便利店');
  assert.ok(tip);
  assert.doesNotMatch(tip, /time="现在"/);
  assert.match(tip, /journey_set_slot/);

  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-p01-'));
  const t0 = utcFromBeijing(2026, 12, 5, 10, 0);
  try {
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), departMode: 'auto', enabled: true, homeCity: '兰州' },
      dataDir: dir,
      botName: 'Chloe',
      now: () => t0,
    });
    w.st = {
      ...initialState('lanzhou'),
      phase: 'traveling',
      hereId: 'lanzhou',
      leg: {
        id: 'leg-1',
        fromId: 'lanzhou',
        toId: 'wuhan',
        modeId: 'train',
        mode: '火车',
        km: 1400,
        durationWorldHours: 10,
        departedAt: t0.toISOString(),
        arriveAt: new Date(t0.getTime() + 10 * 3_600_000).toISOString(),
      },
    };
    const goTo = w.tools().find((t) => t.name === 'journey_go_to').handler;
    const rHome = await goTo({ city: '回家' });
    assert.doesNotMatch(String(rHome.text), /日常去处/);
    const rRoad = await goTo({ city: '附近咖啡馆' });
    assert.doesNotMatch(String(rRoad.text), /journey_set_slot/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('J-P0-2: journey_stay 撤回后持久化 eveningStayCheckedKey，60秒或冷重启后不反悔重判', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-p02-'));
  let now = utcFromBeijing(2026, 12, 8, 21, 0);
  const onlineDayMs = {
    '2026-12-06': 3_600_000,
    '2026-12-07': 3_600_000,
    '2026-12-08': 3_600_000,
  };
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    phase: 'staying',
    hereId: 'wuhan',
    tripStartedAt: utcFromBeijing(2026, 12, 6, 8, 0).toISOString(),
    stayStartedAt: utcFromBeijing(2026, 12, 6, 10, 0).toISOString(),
    stayDateKey: '2026-12-08',
    decidedOn: '2026-12-08',
    onlineDayMs,
    announceDepartOn: '2026-12-08',
    announceCityId: 'chengdu',
    lastSeenAt: now.toISOString(),
  });
  const origFetch = globalThis.fetch;
  const origRandom = Math.random;
  globalThis.fetch = async () => { throw new Error('offline'); };
  Math.random = () => 0.05;
  try {
    const events1 = [];
    const w1 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), departMode: 'auto', enabled: true, homeCity: '兰州', waitMode: true },
      dataDir: dir,
      botName: 'Chloe',
      now: () => now,
    });
    await w1.start(makeHost(events1));
    const stayTool = w1.tools().find((t) => t.name === 'journey_stay').handler;
    const stayRes = await stayTool({ reason: '明天再去东湖看看' });
    assert.match(String(stayRes?.text ?? stayRes), /再待一天/);
    assert.equal(w1.st.announceDepartOn, null);
    assert.ok(w1.st.eveningStayCheckedKey, '撤回后必须落盘 eveningStayCheckedKey');

    now = new Date(now.getTime() + 60_000);
    await w1.tick();
    assert.equal(w1.st.announceDepartOn, null, '60秒后不得静默反悔重立出发预告');
    await w1.stop();

    // 模拟冷重启：eveningStayCheckedKey 从磁盘恢复，tick 依然不重判
    const w2 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), departMode: 'auto', enabled: true, homeCity: '兰州', waitMode: true },
      dataDir: dir,
      botName: 'Chloe',
      now: () => now,
    });
    await w2.start(makeHost(events1));
    now = new Date(now.getTime() + 60_000);
    await w2.tick();
    assert.equal(w2.st.announceDepartOn, null, '冷重启后同一天不得反悔重判');
    await w2.stop();
  } finally {
    globalThis.fetch = origFetch;
    Math.random = origRandom;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('J-P0-3 & J-P1-4 & J-P2-3: 跨天冷重启不丢昨日摘要、rest 跳过取消景点、超 3 天过期且吃饭文案干净', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-p03-'));
  let now = utcFromBeijing(2026, 12, 5, 11, 0);
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    phase: 'staying',
    hereId: 'wuhan',
    tripStartedAt: utcFromBeijing(2026, 12, 4, 10, 0).toISOString(),
    stayStartedAt: utcFromBeijing(2026, 12, 4, 12, 0).toISOString(),
    stayDateKey: '2026-12-05',
    decidedOn: '2026-12-05',
    lastSeenAt: now.toISOString(),
  });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    const w1 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), departMode: 'auto', enabled: true, homeCity: '兰州', diaryEnabled: true },
      dataDir: dir,
      botName: 'Chloe',
      now: () => now,
    });
    await w1.start(makeHost());
    // 11:00 后休息：应剔除下午还没去的景点
    const restTool = w1.tools().find((t) => t.name === 'journey_rest').handler;
    await restTool({ reason: '下午累了回酒店躺着' });
    assert.ok(w1.st.lastDayDigest && w1.st.lastDayDigest.dateKey === '2026-12-05');
    const digestMeals = w1.st.lastDayDigest.meals;
    await w1.stop();

    // 第二天（12-06）冷重启，在 rebuildPlan 前补救归档 12-05 摘要
    now = utcFromBeijing(2026, 12, 6, 10, 0);
    const w2 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), departMode: 'auto', enabled: true, homeCity: '兰州', diaryEnabled: true },
      dataDir: dir,
      botName: 'Chloe',
      now: () => now,
    });
    await w2.start(makeHost());
    const d05 = (w2.st.dayDigests ?? []).find((d) => d.dateKey === '2026-12-05');
    assert.ok(d05, '冷重启跨天后 dayDigests 必须保留昨日摘要');
    assert.deepEqual(d05.meals, digestMeals);
    const summary = w2.nowSummary();
    assert.match(summary, /前一天（2026-12-05）在武汉/);
    assert.doesNotMatch(summary, /吃了 (早饭|午饭|晚饭)，/, '吃饭摘要不应保留多余餐段前缀');

    // 超过 3 天后（12-10）不再反复注入陈旧前日摘要
    now = utcFromBeijing(2026, 12, 10, 10, 0);
    w2.st = { ...w2.st, stayDateKey: '2026-12-10' };
    assert.equal(w2.yesterdayDigestLine(WUHAN, now), '');
    await w2.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('J-P0-4 & J-P2-1 & J-P2-4: 24x 倍速累算、超 35 天留存、alignToReal 同步平移及 home 不污染', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-p04-'));
  let realMs = utcFromBeijing(2026, 12, 5, 10, 0).getTime();
  const manyDays = {};
  for (let i = 0; i < 60; i++) {
    const key = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
    manyDays[key] = 3_600_000;
  }
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    phase: 'home',
    hereId: 'lanzhou',
    tripStartedAt: '2026-10-01T00:00:00Z',
    onlineDayMs: manyDays,
    lastSeenAt: new Date(realMs).toISOString(),
  });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), departMode: 'auto', enabled: true, homeCity: '兰州', speed: 24, waitMode: true, maxTripWeeks: 26 },
      dataDir: dir,
      botName: 'Chloe',
      now: () => new Date(realMs),
    });
    await w.start(makeHost());
    // 1. >35 天键全部留存不截断
    assert.equal(Object.keys(w.st.onlineDayMs ?? {}).length, 60);
    assert.equal(w.effectiveTripDays(w.worldNow()), 60);

    // 2. 在家 phase='home' tick 不污染当天 onlineDayMs
    realMs += 3 * 60_000;
    await w.tick();
    assert.equal(Object.keys(w.st.onlineDayMs ?? {}).length, 60);

    // 3. 切到 staying 后 24x 下走 3 真实分钟 = 72 世界分钟 -> 当前世界日累计 72 分钟，达 1 个有效日
    w.st = { ...w.st, phase: 'staying', hereId: 'wuhan', stayStartedAt: w.worldNow().toISOString(), stayDateKey: '2026-12-05' };
    realMs += 3 * 60_000;
    await w.tick();
    assert.equal(w.effectiveTripDays(w.worldNow()), 61);

    // 4. stop 后再重启 lastOnlineCountMs 清零
    await w.stop();

    // 5. alignToReal 平移时间轴时 onlineDayMs 同步平移不脱离 tripStartedAt
    w.st = {
      ...w.st,
      phase: 'staying',
      hereId: 'wuhan',
      tripStartedAt: utcFromBeijing(2026, 12, 10, 10, 0).toISOString(),
      stayStartedAt: utcFromBeijing(2026, 12, 10, 10, 0).toISOString(),
      onlineDayMs: { '2026-12-10': 3_600_000 },
      coreSpotDayKey: '2026-12-10',
    };
    const backReal = utcFromBeijing(2026, 12, 6, 10, 0);
    w.alignToReal(backReal, 4 * 86_400_000, 1);
    assert.ok(w.st.onlineDayMs['2026-12-06'] >= 3_600_000, 'alignToReal 后 onlineDayMs 键应随 tripStartedAt 同步平移');
    assert.equal(w.st.coreSpotDayKey, '2026-12-06');
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('J-P1-5/6/8/9/10: waitMode 超周预告无改去别处误导、meals_only 禁日出节日并支持增格、晚到 0 景点不占进度', async () => {
  // 1) dayplan meals_only 禁日出与节日
  const festPlan = planDay({
    neighbors: [],
    pool: 0,
    invites: [],
    city: WUHAN,
    dateKey: '2026-03-20', // 武汉三月樱花节且晴朗可排日出
    shape: 'full',
    startHour: 7,
    lodging: { kind: '平价', tier: 'budget', price: 150, feel: '干净。' },
    weather: { code: '0', text: '晴', min: 12, max: 22, wet: false, murky: false },
    skipDaySpots: true,
    dayIndex: 0,
    car: null,
    noTaxi: false,
    comfortable: false,
    taste: { liked: [], disliked: [] },
    rnd: () => 0.5,
  });
  assert.ok(!festPlan.beats.some((b) => b.kind === 'activity' || b.kind === 'sunrise'), 'meals_only 不得排日出或节日外出格');

  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-p1-'));
  let now = utcFromBeijing(2026, 12, 7, 10, 0); // 周一
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    phase: 'staying',
    hereId: 'wuhan',
    tripStartedAt: utcFromBeijing(2026, 12, 1, 8, 0).toISOString(),
    stayStartedAt: utcFromBeijing(2026, 12, 7, 1, 0).toISOString(),
    stayDateKey: '2026-12-07',
    decidedOn: '2026-12-07',
    onlineDayMs: {
      '2026-12-01': 3_600_000,
      '2026-12-02': 3_600_000,
      '2026-12-03': 3_600_000,
      '2026-12-04': 3_600_000,
      '2026-12-05': 3_600_000,
      '2026-12-06': 3_600_000,
      '2026-12-07': 3_600_000,
    },
    lastSeenAt: now.toISOString(),
  });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    const events = [];
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), departMode: 'auto', enabled: true, homeCity: '兰州', waitMode: true, maxTripWeeks: 1, weekdaySpotMode: 'meals_only' },
      dataDir: dir,
      botName: 'Chloe',
      now: () => now,
    });
    await w.start(makeHost(events));

    // J-P1-9: meals_only 下允许 journey_plan_change 临时新增一格
    const addSpot = await w.changePlan('黄鹤楼', '');
    assert.notEqual(addSpot.isError, true, addSpot.text);
    assert.ok(w.plan.beats.some((b) => b.kind === 'activity' && b.spot === '黄鹤楼'));

    // J-P1-5 & J-P1-6: waitMode 超周时，在 08:00 触发 announceReturnHome('limit') 而非秒退，且不提示 journey_go_to
    w.st = { ...w.st, decidedOn: null };
    await w.tick();
    assert.equal(w.st.phase, 'staying');
    assert.equal(w.st.announceReturn, true);
    assert.equal(w.st.returnReason, 'limit');
    const retEv = events.find((e) => e.type === 'journey.departing');
    assert.ok(retEv && !String(retEv.text).includes('journey_go_to'), '上限回家预告不得诱导调用被拦截的 journey_go_to');
    assert.doesNotMatch(w.nowSummary(), /journey_go_to/);
    const snap = w.uiSnapshot();
    assert.equal(snap.trip.waitMode, true);
    assert.equal(snap.trip.days, 7);
    assert.equal(snap.announce?.isReturn, true);

    // J-P1-10: normal 模式下晚间 arrival 若 0 景点也不得标记 coreSpotDayKey
    w.cfg.weekdaySpotMode = 'normal';
    await w.rebuildPlan(utcFromBeijing(2026, 12, 8, 22, 30), 'arrival', 22.5, WUHAN);
    assert.equal(w.st.coreSpotDayKey, null, '晚间 arrival 0 景点不得占用 coreSpotDayKey');
    await w.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
