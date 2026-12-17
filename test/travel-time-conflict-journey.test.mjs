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
