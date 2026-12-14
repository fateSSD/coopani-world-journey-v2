/**
 * journey：旅途回程与双家同步（单 1，2026-12-14）。
 *
 * 盯的是一条链：回程目的地必须冻结在**本趟出发时的家**（tripHomeId），
 * 而不是每次重新解析当前家乡。途中搬家、跨站重启、打工、无路兜底，
 * 都不能让回程/返程预告指向新家，也不能把「当初为什么回」记丢。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { cityById, cityByName } = await import('../src/geo/cities.ts');
const { modeById } = await import('../src/geo/modes.ts');

const NOW = () => new Date('2026-12-14T02:00:00Z'); // 北京 10:00

function fakeHost() {
  const events = [];
  return {
    events,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      const env = { ...e, blobs: [] };
      events.push(env);
      return env;
    },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

function makeDir() {
  return mkdtempSync(join(tmpdir(), 'jr-rhs-'));
}

function seed(dir, state) {
  new StateStore(dir).save({ ...initialState('lanzhou'), ...state });
}

/** 模拟「模拟鱼生」广播的常住城。 */
function writeTown(dir, id, name) {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({ town: { id, name } }), 'utf8');
}

function makeWorld(dir, cfgOver = {}) {
  return new JourneyWorld({
    // 留空 homeCity，让 life-public.json.town 有机会成为家（判据 1/4）。
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '', ...cfgOver },
    dataDir: dir,
    botName: '大肥鱼',
    now: NOW,
  });
}

/* ---------------- 判据 1：冻结本趟回程目的地，WebUI/文字预告一致 ---------------- */

test('判据1：旅行中家搬到北京，回程仍回兰州；面板预告兰州、常住地北京', async () => {
  const dir = makeDir();
  writeTown(dir, 'lanzhou', '兰州');
  seed(dir, {
    phase: 'staying', hereId: 'nanjing', homeId: 'lanzhou', tripHomeId: 'lanzhou',
    tripStartedAt: '2026-12-10T00:00:00Z', stayStartedAt: '2026-12-12T00:00:00Z',
    decidedOn: '2026-12-14',
  });
  const world = makeWorld(dir);
  await world.start(fakeHost());
  try {
    assert.equal(world.st.homeId, 'lanzhou');
    assert.equal(world.st.tripHomeId, 'lanzhou');

    // 生活层广播「家搬到北京」：只更新 homeId，别动本趟回程目的地与人的位置。
    writeTown(dir, 'beijing', '北京');
    world.syncHomeCityIfChanged();
    assert.equal(world.st.homeId, 'beijing', '家没跟着搬到北京');
    assert.equal(world.st.tripHomeId, 'lanzhou', '本趟回程目的地被新家覆盖了');
    assert.equal(world.st.hereId, 'nanjing', '人被新家瞬移了');
    assert.equal(world.activeReturnHome().name, '兰州');

    // 返程预告：面板与上下文文字都要说「回兰州」，常住地仍写北京。
    await world.announceReturnHome(NOW(), cityById('nanjing'), 'done');
    const snap = world.uiSnapshot();
    assert.equal(snap.home, '北京', '常住地该显示新家');
    assert.equal(snap.announce.isReturn, true);
    assert.equal(snap.announce.city, '兰州', `返程预告指向了 ${snap.announce.city}`);
    const nowText = world.nowSummary();
    assert.match(nowText, /回兰州/, `上下文预告没说回兰州：${nowText}`);
    assert.doesNotMatch(nowText, /回北京/, '上下文预告指向了新家');

    // 跨中转站 + 进程重启读档：回程目的地不能变。
    world.st = { ...world.st, returning: true, returnReason: 'done' };
    world.persist();
    world.stop?.();

    const host2 = fakeHost();
    const world2 = makeWorld(dir);
    await world2.start(host2);
    try {
      assert.equal(world2.st.homeId, 'beijing');
      assert.equal(world2.st.tripHomeId, 'lanzhou', '重启后回程目的地漂到新家');
      assert.equal(world2.st.returnReason, 'done');
      assert.equal(world2.activeReturnHome().name, '兰州', '重启后回程目的地不是兰州');

      // 走到家：goHome 到兰州属同城范围，直接 settleHome 落到冻结的兰州。
      await world2.goHome(new Date('2026-12-16T02:00:00Z'), cityById('lanzhou'), world2.st.returnReason ?? 'done');
      assert.equal(world2.st.phase, 'home');
      assert.equal(world2.st.hereId, 'lanzhou', '没回到本趟出发时的兰州');
      assert.equal(world2.st.tripHomeId, null, '到家用完的冻结起点没清');
      assert.equal(world2.st.homeId, 'beijing', '常住地被回程改掉了');
      const homeEv = host2.events.filter((e) => e.type === 'journey.home');
      assert.equal(homeEv.length, 1);
      assert.match(String(homeEv[0].text), /兰州/);

      // 休息结束下趟出发：起点与新 tripHomeId 都切到新家北京。
      world2.syncHomeCityIfChanged();
      assert.equal(world2.st.homeId, 'beijing');
      assert.equal(world2.st.hereId, 'beijing', '下趟还站在旧家');
      assert.equal(world2.st.tripHomeId, 'beijing', '下趟的冻结起点不是新家');
      assert.equal(world2.activeReturnHome().name, '北京');
      await world2.depart(new Date('2026-12-20T02:00:00Z'), true, {
        to: cityById('tianjin'), mode: modeById('train'),
      });
      assert.equal(world2.st.tripHomeId, 'beijing', '出发后 tripHomeId 没钉在新家');
    } finally { world2.stop?.(); }
  } finally { world.stop?.(); }
});

