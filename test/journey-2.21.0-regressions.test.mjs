/**
 * Journey v2.21.0 三簇生产 Bug 的回归测试（ponytail 最小修复）。
 *
 * Bug-1 返程归家死锁 / 中转城观光日程矛盾
 * Bug-2 重启重复补发旧 journey.beat + 时间倒退 / 文案时刻偏差
 * Bug-3 journey_eat 改餐次重复排餐导致饱食双增
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { initialState, StateStore } = await import('../src/state.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { beatText } = await import('../src/helpers.ts');
const { fmtHour } = await import('../src/plan/dayplan.ts');

function fakeHost() {
  const events = [];
  return {
    events,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { const env = { ...e, blobs: [] }; events.push(env); return env; },
    pushDeferred: () => {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

function tickets(dir) {
  const d = join(dir, 'life-spend');
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((n) => n.endsWith('.json'))
    .map((n) => JSON.parse(readFileSync(join(d, n), 'utf8')));
}

function stubFetch(pois) {
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ status: '1', pois }),
  });
  return () => { globalThis.fetch = real; };
}

const okPois = [
  { name: '巷口老灶面馆', address: '渝中区民生路', type: '餐饮服务;中餐厅;面馆', biz_ext: { rating: '4.5' } },
];

/** 重庆（UTC+8）停留态，时间可推进；返回 setNow 用于同一实例上连续发两次 journey_eat。 */
async function seat(iso, dateKey, state = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-2210-'));
  writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
  let cur = new Date(iso);
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', amapKey: 'test-key' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => cur,
  });
  w.st = {
    ...w.st,
    phase: 'staying', hereId: 'chongqing', currentCityId: 'chongqing',
    stayStartedAt: new Date(cur.getTime() - 6 * 3_600_000).toISOString(),
    stayDateKey: dateKey,
    tripStartedAt: '2026-11-01T00:00:00Z',
    ...state,
  };
  await w.rebuildPlan(cur, 'full', 0);
  return { w, dir, setNow: (d) => { cur = d; } };
}

/** 从落盘 state 起一个新实例（模拟冷重启），可读回 sentBeatKeys / planPatches / scheduledMeals。 */
async function cold(dir, iso) {
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', amapKey: 'test-key' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date(iso),
  });
  return w;
}

/* ---------------- Bug-1：返程归家 / 中转城 ---------------- */

test('Bug-1 白天抵中转城，睡过一夜次日 08:05 立刻发车（不再锁 24–45 小时）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-2210-b1-'));
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    phase: 'staying', hereId: 'dalian', homeId: 'lanzhou',
    returning: true, returnReason: 'done',
    // Day1 14:00 当地落地；Day2 的 stayDateKey 已由跨天 tick 写过，只差发车决策。
    stayStartedAt: '2026-11-09T06:00:00Z',
    stayDateKey: '2026-11-10', decidedOn: null,
  });
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' },
    dataDir: dir, botName: '大肥鱼', now: () => new Date('2026-11-10T00:05:00Z'),
  });
  await w.start(fakeHost());
  // Day2 08:05 当地，仅过 18 小时：stayDaysSoFar 仍为 0，但 stayDayIndex 已是 1。
  await w.stayTick(new Date('2026-11-10T00:05:00Z'));
  assert.equal(w.st.phase, 'traveling', `次日 08:05 还在中转城滞留（stayDayIndex=${w.stayDayIndex(new Date('2026-11-10T00:05:00Z'))}）`);
  assert.equal(w.st.leg?.toId, 'lanzhou', `次日发车该直返家，实际去了 ${w.st.leg?.toId}`);
  await w.stop?.();
});

