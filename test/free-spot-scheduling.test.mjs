/**
 * 单 33：景点留白自排（spotSchedulingMode 双默认、候选池与 spotVisits、
 * journey_set_slot 自排契约、幂等超时提醒/轻量兜底、WebUI/ENV 门禁）。
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld, JOURNEY_DESCRIBE } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { localMoment } = await import('../src/clock.ts');
const { planDay, buildOpenSpotPool, resolveSpotAvailability } = await import('../src/plan/dayplan.ts');

const origFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('offline'); };
after(() => { globalThis.fetch = origFetch; });

const LODGING = { tier: 'budget', kind: '快捷酒店', name: '测试客栈', price: 120, feel: '干净利落。' };
const CHENGDU = cityById('chengdu');
const COPENHAGEN = cityById('copenhagen');
const DATE = '2026-11-10';
const MONDAY = '2026-11-09';
/** 成都当地 2026-11-10 08:00（UTC+8）。 */
const AT_0800 = new Date('2026-11-10T00:00:00Z');

function localDate(now, city) {
  return localMoment(now, city.tz).dateKey;
}

function makeHost() {
  const events = [];
  return {
    events,
    host: {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => {
        const env = { ...e, cursor: events.length + 1, blobs: [] };
        events.push(env);
        return env;
      },
      pushDeferred() {},
      store: {},
      drainPendingEvents: async () => [],
    },
  };
}

/** 不启动定时器的普通 World，适用于纯方法 / rebuildPlan 测试。 */
function plainWorld(now, cfgOverrides = {}, stateOverrides = {}, cityId = 'chengdu') {
  const dir = mkdtempSync(join(tmpdir(), 'jr-free-'));
  const city = cityById(cityId);
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: 'lanzhou', ...cfgOverrides },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  w.st = {
    ...initialState('lanzhou'),
    phase: 'staying',
    hereId: cityId,
    stayDateKey: localDate(now, city),
    stayStartedAt: new Date(now.getTime() - 86_400_000).toISOString(),
    tripStartedAt: new Date(now.getTime() - 2 * 86_400_000).toISOString(),
    decidedOn: localDate(now, city),
    ...stateOverrides,
  };
  return { w, dir, cleanup: () => { rmSync(dir, { recursive: true, force: true }); } };
}

/** 启动带 host 的停留世界（模拟真实 tick 环境），可选先存档再启动。 */
async function bootStay({
  now = AT_0800,
  cityId = 'chengdu',
  cfgOverrides = {},
  stateOverrides = {},
} = {}) {
  const clock = { v: new Date(now) };
  const dir = mkdtempSync(join(tmpdir(), 'jr-free-boot-'));
  const city = cityById(cityId);
  const dateKey = localDate(clock.v, city);
  const seed = {
    ...initialState('lanzhou'),
    phase: 'staying',
    hereId: cityId,
    stayDateKey: dateKey,
    stayStartedAt: new Date(clock.v.getTime() - 86_400_000).toISOString(),
    tripStartedAt: new Date(clock.v.getTime() - 2 * 86_400_000).toISOString(),
    decidedOn: dateKey,
    ...stateOverrides,
  };
  new StateStore(dir).save(seed);
  const { events, host } = makeHost();
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: 'lanzhou', ...cfgOverrides },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => clock.v,
  });
  await w.start(host);
  return { w, dir, clock, events, host, city, dateKey };
}

async function reopenStay(dir, clock, cfgOverrides = {}) {
  const { events, host } = makeHost();
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: 'lanzhou', ...cfgOverrides },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => clock.v,
  });
  await w.start(host);
  return { w, events, host };
}

function tool(w, name) {
  const t = w.tools().find((x) => x.name === name);
  assert.ok(t, `缺少工具 ${name}`);
  return t;
}

function writeLife(dir, nowMs, patch) {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    updatedAt: new Date(nowMs).toISOString(),
    vitals: { food: 80, energy: 80, clean: 80, fun: 80, social: 60, fitness: 25 },
    ...patch,
  }), 'utf8');
}

/* ---------------------------------------------------------------------------
 * 判据 1：模式与兼容
 * ------------------------------------------------------------------------- */
test('判据1：planDay 缺省=auto；free 非 bare 只排骨架；bare 保持原样', () => {
  const base = {
    city: cityById('xian'),
    dateKey: DATE,
    shape: 'full',
    lodging: LODGING,
    weather: null,
    dayIndex: 0,
    rnd: () => 0.5,
  };
  const def = planDay(base);
  const explicitAuto = planDay({ ...base, spotSchedulingMode: 'auto' });
  assert.deepEqual(def, explicitAuto, 'planDay 缺省必须等价 auto');
  assert.ok(def.beats.some((b) => b.kind === 'activity'), 'auto 应自动排景点');

  const free = planDay({ ...base, spotSchedulingMode: 'free' });
  assert.equal(free.beats.some((b) => b.kind === 'activity'), false, 'free 非 bare 不得自动排 activity');
  const kinds = new Set(free.beats.map((b) => b.kind));
  for (const k of ['wake', 'breakfast', 'lunch', 'dinner', 'hotel', 'sleep']) {
    assert.ok(kinds.has(k), `free 骨架缺少 ${k}：${[...kinds].join(',')}`);
  }
  for (const k of kinds) {
    assert.ok(['wake', 'breakfast', 'lunch', 'dinner', 'hotel', 'sleep'].includes(k), `free 出现多余类型 ${k}`);
  }
  const bareFree = planDay({ ...base, bare: true, spotSchedulingMode: 'free' });
  const bareAuto = planDay({ ...base, bare: true, spotSchedulingMode: 'auto' });
  assert.deepEqual(bareFree, bareAuto, 'bare:true 行为必须与 auto 完全一致');
});

test('判据1：JourneyWorld 默认 free 骨架无自动 activity；显式 auto 自动排满', async () => {
  const { w: freeW, dir: d1, cleanup: c1 } = plainWorld(AT_0800);
  const { w: autoW, dir: d2, cleanup: c2 } = plainWorld(AT_0800, { spotSchedulingMode: 'auto' });
  try {
    assert.equal(freeW.cfg.spotSchedulingMode, 'free');
    assert.equal(JOURNEY_DEFAULTS().spotSchedulingMode, 'free');
    await freeW.rebuildPlan(AT_0800, 'full', 0);
    assert.equal(freeW.plan.beats.some((b) => b.kind === 'activity'), false, '运行时默认 free 不该自动排景点');
    await autoW.rebuildPlan(AT_0800, 'full', 0);
    assert.ok(autoW.plan.beats.some((b) => b.kind === 'activity'), '显式 auto 应沿用自动排满');
    const summary = freeW.nowSummary();
    assert.match(summary, /开放候选/);
    assert.match(summary, /武侯祠/);
    assert.match(summary, /街区|寺庙|山|本城/);
    const nowRes = await tool(freeW, 'journey_now').handler({});
    assert.match(nowRes.text, /开放候选/);
    assert.doesNotMatch(autoW.nowSummary(), /开放候选/, 'auto 模式不展示留白候选池');
  } finally {
    c1(); c2();
  }
});

/* ---------------------------------------------------------------------------
 * 判据 2：候选池与访问账本
 * ------------------------------------------------------------------------- */
test('判据2：buildOpenSpotPool 过滤闭馆/已访问/今日已排，约定置顶，最多 8 项带提示', () => {
  const monPool = buildOpenSpotPool(COPENHAGEN, MONDAY, {});
  assert.equal(resolveSpotAvailability('罗森堡宫与国王花园', 1).status, 'closed');
  assert.equal(monPool.some((x) => x.spot === '罗森堡宫与国王花园'), false, '周一闭馆景点不该进池');
  assert.ok(monPool.length > 0 && monPool.length <= 8);
  for (const item of monPool) {
    assert.ok(item.spot && item.hint, `候选缺提示：${JSON.stringify(item)}`);
  }

  const filtered = buildOpenSpotPool(CHENGDU, DATE, {
    spotVisits: [{ dateKey: '2026-11-09', cityId: 'chengdu', spot: '武侯祠' }],
    plan: { beats: [{ at: 9.5, kind: 'activity', what: '上午，宽窄巷子', spot: '宽窄巷子' }] },
    planPatches: [{ dateKey: DATE, cityId: 'chengdu', at: 15, what: '下午，青城山', spot: '青城山', kind: 'activity' }],
  });
  assert.equal(filtered.some((x) => x.spot === '武侯祠'), false, '已访问景点不该再进池');
  assert.equal(filtered.some((x) => x.spot === '宽窄巷子'), false, '今天已排在 beats 的不该再进池');
  assert.equal(filtered.some((x) => x.spot === '青城山'), false, '今天已排在 planPatches 的不该再进池');

  const limited = buildOpenSpotPool(CHENGDU, DATE, {});
  assert.ok(limited.length <= 8, `候选池应裁剪到最多 8，实际 ${limited.length}`);

  const duo = buildOpenSpotPool(CHENGDU, DATE, {
    duoBridge: { preferredSpots: { chengdu: ['锦里', '武侯祠'] } },
  });
  assert.equal(duo[0].spot, '锦里');
  assert.equal(duo[1].spot, '武侯祠');
  assert.equal(duo[0].tag, '同行约定');
  assert.equal(duo[1].tag, '同行约定');
  assert.ok(duo.length <= 8);
});

