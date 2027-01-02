import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { pickFood } = await import('../src/plan/dayplan.ts');

// 曼谷 ICT (UTC+7): 2026-11-05T03:00:00Z = 当地 10:00
const START_MS = Date.parse('2026-11-05T03:00:00Z');

async function boot(trip) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-tomorrow-'));
  const clock = { v: new Date(START_MS) };
  new StateStore(dir).save({ ...initialState('lanzhou'), lastSeenAt: clock.v.toISOString(), ...trip });
  const events = [];
  const origFetch = globalThis.fetch;
  const origRandom = Math.random;
  globalThis.fetch = async () => { throw new Error('offline'); };
  Math.random = () => 0.99;

  const world = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', speed: 1 },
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
  });

  return {
    world,
    events,
    clock,
    advance: (ms) => {
      clock.v = new Date(clock.v.getTime() + ms);
      world.st = { ...world.st, lastSeenAt: clock.v.toISOString() };
    },
    tick: async (n = 2) => {
      for (let i = 0; i < n; i++) await world.tick();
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

const bangkokStaying = (extra = {}) => ({
  phase: 'staying',
  hereId: 'bangkok',
  homeId: 'lanzhou',
  tripStartedAt: '2026-11-01T00:00:00Z',
  stayStartedAt: '2026-11-02T00:00:00Z',
  stayDateKey: '2026-11-04',
  tripVisited: ['bangkok'],
  ...extra,
});

test('when="tomorrow" 只预约不立刻发车，nowSummary 可见，次日按指定城市与方式出发', async () => {
  const t = await boot(bangkokStaying());
  try {
    const goTo = t.tool('journey_go_to');
    const nowTool = t.tool('journey_now');

    // 先设一笔预约：明天坐飞机去新加坡
    const res1 = await goTo({ city: '新加坡', mode: '飞机', when: 'tomorrow' });
    assert.equal(res1.isError, undefined, res1.text);
    assert.equal(t.world.st.phase, 'staying', '传了 when="tomorrow" 绝不能立刻发车');
    assert.equal(t.world.st.announceCityId, 'singapore');
    assert.equal(t.world.st.announceModeId, 'plane');
    assert.equal(t.world.st.announceDepartOn, '2026-11-05');

    const nowSnap = await nowTool({});
    assert.match(nowSnap.text, /已定好明天动身：去新加坡（飞机）/);

    // 当天多次 tick：绝不提前发车，也不被随机改目的地
    t.advance(3 * 3_600_000);
    await t.tick(2);
    assert.equal(t.world.st.phase, 'staying', '同一天推进 tick 不得提前发车');
    assert.equal(t.world.st.announceCityId, 'singapore');

    // 当天改主意：覆盖预约成明天坐飞机去河内
    const res2 = await goTo({ city: '河内', mode: '飞机', when: 'tomorrow' });
    assert.equal(res2.isError, undefined, res2.text);
    assert.equal(t.world.st.announceCityId, 'hanoi');
    assert.equal(t.world.st.announceModeId, 'plane');

    // 推进到次日当地上午（+21h -> 2026-11-06 当地 10:00）：履行预约，坐飞机去河内并清空三字段
    t.advance(21 * 3_600_000);
    await t.tick(2);
    assert.equal(t.world.st.phase, 'traveling', '次日应自动按预约出发');
    assert.equal(t.world.st.leg?.toId, 'hanoi');
    assert.equal(t.world.st.leg?.modeId, 'plane');
    assert.equal(t.world.st.announceDepartOn, null);
    assert.equal(t.world.st.announceCityId, null);
    assert.equal(t.world.st.announceModeId, null);
  } finally {
    t.done();
  }
});

test('journey_stay 可一并撤回 announceModeId；吉隆坡可正常预约明天飞机；不存在城市报错不静默改去河内', async () => {
  const t = await boot(bangkokStaying());
  try {
    const goTo = t.tool('journey_go_to');
    const stay = t.tool('journey_stay');

    // 先预约新加坡
    const ok = await goTo({ city: '新加坡', mode: '飞机', when: 'tomorrow' });
    assert.equal(ok.isError, undefined);
    assert.equal(t.world.st.announceModeId, 'plane');

    // 复现用户场景：曼谷预约明天坐飞机去吉隆坡 -> 应合法落进 announceCityId=kualalumpur 且不立即发车
    const klPlan = await goTo({ city: '吉隆坡', mode: '飞机', when: 'tomorrow' });
    assert.equal(klPlan.isError, undefined, klPlan.text);
    assert.equal(t.world.st.phase, 'staying');
    assert.equal(t.world.st.announceCityId, 'kualalumpur');
    assert.equal(t.world.st.announceModeId, 'plane');

    // 查不到城市应明确报错，且不篡改既有预约
    const badCity = await goTo({ city: '亚特兰蒂斯', mode: '飞机', when: 'tomorrow' });
    assert.equal(badCity.isError, true);
    assert.match(badCity.text, /内置城市表里没有「亚特兰蒂斯」/);
    assert.equal(t.world.st.announceCityId, 'kualalumpur');

    // journey_stay 应把三字段（含 announceModeId）全部清空
    const stayRes = await stay({ reason: '想在曼谷再喝一碗冬阴功' });
    assert.doesNotMatch(String(stayRes), /不用撤/);
    assert.equal(t.world.st.announceDepartOn, null);
    assert.equal(t.world.st.announceCityId, null);
    assert.equal(t.world.st.announceModeId, null);
  } finally {
    t.done();
  }
});

test('在家 phase="home" 传 when="tomorrow" 明确提示仅限旅途留驻期间使用', async () => {
  const t = await boot({ phase: 'home', hereId: 'lanzhou' });
  try {
    const goTo = t.tool('journey_go_to');
    const res = await goTo({ city: '西安', when: 'tomorrow' });
    assert.equal(res.isError, true);
    assert.match(res.text, /还在家里/);
  } finally {
    t.done();
  }
});

test('when 非法值报错；失败预约不毁 pledge；同程 pledge 不被 tomorrow 覆盖；离线越 8 点仍履行预约；次日禁飞与预算下降安全降级；吉隆坡使用 MY 餐食', async () => {
  // 1. 非法 when 与失败预约不得销毁有效 pledge
  const activePledge = {
    inviteId: 'inv-kl-1',
    cityId: 'shanghai',
    days: 2,
    withPet: '小岸',
    acceptedAt: '2026-11-05T02:00:00Z',
    arrivedAt: null,
  };
  const t1 = await boot(bangkokStaying({ pledge: activePledge, spent: 1950 }));
  try {
    const goTo = t1.tool('journey_go_to');
    const badWhen = await goTo({ city: '新加坡', when: '后天' });
    assert.equal(badWhen.isError, true);
    assert.equal(t1.world.st.phase, 'staying');
    assert.equal(t1.world.st.pledge?.inviteId, 'inv-kl-1');

    // 同程 pledge 下不允许再另设 tomorrow
    const sameTrip = await goTo({ city: '上海', when: 'tomorrow' });
    assert.equal(sameTrip.isError, true);
    assert.equal(t1.world.st.pledge?.inviteId, 'inv-kl-1');
    assert.equal(t1.world.st.announceDepartOn, null);

    // 不可达/超距方式拒单（如跨海/超距骑自行车去吉隆坡）不得销毁有效 pledge
    const cantBike = await goTo({ city: '吉隆坡', mode: '自行车', when: 'tomorrow' });
    assert.equal(cantBike.isError, true);
    assert.equal(t1.world.st.pledge?.inviteId, 'inv-kl-1', '拒单时绝不能销毁手上有效的 pledge');
  } finally {
    t1.done();
  }

  // 2. 在家持 pledge 误传 tomorrow 不得毁掉 pledge
  const tHome = await boot({ phase: 'home', hereId: 'lanzhou', pledge: activePledge });
  try {
    const goTo = tHome.tool('journey_go_to');
    const r = await goTo({ city: '西安', when: 'tomorrow' });
    assert.equal(r.isError, true);
    assert.equal(tHome.world.st.pledge?.inviteId, 'inv-kl-1');
  } finally {
    tHome.done();
  }

  // 3. 离线跨过次日当地 08:00，次日上线仍履行 announceDepartOn；盘缠骤降至 tight/不足时安全降级或留驻，绝不强飞透支
  const t2 = await boot(bangkokStaying());
  try {
    const goTo = t2.tool('journey_go_to');
    const r = await goTo({ city: '吉隆坡', mode: '飞机', when: 'tomorrow' });
    assert.equal(r.isError, undefined, r.text);
    // 夜间开启记账且盘缠骤降（预算 2000 已花 1650，仅剩 350 -> purseStage 进入 tight，noFly()=true 且买不起机票），直接离线跳到次日 10:30
    t2.world.cfg.money = true;
    t2.world.cfg.budget = 2000;
    t2.world.st = { ...t2.world.st, spent: 1650 };
    t2.clock.v = new Date(START_MS + 24.5 * 3_600_000);
    await t2.tick(2);
    assert.ok(t2.world.st.spent <= 2000, `次日履行绝不能超出预算透支：spent=${t2.world.st.spent}`);
    assert.notEqual(t2.world.st.leg?.modeId, 'plane', 'tight/缺钱时次日履行绝不能违法坐飞机');
    if (t2.world.st.phase === 'traveling') {
      assert.equal(t2.world.st.leg?.toId, 'kualalumpur');
    } else {
      assert.equal(t2.world.st.announceDepartOn, null);
    }
  } finally {
    t2.done();
  }

  // 4. 吉隆坡 MY 餐食不再掉入欧美可颂/烤鸡兜底
  const kl = cityById('kualalumpur');
  assert.ok(kl && kl.country === 'MY');
  const breakfasts = Array.from({ length: 12 }, (_, i) => pickFood(kl, 0, `seed-${i}`));
  const mains = Array.from({ length: 12 }, (_, i) => pickFood(kl, 1, `seed-${i}`));
  assert.ok(breakfasts.some((x) => /椰浆饭|咖椰|拉茶|肉骨茶/.test(x)));
  assert.ok(mains.some((x) => /肉骨茶|鸡饭|炒粿条|叻沙|沙爹|椰浆饭/.test(x)));
});

test('二轮回归：uiSnapshot().announce 透出且 returnHome 清空预约；盘缠吃紧 when="tomorrow" 拒坐飞机不毁 pledge', async () => {
  const t = await boot(bangkokStaying());
  try {
    const goTo = t.tool('journey_go_to');
    const planRes = await goTo({ city: '新加坡', mode: '飞机', when: 'tomorrow' });
    assert.equal(planRes.isError, undefined, planRes.text);
    const snap1 = t.world.uiSnapshot();
    assert.deepEqual(snap1.announce, {
      on: '2026-11-05',
      city: '新加坡',
      mode: '飞机',
    });

    const invoke = (name, ...args) => t.world.webUi('zh').invoke('now', name, args);
    const first = await invoke('returnHome');
    assert.equal(first.mode, 'staying');
    assert.deepEqual((await invoke('snapshot')).pendingReturnChoice, first.pendingReturnChoice);
    await invoke('answerReturn', first.pendingReturnChoice.id, 'cancel');
    assert.deepEqual(t.world.uiSnapshot().announce, snap1.announce);
    const next = await invoke('returnHome');
    await assert.rejects(invoke('answerReturn', first.pendingReturnChoice.id, 'instant'), /失效/);
    const confirm = () => invoke('answerReturn', next.pendingReturnChoice.id, 'instant');
    const settled = await Promise.allSettled([confirm(), confirm()]);
    assert.deepEqual(settled.map((x) => x.status), ['fulfilled', 'rejected']);
    assert.equal(t.world.st.phase, 'home');
    assert.equal(t.world.st.announceDepartOn, null);
    assert.equal(t.world.st.announceCityId, null);
    assert.equal(t.world.st.announceModeId, null);
    assert.equal(t.world.uiSnapshot().announce, null);
  } finally {
    t.done();
  }

  const activePledge = {
    inviteId: 'inv-tight-1',
    cityId: 'shanghai',
    days: 2,
    withPet: '小岸',
    acceptedAt: '2026-11-05T02:00:00Z',
    arrivedAt: null,
  };
  const tTight = await boot(bangkokStaying({ pledge: activePledge }));
  try {
    tTight.world.cfg.moneyEnabled = true;
    tTight.world.cfg.budget = 20000;
    tTight.world.st = { ...tTight.world.st, spent: 16500 };
    const goTo = tTight.tool('journey_go_to');
    const r = await goTo({ city: '新加坡', mode: '飞机', when: 'tomorrow' });
    assert.equal(r.isError, true);
    assert.match(r.text, /盘缠吃紧/);
    assert.equal(tTight.world.st.pledge?.inviteId, 'inv-tight-1', '紧预算拒单不得销毁有效 pledge');
  } finally {
    tTight.done();
  }
});