test('Bug-1 返程中转城只排骨架日程，nowSummary 不开放景点候选池', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-2210-b1-'));
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    phase: 'staying', hereId: 'dalian', homeId: 'lanzhou',
    returning: true,
    stayStartedAt: '2026-11-09T06:00:00Z', stayDateKey: '2026-11-09',
  });
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', spotSchedulingMode: 'free' },
    dataDir: dir, botName: '大肥鱼', now: () => new Date('2026-11-09T06:30:00Z'),
  });
  await w.start(fakeHost());
  assert.equal(w.plan.beats.filter((b) => b.kind === 'activity').length, 0, '中转城不该自动排观光景点');
  assert.equal(w.plan.beats.filter((b) => b.kind === 'night').length, 0, '中转城不该自动排酒店夜游');
  assert.ok(w.plan.lodging, 'bare 也不能把 plan.lodging 置空（单 37 住宿账本契约）');
  const summary = w.nowSummary();
  assert.match(summary, /返程中转/, `nowSummary 没标返程中转：${summary}`);
  assert.doesNotMatch(summary, /开放候选池/, '中转城不该向她开放景点候选池');
  await w.stop?.();
});

test('Bug-1 到达日中转城在 auto 模式下也不排景点/夜游（P0-2）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-2210-b1-auto-'));
  new StateStore(dir).save({
    ...initialState('beijing'),
    phase: 'staying', hereId: 'dalian', homeId: 'beijing',
    returning: true,
    stayStartedAt: '2026-11-09T06:00:00Z', // 当地 14:00 落地
    stayDateKey: '2026-11-09',
  });
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '北京', spotSchedulingMode: 'auto' },
    dataDir: dir, botName: '大肥鱼', now: () => new Date('2026-11-09T06:30:00Z'),
  });
  await w.start(fakeHost());
  assert.equal(w.plan.shape, 'arrival', '到达日落地应是 arrival shape');
  assert.equal(w.plan.beats.filter((b) => b.kind === 'activity').length, 0,
    `auto 模式到达日中转城仍排了景点：${JSON.stringify(w.plan.beats.filter((b) => b.kind === 'activity').map((b) => b.what))}`);
  assert.equal(w.plan.beats.filter((b) => b.kind === 'night').length, 0, 'auto 模式到达日中转城仍排了酒店夜游');
  assert.ok(w.plan.lodging, 'bare 不能把 plan.lodging 置空');
  await w.stop?.();
});

/* ---------------- Bug-2：重启重发 / 时间倒退 ---------------- */

test('Bug-2 单调水位拦住重启后回落到 14:30 的旧 beat，lastBeatKey 不回退', async () => {
  const { w } = await seat('2026-11-09T03:20:00Z', '2026-11-09');
  const events = fakeHost();
  await w.start(events);
  const at = cityById('chongqing');
  w.plan = { ...w.plan, beats: [{ at: 14.5, kind: 'beat', what: '滨海路' }] };
  w.st = {
    ...w.st,
    lastBeatKey: '2026-11-09|beat|15.5',
    sentBeatKeys: ['2026-11-09|beat|15.5'],
  };
  const before = events.events.filter((e) => e.type === 'journey.beat').length;
  await w.advanceBeats(new Date('2026-11-09T08:09:00Z'), at, 16.15, '2026-11-09');
  assert.equal(events.events.filter((e) => e.type === 'journey.beat').length, before, '旧 14:30 被重发了');
  assert.equal(w.st.lastBeatKey, '2026-11-09|beat|15.5', 'lastBeatKey 被回退了');
  await w.stop?.();
});

test('Bug-2 持久去重：sentBeatKeys 命中时即使 lastBeatKey 被清也不重发', async () => {
  const { w } = await seat('2026-11-09T03:20:00Z', '2026-11-09');
  const events = fakeHost();
  await w.start(events);
  const at = cityById('chongqing');
  w.plan = { ...w.plan, beats: [{ at: 14.5, kind: 'beat', what: '滨海路' }] };
  w.st = { ...w.st, lastBeatKey: null, sentBeatKeys: ['2026-11-09|beat|14.5'] };
  const before = events.events.filter((e) => e.type === 'journey.beat').length;
  await w.advanceBeats(new Date('2026-11-09T08:09:00Z'), at, 16.15, '2026-11-09');
  assert.equal(events.events.filter((e) => e.type === 'journey.beat').length, before, 'sentBeatKeys 没挡住重发');
  await w.stop?.();
});

