/**
 * 单 30：作息与三餐时间可配置 + 开启「一起走」时主动消息/说说提示带「我们在一块儿」。
 *
 * 判据 1–4：
 * 1. 默认零回归：resolveDaySchedule() 精确 7 / 7.5 / 12.5 / 18.5 / 23，默认排表时点不变；
 * 2. 自定义作息与三餐在 bare / 常规全日 / 到达日生效，且上午/下午景点不与饭点重叠；
 * 3. 倒挂防呆：早饭早于起床时自动顺延，排表事件按 at 严格单调递增；
 * 4. withUser 正反态：开启时全部主动消息与说说提示含「我们在一块儿」，关闭时一律不含。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld, withUserTogetherNote } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS, resolveDaySchedule } = await import('../src/config.ts');
const { planDay, buildDayPlan } = await import('../src/plan/dayplan.ts');
const { cityById } = await import('../src/geo/cities.ts');

const LODGING = { tier: 'budget', kind: '快捷酒店', name: '测试客栈', price: 120, feel: '干净利落。' };
const XIAN = cityById('xian');
const HUANGSHAN = cityById('huangshan');
const CUSTOM = { wakeHour: 8.5, breakfastHour: 9, lunchHour: 13, dinnerHour: 19.5, sleepHour: 23.5 };

const byKind = (plan, kind) => plan.beats.filter((b) => b.kind === kind);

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
      store: {},
      drainPendingEvents: async () => [],
      modelFacts: { accepts: () => true },
    },
  };
}

test('判据1 默认零回归：resolveDaySchedule() 精确默认值，默认排表时点不变', () => {
  const d = resolveDaySchedule();
  assert.deepEqual(d, { wakeHour: 7, sleepHour: 23, breakfastHour: 7.5, lunchHour: 12.5, dinnerHour: 18.5 });
  assert.equal(resolveDaySchedule(undefined).wakeHour, 7);
  assert.equal(resolveDaySchedule({}).breakfastHour, 7.5);
  // 非有限/非法值回退默认
  assert.deepEqual(resolveDaySchedule({ wakeHour: Number.NaN, sleepHour: 'bad' }), d);

  const plan = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING });
  assert.equal(byKind(plan, 'wake')[0].at, 7);
  assert.equal(byKind(plan, 'breakfast')[0].at, 7.5);
  assert.equal(byKind(plan, 'lunch')[0].at, 12.5);
  assert.equal(byKind(plan, 'dinner')[0].at, 18.5);
  assert.equal(byKind(plan, 'sleep')[0].at, 23);
  // 默认景点窗口保持 9.5 / 14.5，下午 17.75 收尾
  const acts = byKind(plan, 'activity').filter((b) => b.until !== undefined);
  assert.equal(acts[0].at, 9.5);
  assert.equal(acts[0].until, 11.75);
  assert.equal(acts[1].at, 14.5);
  assert.equal(acts[1].until, 17.75);
  // 默认零回归下 buildDayPlan 与 planDay 同一实现
  assert.equal(buildDayPlan, planDay);
});

test('判据2 自定义作息与三餐生效：bare / 常规全日 / 到达日精确落点且景点不撞饭点', async () => {
  // 嵌套 schedule 与扁平字段都认，HH:MM 也能解析
  assert.deepEqual(resolveDaySchedule({ schedule: CUSTOM }), {
    wakeHour: 8.5, sleepHour: 23.5, breakfastHour: 9, lunchHour: 13, dinnerHour: 19.5,
  });
  assert.deepEqual(resolveDaySchedule({ schedule: { wakeHour: '08:30', breakfastHour: '09:00', lunchHour: '13:00', dinnerHour: '19:30', sleepHour: '23:30' } }), {
    wakeHour: 8.5, sleepHour: 23.5, breakfastHour: 9, lunchHour: 13, dinnerHour: 19.5,
  });
  // 睡觉输入 0..2 自动折算次日
  assert.equal(resolveDaySchedule({ sleepHour: 0.5 }).sleepHour, 24.5);

  // bare 骨架
  const bare = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING, bare: true, schedule: CUSTOM });
  assert.equal(byKind(bare, 'wake')[0].at, 8.5);
  assert.equal(byKind(bare, 'breakfast')[0].at, 9);
  assert.equal(byKind(bare, 'lunch')[0].at, 13);
  assert.equal(byKind(bare, 'dinner')[0].at, 19.5);
  assert.equal(byKind(bare, 'sleep')[0].at, 23.5);
  assert.equal(byKind(bare, 'activity').length, 0, 'bare 不该排景点');

  // 常规全日
  const full = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING, schedule: CUSTOM });
  assert.equal(byKind(full, 'wake')[0].at, 8.5);
  assert.equal(byKind(full, 'breakfast')[0].at, 9);
  assert.equal(byKind(full, 'lunch')[0].at, 13);
  assert.equal(byKind(full, 'dinner')[0].at, 19.5);
  assert.equal(byKind(full, 'sleep')[0].at, 23.5);
  const am = byKind(full, 'activity').find((b) => b.until !== undefined && b.at < 13);
  const pm = byKind(full, 'activity').find((b) => b.until !== undefined && b.at > 13);
  assert.ok(am && pm, '常规全日应有上午/下午两段景点');
  assert.ok(am.at >= 9 + 1, `上午景点应晚于早饭后 1 小时，实际 ${am.at}`);
  assert.ok((am.until ?? 0) <= 13, `上午景点不应压到午饭：until=${am.until}`);
  assert.ok(pm.at >= 13 + 1.5, `下午景点应晚于午饭后 1.5 小时，实际 ${pm.at}`);
  assert.ok((pm.until ?? 0) <= 19.5 - 0.5, `下午景点不应压到晚饭：until=${pm.until}`);
  for (const meal of ['breakfast', 'lunch', 'dinner']) {
    const mAt = byKind(full, meal)[0].at;
    for (const a of [am, pm]) {
      assert.ok(!(mAt > a.at && mAt < (a.until ?? a.at)), `${meal}@${mAt} 与景点 ${a.at}..${a.until} 重叠`);
    }
  }
  assert.equal(full.beats.every((b, i) => i === 0 || b.at >= full.beats[i - 1].at), true, '常规全日应时间递增');

  // 到达日（上午 8 点到站）
  const arrival = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'arrival', startHour: 8, lodging: LODGING, schedule: CUSTOM });
  assert.equal(byKind(arrival, 'breakfast')[0].at, 9);
  assert.equal(byKind(arrival, 'lunch')[0].at, 13);
  assert.equal(byKind(arrival, 'dinner')[0].at, 19.5);
  assert.equal(byKind(arrival, 'sleep')[0].at, 23.5);
  const arrActs = byKind(arrival, 'activity');
  assert.ok(arrActs.every((a) => a.at >= 9 + 1), '到达日上午景点应在早饭后');
  assert.ok(arrActs.some((a) => a.at >= 13 + 1.5), '到达日下午景点应在午饭后');
  for (const meal of ['breakfast', 'lunch', 'dinner']) {
    const mAt = byKind(arrival, meal)[0].at;
    for (const a of arrActs) {
      if (a.until !== undefined) assert.ok(!(mAt > a.at && mAt < a.until), `${meal}@${mAt} 与到达日景点重叠`);
    }
  }
  assert.equal(arrival.beats.every((b, i) => i === 0 || b.at >= arrival.beats[i - 1].at), true, '到达日应时间递增');

  // WebUI 配置面板：存在「作息与三餐时间」设置项，保存即生效并给出校验/顺延提示
  const webuiSrc = readFileSync(new URL('../dist/webui.js', import.meta.url), 'utf8');
  assert.match(webuiSrc, /作息与三餐时间/, 'dist/webui.js 缺少「作息与三餐时间」设置项');
  assert.match(webuiSrc, /saveSchedule/, 'dist/webui.js 未接到作息保存入口');
  const dir = mkdtempSync(join(tmpdir(), 'jr-sched-save-'));
  try {
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-11-24T04:00:00Z'),
    });
    const { host } = makeHost();
    await w.start(host);
    const ui = w.webUi();
    assert.ok(ui && typeof ui.invoke === 'function', 'webUi 应可 invoke');
    const before = await ui.invoke('now', 'snapshot', []);
    assert.equal(before.schedule.wakeHour, 7);
    const res = await ui.invoke('now', 'saveSchedule', [{
      wakeHour: '08:30', breakfastHour: '07:30', lunchHour: 13, dinnerHour: 19.5, sleepHour: '23:30',
    }]);
    assert.equal(res.ok, true);
    assert.equal(res.schedule.wakeHour, 8.5);
    assert.equal(res.schedule.breakfastHour, 8.75, '倒挂早饭经保存应自动顺延');
    assert.equal(res.schedule.lunchHour, 13);
    assert.equal(res.schedule.dinnerHour, 19.5);
    assert.equal(res.schedule.sleepHour, 23.5);
    assert.match(res.message, /已保存并生效/);
    assert.match(res.message, /自动调整为/);
    assert.equal(w.cfg.wakeHour, 8.5, '保存即生效到活配置');
    const after = await ui.invoke('now', 'snapshot', []);
    assert.equal(after.schedule.wakeHour, 8.5);
    assert.equal(after.schedule.breakfastHour, 8.75);
    await w.stop?.();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据3 倒挂防呆：早饭早于起床自动顺延 >= 8.75，排表 at 严格单调递增', () => {
  const d = resolveDaySchedule({ wakeHour: 8.5, breakfastHour: 7.5 });
  assert.equal(d.wakeHour, 8.5);
  assert.ok(d.breakfastHour >= 8.75, `早饭应顺延到 >=8.75，实际 ${d.breakfastHour}`);
  assert.equal(d.breakfastHour, 8.75);
  assert.ok(d.lunchHour > d.breakfastHour && d.dinnerHour > d.lunchHour && d.sleepHour > d.dinnerHour, '三餐与睡觉必须严格递增');

  const plan = buildDayPlan({
    city: XIAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING,
    schedule: { wakeHour: 8.5, breakfastHour: 7.5 },
  });
  const wake = byKind(plan, 'wake')[0];
  const breakfast = byKind(plan, 'breakfast')[0];
  assert.equal(wake.at, 8.5);
  assert.ok(breakfast.at >= 8.75, `排表早饭应在 8.75 之后，实际 ${breakfast.at}`);
  assert.ok(breakfast.at > wake.at, '绝不能七点半吃饭八点半起床');
  for (let i = 1; i < plan.beats.length; i++) {
    assert.ok(
      plan.beats[i].at > plan.beats[i - 1].at,
      `事件 at 必须严格单调递增：第 ${i - 1} 个 ${plan.beats[i - 1].at}（${plan.beats[i - 1].kind}）→ 第 ${i} 个 ${plan.beats[i].at}（${plan.beats[i].kind}）`,
    );
  }
});

/** 跑一遍 withUser=true/false 的主干主动消息场景，返回事件与提示文案。 */
async function runWithUserScenario(withUser) {
  const dir = mkdtempSync(join(tmpdir(), `jr-single30-${withUser ? 'on' : 'off'}-`));
  let cur = new Date('2026-11-24T04:00:00Z');
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', withUser, beatGap: 2 },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => cur,
  });
  const { host, events } = makeHost();
  try {
    await w.start(host);
    const summaryHome = w.nowSummary();
    const vars = w.envPromptVars();
    const tpl = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
    const renderedEnv = tpl.replace(/\{\{([^}]+)\}\}/g, (_, k) => String(vars[k.trim()] ?? ''));
    const sessionNotices = [summaryHome, renderedEnv, vars['journey.withUser'] ?? '', vars['journey.withUserNote'] ?? ''];

    // 出发 -> 到达 -> 新一天
    await w.depart(cur, true, { to: XIAN });
    const departEv = events.find((e) => e.type === 'journey.depart');
    assert.ok(departEv, '应推送 journey.depart');
    assert.ok(w.st.leg, '出发后应有 leg');
    cur = new Date(Date.parse(w.st.leg.arriveAt) + 60_000);
    await w.arrive(cur, w.st.leg);
    const arriveEv = events.find((e) => e.type === 'journey.arrive');
    assert.ok(arriveEv, '应推送 journey.arrive');

    cur = new Date(cur.getTime() + 24 * 3_600_000);
    await w.stayTick(cur);
    const dayEv = events.find((e) => e.type === 'journey.day');
    assert.ok(dayEv, '跨天后应推送 journey.day');

    // 景点 / 餐饮 / 夜游 / 酒店节拍
    const dateKey = '2026-11-25';
    w.st = {
      ...w.st,
      phase: 'staying',
      hereId: XIAN.id,
      stayDateKey: dateKey,
      decidedOn: dateKey,
      lastBeatKey: null,
      rest: null,
      pledge: null,
    };
    w.plan = {
      dateKey,
      cityId: XIAN.id,
      shape: 'full',
      sunriseHour: 7.2,
      sunsetHour: 17.5,
      weather: null,
      nightOption: '大唐不夜城，灯是从头亮到尾的',
      lodging: { tier: 'comfort', kind: '舒适酒店', name: '长安客栈', price: 240, feel: '安静。' },
      commute: { trips: 0, price: 0, modes: [] },
      extras: { items: [], price: 0 },
      neighbors: [],
      pool: 0,
      invites: [],
      beats: [
        { at: 7.5, kind: 'breakfast', what: '早饭，肉夹馍' },
        { at: 9.5, kind: 'activity', what: '上午，兵马俑', spot: '兵马俑', until: 11.75 },
        { at: 12.5, kind: 'lunch', what: '午饭，羊肉泡馍' },
        { at: 18.5, kind: 'dinner', what: '晚饭，葫芦鸡' },
        { at: 20.25, kind: 'night', what: '大唐不夜城，灯是从头亮到尾的' },
        { at: 21.5, kind: 'hotel', what: '回舒适酒店。安静。' },
        { at: 23, kind: 'sleep', what: '睡' },
      ],
    };
    const steps = [
      [7.6, 'breakfast'],
      [9.6, 'activity'],
      [12.6, 'lunch'],
      [18.6, 'dinner'],
      [20.3, 'night'],
      [21.6, 'hotel'],
    ];
    const beatEvents = [];
    for (const [hour, kind] of steps) {
      const before = events.length;
      await w.advanceBeats(cur, XIAN, hour, dateKey);
      const added = events.slice(before).filter((e) => e.type === 'journey.beat' && e.senderKey?.startsWith(`beat-${dateKey}-${kind}`));
      assert.ok(added.length >= 1, `应推送 ${kind} 节拍`);
      beatEvents.push(...added);
    }

    // 打工 + 归家主动消息
    w.st = { ...w.st, phase: 'staying', hereId: XIAN.id, work: null, lastBeatKey: null };
    await w.startWork(cur, XIAN);
    const workEv = events.find((e) => e.type === 'journey.work');
    assert.ok(workEv, '应推送 journey.work');
    await w.goHome(cur, XIAN, 'called', { travelMode: 'instant' });
    const homeEv = events.find((e) => e.type === 'journey.home');
    assert.ok(homeEv, '应推送 journey.home');

    // 同行状态切换（从相反态切到当前态）
    const toggleDir = mkdtempSync(join(tmpdir(), 'jr-single30-toggle-'));
    const toggleWorld = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', withUser: !withUser },
      dataDir: toggleDir,
      botName: '大肥鱼',
      now: () => cur,
    });
    const toggleOut = makeHost();
    let toggleBeats = [];
    try {
      await toggleWorld.start(toggleOut.host);
      toggleWorld.st = {
        ...toggleWorld.st,
        phase: 'staying',
        hereId: XIAN.id,
        stayDateKey: '2026-11-25',
        decidedOn: '2026-11-25',
        lastBeatKey: '2026-11-25|activity|14.5',
      };
      toggleWorld.plan = {
        cityId: XIAN.id,
        dateKey: '2026-11-25',
        sunriseHour: 7.2,
        sunsetHour: 17.5,
        weather: null,
        lodging: { name: '长安客栈', tier: 'comfort', kind: '舒适酒店', price: 240, feel: '安静' },
        beats: [{ at: 14.5, kind: 'activity', what: '下午，大雁塔', spot: '大雁塔', until: 17 }],
      };
      await toggleWorld.tick();
      toggleWorld.cfg.withUser = withUser;
      cur = new Date(cur.getTime() + 1000);
      await toggleWorld.tick();
      toggleBeats = toggleOut.events.filter((e) => e.senderKey?.startsWith('with-user-'));
      assert.equal(toggleBeats.length, 1, '切换同行开关应推送一次状态更新');
    } finally {
      await toggleWorld.stop?.();
      rmSync(toggleDir, { recursive: true, force: true });
    }

    const activeEvents = [
      departEv, arriveEv, dayEv, ...beatEvents, workEv, homeEv, ...toggleBeats,
    ];
    return { events: activeEvents, sessionNotices };
  } finally {
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('判据4 我们在一块儿开关正反态：true 全部主动消息/说说提示包含，false 一律不含', async () => {
  // 辅助函数本身
  assert.match(withUserTogetherNote(true), /我们在一块儿/);
  assert.equal(withUserTogetherNote(false), '');

  const on = await runWithUserScenario(true);
  for (const ev of on.events) {
    assert.match(ev.text, /我们在一块儿/, `withUser=true 时 ${ev.type}（${ev.senderKey}）缺少同行提示：${ev.text}`);
  }
  for (const text of on.sessionNotices) {
    assert.match(text, /我们在一块儿/, `withUser=true 时提示文本缺少「我们在一块儿」：${text.slice(0, 120)}`);
  }
  // 覆盖的事件面要足够宽：出发/到达/新一天/餐饮/景点/夜游/酒店/打工/归家/同行状态切换
  const types = new Set(on.events.map((e) => e.type));
  for (const t of ['journey.depart', 'journey.arrive', 'journey.day', 'journey.beat', 'journey.work', 'journey.home']) {
    assert.ok(types.has(t), `缺少主动消息类型 ${t}`);
  }
  const beatTexts = on.events.filter((e) => e.type === 'journey.beat').map((e) => e.text).join('\n');
  for (const kw of ['早饭', '上午，兵马俑', '午饭', '晚饭', '大唐不夜城', '回舒适酒店']) {
    assert.ok(beatTexts.includes(kw), `节拍覆盖里缺少「${kw}」场景`);
  }

  const off = await runWithUserScenario(false);
  for (const ev of off.events) {
    assert.doesNotMatch(ev.text, /我们在一块儿/, `withUser=false 时 ${ev.type}（${ev.senderKey}）不得出现「我们在一块儿」：${ev.text}`);
  }
  for (const text of off.sessionNotices) {
    assert.doesNotMatch(text, /我们在一块儿/, `withUser=false 时提示文本不得出现「我们在一块儿」：${text.slice(0, 120)}`);
  }
  assert.ok(off.events.length >= 10, `关闭态场景事件数过少：${off.events.length}`);
});

/** 单 30 R1-R2：任何 activity 都不覆盖饭点、不与饭点同刻；午饭/晚饭前必须留出 0.5h 余量。 */
function assertNoMealOverlap(plan, label) {
  const meals = plan.beats.filter((b) => b.kind === 'breakfast' || b.kind === 'lunch' || b.kind === 'dinner');
  const acts = plan.beats.filter((b) => b.kind === 'activity');
  for (const a of acts) {
    for (const m of meals) {
      assert.notEqual(a.at, m.at, `${label}: activity 与 ${m.kind} 同刻 at=${a.at}`);
      if (a.until !== undefined) {
        assert.ok(!(m.at >= a.at && m.at < a.until), `${label}: ${m.kind}@${m.at} 落在 activity ${a.at}..${a.until} 内`);
        if (a.at < m.at && m.kind !== 'breakfast') {
          assert.ok(a.until <= m.at - 0.5 + 1e-9, `${label}: activity ${a.at}..${a.until} 未在 ${m.kind}@${m.at} 前留 0.5h`);
        }
      }
    }
  }
}

/** 单 30 R4：beats 必须按 at 严格递增（不得出现任何两个节点同 at）。 */
function assertBeatsStrictlyIncreasing(plan, label) {
  for (let i = 1; i < plan.beats.length; i += 1) {
    assert.ok(plan.beats[i].at > plan.beats[i - 1].at,
      `${label}: beats 应严格递增无重复 at，${plan.beats[i - 1].at}(${plan.beats[i - 1].kind}) → ${plan.beats[i].at}(${plan.beats[i].kind})`);
  }
}

test('复验返修 R1：wake=11 / wake=10 / 午饭晚饭相邻配置下景点不跨饭点或与饭点同刻', () => {
  const cases = [
    { label: 'wake=11', schedule: { wakeHour: 11 } },
    { label: 'wake=10', schedule: { wakeHour: 10 } },
    { label: 'lunch15.5-dinner17.5-sleep26', schedule: { lunchHour: 15.5, dinnerHour: 17.5, sleepHour: 26 } },
  ];
  for (const { label, schedule } of cases) {
    for (const dateKey of ['2026-11-10', '2026-11-11']) {
      const plan = buildDayPlan({ city: XIAN, dateKey, shape: 'full', lodging: LODGING, schedule });
      assertNoMealOverlap(plan, `${label}/${dateKey}`);
      for (let i = 1; i < plan.beats.length; i += 1) {
        assert.ok(plan.beats[i].at > plan.beats[i - 1].at,
          `${label}/${dateKey}: beats 应严格递增，${plan.beats[i - 1].at}(${plan.beats[i - 1].kind}) → ${plan.beats[i].at}(${plan.beats[i].kind})`);
      }
    }
  }

  // 审查复现原始失败点：wake=11 不再出现 activity@13..13.75 与 lunch@13 同刻；应跳过上午景点只排下午。
  const p11 = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING, schedule: { wakeHour: 11 } });
  assert.equal(byKind(p11, 'lunch')[0].at, 13);
  assert.equal(byKind(p11, 'activity').some((a) => a.at < 13 && a.until !== undefined), false, 'wake=11 上午无窗口应跳过上午景点');
  assert.ok(byKind(p11, 'activity').some((a) => a.at >= 13), 'wake=11 仍应排下午景点');

  // wake=10 不再出现 activity@12..12.75 压 lunch@12.5。
  const p10 = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING, schedule: { wakeHour: 10 } });
  assert.equal(byKind(p10, 'lunch')[0].at, 12.5);
  assert.equal(byKind(p10, 'activity').some((a) => a.until !== undefined && a.at < 12.5 && a.until > 12), false, 'wake=10 上午窗不足应跳过，不得硬塞到午饭后');

  // lunch15.5 / dinner17.5：下午无窗口应跳过，绝不出现 activity@17.5..18.25 压 dinner@17.5。
  const pLate = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING, schedule: { lunchHour: 15.5, dinnerHour: 17.5, sleepHour: 26 } });
  assert.equal(byKind(pLate, 'dinner')[0].at, 17.5);
  assert.equal(byKind(pLate, 'activity').some((a) => a.at >= 15.5 && a.at < 17.5), false, '晚饭前窗口不足应跳过下午景点');
  assert.ok(byKind(pLate, 'activity').some((a) => a.until !== undefined && a.at < 15.5), '上午长窗口仍应排上午景点');
});

