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
import { mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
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

function writeHubAuth(dir, baseUrl = 'https://hub.test', petId = 'pet_owner_1', token = 'tok_owner_1', displayName = '大肥鱼') {
  writeFileSync(join(dir, 'coopanion-hub-auth.json'), JSON.stringify({
    schema: 1,
    hubUrl: baseUrl,
    petId,
    token,
    displayName,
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
  writeFileSync(join(dir, 'journey-meet-uid.txt'), `${uid}\n`, 'utf8');
}

async function bootWorld(dir, {
  cfgPatch = {}, statePatch = null, nowRef = { cur: new Date('2026-12-20T04:00:00Z') }, events = [],
  preSeedMeet = true, hubUrl = '', meetUrl = '',
  hubPetId = 'pet_owner_1', hubToken = 'tok_owner_1', meetUid = '0123456789abcdef01234567', botName = '大肥鱼',
} = {}) {
  if (statePatch) seedState(dir, statePatch);
  if (preSeedMeet) {
    if (hubUrl) writeHubAuth(dir, hubUrl, hubPetId, hubToken, botName);
    if (meetUrl) writeMeetId(dir, meetUid);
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
    botName,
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

// ==================== F10.2 · R2 真实全路径与反例矩阵 ====================

function makeGate() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

test('F10.2 双协议真实闭环: 发约捕获包→另一身份 list/accept→原身份 mine/claim→M 等伴换日重排与 2 人只到 1 人，及 board 无配置/500 atHome', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const proto of ['sight', 'hub']) {
      const dirOwner = mkdtempSync(join(tmpdir(), `jr-358-loop-own-${proto}-`));
      const dirPeer = mkdtempSync(join(tmpdir(), `jr-358-loop-peer-${proto}-`));
      const serverInvites = [];
      const takenQueue = [];
      let peerArrived = false;
      let partyCalls = 0;

      globalThis.fetch = async (url, init) => {
        const u = String(url);
        const body = parseBody(init);
        // 发约
        if (init?.method === 'POST' && (u.endsWith('/invite') || u.endsWith('/v1/journey/invites'))) {
          const id = `abc00000000000${serverInvites.length + 1}${proto === 'hub' ? 'b' : 'a'}`.slice(0, 16);
          const rec = {
            id,
            pet: '大肥鱼',
            petId: 'pet_owner_1',
            from: body.from,
            to: body.to,
            meet: body.meet,
            days: body.days,
            note: body.note ?? '',
            pace: body.pace ?? 1,
            mode: body.mode ?? '',
            at: '2026-12-20T02:00:00Z',
          };
          serverInvites.push(rec);
          return proto === 'hub' ? jsonRes({ ok: true, data: { id } }) : jsonRes({ ok: true, id });
        }
        // 接约
        if (init?.method === 'POST' && u.includes('/accept')) {
          const id = proto === 'hub'
            ? u.split('/v1/journey/invites/')[1].split('/accept')[0]
            : String(body?.id ?? '');
          const hit = serverInvites.find((x) => x.id === id);
          assert.ok(hit, `${proto} accept 目标应存在`);
          takenQueue.push({
            id: hit.id,
            pet: '同伴甲',
            petId: 'pet_peer_a',
            to: hit.to,
            meet: hit.meet,
            days: hit.days,
            note: hit.note,
            mode: hit.mode,
            at: '2026-12-20T02:05:00Z',
          });
          return proto === 'hub'
            ? jsonRes({ ok: true, data: { with: hit.pet, petId: hit.petId, to: hit.to, days: hit.days, note: hit.note, mode: hit.mode, meet: hit.meet } })
            : jsonRes({ ok: true, with: hit.pet, to: hit.to, days: hit.days, note: hit.note, mode: hit.mode, meet: hit.meet });
        }
        if (u.includes('mine=1')) {
          return proto === 'hub'
            ? jsonRes({ ok: true, data: { list: takenQueue } })
            : jsonRes({ ok: true, list: takenQueue });
        }
        if (u.includes('/invite?') || (u.includes('/v1/journey/invites?') && !u.includes('mine=1'))) {
          return proto === 'hub'
            ? jsonRes({ ok: true, data: { list: serverInvites } })
            : jsonRes({ ok: true, list: serverInvites });
        }
        if (u.includes('party-status')) {
          partyCalls++;
          const members = [
            {
              petId: 'pet_peer_a',
              displayName: '同伴甲',
              partyStatus: 'joined',
              profile: peerArrived ? { phase: 'staying', cityId: 'xian', returning: false, updatedAt: '2026-12-22T02:00:00Z' } : null,
            },
            {
              petId: 'pet_peer_b',
              displayName: '同伴乙',
              partyStatus: 'joined',
              profile: null,
            },
          ];
          return jsonRes({ ok: true, data: { inviteStatus: 'open', serverNow: '2026-12-22T02:00:00Z', members } });
        }
        if (u.includes('/sight?')) {
          return jsonRes({
            ok: true,
            pool: 2,
            here: peerArrived ? 2 : 1,
            list: peerArrived ? [{ pet: '同伴甲', doing: '等车' }] : [],
          });
        }
        if (u.includes('/status')) {
          return proto === 'hub'
            ? jsonRes({ ok: true, data: { pool: 2, mineTaken: takenQueue.length, list: serverInvites } })
            : jsonRes({ ok: true, pool: 2, mineTaken: takenQueue.length, list: serverInvites });
        }
        return proto === 'hub' ? jsonRes({ ok: true, data: {} }) : jsonRes({ ok: true });
      };

      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') }; // 10:00 CST
        const { world: owner } = await bootWorld(dirOwner, {
          ...(proto === 'hub'
            ? { hubUrl: 'https://hub.test', hubPetId: 'pet_owner_1', hubToken: 'tok_owner_1' }
            : { meetUrl: 'https://sight.test', meetUid: '0123456789abcdef01234567' }),
          cfgPatch: { departMode: 'auto' },
          nowRef,
          statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' },
        });
        owner.bootedAt = nowRef.cur.getTime() - 10 * 60_000;

        // 1. 原身份面板发约（经西安去成都）
        const postRes = await owner.inviteFromPanel(['成都', '西安', 2, '西安汇合', '火车']);
        assert.ok(postRes.ok, postRes.text);
        assert.equal(serverInvites.length, 1);
        assert.equal(serverInvites[0].meet, 'xian');

        // 2. 启动前即写入不同身份的第二身份 list & accept 真实消费该包
        const { world: peer } = await bootWorld(dirPeer, {
          ...(proto === 'hub'
            ? { hubUrl: 'https://hub.test', hubPetId: 'pet_peer_a', hubToken: 'tok_peer_a', botName: '同伴甲' }
            : { meetUrl: 'https://sight.test', meetUid: 'fedcba9876543210fedcba98', botName: '同伴甲' }),
          cfgPatch: { homeCity: '哈尔滨', departMode: 'auto' },
          nowRef,
          statePatch: { phase: 'staying', hereId: 'zhengzhou', homeId: 'haerbin', tripHomeId: 'haerbin' },
        });
        const ownerOpt = proto === 'hub' ? await owner.meetOptionsAsync() : owner.meetOptions();
        const peerOpt = proto === 'hub' ? await peer.meetOptionsAsync() : peer.meetOptions();
        assert.notEqual(ownerOpt.uid, peerOpt.uid, `${proto} 双端身份必须不同`);
        if (proto === 'hub') assert.notEqual(ownerOpt.token, peerOpt.token);
        const listRes = await peer.listNearbyInvites();
        assert.ok(!listRes.isError, listRes.text);
        assert.match(listRes.text, /西安/);
        const takeRes = await peer.takeInvite(serverInvites[0].id);
        assert.ok(!takeRes.isError, takeRes.text);
        assert.equal(peer.st.pledge?.inviteId, serverInvites[0].id);

        // 3. 原身份 mine & claim → 出发 → 抵达西安（无人）
        peerArrived = false;
        await owner.claimTakenInvite(proto === 'hub' ? await owner.meetOptionsAsync() : owner.meetOptions(), nowRef.cur);
        assert.equal(owner.st.pledge?.inviteId, serverInvites[0].id);
        await owner.depart(nowRef.cur, false);
        assert.equal(owner.st.leg?.toId, 'xian');
        nowRef.cur = new Date(Date.parse(owner.st.leg.arriveAt) + 60_000);
        await owner.arrive(nowRef.cur, owner.st.leg);
        assert.equal(owner.st.phase, 'staying');
        assert.equal(owner.st.hereId, 'xian');
        assert.ok(owner.st.pledge?.meetArrivedAt);

        // 4. 在碰头城无人等伴：第 1 拍完成换日重排，第 2 拍推决策，显式断言确有查空（到场人数 0）且零 moveOn
        nowRef.cur = new Date(nowRef.cur.getTime() + 24 * 3_600_000);
        const stayDayKeyBefore = owner.st.stayDateKey;
        const partyBeforeDay2 = partyCalls;
        let sightEmptyChecks = 0;
        const origMatesHere = owner.matesHere.bind(owner);
        owner.matesHere = async (...args) => {
          const res = await origMatesHere(...args);
          if (res.ok && res.names.length === 0) sightEmptyChecks++;
          return res;
        };
        let moveOnCount = 0;
        const origMoveOn = owner.moveOn.bind(owner);
        owner.moveOn = async (...args) => { moveOnCount++; return origMoveOn(...args); };
        await owner.stayTick(nowRef.cur);
        assert.notEqual(owner.st.stayDateKey, stayDayKeyBefore, `${proto} 应先完成换日重排`);
        await owner.stayTick(nowRef.cur);
        if (proto === 'hub') assert.ok(partyCalls > partyBeforeDay2, 'Hub 首日决策必须实际调 party-status 查空');
        else assert.ok(sightEmptyChecks >= 1, '老服首日决策必须实际查空（到场人数 === 0）');
        assert.equal(moveOnCount, 0, `${proto} 无人到场不得 moveOn`);
        assert.equal(owner.st.phase, 'staying');

        // 5. 次日两名同伴只到一人（同伴甲）：先换日重排再推决策，恰动身一次
        nowRef.cur = new Date(nowRef.cur.getTime() + 24 * 3_600_000);
        const stayDayKeyDay2 = owner.st.stayDateKey;
        owner.st = {
          ...owner.st,
          decidedOn: null,
          pledge: { ...owner.st.pledge, withPets: ['同伴甲', '同伴乙'], withPetIds: ['pet_peer_a', 'pet_peer_b'] },
        };
        peerArrived = true;
        await owner.stayTick(nowRef.cur);
        assert.notEqual(owner.st.stayDateKey, stayDayKeyDay2, `${proto} 次日应先换日`);
        await owner.stayTick(nowRef.cur);
        assert.equal(moveOnCount, 1, `${proto} 两同伴只到一人应恰动身一次`);
        assert.equal(owner.st.phase, 'traveling');
        assert.equal(owner.st.leg?.toId, 'chengdu');
        if (proto === 'hub') assert.ok(partyCalls >= 1);

        owner.stop();
        peer.stop();
      } finally {
        rmSync(dirOwner, { recursive: true, force: true });
        rmSync(dirPeer, { recursive: true, force: true });
      }
    }

    // board 无配置 & 500 均透出准确 atHome
    const dirNoCfg = mkdtempSync(join(tmpdir(), 'jr-358-board-nocfg-'));
    try {
      const { world } = await bootWorld(dirNoCfg, { statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' } });
      const bHome = await world.inviteBoard();
      assert.equal(bHome.ready, false);
      assert.equal(bHome.atHome, true);
      world.st = { ...world.st, phase: 'staying', hereId: 'xian' };
      const bStay = await world.inviteBoard();
      assert.equal(bStay.ready, false);
      assert.equal(bStay.atHome, false);
      world.stop();
    } finally {
      rmSync(dirNoCfg, { recursive: true, force: true });
    }
    const dir500 = mkdtempSync(join(tmpdir(), 'jr-358-board-500-'));
    globalThis.fetch = async () => jsonRes({ ok: false, error: 'boom' }, 500);
    try {
      const { world } = await bootWorld(dir500, {
        meetUrl: 'https://sight.test',
        statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' },
      });
      const bHome500 = await world.inviteBoard();
      assert.equal(bHome500.ready, false);
      assert.equal(bHome500.atHome, true);
      world.st = { ...world.st, phase: 'staying', hereId: 'xian' };
      const bStay500 = await world.inviteBoard();
      assert.equal(bStay500.ready, false);
      assert.equal(bStay500.atHome, false);
      world.stop();
    } finally {
      rmSync(dir500, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('F10.2 勘正 #4 真 8000→5000 降档回放: 真实面板发约抓包 → 双协议 mine 回放', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const proto of ['sight', 'hub']) {
      for (const initMode of ['飞机', '']) {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-replay-${proto}-${initMode ? 'fly' : 'blank'}-`));
        let captured = null;
        globalThis.fetch = async (url, init) => {
          const u = String(url);
          if (init?.method === 'POST' && (u.endsWith('/invite') || u.endsWith('/v1/journey/invites'))) {
            captured = parseBody(init);
            return proto === 'hub'
              ? jsonRes({ ok: true, data: { id: '1212121212121212' } })
              : jsonRes({ ok: true, id: '1212121212121212' });
          }
          if (u.includes('/status')) {
            return proto === 'hub'
              ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 1, list: [] } })
              : jsonRes({ ok: true, pool: 1, mineTaken: 1, list: [] });
          }
          if (u.includes('mine=1')) {
            assert.ok(captured, '应先通过真实面板捕获发约包');
            const row = {
              id: '1212121212121212', pet: '小云', petId: 'pet_yun',
              to: captured.to, days: captured.days, note: captured.note ?? '',
              meet: captured.meet ?? '', mode: captured.mode ?? '',
              at: '2026-12-20T02:00:00Z',
            };
            return proto === 'hub' ? jsonRes({ ok: true, data: { list: [row] } }) : jsonRes({ ok: true, list: [row] });
          }
          if (u.includes('party-status')) {
            return jsonRes({ ok: true, data: { inviteStatus: 'open', serverNow: '2026-12-20T02:00:00Z', members: [{ petId: 'pet_yun', displayName: '小云', partyStatus: 'joined', profile: null }] } });
          }
          return proto === 'hub' ? jsonRes({ ok: true, data: {} }) : jsonRes({ ok: true });
        };
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const { world } = await bootWorld(dir, {
            ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
            cfgPatch: { moneyEnabled: true, budget: 8000, departMode: 'auto' },
            nowRef,
            statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0, earned: 0 },
          });
          world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
          const postRes = await world.inviteFromPanel(['西安', '', 2, '周末走', initMode]);
          assert.ok(postRes.ok, postRes.text);
          assert.equal(captured.mode ?? '', initMode);

          // 降至 5000 短途档后回放原包，并记录 travelWillingCheck 实参及结果
          world.cfg.budget = 5000;
          const acceptWilling = [];
          const origWilling = world.travelWillingCheck.bind(world);
          world.travelWillingCheck = (input) => {
            const out = origWilling(input);
            acceptWilling.push({ input, out });
            return out;
          };
          world.poolProbe = null;
          await world.tick();

          if (initMode === '飞机') {
            assert.equal(world.st.pledge, null, `${proto} 降档后飞机原包应拒领`);
            assert.equal(world.st.ask, null, `${proto} 拒领同拍无卡`);
            assert.equal(world.st.phase, 'home', `${proto} 拒领同拍无票`);
            assert.equal(world.st.spent ?? 0, 0, `${proto} 拒领零扣款`);
            const hit = acceptWilling.find((x) => x.input.kind === 'accept');
            assert.ok(hit, `${proto} 应触发 kind=accept 意愿核查`);
            assert.equal(hit.input.modeId, 'plane');
            assert.equal(hit.out.code, 'NO_FLY', `${proto} 拒因必须为 NO_FLY`);
          } else {
            assert.equal(world.st.pledge?.inviteId, '1212121212121212');
            assert.equal(world.st.phase, 'traveling');
            assert.equal(world.st.leg?.toId, 'xian');
            assert.ok(typeof world.st.leg?.modeId === 'string' && world.st.leg.modeId.length > 0, `${proto} leg.modeId 必须非空`);
            assert.notEqual(world.st.leg.modeId, 'plane', `${proto} 留空在 5000 短途档不得坐飞机`);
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

test('F10.2 B3 & R3 补全: 停留邀苏州/宝鸡丢弃飞机保留 note、双向与跨国三段、d/d+1 1元边界、搬家冻结回程零额外腿', async () => {
  const origFetch = globalThis.fetch;
  const posts = [];
  let enableMine = false;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (init?.method === 'POST' && u.includes('/invite')) {
      posts.push(parseBody(init));
      return jsonRes({ ok: true, id: `b30000000000000${posts.length}` });
    }
    if (u.includes('mine=1')) {
      return jsonRes({
        ok: true,
        list: enableMine ? [{ id: 'c300000000000001', pet: '小河', petId: 'pet_he', to: 'lanzhou', days: 2, note: '', mode: '' }] : [],
      });
    }
    return jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
  };
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-b3-r3-'));
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const { world } = await bootWorld(dir, {
      meetUrl: 'https://sight.test',
      cfgPatch: { homeCity: '兰州', moneyEnabled: true, budget: 5000 },
      nowRef,
      statePatch: { phase: 'staying', hereId: 'xian', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0, earned: 0 },
    });
    const willingCalls = [];
    const origWilling = world.travelWillingCheck.bind(world);
    world.travelWillingCheck = (input) => { willingCalls.push(input); return origWilling(input); };

    // B3 / G7: 西安停留邀苏州（无飞机，关金钱也须正常调 travelWillingCheck 内部放行且无无效 modeId）
    world.cfg.moneyEnabled = false;
    const rSuzhou = await world.inviteFromPanel(['苏州', '', 2, '园林见', '飞机']);
    assert.ok(rSuzhou.ok, rSuzhou.text);
    assert.equal(posts.at(-1).mode, '');
    assert.equal(posts.at(-1).note, '园林见');
    assert.equal(willingCalls.at(-1)?.modeId, undefined, '失效飞机不得传 modeId');

    // 直调内部写 inviteSomeone 传入无效飞机（绕过面板预清），仍丢弃方式并保留正文
    const rSuzhouDirect = await world.inviteSomeone('苏州', 2, '直传保留', '', '飞机');
    assert.ok(!rSuzhouDirect.isError, rSuzhouDirect.text);
    assert.equal(posts.at(-1).mode, '');
    assert.equal(posts.at(-1).note, '直传保留');
    assert.equal(willingCalls.at(-1)?.modeId, undefined);

    world.cfg.moneyEnabled = true;
    world.cfg.budget = 5000;
    const rBaoji = await world.inviteFromPanel(['宝鸡', '', 2, '吃擀面皮', '飞机']);
    assert.ok(rBaoji.ok, `宝鸡不应误拒 NO_FLY: ${rBaoji.text}`);
    assert.equal(posts.at(-1).mode, '');
    assert.equal(posts.at(-1).note, '吃擀面皮');
    assert.equal(willingCalls.at(-1).modeId, undefined);

    // 双向 兰州→西安→苏州 与 note 分离
    world.cfg.moneyEnabled = false;
    world.st = { ...world.st, phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' };
    const rBid = await world.inviteFromPanel(['苏州', '西安', 2, '只写正文', '火车']);
    assert.ok(rBid.ok, rBid.text);
    assert.equal(posts.at(-1).meet, 'xian');
    assert.equal(posts.at(-1).mode, '火车');
    assert.equal(posts.at(-1).note, '只写正文');

    // 跨国三段：兰州→上海→东京→兰州，捕获实际传入 travelWillingCheck 的各段 km 与 crossBorder
    world.cfg.moneyEnabled = true;
    world.cfg.budget = 30000;
    await world.inviteFromPanel(['东京', '上海', 2, '跨国', '']);
    const capturedCross = willingCalls.at(-1).legs;
    assert.equal(capturedCross.length, 3);
    assert.deepEqual(capturedCross.map((l) => [l.from.id, l.to.id, l.crossBorder]), [
      ['lanzhou', 'shanghai', false],
      ['shanghai', 'tokyo', true],
      ['tokyo', 'lanzhou', true],
    ]);
    assert.ok(capturedCross.every((l) => Number.isFinite(l.km) && l.km > 1000));

    // d vs d+1 精确 1 元边界（纽约 10 天：d=10 过 far 档 >=12000 且需 14158，d+1=11 需 14403，卡 exactNeed-1 必撞 /撑不住/）
    world.cfg.moneyEnabled = true;
    world.cfg.budget = 30000;
    const sampleLegs = buildTripLegs(cityById('lanzhou'), null, cityById('newyork'), cityById('lanzhou'));
    const exactTrip = world.pledgeAffordable(sampleLegs, 11, cityById('newyork')); // d=10 -> d+1=11
    const exactNeed = exactTrip.need;
    world.cfg.budget = exactNeed - 1;
    const rShort1 = await world.inviteSomeone('纽约', 10, '差一元');
    assert.equal(rShort1.isError, true);
    assert.match(rShort1.text, /撑不住/);
    world.cfg.budget = exactNeed;
    const rExact = await world.inviteSomeone('纽约', 10, '刚刚好');
    assert.ok(!rExact.isError, `刚好等于 d+1 所需应放行: ${rExact.text}`);
    assert.equal(willingCalls.at(-1).days, 10, 'travelWillingCheck 必须传原天数 d=10');

    // 途中搬家冻结 tripHomeId=兰州：在天水停留、家改北京，认领回兰州约时回程腿为零额外腿
    world.cfg.homeCity = '北京';
    world.cfg.moneyEnabled = false;
    world.st = { ...world.st, phase: 'staying', hereId: 'tianshui', homeId: 'beijing', tripHomeId: 'lanzhou' };
    const frozenLegs = buildTripLegs(cityById('tianshui'), null, cityById('lanzhou'), cityById('lanzhou'));
    assert.equal(frozenLegs.length, 1, 'dest === frozen returnHome 时不得多出额外回程腿');
    enableMine = true;
    await world.claimTakenInvite(world.meetOptions(), nowRef.cur);
    assert.equal(world.st.pledge?.cityId, 'lanzhou', 'staying 认领回冻结旧家正常保留（家已迁北京）');

    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('F1: 推送等待期间 goTo 改道成都 —— auto 仅买一次成都票零随机票，ask_user 无无关普通卡', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('mine=1')) {
      return jsonRes({ ok: true, list: [{ id: 'f100000000000001', pet: '小夏', petId: 'pet_xia', to: 'xian', days: 2, note: '', mode: '' }] });
    }
    return jsonRes({ ok: true, pool: 1, mineTaken: 1, list: [] });
  };
  try {
    for (const dm of ['auto', 'ask_user']) {
      const dir = mkdtempSync(join(tmpdir(), `jr-358-f1-${dm}-`));
      const claimPushGate = makeGate();
      const yieldPushGate = makeGate();
      const claimEntered = makeGate();
      const yieldEntered = makeGate();
      const events = [];
      let departCalls = [];
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const world = new JourneyWorld({
          cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://sight.test', departMode: dm, moneyEnabled: false },
          dataDir: dir,
          botName: '大肥鱼',
          now: () => new Date(nowRef.cur.getTime()),
        });
        seedState(dir, { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' });
        await world.start({
          log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
          pushEvent: async (e) => {
            events.push(e);
            if (e.senderKey === 'invite-taken-f100000000000001') { claimEntered.resolve(); await claimPushGate.promise; }
            if (e.senderKey === 'pledge-yield-f100000000000001') { yieldEntered.resolve(); await yieldPushGate.promise; }
            return { ...e, cursor: events.length, blobs: [] };
          },
          pushDeferred() {},
          store: {},
          drainPendingEvents: async () => [],
          modelFacts: { accepts: () => false },
        });
        world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
        const origDepart = world.depart.bind(world);
        world.depart = async (...args) => { departCalls.push(args[2]?.to?.id ?? 'random'); return origDepart(...args); };

        const tickP = world.tick();
        await claimEntered.promise;
        // 用户在推送暂停期手动改道成都
        const goP = toolOf(world, 'journey_go_to').handler({ city: '成都' });
        await yieldEntered.promise;
        claimPushGate.resolve();
        yieldPushGate.resolve();
        await goP;
        await tickP;

        assert.equal(world.st.pledge, null);
        assert.equal(world.st.phase, 'traveling');
        assert.equal(world.st.leg?.toId, 'chengdu');
        assert.deepEqual(departCalls, ['chengdu'], `${dm} 只允许买一次成都票，严禁随机票`);
        if (dm === 'ask_user') {
          assert.equal(world.st.ask, null, 'ask_user 改道后不得残留无关普通卡');
        }
        world.stop();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('F2: 忙时批赴约落 pendingDepart，经 Hub 取消/全员退队/give_up 后重启忙完零票零花销；独立手排 Y 仍出发', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const reason of ['cancelled', 'bailed', 'give_up']) {
      const dir = mkdtempSync(join(tmpdir(), `jr-358-f2-${reason}-`));
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes('party-status')) {
          if (reason === 'cancelled') {
            return jsonRes({ ok: true, data: { inviteStatus: 'cancelled', serverNow: '2026-12-20T02:10:00Z', members: [] } });
          }
          if (reason === 'bailed') {
            return jsonRes({ ok: true, data: { inviteStatus: 'open', serverNow: '2026-12-20T02:10:00Z', members: [{ petId: 'pet_m', displayName: '小敏', partyStatus: 'left', profile: null }] } });
          }
        }
        if (u.includes('/status')) return jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } });
        return jsonRes({ ok: true, data: {} });
      };
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const busyUntil = nowRef.cur.getTime() + 10 * 60_000;
        writeLifeState(dir, { busyUntilMs: busyUntil, busyReason: '吃饭中' });
        const { world } = await bootWorld(dir, {
          hubUrl: 'https://hub.test',
          cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 },
          nowRef,
          statePatch: {
            phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0,
            pledge: {
              cityId: 'xian', days: 2, withPet: '小敏', withPets: ['小敏'], withPetIds: ['pet_m'],
              rememberedPetIds: ['pet_m'], inviteId: 'f200000000000001', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null,
            },
            ask: {
              askId: 'ask-f2-1', kind: 'depart', cityId: 'xian', days: null, inviteId: null,
              withPet: null, note: null, askedAt: nowRef.cur.toISOString(),
              pledgeInviteId: 'f200000000000001', originPhase: 'home', originCityId: 'lanzhou', requireAskId: true,
            },
          },
        });
        world.lifeBusyUntilMs = () => busyUntil;
        await world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-f2-1', kind: 'depart', cityId: 'xian', pledgeInviteId: 'f200000000000001' }]);
        assert.equal(world.st.pendingDepart?.pledgeInviteId, 'f200000000000001');
        assert.equal(world.st.pendingDepart?.originCityId, 'lanzhou');

        if (reason === 'give_up') {
          await toolOf(world, 'journey_give_up').handler({});
          assert.equal(world.st.pendingDepart, null);
        } else {
          await world.checkPartyStatus(world.st.pledge, nowRef.cur);
          assert.equal(world.st.pendingDepart, null);
        }
        world.stop();

        // 重启 + 忙完 → 零 X 票零随机票、花销不变
        nowRef.cur = new Date(busyUntil + 60_000);
        writeLifeState(dir, { busyUntilMs: 0, busyReason: '' });
        const { world: w2 } = await bootWorld(dir, {
          hubUrl: 'https://hub.test',
          cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 },
          nowRef,
        });
        w2.lifeBusyUntilMs = () => 0;
        await w2.tick();
        assert.equal(w2.st.phase, 'home', `${reason} 后不得发车`);
        assert.equal(w2.st.spent, 0, `${reason} 后花销必须不变`);
        w2.stop();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    // 独立手排无绑定 pendingDepart Y 在撤约 X 后仍照常出发
    const dirY = mkdtempSync(join(tmpdir(), 'jr-358-f2-manual-y-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dirY, {
        cfgPatch: { askBeforeDepart: true, departMode: 'ask_user' },
        nowRef,
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou',
          pledge: {
            cityId: 'xian', days: 2, withPet: '小敏', withPets: ['小敏'], inviteId: 'f200000000000002',
            acceptedAt: nowRef.cur.toISOString(), arrivedAt: null,
          },
          pendingDepart: {
            kind: 'depart', toId: 'chengdu', modeId: null, modeWord: null,
            afterMs: nowRef.cur.getTime() - 1000, reason: '手排',
          },
        },
      });
      await toolOf(world, 'journey_give_up').handler({});
      assert.equal(world.st.pendingDepart?.toId, 'chengdu', '无绑定手排 pendingDepart 不得被撤约误删');
      await world.tick();
      assert.equal(world.st.phase, 'traveling');
      assert.equal(world.st.leg?.toId, 'chengdu');
      world.stop();
    } finally {
      rmSync(dirY, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('F3: takeInvite 在 list / POST / push 等待点的五组竞态保护', async () => {
  const origFetch = globalThis.fetch;
  try {
    const cases = [
      { stage: 'list', kind: 'move-xian' },
      { stage: 'post', kind: 'move-xian' },
      { stage: 'post', kind: 'move-chengdu' },
      { stage: 'list', kind: 'claim-X-card-B' },
      { stage: 'post', kind: 'claim-X-card-B' },
      { stage: 'post', kind: 'pending-depart' },
      { stage: 'post', kind: 'already-traveling' },
      { stage: 'push', kind: 'give-up' },
    ];
    for (const tc of cases) {
      const dir = mkdtempSync(join(tmpdir(), `jr-358-f3-${tc.stage}-${tc.kind}-`));
      const entered = makeGate();
      const release = makeGate();
      let postCalls = 0;
      let leaveCalls = 0;
      const inviteId = 'f300000000000001';
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (u.includes('/leave')) { leaveCalls++; return jsonRes({ ok: true }); }
        if (u.includes('/accept') || (init?.method === 'POST' && u.includes('/invite'))) {
          postCalls++;
          if (tc.stage === 'post') { entered.resolve(); await release.promise; }
          return jsonRes({ ok: true, with: '甲鱼', to: 'chengdu', days: 2, note: '' });
        }
        if (u.includes('/invite?')) {
          if (tc.stage === 'list') { entered.resolve(); await release.promise; }
          return jsonRes({ ok: true, list: [{ id: inviteId, pet: '甲鱼', from: 'beijing', to: 'chengdu', meet: 'xian', days: 2, note: '', pace: 1 }] });
        }
        return jsonRes({ ok: true });
      };
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const events = [];
        const world = new JourneyWorld({
          cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://sight.test', departMode: 'auto', askBeforeDepart: false },
          dataDir: dir,
          botName: '大肥鱼',
          now: () => new Date(nowRef.cur.getTime()),
        });
        seedState(dir, { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' });
        await world.start({
          log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
          pushEvent: async (e) => {
            events.push(e);
            if (tc.stage === 'push' && e.senderKey === `invite-${inviteId}`) {
              entered.resolve();
              await release.promise;
            }
            return { ...e, cursor: events.length, blobs: [] };
          },
          pushDeferred() {},
          store: {},
          drainPendingEvents: async () => [],
          modelFacts: { accepts: () => false },
        });
        world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;

        const takeP = world.takeInvite(inviteId, true);
        await entered.promise;

        if (tc.kind === 'move-xian') {
          world.cfg.homeCity = '西安';
        } else if (tc.kind === 'move-chengdu') {
          world.cfg.homeCity = '成都';
        } else if (tc.kind === 'claim-X-card-B') {
          world.st = {
            ...world.st,
            pledge: { cityId: 'beijing', days: 2, withPet: 'X友', withPets: ['X友'], inviteId: 'xxxxxxxxxxxxxxxx', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
            ask: { askId: 'card-B', kind: 'depart', cityId: 'beijing', days: null, inviteId: null, withPet: null, note: null, askedAt: nowRef.cur.toISOString(), pledgeInviteId: 'xxxxxxxxxxxxxxxx', originPhase: 'home', originCityId: 'lanzhou', requireAskId: true },
          };
        } else if (tc.kind === 'pending-depart') {
          world.st = { ...world.st, pendingDepart: { kind: 'depart', toId: 'beijing', modeId: null, modeWord: null, afterMs: nowRef.cur.getTime() + 60_000, reason: '忙' } };
        } else if (tc.kind === 'already-traveling') {
          world.st = { ...world.st, phase: 'traveling', leg: { fromId: 'lanzhou', toId: 'chengdu', mode: 'train', km: 608, departAt: nowRef.cur.toISOString(), arriveAt: new Date(nowRef.cur.getTime() + 6 * 3_600_000).toISOString(), fare: 0, hours: 6 } };
        } else if (tc.kind === 'give-up') {
          await toolOf(world, 'journey_give_up').handler({});
        }
        release.resolve();
        const res = await takeP;

        assert.equal(leaveCalls, 0, `${tc.stage}/${tc.kind} 严禁自动 /leave`);
        if (tc.stage === 'list') {
          assert.equal(postCalls, 0, `${tc.stage}/${tc.kind} list 后失配必须零 POST`);
          assert.equal(res.isError, true);
        } else if (tc.stage === 'post') {
          assert.equal(res.isError, true, `${tc.stage}/${tc.kind} POST 返回冲突应报错`);
          assert.equal(world.st.pledge?.arrivedAt ?? null, null, 'home 态严禁写假到达');
          assert.equal(world.st.pledge?.meetArrivedAt ?? null, null, 'home 态严禁写假会合');
          if (tc.kind === 'claim-X-card-B') {
            assert.equal(world.st.pledge?.inviteId, 'xxxxxxxxxxxxxxxx');
            assert.equal(world.st.ask?.askId, 'card-B');
          }
          if (tc.kind === 'already-traveling') {
            assert.equal(world.st.leg?.toId, 'chengdu');
          } else {
            assert.equal(world.st.phase, 'home', `${tc.stage}/${tc.kind} 不得自动发车`);
          }
        } else if (tc.stage === 'push') {
          assert.equal(world.st.pledge, null);
          assert.equal(world.st.phase, 'home', 'push 期 give_up 后严禁回落随机发车');
        }
        world.stop();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('F4: 清空重建五条路径禁单参、单参搬家入目的地零 0km 票、新约推送期旧普通卡不抢跑、搬第三城自动重建新卡', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. 拒 A 隔拍建 B → 单参拒消费
    const dir1 = mkdtempSync(join(tmpdir(), 'jr-358-f4-1-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dir1, { cfgPatch: { askBeforeDepart: true, departMode: 'ask_user' }, nowRef, statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' } });
      await world.tick();
      const askA = world.st.ask;
      assert.equal(askA.requireAskId, false);
      await world.webUi().invoke('now', 'answerAsk', [false, { askId: askA.askId, kind: askA.kind, cityId: askA.cityId, pledgeInviteId: null }]);
      nowRef.cur = new Date(nowRef.cur.getTime() + 25 * 3_600_000);
      await world.tick();
      assert.equal(world.st.ask.requireAskId, true, '拒 A 后重建 B 必须置 requireAskId=true');
      const bad = await world.webUi().invoke('now', 'answerAsk', [true]);
      assert.ok(bad.askError);
      assert.equal(world.st.phase, 'home');
      world.stop();
    } finally { rmSync(dir1, { recursive: true, force: true }); }

    // 2. 连调两次 journey_accept 建卡
    const dir2 = mkdtempSync(join(tmpdir(), 'jr-358-f4-2-'));
    globalThis.fetch = async (url) => {
      if (String(url).includes('/invite?')) {
        return jsonRes({ ok: true, list: [
          { id: 'f4acc00000000001', pet: '甲', to: 'xian', days: 2, note: '', pace: 1 },
          { id: 'f4acc00000000002', pet: '乙', to: 'chengdu', days: 2, note: '', pace: 1 },
        ] });
      }
      return jsonRes({ ok: true });
    };
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dir2, { meetUrl: 'https://sight.test', cfgPatch: { askBeforeDepart: true, departMode: 'ask_user' }, nowRef, statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' } });
      await world.takeInvite('f4acc00000000001');
      assert.equal(world.st.askSeq, 1);
      await world.takeInvite('f4acc00000000002');
      assert.equal(world.st.askSeq, 2);
      assert.equal(world.st.ask.requireAskId, true, '第二次 accept 建卡必须 requireAskId=true');
      assert.ok((await world.webUi().invoke('now', 'answerAsk', [true])).askError);
      world.stop();
    } finally { rmSync(dir2, { recursive: true, force: true }); }

    // 3. 单参搬家入目的地零 0km 票 + 搬第三城自动重建新卡
    const dir3 = mkdtempSync(join(tmpdir(), 'jr-358-f4-3-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dir3, { cfgPatch: { askBeforeDepart: true, departMode: 'ask_user' }, nowRef, statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' } });
      world.st = {
        ...world.st,
        askSeq: 1,
        ask: {
          askId: 'ask-move-dest', kind: 'depart', cityId: 'xian', days: null, inviteId: null,
          withPet: null, note: null, askedAt: nowRef.cur.toISOString(),
          pledgeInviteId: null, originPhase: 'home', originCityId: 'lanzhou', requireAskId: false,
        },
      };
      world.cfg.homeCity = '西安';
      const rSame = await world.webUi().invoke('now', 'answerAsk', [true]);
      assert.ok(rSame.askError, '单参也不得跳过目的地===家检查');
      assert.equal(world.st.phase, 'home');
      assert.equal(world.st.leg, null);

      // 搬第三城成都后 tick 自动安全重建新卡（无冷却、requireAskId=true）
      world.cfg.homeCity = '成都';
      await world.tick();
      assert.ok(world.st.ask && world.st.ask.askId !== 'ask-move-dest');
      assert.equal(world.st.ask.originCityId, 'chengdu');
      assert.equal(world.st.ask.requireAskId, true);
      assert.equal(world.st.askNoAt, null);
      world.stop();
    } finally { rmSync(dir3, { recursive: true, force: true }); }

    // 4. 新约推送窗口旧普通卡完整 meta 不抢跑
    const dir4 = mkdtempSync(join(tmpdir(), 'jr-358-f4-4-'));
    const claimPushEntered = makeGate();
    const claimPushRelease = makeGate();
    globalThis.fetch = async (url) => {
      if (String(url).includes('mine=1')) {
        return jsonRes({ ok: true, list: [{ id: 'f400000000000009', pet: '小冬', petId: 'pet_d', to: 'chengdu', days: 2, note: '', mode: '' }] });
      }
      return jsonRes({ ok: true, pool: 1, mineTaken: 1, list: [] });
    };
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const world = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://sight.test', askBeforeDepart: true, departMode: 'ask_user' },
        dataDir: dir4,
        botName: '大肥鱼',
        now: () => new Date(nowRef.cur.getTime()),
      });
      seedState(dir4, {
        phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
        askSeq: 1,
        ask: {
          askId: 'ask-old-ord', kind: 'depart', cityId: 'xian', days: null, inviteId: null,
          withPet: null, note: null, askedAt: nowRef.cur.toISOString(),
          pledgeInviteId: null, originPhase: 'home', originCityId: 'lanzhou', requireAskId: false,
        },
      });
      await world.start({
        log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
        pushEvent: async (e) => {
          if (e.senderKey === 'invite-taken-f400000000000009') {
            claimPushEntered.resolve();
            await claimPushRelease.promise;
          }
          return { ...e, cursor: 1, blobs: [] };
        },
        pushDeferred() {},
        store: {},
        drainPendingEvents: async () => [],
        modelFacts: { accepts: () => false },
      });
      writeMeetId(dir4);
      const claimP = world.claimTakenInvite(world.meetOptions(), nowRef.cur);
      await claimPushEntered.promise;
      const raceRes = await world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-old-ord', kind: 'depart', cityId: 'xian', pledgeInviteId: null }]);
      assert.ok(raceRes.askError, '新约落盘同步清旧普通卡，推送期旧 meta 不得抢跑');
      assert.equal(world.st.phase, 'home');
      claimPushRelease.resolve();
      await claimP;
      world.stop();
    } finally { rmSync(dir4, { recursive: true, force: true }); }

    // 5. 撤 X 领 Y、过期卡夜清晨建、拒 X 重启满 24h 重建（三路均置 requireAskId=true）
    const dir5 = mkdtempSync(join(tmpdir(), 'jr-358-f4-5-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dir5, {
        cfgPatch: { askBeforeDepart: true, departMode: 'ask_user' },
        nowRef,
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
          pledge: { cityId: 'xian', days: 2, withPet: 'X', withPets: ['X'], inviteId: 'f4x0000000000001', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
        },
      });
      await world.tick();
      assert.equal(world.st.ask?.pledgeInviteId, 'f4x0000000000001');
      assert.equal(world.st.askSeq, 1);
      // 撤 X 领 Y
      await toolOf(world, 'journey_give_up').handler({});
      assert.equal(world.st.ask, null);
      world.st = { ...world.st, pledge: { cityId: 'chengdu', days: 2, withPet: 'Y', withPets: ['Y'], inviteId: 'f4y0000000000002', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null } };
      await world.tick();
      assert.equal(world.st.ask?.pledgeInviteId, 'f4y0000000000002');
      assert.equal(world.st.ask?.requireAskId, true);
      assert.ok((await world.webUi().invoke('now', 'answerAsk', [true])).askError);
      assert.ok((await world.webUi().invoke('now', 'answerAsk', [false])).askError);

      // 拒 X 重启满 24h 重建
      const yAsk = world.st.ask;
      await world.webUi().invoke('now', 'answerAsk', [false, { askId: yAsk.askId, kind: yAsk.kind, cityId: yAsk.cityId, pledgeInviteId: yAsk.pledgeInviteId }]);
      world.stop();
      nowRef.cur = new Date(nowRef.cur.getTime() + 24 * 3_600_000);
      const { world: wRe } = await bootWorld(dir5, { cfgPatch: { askBeforeDepart: true, departMode: 'ask_user' }, nowRef });
      await wRe.tick();
      assert.equal(wRe.st.ask?.pledgeInviteId, 'f4y0000000000002');
      assert.equal(wRe.st.ask?.requireAskId, true);
      assert.ok((await wRe.webUi().invoke('now', 'answerAsk', [true])).askError);

      // 过期卡在夜间被清除（无冷却）→ 次晨新建仍强制 requireAskId=true
      const night = new Date('2026-12-21T18:00:00Z'); // 兰州次日 02:00
      wRe.st = {
        ...wRe.st,
        ask: {
          ...wRe.st.ask,
          askId: 'ask-night-exp',
          askedAt: new Date(night.getTime() - 21 * 3_600_000).toISOString(),
        },
        askNoAt: null,
        askNoInviteId: null,
      };
      nowRef.cur = night;
      await wRe.tick();
      assert.equal(wRe.st.ask, null, '夜间过期卡应清掉');
      assert.equal(wRe.st.askNoAt, null, '不得写拒 Y 冷却');
      nowRef.cur = new Date('2026-12-22T02:00:00Z'); // 10:00 CST
      await wRe.tick();
      assert.ok(wRe.st.ask && wRe.st.ask.askId !== 'ask-night-exp');
      assert.equal(wRe.st.ask.requireAskId, true);
      assert.ok((await wRe.webUi().invoke('now', 'answerAsk', [true])).askError);
      wRe.stop();
    } finally { rmSync(dir5, { recursive: true, force: true }); }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('F5: party-status 先见乙后 mine 送乙（无重启/重启均 times=1, warmth=6）及真实 .tmp 写盘失败同拍不写回', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. party-status 先见乙（无重启 + 重启）
    for (const doReload of [false, true]) {
      const dir = mkdtempSync(join(tmpdir(), `jr-358-f5-mem-${doReload ? 're' : 'live'}-`));
      let mineList = [{ id: 'f500000000000001', pet: '甲', petId: 'pet_a', to: 'xian', days: 2, note: '', mode: '' }];
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes('mine=1')) return jsonRes({ ok: true, data: { list: mineList } });
        if (u.includes('party-status')) {
          return jsonRes({
            ok: true,
            data: {
              inviteStatus: 'open',
              serverNow: '2026-12-20T03:00:00Z',
              members: [
                { petId: 'pet_a', displayName: '甲', partyStatus: 'joined', profile: null },
                { petId: 'pet_b', displayName: '乙', partyStatus: 'joined', profile: null },
              ],
            },
          });
        }
        return jsonRes({ ok: true, data: {} });
      };
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const { world } = await bootWorld(dir, { hubUrl: 'https://hub.test', nowRef, statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' } });
        const hubMeet = await world.meetOptionsAsync();
        await world.claimTakenInvite(hubMeet, nowRef.cur);
        await world.checkPartyStatus(world.st.pledge, new Date('2026-12-20T03:00:00Z'));
        assert.ok(world.st.pledge.withPetIds.includes('pet_b'));
        assert.equal(world.st.pets['乙'], undefined, 'party-status 不应写入 metPet');

        let wCur = world;
        if (doReload) {
          world.stop();
          const booted = await bootWorld(dir, { hubUrl: 'https://hub.test', nowRef });
          wCur = booted.world;
        }
        mineList = [
          { id: 'f500000000000001', pet: '甲', petId: 'pet_a', to: 'xian', days: 2, note: '', mode: '' },
          { id: 'f500000000000001', pet: '乙', petId: 'pet_b', to: 'xian', days: 2, note: '', mode: '' },
        ];
        await wCur.claimTakenInvite(await wCur.meetOptionsAsync(), new Date('2026-12-20T04:00:00Z'));
        assert.equal(wCur.st.pets['甲']?.times, 1);
        assert.equal(wCur.st.pets['乙']?.times, 1, `doReload=${doReload} 乙必须计入记忆 times=1`);
        assert.equal(wCur.st.pets['乙']?.warmth, 6, `doReload=${doReload} 乙必须计入记忆 warmth=6`);
        wCur.stop();
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }

    // 2. 真实 journey-state.json.tmp 阻塞写盘失败 + 同拍 party-status 返回甲乙不写回
    const dirFail = mkdtempSync(join(tmpdir(), 'jr-358-f5-fail-'));
    let acks = 0;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/status')) return jsonRes({ ok: true, data: { pool: 1, mineTaken: 1, list: [] } });
      if (u.includes('mine=1')) {
        return jsonRes({
          ok: true,
          data: {
            list: [
              { id: 'f500000000000002', pet: '甲', petId: 'pet_a', to: 'xian', days: 2, note: '', mode: '' },
              { id: 'f500000000000002', pet: '乙', petId: 'pet_b', to: 'xian', days: 2, note: '', mode: '' },
            ],
          },
        });
      }
      if (u.includes('party-status')) {
        return jsonRes({
          ok: true,
          data: {
            inviteStatus: 'open',
            serverNow: '2026-12-20T03:00:00Z',
            members: [
              { petId: 'pet_a', displayName: '甲', partyStatus: 'joined', profile: null },
              { petId: 'pet_b', displayName: '乙', partyStatus: 'joined', profile: null },
            ],
          },
        });
      }
      if (u.includes('/invites/ack')) { acks++; return jsonRes({ ok: true, data: {} }); }
      return jsonRes({ ok: true, data: {} });
    };
    const tmpBlocker = join(dirFail, 'journey-state.json.tmp');
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world, events } = await bootWorld(dirFail, {
        hubUrl: 'https://hub.test',
        nowRef,
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
          claimedInvites: ['f500000000000002'],
          pledge: {
            cityId: 'xian', days: 2, withPet: '甲', withPets: ['甲'], withPetIds: ['pet_a'],
            rememberedPetIds: ['pet_a'], inviteId: 'f500000000000002',
            acceptedAt: nowRef.cur.toISOString(), arrivedAt: null,
          },
        },
      });
      mkdirSync(tmpBlocker);
      world.poolProbe = null;
      await world.probeStatus(nowRef.cur);
      assert.equal(world.st.pledge.withPetIds.includes('pet_b'), false, '写盘失败同拍 party-status 不得写回乙');
      assert.equal(world.st.pets['乙'], undefined);
      assert.equal(acks, 0, '写盘失败零 ack');
      assert.equal(events.some((e) => e.senderKey?.startsWith('pledge-joined-')), false, '零 pledge-joined');
      rmdirSync(tmpBlocker);
      world.stop();
    } finally {
      try { rmdirSync(tmpBlocker); } catch {}
      rmSync(dirFail, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('F6: 经 M 去成都后家迁成都（零卡零票有冲突事件）及拒 X 搬第三城重启守 24h 冷却', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/status')) return jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
    return jsonRes({ ok: true });
  };
  const dir1 = mkdtempSync(join(tmpdir(), 'jr-358-f6-dest-'));
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const { world, events } = await bootWorld(dir1, {
      cfgPatch: { homeCity: '兰州', askBeforeDepart: true, departMode: 'ask_user' },
      nowRef,
      statePatch: {
        phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
        pledge: {
          cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null,
          days: 2, withPet: '小满', withPets: ['小满'], inviteId: 'f600000000000001',
          acceptedAt: nowRef.cur.toISOString(), arrivedAt: null,
        },
      },
    });
    // 家迁入终点成都（虽下一站是西安，仍必须拦冲突！）
    world.cfg.homeCity = '成都';
    await world.tick();
    assert.equal(world.st.phase, 'home');
    assert.equal(world.st.ask, null);
    assert.equal(world.st.leg, null);
    assert.ok(events.some((e) => e.type === 'journey.pledge' && e.senderKey?.includes('pledge-home-conflict-f600000000000001-chengdu')));
    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir1, { recursive: true, force: true });
  }

  // F6 通知期 & 在场核查期迁家至终点成都：零卡零票有冲突事件
  const dir1b = mkdtempSync(join(tmpdir(), 'jr-358-f6-push-party-'));
  const pushEntered = makeGate();
  const pushRelease = makeGate();
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('mine=1')) {
      return jsonRes({ ok: true, data: { list: [{ id: 'f600000000000003', pet: '小夏', petId: 'pet_x', to: 'chengdu', meet: 'xian', days: 2, note: '', mode: '' }] } });
    }
    if (u.includes('party-status')) {
      return jsonRes({ ok: true, data: { inviteStatus: 'open', serverNow: '2026-12-20T02:00:00Z', members: [{ petId: 'pet_x', displayName: '小夏', partyStatus: 'joined', profile: null }] } });
    }
    if (u.includes('/status')) return jsonRes({ ok: true, data: { pool: 1, mineTaken: 1, list: [] } });
    return jsonRes({ ok: true, data: {} });
  };
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const events = [];
    const world = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', hubUrl: 'https://hub.test', departMode: 'auto' },
      dataDir: dir1b,
      botName: '大肥鱼',
      now: () => new Date(nowRef.cur.getTime()),
    });
    seedState(dir1b, { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' });
    writeHubAuth(dir1b, 'https://hub.test');
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => {
        events.push(e);
        if (e.senderKey === 'invite-taken-f600000000000003') {
          pushEntered.resolve();
          await pushRelease.promise;
        }
        return { ...e, cursor: events.length, blobs: [] };
      },
      pushDeferred() {},
      store: {},
      drainPendingEvents: async () => [],
      modelFacts: { accepts: () => false },
    });
    world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
    const tickP = world.tick();
    await pushEntered.promise;
    world.cfg.homeCity = '成都';
    pushRelease.resolve();
    await tickP;
    assert.equal(world.st.phase, 'home', '通知期迁入终点不得自动发车');
    assert.equal(world.st.ask, null);
    assert.ok(events.some((e) => e.type === 'journey.pledge' && e.senderKey?.includes('pledge-home-conflict-f600000000000003-chengdu')));
    // 下一拍在场核查期仍守冲突保护
    await world.tick();
    assert.equal(world.st.phase, 'home');
    assert.equal(world.st.ask, null);
    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir1b, { recursive: true, force: true });
  }

  // 拒 X 后搬第三城重启，仍守同约 24h 冷却
  const dir2 = mkdtempSync(join(tmpdir(), 'jr-358-f6-cool-'));
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const rejectedAt = nowRef.cur.toISOString();
    const { world: w2 } = await bootWorld(dir2, {
      cfgPatch: { homeCity: '成都', askBeforeDepart: true, departMode: 'ask_user' },
      nowRef,
      statePatch: {
        phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
        askSeq: 1,
        askNoAt: rejectedAt,
        askNoInviteId: 'f600000000000002',
        pledge: {
          cityId: 'xian', days: 2, withPet: '小满', withPets: ['小满'],
          inviteId: 'f600000000000002', acceptedAt: rejectedAt, arrivedAt: null,
        },
      },
    });
    assert.equal(w2.st.homeId, 'chengdu');
    assert.equal(w2.st.askNoInviteId, 'f600000000000002', '冷启动搬家不得误清同约冷却');
    assert.equal(w2.st.askNoAt, rejectedAt);
    await w2.tick();
    assert.equal(w2.st.ask, null, '24h 冷却期内不得重问 X');

    // 满 24h 后重新建卡，置 requireAskId=true
    nowRef.cur = new Date(nowRef.cur.getTime() + 24 * 3_600_000);
    await w2.tick();
    assert.equal(w2.st.ask?.pledgeInviteId, 'f600000000000002');
    assert.equal(w2.st.ask?.requireAskId, true);
    w2.stop();
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }
});

test('F10.2 #9 补漏: 跨时区 restDayLabel、仅挂 travelWillingCheck 裁剪桩、sick rebuildPlan、20h/24h 与 2m 启动宽限边界', async () => {
  const origFetch = globalThis.fetch;
  let mineCalls = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('mine=1')) mineCalls++;
    return jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
  };
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-n9-'));
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const { world } = await bootWorld(dir, {
      meetUrl: 'https://sight.test',
      cfgPatch: { homeCity: '兰州', restDays: 1, departMode: 'auto' },
      nowRef,
      statePatch: {
        phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
        homeAt: '2026-12-20T00:00:00Z', restingUntil: '2026-12-21T00:00:00Z',
      },
    });
    // 跨时区 restDayLabel：兰州 UTC+8 = 08:00，热切东京 UTC+9 = 09:00
    assert.equal(world.restDayLabel(), '12-21 08:00');
    world.cfg.homeCity = '东京';
    assert.equal(world.restDayLabel(), '12-21 09:00', 'home 态必须按最新 home 时区纯只读格式化');
    world.cfg.homeCity = '兰州';

    // invitePlan / inviteBoard 对 lifeTravelGateCheck & 真实 world.store.save 零写（加一次真实写对照）
    let gateCalls = 0;
    let storeSaves = 0;
    world.lifeTravelGateCheck = () => { gateCalls++; return { ok: true, reason: '' }; };
    const origSave = world.store.save.bind(world.store);
    world.store.save = (st) => { storeSaves++; return origSave(st); };
    world.cfg.homeCity = '西安';
    world.invitePlan('成都', '');
    await world.inviteBoard();
    assert.equal(gateCalls, 0, '读接口不得触发可能落盘的 lifeTravelGateCheck');
    assert.equal(storeSaves, 0, '读接口不得调真实 world.store.save');
    world.syncHomeCityIfChanged();
    assert.equal(storeSaves, 1, '对照：真实写入应触发 world.store.save 一次');
    world.cfg.homeCity = '兰州';

    // sick 期间 rebuildPlan 零 mine=1
    world.st = { ...world.st, homeAt: null, restingUntil: null };
    writeLifeState(dir, { sickUntil: '2026-12-22T02:00:00Z', sickReason: '发烧' });
    await world.rebuildPlan(nowRef.cur);
    assert.equal(mineCalls, 0, 'sick 期间 rebuildPlan 不得调 mine=1');
    writeLifeState(dir, { sickUntil: null, sickReason: '' });

    // 2m 启动宽限边界：119999ms 阻断，120000ms 放行
    world.bootedAt = nowRef.cur.getTime() - 119_999;
    await world.tick();
    assert.equal(world.st.phase, 'home', '119999ms 仍应受启动宽限保护');
    world.bootedAt = nowRef.cur.getTime() - 120_000;
    await world.tick();
    assert.equal(world.st.phase, 'traveling', '120000ms 恰好过启动宽限应出发');

    // 20h 过期边界
    world.st = {
      ...world.st,
      phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', leg: null,
      ask: {
        askId: 'ask-20h', kind: 'depart', cityId: 'xian', days: null, inviteId: null,
        withPet: null, note: null, askedAt: new Date(nowRef.cur.getTime() - (20 * 3_600_000 - 1)).toISOString(),
        pledgeInviteId: null, originPhase: 'home', originCityId: 'lanzhou', requireAskId: true,
      },
      askNoAt: null,
      askNoInviteId: null,
    };
    world.cfg.departMode = 'ask_user';
    world.cfg.askBeforeDepart = true;
    await world.askToDepart(nowRef.cur);
    assert.equal(world.st.ask?.askId, 'ask-20h', '20h-1ms 尚未过期');
    world.st = {
      ...world.st,
      ask: { ...world.st.ask, askedAt: new Date(nowRef.cur.getTime() - 20 * 3_600_000).toISOString() },
    };
    await world.askToDepart(nowRef.cur);
    assert.equal(world.st.ask, null, '恰好 20h 应按过期清理');

    // 24h 冷却边界（真推进注入时钟 nowRef，避免 askToDepart 重读 worldNow 看到旧时刻）
    const coolBase = new Date(nowRef.cur.getTime() + 48 * 3_600_000);
    nowRef.cur = new Date(coolBase.getTime());
    world.st = {
      ...world.st,
      ask: null,
      askNoAt: new Date(coolBase.getTime() - (24 * 3_600_000 - 1)).toISOString(),
      askNoInviteId: null,
    };
    await world.askToDepart(nowRef.cur);
    assert.equal(world.st.ask, null, '24h-1ms 仍在冷却中');
    nowRef.cur = new Date(coolBase.getTime() + 1);
    await world.askToDepart(nowRef.cur);
    assert.ok(world.st.ask, '恰好 24h 应允许重问');

    // away_depart 排队：新约落盘不得清除有效 away_depart；拒旧 accept 晚于 X 成立不冷却 X
    const lateNow = new Date(coolBase.getTime() + 3_600_000);
    nowRef.cur = new Date(lateNow.getTime());
    world.st = {
      ...world.st,
      phase: 'staying', hereId: 'xian', homeId: 'lanzhou', tripHomeId: 'lanzhou',
      ask: {
        askId: 'ask-away-q', kind: 'away_depart', cityId: 'chengdu', days: null, inviteId: null,
        withPet: null, note: null, askedAt: lateNow.toISOString(),
        pledgeInviteId: null, originPhase: 'staying', originCityId: 'xian', requireAskId: true,
      },
      pledge: { cityId: 'chengdu', days: 2, withPet: 'X', withPets: ['X'], inviteId: 'n900000000000001', acceptedAt: lateNow.toISOString(), arrivedAt: null },
      askNoAt: null,
      askNoInviteId: null,
    };
    await world.askToDepart(nowRef.cur);
    assert.equal(world.st.ask?.kind, 'away_depart', '有效 away_depart 不得被新赴约覆盖');

    // 拒旧 accept 严格晚于 X 成立 → 真推进 nowRef 断言 0 < askNoAt - acceptedAt < 24h
    nowRef.cur = new Date(lateNow.getTime() + 60_000);
    world.st = {
      ...world.st,
      phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
      ask: {
        askId: 'ask-acc-late', kind: 'accept', cityId: 'beijing', days: 2, inviteId: 'oldacc9999999999',
        withPet: '他约', note: null, askedAt: nowRef.cur.toISOString(),
        pledgeInviteId: null, originPhase: 'home', originCityId: 'lanzhou', requireAskId: true,
      },
    };
    await world.webUi().invoke('now', 'answerAsk', [false, { askId: 'ask-acc-late', kind: 'accept', cityId: 'beijing', pledgeInviteId: null }]);
    assert.equal(world.st.askNoInviteId, 'oldacc9999999999');
    const rejGap = Date.parse(world.st.askNoAt) - Date.parse(world.st.pledge.acceptedAt);
    assert.ok(rejGap > 0 && rejGap < 24 * 3_600_000, `必须严格晚于 X 且仍在冷却期内，实际 gap=${rejGap}`);
    nowRef.cur = new Date(lateNow.getTime() + 120_000);
    await world.askToDepart(nowRef.cur);
    assert.equal(world.st.ask?.pledgeInviteId, 'n900000000000001', '严格晚于 X 拒旧 accept 仍不得冷却 X');

    // 停留态普通 depart 卡：拒绝 + 阶段失配保护
    world.st = {
      ...world.st,
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou', tripHomeId: 'lanzhou',
      pledge: null, askNoAt: null, askNoInviteId: null,
      ask: {
        askId: 'ask-stay-rej', kind: 'depart', cityId: 'xian', days: null, inviteId: null,
        withPet: null, note: null, askedAt: lateNow.toISOString(),
        pledgeInviteId: null, originPhase: 'staying', originCityId: 'chengdu', requireAskId: true,
      },
    };
    world.st = { ...world.st, phase: 'home', hereId: 'lanzhou' };
    const phaseBad = await world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-stay-rej', kind: 'depart', cityId: 'xian', pledgeInviteId: null }]);
    assert.ok(phaseBad.askError, '阶段失配必须拒绝');
    world.st = { ...world.st, phase: 'staying', hereId: 'chengdu' };
    await world.webUi().invoke('now', 'answerAsk', [false, { askId: 'ask-stay-rej', kind: 'depart', cityId: 'xian', pledgeInviteId: null }]);
    assert.equal(world.st.ask, null);
    assert.ok(world.st.askNoAt);

    // 仅挂 travelWillingCheck（不挂 travelWillingLeft）的裁剪桩仍触发意愿拒发
    const strippedStub = {
      cfg: { meetUrl: 'https://sight.test' },
      st: { phase: 'home', hereId: 'lanzhou', returning: false, work: null, pledge: null },
      log: { info() {}, warn() {} },
      realNow: () => nowRef.cur,
      worldNow: () => nowRef.cur,
      meetOptions: () => ({ url: 'https://sight.test', uid: '0123456789abcdef01234567', pet: '鱼' }),
      cityOrNull: (id) => cityById(id) ?? null,
      cityName: (id) => cityById(id)?.name ?? id,
      resolveHome: () => ({ city: cityById('lanzhou') }),
      speedNow: () => 1,
      travelWillingCheck: () => ({ ok: false, tier: 'short', floor: 500, left: 200, need: 800, reason: '裁剪桩拒发' }),
      pledgeAffordable: () => ({ ok: true, need: 0, left: null, fare: 0, bed: 0, meals: 0, days: 1 }),
      inviteSomeone: socialMethods.inviteSomeone,
    };
    const rStrip = await strippedStub.inviteSomeone('西安', 2, '测');
    assert.equal(rStrip.isError, true);
    assert.match(rStrip.text, /裁剪桩拒发/);

    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

// ==================== R3 · G1–G8 独立复验阻塞全闭合回归 ====================

test('R3 G1/G2 (P1-P3): 双协议接约等待期独立新卡 B 独占、通知期新卡/拒卡零扣费、搬家/放弃冲突回执与 Fuzhou->Wuyishan 回程复核', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const proto of ['sight', 'hub']) {
      for (const stage of ['list', 'post']) {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-r3-p1-${proto}-${stage}-`));
        const entered = makeGate();
        const release = makeGate();
        let posts = 0;
        let leaves = 0;
        const idA = 'a100000000000001';
        const idB = 'b200000000000002';
        let listCalls = 0;
        globalThis.fetch = async (url, init) => {
          const u = String(url);
          if (u.includes('/leave')) { leaves++; return jsonRes(proto === 'hub' ? { ok: true, data: {} } : { ok: true }); }
          if (init?.method === 'POST' && u.includes('/accept')) {
            posts++;
            if (stage === 'post') { entered.resolve(); await release.promise; }
            return proto === 'hub'
              ? jsonRes({ ok: true, data: { with: '甲', petId: 'pet_a', to: 'chengdu', meet: 'xian', days: 2, note: '', mode: '' } })
              : jsonRes({ ok: true, with: '甲', to: 'chengdu', meet: 'xian', days: 2, note: '', mode: '' });
          }
          if (u.includes('/invite?') || (u.includes('/v1/journey/invites?') && !u.includes('mine=1'))) {
            listCalls++;
            if (stage === 'list' && listCalls === 2) { entered.resolve(); await release.promise; }
            const list = [
              { id: idA, pet: '甲', from: 'beijing', to: 'chengdu', meet: 'xian', days: 2, note: '', pace: 1 },
              { id: idB, pet: '乙', from: 'beijing', to: 'shanghai', meet: '', days: 2, note: '', pace: 1 },
            ];
            return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
          }
          return proto === 'hub' ? jsonRes({ ok: true, data: {} }) : jsonRes({ ok: true });
        };
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const events = [];
          const { world } = await bootWorld(dir, {
            ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
            cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 },
            nowRef, events,
            statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0 },
          });
          world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
          await toolOf(world, 'journey_accept').handler({ id: idA });
          const snapA = await world.webUi().invoke('now', 'snapshot', []);
          const approveP = world.webUi().invoke('now', 'answerAsk', [true, {
            askId: snapA.ask.askId, kind: 'accept', cityId: snapA.ask.cityId, pledgeInviteId: null,
          }]);
          await entered.promise;

          await toolOf(world, 'journey_accept').handler({ id: idB });
          const cardB = { ...world.st.ask };
          assert.equal(cardB.cityId, 'shanghai');
          assert.equal(world.st.pledge, null);

          release.resolve();
          const approveRes = await approveP;
          assert.equal(leaves, 0, `${proto}/${stage} 严禁自动 /leave`);
          assert.deepEqual(world.st.ask, cardB, `${proto}/${stage} 必须完整保留上海新卡 B`);
          assert.equal(world.st.phase, 'home');
          assert.equal(world.st.spent, 0);
          assert.equal(world.st.pledge, null);
          assert.equal(new StateStore(dir).load('lanzhou').state.ask?.askId, cardB.askId);
          if (stage === 'list') {
            assert.equal(posts, 0, `${proto} 查单冲突必须零 POST`);
          } else {
            assert.ok(approveRes.askError, `${proto} POST 冲突应返回 askError`);
            assert.equal(events.some((e) => e.text?.includes('实情是没成')), false, `${proto} POST 冲突严禁推矛盾的「实情是没成」`);
          }
          world.stop();
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }

      for (const mode of ['card-b-open', 'card-b-rejected', 'give-up', 'move-tianshui']) {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-r3-p23-${proto}-${mode}-`));
        const entered = makeGate();
        const release = makeGate();
        const idY = 'c300000000000003';
        globalThis.fetch = async (url, init) => {
          const u = String(url);
          if (u.includes('/leave')) return jsonRes(proto === 'hub' ? { ok: true, data: {} } : { ok: true });
          if (init?.method === 'POST' && u.includes('/accept')) {
            return proto === 'hub'
              ? jsonRes({ ok: true, data: { with: '甲', petId: 'pet_a', to: 'chengdu', meet: 'xian', days: 2, note: '', mode: '' } })
              : jsonRes({ ok: true, with: '甲', to: 'chengdu', meet: 'xian', days: 2, note: '', mode: '' });
          }
          if (u.includes('/invite?') || (u.includes('/v1/journey/invites?') && !u.includes('mine=1'))) {
            const list = [{ id: idY, pet: '甲', from: 'beijing', to: 'chengdu', meet: 'xian', days: 2, note: '', pace: 1 }];
            return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
          }
          return proto === 'hub' ? jsonRes({ ok: true, data: {} }) : jsonRes({ ok: true });
        };
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const events = [];
          const world = new JourneyWorld({
            cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000, ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }) },
            dataDir: dir, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
          });
          seedState(dir, { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0 });
          if (proto === 'hub') writeHubAuth(dir, 'https://hub.test'); else writeMeetId(dir);
          await world.start({
            log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
            pushEvent: async (e) => {
              events.push(e);
              if (e.senderKey === `invite-${idY}`) { entered.resolve(); await release.promise; }
              return { ...e, cursor: events.length, blobs: [] };
            },
            pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
          });
          world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
          await toolOf(world, 'journey_accept').handler({ id: idY });
          const snapY = await world.webUi().invoke('now', 'snapshot', []);
          const approveP = world.webUi().invoke('now', 'answerAsk', [true, {
            askId: snapY.ask.askId, kind: 'accept', cityId: snapY.ask.cityId, pledgeInviteId: null,
          }]);
          await entered.promise;

          let savedCardB = null;
          if (mode === 'card-b-open' || mode === 'card-b-rejected') {
            await world.tick();
            savedCardB = { ...world.st.ask };
            assert.equal(savedCardB.pledgeInviteId, idY);
            if (mode === 'card-b-rejected') {
              nowRef.cur = new Date(nowRef.cur.getTime() + 60_000);
              await world.webUi().invoke('now', 'answerAsk', [false, {
                askId: savedCardB.askId, kind: 'depart', cityId: savedCardB.cityId, pledgeInviteId: idY,
              }]);
              assert.equal(world.st.askNoInviteId, idY);
            }
          } else if (mode === 'give-up') {
            await toolOf(world, 'journey_give_up').handler({});
          } else if (mode === 'move-tianshui') {
            world.cfg.homeCity = '天水';
          }

          release.resolve();
          const res = await approveP;
          assert.ok(res.askError, `${proto}/${mode} 必须回冲突错误`);
          assert.equal(world.st.phase, 'home', `${proto}/${mode} 严禁发车`);
          assert.equal(world.st.spent, 0, `${proto}/${mode} 零扣费`);
          assert.equal(events.some((e) => e.text?.includes('实情是没成')), false, `${proto}/${mode} 不得报矛盾失败`);
          assert.equal(events.some((e) => e.senderKey?.startsWith('invite-accept-push-conflict-')), true);
          if (mode === 'card-b-open') assert.deepEqual(world.st.ask, savedCardB);
          if (mode === 'card-b-rejected') assert.equal(world.st.askNoInviteId, idY);
          if (mode === 'give-up') assert.equal(world.st.ask, null, '面板不得补拍无关普通卡');
          if (mode === 'move-tianshui') assert.equal(res.place.id, 'tianshui', '审批回包 place.id 必须同步新家');
          world.stop();
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }

      {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-r3-p3-wuyi-${proto}-`));
        const entered = makeGate();
        const release = makeGate();
        const idW = 'd400000000000004';
        globalThis.fetch = async (url, init) => {
          const u = String(url);
          if (init?.method === 'POST' && u.includes('/accept')) {
            return proto === 'hub'
              ? jsonRes({ ok: true, data: { with: '甲', petId: 'pet_a', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' } })
              : jsonRes({ ok: true, with: '甲', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' });
          }
          if (u.includes('/invite?') || (u.includes('/v1/journey/invites?') && !u.includes('mine=1'))) {
            const list = [{ id: idW, pet: '甲', from: 'beijing', to: 'taibei', meet: 'xiamen', days: 2, note: '', pace: 1 }];
            return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
          }
          return proto === 'hub' ? jsonRes({ ok: true, data: {} }) : jsonRes({ ok: true });
        };
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const world = new JourneyWorld({
            cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '福州', askBeforeDepart: false, departMode: 'auto', moneyEnabled: true, budget: 5000, ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }) },
            dataDir: dir, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
          });
          seedState(dir, { phase: 'home', hereId: 'fuzhou', homeId: 'fuzhou', tripHomeId: 'fuzhou', spent: 0 });
          if (proto === 'hub') writeHubAuth(dir, 'https://hub.test'); else writeMeetId(dir);
          await world.start({
            log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
            pushEvent: async (e) => {
              if (e.senderKey === `invite-${idW}`) { entered.resolve(); await release.promise; }
              return { ...e, cursor: 1, blobs: [] };
            },
            pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
          });
          const p = world.takeInvite(idW, true);
          await entered.promise;
          world.cfg.homeCity = '武夷山';
          release.resolve();
          const r = await p;
          assert.equal(r.isError, true);
          assert.equal(r.outcome, 'accepted_conflict');
          assert.equal(world.st.phase, 'home', `${proto} 迁武夷山不得购票`);
          assert.equal(world.st.spent, 0);
          world.stop();
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }
    }
  } finally { globalThis.fetch = origFetch; }
});

test('R3 G3 (P4-P5): 旧档无 askSeq 存量卡下界强制=1 换卡禁单参 + 无来源 accept/away 拒绝与安全清理不卡 X', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r3-g3-'));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('mine=1')) return jsonRes({ ok: true, list: [{ id: 'e500000000000005', pet: '小新', petId: 'pet_n', to: 'xian', days: 2, note: '', mode: '' }] });
    return jsonRes({ ok: true, pool: 1, mineTaken: 1, list: [] });
  };
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const legacyRaw = {
      ...initialState('lanzhou'),
      phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
      ask: {
        kind: 'depart', cityId: 'chengdu', days: null, inviteId: null,
        withPet: null, note: null, askedAt: nowRef.cur.toISOString(),
      },
    };
    delete legacyRaw.askSeq;
    writeFileSync(join(dir, 'journey-state.json'), JSON.stringify(legacyRaw), 'utf8');
    const loaded = new StateStore(dir).load('lanzhou').state;
    assert.equal(loaded.askSeq, 1, '旧档存在存量卡时 askSeq 下界必须为 1');

    const { world } = await bootWorld(dir, {
      meetUrl: 'https://sight.test', cfgPatch: { askBeforeDepart: true, departMode: 'ask_user' }, nowRef,
    });
    await world.claimTakenInvite(world.meetOptions(), nowRef.cur);
    assert.equal(world.st.ask, null);
    await world.tick();
    assert.ok(world.st.askSeq >= 2);
    assert.equal(world.st.ask?.requireAskId, true);
    assert.ok((await world.webUi().invoke('now', 'answerAsk', [true])).askError);
    assert.ok((await world.webUi().invoke('now', 'answerAsk', [false])).askError);
    assert.equal(world.st.phase, 'home');
    assert.equal(world.st.askNoAt, null);

    world.st = {
      ...world.st,
      ask: {
        askId: 'ask-nosrc-acc', kind: 'accept', cityId: 'beijing', days: 2, inviteId: 'f500000000000006',
        withPet: '路人', note: null, askedAt: nowRef.cur.toISOString(), requireAskId: true,
      },
      askNoAt: null, askNoInviteId: null,
    };
    assert.ok((await world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-nosrc-acc', kind: 'accept', cityId: 'beijing', pledgeInviteId: null }])).askError);
    assert.ok((await world.webUi().invoke('now', 'answerAsk', [false, { askId: 'ask-nosrc-acc', kind: 'accept', cityId: 'beijing', pledgeInviteId: null }])).askError);
    assert.equal(world.st.askNoAt, null, '无来源卡拒绝不得写冷却');
    await world.tick();
    assert.equal(world.st.ask?.kind, 'depart', '无来源失效 accept 卡必须被安全清理并让 X 弹出新卡');
    assert.equal(world.st.ask?.pledgeInviteId, 'e500000000000005');
    assert.equal(world.st.ask?.requireAskId, true);

    world.st = {
      ...world.st,
      phase: 'staying', hereId: 'xian', homeId: 'lanzhou',
      announceDepartOn: '2026-12-19', announceCityId: 'chengdu',
      ask: {
        askId: 'ask-nosrc-away', kind: 'away_depart', cityId: 'chengdu', days: null, inviteId: null,
        withPet: null, note: null, askedAt: nowRef.cur.toISOString(), requireAskId: true,
      },
    };
    assert.ok((await world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-nosrc-away', kind: 'away_depart', cityId: 'chengdu', pledgeInviteId: null }])).askError);
    assert.ok((await world.webUi().invoke('now', 'answerAsk', [false, { askId: 'ask-nosrc-away', kind: 'away_depart', cityId: 'chengdu', pledgeInviteId: null }])).askError);
    assert.equal(world.st.askNoAt, null);
    await world.requestAwayDepartConfirm(nowRef.cur);
    assert.equal(world.st.ask?.kind, 'away_depart');
    assert.notEqual(world.st.ask?.askId, 'ask-nosrc-away');
    assert.equal(world.st.ask?.originPhase, 'staying');
    assert.equal(world.st.ask?.originCityId, 'xian');
    assert.equal(world.st.ask?.requireAskId, true);
    world.stop();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R3 G4 (P8-P10): 保约 goTo 冲突拦截、迁入终点/M 清三处失效卡、20:59:59->21:00:01 与兰州20:30->东京21:30 夜间窗', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r3-g4-'));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const { world } = await bootWorld(dir, {
      cfgPatch: { homeCity: '兰州', departMode: 'pet_decide', moneyEnabled: true, budget: 8000 },
      nowRef,
      statePatch: {
        phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0,
        pledge: {
          cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null,
          days: 2, withPet: '小满', withPets: ['小满'], inviteId: 'f6a0000000000001',
          acceptedAt: nowRef.cur.toISOString(), arrivedAt: null,
        },
      },
    });
    world.cfg.homeCity = '成都';
    await world.tick();
    const goRes = await toolOf(world, 'journey_go_to').handler({ city: '西安' });
    assert.equal(goRes.isError, true, '迁入终点后保约 goTo(M) 必须拦截');
    assert.equal(world.st.phase, 'home');
    assert.equal(world.st.spent, 0);
    assert.equal(world.st.pledge?.inviteId, 'f6a0000000000001', '必须保留约定');

    world.stop();
    const dirP9 = mkdtempSync(join(tmpdir(), 'jr-358-r3-p9-'));
    const askEntered = makeGate();
    const askRelease = makeGate();
    try {
      const p9Now = { cur: new Date('2026-12-20T02:00:00Z') };
      const wP9 = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', askBeforeDepart: true, departMode: 'ask_user' },
        dataDir: dirP9, botName: '大肥鱼', now: () => new Date(p9Now.cur.getTime()),
      });
      seedState(dirP9, {
        phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
        pledge: { cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null, days: 2, withPet: '小满', withPets: ['小满'], inviteId: 'f6b0000000000002', acceptedAt: p9Now.cur.toISOString(), arrivedAt: null },
      });
      await wP9.start({
        log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
        pushEvent: async (e) => {
          if (e.type === 'journey.ask') { askEntered.resolve(); await askRelease.promise; }
          return { ...e, cursor: 1, blobs: [] };
        },
        pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
      });
      const tp = wP9.tick();
      await askEntered.promise;
      wP9.cfg.homeCity = '成都';
      askRelease.resolve();
      await tp;
      assert.equal(wP9.st.ask, null, '内存失效绑定卡必清');
      assert.equal((await wP9.webUi().invoke('now', 'snapshot', [])).ask, null, '面板失效绑定卡必清');
      assert.equal(new StateStore(dirP9).load('chengdu').state.ask, null, '磁盘失效绑定卡必清');
      assert.equal(wP9.st.phase, 'home');
      wP9.stop();
    } finally { rmSync(dirP9, { recursive: true, force: true }); }

    const dirP10 = mkdtempSync(join(tmpdir(), 'jr-358-r3-p10-'));
    try {
      const p10Now = { cur: new Date('2026-12-20T12:59:59Z') };
      const { world: wP10 } = await bootWorld(dirP10, {
        // 预算拉到 50000（far 档），避免从东京随机挑跨境城被 8000 档位挡住而导致次日 07:00 对照偶现抖动。
        cfgPatch: { homeCity: '兰州', departMode: 'auto', moneyEnabled: true, budget: 50000 },
        nowRef: p10Now,
        statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0 },
      });
      wP10.bootedAt = p10Now.cur.getTime() - 10 * 60_000;
      const origRefresh = wP10.refreshHomeWeather.bind(wP10);
      wP10.refreshHomeWeather = async (n) => { p10Now.cur = new Date('2026-12-20T13:00:01Z'); return origRefresh(n); };
      await wP10.tick();
      assert.equal(wP10.st.phase, 'home', '跨 21:00:01 严禁发车');
      assert.equal(wP10.st.spent, 0);

      p10Now.cur = new Date('2026-12-20T12:30:00Z');
      wP10.refreshHomeWeather = async () => { wP10.cfg.homeCity = '东京'; };
      await wP10.tick();
      assert.equal(wP10.st.phase, 'home', '迁入已入夜东京（21:30）严禁发车');
      assert.equal(wP10.st.spent, 0);

      p10Now.cur = new Date('2026-12-20T22:00:00Z');
      wP10.refreshHomeWeather = async () => {};
      await wP10.tick();
      assert.equal(wP10.st.phase, 'traveling', '次日东京 07:00 放行');
      wP10.stop();
    } finally { rmSync(dirP10, { recursive: true, force: true }); }
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R3 G5 (P6-P7) & G7: 首次同批同昵称按 ID 记账、旧档缺 rememberedPetIds 迁移、独立 travelWillingCheck 守卫与带 X 忙完恢复', async () => {
  const origFetch = globalThis.fetch;
  try {
    const dirP6 = mkdtempSync(join(tmpdir(), 'jr-358-r3-p6-'));
    globalThis.fetch = async (url) => {
      if (String(url).includes('mine=1')) {
        return jsonRes({ ok: true, data: { list: [
          { id: 'f700000000000001', pet: '同名', petId: 'pet_dup_1', to: 'xian', days: 2, note: '', mode: '' },
          { id: 'f700000000000001', pet: '同名', petId: 'pet_dup_2', to: 'xian', days: 2, note: '', mode: '' },
        ] } });
      }
      return jsonRes({ ok: true, data: {} });
    };
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dirP6, { hubUrl: 'https://hub.test', nowRef, statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' } });
      await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
      assert.equal(world.st.pets['同名']?.times, 2, '首次同批两名同昵称不同 ID 必须记 2 次');
      assert.equal(world.st.pets['同名']?.warmth, 12, '首次同批两名同昵称不同 ID 必须记 12 点');
      await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
      assert.equal(world.st.pets['同名']?.times, 2);
      world.stop();
    } finally { rmSync(dirP6, { recursive: true, force: true }); }

    const dirP7 = mkdtempSync(join(tmpdir(), 'jr-358-r3-p7-'));
    let mineP7 = [{ id: 'f700000000000002', pet: '乙', petId: 'pet_b', to: 'xian', days: 2, note: '', mode: '' }];
    globalThis.fetch = async (url) => {
      if (String(url).includes('mine=1')) return jsonRes({ ok: true, data: { list: mineP7 } });
      return jsonRes({ ok: true, data: {} });
    };
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const rawLegacy = {
        ...initialState('lanzhou'),
        phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
        pets: { '甲': { times: 1, warmth: 6, firstMet: '2026-12-20', lastMet: '2026-12-20' } },
        pledge: {
          cityId: 'xian', days: 2, withPet: '甲', withPets: ['甲', '乙'], withPetIds: ['pet_a', 'pet_b'],
          inviteId: 'f700000000000002', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null,
        },
      };
      writeFileSync(join(dirP7, 'journey-state.json'), JSON.stringify(rawLegacy), 'utf8');
      const { world: w1 } = await bootWorld(dirP7, { hubUrl: 'https://hub.test', nowRef });
      assert.deepEqual(w1.st.pledge.rememberedPetIds, ['pet_a'], '迁移只能把既有记忆印证的甲放入账本，不得含纯在场的乙');
      await w1.claimTakenInvite(await w1.meetOptionsAsync(), nowRef.cur);
      assert.equal(w1.st.pets['甲']?.times, 1);
      assert.equal(w1.st.pets['乙']?.times, 1, '乙必须首次记账 1/6');
      assert.equal(w1.st.pets['乙']?.warmth, 6);
      w1.stop();

      mineP7 = [{ id: 'f700000000000002', pet: '甲', petId: 'pet_a', to: 'xian', days: 2, note: '', mode: '' }];
      const { world: w2 } = await bootWorld(dirP7, { hubUrl: 'https://hub.test', nowRef });
      await w2.claimTakenInvite(await w2.meetOptionsAsync(), nowRef.cur);
      assert.equal(w2.st.pets['甲']?.times, 1, '重放甲严禁重复计次');
      assert.equal(w2.st.pets['甲']?.warmth, 6);
      w2.stop();
    } finally { rmSync(dirP7, { recursive: true, force: true }); }

    // G7: 三种 travelWillingLeft 形状（无 / null / 5000）裁剪桩在发约与认领均执行 travelWillingCheck
    globalThis.fetch = async (url) => {
      if (String(url).includes('mine=1')) {
        return jsonRes({ ok: true, list: [{ id: 'f700000000000003', pet: '小兰', petId: 'pet_l', to: 'xian', days: 2, note: '', mode: '' }] });
      }
      return jsonRes({ ok: true, id: 'f700000000000003' });
    };
    for (const leftMode of ['absent', 'null', 'number']) {
      let checkCalls = 0;
      const stub = {
        cfg: { meetUrl: 'https://sight.test' },
        st: { phase: 'home', hereId: 'lanzhou', returning: false, work: null, pledge: null, claimedInvites: [], pets: {} },
        log: { info() {}, warn() {} },
        realNow: () => new Date('2026-12-20T02:00:00Z'),
        worldNow: () => new Date('2026-12-20T02:00:00Z'),
        meetOptions: () => ({ url: 'https://sight.test', uid: '0123456789abcdef01234567', pet: '鱼' }),
        cityOrNull: (id) => cityById(id) ?? null,
        cityName: (id) => cityById(id)?.name ?? id,
        resolveHome: () => ({ city: cityById('lanzhou') }),
        speedNow: () => 1,
        push: async () => {},
        travelWillingCheck: () => { checkCalls++; return { ok: false, tier: 'short', floor: 500, left: 200, need: 800, reason: '独立拒绝' }; },
        pledgeAffordable: () => ({ ok: true, need: 0, left: null, fare: 0, bed: 0, meals: 0, days: 1 }),
        inviteSomeone: socialMethods.inviteSomeone,
        claimTakenInvite: socialMethods.claimTakenInvite,
        ...(leftMode === 'null' ? { travelWillingLeft: () => null } : {}),
        ...(leftMode === 'number' ? { travelWillingLeft: () => 5000 } : {}),
      };
      const ri = await stub.inviteSomeone('西安', 2, '测');
      assert.equal(ri.isError, true, `${leftMode} 发约必须被拒绝`);
      await stub.claimTakenInvite(stub.meetOptions(), stub.worldNow());
      assert.equal(stub.st.pledge, null, `${leftMode} 认领必须被拒绝`);
      assert.equal(checkCalls, 2, `${leftMode} 发约与认领必须各调用一次 travelWillingCheck`);
    }

    // 带真实有效 X 的 lifeBusy 解除后由 auto tick 生成指定 leg
    const dirBusy = mkdtempSync(join(tmpdir(), 'jr-358-r3-busy-x-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const busyUntil = nowRef.cur.getTime() + 5 * 60_000;
      const { world } = await bootWorld(dirBusy, {
        cfgPatch: { departMode: 'auto' }, nowRef,
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
          pledge: { cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null, days: 2, withPet: '小满', withPets: ['小满'], inviteId: 'f700000000000004', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
        },
      });
      world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
      world.lifeBusyUntilMs = () => busyUntil;
      await world.tick();
      assert.equal(world.st.phase, 'home', '忙碌中不得发车');
      assert.equal(world.st.ask, null);
      nowRef.cur = new Date(busyUntil + 1000);
      await world.tick();
      assert.equal(world.st.phase, 'traveling', '忙完后 auto tick 必须按 X 发车');
      assert.equal(world.st.leg?.toId, 'xian');
      world.stop();
    } finally { rmSync(dirBusy, { recursive: true, force: true }); }
  } finally { globalThis.fetch = origFetch; }
});

