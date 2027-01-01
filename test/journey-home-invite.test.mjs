/**
 * Item 358 (v3) —— 放开在家发旅游邀约与统一门禁收口全矩阵回归测试。
 *
 * 覆盖 R1–R4 与四条独立复审勘正：
 * 1. R1：七项统一前置门禁顺序与文案、轻量桩兼容、热搬家读写隔离。
 * 2. R2：双入口 × 双协议真实 JSON 线协议（"meet": "" / M.id / here.id）、
 *    在家填自家拒发（reason 非 why）、atHome 全分支透出、外地 M 全流程。
 * 3. R3：完整段数据、武夷山→台北无 mode 禁飞反例、首实际段方式校验与「长途汽车」→bus、
 *    途中搬家区分 currentHome 与 returnHome（tripHomeId）、五步校验顺序与 d / d+1 天数口径。
 * 4. R4：双协议 one.mode 回放、mine=1 前置守卫、老服资金门槛不烧 seen=1、Hub 补 ack 与混批、
 *    pendingDepart 防覆盖、Hub 取消/全员退队清卡与同拍禁随机兜底、搬家到终点/碰头城保护、
 *    随约定一次落盘 pets 与 persist()===false 回滚、claimedInvites 读档恢复、
 *    单卡换卡安全（requireAskId）与停留普通 depart 放行、按约 ID 隔离冷却、三档出门实测。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { socialMethods, invitePostBlockerCore, checkPledgeLegsCore, pledgeStopOf, buildTripLegs, resolveInviteModeId } = await import('../src/world-social.ts');
const { modeIdOf } = await import('../src/helpers.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { PartyLog } = await import('../src/party-log.ts');

function makeHost(events = []) {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      const env = { ...e, cursor: events.length + 1, blobs: [] };
      events.push(env);
      return env;
    },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
    modelFacts: { accepts: () => false },
  };
}

function seedState(dir, patch = {}) {
  const base = {
    ...initialState('lanzhou'),
    phase: 'home',
    hereId: 'lanzhou',
    homeId: 'lanzhou',
    tripHomeId: 'lanzhou',
    restingUntil: null,
    homeAt: null,
    ...patch,
  };
  const err = new StateStore(dir).save(base);
  assert.equal(err, null);
  return base;
}

function writeHubAuth(dir, baseUrl = 'https://hub.test', petId = 'pet_owner_1') {
  writeFileSync(join(dir, 'coopanion-hub-auth.json'), JSON.stringify({
    schema: 1,
    hubUrl: baseUrl,
    petId,
    token: 'tok_owner_1',
    displayName: '大肥鱼',
    updatedAt: '2026-12-20T04:00:00Z',
  }), 'utf8');
}

function writeLifeState(dir, patch = {}) {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    updatedAt: new Date('2026-12-20T04:00:00Z').toISOString(),
    ...patch,
  }), 'utf8');
}

function writeMeetId(dir, uid = '0123456789abcdef01234567') {
  writeFileSync(join(dir, 'meet-id.json'), JSON.stringify({ uid }), 'utf8');
}

async function bootWorld(dir, { cfgPatch = {}, statePatch = null, nowRef = { cur: new Date('2026-12-20T04:00:00Z') }, events = [], preSeedMeet = true, hubUrl = '', meetUrl = '' } = {}) {
  if (statePatch) seedState(dir, statePatch);
  if (preSeedMeet) {
    if (hubUrl) writeHubAuth(dir, hubUrl);
    if (meetUrl) writeMeetId(dir);
  }
  const world = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      homeCity: '兰州',
      meetUrl,
      hubUrl,
      moneyEnabled: false,
      askBeforeDepart: false,
      departMode: 'pet_decide',
      ...cfgPatch,
    },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date(nowRef.cur.getTime()),
  });
  const host = makeHost(events);
  await world.start(host);
  return { world, events, host, nowRef };
}

function jsonRes(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

function parseBody(init) {
  if (!init?.body) return null;
  return JSON.parse(String(init.body));
}

function toolOf(world, name) {
  const t = world.tools().find((x) => x.name === name);
  assert.ok(t, `missing tool ${name}`);
  return t;
}

test('R1: 七项统一前置门禁顺序、文案及双入口同口径拦截，且同城先于自家', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/status')) return jsonRes({ ok: true, pool: 3, mineTaken: 0, list: [] });
    if (u.includes('/invite')) return jsonRes({ ok: true, id: '1111111111111111' });
    return jsonRes({ ok: true });
  };
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r1-gates-'));
  try {
    const nowRef = { cur: new Date('2026-12-20T04:00:00Z') };
    const { world } = await bootWorld(dir, {
      meetUrl: 'https://sight.test',
      nowRef,
      statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' },
    });
    const checkBoth = async (re, label) => {
      const b = await world.inviteBoard();
      const r = await world.inviteSomeone('西安', 2, '');
      assert.match(b.canPost, re, `${label} board.canPost`);
      assert.equal(r.isError, true, `${label} inviteSomeone isError`);
      assert.match(r.text, re, `${label} inviteSomeone text`);
    };

    // 1. traveling
    world.st = { ...world.st, phase: 'traveling', returning: true, work: { cityId: 'lanzhou', gig: '端盘子', until: '2026-12-22T04:00:00Z', pay: 100 } };
    await checkBoth(/在路上/, 'traveling 优先');

    // 2. returning (called vs non-called)
    world.st = { ...world.st, phase: 'staying', hereId: 'xian', returning: true, returnReason: 'called' };
    await checkBoth(/往回走（他叫回来的）/, 'returning called');
    world.st = { ...world.st, returnReason: 'limit' };
    const rLimit = await world.inviteSomeone('成都', 2, '');
    assert.match(rLimit.text, /往回走，/);
    assert.doesNotMatch(rLimit.text, /他叫回来的/);

    // 3. work
    world.st = { ...world.st, returning: false, work: { cityId: 'xian', gig: '整理书店', until: '2026-12-22T04:00:00Z', pay: 120 } };
    await checkBoth(/打短工（整理书店），还有 2 天/, 'work');

    // 4. home && sickUntil
    world.st = { ...world.st, phase: 'home', hereId: 'lanzhou', work: null };
    writeLifeState(dir, { sickUntil: '2026-12-21T04:00:00Z', sickReason: '受凉发热' });
    await checkBoth(/生病静养（受凉发热）/, 'home sick');

    // 5. home && stillResting (no sick)
    writeLifeState(dir, { sickUntil: null, sickReason: '' });
    world.st = { ...world.st, restingUntil: '2026-12-22T04:00:00Z' };
    await checkBoth(/还在家歇着/, 'home resting');

    // 6. activePledge (does not clear pledge)
    world.st = {
      ...world.st,
      restingUntil: null,
      pledge: {
        cityId: 'xian', days: 2, withPet: '小满', withPets: ['小满'],
        inviteId: 'aaaaaaaaaaaaaaaa', acceptedAt: '2026-12-20T03:00:00Z', arrivedAt: null,
      },
    };
    await checkBoth(/已经答应过小满了（去西安）/, 'activePledge');
    assert.equal(world.st.pledge?.inviteId, 'aaaaaaaaaaaaaaaa', '门禁不得清除现有约定');

    // 7. 目的地为自家城（home 同城校验先于自家）
    world.st = { ...world.st, pledge: null };
    const rSame = await world.inviteSomeone('兰州', 2, '');
    assert.equal(rSame.isError, true);
    assert.match(rSame.text, /现在就在兰州/, '同城校验必须先于自家校验');

    // staying 时去当前家 hit 自家拦截
    world.st = { ...world.st, phase: 'staying', hereId: 'xian' };
    const rHome = await world.inviteSomeone('兰州', 2, '');
    assert.equal(rHome.isError, true);
    assert.match(rHome.text, /journey_return_home/);

    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R1: 轻量桩兼容性（home、外地 M、同约重放与更精简裁剪桩）', async () => {
  const origFetch = globalThis.fetch;
  const nowDate = new Date('2026-12-20T04:00:00Z');
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('mine=1')) {
      return jsonRes({
        ok: true,
        list: [{
          id: 'bbbbbbbbbbbbbbbb',
          pet: '小雪',
          petId: 'pet_x',
          to: 'chengdu',
          meet: 'xian',
          days: 2,
          note: '一起出发',
          mode: '火车',
        }],
      });
    }
    if (u.includes('/invite') && init?.method === 'POST') return jsonRes({ ok: true, id: 'bbbbbbbbbbbbbbbb' });
    return jsonRes({ ok: true });
  };
  try {
    const stub = {
      cfg: { meetUrl: 'https://sight.test', departMode: 'pet_decide' },
      st: {
        phase: 'home', hereId: 'lanzhou', returning: false, work: null,
        pledge: null, claimedInvites: [], pets: {},
      },
      log: { info() {}, warn() {} },
      partyLog: { add() {} },
      realNow: () => nowDate,
      worldNow: () => nowDate,
      meetOptions: () => ({ url: 'https://sight.test', uid: '0123456789abcdef01234567', pet: '大肥鱼' }),
      cityOrNull: (id) => cityById(id) ?? null,
      cityName: (id) => cityById(id)?.name ?? id,
      resolveHome: () => ({ city: cityById('lanzhou') }),
      speedNow: () => 1,
      isTight: () => false,
      noFly: () => false,
      affordMode: () => undefined,
      pledgeAffordable: () => ({ ok: true, need: 0, left: null, fare: 0, bed: 0, meals: 0, days: 1 }),
      persist() {}, // returns undefined (void stub)
      push: async () => {},
      activePledge: socialMethods.activePledge,
      nameOf: socialMethods.nameOf,
      whoOfPledge: socialMethods.whoOfPledge,
      inviteSomeone: socialMethods.inviteSomeone,
      claimTakenInvite: socialMethods.claimTakenInvite,
    };

    assert.equal(invitePostBlockerCore(stub, nowDate), '');
    const postRes = await stub.inviteSomeone('成都', 2, '走', '西安', '火车');
    assert.ok(!postRes.isError, postRes.text);

    // home 态带 M 首次认领 + 同约重放不抛错、不重复增记忆
    await stub.claimTakenInvite(stub.meetOptions(), nowDate);
    assert.equal(stub.st.pledge?.meetCityId, 'xian');
    assert.equal(stub.st.pledge?.meetArrivedAt, null);
    assert.equal(stub.st.pets['小雪']?.times, 1);
    assert.equal(stub.st.pets['小雪']?.warmth, 6);

    // 重放同约（清空 claimedInvites 模拟重启前丢标记）
    stub.st = { ...stub.st, claimedInvites: [] };
    await stub.claimTakenInvite(stub.meetOptions(), nowDate);
    assert.equal(stub.st.pets['小雪']?.times, 1, '同约重放不得重复记账');

    // 更精简裁剪桩（无 cityOrNull / partyLog / realNow）
    const tiny = {
      st: { phase: 'home', returning: false, work: null, pledge: null },
      resolveHome: () => ({ city: cityById('lanzhou') }),
    };
    assert.equal(invitePostBlockerCore(tiny, nowDate), '');
    assert.equal(pledgeStopOf({ cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null }), 'xian');
    assert.equal(pledgeStopOf({ cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: nowDate.toISOString() }), 'chengdu');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('R1: 热搬家读写隔离 —— invitePlan/inviteBoard 读新家零落盘/零 sync/零 mine=1，inviteSomeone 同步新家', async () => {
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, method: init?.method ?? 'GET', body: parseBody(init) });
    if (u.includes('/v1/journey/status')) return jsonRes({ ok: true, data: { pool: 5, mineTaken: 0, list: [] } });
    if (u.includes('/v1/journey/invites') && init?.method === 'POST') return jsonRes({ ok: true, data: { id: '2222222222222222' } });
    return jsonRes({ ok: true, data: {} });
  };
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r1-rw-'));
  try {
    const { world } = await bootWorld(dir, {
      hubUrl: 'https://hub.test',
      statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' },
    });
    let persistCount = 0;
    let hubSyncCount = 0;
    const origPersist = world.persist.bind(world);
    const origHubSync = world.syncHubJourneyProfile.bind(world);
    world.persist = () => { persistCount++; return origPersist(); };
    world.syncHubJourneyProfile = (force) => { hubSyncCount++; return origHubSync(force); };

    // 热改配置搬家到西安
    world.cfg.homeCity = '西安';
    calls.length = 0;

    const p = world.invitePlan('成都', '');
    assert.equal(p.here.id, 'xian');
    assert.equal(p.atHome, true);
    assert.equal(persistCount, 0, 'invitePlan 不得触发 persist');
    assert.equal(hubSyncCount, 0, 'invitePlan 不得触发 syncHubJourneyProfile');

    const b = await world.inviteBoard();
    assert.equal(b.here.id, 'xian');
    assert.equal(b.atHome, true);
    assert.equal(persistCount, 0, 'inviteBoard 不得触发 persist');
    assert.equal(hubSyncCount, 0, 'inviteBoard 不得触发 syncHubJourneyProfile');
    assert.equal(calls.some((c) => c.url.includes('mine=1')), false, 'inviteBoard 不得调 mine=1');

    // 写入口同步新家
    const r = await world.inviteSomeone('成都', 2, '从西安出发');
    assert.ok(!r.isError, r.text);
    assert.equal(world.st.homeId, 'xian');
    assert.equal(world.st.hereId, 'xian');
    assert.ok(persistCount >= 1, 'inviteSomeone 应触发 syncHomeCityIfChanged 落盘');
    const post = calls.find((c) => c.method === 'POST' && c.url.includes('/v1/journey/invites'));
    assert.equal(post.body.from, 'xian');

    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R2: 双入口 × 双协议真实 JSON 线协议（留空/显式终点/自家拒绝/外地 M 全链路/staying 留空）', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const proto of ['sight', 'hub']) {
      const dir = mkdtempSync(join(tmpdir(), `jr-358-r2-${proto}-`));
      const posts = [];
      let serverInvites = [];
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        const body = parseBody(init);
        if (init?.method === 'POST' && (u.endsWith('/invite') || u.endsWith('/v1/journey/invites'))) {
          const id = (posts.length + 1).toString(16).padStart(16, 'a');
          posts.push(body);
          serverInvites = [{ id, pet: '大肥鱼', from: body.from, to: body.to, days: body.days, note: body.note, meet: body.meet, pace: body.pace, mode: body.mode, at: '2026-12-20T04:00:00Z' }];
          return proto === 'hub' ? jsonRes({ ok: true, data: { id } }) : jsonRes({ ok: true, id });
        }
        if (u.includes('/status')) {
          return proto === 'hub'
            ? jsonRes({ ok: true, data: { pool: 4, mineTaken: 0, list: serverInvites } })
            : jsonRes({ ok: true, pool: 4, mineTaken: 0, list: serverInvites });
        }
        if (u.includes('mine=1')) {
          return proto === 'hub'
            ? jsonRes({ ok: true, data: { list: serverInvites } })
            : jsonRes({ ok: true, list: serverInvites });
        }
        if (u.includes('/invite?')) {
          return proto === 'hub'
            ? jsonRes({ ok: true, data: { list: serverInvites } })
            : jsonRes({ ok: true, list: serverInvites });
        }
        return proto === 'hub' ? jsonRes({ ok: true, data: {} }) : jsonRes({ ok: true });
      };

      try {
        const { world } = await bootWorld(dir, {
          ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
          statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' },
        });
        const inviteTool = toolOf(world, 'journey_invite');

        // 1. home 留空 meet：工具 + 面板均发 "meet": ""
        const tBlank = await inviteTool.handler({ to: '成都', days: 2, note: '工具直达' });
        assert.ok(!tBlank.isError, tBlank.text);
        assert.equal(posts.at(-1).meet, '', `${proto} 工具留空应发 ""`);

        const pBlank = await world.inviteFromPanel(['成都', '', 2, '面板直达', '']);
        assert.ok(pBlank.ok, pBlank.text);
        assert.equal(posts.at(-1).meet, '', `${proto} 面板留空应发 ""`);

        // 2. home 显式填终点 dest：等价直达 "meet": ""
        const pDest = await world.inviteFromPanel(['成都', '成都', 2, '终点直达', '']);
        assert.ok(pDest.ok, pDest.text);
        assert.equal(posts.at(-1).meet, '', `${proto} 显式终点应发 ""`);

        // 3. 预览层 invitePlan 返回 meet: null 与 atHome: true
        const planEmpty = world.invitePlan('', '');
        assert.equal(planEmpty.atHome, true);
        const planDest = world.invitePlan('成都', '成都');
        assert.equal(planDest.meet, null);
        assert.equal(planDest.atHome, true);
        assert.equal(planDest.legs.length, 1);

        // 4. home 显式填自家城：invitePlan 返回 reason（非 why），inviteSomeone 拒绝且零 POST
        const beforeCount = posts.length;
        const planHomeMeet = world.invitePlan('成都', '兰州');
        assert.equal(planHomeMeet.ok, false);
        assert.ok(planHomeMeet.reason && planHomeMeet.reason.includes('自家城'), `reason=${planHomeMeet.reason}`);
        assert.equal('why' in planHomeMeet, false, '严禁使用 why 字段');
        const toolHomeMeet = await inviteTool.handler({ to: '成都', meet: '兰州', days: 2 });
        assert.equal(toolHomeMeet.isError, true);
        assert.equal(posts.length, beforeCount, `${proto} 填自家城零 POST`);

        // 5. inviteBoard 全分支均带 atHome
        const bOk = await world.inviteBoard();
        assert.equal(bOk.ready, true);
        assert.equal(bOk.atHome, true);

        // 6. home 填外地 M=西安：线上发 "meet": "xian"
        const pM = await world.inviteFromPanel(['成都', '西安', 2, '西安汇合', '火车']);
        assert.ok(pM.ok, pM.text);
        assert.equal(posts.at(-1).meet, 'xian');

        // 7. staying 留空 meet：仍发 "meet": here.id
        world.st = { ...world.st, phase: 'staying', hereId: 'xian', homeId: 'lanzhou' };
        const tStay = await inviteTool.handler({ to: '拉萨', days: 2 });
        assert.ok(!tStay.isError, tStay.text);
        assert.equal(posts.at(-1).meet, 'xian', `${proto} staying 留空仍发 here.id`);
        const bStay = await world.inviteBoard();
        assert.equal(bStay.atHome, false);

        world.stop();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('R2: 在家指定外地碰头城 M 全流程 claim → depart → arrive(atMeet) → stayTick → moveOn(dest)', async () => {
  const origFetch = globalThis.fetch;
  let matePresent = false;
  const inviteId = 'cccccccccccccccc';
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('mine=1')) {
      return jsonRes({
        ok: true,
        list: [{ id: inviteId, pet: '小满', to: 'chengdu', meet: 'xian', days: 2, note: '西安见', mode: '火车' }],
      });
    }
    if (u.includes('/sight?')) {
      return jsonRes({
        ok: true,
        pool: 5,
        here: matePresent ? 2 : 1,
        list: matePresent ? [{ pet: '小满', doing: '等车' }] : [],
      });
    }
    return jsonRes({ ok: true, pool: 5, mineTaken: 1, list: [] });
  };
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r2-meetflow-'));
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') }; // 10:00 CST
    const { world } = await bootWorld(dir, {
      meetUrl: 'https://sight.test',
      cfgPatch: { departMode: 'auto' },
      nowRef,
      statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' },
    });
    // 过 2m 启动宽限
    world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;

    await world.claimTakenInvite(world.meetOptions(), nowRef.cur);
    assert.equal(world.st.pledge?.meetCityId, 'xian');
    assert.equal(world.st.pledge?.meetArrivedAt, null);
    assert.equal(world.st.pledge?.arrivedAt, null);

    await world.depart(nowRef.cur, false);
    assert.equal(world.st.phase, 'traveling');
    assert.equal(world.st.leg?.toId, 'xian');

    // 抵达西安（碰头城）
    const arriveAt = new Date(world.st.leg.arriveAt);
    nowRef.cur = new Date(arriveAt.getTime() + 60_000);
    await world.arrive(nowRef.cur, world.st.leg);
    assert.equal(world.st.phase, 'staying');
    assert.equal(world.st.hereId, 'xian');
    assert.ok(world.st.pledge?.meetArrivedAt, '到达碰头城应写 meetArrivedAt');
    assert.equal(world.st.pledge?.arrivedAt, null, '到达碰头城不应写 arrivedAt');

    // 无人不走（跳过当日决策时间到次日 09:00 CST）
    nowRef.cur = new Date(nowRef.cur.getTime() + 24 * 3_600_000);
    world.st = { ...world.st, decidedOn: null };
    matePresent = false;
    await world.stayTick(nowRef.cur);
    assert.equal(world.st.phase, 'staying', '同伴未到场不应出发去终点');

    // 同伴到场方走
    matePresent = true;
    world.st = { ...world.st, decidedOn: null };
    await world.stayTick(nowRef.cur);
    assert.equal(world.st.phase, 'traveling', '同伴到场后应动身去目的地');
    assert.equal(world.st.leg?.toId, 'chengdu');

    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R3: 完整段、武夷山→台北无 mode 禁飞反例、首实际段方式校验、长途汽车→bus、途中搬家回程', async () => {
  assert.equal(modeIdOf('长途汽车'), 'bus');
  assert.equal(resolveInviteModeId('长途汽车'), 'bus');
  assert.equal(resolveInviteModeId('bus'), 'bus');
  assert.equal(modeIdOf('开汽车'), 'car');

  const legsAlias = buildTripLegs(cityById('lanzhou'), cityById('luhuatang'), cityById('xian'), cityById('lanzhou'));
  assert.equal(legsAlias[0].to.id, 'luhuatang', '不得按 km>0 跳过异 ID 同坐标城芦花塘');
  assert.equal(legsAlias[0].km, 0);
  assert.equal(typeof legsAlias[0].crossBorder, 'boolean');

  const origFetch = globalThis.fetch;
  const posts = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (init?.method === 'POST' && u.includes('/invite')) {
      posts.push(parseBody(init));
      return jsonRes({ ok: true, id: '3333333333333333' });
    }
    return jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
  };
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r3-'));
  try {
    // 1. 武夷山→台北 2 天无 mode（budget=5000 短途档禁飞，无 Life 广播）→ 零发布拒发
    const { world } = await bootWorld(dir, {
      meetUrl: 'https://sight.test',
      cfgPatch: { homeCity: '武夷山', moneyEnabled: true, budget: 5000 },
      statePatch: { phase: 'home', hereId: 'wuyishan', homeId: 'wuyishan', tripHomeId: 'wuyishan', spent: 0, earned: 0 },
    });
    const rWuyi = await world.inviteSomeone('台北', 2, '看海');
    assert.equal(rWuyi.isError, true, '武夷山→台北短途禁飞无替代必须拒发');
    assert.match(rWuyi.text, /禁飞|不坐飞机|走不通/);
    assert.equal(posts.length, 0);

    // 有非飞机替代的短程路线（兰州→西安 2 天无 mode，budget=5000）放行，3 天放行，4 天拒发
    world.cfg.homeCity = '兰州';
    world.st = { ...world.st, hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' };
    const r2 = await world.inviteSomeone('西安', 2, '短途');
    assert.ok(!r2.isError, r2.text);
    const r3 = await world.inviteSomeone('西安', 3, '三天');
    assert.ok(!r3.isError, r3.text);
    const r4 = await world.inviteSomeone('西安', 4, '四天');
    assert.equal(r4.isError, true);

    // 显式方式按首实际段校验：苏州→西安→兰州，首段无飞机 → 丢弃飞机继续发约
    world.cfg.moneyEnabled = false;
    world.st = { ...world.st, phase: 'staying', hereId: 'suzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' };
    const rRev = await world.inviteFromPanel(['成都', '西安', 2, '反向', '飞机']);
    assert.ok(rRev.ok, rRev.text);
    assert.equal(posts.at(-1).mode, '', '首段无飞机时应丢弃方式继续发约');

    // 长途汽车精确落 bus（通过 panel 与工具均保留「长途汽车」）
    const rBus = await world.inviteFromPanel(['成都', '西安', 2, '大巴', '长途汽车']);
    assert.ok(rBus.ok, rBus.text);
    assert.equal(posts.at(-1).mode, '长途汽车');

    // 途中搬家：兰州出发、天水停留、家改北京、邀去西安 → 禁发判北京，回程腿用 tripHomeId=兰州
    world.cfg.homeCity = '北京';
    world.cfg.moneyEnabled = true;
    world.cfg.budget = 5000;
    world.st = { ...world.st, phase: 'staying', hereId: 'tianshui', homeId: 'beijing', tripHomeId: 'lanzhou', spent: 0, earned: 0 };
    const rToBj = await world.inviteSomeone('北京', 2, '');
    assert.equal(rToBj.isError, true);
    assert.match(rToBj.text, /journey_return_home/);
    const rToXa = await world.inviteSomeone('西安', 2, '去西安');
    assert.ok(!rToXa.isError, `回程按 tripHomeId 兰州估算应放行（而非北京 911km）：${rToXa.text}`);

    // checkPledgeLegsCore 无路仍报 /没路去/ 在 inviteSomeone 中优先
    world.cfg.moneyEnabled = false;
    world.st = { ...world.st, phase: 'staying', hereId: 'xian' };
    const rNoWay = await world.inviteSomeone('京都', 2, '', '西安');
    assert.equal(rNoWay.isError, true);
    assert.match(rNoWay.text, /没路去/);

    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R4 勘正 #4: 双协议 one.mode 回放 —— 预算 8000→5000（兰州→西安 2 天），显式飞机拒领且同拍不随机发车，留空放行', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const proto of ['sight', 'hub']) {
      for (const mode of ['飞机', '']) {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-r4-mode-${proto}-${mode ? 'fly' : 'empty'}-`));
        const inviteId = 'dddddddddddddddd';
        globalThis.fetch = async (url) => {
          const u = String(url);
          if (u.includes('/status')) {
            return proto === 'hub'
              ? jsonRes({ ok: true, data: { pool: 2, mineTaken: 1, list: [] } })
              : jsonRes({ ok: true, pool: 2, mineTaken: 1, list: [] });
          }
          if (u.includes('mine=1')) {
            const list = [{ id: inviteId, pet: '小云', petId: 'pet_yun', to: 'xian', days: 2, note: '', mode, at: '2026-12-20T02:00:00Z' }];
            return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
          }
          if (u.includes('party-status')) {
            return jsonRes({ ok: true, data: { inviteStatus: 'open', serverNow: '2026-12-20T02:00:00Z', members: [{ petId: 'pet_yun', displayName: '小云', partyStatus: 'joined', profile: null }] } });
          }
          return proto === 'hub' ? jsonRes({ ok: true, data: { events: [], nextAfterId: 0 } }) : jsonRes({ ok: true });
        };
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') }; // 10:00 CST
          const { world } = await bootWorld(dir, {
            ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
            cfgPatch: { moneyEnabled: true, budget: 5000, departMode: 'auto' },
            nowRef,
            statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0, earned: 0 },
          });
          world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
          await world.tick();

          if (mode === '飞机') {
            assert.equal(world.st.pledge, null, `${proto} one.mode=飞机 在 5000 短途档应拒领`);
            assert.equal(world.st.phase, 'home', `${proto} 拒领同拍不得随机发车`);
          } else {
            assert.equal(world.st.pledge?.inviteId, inviteId, `${proto} one.mode="" 有客车替代应认领`);
            assert.equal(world.st.phase, 'traveling', `${proto} auto 档放行后应发车`);
            assert.equal(world.st.leg?.toId, 'xian');
          }
          world.stop();
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('R4: mine=1 前置守卫、老服资金门槛不烧 seen=1、Hub 旧 ack 与混批、pendingDepart 与取消清卡禁随机', async () => {
  const origFetch = globalThis.fetch;
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r4-guard-'));
  try {
    let mineCalls = 0;
    let leaveCalls = 0;
    let acked = [];
    let mineList = [{ id: 'eeeeeeeeeeeeeeee', pet: '小北', petId: 'pet_b', to: 'xian', days: 2, note: '', mode: '' }];
    let cancelOnPartyStatus = false;

    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes('mine=1')) {
        mineCalls++;
        return jsonRes(u.includes('hub.test') ? { ok: true, data: { list: mineList } } : { ok: true, list: mineList });
      }
      if (u.includes('/invites/ack')) {
        acked.push(parseBody(init));
        return jsonRes({ ok: true, data: { ok: true } });
      }
      if (u.includes('/leave')) {
        leaveCalls++;
        return jsonRes({ ok: true, data: {} });
      }
      if (u.includes('party-status')) {
        if (cancelOnPartyStatus) {
          return jsonRes({ ok: true, data: { inviteStatus: 'cancelled', serverNow: '2026-12-20T02:00:00Z', members: [] } });
        }
        return jsonRes({ ok: true, data: { inviteStatus: 'open', serverNow: '2026-12-20T02:00:00Z', members: [{ petId: 'pet_b', displayName: '小北', partyStatus: 'joined', profile: null }] } });
      }
      if (u.includes('/status')) {
        return jsonRes(u.includes('hub.test')
          ? { ok: true, data: { pool: 2, mineTaken: 1, list: [] } }
          : { ok: true, pool: 2, mineTaken: 1, list: [] });
      }
      return jsonRes({ ok: true, data: { events: [], nextAfterId: 0 } });
    };

    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const { world } = await bootWorld(dir, {
      hubUrl: 'https://hub.test',
      cfgPatch: { departMode: 'auto' },
      nowRef,
      statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' },
    });
    world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;

    // 1. 各种阻塞在 probeStatus & rebuildPlan 均零 mine=1
    const states = [
      { phase: 'traveling', returning: false, work: null, pendingDepart: null, restingUntil: null },
      { phase: 'staying', hereId: 'xian', returning: true, work: null, pendingDepart: null, restingUntil: null },
      { phase: 'staying', hereId: 'xian', returning: false, work: { cityId: 'xian', gig: '打工', until: '2026-12-22T02:00:00Z', pay: 100 }, pendingDepart: null, restingUntil: null },
      { phase: 'home', hereId: 'lanzhou', returning: false, work: null, pendingDepart: { kind: 'depart', toId: 'chengdu', modeId: null, modeWord: null, afterMs: nowRef.cur.getTime() + 60_000, reason: '忙' }, restingUntil: null },
      { phase: 'home', hereId: 'lanzhou', returning: false, work: null, pendingDepart: null, restingUntil: '2026-12-22T02:00:00Z' },
    ];
    for (const s of states) {
      world.st = { ...world.st, ...s };
      world.poolProbe = null;
      await world.probeStatus(nowRef.cur);
      await world.rebuildPlan(nowRef.cur);
      await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
    }
    world.st = { ...world.st, phase: 'home', hereId: 'lanzhou', returning: false, work: null, pendingDepart: null, restingUntil: null };
    writeLifeState(dir, { sickUntil: '2026-12-22T02:00:00Z', sickReason: '感冒' });
    world.poolProbe = null;
    await world.probeStatus(nowRef.cur);
    assert.equal(mineCalls, 0, '前置守卫期间必须零 mine=1');
    assert.equal(leaveCalls, 0);
    writeLifeState(dir, { sickUntil: null, sickReason: '' });

    // 2. Hub 混批（旧已认领 A 补 ack，冲突新 B 不 ack 不 leave 不覆盖）
    world.st = {
      ...world.st,
      claimedInvites: ['1111111111111111'],
      pledge: {
        cityId: 'xian', days: 2, withPet: '旧友', withPets: ['旧友'], withPetIds: ['pet_old'],
        inviteId: '1111111111111111', acceptedAt: '2026-12-20T01:00:00Z', arrivedAt: null,
      },
    };
    mineList = [
      { id: '1111111111111111', pet: '旧友', petId: 'pet_old', to: 'xian', days: 2, note: '', mode: '' },
      { id: '2222222222222222', pet: '新客', petId: 'pet_new', to: 'chengdu', days: 2, note: '', mode: '' },
    ];
    acked = [];
    await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
    assert.equal(world.st.pledge?.inviteId, '1111111111111111', '不得覆盖旧约');
    assert.equal(leaveCalls, 0, '不得自动 /leave');
    assert.equal(acked.length, 1);
    assert.deepEqual(acked[0].pairs, [{ inviteId: '1111111111111111', memberPetId: 'pet_old' }], '只补 ack 旧 A，不 ack 冲突 B');

    // 3. Hub 取消：清约 + 清绑定卡 + 同拍禁随机兜底
    world.st = {
      ...world.st,
      pledge: {
        cityId: 'xian', days: 2, withPet: '旧友', withPets: ['旧友'], withPetIds: ['pet_old'],
        inviteId: '1111111111111111', acceptedAt: '2026-12-20T01:00:00Z', arrivedAt: null,
      },
      ask: {
        askId: 'ask-bound-1', kind: 'depart', cityId: 'xian', days: null, inviteId: null,
        withPet: null, note: null, askedAt: nowRef.cur.toISOString(),
        pledgeInviteId: '1111111111111111', originPhase: 'home', originCityId: 'lanzhou', requireAskId: false,
      },
      claimedInvites: ['1111111111111111'],
    };
    mineList = [];
    cancelOnPartyStatus = true;
    world.poolProbe = null;
    await world.tick();
    assert.equal(world.st.pledge, null, '取消后清约');
    assert.equal(world.st.ask, null, '取消后同步清绑定卡');
    assert.equal(world.st.phase, 'home', '同拍不得滑入随机发车');

    // 4. 老服 sight-cf 资金门槛前置不调 mine=1
    world.stop();
    const dirOld = mkdtempSync(join(tmpdir(), 'jr-358-r4-oldgate-'));
    try {
      mineCalls = 0;
      const { world: wOld } = await bootWorld(dirOld, {
        meetUrl: 'https://sight.test',
        nowRef,
        cfgPatch: { moneyEnabled: false },
        statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' },
      });
      const gateIso = nowRef.cur.toISOString();
      writeLifeState(dirOld, {
        schema: 2,
        updatedAt: gateIso,
        ledger: { cash: 6500, ownCash: 1500, allowanceCash: 5000, travelAllowance: 12000, currency: 'CNY' },
        travelGate: { minOwnCash: 2000, updatedAt: gateIso, updatedAtMs: nowRef.cur.getTime() },
      });
      await wOld.claimTakenInvite(wOld.meetOptions(), nowRef.cur);
      assert.equal(mineCalls, 0, '老服资金硬门槛未过不得拉 mine=1 烧 seen=1');
      wOld.stop();
    } finally {
      rmSync(dirOld, { recursive: true, force: true });
    }

    // 5. Hub 模式资金硬门槛阻断时，仍须先补 ack 已认领的旧 ID
    const dirHubGate = mkdtempSync(join(tmpdir(), 'jr-358-r4-hubgate-'));
    try {
      const gateIso = nowRef.cur.toISOString();
      acked = [];
      mineList = [
        { id: '1111111111111111', pet: '旧友', petId: 'pet_old', to: 'xian', days: 2, note: '', mode: '' },
        { id: '3333333333333333', pet: '新客', petId: 'pet_new', to: 'chengdu', days: 2, note: '', mode: '' },
      ];
      const { world: wHubGate } = await bootWorld(dirHubGate, {
        hubUrl: 'https://hub.test',
        nowRef,
        cfgPatch: { moneyEnabled: false },
        statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', claimedInvites: ['1111111111111111'] },
      });
      writeLifeState(dirHubGate, {
        schema: 2,
        updatedAt: gateIso,
        ledger: { cash: 6500, ownCash: 1500, allowanceCash: 5000, travelAllowance: 12000, currency: 'CNY' },
        travelGate: { minOwnCash: 2000, updatedAt: gateIso, updatedAtMs: nowRef.cur.getTime() },
      });
      await wHubGate.claimTakenInvite(await wHubGate.meetOptionsAsync(), nowRef.cur);
      assert.equal(wHubGate.st.pledge, null, '资金硬门槛未过不得认领新约');
      assert.equal(acked.length, 1, 'Hub 资金门槛不得跳过旧 ID 补 ack');
      assert.deepEqual(acked[0].pairs, [{ inviteId: '1111111111111111', memberPetId: 'pet_old' }]);
      wHubGate.stop();
    } finally {
      rmSync(dirHubGate, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R4 勘正 #3: 随约定一次落盘 pets + persist()===false 完整回滚 + 丢 ack 重放不重记 + claimedInvites 读档恢复', async () => {
  const origFetch = globalThis.fetch;
  let ackCount = 0;
  let mineList = [{ id: '9999999999999999', pet: '小岚', petId: 'pet_lan', to: 'xian', days: 2, note: '', mode: '' }];
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('mine=1')) return jsonRes({ ok: true, data: { list: mineList } });
    if (u.includes('/invites/ack')) { ackCount++; return jsonRes({ ok: true, data: {} }); }
    return jsonRes({ ok: true, data: {} });
  };
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r4-persist-'));
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const { world, events } = await bootWorld(dir, {
      hubUrl: 'https://hub.test',
      nowRef,
      statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' },
    });

    // 1. persist()===false 时回滚原状态与原 pets，零 ack、零 partyLog、零事件
    const origPersist = world.persist.bind(world);
    const hubMeet = await world.meetOptionsAsync();
    world.persist = () => false;
    await world.claimTakenInvite(hubMeet, nowRef.cur);
    assert.equal(world.st.pledge, null);
    assert.equal(world.st.pets['小岚'], undefined);
    assert.equal(ackCount, 0, '保存失败不得 ack');
    assert.equal(new PartyLog(dir).list().length, 0, '保存失败不得写 partyLog');
    assert.equal(events.length, 0, '保存失败不得推成功事件');

    // 2. 恢复正常 persist 后认领：立即重载验证 pets 与 claimedInvites 均已落盘
    world.persist = origPersist;
    await world.claimTakenInvite(hubMeet, nowRef.cur);
    const reloaded1 = new StateStore(dir).load('lanzhou').state;
    assert.equal(reloaded1.pets['小岚']?.times, 1);
    assert.equal(reloaded1.pets['小岚']?.warmth, 6);
    assert.ok(reloaded1.claimedInvites.includes('9999999999999999'), 'claimedInvites 必须读档恢复');
    const firstAcceptedAt = reloaded1.pledge.acceptedAt;
    const firstLogAt = new PartyLog(dir).list().find((x) => x.id === '9999999999999999').at;

    // 3. 增员 + 丢 ack 重放：新成员 +1/+6，旧成员不变，原 acceptedAt 与 partyLog.at 保留
    mineList = [
      { id: '9999999999999999', pet: '小岚', petId: 'pet_lan', to: 'xian', days: 2, note: '', mode: '' },
      { id: '9999999999999999', pet: '小青', petId: 'pet_qing', to: 'xian', days: 2, note: '', mode: '' },
    ];
    await world.claimTakenInvite(hubMeet, new Date('2026-12-20T05:00:00Z'));
    const reloaded2 = new StateStore(dir).load('lanzhou').state;
    assert.equal(reloaded2.pets['小岚']?.times, 1, '丢 ack 重放不得重复增加旧成员');
    assert.equal(reloaded2.pets['小青']?.times, 1, '新成员应立刻落盘 +1');
    assert.equal(reloaded2.pets['小青']?.warmth, 6, '新成员应立刻落盘 +6');
    assert.equal(reloaded2.pledge.acceptedAt, firstAcceptedAt, '增员不得重置 acceptedAt');
    assert.equal(new PartyLog(dir).list().find((x) => x.id === '9999999999999999').at, firstLogAt, '增员不得改写 partyLog.at');

    // 4. 重复重放不增长
    await world.claimTakenInvite(hubMeet, new Date('2026-12-20T06:00:00Z'));
    assert.equal(world.st.pets['小青']?.times, 1);

    // 5. claimedInvites 读档保留最近 20 条去重
    const many = Array.from({ length: 25 }, (_, i) => `id-${i}`);
    many.push('id-2'); // 把 id-2 挪到最新
    new StateStore(dir).save({ ...world.st, claimedInvites: many });
    const reloaded3 = new StateStore(dir).load('lanzhou').state;
    assert.equal(reloaded3.claimedInvites.length, 20);
    assert.equal(reloaded3.claimedInvites.at(-1), 'id-2');
    assert.equal(reloaded3.claimedInvites.filter((x) => x === 'id-2').length, 1);

    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R4 搬家冲突保护与接方在家 M===家在 POST /accept 前拒接', async () => {
  const origFetch = globalThis.fetch;
  let acceptPosts = 0;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/accept') || (init?.method === 'POST' && u.includes('/invite'))) {
      acceptPosts++;
      return jsonRes({ ok: true, with: '甲鱼', to: 'chengdu', days: 2, note: '' });
    }
    if (u.includes('/invite?')) {
      return jsonRes({ ok: true, list: [{ id: 'ffffffffffffffff', pet: '甲鱼', from: 'beijing', to: 'chengdu', meet: 'lanzhou', days: 2, note: '', pace: 1 }] });
    }
    return jsonRes({ ok: true, list: [{ id: 'ffffffffffffffff', pet: '甲鱼', to: 'lanzhou', meet: '', days: 2, note: '' }] });
  };
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r4-movehome-'));
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const { world, events } = await bootWorld(dir, {
      meetUrl: 'https://sight.test',
      cfgPatch: { departMode: 'auto' },
      nowRef,
      statePatch: { phase: 'home', hereId: 'xian', homeId: 'lanzhou', tripHomeId: 'lanzhou' },
    });
    // 发方搬家到终点兰州：零假到达、零零程票
    await world.claimTakenInvite(world.meetOptions(), nowRef.cur);
    assert.equal(world.st.pledge, null);
    assert.equal(world.st.phase, 'home');
    assert.ok(events.some((e) => e.senderKey?.startsWith('invite-taken-home-conflict-')));

    // 接方在家且碰头城 M === 接方家（lanzhou）：POST /accept 前直接拒接
    const takeRes = await world.takeInvite('ffffffffffffffff');
    assert.equal(takeRes.isError, true);
    assert.match(takeRes.text, /她家/);
    assert.equal(acceptPosts, 0, '严禁发 POST /accept');

    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R4 勘正 #1 & #2: 单卡换卡安全（requireAskId）、停留普通 depart 放行、过期清卡无冷却、按约 ID 隔离冷却', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r4-ask-'));
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') }; // 10:00 CST
    const { world } = await bootWorld(dir, {
      cfgPatch: { askBeforeDepart: true, departMode: 'ask_user' },
      nowRef,
      statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' },
    });
    const ui = world.webUi();

    // 1. 普通卡 A 被赴约卡 B 替换（同城 xian → xian 与异城均测）
    world.st = {
      ...world.st,
      ask: {
        askId: 'ask-old-A', kind: 'depart', cityId: 'xian', days: null, inviteId: null,
        withPet: null, note: null, askedAt: nowRef.cur.toISOString(),
        pledgeInviteId: null, originPhase: 'home', originCityId: 'lanzhou', requireAskId: false,
      },
      pledge: {
        cityId: 'xian', days: 2, withPet: '小满', withPets: ['小满'],
        inviteId: 'aaaa1111bbbb2222', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null,
      },
    };
    await world.tick();
    const snapB = await ui.invoke('now', 'snapshot', []);
    assert.ok(snapB.ask?.askId && snapB.ask.askId !== 'ask-old-A');
    assert.equal(snapB.ask.pledgeInviteId, 'aaaa1111bbbb2222');
    assert.equal(world.st.ask.requireAskId, true);

    // 单参 true/false 与旧 meta 一律无副作用拒绝
    const rSingleTrue = await ui.invoke('now', 'answerAsk', [true]);
    assert.ok(rSingleTrue.askError);
    assert.equal(world.st.ask.askId, snapB.ask.askId);
    assert.equal(world.st.phase, 'home');
    const rSingleFalse = await ui.invoke('now', 'answerAsk', [false]);
    assert.ok(rSingleFalse.askError);
    assert.equal(world.st.ask.askId, snapB.ask.askId);
    assert.equal(world.st.askNoAt, null);
    const rOldMeta = await ui.invoke('now', 'answerAsk', [true, { askId: 'ask-old-A', kind: 'depart', cityId: 'xian', pledgeInviteId: null }]);
    assert.ok(rOldMeta.askError);
    assert.equal(world.st.ask.askId, snapB.ask.askId);

    // 新 B 带完整标识拒绝 → 写 askNoInviteId = pledge.inviteId，重启后仍冷却
    await ui.invoke('now', 'answerAsk', [false, {
      askId: snapB.ask.askId, kind: snapB.ask.kind, cityId: snapB.ask.cityId, pledgeInviteId: snapB.ask.pledgeInviteId,
    }]);
    assert.equal(world.st.ask, null);
    assert.equal(world.st.askNoInviteId, 'aaaa1111bbbb2222');
    const reloadedAsk = new StateStore(dir).load('lanzhou').state;
    assert.equal(reloadedAsk.askNoInviteId, 'aaaa1111bbbb2222');
    await world.tick();
    assert.equal(world.st.ask, null, '拒 X 后冷却期内不得重问 X');

    // 2. 21h 过期同城卡清掉不写拒 X 冷却
    world.st = {
      ...world.st,
      askNoAt: null,
      askNoInviteId: null,
      ask: {
        askId: 'ask-exp', kind: 'accept', cityId: 'xian', days: 2, inviteId: 'other00000000000',
        withPet: '路人', note: null, askedAt: new Date(nowRef.cur.getTime() - 21 * 3_600_000).toISOString(),
        originPhase: 'home', originCityId: 'lanzhou',
      },
    };
    await world.tick();
    assert.equal(world.st.ask?.pledgeInviteId, 'aaaa1111bbbb2222', '过期卡应被清掉并弹出 X 新卡');
    assert.equal(world.st.askNoAt, null, '过期清卡绝不写拒 X 冷却');

    // 3. 未过期 accept 卡保留排队；拒旧 accept（晚于 X 成立）不挡 X
    const acceptAsk = {
      askId: 'ask-acc-old', kind: 'accept', cityId: 'chengdu', days: 2, inviteId: 'oldacc0000000001',
      withPet: '他约', note: null, askedAt: nowRef.cur.toISOString(),
      pledgeInviteId: null, originPhase: 'home', originCityId: 'lanzhou', requireAskId: false,
    };
    world.st = { ...world.st, ask: acceptAsk, askNoAt: null, askNoInviteId: null };
    await world.tick();
    assert.equal(world.st.ask?.askId, 'ask-acc-old', '有效 accept 卡必须保留排队');
    await ui.invoke('now', 'answerAsk', [false, { askId: 'ask-acc-old', kind: 'accept', cityId: 'chengdu', pledgeInviteId: null }]);
    assert.equal(world.st.askNoInviteId, 'oldacc0000000001');
    await world.tick();
    assert.equal(world.st.ask?.pledgeInviteId, 'aaaa1111bbbb2222', '拒旧 accept 不得冷却排队中的 X');

    // 4. 停留态普通 depart 卡经新版面板同意走原指定城、换城后失效
    world.stop();
    const dirStay = mkdtempSync(join(tmpdir(), 'jr-358-r4-stay-'));
    try {
      const { world: wStay } = await bootWorld(dirStay, {
        cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', waitMode: false },
        nowRef,
        statePatch: {
          phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou', tripHomeId: 'lanzhou',
          stayStartedAt: '2026-12-10T02:00:00Z', stayDateKey: '2026-12-20', pledge: null,
        },
      });
      await wStay.stayTick(nowRef.cur);
      const staySnap = await wStay.webUi().invoke('now', 'snapshot', []);
      assert.equal(staySnap.ask?.kind, 'depart');
      assert.equal(wStay.st.ask.originPhase, 'staying');
      assert.equal(wStay.st.ask.originCityId, 'chengdu');
      const targetId = staySnap.ask.cityId;

      // 模拟离城后旧回复失效（无副作用）
      wStay.st = { ...wStay.st, hereId: 'xian' };
      const badMove = await wStay.webUi().invoke('now', 'answerAsk', [true, {
        askId: staySnap.ask.askId, kind: staySnap.ask.kind, cityId: targetId, pledgeInviteId: null,
      }]);
      assert.ok(badMove.askError);
      assert.equal(wStay.st.phase, 'staying');
      assert.ok(wStay.st.ask, '失配不得删卡');

      // 回到原停留城后同意生效
      wStay.st = { ...wStay.st, hereId: 'chengdu' };
      await wStay.webUi().invoke('now', 'answerAsk', [true, {
        askId: staySnap.ask.askId, kind: staySnap.ask.kind, cityId: targetId, pledgeInviteId: null,
      }]);
      assert.equal(wStay.st.phase, 'traveling');
      assert.equal(wStay.st.leg?.toId, targetId);
      assert.equal(wStay.st.ask, null);
      wStay.stop();
    } finally {
      rmSync(dirStay, { recursive: true, force: true });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R4 三档出门: pet_decide 无 mode= 提醒与保约出发、auto 夜间暂缓后次日生成 leg', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('mine=1')) {
      return jsonRes({ ok: true, list: [{ id: '1234567890abcdef', pet: '小星', to: 'chengdu', meet: 'xian', days: 2, note: '', mode: '' }] });
    }
    return jsonRes({ ok: true, pool: 2, mineTaken: 1, list: [] });
  };
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r4-modes-'));
  try {
    // 1. pet_decide
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const { world, events } = await bootWorld(dir, {
      meetUrl: 'https://sight.test',
      cfgPatch: { departMode: 'pet_decide' },
      nowRef,
      statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' },
    });
    await world.claimTakenInvite(world.meetOptions(), nowRef.cur);
    const takenEv = events.find((e) => e.senderKey === 'invite-taken-1234567890abcdef');
    assert.ok(takenEv);
    assert.doesNotMatch(takenEv.text, /mode=/, 'pet_decide 推送严禁包含 mode= 示范');
    assert.doesNotMatch(takenEv.text, /主人/);

    // 跨当地自然日提醒无 mode=
    nowRef.cur = new Date('2026-12-21T02:00:00Z');
    await world.tick();
    const remEv = events.find((e) => e.senderKey?.startsWith('depart-reminder-'));
    assert.ok(remEv);
    assert.match(remEv.text, /journey_go_to\(city="西安"\)/);
    assert.doesNotMatch(remEv.text, /mode=/);
    assert.equal(world.st.phase, 'home', 'pet_decide 不得私自发车');

    // 带 mode 的 journey_go_to 仅改签不出发（验证为何提示中严禁示范 mode=）
    const goTool = toolOf(world, 'journey_go_to');
    const rebookRes = await goTool.handler({ city: '西安', mode: '火车' });
    assert.ok(!rebookRes.isError, rebookRes.text);
    assert.equal(world.st.phase, 'home', '带 mode 调用只记走法不发车');
    assert.equal(world.st.pledge?.modeId, 'train');

    // 无 mode journey_go_to 保约出发
    const goRes = await goTool.handler({ city: '西安' });
    assert.ok(!goRes.isError, goRes.text);
    assert.equal(world.st.phase, 'traveling');
    assert.equal(world.st.leg?.toId, 'xian');
    assert.equal(world.st.pledge?.inviteId, '1234567890abcdef', '无 mode 出发应保留约定');
    world.stop();

    // 2. auto 夜间暂缓后次日白天经 tick 真正生成 leg
    const dirAuto = mkdtempSync(join(tmpdir(), 'jr-358-r4-auto-'));
    try {
      const nightRef = { cur: new Date('2026-12-20T18:00:00Z') }; // 兰州次日 02:00
      const { world: wAuto } = await bootWorld(dirAuto, {
        meetUrl: 'https://sight.test',
        cfgPatch: { departMode: 'auto' },
        nowRef: nightRef,
        statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' },
      });
      wAuto.bootedAt = nightRef.cur.getTime() - 10 * 60_000;
      await wAuto.claimTakenInvite(wAuto.meetOptions(), nightRef.cur);
      await wAuto.tick();
      assert.equal(wAuto.st.phase, 'home', '夜间应暂缓');
      assert.equal(wAuto.st.pledge?.inviteId, '1234567890abcdef');

      nightRef.cur = new Date('2026-12-21T02:00:00Z'); // 10:00 CST
      await wAuto.tick();
      assert.equal(wAuto.st.phase, 'traveling', '条件解除后应由 tick 自动生成 leg');
      assert.equal(wAuto.st.leg?.toId, 'xian');
      wAuto.stop();
    } finally {
      rmSync(dirAuto, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R4: 读档恢复旧 Ask 缺失 askId 时一次性稳定补标并置 requireAskId=true', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-legacy-ask-'));
  try {
    const raw = {
      ...initialState('lanzhou'),
      ask: {
        kind: 'depart', cityId: 'xian', days: null, inviteId: null,
        withPet: null, note: null, askedAt: '2026-12-20T02:00:00Z',
      },
    };
    new StateStore(dir).save(raw);
    const a1 = new StateStore(dir).load('lanzhou').state.ask;
    const a2 = new StateStore(dir).load('lanzhou').state.ask;
    assert.ok(a1.askId && a1.askId.startsWith('ask-legacy-'));
    assert.equal(a1.askId, a2.askId, '重读快照不得反复换号');
    assert.equal(a1.requireAskId, true, '读档恢复卡必须置 requireAskId=true');
    assert.ok(readFileSync(join(dir, 'journey-state.json'), 'utf8').length > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