test('复验返修 R2：默认作息到达日 16.25/16.5/16.75 晚间景点按窗口截断且不跨晚饭', () => {
  for (const startHour of [16.25, 16.5, 16.75]) {
    const plan = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'arrival', startHour, lodging: LODGING });
    assertNoMealOverlap(plan, `arrival start=${startHour}`);
    const dinner = byKind(plan, 'dinner')[0];
    assert.equal(dinner.at, 18.5);
    for (const a of byKind(plan, 'activity')) {
      assert.ok(a.at < dinner.at, `arrival ${startHour}: 景点不得晚于晚饭开始`);
      if (a.until !== undefined) {
        assert.ok(a.until <= dinner.at - 0.5 + 1e-9, `arrival ${startHour}: 景点 ${a.at}..${a.until} 必须在晚饭前 0.5h 收尾`);
      }
    }
  }
  // 16.25 仍有 0.5h 窗口可截断安排；16.5/16.75 窗口不足最短时长应跳过直接晚饭。
  const p1625 = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'arrival', startHour: 16.25, lodging: LODGING });
  const lateActs = byKind(p1625, 'activity').filter((a) => a.until !== undefined);
  assert.ok(lateActs.length >= 1);
  assert.ok(lateActs.every((a) => a.until <= 18.0 + 1e-9));
  for (const startHour of [16.5, 16.75]) {
    const p = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'arrival', startHour, lodging: LODGING });
    assert.equal(byKind(p, 'activity').some((a) => a.until !== undefined), false, `arrival ${startHour} 剩余不足 0.5h 应跳过景点`);
  }
});

