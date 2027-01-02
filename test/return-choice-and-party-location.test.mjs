import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const { JourneyWorld, JOURNEY_DESCRIBE } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { distanceKm } = await import('../src/geo/distance.ts');

function mkDir(prefix = 'journey-s10-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function makeHost(pushed = []) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      pushed.push(e);
      return e;
    },
    store: {},
    drainPendingEvents: async () => [],
  };
}

function seedWorld(dir, patch = {}, cfgPatch = {}, nowRef = { cur: new Date('2026-12-15T04:00:00Z') }) {
  const base = initialState(patch.homeId ?? 'lanzhou');
  const st = {
    ...base,
    phase: 'staying',
    hereId: 'xiamen',
    homeId: 'lanzhou',
    tripHomeId: 'lanzhou',
    tripStartedAt: '2026-12-10T02:00:00Z',
    stayStartedAt: '2026-12-14T02:00:00Z',
    stayDateKey: '2026-12-15',
    decidedOn: '2026-12-15',
    ...patch,
  };
  new StateStore(dir).save(st);
  const pushed = [];
  const world = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      homeCity: '兰州',
      moneyEnabled: true,
      budget: 10000,
      beatGap: 0,
      ...cfgPatch,
    },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => nowRef.cur,
  });
  return { world, pushed, nowRef };
}

function startMockHub(handlers = {}) {
  const logs = {
    extProfiles: [],
    leaves: [],
    cards: [],
    partyStatusCalls: [],
    presenceQueries: [],
    inboxSyncs: [],
    inboxAcks: [],
    acks: [],
  };
  const srv = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      const path = u.pathname;
      const method = req.method || 'GET';
      const body = raw ? JSON.parse(raw) : {};
      const send = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      };

      if (method === 'POST' && path === '/v1/core/pets/register') {
        return send(201, {
          ok: true,
          data: { petId: 'pet_self_01', token: 'tok_self_01', displayName: body.displayName || '大肥鱼' },
        });
      }
      if (method === 'PUT' && path === '/v1/core/pets/me/ext/journey') {
        logs.extProfiles.push(body);
        return send(200, { ok: true, data: { updatedAt: new Date().toISOString() } });
      }
      if (method === 'GET' && path === '/v1/journey/status') {
        const data = typeof handlers.status === 'function'
          ? handlers.status({ u, logs })
          : { pool: 5, list: [], mineTaken: 0 };
        return send(200, { ok: true, data });
      }
      if (method === 'GET' && path === '/v1/journey/invites' && u.searchParams.get('mine') === '1') {
        const list = typeof handlers.mineInvites === 'function' ? handlers.mineInvites({ u, logs }) : [];
        return send(200, { ok: true, data: { list } });
      }
      if (method === 'GET' && path === '/v1/journey/invites') {
        const list = typeof handlers.openInvites === 'function' ? handlers.openInvites({ u, logs }) : [];
        return send(200, { ok: true, data: { list } });
      }
      if (method === 'POST' && path === '/v1/journey/invites/ack') {
        logs.acks.push(body);
        return send(200, { ok: true, data: { ackedCount: 1 } });
      }
      const acceptMatch = /^\/v1\/journey\/invites\/([a-f0-9]{16})\/accept$/.exec(path);
      if (method === 'POST' && acceptMatch) {
        if (typeof handlers.accept === 'function') {
          const out = handlers.accept({ inviteId: acceptMatch[1], body, logs });
          return send(out.status ?? 200, out.payload);
        }
        return send(200, {
          ok: true,
          data: {
            petId: 'pet_owner_99',
            with: '小满',
            to: 'chengdu',
            meet: 'xian',
            days: 3,
            note: '一起看熊猫',
            pace: 1,
            mode: '高铁',
            at: '2026-12-15T01:00:00Z',
          },
        });
      }
      const psMatch = /^\/v1\/journey\/invites\/([a-f0-9]{16})\/party-status$/.exec(path);
      if (method === 'GET' && psMatch) {
        logs.partyStatusCalls.push(psMatch[1]);
        if (typeof handlers.partyStatus === 'function') {
          const out = handlers.partyStatus({ inviteId: psMatch[1], logs });
          return send(out.status ?? 200, out.payload);
        }
        return send(404, { ok: false, error: { code: 'NOT_FOUND', message: 'not found' } });
      }
      const leaveMatch = /^\/v1\/journey\/invites\/([a-f0-9]{16})\/leave$/.exec(path);
      if (method === 'POST' && leaveMatch) {
        logs.leaves.push({ inviteId: leaveMatch[1], reason: body.reason ?? '' });
        if (typeof handlers.leave === 'function') {
          const out = handlers.leave({ inviteId: leaveMatch[1], body, logs });
          return send(out.status ?? 200, out.payload);
        }
        return send(200, { ok: true, data: { left: true, partyStatus: 'left', notifiedCount: 1 } });
      }
      if (method === 'POST' && path === '/v1/journey/cards') {
        logs.cards.push(body);
        return send(200, { ok: true, data: { saved: true } });
      }
      if (method === 'GET' && path === '/v1/journey/presence') {
        logs.presenceQueries.push(Object.fromEntries(u.searchParams.entries()));
        const data = typeof handlers.presence === 'function'
          ? handlers.presence({ u, logs })
          : { list: [], pool: 1, here: 0 };
        return send(200, { ok: true, data });
      }
      if (method === 'GET' && path === '/v1/inbox/sync') {
        logs.inboxSyncs.push(Object.fromEntries(u.searchParams.entries()));
        const data = typeof handlers.inboxSync === 'function'
          ? handlers.inboxSync({ u, logs })
          : { sourceExts: ['journey'], events: [], nextAfterId: 0 };
        return send(200, { ok: true, data });
      }
      if (method === 'POST' && path === '/v1/inbox/ack') {
        logs.inboxAcks.push(body);
        return send(200, { ok: true, data: { ackedCount: (body.eventIds ?? []).length } });
      }
      return send(200, { ok: true, data: {} });
    });
  });

  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        logs,
        close: () => new Promise((r) => {
          srv.closeAllConnections?.();
          srv.close(() => r());
        }),
      });
    });
  });
}

