/**
 * 旅行当地时间 / 读条冲突 —— Journey 侧配合修复（单 28）。
 *
 * 场景：洛杉矶当地 2026-12-16 21:35，life 正在读条「喝下午茶」（至 22:15 当地）。
 * 1. advanceBeats 不得推 hotel 节拍，也不得递「回酒店洗漱保底」五维票；
 * 2. 读条结束后下一拍只补推一次、只递一次保底票；
 * 3. busy 时 nowSummary 不出现自相矛盾的「该睡了」「回酒店后写一条」；
 * 4. 非 busy（当地 23:00、life 空闲）行为保持旧状；
 * 5. syncPlanWithLife / adjustPlanForLife 在 busy 覆盖 hotel/night 时顺延标注。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { adjustPlanForLife } = await import('../src/world-plan.ts');

const LA = cityById('losangeles');
const DATE = '2026-12-16';
const T_2135 = new Date('2026-12-17T05:35:00Z'); // 洛杉矶 12-16 21:35（PST）
const T_2220 = new Date('2026-12-17T06:20:00Z'); // 洛杉矶 12-16 22:20
const T_2240 = new Date('2026-12-17T06:40:00Z'); // 洛杉矶 12-16 22:40
const T_2300 = new Date('2026-12-17T07:00:00Z'); // 洛杉矶 12-16 23:00

function writeLifePublic(dir, now, activity = null) {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    updatedAt: now.toISOString(),
    asleepUntil: '',
    activity,
    vitals: { food: 70, energy: 80, clean: 80, fun: 60, social: 60, fitness: 25 },
  }), 'utf8');
}

function teaActivity(until = '2026-12-17T06:15:00.000Z') {
  return {
    id: 'tea',
    kind: 'act',
    label: '喝下午茶',
    from: '2026-12-17T05:30:00.000Z',
    until, // 默认洛杉矶 12-16 22:15（PST，UTC-8）
    occupiesPlace: true,
  };
}

function fakeHost() {
  const events = [];
  return {
    events,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      const env = { ...e, blobs: [], cursor: events.length + 1 };
      events.push(env);
      return env;
    },
    pushDeferred: () => {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

function deferredHost() {
  const events = [];
  const deferred = [];
  return {
    events,
    deferred,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      const env = { ...e, blobs: [], cursor: events.length + 1 };
      events.push(env);
      return env;
    },
    pushDeferred(job) {
      deferred.push(job);
    },
    store: {},
    drainPendingEvents: async () => [],
  };
}

function makePlan() {
  return {
    dateKey: DATE,
    cityId: LA.id,
    sunriseHour: 6.8,
    sunsetHour: 16.8,
    shape: 'full',
    nightOption: null,
    weather: null,
    commute: { trips: 0, price: 0, modes: [] },
    extras: { items: [], price: 0 },
    neighbors: [],
    pool: 0,
    invites: [],
    lodging: {
      tier: 'comfort', kind: '连锁商务酒店', name: '测试酒店',
      price: 520, feel: '房间干净，床软硬适中。',
    },
    beats: [
      { at: 18.5, kind: 'dinner', what: '晚饭，墨西哥卷饼' },
      { at: 21.5, kind: 'hotel', what: '回舒适型连锁酒店。房间干净，床软硬适中。' },
      { at: 23.0, kind: 'sleep', what: '睡' },
    ],
  };
}

function boot(clockRef) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-travel-time-'));
  writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
  writeFileSync(join(dir, 'life-diary.json'), '{}', 'utf8');
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => clockRef.now,
  });
  const host = fakeHost();
  w.host = host;
  w.st = {
    ...w.st,
    phase: 'staying',
    hereId: LA.id,
    stayDateKey: DATE,
    tripStartedAt: '2026-12-10T00:00:00.000Z',
    arrivedAt: '2026-12-15T00:00:00.000Z',
    lastBeatKey: `${DATE}|dinner|18.5`,
    rest: null,
    pledge: null,
    lifeEffectLedger: { sentKeys: [], bathDoneDays: [], scheduledMeals: [] },
  };
  w.plan = makePlan();
  return { w, dir, host };
}

function tickets(dir) {
  const d = join(dir, 'life-spend');
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((n) => n.endsWith('.json'))
    .map((n) => JSON.parse(readFileSync(join(d, n), 'utf8')));
}

test('LA 21:35 life 喝下午茶读条中：advanceBeats 不推 hotel、不递洗漱保底；until 后只补一次', async () => {
  const clockRef = { now: T_2135 };
  const { w, dir, host } = boot(clockRef);
  try {
    writeLifePublic(dir, clockRef.now, teaActivity());
    await w.advanceBeats(clockRef.now, LA, 21 + 35 / 60, DATE);

    assert.equal(host.events.length, 0, `读条中不应推任何事件：${JSON.stringify(host.events.map((e) => e.text))}`);
    assert.equal(tickets(dir).filter((t) => t.note === '回酒店洗漱保底').length, 0, '读条中不得递洗漱保底票');
    assert.equal(w.st.lastBeatKey, `${DATE}|dinner|18.5`, '方案 A：busy 时不推进 lastBeatKey，不补发旧台词');

    /* 读条结束（22:15）后 22:20：允许按届时状态补推一次；再拍不重复。 */
    clockRef.now = T_2220;
    writeLifePublic(dir, clockRef.now, null);
    await w.advanceBeats(clockRef.now, LA, 22 + 20 / 60, DATE);
    const beats = host.events.filter((e) => e.type === 'journey.beat');
    assert.equal(beats.length, 1, `读条结束后应只推一次：${JSON.stringify(beats.map((e) => e.text))}`);
    assert.match(beats[0].text, /回舒适型连锁酒店/, '应按新一拍补出酒店节点');
    assert.equal(tickets(dir).filter((t) => t.note === '回酒店洗漱保底').length, 1, '读条结束后结算且只结算一次保底票');
    assert.equal(w.st.lastBeatKey, `${DATE}|hotel|21.5`);
    assert.equal(w.st.lifeEffectLedger.bathDoneDays.includes(`${DATE}|${LA.id}`), true, 'bathDoneDays 账本同步记下');

    clockRef.now = T_2240;
    writeLifePublic(dir, clockRef.now, null);
    await w.advanceBeats(clockRef.now, LA, 22 + 40 / 60, DATE);
    assert.equal(host.events.filter((e) => e.type === 'journey.beat').length, 1, '再拍不得重复推');
    assert.equal(tickets(dir).filter((t) => t.note === '回酒店洗漱保底').length, 1, '保底票不得重复递');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('busy 时 nowSummary 含正在喝下午茶/顺延，不含该睡了与回酒店后写一条', () => {
  const clockRef = { now: T_2300 };
  const { w, dir } = boot(clockRef);
  try {
    writeLifePublic(dir, clockRef.now, teaActivity('2026-12-17T07:45:00.000Z'));
    const s = w.nowSummary();
    assert.match(s, /正在喝下午茶/, `busy 行缺失：\n${s}`);
    assert.match(s, /顺延/, `busy 行应说明顺延：\n${s}`);
    assert.doesNotMatch(s, /该睡了/, `busy 时不该催睡：\n${s}`);
    assert.doesNotMatch(s, /回酒店后写一条/, `busy 时不该说回酒店后写：\n${s}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('非 busy（LA 当地 23:00、life 空闲）nowSummary 保持旧行为', () => {
  const clockRef = { now: T_2300 };
  const { w, dir } = boot(clockRef);
  try {
    writeLifePublic(dir, clockRef.now, null);
    const s = w.nowSummary();
    assert.match(s, /该睡了/, `非 busy 空日程仍应提示睡：\n${s}`);
    assert.match(s, /回酒店后写一条/, `非 busy 深夜仍应提示写完日记：\n${s}`);
    assert.doesNotMatch(s, /正在喝下午茶/, '没有读条时不该编 busy 行');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('adjustPlanForLife：busyUntil 覆盖 hotel/night 时顺延到读条结束之后并标注', () => {
  const plan = makePlan();
  plan.beats = [
    { at: 18.5, kind: 'dinner', what: '晚饭' },
    { at: 20.25, kind: 'night', what: '夜里逛夜市' },
    { at: 21.5, kind: 'hotel', what: '回酒店' },
    { at: 23.0, kind: 'sleep', what: '睡' },
  ];
  const r = adjustPlanForLife(plan, {
    localNow: 21 + 35 / 60,
    pushedAt: 18.5,
    busyUntilHour: 22.25,
    busyActId: 'tea',
    isHotelAct: false,
    needsCare: false,
  });
  assert.equal(r.changed, true, '覆盖 hotel/night 应产生顺延改动');
  const hotel = r.plan.beats.find((b) => b.kind === 'hotel');
  const night = r.plan.beats.find((b) => b.kind === 'night');
  assert.ok(hotel && hotel.at > 22.25, `hotel 应顺延到读条结束之后，实际 ${hotel?.at}`);
  assert.ok(night && night.at > 22.25, `night 应顺延到读条结束之后，实际 ${night?.at}`);
  assert.equal(hotel.deferredByLife, true);
  assert.equal(night.deferredByLife, true);
  /* 历史红线不碰。 */
  assert.equal(r.plan.beats.find((b) => b.kind === 'dinner').at, 18.5);
});

test('advanceBeats：读条跨过 sleep 时仍不提前递酒店洗漱保底票，读条后结算一次', async () => {
  const clockRef = { now: new Date('2026-12-17T07:05:00Z') }; // LA 23:05
  const { w, dir, host } = boot(clockRef);
  try {
    writeLifePublic(dir, clockRef.now, {
      id: 'tea', kind: 'act', label: '喝下午茶',
      from: '2026-12-17T06:55:00.000Z',
      until: '2026-12-17T07:35:00.000Z', // LA 23:35
      occupiesPlace: true,
    });
    await w.advanceBeats(clockRef.now, LA, 23 + 5 / 60, DATE);
    assert.equal(host.events.filter((e) => e.type === 'journey.beat').length, 0, '读条中不补发酒店旧台词');
    assert.equal(tickets(dir).filter((t) => t.note === '回酒店洗漱保底').length, 0, '读条中不递保底票');

    clockRef.now = new Date('2026-12-17T07:40:00Z'); // LA 23:40，读条结束
    writeLifePublic(dir, clockRef.now, null);
    await w.advanceBeats(clockRef.now, LA, 23 + 40 / 60, DATE);
    assert.equal(host.events.filter((e) => e.type === 'journey.beat').length, 0, 'sleep 仍不单独叫醒');
    assert.equal(tickets(dir).filter((t) => t.note === '回酒店洗漱保底').length, 1, '读条结束后保底票结算一次');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ *
 * 单 28 复验返修 R2-R4 / N3
 * ------------------------------------------------------------------ */

const T_1905 = new Date('2026-12-17T03:05:00Z'); // 洛杉矶 12-16 19:05
const T_2040 = new Date('2026-12-17T04:40:00Z'); // 洛杉矶 12-16 20:40

function lifeActivity({ id = 'tea', label = '喝下午茶', from, until, occupiesPlace = true }) {
  return { id, kind: 'act', label, from, until, occupiesPlace };
}

test('R2：读条中自由 beat「去泡汤」不推事件、不写 life-spend、不推进 lastBeatKey；读条后只结算一次', async () => {
  const clockRef = { now: T_2135 };
  const { w, dir, host } = boot(clockRef);
  try {
    w.plan = {
      ...makePlan(),
      beats: [
        { at: 18.5, kind: 'dinner', what: '晚饭，墨西哥卷饼' },
        { at: 21.55, kind: 'beat', what: '去泡汤' },
        { at: 23.0, kind: 'sleep', what: '睡' },
      ],
    };
    writeLifePublic(dir, clockRef.now, teaActivity());
    await w.advanceBeats(clockRef.now, LA, 21 + 35 / 60, DATE);

    assert.equal(host.events.length, 0, `读条中自由 beat 不应推事件：${JSON.stringify(host.events.map((e) => e.text))}`);
    assert.equal(tickets(dir).length, 0, `读条中自由 beat 不应写 life-spend：${JSON.stringify(tickets(dir))}`);
    assert.equal(w.st.lastBeatKey, `${DATE}|dinner|18.5`, '读条中不推进 lastBeatKey（否则该格被永久吞掉）');

    clockRef.now = T_2220;
    writeLifePublic(dir, clockRef.now, null);
    await w.advanceBeats(clockRef.now, LA, 22 + 20 / 60, DATE);
    assert.equal(host.events.filter((e) => e.type === 'journey.beat').length, 1, '读条结束后应只补推一次');
    assert.equal(tickets(dir).length, 1, `读条结束后应只结算一次：${JSON.stringify(tickets(dir))}`);
    assert.match(tickets(dir)[0].note, /泡汤/, '按自由格泡汤票结算');
    assert.equal(w.st.lastBeatKey, `${DATE}|beat|21.55`);

    clockRef.now = T_2240;
    writeLifePublic(dir, clockRef.now, null);
    await w.advanceBeats(clockRef.now, LA, 22 + 40 / 60, DATE);
    assert.equal(host.events.filter((e) => e.type === 'journey.beat').length, 1, '再拍不重复推');
    assert.equal(tickets(dir).length, 1, '再拍不重复结算');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R2：读条中自由 beat「夜里散步」同样避让；读条后只推一次', async () => {
  const clockRef = { now: T_2135 };
  const { w, dir, host } = boot(clockRef);
  try {
    w.plan = {
      ...makePlan(),
      beats: [
        { at: 18.5, kind: 'dinner', what: '晚饭，墨西哥卷饼' },
        { at: 21.55, kind: 'beat', what: '夜里散步' },
        { at: 23.0, kind: 'sleep', what: '睡' },
      ],
    };
    writeLifePublic(dir, clockRef.now, teaActivity());
    await w.advanceBeats(clockRef.now, LA, 21 + 35 / 60, DATE);
    assert.equal(host.events.length, 0, '读条中不推自由 beat');
    assert.equal(w.st.lastBeatKey, `${DATE}|dinner|18.5`, '不推进 lastBeatKey');

    clockRef.now = T_2220;
    writeLifePublic(dir, clockRef.now, null);
    await w.advanceBeats(clockRef.now, LA, 22 + 20 / 60, DATE);
    assert.equal(host.events.filter((e) => e.type === 'journey.beat').length, 1, '读条后补推一次');
    assert.equal(w.st.lastBeatKey, `${DATE}|beat|21.55`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R2 例外：读条中餐食自由 beat 仍放行并只反哺一次', async () => {
  const clockRef = { now: T_2135 };
  const { w, dir, host } = boot(clockRef);
  try {
    w.plan = {
      ...makePlan(),
      beats: [
        { at: 18.5, kind: 'dinner', what: '晚饭，墨西哥卷饼' },
        { at: 21.0, kind: 'beat', what: '去夜市吃烧烤' },
        { at: 23.0, kind: 'sleep', what: '睡' },
      ],
    };
    writeLifePublic(dir, clockRef.now, teaActivity());
    await w.advanceBeats(clockRef.now, LA, 21 + 35 / 60, DATE);
    assert.equal(host.events.filter((e) => e.type === 'journey.beat').length, 1, '餐食自由 beat 读条中仍应推送');
    assert.equal(tickets(dir).filter((t) => t.note === '旅途加餐').length, 1, '餐食自由 beat 应反哺一次');
    assert.equal(w.st.lastBeatKey, `${DATE}|beat|21`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R3：读条中晚饭 journey.beat 不被 deferredRender 吞，餐票只写一次', async () => {
  const clockRef = { now: T_1905 };
  const { w, dir, host } = boot(clockRef);
  try {
    w.plan = {
      ...makePlan(),
      beats: [
        { at: 18.5, kind: 'dinner', what: '晚饭，墨西哥卷饼' },
        { at: 23.0, kind: 'sleep', what: '睡' },
      ],
    };
    w.st = { ...w.st, lastBeatKey: `${DATE}|lunch|12.5` };
    writeLifePublic(dir, clockRef.now, lifeActivity({
      from: '2026-12-17T02:30:00.000Z', // LA 18:30
      until: '2026-12-17T04:00:00.000Z', // LA 20:00
    }));
    await w.advanceBeats(clockRef.now, LA, 19 + 5 / 60, DATE);

    const beats = host.events.filter((e) => e.type === 'journey.beat');
    assert.equal(beats.length, 1, `读条中晚饭仍应推一次：${JSON.stringify(host.events.map((e) => e.text))}`);
    assert.match(beats[0].text, /晚饭/, '应是晚饭事件');
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 1, '餐票只写一次');
    assert.equal(w.st.lastBeatKey, `${DATE}|dinner|18.5`);

    await w.advanceBeats(clockRef.now, LA, 19 + 10 / 60, DATE);
    assert.equal(host.events.filter((e) => e.type === 'journey.beat').length, 1, '再拍不重复推');
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 1, '餐票不重复');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R3：宿主有 pushDeferred 时异步渲染读条中的晚饭也不吞', async () => {
  const clockRef = { now: T_1905 };
  const { w, dir } = boot(clockRef);
  const host = deferredHost();
  w.host = host;
  try {
    w.plan = {
      ...makePlan(),
      beats: [
        { at: 18.5, kind: 'dinner', what: '晚饭，墨西哥卷饼' },
        { at: 23.0, kind: 'sleep', what: '睡' },
      ],
    };
    w.st = { ...w.st, lastBeatKey: `${DATE}|lunch|12.5` };
    writeLifePublic(dir, clockRef.now, lifeActivity({
      from: '2026-12-17T02:30:00.000Z',
      until: '2026-12-17T04:00:00.000Z',
    }));
    await w.advanceBeats(clockRef.now, LA, 19 + 5 / 60, DATE);

    assert.equal(host.events.length, 0, '异步宿主先进入 deferred 队列');
    assert.equal(host.deferred.length, 1, '应有一条 deferred 渲染');
    const rendered = host.deferred[0].render();
    assert.ok(rendered && /晚饭/.test(rendered.text), `读条中异步渲染不应吞掉晚饭：${JSON.stringify(rendered)}`);
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 1, '餐票仍只写一次');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function busyEvening(w, dir, clockRef, from, until) {
  w.plan = {
    ...makePlan(),
    beats: [
      { at: 18.5, kind: 'dinner', what: '晚饭，墨西哥卷饼' },
      { at: 20.25, kind: 'night', what: '夜里逛夜市' },
      { at: 21.5, kind: 'hotel', what: '回舒适型连锁酒店。房间干净，床软硬适中。' },
      { at: 23.0, kind: 'sleep', what: '睡' },
    ],
  };
  writeLifePublic(dir, clockRef.now, lifeActivity({ from, until }));
}

test('R4：20:40 读条中 nowSummary 不把顺延酒店当下一站，无重复标点', () => {
  const clockRef = { now: T_2040 };
  const { w, dir } = boot(clockRef);
  try {
    busyEvening(w, dir, clockRef, '2026-12-17T04:00:00.000Z', '2026-12-17T06:15:00.000Z');
    const s = w.nowSummary();
    assert.match(s, /正在喝下午茶/, `busy 行缺失：\n${s}`);
    assert.doesNotMatch(s, /下一个点：[^\n]*回舒适型连锁酒店/, `读条到 22:15，21:30 酒店不应作为下一站：\n${s}`);
    assert.doesNotMatch(s, /已回酒店|路上回舒适型连锁酒店/, `20:40 不应已回酒店：\n${s}`);
    assert.doesNotMatch(s, /。。|。，|，。/, `不应出现重复/粘连标点：\n${s}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R4：21:35 读条至 23:45 跨 sleep，nowSummary 不含已回酒店/下一个点睡，todaySoFar 过滤顺延节拍', async () => {
  const clockRef = { now: T_2135 };
  const { w, dir } = boot(clockRef);
  try {
    busyEvening(w, dir, clockRef, '2026-12-17T05:00:00.000Z', '2026-12-17T07:45:00.000Z');
    const check = (s) => {
      assert.match(s, /正在喝下午茶/, `busy 行缺失：\n${s}`);
      assert.doesNotMatch(s, /已回酒店|路上回舒适型连锁酒店/, `顺延酒店不应算已发生：\n${s}`);
      assert.match(s, /原定 二十一点半 回舒适型连锁酒店/, `应说明原定酒店顺延：\n${s}`);
      assert.doesNotMatch(s, /下一个点：[^\n]*睡/, `23:00 睡落在读条期内不应作为下一个点：\n${s}`);
      assert.doesNotMatch(s, /。。|。，|，。/, `不应出现重复/粘连标点：\n${s}`);
    };
    check(w.nowSummary());

    /* syncPlanWithLife 后再看一遍，仍须一致。 */
    await w.syncPlanWithLife(clockRef.now, LA);
    check(w.nowSummary());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('N3：busyUntil 跨零点时 adjustPlanForLife 也标 deferredByLife 且不越界移动', () => {
  const plan = makePlan();
  plan.beats = [
    { at: 18.5, kind: 'dinner', what: '晚饭' },
    { at: 20.25, kind: 'night', what: '夜里逛夜市' },
    { at: 21.5, kind: 'hotel', what: '回酒店' },
    { at: 23.0, kind: 'sleep', what: '睡' },
  ];
  const r = adjustPlanForLife(plan, {
    localNow: 22 + 30 / 60,
    pushedAt: 18.5,
    busyUntilHour: 23.95,
    busyActId: 'tea',
    isHotelAct: false,
    needsCare: false,
  });
  assert.equal(r.changed, true, '跨零点 busy 也应标记');
  const hotel = r.plan.beats.find((b) => b.kind === 'hotel');
  const night = r.plan.beats.find((b) => b.kind === 'night');
  assert.equal(hotel.deferredByLife, true, 'hotel 应标 deferredByLife');
  assert.equal(night.deferredByLife, true, 'night 应标 deferredByLife');
  assert.equal(hotel.at, 21.5, '跨零点不硬拖到 24 点后');
  assert.equal(night.at, 20.25, '跨零点不硬拖到 24 点后');
});