test('复验返修 R1 扫描：wake 4–11 / sleep 20–26 合法配置无 activity 跨饭点或与饭点同刻，倒挂归一化仍单调', () => {
  const schedules = [];
  for (const wakeHour of [4, 6, 8, 10, 11]) {
    for (const sleepHour of [20, 23, 26]) schedules.push({ wakeHour, sleepHour });
  }
  for (const wakeHour of [4, 7, 11]) {
    for (const sleepHour of [20, 26]) {
      schedules.push({ wakeHour, sleepHour, breakfastHour: wakeHour, lunchHour: 10.5, dinnerHour: 16.5 });
      schedules.push({ wakeHour, sleepHour, lunchHour: 15.5, dinnerHour: 17.5 });
      schedules.push({ wakeHour, sleepHour, breakfastHour: wakeHour + 0.25, lunchHour: 15.5, dinnerHour: 17.5 });
    }
  }
  for (const s of schedules) {
    const d = resolveDaySchedule(s);
    assert.ok(d.wakeHour < d.breakfastHour && d.breakfastHour < d.lunchHour
      && d.lunchHour < d.dinnerHour && d.dinnerHour < d.sleepHour,
      `${JSON.stringify(s)} 归一化后必须严格单调：${JSON.stringify(d)}`);
    for (const dateKey of ['2026-11-10', '2026-11-11']) {
      for (const shape of ['full', 'last']) {
        const plan = buildDayPlan({ city: XIAN, dateKey, shape, lodging: LODGING, schedule: s });
        assertNoMealOverlap(plan, `${JSON.stringify(s)}/${dateKey}/${shape}`);
        const hsPlan = buildDayPlan({ city: HUANGSHAN, dateKey, shape, lodging: LODGING, schedule: s });
        assertNoMealOverlap(hsPlan, `${JSON.stringify(s)}/${dateKey}/${shape}/huangshan`);
      }
    }
    for (const startHour of [0.5, 5, 8, 10, 12, 13.5, 14, 16.25, 16.5, 16.75, 17.5, 19, 20.5]) {
      const plan = buildDayPlan({ city: XIAN, dateKey: '2026-11-10', shape: 'arrival', startHour, lodging: LODGING, schedule: s });
      assertNoMealOverlap(plan, `${JSON.stringify(s)}/arrival@${startHour}`);
    }
  }
});

