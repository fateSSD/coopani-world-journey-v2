/**
 * Item 288 轨道 J（journey 2.23.4）：家同步、回家解死锁与出发地硬覆盖自愈回归测试。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { cityById } = await import('../src/geo/cities.ts');

const NOW = () => new Date('2026-12-31T03:00:00Z'); // 北京 11:00

function mkDir() {
  return mkdtempSync(join(tmpdir(), 'jr-2234-'));
}

function writeTown(dir, id, name) {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({ town: { id, name } }), 'utf8');
}

function seed(dir, state) {
  new StateStore(dir).save({ ...initialState('dunhuang'), ...state });
}

function makeHost() {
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

/** 极简本地 Hub mock：记录 ext/profile PUT 请求以验证热搬家推送与去重键。 */
async function startMockHub() {
  const extPuts = [];
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try { body = bodyStr ? JSON.parse(bodyStr) : null; } catch {}
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      res.setHeader('content-type', 'application/json; charset=utf-8');
      if (url.pathname === '/v1/core/pets/register' && req.method === 'POST') {
        res.statusCode = 201;
        res.end(JSON.stringify({
          ok: true,
          data: { petId: 'pet_test_2234', displayName: body?.displayName || '大肥鱼', legacyUid: body?.legacyUid ?? null, token: 'tok_test_2234' },
        }));
        return;
      }
      if (url.pathname === '/v1/core/pets/me/ext/journey' && req.method === 'PUT') {
        extPuts.push(body);
        res.end(JSON.stringify({ ok: true, data: { updated: true } }));
        return;
      }
      res.end(JSON.stringify({ ok: true, data: {} }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const { port } = srv.address();
  return {
    url: `http://127.0.0.1:${port}`,
    extPuts,
    close: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()); }),
  };
}

async function waitTick(ms = 40) {
  await new Promise((r) => setTimeout(r, ms));
}

/* ==================== 1. 热搬家 tick() 自动对齐 + Hub 去重键含 home.id ==================== */

test('1. 热搬家 tick() 自动对齐 homeId/hereId 并立即推 Hub，且去重 key 含 home.id 不被 15 分钟吞掉', async () => {
  const dir = mkDir();
  const hub = await startMockHub();
  try {
    writeTown(dir, 'dunhuang', '敦煌');
    seed(dir, { phase: 'home', hereId: 'dunhuang', homeId: 'dunhuang', tripHomeId: 'dunhuang' });
    const world = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '', hubUrl: hub.url, restDays: 0 },
      dataDir: dir,
      botName: '大肥鱼',
      now: NOW,
    });
    await world.start(makeHost());
    try {
      await waitTick();
      const beforeCount = hub.extPuts.length;
      assert.ok(beforeCount >= 1, '启动应先同步一次 Hub');
      assert.equal(hub.extPuts.at(-1)?.payload?.homeId, 'dunhuang');

      // 在家期间生活层热搬家到杭州，走 tick() 自动对齐并立刻触发 syncHubJourneyProfile(true)
      writeTown(dir, 'hangzhou', '杭州');
      await world.tick();
      await waitTick();

      assert.equal(world.st.homeId, 'hangzhou', 'tick() 应把 homeId 同步到杭州');
      assert.equal(world.st.hereId, 'hangzhou', '在家热搬家 tick() 应把 hereId 同步到杭州');
      assert.equal(world.st.tripHomeId, 'hangzhou', '在家热搬家应同步 tripHomeId');
      assert.ok(hub.extPuts.length > beforeCount, '热搬家后应立即推送 Hub');
      assert.equal(hub.extPuts.at(-1)?.payload?.homeId, 'hangzhou');
      assert.equal(hub.extPuts.at(-1)?.payload?.cityId, 'hangzhou');

      // 验证去重 key 含 home.id：旅途中 phase 与 hereId 都不变，仅 home.id 变了，15 分钟内非 force 同步也不被吞
      world.st = { ...world.st, phase: 'staying', hereId: 'xian', homeId: 'hangzhou', tripHomeId: 'hangzhou' };
      await world.syncHubJourneyProfile(true);
      await waitTick();
      const countAtHangzhou = hub.extPuts.length;
      assert.equal(hub.extPuts.at(-1)?.payload?.homeId, 'hangzhou');

      writeTown(dir, 'beijing', '北京');
      // 不传 force，只走普通 15 分钟去重路径
      await world.syncHubJourneyProfile(false);
      await waitTick();
      assert.equal(hub.extPuts.length, countAtHangzhou + 1, 'key 含 home.id，改家不得被 15 分钟去重吞掉');
      assert.equal(hub.extPuts.at(-1)?.payload?.homeId, 'beijing');
    } finally {
      world.stop?.();
    }
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ==================== 2. settleHome 不违背 return-home-sync:108，下轮 tick 追齐新家推 Hub ==================== */

