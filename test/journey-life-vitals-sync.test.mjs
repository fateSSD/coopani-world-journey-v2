/**
 * 单 5：journey 旅途与生活五维联动（2026-12-14）。
 *
 * 逐条钉策划单 `journey-life-vitals-sync.md` 的判据：
 *  - 酒店设施描述不误触发洗浴；手动 / 自动泡澡重启只结算一次
 *  - 预约餐稳定 mealId：顺延只改 at、重启不复活旧钟点、改逛街 / 撤销零笔
 *  - 在家与旅途预约未来餐到点结算；「泡汤」不被当成吃饭
 *  - 离线跨拍不吞餐、rest 回精防刷、酒店保底、长途餐饮、睡眠归 life、无 life 零副作用
 *  - R1：readLifeTownCity 处理带连字符的 town.id 时补前缀候选
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { planMethods, adjustPlanForLife } = await import('../src/world-plan.ts');
const { purseMethods } = await import('../src/world-purse.ts');
const { inferHotelActionFromText } = await import('../src/plan/leisure.ts');

const CITY = cityById('chongqing');
const DATE = '2026-11-09';
/** 重庆当地 13:00（UTC+8 → 05:00Z）。 */
const NOON = new Date('2026-11-09T05:00:00Z');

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
    ok: true, status: 200, json: async () => ({ status: '1', pois }),
  });
  return () => { globalThis.fetch = real; };
}

const okPois = [
  { name: '巷口老灶面馆', address: '渝中区民生路', type: '餐饮服务;中餐厅;面馆', biz_ext: { rating: '4.5' } },
];

function baseLedger() {
  return { sentKeys: [], bathDoneDays: [], scheduledMeals: [] };
}

/** 手搭一个带齐 planMethods 的桩，便于直接驱动 advanceBeats / applyPlanPatches。 */
function makeStub(dir, opts = {}) {
  const nowDate = opts.now ?? new Date(NOON.getTime() + 8 * 3_600_000);
  const cfg = { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' };
  if (opts.withLife !== false) writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
  const stub = {
    opts: { dataDir: dir, botName: '大肥鱼' },
    cfg,
    st: {
      ...initialState('lanzhou'),
      phase: 'staying',
      hereId: CITY.id,
      homeId: 'lanzhou',
      lastBeatKey: null,
      rest: null,
      pledge: null,
      lifeEffectLedger: baseLedger(),
      restLifeEffectOn: null,
      ...(opts.st ?? {}),
    },
    plan: {
      dateKey: DATE,
      cityId: CITY.id,
      weather: null,
      lodging: { tier: 'budget' },
      beats: [],
      ...(opts.plan ?? {}),
    },
    host: null,
    pendingBeats: new Map(),
    awayReviewMs: 0,
    realNow: () => nowDate,
    worldNow: () => nowDate,
    persist() {},
    push: async () => {},
    purseRich: () => false,
    cleanupSpendTickets() {},
    cityOrNull: (id) => cityById(id) ?? null,
    readLifeSchedule: () => opts.sch ?? null,
    activePledge: () => null,
    whoOfPledge: () => '',
    maybePhoto: async () => {},
    queueLifeSpend: purseMethods.queueLifeSpend,
    queueLifeEffect: purseMethods.queueLifeEffect,
    ...planMethods,
  };
  return stub;
}

async function realWorld(dir, now = NOON, phase = 'staying') {
  writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', amapKey: 'test-key' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  w.st = {
    ...w.st,
    phase,
    hereId: CITY.id,
    currentCityId: CITY.id,
    arrivedAt: '2026-11-08T02:00:00Z',
    days: 3,
    tripStartedAt: '2026-11-01T02:00:00Z',
  };
  await w.rebuildPlan(now, 'full', 0);
  return w;
}