test('复验返修 R3：黄山 wholeDay 整日景点在午饭处拆成上午/下午两段，任何合法作息下不覆盖/同刻饭点', () => {
  const cases = [
    { label: 'default', schedule: undefined },
    { label: 'wake=11', schedule: { wakeHour: 11 } },
    { label: 'lunch15.5-dinner17.5-sleep26', schedule: { lunchHour: 15.5, dinnerHour: 17.5, sleepHour: 26 } },
    { label: 'wake=4-sleep=20', schedule: { wakeHour: 4, sleepHour: 20 } },
  ];
  for (const { label, schedule } of cases) {
    const plan = buildDayPlan({ city: HUANGSHAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING, schedule });
    assertNoMealOverlap(plan, `huangshan/${label}`);
    const spotActs = byKind(plan, 'activity').filter((a) => a.until !== undefined && a.spot);
    assert.ok(spotActs.length >= 1, `huangshan/${label}: 缺少带时段景点活动`);
    assert.equal(new Set(spotActs.map((a) => a.spot)).size, 1, `huangshan/${label}: wholeDay 必须保持同一景点`);
    for (let i = 1; i < plan.beats.length; i += 1) {
      assert.ok(plan.beats[i].at > plan.beats[i - 1].at,
        `huangshan/${label}: beats 应严格递增无重复 at，${plan.beats[i - 1].at}(${plan.beats[i - 1].kind}) → ${plan.beats[i].at}(${plan.beats[i].kind})`);
    }
  }

  // 默认作息：整日景点拆为上午（<= lunch-0.5）与下午（>=17 收尾）两段，同景点。
  const dplan = buildDayPlan({ city: HUANGSHAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING });
  const dActs = byKind(dplan, 'activity').filter((a) => a.until !== undefined && a.spot);
  assert.ok(dActs.length >= 2, `默认 wholeDay 应拆成上午/下午两段，实际 ${dActs.length} 段`);
  assert.ok(dActs.some((a) => a.at < 12.5 && a.until <= 12.0 + 1e-9), '上午段必须在 lunch@12.5 前 0.5h 收尾');
  assert.ok(dActs.some((a) => a.at >= 12.5 && a.until >= 17 && a.until <= 17.5 + 1e-9), '下午段应撑到 17 点以后且不超过 17.5');
  assert.equal(new Set(dActs.map((a) => a.spot)).size, 1, '默认 wholeDay 上午/下午必须是同一景点');

  // wake=11：morningStart=13 与 lunch@13 同刻的上午段必须跳过，只留下午段。
  const wplan = buildDayPlan({ city: HUANGSHAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING, schedule: { wakeHour: 11 } });
  const wActs = byKind(wplan, 'activity').filter((a) => a.until !== undefined && a.spot);
  assert.equal(byKind(wplan, 'lunch')[0].at, 13);
  assert.equal(wActs.some((a) => a.at < 13), false, 'wake=11 不得排与 lunch@13 同刻/在前的上午段');
  assert.ok(wActs.some((a) => a.at >= 13), 'wake=11 仍应保留下午段');

  // lunch15.5 dinner17.5：上午段最晚到 15.0，下午窗不足应跳过，不得覆盖/同刻 dinner。
  const lplan = buildDayPlan({ city: HUANGSHAN, dateKey: '2026-11-10', shape: 'full', lodging: LODGING, schedule: { lunchHour: 15.5, dinnerHour: 17.5, sleepHour: 26 } });
  const lActs = byKind(lplan, 'activity').filter((a) => a.until !== undefined && a.spot);
  assert.ok(lActs.length >= 1);
  assert.ok(lActs.every((a) => a.until <= 15.0 + 1e-9), 'lunch15.5 配置上午段最晚到 15.0');
});