test('Bug-2 文案报实际当地时刻，滞后补发括注原定；fmtHour 分钟进位', async () => {
  const { w } = await seat('2026-11-09T03:20:00Z', '2026-11-09');
  const t1 = beatText(cityById('chongqing'), w.plan, 'lunch', 16.25, '午饭', undefined, 16.236);
  assert.match(t1, /十六点十四分/, `应报实际时刻，实际：${t1}`);
  assert.doesNotMatch(t1, /十六点十五分/);
  const t2 = beatText(cityById('chongqing'), w.plan, 'lunch', 14.5, '午饭', undefined, 16.15);
  assert.match(t2, /十六点九分/, `滞后补发报实际时刻：${t2}`);
  assert.match(t2, /原定 十四点半/, `滞后补发要括注原定时刻：${t2}`);
  assert.equal(fmtHour(16.995), '十七点', `分钟进位错了：${fmtHour(16.995)}`);
  await w.stop?.();
});

test('Bug-2 到达日当天冷重启沿用 arrival shape 与到达时刻', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-2210-b2-'));
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    phase: 'staying', hereId: 'chongqing', homeId: 'lanzhou',
    stayStartedAt: '2026-11-09T03:30:00Z', // 当地 11:30
    stayDateKey: '2026-11-09',
  });
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' },
    dataDir: dir, botName: '大肥鱼', now: () => new Date('2026-11-09T08:09:00Z'), // 当地 16:09
  });
  await w.start(fakeHost());
  assert.equal(w.plan.shape, 'arrival', '到达日重启应沿用 arrival，不是 full');
  assert.equal(w.plan.beats.filter((b) => b.kind === 'breakfast').length, 0, 'arrival 不该凭空多出早饭节拍');
  await w.stop?.();
});

/* ---------------- Bug-3：journey_eat 重复排餐 ---------------- */

test('Bug-3 同菜提前改点：11:20 午饭 → 11:22 改 11:30，只剩一格一顿', async () => {
  const { w, dir, setNow } = await seat('2026-11-09T03:20:00Z', '2026-11-09');
  const restore = stubFetch(okPois);
  try {
    const eat = w.tools().find((t) => t.name === 'journey_eat');
    let r = await eat.handler({ dish: '海肠捞饭', time: '午饭' });
    assert.equal(r.isError, undefined, `第一次调用失败：${r.text}`);
    const meals = w.st.lifeEffectLedger.scheduledMeals;
    assert.equal(meals.length, 1);
    const id = meals[0].mealId;
    assert.equal(w.plan.beats.filter((b) => b.kind === 'lunch').length, 1);

    setNow(new Date('2026-11-09T03:22:00Z'));
    r = await eat.handler({ dish: '海肠捞饭', time: '11:30' });
    assert.equal(r.isError, undefined, `第二次调用失败：${r.text}`);
    assert.match(r.text, /改点/, `回执该说明是改点：${r.text}`);
    const after = w.st.lifeEffectLedger.scheduledMeals;
    assert.equal(after.length, 1, `预约该只有一条：${JSON.stringify(after)}`);
    assert.equal(after[0].mealId, id, '应复用原 mealId 原地改点');
    assert.equal(after[0].at, 11.5);
    assert.equal(after[0].mealPeriod, 'lunch');
    const lunches = w.plan.beats.filter((b) => b.kind === 'lunch');
    assert.equal(lunches.length, 1, `午饭只该一格：${JSON.stringify(lunches)}`);
    assert.equal(lunches[0].at, 11.5, '12:30 的午饭格没挪到 11:30');

    await w.advanceBeats(new Date('2026-11-09T03:31:00Z'), cityById('chongqing'), 11.52, '2026-11-09');
    await w.advanceBeats(new Date('2026-11-09T04:31:00Z'), cityById('chongqing'), 12.52, '2026-11-09');
    const due = tickets(dir).filter((x) => x.note === '旅途正餐');
    assert.equal(due.length, 1, `只该一张 food 条子：${JSON.stringify(tickets(dir))}`);
    assert.equal(due[0].vitalsDelta.food, 30);
  } finally {
    restore();
    await w.stop?.();
  }
});