test('判据2：activity 节拍越点记入 spotVisits（幂等）；回家新一趟不继承', async () => {
  const { w, dir, cleanup } = plainWorld(AT_0800);
  try {
    const city = CHENGDU;
    await w.rebuildPlan(AT_0800, 'full', 0);
    const plan = w.plan;
    const withAct = {
      ...plan,
      beats: [
        ...plan.beats,
        { at: 9.5, kind: 'activity', what: '上午，武侯祠', spot: '武侯祠', until: 11.5 },
      ].sort((a, b) => a.at - b.at),
    };
    w.plan = withAct;
    w.st = { ...w.st, lastBeatKey: `${DATE}|activity|9.5` };
    await w.advanceBeats(new Date('2026-11-10T02:00:00Z'), city, 10.0, DATE);
    assert.deepEqual(w.st.spotVisits, [{ dateKey: DATE, cityId: 'chengdu', spot: '武侯祠' }]);
    await w.advanceBeats(new Date('2026-11-10T02:05:00Z'), city, 10.1, DATE);
    assert.equal(w.st.spotVisits.length, 1, '重复结算不该重复记访问');
    const pool = buildOpenSpotPool(city, DATE, { spotVisits: w.st.spotVisits });
    assert.equal(pool.some((x) => x.spot === '武侯祠'), false, '去过景点应从候选池排除');

    // 回 home：新一趟不继承访问账本与排布标记
    w.st = { ...w.st, spotPlanMarkers: { [`${DATE}|morning`]: { cityId: 'chengdu', userPlannedAt: new Date().toISOString() } } };
    await w.settleHome(new Date('2026-11-10T03:00:00Z'), city, 'done', 12, {});
    assert.equal(w.st.phase, 'home');
    assert.deepEqual(w.st.spotVisits, [], '回家后应清空 spotVisits');
    assert.deepEqual(w.st.spotPlanMarkers, {}, '回家后应清空 spotPlanMarkers');
    const freshPool = buildOpenSpotPool(city, DATE, { spotVisits: w.st.spotVisits });
    assert.ok(freshPool.some((x) => x.spot === '武侯祠'), '新一趟候选池不继承旧访问');
  } finally {
    cleanup();
  }
});

/* ---------------------------------------------------------------------------
 * 判据 3：journey_set_slot 契约（分支 A / B）
 * ------------------------------------------------------------------------- */
test('判据3：旧 time+what 分支 A 行为不变且不写 marker', async () => {
  const { w, cleanup } = plainWorld(AT_0800, { spotSchedulingMode: 'auto' });
  try {
    await w.rebuildPlan(AT_0800, 'full', 0);
    const beforeWake = w.plan.beats.find((b) => b.kind === 'wake');
    assert.ok(beforeWake);
    const r = tool(w, 'journey_set_slot').handler({ time: '午饭', what: '午饭，清淡点' });
    const res = await r;
    assert.equal(res.isError, undefined, `分支 A 失败：${res.text}`);
    const lunch = w.plan.beats.find((b) => b.kind === 'lunch');
    assert.equal(lunch.what, '午饭，清淡点');
    assert.match(res.text, /好，12:30 改成「午饭，清淡点」/);
    assert.deepEqual(w.st.spotPlanMarkers ?? {}, {}, '分支 A 不得写 spotPlanMarkers');
  } finally {
    cleanup();
  }
});

test('判据3：free 分支 B 排上午+下午、until 生效、写 activity/Patch/marker 且 rebuild 后仍在', async () => {
  const { w, cleanup } = plainWorld(AT_0800);
  try {
    await w.rebuildPlan(AT_0800, 'full', 0);
    const setSlot = tool(w, 'journey_set_slot').handler;

    const r1 = await setSlot({ spot: '武侯祠', period: 'morning' });
    assert.equal(r1.isError, undefined, `上午排入失败：${r1.text}`);
    assert.match(r1.text, /已排入/);
    assert.match(r1.text, /09:30–11:30/);
    assert.match(r1.text, /去「武侯祠」/);
    const b1 = w.plan.beats.find((b) => b.kind === 'activity');
    assert.ok(b1);
    assert.equal(b1.at, 9.5);
    assert.equal(b1.until, 11.5);
    assert.equal(b1.spot, '武侯祠');
    const p1 = w.st.planPatches.find((x) => x.kind === 'activity' && x.spot === '武侯祠');
    assert.ok(p1, '应写 PlanPatch');
    assert.equal(p1.until, 11.5);
    assert.equal(p1.fallback, false);
    const m1 = w.st.spotPlanMarkers[`${DATE}|morning`];
    assert.equal(m1.cityId, 'chengdu');
    assert.ok(m1.userPlannedAt);

    const r2 = await setSlot({ spot: '锦里', period: 'afternoon', until: '16:30' });
    assert.equal(r2.isError, undefined, `下午排入失败：${r2.text}`);
    assert.match(r2.text, /14:30–16:30/);
    assert.match(r2.text, /去「锦里」/);
    const acts = w.plan.beats.filter((b) => b.kind === 'activity');
    assert.equal(acts.length, 2, '连续排上午+下午应得两格');
    const pm = acts.find((b) => b.at > 12);
    assert.equal(pm.at, 14.5);
    assert.equal(pm.until, 16.5);
    assert.equal(pm.spot, '锦里');
    assert.ok(w.st.spotPlanMarkers[`${DATE}|afternoon`]?.userPlannedAt);

    const before = w.plan.beats.filter((b) => b.kind === 'activity').map((b) => `${b.at}|${b.until}|${b.spot}`);
    await w.rebuildPlan(AT_0800, 'full', 0);
    const after = w.plan.beats.filter((b) => b.kind === 'activity').map((b) => `${b.at}|${b.until}|${b.spot}`);
    assert.deepEqual(after, before, 'rebuildPlan 后用户活动应回贴且不重复');
  } finally {
    cleanup();
  }
});

test('判据3：闭馆/未知景点/冲突/过去时刻/不在城里拒绝分支', async () => {
  const cp = plainWorld(new Date('2026-11-09T08:00:00Z'), {}, {
    hereId: 'copenhagen',
    stayDateKey: MONDAY,
    decidedOn: MONDAY,
  });
  try {
    await cp.w.rebuildPlan(new Date('2026-11-09T08:00:00Z'), 'full', 0);
    const setSlot = tool(cp.w, 'journey_set_slot').handler;
    const closed = await setSlot({ spot: '罗森堡宫与国王花园', period: 'morning' });
    assert.equal(closed.isError, true);
    assert.match(closed.text, /今日闭馆/);
    assert.match(closed.text, /开放替代/);
    assert.equal(cp.w.plan.beats.some((b) => b.kind === 'activity'), false, '闭馆不得写节拍');
    assert.equal(cp.w.st.planPatches.some((x) => x.kind === 'activity'), false, '闭馆不得写 Patch');
    assert.deepEqual(cp.w.st.spotPlanMarkers ?? {}, {});
  } finally {
    cp.cleanup();
  }

  const { w, cleanup } = plainWorld(AT_0800);
  try {
    await w.rebuildPlan(AT_0800, 'full', 0);
    const setSlot = tool(w, 'journey_set_slot').handler;

    const unknown = await setSlot({ spot: '不存在的地方', period: 'morning' });
    assert.equal(unknown.isError, true);
    assert.match(unknown.text, /不在本城景点/);
    assert.match(unknown.text, /开放候选/);

    const conflict = await setSlot({ spot: '武侯祠', period: 'afternoon', time: '12:30' });
    assert.equal(conflict.isError, true);
    assert.match(conflict.text, /冲突/);
    assert.match(conflict.text, /午饭/);
    assert.match(conflict.text, /本半天下一个可用起点/);

    // 与当天既有其他 activity 重叠也拒绝
    w.plan = {
      ...w.plan,
      beats: [
        ...w.plan.beats,
        { at: 9.0, kind: 'activity', what: '上午，武侯祠', spot: '武侯祠', until: 10.0 },
        { at: 10.0, kind: 'activity', what: '上午，锦里', spot: '锦里', until: 11.0 },
      ].sort((a, b) => a.at - b.at),
    };
    const conflictAct = await setSlot({ spot: '青城山', period: 'morning', time: '10:30' });
    assert.equal(conflictAct.isError, true);
    assert.match(conflictAct.text, /冲突/);
    assert.match(conflictAct.text, /锦里/);

    // 过去时刻自动顺延到下一个 15 分钟刻（09:40 → 09:45）
    w.plan = { ...w.plan, beats: w.plan.beats.filter((b) => b.kind !== 'activity') };
    w.opts.now = () => new Date('2026-11-10T01:40:00Z');
    const shifted = await setSlot({ spot: '武侯祠', period: 'morning' });
    assert.equal(shifted.isError, undefined, `过去时刻顺延失败：${shifted.text}`);
    assert.match(shifted.text, /09:45–11:45/);
    assert.ok(w.plan.beats.some((b) => b.kind === 'activity' && b.at === 9.75 && b.until === 11.75));

    // 过去时刻（当地 14:00 想排上午）：顺延后越窗报错
    w.opts.now = () => new Date('2026-11-10T06:00:00Z'); // 成都 14:00
    const past = await setSlot({ spot: '武侯祠', period: 'morning' });
    assert.equal(past.isError, true);
    assert.match(past.text, /已过当地时刻|已超过本半天安排窗口/);

    // traveling 与 plan 缺失
    w.opts.now = () => AT_0800;
    w.st = { ...w.st, phase: 'traveling' };
    const traveling = await setSlot({ spot: '武侯祠', period: 'morning' });
    assert.equal(traveling.isError, true);
    assert.match(traveling.text, /不在城里/);
    w.st = { ...w.st, phase: 'staying' };
    w.plan = null;
    const noPlan = await setSlot({ spot: '武侯祠', period: 'morning' });
    assert.equal(noPlan.isError, true);
    assert.match(noPlan.text, /今天的日程还没排出来/);
  } finally {
    cleanup();
  }
});