test('复验返修 R4：北京/桂林 wake=11 中段 activity 不与 festival 同刻，full/last 全 beats 严格递增无重复 at', () => {
  for (const cityId of ['beijing', 'guilin']) {
    const city = cityById(cityId);
    assert.ok(city, `缺少城市 ${cityId}`);
    for (const shape of ['full', 'last']) {
      const plan = buildDayPlan({ city, dateKey: '2026-11-10', shape, lodging: LODGING, schedule: { wakeHour: 11 } });
      const label = `${cityId}/2026-11-10/${shape}/wake11`;
      const acts = byKind(plan, 'activity');
      const fest = acts.find((b) => /^赶上/.test(b.what || ''));
      assert.ok(fest, `${label}: 应有节日 activity`);
      assert.equal(acts.some((a) => a !== fest && a.at === fest.at), false, `${label}: activity（含中段）不得与 festival@${fest.at} 同刻`);
      assertNoMealOverlap(plan, label);
      assertBeatsStrictlyIncreasing(plan, label);
    }
  }
  // 显式复现审查场景：北京 11-10 wake=11 原 activity 中段与香山红叶节同刻 16.75
  const bj = buildDayPlan({ city: cityById('beijing'), dateKey: '2026-11-10', shape: 'full', lodging: LODGING, schedule: { wakeHour: 11 } });
  const bjFest = byKind(bj, 'activity').filter((b) => /^赶上/.test(b.what || ''));
  assert.equal(bjFest.length, 1, '北京 11-10 应有 1 条节日活动');
  assert.equal(byKind(bj, 'activity').filter((b) => b.at === bjFest[0].at).length, 1, '节日时刻只应有 1 条 activity');
});