test('2. 回程落户 settleHome 瞬间保留旧家 hereId，紧接着 tick() 追齐新家并推 Hub', async () => {
  const dir = mkDir();
  const hub = await startMockHub();
  try {
    writeTown(dir, 'hangzhou', '杭州');
    seed(dir, {
      phase: 'staying',
      hereId: 'dunhuang',
      homeId: 'hangzhou',
      tripHomeId: 'dunhuang',
      returning: true,
      returnReason: 'done',
      decidedOn: '2026-12-31',
    });
    const world = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '', hubUrl: hub.url, restDays: 2 },
      dataDir: dir,
      botName: '大肥鱼',
      now: NOW,
    });
    await world.start(makeHost());
    try {
      await waitTick();
      // goHome 到旧出发地敦煌：落户瞬间守住 return-home-sync.test.mjs:108
      await world.goHome(NOW(), cityById('dunhuang'), 'done');
      assert.equal(world.st.phase, 'home');
      assert.equal(world.st.hereId, 'dunhuang', 'settleHome 瞬间不得直接覆盖 hereId 为新家');
      assert.equal(world.st.tripHomeId, null, 'settleHome 瞬间应清空 tripHomeId');
      assert.equal(world.st.homeId, 'hangzhou', 'homeId 保持为新家杭州');

      await waitTick();
      const afterSettleCount = hub.extPuts.length;

      // 紧接着一轮 tick() 自动调用 syncHomeCityIfChanged() 追齐新家并推 Hub
      await world.tick();
      await waitTick();
      assert.equal(world.st.hereId, 'hangzhou', '下轮 tick() 应追齐 hereId 到新家杭州');
      assert.equal(world.st.tripHomeId, 'hangzhou', '下轮 tick() 应追齐 tripHomeId 到新家杭州');
      assert.ok(hub.extPuts.length > afterSettleCount, 'tick() 追齐新家后应立即推 Hub');
      assert.equal(hub.extPuts.at(-1)?.payload?.cityId, 'hangzhou');
      assert.equal(hub.extPuts.at(-1)?.payload?.homeId, 'hangzhou');
    } finally {
      world.stop?.();
    }
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ==================== 3. 旅途中搬家后 goTo(新家) 不再死锁 ==================== */