test('Bug-3 同餐次换菜改点：原地覆写，到点只结算一次', async () => {
  const { w, setNow } = await seat('2026-11-09T03:20:00Z', '2026-11-09');
  const restore = stubFetch(okPois);
  try {
    const eat = w.tools().find((t) => t.name === 'journey_eat');
    await eat.handler({ dish: '海肠捞饭', time: '午饭' });
    const id = w.st.lifeEffectLedger.scheduledMeals[0].mealId;
    setNow(new Date('2026-11-09T03:22:00Z'));
    await eat.handler({ dish: '烤鱼', time: '11:30' });
    const after = w.st.lifeEffectLedger.scheduledMeals;
    assert.equal(after.length, 1, `换菜不该追加预约：${JSON.stringify(after)}`);
    assert.equal(after[0].mealId, id);
    assert.equal(after[0].dish, '烤鱼', '菜名没原地覆写');
    assert.equal(w.plan.beats.filter((b) => b.kind === 'lunch').length, 1);
  } finally {
    restore();
    await w.stop?.();
  }
});

test('Bug-3 不同餐次与加餐互不误杀：早/午/晚 + 2 次加餐各自生效', async () => {
  // 当地 06:00（2026-11-08T22:00Z）—— 五顿都还没到点。
  const { w, dir } = await seat('2026-11-08T22:00:00Z', '2026-11-09');
  const restore = stubFetch(okPois);
  try {
    const eat = w.tools().find((t) => t.name === 'journey_eat');
    for (const [dish, time] of [
      ['包子', '08:00'], ['海肠捞饭', '11:30'], ['牛肉面', '15:30'], ['烤鱼', '18:30'], ['烧烤', '22:00'],
    ]) {
      const r = await eat.handler({ dish, time });
      assert.equal(r.isError, undefined, `${time} 排餐失败：${r.text}`);
    }
    assert.equal(w.st.lifeEffectLedger.scheduledMeals.length, 5, '五顿该各自独立预约');
    const at = cityById('chongqing');
    for (const h of [8.02, 11.52, 15.52, 18.52, 22.02]) {
      const iso = new Date(Date.parse('2026-11-08T22:00:00Z') + (h - 6) * 3_600_000);
      await w.advanceBeats(iso, at, h, '2026-11-09');
    }
    const meals = tickets(dir).filter((x) => x.note === '旅途正餐');
    /* 预约餐统一走 label='旅途正餐' 这张条子 —— 五顿都得各出一张，互不覆盖（其余酒店票不算）。 */
    assert.equal(meals.length, 5, `早/午/晚 + 2 次加餐应各结算一次：${JSON.stringify(meals.map((x) => x.note))}`);
    assert.equal(w.st.lifeEffectLedger.scheduledMeals.length, 0, '五顿都该出账');
  } finally {
    restore();
    await w.stop?.();
  }
});

test('Bug-3 改点到 11:30 后冷重启，applyPlanPatches 不让 12:30 复活', async () => {
  const { w, dir, setNow } = await seat('2026-11-09T03:20:00Z', '2026-11-09', {
    // 到达日就是当天 11:20 —— 冷重启才会用 arrival shape 重建出 12:30 那格原生午饭。
    stayStartedAt: '2026-11-09T03:20:00Z',
  });
  const restore = stubFetch(okPois);
  try {
    const eat = w.tools().find((t) => t.name === 'journey_eat');
    await eat.handler({ dish: '海肠捞饭', time: '午饭' });
    setNow(new Date('2026-11-09T03:22:00Z'));
    await eat.handler({ dish: '海肠捞饭', time: '11:30' });
  } finally {
    restore();
    await w.stop?.();
  }
  const w2 = await cold(dir, '2026-11-09T03:25:00Z');
  await w2.start(fakeHost());
  const lunches = w2.plan.beats.filter((b) => b.kind === 'lunch');
  assert.equal(lunches.length, 1, `重启后午饭该只有一格：${JSON.stringify(lunches)}`);
  assert.equal(lunches[0].at, 11.5, '12:30 的午饭格复活了');
  assert.equal(w2.st.lifeEffectLedger.scheduledMeals.length, 1, '重启后预约也不该复活成两条');
  await w2.stop?.();
});