test('复验返修 R4 扫描：典型节日城市 full/last 合法配置全 beats 无重复 at、无 activity/festival/meal 同刻', () => {
  const cities = ['beijing', 'guilin', 'hangzhou', 'jinan', 'xian', 'huangshan', 'shanghai', 'chengdu'].map((id) => cityById(id));
  const schedules = [
    undefined,
    { wakeHour: 10 },
    { wakeHour: 11 },
    { wakeHour: 4, sleepHour: 20 },
    { lunchHour: 15.5, dinnerHour: 17.5, sleepHour: 26 },
    { breakfastHour: 4, lunchHour: 10.5, dinnerHour: 16.5, sleepHour: 20 },
  ];
  for (const city of cities) {
    for (const dateKey of ['2026-10-20', '2026-11-10']) {
      for (const shape of ['full', 'last']) {
        for (const schedule of schedules) {
          const plan = buildDayPlan({ city, dateKey, shape, lodging: LODGING, schedule });
          const label = `${city.id}/${dateKey}/${shape}/${JSON.stringify(schedule)}`;
          assertNoMealOverlap(plan, label);
          assertBeatsStrictlyIncreasing(plan, label);
          const fest = byKind(plan, 'activity').filter((b) => /^赶上/.test(b.what || ''));
          for (const f of fest) {
            assert.equal(byKind(plan, 'activity').filter((a) => a !== f && a.at === f.at).length, 0, `${label}: 有 activity 与 festival@${f.at} 同刻`);
          }
        }
      }
    }
  }
});