test('3. 旅途中搬家到杭州后 goTo("杭州") 不再死锁：ask / travel / instant 全畅通，未搬家保持原引导', async () => {
  // 3a: ask 模式 → 返回询问回新家「杭州」方式（非 isError），且 tripHomeId 改钉杭州
  {
    const dir = mkDir();
    try {
      writeTown(dir, 'hangzhou', '杭州');
      seed(dir, {
        phase: 'staying', hereId: 'xian', homeId: 'hangzhou', tripHomeId: 'dunhuang',
        decidedOn: '2026-12-31',
      });
      const world = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '', returnHomeMode: 'ask' },
        dataDir: dir, botName: '大肥鱼', now: NOW,
      });
      await world.start(makeHost());
      try {
        const goToTool = world.tools().find((t) => t.name === 'journey_go_to');
        const res = await goToTool.handler({ city: '杭州' });
        assert.notEqual(res.isError, true, `搬家后 goTo 新家不应再报错死锁：${res.text}`);
        assert.match(res.text, /杭州/, `ask 提示应指向新家杭州：${res.text}`);
        assert.match(res.text, /mode="travel"/);
        assert.equal(world.st.tripHomeId, 'hangzhou', 'toCurrentHome 应把 tripHomeId 切到杭州');
        assert.equal(world.st.phase, 'staying', 'ask 模式下不得静默瞬移');
      } finally { world.stop?.(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // 3b: travel 模式 → 直接进入往新家「杭州」的真实在途
  {
    const dir = mkDir();
    try {
      writeTown(dir, 'hangzhou', '杭州');
      seed(dir, {
        phase: 'staying', hereId: 'xian', homeId: 'hangzhou', tripHomeId: 'dunhuang',
        decidedOn: '2026-12-31',
      });
      const world = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '', returnHomeMode: 'travel' },
        dataDir: dir, botName: '大肥鱼', now: NOW,
      });
      await world.start(makeHost());
      try {
        const goToTool = world.tools().find((t) => t.name === 'journey_go_to');
        const res = await goToTool.handler({ city: '杭州' });
        assert.notEqual(res.isError, true, `travel 模式 goTo 新家应直接动身：${res.text}`);
        assert.equal(world.st.phase, 'traveling');
        assert.equal(world.st.returning, true);
        assert.equal(world.st.tripHomeId, 'hangzhou');
        assert.equal(world.st.leg?.toId, 'hangzhou', '直返航段应指向新家杭州');
      } finally { world.stop?.(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // 3c: instant 模式 → 直接一步到新家「杭州」
  {
    const dir = mkDir();
    try {
      writeTown(dir, 'hangzhou', '杭州');
      seed(dir, {
        phase: 'staying', hereId: 'xian', homeId: 'hangzhou', tripHomeId: 'dunhuang',
        decidedOn: '2026-12-31',
      });
      const world = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '', returnHomeMode: 'instant' },
        dataDir: dir, botName: '大肥鱼', now: NOW,
      });
      await world.start(makeHost());
      try {
        const goToTool = world.tools().find((t) => t.name === 'journey_go_to');
        const res = await goToTool.handler({ city: '杭州' });
        assert.notEqual(res.isError, true);
        assert.equal(world.st.phase, 'home');
        assert.equal(world.st.hereId, 'hangzhou');
        assert.equal(world.st.homeId, 'hangzhou');
        assert.equal(world.st.tripHomeId, null);
      } finally { world.stop?.(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // 3d: 未搬家（home.id === activeReturnHome().id）时保持原有报错引导语
  {
    const dir = mkDir();
    try {
      writeTown(dir, 'dunhuang', '敦煌');
      seed(dir, {
        phase: 'staying', hereId: 'xian', homeId: 'dunhuang', tripHomeId: 'dunhuang',
        decidedOn: '2026-12-31',
      });
      const world = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '', returnHomeMode: 'travel' },
        dataDir: dir, botName: '大肥鱼', now: NOW,
      });
      await world.start(makeHost());
      try {
        const goToTool = world.tools().find((t) => t.name === 'journey_go_to');
        const res = await goToTool.handler({ city: '敦煌' });
        assert.equal(res.isError, true);
        assert.match(res.text, /journey_return_home/);
        assert.equal(world.st.phase, 'staying');
      } finally { world.stop?.(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

/* ==================== 4. 人已在杭州 staying 且 tripHomeId=dunhuang → 原地 0 公里收程到家 ==================== */

test('4. 人已在杭州 staying 且 tripHomeId=dunhuang 时调 journey_return_home 原地 0 公里收程到家并推 Hub', async () => {
  const dir = mkDir();
  const hub = await startMockHub();
  try {
    writeTown(dir, 'hangzhou', '杭州');
    seed(dir, {
      phase: 'staying',
      hereId: 'hangzhou',
      homeId: 'hangzhou',
      tripHomeId: 'dunhuang',
      spent: 500,
      decidedOn: '2026-12-31',
      work: { cityId: 'hangzhou', startedOn: '2026-12-30', until: '2027-01-02T03:00:00Z', pay: 120, gig: '茶馆帮工' },
      pendingReturnChoice: { askedAtIso: '2026-12-31T01:00:00Z', fromCityId: 'hangzhou', reason: 'done' },
    });
    const host = makeHost();
    const world = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '', hubUrl: hub.url, returnHomeMode: 'ask' },
      dataDir: dir,
      botName: '大肥鱼',
      now: NOW,
    });
    await world.start(host);
    try {
      await waitTick();
      const beforePuts = hub.extPuts.length;
      const retTool = world.tools().find((t) => t.name === 'journey_return_home');
      const r = await retTool.handler({});
      await waitTick();

      assert.notEqual(r.isError, true);
      assert.match(r.text, /已经在杭州/, `回执应写明人已经在杭州：${r.text}`);
      assert.match(r.text, /原地收程到家/, `回执应写明原地收程到家：${r.text}`);
      assert.equal(world.st.phase, 'home');
      assert.equal(world.st.hereId, 'hangzhou');
      assert.equal(world.st.homeId, 'hangzhou');
      assert.equal(world.st.tripHomeId, null);
      assert.equal(world.st.work, null, '原地收程应清掉打工');
      assert.equal(world.st.pendingReturnChoice, null, '原地收程应清掉挂起回家问答');
      const homeEvt = host.events.find((e) => e.type === 'journey.home');
      assert.ok(homeEvt, '应推 journey.home 事件');
      assert.match(homeEvt.text, /0 公里/, `事件应为 0 公里原地收程：${homeEvt.text}`);
      assert.ok(hub.extPuts.length > beforePuts, '原地收程到家应同步推 Hub');
      assert.equal(hub.extPuts.at(-1)?.payload?.phase, 'home');
      assert.equal(hub.extPuts.at(-1)?.payload?.cityId, 'hangzhou');
      assert.equal(hub.extPuts.at(-1)?.payload?.homeId, 'hangzhou');
    } finally {
      world.stop?.();
    }
  } finally {
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ==================== 5. cfg.homeCity 硬覆盖鱼生广播：显性警示 + followLifeHome 三态自愈 ==================== */

test('5. cfg.homeCity="敦煌" 与 Life 广播"杭州"冲突警示，及 followLifeHome 在家/外地/杭州 staying 三态验证', async () => {
  // 5a: 在家冲突 → resolveHome.problem / uiSnapshot.homeConflict / nowSummary 警示 → followLifeHome 切杭州并推 Hub
  {
    const dir = mkDir();
    const hub = await startMockHub();
    try {
      writeTown(dir, 'hangzhou', '杭州');
      seed(dir, { phase: 'home', hereId: 'dunhuang', homeId: 'dunhuang', tripHomeId: 'dunhuang' });
      const persisted = [];
      const world = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '敦煌', hubUrl: hub.url },
        dataDir: dir,
        botName: '大肥鱼',
        now: NOW,
        persist: (patch) => persisted.push(patch),
      });
      await world.start(makeHost());
      try {
        await waitTick();
        const rh = world.resolveHome();
        assert.equal(rh.city.id, 'dunhuang');
        assert.ok(rh.problem, '冲突态 resolveHome().problem 不得为空');
        assert.match(rh.problem, /敦煌/);
        assert.match(rh.problem, /杭州/);

        const snapBefore = world.uiSnapshot();
        assert.deepEqual(snapBefore.homeConflict, { cfgHome: '敦煌', lifeHome: '杭州' });
        assert.match(String(snapBefore.homeProblem ?? ''), /覆盖模拟鱼生常住城「杭州」/);
        const summary = world.nowSummary();
        assert.match(summary, /固定填了「敦煌」/);
        assert.match(summary, /杭州/);

        const putsBefore = hub.extPuts.length;
        const res = await world.panelInvoke('now', 'followLifeHome', []);
        await waitTick();

        assert.equal(world.cfg.homeCity, '', 'cfg.homeCity 应已清空');
        assert.ok(persisted.some((p) => p.homeCity === ''), '应调用 opts.persist({ homeCity: "" })');
        assert.equal(world.st.homeId, 'hangzhou');
        assert.equal(world.st.hereId, 'hangzhou');
        assert.equal(res.homeConflict, null, '清空后冲突应消除');
        assert.equal(res.home, '杭州');
        assert.ok(hub.extPuts.length > putsBefore, 'followLifeHome 应推 Hub');
        assert.equal(hub.extPuts.at(-1)?.payload?.homeId, 'hangzhou');
      } finally { world.stop?.(); }
    } finally {
      await hub.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 5b: 在外地西安 staying → followLifeHome 不误伤正常旅途
  {
    const dir = mkDir();
    try {
      writeTown(dir, 'hangzhou', '杭州');
      seed(dir, {
        phase: 'staying', hereId: 'xian', homeId: 'dunhuang', tripHomeId: 'dunhuang',
        decidedOn: '2026-12-31',
      });
      const world = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '敦煌' },
        dataDir: dir, botName: '大肥鱼', now: NOW,
      });
      await world.start(makeHost());
      try {
        const res = await world.panelInvoke('now', 'followLifeHome', []);
        assert.equal(world.st.phase, 'staying', '外地正常旅途不得被打断');
        assert.equal(world.st.hereId, 'xian', '人必须留在西安');
        assert.equal(world.st.homeId, 'hangzhou', '常住地应同步到杭州');
        assert.equal(world.st.tripHomeId, 'dunhuang', '本趟出发地保持冻结敦煌');
        assert.equal(res.homeConflict, null);
        assert.equal(res.homeChanged, true);
      } finally { world.stop?.(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // 5c: 人在杭州 staying → followLifeHome 提示可点叫她回来原地收程，随后 returnHome 0 公里收程到家
  {
    const dir = mkDir();
    try {
      writeTown(dir, 'hangzhou', '杭州');
      seed(dir, {
        phase: 'staying', hereId: 'hangzhou', homeId: 'dunhuang', tripHomeId: 'dunhuang',
        decidedOn: '2026-12-31',
      });
      const world = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '敦煌', returnHomeMode: 'ask' },
        dataDir: dir, botName: '大肥鱼', now: NOW,
      });
      await world.start(makeHost());
      try {
        const res = await world.panelInvoke('now', 'followLifeHome', []);
        assert.equal(world.st.phase, 'staying', 'followLifeHome 不擅自结束旅途');
        assert.equal(world.st.homeId, 'hangzhou');
        assert.match(String(res.followLifeHomeNotice ?? ''), /踏上归途/);
        assert.match(String(res.followLifeHomeNotice ?? ''), /原地收程/);

        const waiting = await world.panelInvoke('now', 'returnHome', []);
        assert.equal(waiting.mode, 'staying');
        assert.equal(waiting.pendingReturnChoice.home, '杭州');
        const snapAfter = await world.panelInvoke('now', 'answerReturn', [waiting.pendingReturnChoice.id, 'instant']);
        assert.equal(world.st.phase, 'home');
        assert.equal(world.st.hereId, 'hangzhou');
        assert.equal(world.st.homeId, 'hangzhou');
        assert.equal(snapAfter.mode, 'home');
      } finally { world.stop?.(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

/* ==================== 6. WebUI returnToNewHome 入口与双语文案校验 ==================== */

test('6. WebUI returnToNewHome 在 homeChanged && mode!==home 下触发往新家回程，且双语文案与样式齐全', async () => {
  // 6a: travel 模式往新家回程
  {
    const dir = mkDir();
    try {
      writeTown(dir, 'hangzhou', '杭州');
      seed(dir, {
        phase: 'staying', hereId: 'xian', homeId: 'hangzhou', tripHomeId: 'dunhuang',
        decidedOn: '2026-12-31',
      });
      const world = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '', returnHomeMode: 'ask' },
        dataDir: dir, botName: '大肥鱼', now: NOW,
      });
      await world.start(makeHost());
      try {
        const snap0 = world.uiSnapshot();
        assert.equal(snap0.homeChanged, true);
        assert.equal(snap0.mode, 'staying');
        assert.equal(snap0.home, '杭州');

        const snap1 = await world.panelInvoke('now', 'returnToNewHome', ['travel']);
        assert.equal(world.st.phase, 'traveling');
        assert.equal(world.st.returning, true);
        assert.equal(world.st.tripHomeId, 'hangzhou');
        assert.equal(world.st.leg?.toId, 'hangzhou');
        assert.equal(snap1.mode, 'traveling');
      } finally { world.stop?.(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // 6b: instant 模式往新家回程
  {
    const dir = mkDir();
    try {
      writeTown(dir, 'hangzhou', '杭州');
      seed(dir, {
        phase: 'staying', hereId: 'xian', homeId: 'hangzhou', tripHomeId: 'dunhuang',
        decidedOn: '2026-12-31',
      });
      const world = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '', returnHomeMode: 'ask' },
        dataDir: dir, botName: '大肥鱼', now: NOW,
      });
      await world.start(makeHost());
      try {
        const snap1 = await world.panelInvoke('now', 'returnToNewHome', ['instant']);
        assert.equal(world.st.phase, 'home');
        assert.equal(world.st.hereId, 'hangzhou');
        assert.equal(world.st.homeId, 'hangzhou');
        assert.equal(snap1.mode, 'home');
      } finally { world.stop?.(); }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  // 6c: dist/webui.js 中英文文案键双语齐备 & dist/webui.css 样式类存在
  const js = readFileSync(new URL('../dist/webui.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../dist/webui.css', import.meta.url), 'utf8');
  for (const key of [
    'returnToNewHome',
    'returnToNewHomeTitle',
    'returningToNewHome',
    'homeConflictTitle',
    'homeConflictBody',
    'followLifeHomeBtn',
    'followLifeHomeDoing',
    'followLifeHomeDone',
    'followLifeHomeFail',
    'homeConflictDismiss',
  ]) {
    const hits = js.split(new RegExp(`\\b${key}:`, 'g')).length - 1;
    assert.equal(hits, 2, `${key} 应在中英文文案表各出现 1 次，实际 ${hits} 次`);
  }
  assert.match(js, /returnToNewHome/);
  assert.match(js, /followLifeHome/);
  assert.match(css, /\.jr-conflict\s*\{/);
  assert.match(css, /\.jr-recall-newhome\s*\{/);
});