test('Bug-3 过去时刻改点被拒，原生午饭不倒拨也不当场发饱腹（P1-2）', async () => {
  // 当地 12:00（原生午饭 12:30），改到 11:30 —— 已经过去 30 分钟。
  const { w, dir } = await seat('2026-11-09T04:00:00Z', '2026-11-09');
  const restore = stubFetch(okPois);
  try {
    const r = await w.tools().find((t) => t.name === 'journey_eat').handler({ dish: '火锅', time: '11:30' });
    assert.equal(r.isError, true, `过去时刻该被拒：${r.text}`);
    const lunch = w.plan.beats.find((b) => b.kind === 'lunch');
    assert.equal(lunch?.at, 12.5, `原生午饭被倒拨到 ${lunch?.at}`);
    assert.equal(tickets(dir).filter((x) => x.note === '旅途正餐').length, 0, '不该当场发饱腹');
    assert.equal(w.st.lifeEffectLedger.scheduledMeals.length, 0, '报错不该留下预约');
  } finally {
    restore();
    await w.stop?.();
  }
});

test('Bug-3 到达日 19:30 晚饭传「晚饭」不被倒拨到已过去的 18:30（P1-2）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-2210-b3-dinner-'));
  writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', amapKey: 'test-key', spotSchedulingMode: 'auto' },
    dataDir: dir, botName: '大肥鱼', now: () => new Date('2026-11-09T10:45:00Z'), // 当地 18:45
  });
  w.st = { ...w.st, phase: 'staying', hereId: 'chongqing', stayStartedAt: '2026-11-09T09:30:00Z', stayDateKey: '2026-11-09' };
  await w.rebuildPlan(new Date('2026-11-09T09:30:00Z'), 'arrival', 17.5);
  const before = w.plan.beats.find((b) => b.kind === 'dinner')?.at;
  const restore = stubFetch(okPois);
  try {
    const r = await w.tools().find((t) => t.name === 'journey_eat').handler({ dish: '火锅', time: '晚饭' });
    const after = w.plan.beats.find((b) => b.kind === 'dinner')?.at;
    assert.equal(after, before, `晚饭被倒拨：${before} → ${after}；回执 ${r.text}`);
    assert.equal(tickets(dir).filter((x) => x.note === '旅途正餐').length, 0, '不该当场发饱腹');
  } finally {
    restore();
    await w.stop?.();
  }
});

test('Bug-3 报错调用不销毁原有合法预约（P1-3）', async () => {
  const { w } = await seat('2026-11-09T03:20:00Z', '2026-11-09');
  const restore = stubFetch(okPois);
  try {
    const eat = w.tools().find((t) => t.name === 'journey_eat');
    await eat.handler({ dish: '海肠捞饭', time: '午饭' });
    const id = w.st.lifeEffectLedger.scheduledMeals[0].mealId;
    const rErr = await eat.handler({ dish: '海肠捞饭', time: '09:00' }); // 过去时刻 → 报错
    assert.equal(rErr.isError, true, `09:00 在 11:20 该报错：${rErr.text}`);
    const meals = w.st.lifeEffectLedger.scheduledMeals;
    assert.equal(meals.length, 1, `报错把合法午饭预约清掉了：${JSON.stringify(meals)}`);
    assert.equal(meals[0].mealId, id, '原预约的 mealId 被换了');
    assert.equal(meals[0].at, 12.5);
  } finally {
    restore();
    await w.stop?.();
  }
});

test('Bug-3 同菜跨早餐/晚餐不互相删除（P1-3）', async () => {
  // 当地 06:00（2026-11-08T22:00Z）—— 两顿都还没到点。
  const { w } = await seat('2026-11-08T22:00:00Z', '2026-11-09');
  const restore = stubFetch(okPois);
  try {
    const eat = w.tools().find((t) => t.name === 'journey_eat');
    await eat.handler({ dish: '牛肉面', time: '早饭' });
    await eat.handler({ dish: '牛肉面', time: '晚饭' });
    const meals = w.st.lifeEffectLedger.scheduledMeals;
    assert.equal(meals.length, 2, `同菜跨餐次不该互相删除：${JSON.stringify(meals)}`);
    assert.deepEqual(meals.map((m) => m.mealPeriod).sort(), ['breakfast', 'dinner']);
  } finally {
    restore();
    await w.stop?.();
  }
});