test('判据3：auto 模式下分支 B 也可调用；describe/schema 新契约同步', async () => {
  const { w, cleanup } = plainWorld(AT_0800, { spotSchedulingMode: 'auto' });
  try {
    await w.rebuildPlan(AT_0800, 'full', 0);
    const setSlot = tool(w, 'journey_set_slot').handler;
    const r = await setSlot({ spot: '锦里', period: 'morning' });
    assert.equal(r.isError, undefined, `auto 下分支 B 失败：${r.text}`);
    assert.match(r.text, /已排入/);
    assert.ok(w.plan.beats.some((b) => b.kind === 'activity' && b.spot === '锦里'));
  } finally {
    cleanup();
  }

  const decl = JOURNEY_DESCRIBE.tools.find((t) => t.name === 'journey_set_slot');
  assert.deepEqual(decl.parameters.required, []);
  assert.deepEqual(decl.parameters.properties.period.enum, ['morning', 'afternoon']);
  assert.ok(decl.parameters.properties.until);
  assert.equal(decl.parameters.additionalProperties, false);
  const onDisk = JSON.parse(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'));
  assert.deepEqual(onDisk.tools, JOURNEY_DESCRIBE.tools);
  const change = JOURNEY_DESCRIBE.tools.find((t) => t.name === 'journey_plan_change');
  assert.deepEqual(change.parameters.required, ['spot'], 'journey_plan_change schema 不得改动');
});

test('判据3（R1）：auto 分支 B 替换上午景点同时清理旧通勤/中段/提示，rebuild 不复活，下午不受影响', async () => {
  const { w, cleanup } = plainWorld(AT_0800, { spotSchedulingMode: 'auto' });
  try {
    await w.rebuildPlan(AT_0800, 'full', 0);
    const morningOf = () => w.plan.beats.filter((b) => b.at < 12.5);
    const afternoonOf = () => JSON.parse(JSON.stringify(w.plan.beats.filter((b) => b.at >= 12.5)));
    const morningText = () => morningOf().map((b) => `${b.kind}|${b.at}|${b.what}|${b.spot ?? ''}`).join('\n');

    // 审查复现前提：成都上午初始为青城山整簇（通勤 + 主活动 + 索道提示 + 中段 activity）
    assert.ok(morningOf().some((b) => b.kind === 'activity' && b.spot === '青城山' && b.at === 9.5));
    assert.ok(morningOf().some((b) => b.kind === 'commute' && b.what.includes('去青城山')));
    assert.ok(morningOf().some((b) => b.kind === 'beat' && /索道|滑竿|滑道/.test(b.what)));
    assert.ok(morningOf().some((b) => b.kind === 'activity' && b.at === 10.75 && b.spot === '青城山'));
    const afternoonBefore = afternoonOf();

    const setSlot = tool(w, 'journey_set_slot').handler;
    const r = await setSlot({ spot: '锦里', period: 'morning' });
    assert.equal(r.isError, undefined, `auto 下分支 B 失败：${r.text}`);
    assert.match(r.text, /已排入/);

    const assertMorningOnlyJinli = () => {
      const ms = morningOf();
      const acts = ms.filter((b) => b.kind === 'activity');
      const main = acts.find((b) => b.at === 9.5);
      assert.ok(main, `缺少 09:30 主活动：\n${morningText()}`);
      assert.equal(main.spot, '锦里');
      assert.equal(main.until, 11.5);
      assert.ok(acts.every((b) => b.spot === '锦里'), `上午残留旧景点 activity：${morningText()}`);
      assert.equal(ms.some((b) => /青城山/.test(`${b.what}${b.spot ?? ''}`)), false, `旧景点残留：${morningText()}`);
      assert.equal(ms.some((b) => b.kind === 'commute' && b.what.includes('去青城山')), false);
      assert.equal(ms.some((b) => b.kind === 'beat' && /索道|滑竿|滑道/.test(b.what)), false, `旧提示残留：${morningText()}`);
      assert.equal(ms.some((b) => b.kind === 'activity' && b.at === 10.75 && b.spot === '青城山'), false);
      assert.ok(ms.some((b) => b.kind === 'commute' && b.what.includes('锦里')), '新景点应有通勤格');
      assert.ok(acts.some((b) => b.at > 9.5), '新景点应有中段 activity');
    };

    assertMorningOnlyJinli();
    assert.deepEqual(afternoonOf(), afternoonBefore, '替换上午不得动下午 auto 景点');
    assert.equal(w.st.planPatches.some((x) => (x.kind ?? 'activity') === 'activity' && x.spot === '青城山'), false);
    assert.ok(w.st.planPatches.some((x) => (x.kind ?? 'activity') === 'activity' && x.spot === '锦里'));

    await w.rebuildPlan(AT_0800, 'full', 0);
    assertMorningOnlyJinli();
    assert.deepEqual(afternoonOf(), afternoonBefore, 'rebuild 后下午 auto 景点仍不受影响');

    // 重复调用幂等：不重复叠 activity，rebuild 后仍只有锦里簇
    const beforeRepeat = morningText();
    const r2 = await setSlot({ spot: '锦里', period: 'morning' });
    assert.equal(r2.isError, undefined, `重复排入失败：${r2.text}`);
    assert.equal(morningText(), beforeRepeat, '重复调用不得叠出多余节拍');
    await w.rebuildPlan(AT_0800, 'full', 0);
    assertMorningOnlyJinli();
    assert.deepEqual(afternoonOf(), afternoonBefore);
  } finally {
    cleanup();
  }
});

test('判据3（R1）：free 分支 B 替换 fallback 后清旧 Patch/fallback 标记，rebuild 不回魂', async () => {
  const boot = await bootStay({
    now: new Date('2026-11-10T02:00:00Z'), // 成都 10:00 兜底点
    stateOverrides: { lastBeatKey: `${DATE}|breakfast|7.5` },
  });
  try {
    await boot.w.rebuildPlan(boot.clock.v, 'full', 0);
    await boot.w.tick();
    const fb = boot.w.plan.beats.find((b) => b.kind === 'activity' && b.fallback === true);
    assert.ok(fb, '先要有 fallback 节拍');

    const setSlot = tool(boot.w, 'journey_set_slot').handler;
    const r = await setSlot({ spot: '锦里', period: 'morning' });
    assert.equal(r.isError, undefined, `free 替换 fallback 失败：${r.text}`);
    assert.match(r.text, /已替换原「随性逛逛」安排/);
    const acts = () => boot.w.plan.beats.filter((b) => b.kind === 'activity');
    assert.equal(acts().length, 1, 'free 替换后只留一条主 activity');
    assert.equal(acts()[0].spot, '锦里');
    assert.notEqual(acts()[0].fallback, true);
    const marker = boot.w.st.spotPlanMarkers[`${DATE}|morning`];
    assert.ok(marker?.userPlannedAt);
    assert.ok(marker?.fallbackReplacedAt);
    assert.equal(marker.fallbackSpot, undefined, '旧 fallback 景点标记应清理');
    assert.equal(marker.fallbackBeatAt, undefined, '旧 fallback 时刻标记应清理');
    assert.equal(marker.fallbackPlannedAt, undefined, '旧 fallback 已补标记应清理');
    assert.equal(boot.w.st.planPatches.some((x) => (x.kind ?? 'activity') === 'activity' && x.fallback === true), false);
    assert.equal(boot.w.plan.beats.some((b) => /武侯祠/.test(`${b.what}${b.spot ?? ''}`)), false);

    await boot.w.rebuildPlan(boot.clock.v, 'full', 0);
    assert.equal(acts().length, 1, 'rebuild 后不得复活旧 fallback 或中段');
    assert.equal(acts()[0].spot, '锦里');
    assert.notEqual(acts()[0].fallback, true);
    assert.equal(boot.w.plan.beats.some((b) => /武侯祠/.test(`${b.what}${b.spot ?? ''}`)), false, 'rebuild 后旧 fallback 景点不得回魂');
    await boot.w.tick();
    assert.equal(acts().some((b) => b.fallback === true), false, '替换后后续 tick 不再兜底');
  } finally {
    rmSync(boot.dir, { recursive: true, force: true });
  }
});

test('判据3（R2）：北京 auto 下午替换景点后同半天香山红叶节 activity@16.75 即时与 rebuild 后都保留', async () => {
  const now = new Date('2026-11-10T00:00:00Z'); // 北京 2026-11-10 08:00（UTC+8）
  const { w, cleanup } = plainWorld(now, { spotSchedulingMode: 'auto' }, {}, 'beijing');
  try {
    await w.rebuildPlan(now, 'full', 0);
    const afternoonOf = () => w.plan.beats.filter((b) => b.at >= 12.5);
    const fmt = () => afternoonOf().map((b) => `${b.kind}@${b.at}${b.until !== undefined ? `..${b.until}` : ''}[${b.spot ?? ''}] ${b.what}`).join('\n');
    const festivalOf = () => w.plan.beats.filter((b) => b.kind === 'activity' && b.at === 16.75 && /香山红叶节/.test(b.what));

    const initFest = festivalOf();
    assert.equal(initFest.length, 1, `初始下午应有香山红叶节 activity@16.75：\n${fmt()}`);
    assert.equal(initFest[0].spot, undefined, '节日 activity 不应带 spot');
    const oldSpot = afternoonOf().find((b) => b.kind === 'activity' && b.spot && b.at === 14.5)?.spot;
    assert.ok(oldSpot, `初始下午应有自动景点簇：\n${fmt()}`);
    assert.ok(afternoonOf().some((b) => b.kind === 'commute' && b.what.includes(oldSpot)), `初始下午应有去「${oldSpot}」的通勤：\n${fmt()}`);
    assert.ok(afternoonOf().some((b) => b.kind === 'activity' && b.spot === oldSpot && b.at > 14.5), `初始下午应有「${oldSpot}」中段：\n${fmt()}`);

    const setSlot = tool(w, 'journey_set_slot').handler;
    const r = await setSlot({ spot: '天坛', period: 'afternoon' });
    assert.equal(r.isError, undefined, `auto 下午替换失败：${r.text}`);
    assert.match(r.text, /已排入 14:30–16:30 去「天坛」/);

    const assertClean = (stage) => {
      const beats = w.plan.beats;
      const acts = beats.filter((b) => b.kind === 'activity');
      const main = acts.find((b) => b.spot === '天坛' && b.at === 14.5);
      assert.ok(main, `${stage}缺少天坛主活动：\n${fmt()}`);
      assert.equal(main.until, 16.5);
      assert.ok(acts.some((b) => b.spot === '天坛' && b.at > 14.5), `${stage}缺少天坛中段：\n${fmt()}`);
      assert.equal(beats.some((b) => b.spot === oldSpot), false, `${stage}旧景点「${oldSpot}」activity 复活：\n${fmt()}`);
      assert.equal(beats.some((b) => b.what.includes(oldSpot) || (b.spot ?? '').includes(oldSpot)), false, `${stage}旧景点「${oldSpot}」残留：\n${fmt()}`);
      const fest = festivalOf();
      assert.equal(fest.length, 1, `${stage}节日 activity@16.75 应保留且仅 1 条：\n${fmt()}`);
      assert.equal(fest[0].spot, undefined);
      assert.match(fest[0].what, /赶上香山红叶节/);
      const ats = beats.map((b) => b.at);
      assert.equal(new Set(ats).size, ats.length, `${stage}存在重复 at：${JSON.stringify(ats)}\n${fmt()}`);
    };

    assertClean('即时替换后');
    assert.ok(w.st.planPatches.some((x) => (x.kind ?? 'activity') === 'activity' && x.spot === '天坛' && x.fromSpot === oldSpot));

    await w.rebuildPlan(now, 'full', 0);
    assertClean('rebuild 后');
  } finally {
    cleanup();
  }
});

test('判据3（R2）：桂林 auto 下午替换景点后同半天桂花花期 activity@16.75 即时与 rebuild 后都保留', async () => {
  const now = new Date('2026-11-10T00:00:00Z'); // 桂林 2026-11-10 08:00（UTC+8）
  const { w, cleanup } = plainWorld(now, { spotSchedulingMode: 'auto' }, {}, 'guilin');
  try {
    await w.rebuildPlan(now, 'full', 0);
    const afternoonOf = () => w.plan.beats.filter((b) => b.at >= 12.5);
    const fmt = () => afternoonOf().map((b) => `${b.kind}@${b.at}${b.until !== undefined ? `..${b.until}` : ''}[${b.spot ?? ''}] ${b.what}`).join('\n');
    const festivalOf = () => w.plan.beats.filter((b) => b.kind === 'activity' && b.at === 16.75 && /桂花花期/.test(b.what));

    const initFest = festivalOf();
    assert.equal(initFest.length, 1, `初始下午应有桂花花期 activity@16.75：\n${fmt()}`);
    assert.equal(initFest[0].spot, undefined, '节日 activity 不应带 spot');
    const oldSpot = afternoonOf().find((b) => b.kind === 'activity' && b.spot && b.at === 14.5)?.spot;
    assert.ok(oldSpot, `初始下午应有自动景点簇：\n${fmt()}`);
    assert.ok(afternoonOf().some((b) => b.kind === 'commute' && b.what.includes(oldSpot)), `初始下午应有去「${oldSpot}」的通勤：\n${fmt()}`);
    assert.ok(afternoonOf().some((b) => b.kind === 'activity' && b.spot === oldSpot && b.at > 14.5), `初始下午应有「${oldSpot}」中段：\n${fmt()}`);

    const setSlot = tool(w, 'journey_set_slot').handler;
    const r = await setSlot({ spot: '象鼻山', period: 'afternoon' });
    assert.equal(r.isError, undefined, `auto 下午替换失败：${r.text}`);
    assert.match(r.text, /已排入 14:30–16:30 去「象鼻山」/);

    const assertClean = (stage) => {
      const beats = w.plan.beats;
      const acts = beats.filter((b) => b.kind === 'activity');
      const main = acts.find((b) => b.spot === '象鼻山' && b.at === 14.5);
      assert.ok(main, `${stage}缺少象鼻山主活动：\n${fmt()}`);
      assert.equal(main.until, 16.5);
      assert.ok(acts.some((b) => b.spot === '象鼻山' && b.at > 14.5), `${stage}缺少象鼻山中段：\n${fmt()}`);
      assert.equal(beats.some((b) => b.spot === oldSpot), false, `${stage}旧景点「${oldSpot}」activity 复活：\n${fmt()}`);
      assert.equal(beats.some((b) => b.what.includes(oldSpot) || (b.spot ?? '').includes(oldSpot)), false, `${stage}旧景点「${oldSpot}」残留：\n${fmt()}`);
      const fest = festivalOf();
      assert.equal(fest.length, 1, `${stage}节日 activity@16.75 应保留且仅 1 条：\n${fmt()}`);
      assert.equal(fest[0].spot, undefined);
      assert.match(fest[0].what, /赶上桂花花期/);
      const ats = beats.map((b) => b.at);
      assert.equal(new Set(ats).size, ats.length, `${stage}存在重复 at：${JSON.stringify(ats)}\n${fmt()}`);
    };

    assertClean('即时替换后');
    assert.ok(w.st.planPatches.some((x) => (x.kind ?? 'activity') === 'activity' && x.spot === '象鼻山' && x.fromSpot === oldSpot));

    await w.rebuildPlan(now, 'full', 0);
    assertClean('rebuild 后');
  } finally {
    cleanup();
  }
});

test('判据3（R3）：成都 auto 下午自定义 time 连续替换武侯祠→宽窄巷子，rebuild 仅剩最后景点簇、不复活锦里/武侯祠/旧通勤/旧中段', async () => {
  const now = new Date('2026-11-10T00:00:00Z'); // 成都 2026-11-10 08:00
  const { w, cleanup } = plainWorld(now, { spotSchedulingMode: 'auto' });
  try {
    await w.rebuildPlan(now, 'full', 0);
    const halfBeats = (half) => w.plan.beats.filter((b) => (half === 'morning' ? b.at < 12.5 : b.at >= 12.5));
    const morningSnap = () => JSON.parse(JSON.stringify(w.plan.beats.filter((b) => b.at < 12.5)));
    const fmt = () => w.plan.beats.map((b) => `${b.kind}@${b.at}${b.until !== undefined ? `..${b.until}` : ''}[${b.spot ?? ''}] ${b.what}`).join('\n');

    // 审查复现前提：初始下午为锦里自动簇（通勤 + 主活动 + 中段）
    assert.ok(halfBeats('afternoon').some((b) => b.kind === 'activity' && b.spot === '锦里' && b.at === 14.5), `初始下午应有锦里@14.5：\n${fmt()}`);
    assert.ok(halfBeats('afternoon').some((b) => b.kind === 'commute' && b.what.includes('锦里')), `初始下午应有去锦里通勤：\n${fmt()}`);
    assert.ok(halfBeats('afternoon').some((b) => b.kind === 'activity' && b.spot === '锦里' && b.at > 14.5), `初始下午应有锦里中段：\n${fmt()}`);
    const morningBefore = morningSnap();

    const assertOnly = (stage, spot, at, until, forbidden) => {
      const beats = w.plan.beats;
      const af = halfBeats('afternoon');
      const acts = af.filter((b) => b.kind === 'activity');
      const targetActs = acts.filter((b) => b.spot === spot);
      const withUntil = targetActs.filter((b) => b.until !== undefined);
      assert.equal(withUntil.length, 1, `${stage}「${spot}」应只有一条带 until 的主活动：\n${fmt()}`);
      assert.equal(withUntil[0].at, at, `${stage}「${spot}」主活动时刻不对：\n${fmt()}`);
      assert.equal(withUntil[0].until, until, `${stage}「${spot}」until 不对：\n${fmt()}`);
      assert.ok(targetActs.some((b) => b.at > at + 1e-9), `${stage}缺少「${spot}」中段 activity：\n${fmt()}`);
      assert.ok(targetActs.length <= 2, `${stage}「${spot}」簇有多余 activity：\n${fmt()}`);
      assert.ok(acts.filter((b) => (b.spot ?? '').trim()).every((b) => b.spot === spot), `${stage}该半天残留其它景点 activity：\n${fmt()}`);
      assert.ok(af.some((b) => b.kind === 'commute' && b.what.includes(spot)), `${stage}缺少去「${spot}」通勤：\n${fmt()}`);
      for (const bad of forbidden) {
        assert.equal(beats.some((b) => b.what.includes(bad) || (b.spot ?? '').includes(bad)), false, `${stage}旧景点/旧通勤「${bad}」残留：\n${fmt()}`);
      }
      const ats = beats.map((b) => b.at);
      assert.equal(new Set(ats).size, ats.length, `${stage}存在重复 at：${JSON.stringify(ats)}\n${fmt()}`);
    };

    const setSlot = tool(w, 'journey_set_slot').handler;
    const r1 = await setSlot({ spot: '武侯祠', period: 'afternoon', time: '14:00' });
    assert.equal(r1.isError, undefined, `第一次替换失败：${r1.text}`);
    assert.match(r1.text, /已排入 14:00–16:00 去「武侯祠」/);
    assertOnly('第一次即时', '武侯祠', 14, 16, ['锦里']);
    assert.deepEqual(morningSnap(), morningBefore, '第一次即时不得动上午');
    await w.rebuildPlan(now, 'full', 0);
    assertOnly('第一次 rebuild', '武侯祠', 14, 16, ['锦里']);
    assert.deepEqual(morningSnap(), morningBefore, '第一次 rebuild 不得动上午');

    const r2 = await setSlot({ spot: '宽窄巷子', period: 'afternoon', time: '14:00' });
    assert.equal(r2.isError, undefined, `第二次替换失败：${r2.text}`);
    assert.match(r2.text, /已排入 14:00–16:00 去「宽窄巷子」/);
    assertOnly('第二次即时', '宽窄巷子', 14, 16, ['锦里', '武侯祠']);
    assert.deepEqual(morningSnap(), morningBefore, '第二次即时不得动上午');
    await w.rebuildPlan(now, 'full', 0);
    assertOnly('第二次 rebuild', '宽窄巷子', 14, 16, ['锦里', '武侯祠']);
    assert.deepEqual(morningSnap(), morningBefore, '第二次 rebuild 不得动上午');

    const actPatches = w.st.planPatches.filter((x) => (x.kind ?? 'activity') === 'activity');
    assert.equal(actPatches.length, 1, `最终应只剩一条 activity 补丁：${JSON.stringify(actPatches)}`);
    assert.equal(actPatches[0].spot, '宽窄巷子');
    assert.equal(actPatches[0].fromSpot, '武侯祠');
    assert.equal(actPatches[0].autoOriginSpot, '锦里', '补丁应保留最初自动景点链');
  } finally {
    cleanup();
  }
});

test('判据3（R3）：北京 auto 下午同 spot 天坛 14:30→14:00 自定义 time 连续替换，rebuild 仅剩天坛簇且节日保留', async () => {
  const now = new Date('2026-11-10T00:00:00Z'); // 北京 2026-11-10 08:00
  const { w, cleanup } = plainWorld(now, { spotSchedulingMode: 'auto' }, {}, 'beijing');
  try {
    await w.rebuildPlan(now, 'full', 0);
    const halfBeats = (half) => w.plan.beats.filter((b) => (half === 'morning' ? b.at < 12.5 : b.at >= 12.5));
    const morningSnap = () => JSON.parse(JSON.stringify(w.plan.beats.filter((b) => b.at < 12.5)));
    const festivalOf = () => w.plan.beats.filter((b) => b.kind === 'activity' && b.at === 16.75 && /香山红叶节/.test(b.what));
    const fmt = () => w.plan.beats.map((b) => `${b.kind}@${b.at}${b.until !== undefined ? `..${b.until}` : ''}[${b.spot ?? ''}] ${b.what}`).join('\n');

    assert.ok(halfBeats('afternoon').some((b) => b.kind === 'activity' && b.spot === '什刹海' && b.at === 14.5), `初始下午应有什刹海@14.5：\n${fmt()}`);
    assert.ok(halfBeats('afternoon').some((b) => b.kind === 'commute' && b.what.includes('什刹海')), `初始下午应有去什刹海通勤：\n${fmt()}`);
    assert.equal(festivalOf().length, 1, `初始下午应有香山红叶节：\n${fmt()}`);
    const festivalBefore = JSON.parse(JSON.stringify(festivalOf()));
    const morningBefore = morningSnap();

    const assertOnly = (stage, spot, at, until, forbidden) => {
      const beats = w.plan.beats;
      const af = halfBeats('afternoon');
      const acts = af.filter((b) => b.kind === 'activity');
      const targetActs = acts.filter((b) => b.spot === spot);
      const withUntil = targetActs.filter((b) => b.until !== undefined);
      assert.equal(withUntil.length, 1, `${stage}「${spot}」应只有一条带 until 的主活动：\n${fmt()}`);
      assert.equal(withUntil[0].at, at, `${stage}「${spot}」主活动时刻不对：\n${fmt()}`);
      assert.equal(withUntil[0].until, until, `${stage}「${spot}」until 不对：\n${fmt()}`);
      assert.ok(targetActs.some((b) => b.at > at + 1e-9), `${stage}缺少「${spot}」中段 activity：\n${fmt()}`);
      assert.ok(targetActs.length <= 2, `${stage}「${spot}」簇有多余 activity：\n${fmt()}`);
      assert.ok(acts.filter((b) => (b.spot ?? '').trim()).every((b) => b.spot === spot), `${stage}该半天残留其它景点 activity：\n${fmt()}`);
      assert.ok(af.some((b) => b.kind === 'commute' && b.what.includes(spot)), `${stage}缺少去「${spot}」通勤：\n${fmt()}`);
      for (const bad of forbidden) {
        assert.equal(beats.some((b) => b.what.includes(bad) || (b.spot ?? '').includes(bad)), false, `${stage}旧景点/旧通勤「${bad}」残留：\n${fmt()}`);
      }
      const fest = festivalOf();
      assert.deepEqual(fest, festivalBefore, `${stage}香山红叶节应保留且不变：\n${fmt()}`);
      assert.equal(fest[0].spot, undefined);
      const ats = beats.map((b) => b.at);
      assert.equal(new Set(ats).size, ats.length, `${stage}存在重复 at：${JSON.stringify(ats)}\n${fmt()}`);
    };

    const setSlot = tool(w, 'journey_set_slot').handler;
    const r1 = await setSlot({ spot: '天坛', period: 'afternoon', time: '14:30' });
    assert.equal(r1.isError, undefined, `第一次替换失败：${r1.text}`);
    assert.match(r1.text, /已排入 14:30–16:30 去「天坛」/);
    assertOnly('第一次即时', '天坛', 14.5, 16.5, ['什刹海']);
    assert.deepEqual(morningSnap(), morningBefore, '第一次即时不得动上午');
    await w.rebuildPlan(now, 'full', 0);
    assertOnly('第一次 rebuild', '天坛', 14.5, 16.5, ['什刹海']);
    assert.deepEqual(morningSnap(), morningBefore, '第一次 rebuild 不得动上午');

    const r2 = await setSlot({ spot: '天坛', period: 'afternoon', time: '14:00' });
    assert.equal(r2.isError, undefined, `第二次替换失败：${r2.text}`);
    assert.match(r2.text, /已排入 14:00–16:00 去「天坛」/);
    assertOnly('第二次即时', '天坛', 14, 16, ['什刹海']);
    assert.equal(w.plan.beats.some((b) => b.kind === 'activity' && b.spot === '天坛' && Math.abs(b.at - 14.5) < 1e-9), false, `旧 14:30 天坛主活动不得残留：\n${fmt()}`);
    assert.deepEqual(morningSnap(), morningBefore, '第二次即时不得动上午');
    await w.rebuildPlan(now, 'full', 0);
    assertOnly('第二次 rebuild', '天坛', 14, 16, ['什刹海']);
    assert.equal(w.plan.beats.some((b) => b.kind === 'activity' && b.spot === '天坛' && Math.abs(b.at - 14.5) < 1e-9), false, `rebuild 后旧 14:30 天坛不得复活：\n${fmt()}`);
    assert.deepEqual(morningSnap(), morningBefore, '第二次 rebuild 不得动上午');

    const actPatches = w.st.planPatches.filter((x) => (x.kind ?? 'activity') === 'activity');
    assert.equal(actPatches.length, 1, `最终应只剩一条 activity 补丁：${JSON.stringify(actPatches)}`);
    assert.equal(actPatches[0].spot, '天坛');
    assert.equal(actPatches[0].fromSpot, undefined);
    assert.equal(actPatches[0].autoOriginSpot, '什刹海', '同 spot 换时间也应保留最初自动景点');
  } finally {
    cleanup();
  }
});

test('判据3（R3）：auto 连续替换矩阵（上午/下午、不同 spot、同 spot 换 time、带 until、节日城市）每阶段 rebuild 仅最后景点簇且节日保留', async () => {
  const now = new Date('2026-11-10T00:00:00Z');
  const scenario = async ({ cityId, festivalRe, steps }) => {
    const { w, cleanup } = plainWorld(now, { spotSchedulingMode: 'auto' }, {}, cityId);
    try {
      await w.rebuildPlan(now, 'full', 0);
      const halfBeats = (half) => w.plan.beats.filter((b) => (half === 'morning' ? b.at < 12.5 : b.at >= 12.5));
      const halfSnap = (half) => JSON.parse(JSON.stringify(halfBeats(half)));
      const festivalOf = () => festivalRe
        ? w.plan.beats.filter((b) => b.kind === 'activity' && b.at === 16.75 && festivalRe.test(b.what))
        : [];
      const fmt = () => w.plan.beats.map((b) => `${b.kind}@${b.at}${b.until !== undefined ? `..${b.until}` : ''}[${b.spot ?? ''}] ${b.what}`).join('\n');
      const festivalBefore = JSON.parse(JSON.stringify(festivalOf()));
      if (festivalRe) assert.equal(festivalBefore.length, 1, `${cityId} 初始应有节日 activity：\n${fmt()}`);

      const assertHalf = (stage, half, spot, at, until, forbidden) => {
        const beats = w.plan.beats;
        const hb = halfBeats(half);
        const acts = hb.filter((b) => b.kind === 'activity');
        const targetActs = acts.filter((b) => b.spot === spot);
        const withUntil = targetActs.filter((b) => b.until !== undefined);
        assert.equal(withUntil.length, 1, `${cityId} ${stage} ${half}「${spot}」应只有一条带 until 主活动：\n${fmt()}`);
        assert.equal(withUntil[0].at, at, `${cityId} ${stage} ${half}「${spot}」主活动时刻不对：\n${fmt()}`);
        assert.equal(withUntil[0].until, until, `${cityId} ${stage} ${half}「${spot}」until 不对：\n${fmt()}`);
        assert.ok(targetActs.some((b) => b.at > at + 1e-9), `${cityId} ${stage} ${half} 缺少「${spot}」中段：\n${fmt()}`);
        assert.ok(targetActs.length <= 2, `${cityId} ${stage} ${half}「${spot}」簇有多余 activity：\n${fmt()}`);
        assert.ok(acts.filter((b) => (b.spot ?? '').trim()).every((b) => b.spot === spot), `${cityId} ${stage} ${half} 残留其它景点 activity：\n${fmt()}`);
        assert.ok(hb.some((b) => b.kind === 'commute' && b.what.includes(spot)), `${cityId} ${stage} ${half} 缺少去「${spot}」通勤：\n${fmt()}`);
        for (const bad of forbidden) {
          assert.equal(beats.some((b) => b.what.includes(bad) || (b.spot ?? '').includes(bad)), false, `${cityId} ${stage} 旧景点/旧通勤「${bad}」残留：\n${fmt()}`);
        }
        if (festivalRe) {
          assert.deepEqual(festivalOf(), festivalBefore, `${cityId} ${stage} 节日应保留且不变：\n${fmt()}`);
        }
        const ats = beats.map((b) => b.at);
        assert.equal(new Set(ats).size, ats.length, `${cityId} ${stage} 存在重复 at：${JSON.stringify(ats)}\n${fmt()}`);
      };

      const setSlot = tool(w, 'journey_set_slot').handler;
      for (const s of steps) {
        const other = s.half === 'morning' ? 'afternoon' : 'morning';
        const otherBefore = halfSnap(other);
        const r = await setSlot(s.input);
        assert.equal(r.isError, undefined, `${cityId} ${s.stage} 排入失败：${r.text}`);
        assert.match(r.text, /已排入/);
        assertHalf(`${s.stage} 即时`, s.half, s.spot, s.at, s.until, s.forbidden);
        assert.deepEqual(halfSnap(other), otherBefore, `${cityId} ${s.stage} 即时不得影响另一半天`);
        await w.rebuildPlan(now, 'full', 0);
        assertHalf(`${s.stage} rebuild`, s.half, s.spot, s.at, s.until, s.forbidden);
        assert.deepEqual(halfSnap(other), otherBefore, `${cityId} ${s.stage} rebuild 不得影响另一半天`);
        if (s.oldAt !== undefined) {
          assert.equal(w.plan.beats.some((b) => b.kind === 'activity' && b.spot === s.spot && Math.abs(b.at - s.oldAt) < 1e-9), false, `${cityId} ${s.stage} 旧时刻 ${s.oldAt} 的「${s.spot}」不得残留：\n${fmt()}`);
        }
      }
    } finally {
      cleanup();
    }
  };

  await scenario({
    cityId: 'chengdu',
    festivalRe: null,
    steps: [
      { stage: 'M1 不同spot', half: 'morning', input: { spot: '武侯祠', period: 'morning', time: '09:30', until: '11:00' }, spot: '武侯祠', at: 9.5, until: 11, forbidden: ['青城山'] },
      { stage: 'M2 不同spot带until', half: 'morning', input: { spot: '宽窄巷子', period: 'morning', time: '10:00', until: '11:30' }, spot: '宽窄巷子', at: 10, until: 11.5, forbidden: ['青城山', '武侯祠'], oldAt: 9.5 },
      { stage: 'A1 默认time', half: 'afternoon', input: { spot: '杜甫草堂', period: 'afternoon' }, spot: '杜甫草堂', at: 14.5, until: 16.5, forbidden: ['锦里', '青城山', '武侯祠'] },
      { stage: 'A2 不同spot自定义time带until', half: 'afternoon', input: { spot: '大熊猫繁育研究基地', period: 'afternoon', time: '15:00', until: '16:30' }, spot: '大熊猫繁育研究基地', at: 15, until: 16.5, forbidden: ['锦里', '青城山', '武侯祠', '杜甫草堂'] },
      { stage: 'A3 同spot换time', half: 'afternoon', input: { spot: '大熊猫繁育研究基地', period: 'afternoon', time: '14:00', until: '15:30' }, spot: '大熊猫繁育研究基地', at: 14, until: 15.5, forbidden: ['锦里', '青城山', '武侯祠', '杜甫草堂'], oldAt: 15 },
    ],
  });

  await scenario({
    cityId: 'beijing',
    festivalRe: /香山红叶节/,
    steps: [
      { stage: 'M1 不同spot', half: 'morning', input: { spot: '故宫', period: 'morning', time: '09:00', until: '11:00' }, spot: '故宫', at: 9, until: 11, forbidden: ['颐和园'] },
      { stage: 'M2 同spot换time', half: 'morning', input: { spot: '故宫', period: 'morning', time: '09:30', until: '11:30' }, spot: '故宫', at: 9.5, until: 11.5, forbidden: ['颐和园'], oldAt: 9 },
      { stage: 'A1 不同spot自定义time', half: 'afternoon', input: { spot: '天坛', period: 'afternoon', time: '14:30' }, spot: '天坛', at: 14.5, until: 16.5, forbidden: ['什刹海', '颐和园'] },
      { stage: 'A2 不同spot自定义time带until', half: 'afternoon', input: { spot: '恭王府', period: 'afternoon', time: '14:00', until: '16:00' }, spot: '恭王府', at: 14, until: 16, forbidden: ['什刹海', '颐和园', '天坛'], oldAt: 14.5 },
      { stage: 'A3 同spot换time', half: 'afternoon', input: { spot: '恭王府', period: 'afternoon', time: '14:15', until: '16:15' }, spot: '恭王府', at: 14.25, until: 16.25, forbidden: ['什刹海', '颐和园', '天坛'], oldAt: 14 },
    ],
  });
});

/* ---------------------------------------------------------------------------
 * 判据 4：提醒 / 兜底幂等与替换
 * ------------------------------------------------------------------------- */
test('判据4：轻提醒跨多次 tick 与重启只 push 一次（同 senderKey）', async () => {
  const boot = await bootStay({
    now: new Date('2026-11-10T00:30:00Z'), // 成都 08:30 = breakfast+1.0
    stateOverrides: { lastBeatKey: `${DATE}|breakfast|7.5` },
  });
  try {
    await boot.w.rebuildPlan(boot.clock.v, 'full', 0);
    await boot.w.tick();
    const reminders = () => boot.events.filter((e) => String(e.senderKey).startsWith('spot-remind-'));
    assert.equal(reminders().length, 1, `应推一条轻提醒，实际：${boot.events.map((e) => e.senderKey)}`);
    assert.equal(reminders()[0].senderKey, `spot-remind-${DATE}-morning-chengdu`);
    assert.match(reminders()[0].text, /候选/);
    assert.match(reminders()[0].text, /journey_set_slot/);
    assert.ok(boot.w.st.spotPlanMarkers[`${DATE}|morning`]?.reminderSentAt);

    await boot.w.tick();
    assert.equal(reminders().length, 1, '重复 tick 不得二次提醒');

    await boot.w.stop();
    const re = await reopenStay(boot.dir, boot.clock);
    await re.w.rebuildPlan(boot.clock.v, 'full', 0);
    await re.w.tick();
    const reReminders = re.events.filter((e) => String(e.senderKey).startsWith('spot-remind-'));
    assert.equal(reReminders.length, 0, '重启后仍不得二次提醒');
    assert.ok(re.w.st.spotPlanMarkers[`${DATE}|morning`]?.reminderSentAt, 'marker 持久化跨重启');
    await re.w.stop();
  } finally {
    rmSync(boot.dir, { recursive: true, force: true });
  }
});

test('判据4：兜底最多 1 条 fallback、无额外 pushEvent、重启重放不重复', async () => {
  const boot = await bootStay({
    now: new Date('2026-11-10T02:00:00Z'), // 成都 10:00 = breakfast+2.5
    stateOverrides: { lastBeatKey: `${DATE}|breakfast|7.5` },
  });
  try {
    await boot.w.rebuildPlan(boot.clock.v, 'full', 0);
    await boot.w.tick();
    const fallbacks = () => boot.w.plan.beats.filter((b) => b.kind === 'activity' && b.fallback === true);
    assert.equal(fallbacks().length, 1, '应补 1 条 fallback activity');
    const fb = fallbacks()[0];
    assert.equal(fb.spot, '武侯祠');
    assert.equal(fb.at, 10.0);
    assert.equal(fb.until, 12.0);
    assert.match(fb.what, /轻松去处/);
    const marker = boot.w.st.spotPlanMarkers[`${DATE}|morning`];
    assert.ok(marker.fallbackPlannedAt);
    assert.equal(marker.fallbackSpot, '武侯祠');
    assert.equal(marker.fallbackBeatAt, 10.0);
    assert.ok(boot.w.st.planPatches.some((x) => x.fallback === true && x.spot === '武侯祠'));
    assert.equal(boot.events.filter((e) => String(e.senderKey).startsWith('spot-remind-')).length, 0, '兜底不发提醒');
    assert.equal(boot.events.some((e) => /轻松去处/.test(String(e.text ?? ''))), false, '兜底不 pushEvent');

    await boot.w.tick();
    assert.equal(fallbacks().length, 1, '重复 tick 不得再补 fallback');

    await boot.w.stop();
    const re = await reopenStay(boot.dir, boot.clock);
    await re.w.rebuildPlan(boot.clock.v, 'full', 0);
    assert.equal(re.w.plan.beats.filter((b) => b.kind === 'activity' && b.fallback === true).length, 1, '重启重建后 fallback 回贴且仅 1 条');
    await re.w.tick();
    assert.equal(re.w.plan.beats.filter((b) => b.kind === 'activity' && b.fallback === true).length, 1, '重启后 tick 不重复补');
    assert.equal(re.events.some((e) => /轻松去处/.test(String(e.text ?? ''))), false, '重启后兜底仍不 pushEvent');
    await re.w.stop();
  } finally {
    rmSync(boot.dir, { recursive: true, force: true });
  }
});

test('判据4：忙/睡期间不写 marker；恢复空闲且窗口内才提醒；离线跨半天截止不补', async () => {
  const clock = { v: new Date('2026-11-10T00:30:00Z') }; // 08:30 提醒点
  const { w, dir, events } = await (async () => {
    const clockObj = clock;
    const dir = mkdtempSync(join(tmpdir(), 'jr-free-busy-'));
    new StateStore(dir).save({
      ...initialState('lanzhou'),
      phase: 'staying',
      hereId: 'chengdu',
      stayDateKey: DATE,
      stayStartedAt: new Date(clockObj.v.getTime() - 86_400_000).toISOString(),
      tripStartedAt: new Date(clockObj.v.getTime() - 2 * 86_400_000).toISOString(),
      decidedOn: DATE,
      lastBeatKey: `${DATE}|breakfast|7.5`,
    });
    const rest = makeHost();
    const world = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: 'lanzhou' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => clockObj.v,
    });
    await world.start(rest.host);
    await world.rebuildPlan(clockObj.v, 'full', 0);
    return { w: world, dir, events: rest.events };
  })();
  try {
    // 08:30 正在 sleep（asleepUntil 到 10:00 当地）
    writeLife(dir, clock.v.getTime(), { asleepUntil: '2026-11-10T02:00:00.000Z' });
    await w.tick();
    assert.equal(events.filter((e) => String(e.senderKey).startsWith('spot-remind-')).length, 0, '睡眠中不提醒');
    assert.deepEqual(w.st.spotPlanMarkers ?? {}, {}, '忙/睡跳过不写 marker');

    // 09:15 恢复空闲（仍在提醒窗口且尚未到兜底点）
    clock.v = new Date('2026-11-10T01:15:00Z');
    writeLife(dir, clock.v.getTime(), { asleepUntil: '' });
    await w.tick();
    assert.equal(events.filter((e) => String(e.senderKey).startsWith('spot-remind-')).length, 1, '恢复空闲后窗口内补发一次提醒');
    assert.ok(w.st.spotPlanMarkers[`${DATE}|morning`]?.reminderSentAt);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 离线跨过半天截止（12:00）不倒补
  const clock2 = { v: new Date('2026-11-10T00:30:00Z') };
  const dir2 = mkdtempSync(join(tmpdir(), 'jr-free-late-'));
  try {
    new StateStore(dir2).save({
      ...initialState('lanzhou'),
      phase: 'staying',
      hereId: 'chengdu',
      stayDateKey: DATE,
      stayStartedAt: new Date(clock2.v.getTime() - 86_400_000).toISOString(),
      tripStartedAt: new Date(clock2.v.getTime() - 2 * 86_400_000).toISOString(),
      decidedOn: DATE,
      lastBeatKey: `${DATE}|breakfast|7.5`,
    });
    const rest = makeHost();
    const w2 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: 'lanzhou' },
      dataDir: dir2,
      botName: '大肥鱼',
      now: () => clock2.v,
    });
    await w2.start(rest.host);
    await w2.rebuildPlan(clock2.v, 'full', 0);
    writeLife(dir2, clock2.v.getTime(), { asleepUntil: '2026-11-10T05:00:00.000Z' });
    await w2.tick();
    clock2.v = new Date('2026-11-10T04:30:00Z'); // 当地 12:30 > 半天截止 12:00
    writeLife(dir2, clock2.v.getTime(), { asleepUntil: '' });
    await w2.tick();
    assert.equal(rest.events.filter((e) => String(e.senderKey).startsWith('spot-remind-')).length, 0, '跨截止不补提醒');
    assert.equal(w2.plan.beats.some((b) => b.kind === 'activity' && b.fallback === true), false, '跨截止不补兜底');
    await w2.stop();
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }
});