/* ---------------- 判据 2：三种非叫回回程跨站 + 打工 + 重启读档全保真 ---------------- */

for (const reason of ['done', 'limit', 'broke']) {
  test(`判据2：${reason} 回程途中打工不清原因，跨站重启后 homeReason 仍是 ${reason}`, async () => {
    const dir = makeDir();
    writeTown(dir, 'lanzhou', '兰州');
    seed(dir, {
      phase: 'staying', hereId: 'sanya', homeId: 'lanzhou', tripHomeId: 'lanzhou',
      returning: true, returnReason: reason,
      tripStartedAt: '2026-12-01T00:00:00Z', stayStartedAt: '2026-12-12T00:00:00Z',
      decidedOn: '2026-12-14',
    });
    const world = makeWorld(dir);
    await world.start(fakeHost());
    try {
      assert.equal(world.st.returnReason, reason);
      // 限期内打工挣钱：不能把「当初为什么回」清掉。
      await world.startWork(NOW(), cityById('sanya'));
      assert.equal(world.st.returnReason, reason, '打工清掉了回程原因');
      assert.equal(world.st.returning, true, '打工取消了回程');
      world.persist();
      world.stop?.();

      const host2 = fakeHost();
      const world2 = makeWorld(dir);
      await world2.start(host2);
      try {
        assert.equal(world2.st.returnReason, reason, '重启后回程原因丢了');
        await world2.goHome(
          new Date('2026-12-16T02:00:00Z'), cityById('lanzhou'), world2.st.returnReason ?? 'done',
        );
        assert.equal(world2.st.homeReason, reason, `回程原因没传到 homeReason（读到 ${world2.st.homeReason}）`);
        assert.equal(world2.st.returnReason, null, '到家后临时原因没清');
      } finally { world2.stop?.(); }
    } finally { world.stop?.(); }
  });
}

test('判据2：非回程打工仍把 returnReason 清成 null', async () => {
  const dir = makeDir();
  writeTown(dir, 'lanzhou', '兰州');
  seed(dir, {
    phase: 'staying', hereId: 'sanya', homeId: 'lanzhou', tripHomeId: 'lanzhou',
    returning: false, returnReason: 'done', decidedOn: '2026-12-14',
  });
  const world = makeWorld(dir);
  await world.start(fakeHost());
  try {
    await world.startWork(NOW(), cityById('sanya'));
    assert.equal(world.st.returnReason, null, '普通打工不该留着回程原因');
  } finally { world.stop?.(); }
});

/* ---------------- 判据 3：无路兜底 + 存量坏档 + 显式叫回 ---------------- */

for (const branch of ['no-pick', 'no-mode']) {
  test(`判据3：moveOn 无路兜底（${branch}）透传回程原因`, async () => {
    const dir = makeDir();
    writeTown(dir, 'lanzhou', '兰州');
    seed(dir, {
      phase: 'staying', hereId: 'kyoto', homeId: 'lanzhou', tripHomeId: 'lanzhou',
      returning: branch === 'no-mode', returnReason: 'limit', decidedOn: '2026-12-14',
    });
    const world = makeWorld(dir);
    await world.start(fakeHost());
    try {
      // 京都回不了兰州（无机场），正好走「真的没有路」那条兜底。
      assert.equal(world.activeReturnHome().name, '兰州');
      if (branch === 'no-pick') {
        // 把可走范围压到 1 公里：选不出任何一站，落进 `!picked` 的兜底。
        world.nearOnly = () => true;
        world.purseRangeKm = () => 1;
        await world.moveOn(NOW(), cityById('kyoto'), { toward: cityById('lanzhou') });
      } else {
        // 直接指定一个到不了的终点：没有交通方式，落进 `!mode` 的兜底。
        await world.moveOn(NOW(), cityById('kyoto'), {
          to: cityById('lanzhou'), toward: cityById('lanzhou'),
        });
      }
      assert.equal(world.st.phase, 'home', '无路兜底没到家');
      assert.equal(world.st.homeReason, 'limit', `无路兜底丢了回程原因（读到 ${world.st.homeReason}）`);
      assert.equal(world.st.hereId, 'lanzhou', '没落在冻结的兰州');
    } finally { world.stop?.(); }
  });
}

