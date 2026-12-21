/**
 * 离线补记 + 陪玩留存（「等你模式」+ 工作日分级排程）一体化回归测试
 *
 * 覆盖五大模块：
 * 1. 默认关闭兼容：awayNote / stayDaysSoFar / maxTripWeeks / markVisitDepth 与既有口径一致；
 * 2. 模块 A & C：同日二次上线分段 away-review、23:00 睡眠不吞补记、跨天夜归补记、方案 A/B 开机补图（及关闭开关）；
 * 3. 模块 B：dayDigest 跨天前（含 tight 重掷酒店前）归档，nowSummary 展示前日去处并在补完日记后消退；
 * 4. 模块 D：waitMode 真实在线阈值累计（跳过长停机）、夜间解锁预告次日回家/出发（不直接消失）、journey_stay 撤回、
 *    maxTripWeeks 走 effectiveTripDays、联机 pledgeDone 保持真实世界时钟不被单边拖死；
 * 5. 模块 E：weekdaySpotMode = 'meals_only' / 'casual' 在工作日不动核心 city.slots 与 spotDaysConsumed，
 *    markVisitDepth 不误摘 unfinished，周末无缝从核心序号接上。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { spotText } = await import('../src/plan/dayplan.ts');

const WUHAN = cityById('wuhan');
assert.ok(WUHAN, 'wuhan city fixture missing');

function utcFromBeijing(year, month, day, hour, minute = 0) {
  return new Date(Date.UTC(year, month - 1, day, hour - 8, minute, 0));
}

async function bootWorld({
  startAt,
  cfgOverrides = {},
  stateSeed = {},
  cognition,
  randomVal = 0.99,
}) {
  const dir = mkdtempSync(join(tmpdir(), 'offline-wait-'));
  const clock = { v: new Date(startAt.getTime()) };
  const diaryDir = join(dir, 'diary');
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    lastSeenAt: clock.v.toISOString(),
    ...stateSeed,
  });
  const events = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  const origRandom = Math.random;
  Math.random = () => randomVal;

  const world = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      departMode: 'auto',
      enabled: true,
      homeCity: '兰州',
      speed: 1,
      memoryDir: diaryDir,
      spotSchedulingMode: 'auto',
      ...cfgOverrides,
    },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => clock.v,
  });

  await world.start({
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { events.push(e); return { ...e, blobs: [] }; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
    ...(cognition ? { cognition } : {}),
  });

  return {
    world,
    events,
    clock,
    dir,
    diaryDir,
    advanceOnline: (ms) => {
      clock.v = new Date(clock.v.getTime() + ms);
      world.st = { ...world.st, lastSeenAt: clock.v.toISOString() };
    },
    stepOnlineMinutes: async (minutes, stepMin = 5) => {
      let left = minutes;
      while (left > 0) {
        const chunk = Math.min(stepMin, left);
        clock.v = new Date(clock.v.getTime() + chunk * 60_000);
        await world.tick();
        left -= chunk;
      }
    },
    sleepOffline: (ms) => {
      clock.v = new Date(clock.v.getTime() + ms);
    },
    tool: (name) => world.tools().find((t) => t.name === name).handler,
    done: () => {
      globalThis.fetch = origFetch;
      Math.random = origRandom;
      world.stop?.();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const byType = (events, type) => events.filter((e) => String(e.type) === type);
const eventKey = (e) => String(e.senderKey ?? e.key ?? '');
const awayReviews = (events) => events.filter((e) => eventKey(e).startsWith('away-review-'));
const awayNotes = (events) => events.filter((e) => /^away-\d+/.test(eventKey(e)));

test('默认配置保持兼容，新增配置键落位合理', () => {
  const d = JOURNEY_DEFAULTS();
  assert.equal(d.offlineBackfillPhoto, true);
  assert.equal(d.waitMode, false);
  assert.equal(d.waitDayMinMinutes, 60);
  assert.equal(d.weekdaySpotMode, 'normal');
  assert.equal(d.departMode, 'pet_decide');
});

test('模块 A & C：同日二次上线分段补记（含 7.5h 离线无双条 awayNote），且方案 A 带白天补拍实况', async () => {
  // 2026-12-05 周六（非工作日），北京时间 08:20 在武汉停留，已推过早饭
  const t0 = utcFromBeijing(2026, 12, 5, 8, 20);
  const w = await bootWorld({
    startAt: t0,
    cfgOverrides: {
      imageDirector: 'auto',
      imageProtocol: 'openai',
      imagePreset: 'openai',
      imageKey: 'test-key',
      offlineBackfillPhoto: true,
    },
    stateSeed: {
      phase: 'staying',
      hereId: 'wuhan',
      tripStartedAt: utcFromBeijing(2026, 12, 4, 10, 0).toISOString(),
      stayStartedAt: utcFromBeijing(2026, 12, 4, 12, 0).toISOString(),
      stayDateKey: '2026-12-05',
      decidedOn: '2026-12-05',
      tripVisited: ['wuhan'],
    },
  });
  try {
    await w.world.tick(); // 建好当日 plan 并推早饭
    const morningKey = w.world.st.lastBeatKey;
    assert.ok(morningKey?.startsWith('2026-12-05|'), `应推早饭：${morningKey}`);

    // 1）午休 12:30 上线（离线 4h10m >= 90m）：应当发出第 1 条 away-review（包含上午景点与午饭）
    w.sleepOffline(4 * 3_600_000 + 10 * 60_000);
    await w.world.tick();
    assert.equal(awayReviews(w.events).length, 1, '午休重开应有 1 条分段补记');
    const r1 = awayReviews(w.events)[0];
    assert.match(String(r1.text), /4 个小时/);
    assert.equal(awayNotes(w.events).length, 0);

    // 2）下午 13:00 下线到 20:30（离线 7.5h >= 6h）：
    //    - 应发出第 2 条分段 away-review（不同 key），绝不被早上去重吞掉；
    //    - 不该同时再发旧式 awayNote；
    //    - 因 20:30 已晚但按白天 firstAct.at 走方案 A，末尾应附带「此刻留影实况」（受 no-key 不阻塞，只要 autoPhotoGate 白天过即可）
    w.advanceOnline(30 * 60_000); // 13:00 下线前在跑一拍更新 lastSeenAt
    await w.world.tick();
    w.sleepOffline(7 * 3_600_000 + 30 * 60_000); // -> 20:30
    await w.world.tick();

    const reviews = awayReviews(w.events);
    assert.equal(reviews.length, 2, '同日二次上线必须各自推送对应区间补记');
    assert.notEqual(eventKey(reviews[0]), eventKey(reviews[1]), '两次分段 key 必须不同');
    assert.equal(awayNotes(w.events).length, 0, '同日由 away-review 统一汇报后不应再重复发 awayNote');
    assert.match(String(reviews[1].text), /8 个小时|7 个小时/);
    assert.match(String(reviews[1].text), /此刻留影实况/, '20:30 开机用白天景点钟点应带出方案 A 补图实况');

    // 同段再 tick 不应重推
    w.advanceOnline(60_000);
    await w.world.tick();
    assert.equal(awayReviews(w.events).length, 2, '同段不得重复推送');
  } finally {
    w.done();
  }
});

test('模块 A & C：23:30 深夜开机不吞白天补记；template 模式调 maybePhoto 用白天钟点，关闭开关则不补图', async () => {
  const t0 = utcFromBeijing(2026, 12, 5, 8, 20);
  const w = await bootWorld({
    startAt: t0,
    cfgOverrides: { imageDirector: 'template', offlineBackfillPhoto: true },
    stateSeed: {
      phase: 'staying',
      hereId: 'wuhan',
      tripStartedAt: utcFromBeijing(2026, 12, 4, 10, 0).toISOString(),
      stayStartedAt: utcFromBeijing(2026, 12, 4, 12, 0).toISOString(),
      stayDateKey: '2026-12-05',
      decidedOn: '2026-12-05',
      tripVisited: ['wuhan'],
    },
  });
  try {
    await w.world.tick();
    const photoCalls = [];
    w.world.triggerAutoPhoto = (...args) => { photoCalls.push(args); };

    // 23:30 开机（离线 15h10m，已落在 sleep 节点上）
    w.sleepOffline(15 * 3_600_000 + 10 * 60_000);
    await w.world.tick();

    const reviews = awayReviews(w.events);
    assert.equal(reviews.length, 1, '23:30 落在 sleep 节拍时不得吞掉白天补记');
    assert.match(String(reviews[0].text), /睡下|晚了/);
    assert.equal(awayNotes(w.events).length, 0);
    assert.equal(photoCalls.length, 1, 'offlineBackfillPhoto 开启时应触发一次后台补图');
    assert.ok(photoCalls[0][1] < 20, `补图传入的钟点应是白天活动钟点而非 23:30，实际=${photoCalls[0][1]}`);
  } finally {
    w.done();
  }

  // 验证 offlineBackfillPhoto: false 时既不调 triggerAutoPhoto 也不附带留影实况
  const wOff = await bootWorld({
    startAt: t0,
    cfgOverrides: {
      imageDirector: 'auto',
      imageProtocol: 'openai',
      imagePreset: 'openai',
      imageKey: 'test-key',
      offlineBackfillPhoto: false,
    },
    stateSeed: {
      phase: 'staying',
      hereId: 'wuhan',
      tripStartedAt: utcFromBeijing(2026, 12, 4, 10, 0).toISOString(),
      stayStartedAt: utcFromBeijing(2026, 12, 4, 12, 0).toISOString(),
      stayDateKey: '2026-12-05',
      decidedOn: '2026-12-05',
      tripVisited: ['wuhan'],
    },
  });
  try {
    await wOff.world.tick();
    let triggered = 0;
    wOff.world.triggerAutoPhoto = () => { triggered += 1; };
    wOff.sleepOffline(12 * 3_600_000); // 20:20
    await wOff.world.tick();
    const reviews = awayReviews(wOff.events);
    assert.equal(reviews.length, 1);
    assert.doesNotMatch(String(reviews[0].text), /此刻留影实况/);
    assert.equal(triggered, 0);
  } finally {
    wOff.done();
  }
});

test('模块 B & 跨天开机：isTight 重掷酒店前也归档 dayDigest，nowSummary 提示前日去处并在补完日记后消失；跨天夜归开机照发当天补记', async () => {
  const t0 = utcFromBeijing(2026, 12, 5, 15, 0);
  const w = await bootWorld({
    startAt: t0,
    cfgOverrides: { diaryEnabled: true, budget: 100, moneyEnabled: true },
    stateSeed: {
      phase: 'staying',
      hereId: 'wuhan',
      spent: 95, // 贴近预算，跨天会进 isTight() 置 this.plan = null
      tripStartedAt: utcFromBeijing(2026, 12, 4, 10, 0).toISOString(),
      stayStartedAt: utcFromBeijing(2026, 12, 4, 12, 0).toISOString(),
      stayDateKey: '2026-12-05',
      decidedOn: '2026-12-05',
      tripVisited: ['wuhan'],
    },
  });
  try {
    await w.world.tick();
    assert.ok(w.world.plan?.dateKey === '2026-12-05');

    // 从 12-05 15:00 关机睡到 12-06 19:30（跨天 28.5h，且 isTight 会置空昨日 plan）
    w.sleepOffline(28 * 3_600_000 + 30 * 60_000);
    await w.world.tick();

    // 1）12-05 的 dayDigest 必须在覆盖前正确保留
    const digests = w.world.st.dayDigests ?? [];
    assert.equal(digests.length, 1, '跨天前应归档昨日摘要');
    assert.equal(digests[0].dateKey, '2026-12-05');
    assert.equal(digests[0].cityId, 'wuhan');
    assert.ok(digests[0].spots.length > 0 || digests[0].meals.length > 0);

    // 2）跨天 19:30 开机：推 journey.day + 12-06 的统一 away-review，且没发旧 awayNote
    assert.ok(byType(w.events, 'journey.day').length >= 1, '跨天应推 journey.day');
    assert.equal(awayReviews(w.events).length, 1, '跨天 19:30 开机当拍即补发今日白天回顾');
    assert.equal(awayNotes(w.events).length, 0);

    // 3）nowSummary 注入 12-05 去处；调 journey_diary_write 补好 12-05 后，提示立即消失
    const beforeSummary = w.world.nowSummary();
    assert.match(beforeSummary, /前一天（2026-12-05）在武汉.*dateKey="2026-12-05"/);

    const writeDiary = w.tool('journey_diary_write');
    await writeDiary({ dateKey: '2026-12-05', body: '昨天在武汉走了好多地方，热干面不错。' });
    const afterSummary = w.world.nowSummary();
    assert.doesNotMatch(afterSummary, /前一天（2026-12-05）在武汉/);
  } finally {
    w.done();
  }
});

test('模块 D：waitMode 有效在线日累计（防长停机作弊）、夜间解锁次日预告回家、journey_stay 撤回、不锁跨鱼联机 pledgeDone', async () => {
  // 从 12-05 20:00 开始，设置 maxTripWeeks = 1（7 个有效日上限）、GO_HOME_CHANCE 下 0.10 命中回家、waitDayMinMinutes = 60
  const t0 = utcFromBeijing(2026, 12, 5, 20, 0);
  const w = await bootWorld({
    startAt: t0,
    cfgOverrides: {
      waitMode: true,
      waitDayMinMinutes: 60,
      maxTripWeeks: 1,
      weekdaySpotMode: 'normal',
    },
    stateSeed: {
      phase: 'staying',
      hereId: 'wuhan',
      tripStartedAt: utcFromBeijing(2026, 11, 20, 10, 0).toISOString(), // 日历上早就 > 2 周，用来测 waitMode 下周数只看有效日
      stayStartedAt: utcFromBeijing(2026, 12, 5, 19, 0).toISOString(),
      stayDateKey: '2026-12-05',
      tripVisited: ['wuhan'],
    },
    randomVal: 0.05, // stayedLongEnough(当>=STAY_DAYS_MAX) + GO_HOME_CHANCE(<0.20) 触发回家分支
  });
  try {
    await w.world.tick(); // 建好 12-05 基线心跳
    // Day 1（12-05）：累计 60 分钟 -> 达 1 个有效日
    await w.stepOnlineMinutes(60, 5);
    assert.equal(w.world.effectiveStayDays(w.clock.v), 1);

    // 白天关机 20 小时到 12-06（周日）17:00：不应把 20 小时停机计入 onlineDayMs
    w.sleepOffline(20 * 3_600_000);
    await w.world.tick();
    assert.equal(w.world.effectiveStayDays(w.clock.v), 1, '长时间关机不得算作有效在线时长');

    // 再隔几天（日历已过 4 天），只陪 30 分钟：依然只算 1 天，早 8 点不得触发 STAY_DAYS_MAX 离开
    await w.stepOnlineMinutes(30, 5);
    assert.equal(w.world.effectiveStayDays(w.clock.v), 1);
    w.sleepOffline(4 * 86_400_000); // 12-10
    await w.world.tick();
    w.advanceOnline(60_000);
    await w.world.tick();
    assert.equal(w.world.st.phase, 'staying', '有效在线仅 1 天时不因日历 4 天而离开');
    assert.equal(w.world.st.announceDepartOn, null);

    // 校验 waitMode 下 maxTripWeeks 按有效天数算，此时才 1 天，journey_go_to 不应按日历 20 天误拦
    // 再于 12-10 补够 60 分钟：effectiveStayDays 达 2（= STAY_DAYS_MIN）
    await w.stepOnlineMinutes(60, 5);
    assert.equal(w.world.effectiveStayDays(w.clock.v), 2);

    // 12-11 补够 60 分钟 -> 3 天；12-12 跨天过 8 点（awayCrossedDecide 锁当天 decidedOn = '2026-12-12'），
    // 夜间补满 60 分钟使 effectiveStayDays = 4 >= STAY_DAYS_MAX
    w.sleepOffline(86_400_000); // -> 12-11
    await w.world.tick();
    await w.stepOnlineMinutes(60, 5);
    assert.equal(w.world.effectiveStayDays(w.clock.v), 3);

    w.sleepOffline(86_400_000); // -> 12-12 下午/晚上
    await w.world.tick();
    assert.equal(w.world.st.decidedOn, '2026-12-12');
    await w.stepOnlineMinutes(60, 5);
    assert.equal(w.world.effectiveStayDays(w.clock.v), 4);

    // randomVal=0.05 -> 达 STAY_DAYS_MAX(4) 且命中 GO_HOME_CHANCE(<0.20)，夜间解锁只先发次日回家预告（announceReturn: true）！
    assert.equal(w.world.st.phase, 'staying', '夜间解锁命中回家也只先发次日预告，不立即消失');
    assert.equal(w.world.st.announceDepartOn, '2026-12-12');
    assert.equal(w.world.st.announceReturn, true);
    assert.ok(byType(w.events, 'journey.departing').some((e) => /回兰州|回家/.test(String(e.text))));
    assert.match(w.world.nowSummary(), /已定好明天动身回家/);

    // 验证 journey_stay 能撤回回家预告
    const stayTool = w.tool('journey_stay');
    const stayRes = await stayTool({ reason: '还想在这边吃顿夜宵' });
    assert.match(String(stayRes), /先撤了/);
    assert.equal(w.world.st.announceDepartOn, null);
    assert.equal(w.world.st.announceReturn, false);

    // 验证次日清晨未撤回的回家预告会真正执行 goHome（在离兰州远时走 returning = true / 近则 home）
    w.world.st = { ...w.world.st, announceDepartOn: '2026-12-12', announceCityId: 'lanzhou', announceReturn: true, returnReason: 'done' };
    w.clock.v = utcFromBeijing(2026, 12, 13, 8, 30);
    w.world.st = { ...w.world.st, lastSeenAt: w.clock.v.toISOString(), decidedOn: '2026-12-12' };
    await w.world.tick(); // 12-13 跨天
    await w.world.tick(); // 08:30 决策点执行回家
    assert.ok(w.world.st.returning || w.world.st.phase === 'traveling' || w.world.st.phase === 'home', '次日 08:30 应兑现回家预告');

    // 独立检验：有效旅途天数 >= 7（1 周上限）时，journey_go_to 被 maxTripWeeks=1 拦截
    w.world.st = {
      ...w.world.st,
      phase: 'staying',
      returning: false,
      hereId: 'wuhan',
      leg: null,
      decidedOn: '2026-12-13',
      onlineDayMs: {
        '2026-12-01': 3_600_000,
        '2026-12-02': 3_600_000,
        '2026-12-03': 3_600_000,
        '2026-12-04': 3_600_000,
        '2026-12-05': 3_600_000,
        '2026-12-10': 3_600_000,
        '2026-12-11': 3_600_000,
      },
    };
    const goTo = w.tool('journey_go_to');
    const blocked = await goTo({ city: '成都' });
    assert.equal(blocked.isError, true);
    assert.match(blocked.text, /最多 1 周/);

    // 独立检验：联机约定 pledgeDone 不受 waitMode 有效日未满拖延
    w.world.st = {
      ...w.world.st,
      phase: 'staying',
      hereId: 'wuhan',
      stayStartedAt: utcFromBeijing(2026, 12, 9, 10, 0).toISOString(),
      onlineDayMs: {}, // 单机在线 0 天
      pledge: {
        inviteId: 'inv-1',
        withPet: '小满',
        cityId: 'wuhan',
        days: 2,
        createdAt: utcFromBeijing(2026, 12, 9, 8, 0).toISOString(),
        arrivedAt: utcFromBeijing(2026, 12, 9, 10, 0).toISOString(),
        expiresAt: utcFromBeijing(2026, 12, 16, 10, 0).toISOString(),
      },
    };
    assert.equal(w.world.pledgeDone(utcFromBeijing(2026, 12, 13, 9, 0), w.world.st.pledge), true, '联机约定满期判定必须仍以真实世界时间为准');
  } finally {
    w.done();
  }
});

test('模块 E：weekdaySpotMode = meals_only / casual 工作日不空耗 city.slots 与 spotDaysConsumed，markVisitDepth 不误摘 unfinished', async () => {
  // 2026-12-07 是周一（本地/UTC 均周一），2026-12-12 是周六
  const monday = utcFromBeijing(2026, 12, 7, 9, 0);

  // 1）meals_only：周一彻底无 activity 节点，且即使到周六也保持 dayIdx=0
  const wMeals = await bootWorld({
    startAt: monday,
    cfgOverrides: { waitMode: true, weekdaySpotMode: 'meals_only' },
    stateSeed: {
      phase: 'staying',
      hereId: 'wuhan',
      tripStartedAt: monday.toISOString(),
      stayStartedAt: utcFromBeijing(2026, 12, 7, 1, 0).toISOString(),
      stayDateKey: '2026-12-07',
      tripVisited: ['wuhan'],
    },
  });
  try {
    await wMeals.world.rebuildPlan(monday, 'full', 0, WUHAN);
    assert.ok(!wMeals.world.plan.beats.some((b) => b.kind === 'activity'), 'meals_only 工作日不应排入任何 activity 节点');
    assert.ok(wMeals.world.plan.beats.some((b) => b.kind === 'lunch'), 'meals_only 仍需保留三餐');
    assert.equal(wMeals.world.st.spotDaysConsumed ?? 0, 0, 'meals_only 不消耗 spotDaysConsumed');

    // markVisitDepth 在周二即使住了两天，核心景点进度为 0，不能把武汉从 unfinished 摘掉
    const tuesday = utcFromBeijing(2026, 12, 8, 16, 0);
    wMeals.clock.v = tuesday;
    wMeals.world.markVisitDepth(WUHAN, tuesday);
    assert.ok((wMeals.world.st.unfinished ?? []).includes('wuhan'), '工作日没逛过核心景点，不应摘除 unfinished');

    // 到周六重建：应把 dayIdx = 0 消费进 coreSpotDayKey='2026-12-12'，并安排真实 city.slots[0]
    const saturday = utcFromBeijing(2026, 12, 12, 9, 0);
    wMeals.clock.v = saturday;
    await wMeals.world.rebuildPlan(saturday, 'full', 0, WUHAN);
    const satActs = wMeals.world.plan.beats.filter((b) => b.kind === 'activity');
    assert.ok(satActs.length > 0, '周六应正常安排核心景点');
    assert.ok(satActs[0].what.includes(satActs[0].spot) && spotText(WUHAN, 0, 0).includes(satActs[0].spot), '周六必须从第 1 个核心景点接上，而非跳过一周');
    assert.equal(wMeals.world.st.coreSpotDayKey, '2026-12-12');
  } finally {
    wMeals.done();
  }

  // 2）casual：周一保留 activity 节点用于补记/补图/摘要，但全部源自 genericSpots（不占 city.slots）
  const wCasual = await bootWorld({
    startAt: monday,
    cfgOverrides: { waitMode: false, weekdaySpotMode: 'casual' },
    stateSeed: {
      phase: 'staying',
      hereId: 'wuhan',
      tripStartedAt: monday.toISOString(),
      stayStartedAt: utcFromBeijing(2026, 12, 7, 1, 0).toISOString(),
      stayDateKey: '2026-12-07',
      tripVisited: ['wuhan'],
    },
  });
  try {
    await wCasual.world.rebuildPlan(monday, 'full', 0, WUHAN);
    const coreSpotNames = new Set(WUHAN.slots.map((s) => s.replace(/（[^）]*）/g, '').trim()));
    const monActs = wCasual.world.plan.beats.filter((b) => b.kind === 'activity');
    assert.ok(monActs.length >= 1, 'casual 工作日应有轻度随逛活动');
    for (const a of monActs) {
      assert.ok(!a.spot || !coreSpotNames.has(a.spot), `casual 活动不得占用核心地标：${a.spot ?? a.what}`);
    }
    assert.equal(wCasual.world.st.coreSpotDayKey ?? null, null, 'casual 工作日不得标记 coreSpotDayKey');
    assert.equal(wCasual.world.st.spotDaysConsumed ?? 0, 0, 'casual 不消耗 spotDaysConsumed');

    // 同一天再按周六重建时，dayIdx 仍从 0 起步
    const saturday = utcFromBeijing(2026, 12, 12, 9, 0);
    wCasual.clock.v = saturday;
    await wCasual.world.rebuildPlan(saturday, 'full', 0, WUHAN);
    const satActs = wCasual.world.plan.beats.filter((b) => b.kind === 'activity');
    assert.ok(satActs.length > 0 && spotText(WUHAN, 0, 0).includes(satActs[0].spot), '周末应从武汉第 1 个核心景点起步');
  } finally {
    wCasual.done();
  }
});