test('判据4：鱼排入替换 fallback 与 Patch，rebuild 后仍是用户景点，后续不再兜底', async () => {
  const boot = await bootStay({
    now: new Date('2026-11-10T02:00:00Z'), // 10:00 兜底点
    stateOverrides: { lastBeatKey: `${DATE}|breakfast|7.5` },
  });
  try {
    await boot.w.rebuildPlan(boot.clock.v, 'full', 0);
    await boot.w.tick();
    const fb = boot.w.plan.beats.find((b) => b.kind === 'activity' && b.fallback === true);
    assert.ok(fb, '先要有 fallback 节拍');

    const setSlot = tool(boot.w, 'journey_set_slot').handler;
    const r = await setSlot({ spot: '宽窄巷子', period: 'morning' });
    assert.equal(r.isError, undefined, `替换 fallback 失败：${r.text}`);
    assert.match(r.text, /已排入/);
    assert.match(r.text, /已替换原「随性逛逛」安排/);
    const acts = boot.w.plan.beats.filter((b) => b.kind === 'activity');
    assert.equal(acts.length, 1, '替换不得留下两条 activity');
    assert.equal(acts[0].spot, '宽窄巷子');
    assert.notEqual(acts[0].fallback, true);
    const marker = boot.w.st.spotPlanMarkers[`${DATE}|morning`];
    assert.ok(marker.userPlannedAt);
    assert.ok(marker.fallbackReplacedAt);
    assert.equal(boot.w.st.planPatches.some((x) => x.fallback === true && x.kind === 'activity'), false, '旧 fallback Patch 应移除');
    assert.equal(boot.w.st.planPatches.some((x) => x.spot === '宽窄巷子' && x.kind === 'activity'), true);

    await boot.w.rebuildPlan(boot.clock.v, 'full', 0);
    const rebuilt = boot.w.plan.beats.filter((b) => b.kind === 'activity');
    assert.equal(rebuilt.length, 1);
    assert.equal(rebuilt[0].spot, '宽窄巷子');
    assert.notEqual(rebuilt[0].fallback, true);
    await boot.w.tick();
    assert.equal(boot.w.plan.beats.filter((b) => b.kind === 'activity' && b.fallback === true).length, 0, '用户已排后不再兜底');
  } finally {
    rmSync(boot.dir, { recursive: true, force: true });
  }
});