test('判据1：酒店设施「洗澡水大 / 带私汤」不触发洗浴，随后泡澡仅一次，重启再推进仍一次', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-vitals-hotel-'));
  try {
    const facility = '洗澡水大，隔音一般；房间里带私汤，水一直放着';
    const bathBeat = { kind: 'hotel', at: 20.75, what: '放了一缸热水慢慢泡澡', hotelAction: 'bath', hotelLabel: '泡澡' };
    const plan = {
      beats: [
        { kind: 'hotel', at: 20.0, what: facility },
        bathBeat,
      ],
    };
    const stub = makeStub(dir, { plan, st: { lastBeatKey: `${DATE}|dinner|18.5` } });
    /* 普通入住节拍：设施文案不能被识别成任何主洗浴动作。 */
    assert.equal(inferHotelActionFromText(facility, { mode: 'hotel-legacy' }), null);
    assert.equal(inferHotelActionFromText(facility, { mode: 'user-beat' }), null);
    await stub.advanceBeats(new Date(NOON.getTime() + 8 * 3_600_000), CITY, 21.0, DATE);
    const first = tickets(dir);
    assert.equal(first.some((t) => /酒店(泡澡|冲热水澡|温泉)/.test(t.note)), true, '真实泡澡格应发一次主洗浴');
    const light = first.find((t) => t.note === '回酒店落脚歇息');
    assert.ok(light && (light.vitalsDelta?.clean ?? 0) <= 18, '普通入住只允许轻量 <= 18');
    assert.equal(first.filter((t) => /酒店(泡澡|冲热水澡)/.test(t.note)).length, 1);

    /* 模拟重启：账本 load 回来、节拍重新跨过泡澡格，不能再发第二笔。 */
    const restarted = makeStub(dir, {
      plan,
      st: {
        lastBeatKey: `${DATE}|dinner|18.5`,
        lifeEffectLedger: {
          sentKeys: stub.st.lifeEffectLedger.sentKeys.slice(),
          bathDoneDays: stub.st.lifeEffectLedger.bathDoneDays.slice(),
          scheduledMeals: [],
        },
      },
    });
    await restarted.advanceBeats(new Date(NOON.getTime() + 8 * 3_600_000), CITY, 21.0, DATE);
    const second = tickets(dir);
    assert.equal(second.filter((t) => /酒店(泡澡|冲热水澡)/.test(t.note)).length, 1, '重启后同一天同城的泡澡只能结算一次');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2：15:30 预约被 adjustPlanForLife 顺延到 16:00，15:40 仍 0 笔、16:05 精确 1 笔、16:30 仍 1 笔', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-vitals-shift-'));
  const restore = stubFetch(okPois);
  try {
    const w = await realWorld(dir);
    const r = await w.tools().find((t) => t.name === 'journey_eat').handler({ dish: '螺蛳粉', time: '15:30' });
    assert.equal(r.isError, undefined, `预约失败：${r.text}`);
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 0, '无店名预约当下 0 笔');
    const booked = w.st.lifeEffectLedger.scheduledMeals[0];
    assert.ok(booked && booked.at === 15.5, '预约要落账本');
    assert.equal(w.st.planPatches.some((x) => x.mealId === booked.mealId), true, 'mealId 要写进补丁');

    /* 构造一个把 15:30 餐格圈进来的出门块，由 adjustPlanForLife 整体顺延 30 分钟到 16:00。 */
    const mealBeat = w.plan.beats.find((b) => b.mealId === booked.mealId);
    const shiftedPlan = {
      ...w.plan,
      beats: [
        { at: 14.0, kind: 'commute', what: '坐公交去磁器口' },
        { at: 14.5, kind: 'activity', what: '下午，磁器口', spot: '磁器口', until: 17.0 },
        { ...mealBeat, at: 15.5 },
      ],
    };
    const res = adjustPlanForLife(shiftedPlan, {
      localNow: 13.0,
      pushedAt: 12.5,
      busyUntilHour: 14 + 25 / 60,
      busyActId: 'wash',
      isHotelAct: true,
      needsCare: false,
      ledger: w.st.lifeEffectLedger,
      planPatches: w.st.planPatches,
    });
    assert.equal(res.changed, true, '这一波出门应被顺延');
    const moved = res.plan.beats.find((b) => b.mealId === booked.mealId);
    assert.ok(moved && Math.abs(moved.at - 16.0) < 0.02, `餐格应顺延到 16:00，实际 ${moved?.at}`);
    assert.equal(w.st.lifeEffectLedger.scheduledMeals[0].at, moved.at, '账本 at 跟着原地更新');
    assert.equal(w.st.planPatches.find((x) => x.mealId === booked.mealId)?.at, moved.at, '补丁 at 跟着原地更新（重启不复活 15:30）');

    /* 模拟进程重启：用落盘 state + 重排后的补丁重建 plan。 */
    w.plan = { ...w.plan, beats: res.plan.beats.filter((b) => !b.mealId) };
    w.plan = w.applyPlanPatches(w.plan, CITY.id, DATE);
    assert.ok(Math.abs(w.plan.beats.find((b) => b.mealId === booked.mealId).at - 16.0) < 0.02, '重排后应恢复 16:00，不是旧 15:30');
    /* N1：重启桩从落盘 state 读回，不再手写 `at: 16.0` 覆盖。 */
    w.persist();
    const loaded = new StateStore(dir).load('lanzhou').state;
    assert.ok(Math.abs(loaded.lifeEffectLedger.scheduledMeals[0].at - 16.0) < 0.02, '顺延后的 at 必须真的落盘');
    const restart = makeStub(dir, {
      plan: w.plan,
      st: {
        ...loaded,
        lastBeatKey: `${DATE}|lunch|12.5`,
      },
    });
    await restart.advanceBeats(new Date(NOON.getTime() + 2 * 3_600_000 + 40 * 60_000), CITY, 15 + 40 / 60, DATE);
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 0, '15:40 不能按旧 15:30 结算');
    await restart.advanceBeats(new Date(NOON.getTime() + 3 * 3_600_000 + 5 * 60_000), CITY, 16 + 5 / 60, DATE);
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 1, '16:05 精确 1 笔');
    await restart.advanceBeats(new Date(NOON.getTime() + 3 * 3_600_000 + 30 * 60_000), CITY, 16.5, DATE);
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 1, '16:30 仍只有 1 笔');
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2b：预约 15:30 后改成「去逛街」，推进到 16:00 严格零笔餐饮收益', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-vitals-shop-'));
  const restore = stubFetch(okPois);
  try {
    const w = await realWorld(dir);
    const eatTool = w.tools().find((t) => t.name === 'journey_eat');
    await eatTool.handler({ dish: '螺蛳粉', time: '15:30' });
    const booked = w.st.lifeEffectLedger.scheduledMeals[0];
    const setTool = w.tools().find((t) => t.name === 'journey_set_slot');
    const changed = setTool.handler({ time: '15:30', what: '去逛街' });
    assert.equal(changed.isError, undefined, `改格失败：${changed.text}`);
    assert.equal(w.st.lifeEffectLedger.scheduledMeals.length, 0, '预约要被撤销');
    assert.equal(w.st.planPatches.some((x) => x.mealId === booked.mealId), false, '补丁里的 mealId 要清掉');
    assert.equal(w.plan.beats.some((b) => b.mealId === booked.mealId), false, '节拍上的 mealId 要清掉');

    const stub = makeStub(dir, { plan: w.plan, st: { lastBeatKey: `${DATE}|lunch|12.5` } });
    await stub.advanceBeats(new Date(NOON.getTime() + 3 * 3_600_000), CITY, 16.0, DATE);
    assert.equal(tickets(dir).filter((t) => /正餐|加餐/.test(t.note)).length, 0, '改成逛街后不能按吃饭结算');
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据3：在家预约未来无店名餐 + 重启 → 到点前 0 笔、到点后 1 笔', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-vitals-home-'));
  const restore = stubFetch(okPois);
  try {
    const w = await realWorld(dir, NOON, 'home');
    const r = await w.tools().find((t) => t.name === 'journey_eat').handler({ dish: '螺蛳粉', time: '15:30' });
    assert.equal(r.isError, undefined, `在家预约失败：${r.text}`);
    assert.equal(tickets(dir).length, 0, '到点前 0 笔');
    const booked = w.st.lifeEffectLedger.scheduledMeals[0];
    assert.ok(booked, '在家预约也要入账本');

    /* 重启：state 落盘读回，计划经补丁重排。 */
    const loaded = new StateStore(dir).load('lanzhou').state;
    assert.equal(loaded.lifeEffectLedger.scheduledMeals[0].mealId, booked.mealId, '重启后预约不丢');
    const stub = makeStub(dir, {
      plan: w.plan,
      st: {
        ...loaded,
        phase: 'home',
        hereId: CITY.id,
        lastBeatKey: `${DATE}|lunch|12.5`,
      },
    });
    await stub.advanceBeats(new Date(NOON.getTime() + 2 * 3_600_000 + 25 * 60_000), CITY, 15 + 25 / 60, DATE);
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 0, '15:25 预约餐仍 0 笔');
    await stub.advanceBeats(new Date(NOON.getTime() + 2 * 3_600_000 + 35 * 60_000), CITY, 15 + 35 / 60, DATE);
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 1, '15:35 精确 1 笔');
    assert.equal(stub.st.lifeEffectLedger.scheduledMeals.length, 0, '结算后预约出账');
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R1 回归：Day1 21:00 预约未到点关机，Day2 09:00 与 21:05 均 0 笔幽灵餐，过期条目落盘清除', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-vitals-crossday-'));
  try {
    const store = new StateStore(dir);
    const ghostId = 'ml_2026-11-09_chongqing_ghost';
    const futureId = 'ml_2026-11-11_chongqing_future';
    /* Day1 19:00：一条当晚 21:00 的预约 + 一条后天 08:00 的预约。 */
    const day1 = makeStub(dir, {
      now: new Date('2026-11-09T11:00:00Z'),
      st: {
        phase: 'staying',
        hereId: CITY.id,
        lifeEffectLedger: {
          sentKeys: [],
          bathDoneDays: [],
          scheduledMeals: [
            {
              mealId: ghostId, dateKey: '2026-11-09', cityId: CITY.id, at: 21.0,
              slotKind: 'dinner', label: '旅途正餐', foodGain: 30, socialGain: 2,
            },
            {
              mealId: futureId, dateKey: '2026-11-11', cityId: CITY.id, at: 8.0,
              slotKind: 'breakfast', label: '旅途正餐', foodGain: 22, socialGain: 2,
            },
          ],
        },
      },
    });
    day1.persist = () => store.save({ ...day1.st, version: 1 });
    day1.persist();

    /* Day2 09:00 开机：昨天那笔已过期，必须清掉且不发；后天那笔还没到日子，留着。 */
    const day2now = new Date('2026-11-10T01:00:00Z');
    const day2 = makeStub(dir, {
      now: day2now,
      plan: { beats: [{ at: 9.0, kind: 'beat', what: '早上在城边走走' }] },
      st: {
        ...store.load('lanzhou').state,
        lastBeatKey: '2026-11-09|hotel|21.0',
      },
    });
    day2.persist = () => store.save({ ...day2.st, version: 1 });
    await day2.advanceBeats(day2now, CITY, 9.0, '2026-11-10');
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 0, 'Day2 09:00 不发昨天的幽灵餐');
    const savedMorning = store.load('lanzhou').state.lifeEffectLedger.scheduledMeals;
    assert.equal(savedMorning.some((x) => x.mealId === ghostId), false, '过期条目要从落盘账本清除');
    assert.equal(savedMorning.some((x) => x.mealId === futureId), true, '未来日期的条目仍留在账本');

    /* Day2 21:05：昨天的钟点再次到来，同样不能结算。 */
    const night = new Date('2026-11-10T13:05:00Z');
    await day2.advanceBeats(night, CITY, 21 + 5 / 60, '2026-11-10');
    assert.equal(tickets(dir).filter((t) => t.note === '旅途正餐').length, 0, '次日同一钟点仍 0 笔幽灵餐');
    const savedNight = store.load('lanzhou').state.lifeEffectLedger.scheduledMeals;
    assert.equal(savedNight.some((x) => x.mealId === ghostId), false, '逐次读盘都不该再见到过期条目');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据4a：「去泡汤」只识别成温泉（清爽不饱腹），「去洗澡」识别成洗澡；设施词表扩充后不误判吃饭', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-vitals-bath-word-'));
  try {
    assert.deepEqual(inferHotelActionFromText('去泡汤', { mode: 'user-beat' }), { what: 'onsen', label: '泡汤' });
    assert.equal(inferHotelActionFromText('去泡汤', { mode: 'user-beat' })?.what === 'bath', false);
    assert.equal(inferHotelActionFromText('冲个澡', { mode: 'user-beat' })?.what, 'bath');
    assert.equal(inferHotelActionFromText('去洗澡', { mode: 'user-beat' })?.what, 'bath');
    assert.equal(inferHotelActionFromText('房间里带私汤，水一直放着', { mode: 'user-beat' }), null);
    assert.equal(inferHotelActionFromText('洗澡水大', { mode: 'user-beat' }), null);
    /* 「泡汤」绝不走 MEAL_LIKE_TEXT 的吃饭分支。 */
    const stub = makeStub(dir, {
      plan: { beats: [{ at: 15.5, kind: 'beat', what: '去泡汤' }] },
      st: { lastBeatKey: `${DATE}|lunch|12.5` },
    });
    await stub.advanceBeats(new Date(NOON.getTime() + 3 * 3_600_000), CITY, 16.0, DATE);
    const food = tickets(dir).filter((t) => /正餐|加餐/.test(t.note));
    assert.equal(food.length, 0, `泡汤不能被识别成吃饭：${JSON.stringify(tickets(dir))}`);
    const bath = tickets(dir).find((t) => /温泉|泡汤|泡澡|冲热水澡/.test(t.note));
    assert.ok(bath && (bath.vitalsDelta?.clean ?? 0) >= 45, '泡汤应给主洗浴清爽收益');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据4b：21:00 后无洗浴回店保底 clean>=35；离线跨 8 拍补餐；restNow 同日含重启防刷', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-vitals-guard-'));
  try {
    /* 1. 21:00 后普通回店、当天无专属洗浴 → 保底 clean 35/40 */
    const fallbackStub = makeStub(dir, {
      plan: { beats: [{ at: 21.2, kind: 'hotel', what: '回酒店放好东西。' }] },
      st: { lastBeatKey: `${DATE}|dinner|18.5` },
    });
    await fallbackStub.advanceBeats(new Date(NOON.getTime() + 9 * 3_600_000), CITY, 21.5, DATE);
    const fallback = tickets(dir).find((t) => t.note === '回酒店洗漱保底');
    assert.ok(fallback && (fallback.vitalsDelta?.clean ?? 0) >= 35, '21 点后无洗浴回店要给保底清爽');
    assert.equal(fallbackStub.st.lifeEffectLedger.bathDoneDays.includes(`${DATE}|${CITY.id}`), true, '保底也要记 bathDoneDays');

    /* 2. 离线跨 8 拍：前缀被截掉的餐格合并补一笔，不能吞掉 */
    const dir2 = mkdtempSync(join(tmpdir(), 'jr-vitals-offline-'));
    try {
      const beats = [7.5, 8.5, 9.5, 10.5, 11.5, 12.5, 13.5, 14.5].map((at) => ({
        at, kind: 'lunch', what: '吃一顿',
      }));
      const offline = makeStub(dir2, { plan: { beats }, st: { lastBeatKey: `${DATE}|wake|7.0` } });
      await offline.advanceBeats(new Date(NOON.getTime() + 2 * 3_600_000), CITY, 15.0, DATE);
      assert.ok(tickets(dir2).some((t) => t.note === '离线路上补了口吃的'), '离线被截前缀要合并补餐');
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }

    /* 3. restNow 回精：同日含重启最多一次 */
    const dir3 = mkdtempSync(join(tmpdir(), 'jr-vitals-rest-'));
    try {
      const restStub = makeStub(dir3, {
        plan: { beats: [{ at: 14.0, kind: 'activity', what: '下午逛江边', until: 17.0 }] },
        st: { lastBeatKey: `${DATE}|lunch|12.5` },
        sch: { vitals: { energy: 40, food: 60, clean: 60, fun: 40, social: 40 } },
      });
      const r1 = await restStub.restNow('累了');
      assert.equal(r1.isError, undefined, r1.text);
      assert.equal(tickets(dir3).filter((t) => t.note === '旅途小憩缓过劲').length, 1, 'rest 要发一次回精');
      const restarted = makeStub(dir3, {
        plan: restStub.plan,
        st: {
          ...restStub.st,
          rest: { dateKey: DATE, from: 14, reason: '累了' },
          lifeEffectLedger: restStub.st.lifeEffectLedger,
        },
      });
      await restarted.restNow('还是累');
      assert.equal(tickets(dir3).filter((t) => t.note === '旅途小憩缓过劲').length, 1, '同日含重启只回精一次');
    } finally {
      rmSync(dir3, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据4c：4 小时高铁补 food=22；sleep/wake/night 发 0 张精力条子；无 life-state.json 零副作用', async () => {
  /* 1. 4 小时跨城高铁抵达 —— 用真 World 走 arrive() 那条链。 */
  const dir = mkdtempSync(join(tmpdir(), 'jr-vitals-arrive-'));
  try {
    writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
    const now = new Date('2026-11-09T12:00:00Z');
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' },
      dataDir: dir, botName: '大肥鱼', now: () => now,
    });
    const leg = {
      id: 'leg-long-train', fromId: 'lanzhou', toId: 'chongqing', modeId: 'train',
      grade: 'second', km: 900, fare: 200,
      departedAt: '2026-11-09T08:00:00Z', arriveAt: now.toISOString(), durationHours: 4,
    };
    w.st = { ...w.st, phase: 'traveling', hereId: 'lanzhou', leg };
    w.applyLegArrivalToLife(leg, 'Asia/Shanghai');
    const food = tickets(dir).find((t) => t.note === '长途抵达吃了口热的');
    assert.ok(food && food.vitalsDelta.food === 22, `4h 高铁应补 food 22：${JSON.stringify(tickets(dir))}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  /* 2. sleep / wake / night 节点绝不补精力（睡眠归 life 主导）。 */
  const dir2 = mkdtempSync(join(tmpdir(), 'jr-vitals-sleep-'));
  try {
    writeFileSync(join(dir2, 'life-state.json'), '{}', 'utf8');
    const stub = makeStub(dir2, {
      plan: {
        beats: [
          { at: 22.0, kind: 'night', what: '夜里收工' },
          { at: 22.5, kind: 'sleep', what: '睡了' },
          { at: 7.0, kind: 'wake', what: '起床' },
        ],
      },
      st: { lastBeatKey: `${DATE}|dinner|18.5` },
      sch: { asleepUntilMs: Date.now() + 3_600_000, vitals: { energy: 40 } },
    });
    await stub.advanceBeats(new Date(NOON.getTime() + 18 * 3_600_000), CITY, 7.2, '2026-11-10');
    const energy = tickets(dir2).filter((t) => (t.vitalsDelta?.energy ?? 0) > 0);
    assert.equal(energy.length, 0, `sleep/wake/night 不该发精力条子：${JSON.stringify(tickets(dir2))}`);
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }

  /* 3. 没装 life（无 life-state.json）时，任何新反哺都不许创建 life-spend 目录。 */
  const dir3 = mkdtempSync(join(tmpdir(), 'jr-vitals-nolife-'));
  try {
    const stub = makeStub(dir3, {
      withLife: false,
      plan: { beats: [{ at: 16.0, kind: 'beat', what: '去泡汤' }] },
      st: { lastBeatKey: `${DATE}|lunch|12.5` },
    });
    await stub.advanceBeats(new Date(NOON.getTime() + 3 * 3_600_000), CITY, 16.2, DATE);
    assert.equal(existsSync(join(dir3, 'life-spend')), false, '无 life-state.json 不应创建 life-spend 目录');
  } finally {
    rmSync(dir3, { recursive: true, force: true });
  }
});

test('R1：readLifeTownCity 对含连字符的 town.id 同时认前缀与后缀', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-vitals-town-'));
  try {
    /* lanzhou-reedpond：后缀 reedpond 不是城，前缀 lanzhou 才是。 */
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      updatedAt: new Date().toISOString(),
      town: { id: 'lanzhou-reedpond', name: '' },
    }), 'utf8');
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '' },
      dataDir: dir, botName: '大肥鱼', now: () => NOON,
    });
    const city = w.readLifeTownCity();
    assert.ok(city, '带连字符 id 的前缀应能反解出城市');
    assert.equal(city.id, 'lanzhou', `应认出兰州，实际 ${city?.id}`);
    /* 后缀仍优先（town-luhuatang 认芦花塘），前缀不能把老行为挤掉。 */
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      updatedAt: new Date().toISOString(),
      town: { id: 'town-luhuatang', name: '' },
    }), 'utf8');
    const w2 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '' },
      dataDir: dir, botName: '大肥鱼', now: () => NOON,
    });
    assert.ok(w2.readLifeTownCity(), '后缀候选不能丢');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