/* ==================== 判据 1：回家选项与零瞬移 ==================== */

test('判据1a：默认 returnHomeMode=ask 无参调 journey_return_home 拒绝静默瞬移、不结算不扣钱并含公里数', async () => {
  const dir = mkDir();
  const { world, pushed } = seedWorld(dir, {
    hereId: 'xiamen',
    homeId: 'lanzhou',
    spent: 1200,
    earned: 300,
  });
  await world.start(makeHost(pushed));
  try {
    const tool = world.tools().find((t) => t.name === 'journey_return_home');
    assert.ok(tool);
    const expectedKm = Math.round(distanceKm(cityById('xiamen'), cityById('lanzhou')));
    assert.ok(expectedKm >= 1700, `期望远距离城市，实际 ${expectedKm}km`);

    const r = await tool.handler({});
    assert.equal(world.st.phase, 'staying', 'ask 模式下绝不能 0 秒切 home');
    assert.equal(world.st.hereId, 'xiamen', 'ask 模式下不能改位置');
    assert.equal(world.st.returning, false, 'ask 模式下不该提前进入 returning');
    assert.equal(world.st.spent, 1200, 'ask 模式下不得结算或扣钱');
    assert.equal(world.st.earned, 300, 'ask 模式下不得清工钱');
    assert.match(r.text, new RegExp(`${expectedKm}\\s*公里`), `引导文案须包含距家公里数：${r.text}`);
    assert.match(r.text, /mode="travel"/, `引导文案须说明 travel：${r.text}`);
    assert.match(r.text, /mode="instant"/, `引导文案须说明 instant：${r.text}`);
    assert.equal(pushed.some((e) => e.type === 'journey.home'), false, 'ask 模式下不得推 journey.home');
  } finally {
    world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('面板和工具共享同一返程待选，处理或过期后旧确认无效', async () => {
  const dir = mkDir();
  const { world, pushed } = seedWorld(dir, {}, { moneyEnabled: false });
  await world.start(makeHost(pushed));
  try {
    const tool = world.tools().find((t) => t.name === 'journey_return_home');
    await tool.handler({});
    const q = world.uiSnapshot().pendingReturnChoice;
    assert.ok(q.id);
    assert.equal(new StateStore(dir).load('lanzhou').state.pendingReturnChoice.id, q.id);
    const answer = () => world.panelInvoke('now', 'answerReturn', [q.id, 'instant']);
    const oldId = world.st.tripId;
    world.st.tripId = 'next';
    await assert.rejects(answer(), /失效/);
    world.st.tripId = oldId;
    await tool.handler({ mode: 'travel' });
    assert.equal(world.st.phase, 'traveling');
    assert.equal(world.st.pendingReturnChoice, null);
    await assert.rejects(answer(), /失效/);
    assert.equal(world.st.phase, 'traveling');
    assert.ok(!pushed.some((e) => e.type === 'journey.home'));
  } finally {
    world.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据1b：journey_return_home({ mode: "travel" }) 远距 1837km+ 进入真实在途，returnReason=done，绝不 0 秒瞬移', async () => {
  const dir = mkDir();
  const { world, pushed } = seedWorld(dir, {
    hereId: 'xiamen',
    homeId: 'lanzhou',
    spent: 500,
  });
  await world.start(makeHost(pushed));
  try {
    const tool = world.tools().find((t) => t.name === 'journey_return_home');
    const r = await tool.handler({ mode: 'travel' });
    assert.notEqual(world.st.phase, 'home', 'travel 模式绝不可 0 秒瞬移到家');
    assert.equal(world.st.returning, true, '必须进入 returning=true');
    assert.equal(world.st.returnReason, 'done', '默认回程原因应为 done');
    assert.equal(world.st.phase, 'traveling', '应当建立真实在途航段');
    assert.ok(world.st.leg, '必须生成真实 leg');
    assert.match(r.text, /往回走/, `回执应说明已往回走：${r.text}`);
    assert.equal(pushed.some((e) => e.type === 'journey.home'), false, '未到家前不得推 journey.home');

    // 已在回家路上再次调用不得重复扣票/结算
    const spentBefore = world.st.spent;
    const legIdBefore = world.st.leg.id;
    const r2 = await tool.handler({ mode: 'travel' });
    assert.match(r2.text, /已经在往回走/);
    assert.equal(world.st.spent, spentBefore, '重复调用不得重复扣票');
    assert.equal(world.st.leg?.id, legIdBefore, '重复调用不得覆盖当前在途航段');
  } finally {
    world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据1c：journey_return_home({ mode: "travel", reason: "called" }) 建真实高铁/飞机航段，推进到站后才 settleHome 且 homeReason=called', async () => {
  const dir = mkDir();
  const nowRef = { cur: new Date('2026-12-15T04:00:00Z') };
  const { world, pushed } = seedWorld(dir, {
    hereId: 'guangzhou',
    homeId: 'lanzhou',
    spent: 9900, // 余额吃紧：被叫回仍应允许按 fastHomeLeg 买高铁/飞机票
  }, { budget: 10000 }, nowRef);
  await world.start(makeHost(pushed));
  try {
    const tool = world.tools().find((t) => t.name === 'journey_return_home');
    await tool.handler({ mode: 'travel', reason: 'called' });

    assert.equal(world.st.phase, 'traveling', 'called + travel 必须进入真实在途而非 0 秒到家');
    assert.equal(world.st.returning, true);
    assert.equal(world.st.returnReason, 'called');
    assert.equal(world.st.leg?.toId, 'lanzhou', 'fastHomeLeg 应直指家城市');
    assert.ok(
      world.st.leg?.modeId === 'plane' || world.st.leg?.modeId === 'train',
      `应优先选高铁/飞机，实际 ${world.st.leg?.modeId}`,
    );
    assert.equal(pushed.some((e) => e.type === 'journey.home'), false, '抵达前不可提前 settleHome');

    // 在途再调 journey_return_home 不重复扣票：travel 被拦（instant 是明确的逃生口，见 home-e2e）。
    const spentDuring = world.st.spent;
    const dup = await tool.handler({ mode: 'travel', reason: 'called' });
    assert.match(dup.text, /已经在往回走/);
    assert.equal(world.st.spent, spentDuring);

    // 推进时钟至到达时刻之后，触发 tick -> travelTick -> arrive -> settleHome
    const arriveMs = Date.parse(world.st.leg.arriveAt);
    nowRef.cur = new Date(arriveMs + 5 * 60_000);
    await world.tick();

    assert.equal(world.st.phase, 'home', '到达时刻后应正式 settleHome 到家');
    assert.equal(world.st.hereId, 'lanzhou');
    assert.equal(world.st.returning, false);
    assert.equal(world.st.returnReason, null);
    assert.equal(world.st.homeReason, 'called', '到家后须保留 called 原因');
    const homeEvt = pushed.find((e) => e.type === 'journey.home');
    assert.ok(homeEvt, '到家后应推送 journey.home');
    assert.match(homeEvt.text, /他开口叫她回来/);
  } finally {
    world.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据1d：mode="instant", reason="done" 立刻到家且不误写「他开口叫她回来」；returnHomeMode=travel 无参自动真实在途', async () => {
  const dir1 = mkDir();
  const { world: w1, pushed: p1 } = seedWorld(dir1, {
    hereId: 'chengdu',
    homeId: 'lanzhou',
  });
  await w1.start(makeHost(p1));
  try {
    const tool = w1.tools().find((t) => t.name === 'journey_return_home');
    await tool.handler({ mode: 'instant', reason: 'done' });
    assert.equal(w1.st.phase, 'home');
    assert.equal(w1.st.hereId, 'lanzhou');
    assert.equal(w1.st.homeReason, 'done', '自选 instant 必须如实记 done');
    const homeEvt = p1.find((e) => e.type === 'journey.home');
    assert.ok(homeEvt);
    assert.doesNotMatch(homeEvt.text, /他开口叫她回来/, `不得误写成被叫回：${homeEvt.text}`);
    assert.match(homeEvt.text, /自己待够了/);
  } finally {
    w1.stop?.();
    rmSync(dir1, { recursive: true, force: true });
  }

  // 配置设为 returnHomeMode='travel' 时无参自动走真实在途
  const dir2 = mkDir();
  const { world: w2, pushed: p2 } = seedWorld(dir2, {
    hereId: 'xiamen',
    homeId: 'lanzhou',
  }, { returnHomeMode: 'travel' });
  await w2.start(makeHost(p2));
  try {
    const tool = w2.tools().find((t) => t.name === 'journey_return_home');
    await tool.handler({});
    assert.equal(w2.st.phase, 'traveling', 'returnHomeMode=travel 无参调用应直接进入真实在途');
    assert.equal(w2.st.returning, true);
    assert.equal(w2.st.returnReason, 'done');

    // journey_go_to 命中家时提示可选在途或立刻飞回
    const dir3 = mkDir();
    const { world: w3, pushed: p3 } = seedWorld(dir3, { hereId: 'xian', homeId: 'lanzhou' });
    await w3.start(makeHost(p3));
    try {
      const goTo = w3.tools().find((t) => t.name === 'journey_go_to');
      const g = await goTo.handler({ city: '兰州' });
      assert.equal(g.isError, true);
      assert.match(g.text, /journey_return_home/);
      assert.match(g.text, /travel/);
      assert.match(g.text, /instant/);
    } finally {
      w3.stop?.();
      rmSync(dir3, { recursive: true, force: true });
    }
  } finally {
    w2.stop?.();
    rmSync(dir2, { recursive: true, force: true });
  }
});

/* ==================== 判据 3：客户端四态防放鸽子判别与即时认领 ==================== */

test('判据3a：party-status 四态（arrived 改名/超20人精准汇合、en_route 预计到达、bailed 单人止损与多人剔除、stale 24h失联）', async () => {
  const inviteId = 'abcdef0123456789';
  let mockPsMode = 'en_route';
  const nowRef = { cur: new Date('2026-12-16T04:00:00Z') };

  const hub = await startMockHub({
    partyStatus: () => {
      if (mockPsMode === 'en_route') {
        return {
          status: 200,
          payload: {
            ok: true,
            data: {
              inviteId,
              inviteStatus: 'open',
              fromCity: 'suzhou',
              meetCity: 'xian',
              toCity: 'chengdu',
              days: 3,
              members: [
                {
                  petId: 'pet_self_01',
                  displayName: '大肥鱼',
                  role: 'member',
                  partyStatus: 'joined',
                  leftReason: null,
                  lastSeenAt: '2026-12-16T03:50:00Z',
                  profile: {
                    phase: 'staying', cityId: 'xian', cityName: '西安',
                    legToId: null, legArriveAt: null, inviteId, meetCityId: 'xian',
                    returning: false, summaryText: '', updatedAt: '2026-12-16T03:50:00Z',
                  },
                },
                {
                  petId: 'pet_owner_99',
                  displayName: '小满',
                  role: 'owner',
                  partyStatus: 'joined',
                  leftReason: null,
                  lastSeenAt: '2026-12-16T03:55:00Z',
                  profile: {
                    phase: 'traveling', cityId: 'luoyang', cityName: '洛阳',
                    legToId: 'xian', legArriveAt: '2026-12-16T10:30:00Z',
                    inviteId, meetCityId: 'xian', returning: false,
                    summaryText: '正在前往西安', updatedAt: '2026-12-16T03:55:00Z',
                  },
                },
              ],
              cards: [],
            },
          },
        };
      }
      if (mockPsMode === 'arrived_renamed') {
        return {
          status: 200,
          payload: {
            ok: true,
            data: {
              inviteId,
              inviteStatus: 'open',
              fromCity: 'suzhou',
              meetCity: 'xian',
              toCity: 'chengdu',
              days: 3,
              members: [
                {
                  petId: 'pet_self_01',
                  displayName: '大肥鱼',
                  role: 'member',
                  partyStatus: 'joined',
                  leftReason: null,
                  lastSeenAt: '2026-12-16T04:00:00Z',
                  profile: null,
                },
                {
                  // 对方改了昵称（原叫「小满」，现改「满宝」），仍按 petId 精准识别
                  petId: 'pet_owner_99',
                  displayName: '满宝',
                  role: 'owner',
                  partyStatus: 'joined',
                  leftReason: null,
                  lastSeenAt: '2026-12-16T03:58:00Z',
                  profile: {
                    phase: 'staying', cityId: 'xian', cityName: '西安',
                    legToId: null, legArriveAt: null, inviteId, meetCityId: 'xian',
                    returning: false, summaryText: '停留在西安', updatedAt: '2026-12-16T03:58:00Z',
                  },
                },
              ],
              cards: [],
            },
          },
        };
      }
      if (mockPsMode === 'stale') {
        return {
          status: 200,
          payload: {
            ok: true,
            data: {
              inviteId,
              inviteStatus: 'open',
              fromCity: 'suzhou',
              meetCity: 'xian',
              toCity: 'chengdu',
              days: 3,
              members: [
                { petId: 'pet_self_01', displayName: '大肥鱼', role: 'member', partyStatus: 'joined', leftReason: null, lastSeenAt: '2026-12-16T04:00:00Z', profile: null },
                {
                  petId: 'pet_owner_99',
                  displayName: '小满',
                  role: 'owner',
                  partyStatus: 'joined',
                  leftReason: null,
                  lastSeenAt: '2026-12-14T20:00:00Z',
                  profile: {
                    phase: 'staying', cityId: 'suzhou', cityName: '苏州',
                    legToId: null, legArriveAt: null, inviteId, meetCityId: 'xian',
                    returning: false, summaryText: '停留在苏州', updatedAt: '2026-12-14T20:00:00Z',
                  },
                },
              ],
              cards: [],
            },
          },
        };
      }
      if (mockPsMode === 'bailed_single') {
        return {
          status: 200,
          payload: {
            ok: true,
            data: {
              inviteId,
              inviteStatus: 'open',
              fromCity: 'suzhou',
              meetCity: 'xian',
              toCity: 'chengdu',
              days: 3,
              members: [
                { petId: 'pet_self_01', displayName: '大肥鱼', role: 'member', partyStatus: 'joined', leftReason: null, lastSeenAt: '2026-12-16T04:00:00Z', profile: null },
                {
                  petId: 'pet_owner_99',
                  displayName: '小满',
                  role: 'owner',
                  partyStatus: 'joined',
                  leftReason: null,
                  lastSeenAt: '2026-12-16T03:30:00Z',
                  profile: {
                    phase: 'traveling', cityId: 'suzhou', cityName: '苏州',
                    legToId: 'haerbin', legArriveAt: '2026-12-17T01:00:00Z',
                    inviteId, meetCityId: 'xian', returning: false,
                    summaryText: '改飞哈尔滨了', updatedAt: '2026-12-16T03:30:00Z',
                  },
                },
              ],
              cards: [],
            },
          },
        };
      }
      // 多人约：pet_owner_99 退队，pet_member_02 仍在赶来
      return {
        status: 200,
        payload: {
          ok: true,
          data: {
            inviteId,
            inviteStatus: 'open',
            fromCity: 'suzhou',
            meetCity: 'xian',
            toCity: 'chengdu',
            days: 3,
            members: [
              { petId: 'pet_self_01', displayName: '大肥鱼', role: 'member', partyStatus: 'joined', leftReason: null, lastSeenAt: '2026-12-16T04:00:00Z', profile: null },
              {
                petId: 'pet_owner_99',
                displayName: '小满',
                role: 'owner',
                partyStatus: 'left',
                leftReason: '临时有事',
                lastSeenAt: '2026-12-16T03:20:00Z',
                profile: null,
              },
              {
                petId: 'pet_member_02',
                displayName: '阿青',
                role: 'member',
                partyStatus: 'joined',
                leftReason: null,
                lastSeenAt: '2026-12-16T03:50:00Z',
                profile: {
                  phase: 'traveling', cityId: 'zhengzhou', cityName: '郑州',
                  legToId: 'xian', legArriveAt: '2026-12-16T09:00:00Z',
                  inviteId, meetCityId: 'xian', returning: false,
                  summaryText: '正赶往西安', updatedAt: '2026-12-16T03:50:00Z',
                },
              },
            ],
            cards: [],
          },
        },
      };
    },
    presence: () => ({
      // 模拟同城 25 个陌生鱼，完全不包含小满/满宝
      list: Array.from({ length: 20 }, (_, i) => ({ pet: `路人鱼${i}`, doing: '逛街' })),
      pool: 50,
      here: 25,
    }),
  });

  const dir = mkDir();
  const pledgeBase = {
    cityId: 'chengdu',
    days: 3,
    withPet: '小满',
    withPets: ['小满'],
    withPetIds: ['pet_owner_99'],
    inviteId,
    acceptedAt: '2026-12-15T01:00:00Z',
    arrivedAt: null,
    meetCityId: 'xian',
    meetArrivedAt: '2026-12-15T06:00:00Z',
  };
  const { world, pushed } = seedWorld(dir, {
    hereId: 'xian',
    homeId: 'lanzhou',
    pledge: pledgeBase,
    decidedOn: null,
  }, { hubUrl: hub.url }, nowRef);
  await world.start(makeHost(pushed));

  try {
    // 1) en_route
    mockPsMode = 'en_route';
    const rEnRoute = await world.checkPartyStatus(world.st.pledge, nowRef.cur);
    assert.equal(rEnRoute.mode, 'en_route');
    assert.equal(world.st.pledge.partyCheck?.status, 'en_route');
    assert.match(world.st.pledge.partyCheck?.summary ?? '', /正往西安赶/);
    assert.match(world.pledgeText(nowRef.cur), /正往西安赶/);
    assert.equal(world.uiSnapshot().social?.pledge?.partyCheck?.status, 'en_route');

    // 2) stale (>24h 无更新)
    mockPsMode = 'stale';
    const rStale = await world.checkPartyStatus(world.st.pledge, nowRef.cur);
    assert.equal(rStale.mode, 'stale');
    assert.equal(world.st.pledge.partyCheck?.status, 'stale');
    assert.match(world.st.pledge.partyCheck?.summary ?? '', /失联/);
    assert.match(world.pledgeText(nowRef.cur), /失联/);

    // 3) arrived（对方改名 + 同城超 20 人仍按 petId 精准汇合并推动 stayTick 动身）
    mockPsMode = 'arrived_renamed';
    const rArrived = await world.checkPartyStatus(world.st.pledge, nowRef.cur);
    assert.equal(rArrived.mode, 'arrived');
    assert.deepEqual(rArrived.arrivedNames, ['满宝']);
    assert.ok(world.st.pledge.meetSeenAt, '汇合后应立即记录 meetSeenAt');
    assert.equal(world.st.pledge.partyCheck?.status, 'arrived');

    // 4) 多人约 bailed：仅剔除小满，保留阿青继续等
    world.st = {
      ...world.st,
      pledge: {
        ...pledgeBase,
        withPets: ['小满', '阿青'],
        withPetIds: ['pet_owner_99', 'pet_member_02'],
      },
    };
    mockPsMode = 'bailed_multi';
    const rMulti = await world.checkPartyStatus(world.st.pledge, nowRef.cur);
    assert.equal(rMulti.mode, 'en_route', '剔除爽约者后应对其余伙伴继续判别');
    assert.ok(world.st.pledge, '多人约不可整约清掉');
    assert.deepEqual(world.st.pledge.withPetIds, ['pet_member_02'], '须仅保留未爽约成员 petId');
    assert.deepEqual(world.st.pledge.withPets, ['阿青']);
    assert.ok(pushed.some((e) => e.type === 'journey.pledge' && /小满/.test(e.text)), '应推送爽约剔除提醒');

    // 5) 单人约 bailed（改飞哈尔滨）：立即止损释放 pledge
    world.st = { ...world.st, pledge: pledgeBase };
    mockPsMode = 'bailed_single';
    const rSingle = await world.checkPartyStatus(world.st.pledge, nowRef.cur);
    assert.equal(rSingle.mode, 'bailed');
    assert.equal(world.st.pledge, null, '单人约爽约必须立即止损释放 pledge');
    assert.ok(pushed.some((e) => e.type === 'journey.pledge' && /哈尔滨/.test(e.text)), '应推送改道止损事件');
  } finally {
    world.stop?.();
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据3b：旧服 party-status 404 平滑降级回 matesHere；心跳当场认领写 withPetIds；dropPledge/giveUpPledge 调 leave + cards', async () => {
  const inviteId = 'fedcba9876543210';
  let statusMineTaken = 1;
  let leaveFails = false;
  const nowRef = { cur: new Date('2026-12-16T04:00:00Z') };

  const hub = await startMockHub({
    status: () => ({ pool: 10, list: [], mineTaken: statusMineTaken }),
    mineInvites: () => [
      {
        id: inviteId,
        petId: 'pet_taker_77',
        pet: '小汐',
        from: 'xian',
        to: 'chengdu',
        meet: 'xian',
        days: 3,
        note: '马上到西安',
        pace: 1,
        mode: '高铁',
        near: false,
        at: '2026-12-16T03:00:00Z',
      },
    ],
    partyStatus: () => ({
      status: 404,
      payload: { ok: false, error: { code: 'NOT_FOUND', message: 'old server' } },
    }),
    presence: () => ({
      list: [{ pet: '小汐', doing: '逛回民街' }],
      pool: 10,
      here: 2,
    }),
    leave: () => (leaveFails
      ? { status: 500, payload: { ok: false, error: { code: 'ERR', message: 'boom' } } }
      : { status: 200, payload: { ok: true, data: { left: true, partyStatus: 'left', notifiedCount: 1 } } }),
  });

  const dir = mkDir();
  const { world, pushed } = seedWorld(dir, {
    hereId: 'xian',
    homeId: 'lanzhou',
    pledge: null,
    decidedOn: null,
    stayStartedAt: '2026-12-15T00:00:00Z',
    stayDateKey: '2026-12-16',
  }, { hubUrl: hub.url }, nowRef);
  await world.start(makeHost(pushed));

  try {
    // 1) 发起方心跳 probeStatus 看到 mineTaken > 0 当场认领，写入 st.pledge 含 withPetIds
    world.poolProbe = null;
    await world.probeStatus(nowRef.cur);

    assert.ok(world.st.pledge, 'probeStatus 必须当场认领接约，无需等次日 rebuildPlan');
    assert.equal(world.st.pledge.inviteId, inviteId);
    assert.deepEqual(world.st.pledge.withPetIds, ['pet_taker_77'], '认领必须保留 withPetIds');
    assert.ok(hub.logs.partyStatusCalls.includes(inviteId), '认领后巡检应尝试 party-status');

    // 验证 syncHubJourneyProfile 上报含新字段 inviteId / meetCityId / returning
    await new Promise((r) => setTimeout(r, 30));
    const latestExt = hub.logs.extProfiles[hub.logs.extProfiles.length - 1];
    assert.ok(latestExt, '接约/认领后应 force 推送 journey ext profile');
    assert.equal(latestExt.payload.inviteId, inviteId);
    assert.equal(latestExt.payload.meetCityId, 'xian');
    assert.equal(latestExt.payload.returning, false);

    // 2) 旧服 404 时 stayTick 平滑降级回 matesHere 并成功汇合动身
    statusMineTaken = 0;
    const ps404 = await world.checkPartyStatus(world.st.pledge, nowRef.cur);
    assert.equal(ps404.mode, 'fallback_404', '旧服 404 应返回 fallback_404');
    await world.stayTick(nowRef.cur);
    assert.ok(
      hub.logs.presenceQueries.some((q) => q.city === 'xian'),
      '404 降级后应回退调用 matesHere（/v1/journey/presence）',
    );
    assert.equal(world.st.phase, 'traveling', 'matesHere 命中后应协同动身前往目的地');
    assert.equal(world.st.leg?.toId, 'chengdu');

    // 3) giveUpPledge / dropPledge 在 Hub 模式同步调 leave + cards；即使 leave 500 也不阻塞本地清理
    leaveFails = true;
    world.st = {
      ...world.st,
      phase: 'staying',
      leg: null,
      pledge: {
        cityId: 'chengdu',
        days: 3,
        withPet: '小汐',
        withPets: ['小汐'],
        withPetIds: ['pet_taker_77'],
        inviteId,
        acceptedAt: '2026-12-16T03:00:00Z',
        arrivedAt: null,
        meetCityId: 'xian',
        meetArrivedAt: '2026-12-16T03:00:00Z',
      },
    };
    const giveUpRes = world.giveUpPledge(nowRef.cur, '不等了先走');
    assert.equal(world.st.pledge, null, 'leave 失败时不得阻塞本地 pledge 清理');
    assert.match(giveUpRes.text, /撤了/);
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(hub.logs.leaves.some((l) => l.inviteId === inviteId), 'dropPledge 必须调用 POST /leave');
    assert.ok(hub.logs.cards.some((c) => c.inviteId === inviteId), 'leave 失败后仍应尝试写 journey_cards');

    // 4) describe.ts 中 journey_return_home 参数完整
    const decl = JOURNEY_DESCRIBE.tools.find((t) => t.name === 'journey_return_home');
    assert.ok(decl);
    assert.deepEqual(decl.parameters.properties.mode.enum, ['travel', 'instant']);
    assert.deepEqual(decl.parameters.properties.reason.enum, ['done', 'called']);
  } finally {
    world.stop?.();
    await hub.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据3c：takeInvite 完整保留 petId 进 withPetIds；inbox journey.invite_accepted 也能当场触发 claimTakenInvite', async () => {
  const inviteAcceptId = '1122334455667788';
  const inviteInboxId = '8877665544332211';
  const nowRef = { cur: new Date('2026-12-16T04:00:00Z') };
  // 两个 world 共用同一台 mock Hub：w1 要干净地显式 takeInvite，w2 才验证
  // inbox 事件驱动的即时认领。启动时 rebuildPlan 也会 claimTakenInvite，
  // 因此用闸门隔离——w1/ww2 启动期间关，w2 调 probeStatus 前才开。
  let claimEnabled = false;

  const hub = await startMockHub({
    status: () => ({ pool: 3, list: [], mineTaken: 0 }),
    openInvites: () => [
      {
        id: inviteAcceptId,
        pet: '白露',
        from: 'suzhou',
        to: 'chengdu',
        meet: 'xian',
        days: 3,
        note: '一起看熊猫',
        pace: 1,
        mode: '高铁',
        near: true,
        at: '2026-12-16T02:00:00Z',
      },
    ],
    inboxSync: () => (claimEnabled ? {
      sourceExts: ['journey'],
      events: [
        {
          id: 42,
          sourceExt: 'journey',
          eventType: 'journey.invite_accepted',
          refId: inviteInboxId,
          payload: { inviteId: inviteInboxId, memberPetId: 'pet_inbox_55' },
          createdAt: '2026-12-16T03:55:00Z',
        },
      ],
      nextAfterId: 42,
    } : { sourceExts: ['journey'], events: [], nextAfterId: 0 }),
    mineInvites: () => (claimEnabled ? [
      {
        id: inviteInboxId,
        petId: 'pet_inbox_55',
        pet: '阿澈',
        from: 'xian',
        to: 'chengdu',
        meet: 'xian',
        days: 2,
        note: '收到箱子通知立刻认领',
        pace: 1,
        mode: '高铁',
        near: false,
        at: '2026-12-16T03:55:00Z',
      },
    ] : []),
    accept: () => ({
      status: 200,
      payload: {
        ok: true,
        data: {
          petId: 'pet_host_88',
          with: '白露',
          to: 'chengdu',
          meet: 'xian',
          days: 3,
          note: '一起看熊猫',
          pace: 1,
          mode: '高铁',
          at: '2026-12-16T02:00:00Z',
        },
      },
    }),
    partyStatus: () => ({
      status: 200,
      payload: {
        ok: true,
        data: {
          inviteId: inviteInboxId,
          inviteStatus: 'open',
          fromCity: 'xian',
          meetCity: 'xian',
          toCity: 'chengdu',
          days: 2,
          members: [],
          cards: [],
        },
      },
    }),
  });

  try {
    const dir1 = mkDir();
    const { world: w1, pushed: p1 } = seedWorld(dir1, {
      hereId: 'suzhou',
      homeId: 'lanzhou',
      pledge: null,
    }, { hubUrl: hub.url }, nowRef);
    await w1.start(makeHost(p1));
    try {
      const r = await w1.takeInvite(inviteAcceptId, true);
      assert.equal(r.isError, undefined, r.text);
      assert.ok(w1.st.pledge);
      assert.deepEqual(w1.st.pledge.withPetIds, ['pet_host_88'], 'takeInvite 必须完整保留 Hub 返回的 petId');
    } finally {
      w1.stop?.();
      rmSync(dir1, { recursive: true, force: true });
    }

    const dir2 = mkDir();
    const { world: w2, pushed: p2 } = seedWorld(dir2, {
      hereId: 'xian',
      homeId: 'lanzhou',
      pledge: null,
    }, { hubUrl: hub.url }, nowRef);
    await w2.start(makeHost(p2));
    try {
      // 启动期间关着闸门，确保下面的认领是由 probeStatus 消费 inbox 事件触发，
      // 而不是启动时的 rebuildPlan 提前认领。
      assert.equal(w2.st.pledge, null, '启动后尚未消费收件箱事件时不应提前认领');
      claimEnabled = true;
      w2.poolProbe = null;
      await w2.probeStatus(nowRef.cur);
      assert.ok(w2.st.pledge, '收到 journey.invite_accepted 收件箱事件时应立即认领');
      assert.equal(w2.st.pledge.inviteId, inviteInboxId);
      assert.deepEqual(w2.st.pledge.withPetIds, ['pet_inbox_55']);
      assert.ok(hub.logs.inboxAcks.some((a) => Array.isArray(a.eventIds) && a.eventIds.includes(42)), '收件箱事件消费后应 ack');
    } finally {
      w2.stop?.();
      rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    await hub.close();
  }
});