test('判据4：journey_plan_change 替换 fallback 也移除旧 Patch 并写 mark', async () => {
  const boot = await bootStay({
    now: new Date('2026-11-10T02:00:00Z'),
    stateOverrides: { lastBeatKey: `${DATE}|breakfast|7.5` },
  });
  try {
    await boot.w.rebuildPlan(boot.clock.v, 'full', 0);
    await boot.w.tick();
    assert.ok(boot.w.plan.beats.some((b) => b.kind === 'activity' && b.fallback === true));
    const r = await boot.w.changePlan('锦里', '');
    assert.equal(r.isError, undefined, `journey_plan_change 替换失败：${r.text}`);
    assert.match(r.text, /改好了/);
    const acts = boot.w.plan.beats.filter((b) => b.kind === 'activity');
    assert.equal(acts.length, 1);
    assert.equal(acts[0].spot, '锦里');
    assert.notEqual(acts[0].fallback, true, '替换后不得保留 fallback 标记');
    assert.equal(boot.w.st.planPatches.some((x) => x.kind === 'activity' && x.fallback === true), false);
    const old = boot.w.st.planPatches.find((x) => (x.kind ?? 'activity') === 'activity' && x.spot === '锦里');
    assert.ok(old);
    assert.equal(old.until, 12.0, '替换应保留原 fallback 时长');
    const marker = boot.w.st.spotPlanMarkers[`${DATE}|morning`];
    assert.ok(marker?.userPlannedAt);
    assert.ok(marker?.fallbackReplacedAt);
    await boot.w.rebuildPlan(boot.clock.v, 'full', 0);
    const rebuilt = boot.w.plan.beats.filter((b) => b.kind === 'activity');
    assert.equal(rebuilt.length, 1);
    assert.equal(rebuilt[0].spot, '锦里');
    assert.notEqual(rebuilt[0].fallback, true);
    await boot.w.tick();
    assert.equal(boot.w.plan.beats.some((b) => b.kind === 'activity' && b.fallback === true), false, '替换后不再兜底');
  } finally {
    rmSync(boot.dir, { recursive: true, force: true });
  }
});