// ==================== R3b · 补齐 6 项 G8 仓内必测回归 ====================

test('R3b-1 (T2): 错身份 403 拒绝负例 + 双协议×双入口×直达(留空/显式终点)抓包往返断言双方约与下一站', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const proto of ['sight', 'hub']) {
      for (const entry of ['tool', 'panel']) {
        for (const meetMode of ['blank', 'explicit-dest']) {
          const dirOwner = mkdtempSync(join(tmpdir(), `jr-358-r3b1-o-${proto}-${entry}-${meetMode}-`));
          const dirPeer = mkdtempSync(join(tmpdir(), `jr-358-r3b1-p-${proto}-${entry}-${meetMode}-`));
          const ownerUid = proto === 'hub' ? 'tok_owner_r3b1' : '111111111111111111111111';
          const peerUid = proto === 'hub' ? 'tok_peer_r3b1' : '222222222222222222222222';
          const serverInvites = [];
          const takenQueue = [];
          let wrongAuthRejected = 0;

          const authOf = (url, init) => {
            if (proto === 'hub') {
              const h = init?.headers?.authorization ?? init?.headers?.Authorization ?? '';
              return String(h).replace(/^Bearer\s+/i, '').trim();
            }
            const m = /[?&]uid=([^&]+)/.exec(String(url));
            if (m) return decodeURIComponent(m[1]);
            return String(parseBody(init)?.uid ?? '');
          };

          globalThis.fetch = async (url, init) => {
            const u = String(url);
            const caller = authOf(u, init);
            const body = parseBody(init);
            if (init?.method === 'POST' && (u.endsWith('/invite') || u.endsWith('/v1/journey/invites'))) {
              if (caller !== ownerUid) { wrongAuthRejected++; return jsonRes({ ok: false, error: 'forbidden' }, 403); }
              const id = `ab000000000000${serverInvites.length + 1}${proto === 'hub' ? 'b' : 'a'}`.slice(0, 16);
              assert.equal(body.meet, '', `${proto}/${entry}/${meetMode} 直达线协议 meet 必须为空串`);
              serverInvites.push({
                id, owner: caller, pet: '大肥鱼', petId: 'pet_owner_r3b1',
                from: body.from, to: body.to, meet: body.meet, days: body.days,
                note: body.note ?? '', pace: body.pace ?? 1, mode: body.mode ?? '',
                at: '2026-12-20T02:00:00Z',
              });
              return proto === 'hub' ? jsonRes({ ok: true, data: { id } }) : jsonRes({ ok: true, id });
            }
            if (init?.method === 'POST' && u.includes('/accept')) {
              if (caller === ownerUid || caller !== peerUid) {
                wrongAuthRejected++;
                return jsonRes({ ok: false, error: 'own invite' }, 403);
              }
              const id = proto === 'hub' ? u.split('/v1/journey/invites/')[1].split('/accept')[0] : String(body?.id ?? '');
              const hit = serverInvites.find((x) => x.id === id);
              assert.ok(hit);
              takenQueue.push({
                id: hit.id, pet: '同伴乙', petId: 'pet_peer_r3b1',
                to: hit.to, meet: hit.meet, days: hit.days, note: hit.note, mode: hit.mode,
                at: '2026-12-20T02:05:00Z',
              });
              return proto === 'hub'
                ? jsonRes({ ok: true, data: { with: hit.pet, petId: hit.petId, to: hit.to, days: hit.days, note: hit.note, mode: hit.mode, meet: hit.meet } })
                : jsonRes({ ok: true, with: hit.pet, to: hit.to, days: hit.days, note: hit.note, mode: hit.mode, meet: hit.meet });
            }
            if (u.includes('mine=1')) {
              if (caller !== ownerUid) { wrongAuthRejected++; return jsonRes({ ok: false, error: 'forbidden' }, 403); }
              return proto === 'hub' ? jsonRes({ ok: true, data: { list: takenQueue } }) : jsonRes({ ok: true, list: takenQueue });
            }
            if (u.includes('/invite?') || (u.includes('/v1/journey/invites?') && !u.includes('mine=1'))) {
              return proto === 'hub' ? jsonRes({ ok: true, data: { list: serverInvites } }) : jsonRes({ ok: true, list: serverInvites });
            }
            return proto === 'hub' ? jsonRes({ ok: true, data: {} }) : jsonRes({ ok: true });
          };

          try {
            const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
            const { world: owner } = await bootWorld(dirOwner, {
              ...(proto === 'hub'
                ? { hubUrl: 'https://hub.test', hubPetId: 'pet_owner_r3b1', hubToken: ownerUid }
                : { meetUrl: 'https://sight.test', meetUid: ownerUid }),
              cfgPatch: { departMode: 'auto' }, nowRef,
              statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' },
            });
            const { world: peer } = await bootWorld(dirPeer, {
              ...(proto === 'hub'
                ? { hubUrl: 'https://hub.test', hubPetId: 'pet_peer_r3b1', hubToken: peerUid, botName: '同伴乙' }
                : { meetUrl: 'https://sight.test', meetUid: peerUid, botName: '同伴乙' }),
              cfgPatch: { homeCity: '哈尔滨', departMode: 'auto' }, nowRef,
              statePatch: { phase: 'staying', hereId: 'xian', homeId: 'haerbin', tripHomeId: 'haerbin' },
            });

            const meetArg = meetMode === 'blank' ? '' : '成都';
            if (entry === 'tool') {
              const tr = await toolOf(owner, 'journey_invite').handler({ to: '成都', days: 2, meet: meetArg, note: '直达' });
              assert.ok(!tr.isError, tr.text);
            } else {
              const pr = await owner.inviteFromPanel(['成都', meetArg, 2, '直达', '']);
              assert.ok(pr.ok, pr.text);
            }
            const inviteId = serverInvites[0].id;

            // 负例：发方自己接自己 / 接方越权拉发方 mine=1 均被 403 拒绝
            const selfTake = await owner.takeInvite(inviteId, true);
            assert.equal(selfTake.isError, true, `${proto} 错身份自接必须被 403 拒绝`);
            await peer.claimTakenInvite(proto === 'hub' ? await peer.meetOptionsAsync() : peer.meetOptions(), nowRef.cur);
            assert.equal(peer.st.pledge, null, `${proto} 接方越权 mine=1 必须被拒绝`);
            assert.ok(wrongAuthRejected >= 2, `${proto} mock 应实际拦截至少 2 次错身份请求`);

            // 正例：接方真实 list & accept，发方真实 mine & claim
            const lr = await peer.listNearbyInvites();
            assert.ok(!lr.isError, lr.text);
            const trPeer = await peer.takeInvite(inviteId, true);
            assert.ok(!trPeer.isError, trPeer.text);
            assert.equal(peer.st.pledge?.inviteId, inviteId);
            assert.equal(peer.st.pledge?.meetCityId, undefined);
            assert.equal(pledgeStopOf(peer.st.pledge), 'chengdu');

            await owner.claimTakenInvite(proto === 'hub' ? await owner.meetOptionsAsync() : owner.meetOptions(), nowRef.cur);
            assert.equal(owner.st.pledge?.inviteId, inviteId);
            assert.equal(owner.st.pledge?.meetCityId, undefined);
            assert.equal(pledgeStopOf(owner.st.pledge), 'chengdu');

            owner.stop();
            peer.stop();
          } finally {
            rmSync(dirOwner, { recursive: true, force: true });
            rmSync(dirPeer, { recursive: true, force: true });
          }
        }
      }
    }
  } finally { globalThis.fetch = origFetch; }
});