test('判据3：老档 returning 但 returnReason 为空，兜底 done，不误判 called', async () => {
  const dir = makeDir();
  writeTown(dir, 'lanzhou', '兰州');
  seed(dir, {
    phase: 'staying', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou',
    returning: true, returnReason: null,
    stayStartedAt: '2026-12-10T00:00:00Z', stayDateKey: '2026-12-14',
  });
  const world = makeWorld(dir);
  await world.start(fakeHost());
  try {
    // stayTick 的回程接续原来写的是 `?? 'called'`，这里盯住它改成 `?? 'done'`。
    await world.stayTick(NOW());
    assert.equal(world.st.homeReason, 'done', `坏档被误判成 ${world.st.homeReason}`);
  } finally { world.stop?.(); }
});

test('判据3：显式 journey_return_home 仍走 called，当天直飞', async () => {
  const dir = makeDir();
  writeTown(dir, 'lanzhou', '兰州');
  seed(dir, {
    phase: 'staying', hereId: 'sanya', homeId: 'lanzhou', tripHomeId: 'lanzhou',
    returning: false, returnReason: null, decidedOn: '2026-12-14',
  });
  const world = makeWorld(dir);
  await world.start(fakeHost());
  try {
    const r = await world.beginReturn(NOW());
    assert.equal(r.ok, true);
    // 当天直飞到家，临时 returnReason 会被 settleHome 清掉，落账的是 homeReason。
    assert.equal(world.st.homeReason, 'called', '叫回来没记成 called');
    assert.equal(world.st.phase, 'home', '叫回来应该当天到家');
  } finally { world.stop?.(); }
});

/* ---------------- 判据 4：在家迁居即时生效 + 优先级 + 无效城市守卫 ---------------- */

test('判据4：在家迁居即时生效，homeId/hereId/tripHomeId 全对齐新家', async () => {
  const dir = makeDir();
  writeTown(dir, 'beijing', '北京');
  seed(dir, { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: null });
  const world = makeWorld(dir);
  await world.start(fakeHost());
  try {
    assert.equal(world.st.homeId, 'beijing');
    assert.equal(world.st.hereId, 'beijing', '人在家却没跟着搬');
    assert.equal(world.st.tripHomeId, 'beijing', '在家迁居没对齐 tripHomeId');
  } finally { world.stop?.(); }
});

test('判据4：显式 cfg.homeCity 优先于 life-public.json.town', async () => {
  const dir = makeDir();
  writeTown(dir, 'beijing', '北京');
  seed(dir, { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' });
  const world = makeWorld(dir, { homeCity: '兰州' });
  await world.start(fakeHost());
  try {
    assert.equal(world.resolveHome().city.name, '兰州', '配置项没压过 life town');
    assert.equal(world.st.homeId, 'lanzhou');
    assert.equal(world.st.hereId, 'lanzhou');
  } finally { world.stop?.(); }
});

test('判据4：无效城 nowhere-xyz 不生效，钉死旧家；坏 JSON 也不抛', async () => {
  const dir = makeDir();
  writeTown(dir, 'nowhere-xyz', '不存在的虚构镇XYZ');
  seed(dir, {
    phase: 'staying', hereId: 'nanjing', homeId: 'lanzhou', tripHomeId: 'lanzhou',
    decidedOn: '2026-12-14',
  });
  const world = makeWorld(dir);
  await world.start(fakeHost());
  try {
    assert.equal(world.st.homeId, 'lanzhou', '无效城把家改掉了');
    assert.equal(world.st.hereId, 'nanjing');
    assert.equal(world.activeReturnHome().name, '兰州');
    // 坏 JSON 不该抛，也不该改动家。
    writeFileSync(join(dir, 'life-public.json'), '{不是 json', 'utf8');
    assert.equal(world.resolveHome().city.name, '兰州');
  } finally { world.stop?.(); }
});

test('判据4：芦花塘已有别名，是有效城，不是无效城市样例', async () => {
  // 策划单明确：芦花塘已在 TOWN_ALIAS 里（别名指兰州），不能拿它当「无效城」样例。
  assert.equal(cityByName('芦花塘')?.id, 'luhuatang');
  const dir = makeDir();
  writeTown(dir, 'luhuatang', '芦花塘');
  seed(dir, { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' });
  const world = makeWorld(dir);
  await world.start(fakeHost());
  try {
    assert.equal(world.resolveHome().city.id, 'luhuatang', 'life town 的别名没被认出来');
    assert.equal(world.st.homeId, 'luhuatang');
  } finally { world.stop?.(); }
});