/* ---------------------------------------------------------------------------
 * 判据 5：模式切换、WebUI 与 ENV 门禁
 * ------------------------------------------------------------------------- */
test('判据5：auto 模式 tick 不提醒不兜底；WebUI/uiSnapshot/ENV 同步', async () => {
  const boot = await bootStay({
    now: new Date('2026-11-10T02:00:00Z'),
    cfgOverrides: { spotSchedulingMode: 'auto' },
    stateOverrides: { lastBeatKey: `${DATE}|breakfast|7.5` },
  });
  try {
    await boot.w.rebuildPlan(boot.clock.v, 'full', 0);
    await boot.w.tick();
    assert.deepEqual(boot.w.st.spotPlanMarkers ?? {}, {}, 'auto 模式不写排布 marker');
    assert.equal(boot.events.filter((e) => String(e.senderKey).startsWith('spot-remind-')).length, 0, 'auto 模式不轻提醒');
    assert.equal(boot.w.plan.beats.some((b) => b.kind === 'activity' && b.fallback === true), false, 'auto 模式不兜底');
  } finally {
    rmSync(boot.dir, { recursive: true, force: true });
  }

  const dir = mkdtempSync(join(tmpdir(), 'jr-free-ui-'));
  try {
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: 'lanzhou' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => AT_0800,
    });
    assert.equal(w.uiSnapshot().spotSchedulingMode, 'free');
    const ui = w.webUi();
    const res = await ui.invoke('now', 'saveSchedule', [{ spotSchedulingMode: 'auto' }]);
    assert.equal(res.ok, true);
    assert.equal(res.spotSchedulingMode, 'auto');
    assert.equal(w.cfg.spotSchedulingMode, 'auto');
    assert.equal((await ui.invoke('now', 'snapshot', [])).spotSchedulingMode, 'auto');
    const back = await ui.invoke('now', 'saveSchedule', [{ spotSchedulingMode: 'free' }]);
    assert.equal(back.ok, true);
    assert.equal(w.cfg.spotSchedulingMode, 'free');
    assert.equal(w.uiSnapshot().spotSchedulingMode, 'free');

    const webuiSrc = readFileSync(new URL('../dist/webui.js', import.meta.url), 'utf8');
    assert.match(webuiSrc, /景点排布模式/);
    assert.match(webuiSrc, /spotSchedulingMode/);
    assert.match(webuiSrc, /由鱼自行排布/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const env = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
  assert.match(env, /journey_set_slot/);
  assert.match(env, /白天景点默认你自排|open candidate|候选池/);
  assert.match(env, /period\/time/);
});