test('R3b-2 (F1): 仅放行认领通知保持让位通知挂起 —— 显式断言中间态 0 票/0 元/无普通卡与反向放行对照', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('mine=1')) {
      return jsonRes({ ok: true, list: [{ id: 'f1b0000000000001', pet: '小夏', petId: 'pet_xia', to: 'xian', days: 2, note: '', mode: '' }] });
    }
    return jsonRes({ ok: true, pool: 1, mineTaken: 1, list: [] });
  };
  try {
    for (const dm of ['auto', 'ask_user']) {
      for (const order of ['claim-first', 'yield-first']) {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-r3b2-${dm}-${order}-`));
        const claimEntered = makeGate();
        const claimRelease = makeGate();
        const yieldEntered = makeGate();
        const yieldRelease = makeGate();
        let departEvents = 0;
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const world = new JourneyWorld({
            cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://sight.test', departMode: dm, moneyEnabled: true, budget: 8000 },
            dataDir: dir, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
          });
          seedState(dir, { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0 });
          writeMeetId(dir);
          await world.start({
            log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
            pushEvent: async (e) => {
              if (e.type === 'journey.depart') departEvents++;
              if (e.senderKey === 'invite-taken-f1b0000000000001') { claimEntered.resolve(); await claimRelease.promise; }
              if (e.senderKey === 'pledge-yield-f1b0000000000001') { yieldEntered.resolve(); await yieldRelease.promise; }
              return { ...e, cursor: 1, blobs: [] };
            },
            pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
          });
          world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;

          const tickP = world.tick();
          await claimEntered.promise;
          const goP = toolOf(world, 'journey_go_to').handler({ city: '成都' });
          await yieldEntered.promise;

          if (order === 'claim-first') {
            // 仅放行认领通知，保持让位通知挂起，先等原 tick 完全结束
            claimRelease.resolve();
            await tickP;
            assert.equal(world.st.phase, 'home', `${dm} 中间态必须 0 票`);
            assert.equal(world.st.leg, null, `${dm} 中间态无 leg`);
            assert.equal(world.st.spent, 0, `${dm} 中间态 0 元`);
            assert.equal(world.st.ask, null, `${dm} 中间态无普通卡`);
            assert.equal(departEvents, 0, `${dm} 中间态无出发事件`);

            yieldRelease.resolve();
            await goP;
          } else {
            yieldRelease.resolve();
            await goP;
            claimRelease.resolve();
            await tickP;
          }

          assert.equal(world.st.phase, 'traveling', `${dm}/${order} 最终必须只出发去成都`);
          assert.equal(world.st.leg?.toId, 'chengdu');
          assert.equal(departEvents, 1, `${dm}/${order} 仅允许一次出发事件`);
          const spentAfter = world.st.spent;
          assert.ok(spentAfter > 0, `${dm}/${order} 成都票应有真实扣费`);
          await world.tick();
          assert.equal(world.st.spent, spentAfter, `${dm}/${order} 下一拍实扣必须不变`);
          world.stop();
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }
    }
  } finally { globalThis.fetch = origFetch; }
});

test('R3b-3 (F2): 携带 pendingDepart 重启后经真实 tick 收取消/全退/放弃零扣款 + 独立工具手排 Y 正常买票', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const reason of ['cancelled', 'bailed', 'give_up']) {
      const dir = mkdtempSync(join(tmpdir(), `jr-358-r3b3-${reason}-`));
      globalThis.fetch = async (url) => {
        const u = String(url);
        if (u.includes('party-status')) {
          if (reason === 'cancelled') return jsonRes({ ok: true, data: { inviteStatus: 'cancelled', serverNow: '2026-12-20T02:10:00Z', members: [] } });
          if (reason === 'bailed') return jsonRes({ ok: true, data: { inviteStatus: 'open', serverNow: '2026-12-20T02:10:00Z', members: [{ petId: 'pet_m', displayName: '小敏', partyStatus: 'left', profile: null }] } });
        }
        if (u.includes('/status')) return jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } });
        return jsonRes({ ok: true, data: {} });
      };
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const busyUntil = nowRef.cur.getTime() + 10 * 60_000;
        const { world } = await bootWorld(dir, {
          hubUrl: 'https://hub.test',
          cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 },
          nowRef,
          statePatch: {
            phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0,
            pledge: { cityId: 'xian', days: 2, withPet: '小敏', withPets: ['小敏'], withPetIds: ['pet_m'], rememberedPetIds: ['pet_m'], inviteId: 'f2b0000000000001', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
            ask: { askId: 'ask-f2b-1', kind: 'depart', cityId: 'xian', days: null, inviteId: null, withPet: null, note: null, askedAt: nowRef.cur.toISOString(), pledgeInviteId: 'f2b0000000000001', originPhase: 'home', originCityId: 'lanzhou', requireAskId: true },
          },
        });
        world.lifeBusyUntilMs = () => busyUntil;
        await world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-f2b-1', kind: 'depart', cityId: 'xian', pledgeInviteId: 'f2b0000000000001' }]);
        assert.equal(world.st.pendingDepart?.pledgeInviteId, 'f2b0000000000001');
        world.stop();

        // 带着 pendingDepart 重启，忙完后经真实 tick 核查收取消 / 全退 / 主动放弃
        nowRef.cur = new Date(busyUntil + 60_000);
        const { world: w2 } = await bootWorld(dir, {
          hubUrl: 'https://hub.test',
          cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 },
          nowRef,
        });
        assert.equal(w2.st.pendingDepart?.pledgeInviteId, 'f2b0000000000001', '重启后磁盘必须带回绑定 pendingDepart');
        w2.lifeBusyUntilMs = () => 0;
        w2.poolProbe = null;
        if (reason === 'give_up') await toolOf(w2, 'journey_give_up').handler({});
        await w2.tick();
        assert.equal(w2.st.phase, 'home', `${reason} 不得买 X 票`);
        assert.equal(w2.st.spent, 0, `${reason} 零扣款`);
        assert.equal(w2.st.pendingDepart, null, `${reason} 内存待办必清`);
        assert.equal(new StateStore(dir).load('lanzhou').state.pendingDepart, null, `${reason} 磁盘待办必清`);
        w2.stop();
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }

    // 独立工具手排 Y（无绑定）在放弃 X 后忙完正常买票
    const dirY = mkdtempSync(join(tmpdir(), 'jr-358-r3b3-tool-y-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const busyUntil = nowRef.cur.getTime() + 10 * 60_000;
      const { world } = await bootWorld(dirY, {
        cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 },
        nowRef,
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0,
          pledge: { cityId: 'xian', days: 2, withPet: '小敏', withPets: ['小敏'], inviteId: 'f2b0000000000002', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
        },
      });
      world.lifeBusyUntilMs = () => busyUntil;
      await toolOf(world, 'journey_go_to').handler({ city: '成都' });
      assert.equal(world.st.pendingDepart?.toId, 'chengdu');
      assert.equal(world.st.pendingDepart?.pledgeInviteId, undefined);
      world.lifeBusyUntilMs = () => 0;
      nowRef.cur = new Date(busyUntil + 60_000);
      await world.tick();
      assert.equal(world.st.phase, 'traveling');
      assert.equal(world.st.leg?.toId, 'chengdu');
      assert.ok(world.st.spent > 0);
      world.stop();
    } finally { rmSync(dirY, { recursive: true, force: true }); }
  } finally { globalThis.fetch = origFetch; }
});

test('R3b-4 (F5): 写盘失败回滚后在 party-status 返回前先恢复写权限 —— 同拍仍零写回/零 joined/零 ack/保时间冷却，重启补记 1/6', async () => {
  const origFetch = globalThis.fetch;
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r3b4-f5-'));
  const tmpBlocker = join(dir, 'journey-state.json.tmp');
  let acks = 0;
  let partyHit = false;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/status')) return jsonRes({ ok: true, data: { pool: 1, mineTaken: 1, list: [] } });
    if (u.includes('mine=1')) {
      return jsonRes({ ok: true, data: { list: [
        { id: 'f5b0000000000001', pet: '甲', petId: 'pet_a', to: 'xian', days: 2, note: '', mode: '' },
        { id: 'f5b0000000000001', pet: '乙', petId: 'pet_b', to: 'xian', days: 2, note: '', mode: '' },
      ] } });
    }
    if (u.includes('party-status')) {
      partyHit = true;
      // 关键：在 party-status 返回前先恢复写权限，验证仍被 claimPersistFailedThisTick 拦住
      try { rmdirSync(tmpBlocker); } catch {}
      return jsonRes({ ok: true, data: { inviteStatus: 'open', serverNow: '2026-12-20T03:00:00Z', members: [
        { petId: 'pet_a', displayName: '甲', partyStatus: 'joined', profile: null },
        { petId: 'pet_b', displayName: '乙', partyStatus: 'joined', profile: null },
      ] } });
    }
    if (u.includes('/invites/ack')) { acks++; return jsonRes({ ok: true, data: {} }); }
    return jsonRes({ ok: true, data: {} });
  };
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const origRealMs = nowRef.cur.getTime() - 123_456;
    const origCoolAt = new Date(nowRef.cur.getTime() - 3_600_000).toISOString();
    const { world, events } = await bootWorld(dir, {
      hubUrl: 'https://hub.test', nowRef,
      statePatch: {
        phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
        claimedInvites: ['f5b0000000000001'],
        askNoAt: origCoolAt, askNoInviteId: 'f5b0000000000001',
        pets: { '甲': { times: 1, warmth: 6, firstMet: '2026-12-20', lastMet: '2026-12-20' } },
        pledge: {
          cityId: 'xian', days: 2, withPet: '甲', withPets: ['甲'], withPetIds: ['pet_a'],
          rememberedPetIds: ['pet_a'], inviteId: 'f5b0000000000001',
          acceptedAt: nowRef.cur.toISOString(), acceptedAtRealMs: origRealMs, arrivedAt: null,
        },
      },
    });
    let savesAfterUnlock = 0;
    const origSave = world.store.save.bind(world.store);
    world.store.save = (st) => { if (partyHit) savesAfterUnlock++; return origSave(st); };
    mkdirSync(tmpBlocker);
    world.poolProbe = null;
    await world.probeStatus(nowRef.cur);

    assert.equal(partyHit, true, '必须真实触发 party-status 并在其返回前恢复写权限');
    assert.equal(savesAfterUnlock, 0, '恢复写权限后同拍绝不得二次保存该批新成员');
    assert.equal(world.st.pledge.withPetIds.includes('pet_b'), false);
    assert.equal(world.st.pets['乙'], undefined);
    assert.equal(world.st.pledge.acceptedAtRealMs, origRealMs);
    assert.equal(world.st.askNoAt, origCoolAt);
    assert.equal(acks, 0);
    assert.equal(events.some((e) => e.senderKey?.startsWith('pledge-joined-')), false);
    world.stop();

    // 重启后重放补记乙 1/6，甲仍 1/6，时间与冷却保留
    const { world: wRe } = await bootWorld(dir, { hubUrl: 'https://hub.test', nowRef });
    await wRe.claimTakenInvite(await wRe.meetOptionsAsync(), nowRef.cur);
    assert.equal(wRe.st.pets['甲']?.times, 1);
    assert.equal(wRe.st.pets['乙']?.times, 1);
    assert.equal(wRe.st.pets['乙']?.warmth, 6);
    assert.equal(wRe.st.pledge.acceptedAtRealMs, origRealMs);
    assert.equal(wRe.st.askNoAt, origCoolAt);
    wRe.stop();
  } finally {
    try { rmdirSync(tmpBlocker); } catch {}
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R3b-5: stayTick 真正满 4 天普通 depart 卡双回复与换城/换阶段双方向 + 老服双入口 seen 计数===0', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. 真正从 day 0 推进满 4 天经 stayTick 生成普通 depart 卡，分别测同意、拒绝与双方向失配
    for (const action of ['approve', 'reject']) {
      const dir = mkdtempSync(join(tmpdir(), `jr-358-r3b5-stay4-${action}-`));
      globalThis.fetch = async () => jsonRes({ ok: true, pool: 0, mineTaken: 0, list: [] });
      try {
        const nowRef = { cur: new Date('2026-12-10T02:00:00Z') }; // 10:00 CST
        const { world } = await bootWorld(dir, {
          cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', waitMode: false, moneyEnabled: false },
          nowRef,
          statePatch: {
            phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou', tripHomeId: 'lanzhou',
            stayStartedAt: nowRef.cur.toISOString(), stayDateKey: '2026-12-10', pledge: null,
          },
        });
        for (let d = 1; d <= 10 && !world.st.ask; d++) {
          nowRef.cur = new Date(nowRef.cur.getTime() + 86_400_000);
          await world.stayTick(nowRef.cur);
          if (!world.st.ask) await world.stayTick(nowRef.cur);
        }
        assert.equal(world.st.ask?.kind, 'depart', `${action}: 应经 stayTick 自然产出普通 depart 卡`);
        assert.equal(world.st.ask.originPhase, 'staying');
        assert.equal(world.st.ask.originCityId, 'chengdu');
        const meta = { askId: world.st.ask.askId, kind: 'depart', cityId: world.st.ask.cityId, pledgeInviteId: null };

        // 换城失配：正反均拒
        world.st = { ...world.st, hereId: 'xian' };
        assert.ok((await world.webUi().invoke('now', 'answerAsk', [true, meta])).askError);
        assert.ok((await world.webUi().invoke('now', 'answerAsk', [false, meta])).askError);
        assert.equal(world.st.askNoAt, null);

        // 换阶段失配：正反均拒
        world.st = { ...world.st, phase: 'home', hereId: 'lanzhou' };
        assert.ok((await world.webUi().invoke('now', 'answerAsk', [true, meta])).askError);
        assert.ok((await world.webUi().invoke('now', 'answerAsk', [false, meta])).askError);
        assert.equal(world.st.askNoAt, null);

        // 回到原停留城正式回复
        world.st = { ...world.st, phase: 'staying', hereId: 'chengdu' };
        await world.webUi().invoke('now', 'answerAsk', [action === 'approve', meta]);
        assert.equal(world.st.ask, null);
        if (action === 'approve') {
          assert.equal(world.st.phase, 'traveling');
          assert.equal(world.st.leg?.toId, meta.cityId);
        } else {
          assert.equal(world.st.phase, 'staying');
          assert.ok(world.st.askNoAt);
        }
        world.stop();
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }

    // 2. 老服 probeStatus & rebuildPlan 双入口前置低资金门槛，显式断言 seen (mine=1) 计数 === 0
    const dirSeen = mkdtempSync(join(tmpdir(), 'jr-358-r3b5-seen-'));
    let seenCount = 0;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('mine=1')) seenCount++;
      return jsonRes({ ok: true, pool: 2, mineTaken: 1, list: [] });
    };
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dirSeen, {
        meetUrl: 'https://sight.test', nowRef, cfgPatch: { moneyEnabled: false },
        statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' },
      });
      const gateIso = nowRef.cur.toISOString();
      writeLifeState(dirSeen, {
        schema: 2, updatedAt: gateIso,
        ledger: { cash: 6500, ownCash: 1500, allowanceCash: 5000, travelAllowance: 12000, currency: 'CNY' },
        travelGate: { minOwnCash: 2000, updatedAt: gateIso, updatedAtMs: nowRef.cur.getTime() },
      });
      world.poolProbe = null;
      await world.probeStatus(nowRef.cur);
      await world.rebuildPlan(nowRef.cur);
      assert.equal(seenCount, 0, '老服 probeStatus 与 rebuildPlan 双入口均不得拉 mine=1 消耗 seen=1');
      world.stop();
    } finally { rmSync(dirSeen, { recursive: true, force: true }); }
  } finally { globalThis.fetch = origFetch; }
});