test('判据5：state normalize 校验新字段（spotVisits 去重 200、markers 60、fallback/until 类型）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-free-norm-'));
  try {
    const visits = [];
    for (let i = 0; i < 230; i++) {
      visits.push({ dateKey: DATE, cityId: 'chengdu', spot: `spot-${i}` });
    }
    visits.push({ dateKey: DATE, cityId: 'chengdu', spot: 'spot-229' }); // 重复
    visits.push({ dateKey: DATE, cityId: 'chengdu', spot: '' }); // 非法
    const markers = {};
    for (let d = 1; d <= 70; d++) {
      const dateKey = `2026-${String(10 + Math.floor((d - 1) / 28)).padStart(2, '0')}-${String(((d - 1) % 28) + 1).padStart(2, '0')}`;
      markers[`${dateKey}|morning`] = { cityId: 'chengdu', reminderSentAt: '2026-11-10T00:30:00.000Z', bad: 'x' };
    }
    markers['bad-key'] = { cityId: 'chengdu' };
    markers[`${DATE}|afternoon`] = { cityId: 'chengdu', fallbackBeatAt: 10, fallbackSpot: '武侯祠' };
    new StateStore(dir).save({
      ...initialState('lanzhou'),
      phase: 'staying',
      hereId: 'chengdu',
      spotVisits: visits,
      spotPlanMarkers: markers,
      duoBridge: { preferredSpots: { chengdu: ['锦里', '', '锦里'] } },
      planPatches: [
        { dateKey: DATE, cityId: 'chengdu', at: 9.5, what: '上午，武侯祠', spot: '武侯祠', until: 11.5, fallback: false, kind: 'activity' },
        { dateKey: DATE, cityId: 'chengdu', at: 14, what: '下午，宽窄巷子', spot: '宽窄巷子', until: 16, kind: 'activity', fromSpot: '武侯祠', autoOriginSpot: '锦里' },
        { dateKey: DATE, cityId: 'chengdu', at: 10.5, what: 'bad', spot: 'x', until: 'bad', kind: 'activity' },
        { dateKey: DATE, cityId: 'chengdu', at: 15, what: 'bad-origin', spot: 'y', kind: 'activity', autoOriginSpot: 7 },
      ],
    });
    const loaded = new StateStore(dir).load('lanzhou');
    assert.equal(loaded.problem, null);
    assert.equal(loaded.state.spotVisits.length, 200, 'spotVisits 最新保留 200 条');
    assert.equal(new Set(loaded.state.spotVisits.map((x) => `${x.dateKey}|${x.cityId}|${x.spot}`)).size, 200, 'spotVisits 去重');
    assert.ok(loaded.state.spotVisits.some((x) => x.spot === 'spot-229'));
    assert.equal(Object.keys(loaded.state.spotPlanMarkers).length, 60, 'markers 保留最近 60 个 key');
    assert.ok(!('bad-key' in loaded.state.spotPlanMarkers));
    assert.deepEqual(loaded.state.duoBridge.preferredSpots.chengdu.spots, ['锦里']);
    assert.equal(loaded.state.planPatches.length, 2, '非法 until / autoOriginSpot 的 Patch 应被丢弃');
    assert.equal(loaded.state.planPatches[0].until, 11.5);
    assert.equal(loaded.state.planPatches[0].fallback, false);
    assert.equal(loaded.state.planPatches[0].autoOriginSpot, undefined, '老 Patch 无 autoOriginSpot 仍兼容');
    assert.equal(loaded.state.planPatches[1].autoOriginSpot, '锦里');
    assert.equal(loaded.state.planPatches[1].fromSpot, '武侯祠');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
