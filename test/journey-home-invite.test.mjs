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
const { MODES } = await import('../src/geo/modes.ts');
const { PartyLog } = await import('../src/party-log.ts');
const { BOOT_GRACE_MS, ASK_COOLDOWN_MS } = await import('../src/constants.ts');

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

function writeLifeAllowance(dir, nowMs, travelAllowance, extra = {}) {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    updatedAt: new Date(nowMs).toISOString(),
    ledger: { cash: travelAllowance, ownCash: travelAllowance, allowanceCash: 0, travelAllowance, currency: 'CNY' },
    ...extra,
  }), 'utf8');
}

function writeLifeBusy(dir, nowMs, minutes, travelAllowance) {
  const until = new Date(nowMs + minutes * 60_000).toISOString();
  writeLifeAllowance(dir, nowMs, travelAllowance, {
    activity: { id: 'wash', kind: 'act', label: '洗澡', until, occupiesPlace: true },
  });
}

function writeLifeSick(dir, nowMs, minutes, travelAllowance, reason = '感冒发烧') {
  const sickUntil = new Date(nowMs + minutes * 60_000).toISOString();
  writeLifeAllowance(dir, nowMs, travelAllowance, { sickUntil, sickReason: reason });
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
  let postCalls = 0;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (init?.method === 'POST' && u.includes('/invite')) { postCalls++; return jsonRes({ ok: true, id: '1111111111111111' }); }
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
    const checkAll = async (re, label) => {
      const beforePosts = postCalls;
      const b = await world.inviteBoard();
      const rTool = await toolOf(world, 'journey_invite').handler({ to: '西安', days: 2, note: '' });
      const rPanel = await world.inviteFromPanel(['西安', '', 2, '', '']);
      assert.match(b.canPost, re, `${label} board.canPost`);
      assert.equal(rTool.isError, true, `${label} journey_invite isError`);
      assert.equal(rPanel.ok, false, `${label} inviteFromPanel ok`);
      assert.equal(rTool.text, b.canPost, `${label} 工具与 board.canPost 理由须逐字一致`);
      assert.equal(rPanel.text, b.canPost, `${label} 面板与 board.canPost 理由须逐字一致`);
      assert.equal(postCalls, beforePosts, `${label} 受阻态 POST 必须为 0`);
    };

    // 1. traveling
    world.st = { ...world.st, phase: 'traveling', returning: true, work: { cityId: 'lanzhou', gig: '端盘子', until: '2026-12-22T04:00:00Z', pay: 100 } };
    await checkAll(/在路上/, 'traveling 优先');

    // 2. returning (called vs non-called)
    world.st = { ...world.st, phase: 'staying', hereId: 'xian', returning: true, returnReason: 'called' };
    await checkAll(/往回走（他叫回来的）/, 'returning called');
    world.st = { ...world.st, returnReason: 'limit' };
    const rLimit = await world.inviteSomeone('成都', 2, '');
    assert.match(rLimit.text, /往回走，/);
    assert.doesNotMatch(rLimit.text, /他叫回来的/);

    // 3. work
    world.st = { ...world.st, returning: false, work: { cityId: 'xian', gig: '整理书店', until: '2026-12-22T04:00:00Z', pay: 120 } };
    await checkAll(/打短工（整理书店），还有 2 天/, 'work');

    // 4. home && sickUntil
    world.st = { ...world.st, phase: 'home', hereId: 'lanzhou', work: null };
    writeLifeState(dir, { sickUntil: '2026-12-21T04:00:00Z', sickReason: '受凉发热' });
    await checkAll(/生病静养（受凉发热）/, 'home sick');

    // 5. home && stillResting (no sick)
    writeLifeState(dir, { sickUntil: null, sickReason: '' });
    world.st = { ...world.st, restingUntil: '2026-12-22T04:00:00Z' };
    await checkAll(/还在家歇着/, 'home resting');

    // 6. activePledge (does not clear pledge)
    world.st = {
      ...world.st,
      restingUntil: null,
      pledge: {
        cityId: 'xian', days: 2, withPet: '小满', withPets: ['小满'],
        inviteId: 'aaaaaaaaaaaaaaaa', acceptedAt: '2026-12-20T03:00:00Z', arrivedAt: null,
      },
    };
    await checkAll(/已经答应过小满了（去西安）/, 'activePledge');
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
        assert.equal(planHomeMeet.atHome, true);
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
            assert.equal(world.st.leg, null, `${proto} 拒领同拍零腿零票`);
            assert.equal(world.st.spent ?? 0, 0, `${proto} 拒领零扣款`);
            const hit = acceptWilling.find((x) => x.input.kind === 'accept');
            assert.ok(hit, `${proto} 应触发 kind=accept 意愿核查`);
            assert.equal(hit.input.modeId, 'plane');
            assert.equal(hit.out.code, 'NO_FLY', `${proto} 拒因必须为 NO_FLY`);
          } else {
            const validNonPlaneModes = new Set(MODES.map((m) => m.id).filter((id) => id !== 'plane'));
            assert.equal(world.st.pledge?.inviteId, '1212121212121212');
            assert.equal(world.st.phase, 'traveling');
            assert.equal(world.st.leg?.toId, 'xian');
            assert.ok(validNonPlaneModes.has(world.st.leg?.modeId), `${proto} leg.modeId=${world.st.leg?.modeId} 须为合法非飞机交通方式枚举`);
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

    // T4：双向 兰州→西安→苏州 与原路反向（相同正文与飞机：前者保留 plane，后者丢弃无 modeId，正文均原样）
    world.cfg.moneyEnabled = false;
    world.st = { ...world.st, phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' };
    const rBidFwd = await world.inviteFromPanel(['苏州', '西安', 2, '同文试飞机', '飞机']);
    assert.ok(rBidFwd.ok, rBidFwd.text);
    assert.equal(posts.at(-1).meet, 'xian');
    assert.equal(posts.at(-1).mode, '飞机', '兰州→西安首段支持飞机应保留');
    assert.equal(posts.at(-1).note, '同文试飞机');
    assert.equal(willingCalls.at(-1).modeId, 'plane');

    world.cfg.homeCity = '苏州';
    world.st = { ...world.st, phase: 'home', hereId: 'suzhou', homeId: 'suzhou', tripHomeId: 'suzhou' };
    const rBidRev = await world.inviteFromPanel(['兰州', '西安', 2, '同文试飞机', '飞机']);
    assert.ok(rBidRev.ok, rBidRev.text);
    assert.equal(posts.at(-1).meet, 'xian');
    assert.equal(posts.at(-1).mode, '', '苏州→西安首段无飞机应丢弃方式');
    assert.equal(posts.at(-1).note, '同文试飞机');
    assert.equal(willingCalls.at(-1).modeId, undefined);
    world.cfg.homeCity = '兰州';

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

    // T4：途中搬家冻结 tripHomeId=兰州：在天水停留、家改北京，发约与认领双侧捕获真实传入 legs
    world.cfg.homeCity = '北京';
    world.cfg.moneyEnabled = false;
    world.st = { ...world.st, phase: 'staying', hereId: 'tianshui', homeId: 'beijing', tripHomeId: 'lanzhou' };
    willingCalls.length = 0;
    const rFrozenXian = await world.inviteSomeone('西安', 2, '冻结回兰州');
    assert.ok(!rFrozenXian.isError, rFrozenXian.text);
    const invXianLegs = willingCalls.at(-1).legs;
    assert.deepEqual(invXianLegs.map((l) => [l.from.id, l.to.id, l.km]), [
      ['tianshui', 'xian', 298],
      ['xian', 'lanzhou', 506],
    ], '发约去西安须按冻结回程兰州两腿估算');

    const rFrozenLz = await world.inviteSomeone('兰州', 2, '回旧家');
    assert.ok(!rFrozenLz.isError, rFrozenLz.text);
    const invLzLegs = willingCalls.at(-1).legs;
    assert.deepEqual(invLzLegs.map((l) => [l.from.id, l.to.id, l.km]), [
      ['tianshui', 'lanzhou', 238],
    ], '发约去旧家兰州仅单腿且不得多出北京回程');

    willingCalls.length = 0;
    enableMine = true;
    await world.claimTakenInvite(world.meetOptions(), nowRef.cur);
    const claimLzLegs = willingCalls.at(-1).legs;
    assert.deepEqual(claimLzLegs.map((l) => [l.from.id, l.to.id, l.km]), [
      ['tianshui', 'lanzhou', 238],
    ], '认领去旧家兰州实传 legs 须仅单腿');
    assert.equal(world.st.pledge?.cityId, 'lanzhou', 'staying 认领回冻结旧家正常保留（家已迁北京）');

    // K6/T4：另起干净约，天水停留、家改北京、tripHomeId 兰州，经 mine 实认去西安断言双腿且无北京腿。
    const dirT4X = mkdtempSync(join(tmpdir(), 'jr-358-r5-t4x-'));
    try {
      let enableMineX = false;
      globalThis.fetch = async (url) => {
        if (String(url).includes('mine=1')) {
          return jsonRes({
            ok: true,
            list: enableMineX ? [{ id: 'c300000000000009', pet: '小山', petId: 'pet_shan', to: 'xian', days: 2, note: '', mode: '' }] : [],
          });
        }
        return jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
      };
      const { world: wX } = await bootWorld(dirT4X, {
        meetUrl: 'https://sight.test',
        cfgPatch: { homeCity: '北京', moneyEnabled: false },
        nowRef,
        statePatch: { phase: 'staying', hereId: 'tianshui', homeId: 'beijing', tripHomeId: 'lanzhou', spent: 0 },
      });
      const xCalls = [];
      const origWX = wX.travelWillingCheck.bind(wX);
      wX.travelWillingCheck = (inp) => { xCalls.push(inp); return origWX(inp); };
      enableMineX = true;
      await wX.claimTakenInvite(wX.meetOptions(), nowRef.cur);
      const claimXian = xCalls.find((c) => c.kind === 'accept');
      assert.ok(claimXian, '认领西安应触发 kind=accept 意愿核查');
      assert.deepEqual(claimXian.legs.map((l) => [l.from.id, l.to.id, l.km]), [
        ['tianshui', 'xian', 298],
        ['xian', 'lanzhou', 506],
      ], '认领去西安须按冻结回程兰州两腿且无北京腿');
      wX.stop();
    } finally { rmSync(dirT4X, { recursive: true, force: true }); }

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
      // H9/T5：使用真实有效 X+M 约验证跨 21 点、东京 21:30、次日 07:00 去指定站（西安），以及夜后/在场挂起迁入终点/M。
      const p10Now = { cur: new Date('2026-12-20T12:59:59Z') }; // 兰州 20:59:59
      const { world: wP10 } = await bootWorld(dirP10, {
        cfgPatch: { homeCity: '兰州', departMode: 'auto', moneyEnabled: true, budget: 20000 },
        nowRef: p10Now,
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0,
          pledge: {
            cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null,
            days: 2, withPet: '小满', withPets: ['小满'], inviteId: 'f6c0000000000003',
            acceptedAt: p10Now.cur.toISOString(), arrivedAt: null,
          },
        },
      });
      wP10.bootedAt = p10Now.cur.getTime() - 10 * 60_000;
      const origRefresh = wP10.refreshHomeWeather.bind(wP10);
      wP10.refreshHomeWeather = async (n) => { p10Now.cur = new Date('2026-12-20T13:00:01Z'); return origRefresh(n); };
      await wP10.tick();
      assert.equal(wP10.st.phase, 'home', '跨 21:00:01 严禁发车');
      assert.equal(wP10.st.spent, 0);
      assert.equal(wP10.st.ask, null);
      assert.equal(wP10.st.pledge?.inviteId, 'f6c0000000000003');

      p10Now.cur = new Date('2026-12-20T22:59:59Z'); // 兰州次日 06:59:59
      wP10.refreshHomeWeather = async () => {};
      await wP10.tick();
      assert.equal(wP10.st.phase, 'home', '兰州 06:59:59 仍停');

      p10Now.cur = new Date('2026-12-20T23:00:00Z'); // 兰州次日 07:00
      await wP10.tick();
      assert.equal(wP10.st.phase, 'traveling', '同实例兰州次日 07:00 放行');
      assert.equal(wP10.st.leg?.toId, 'xian', '同实例兰州次日 07:00 须去指定会合点西安');

      const dirTokyo = mkdtempSync(join(tmpdir(), 'jr-358-r3-p10-tk-'));
      try {
        const tkNow = { cur: new Date('2026-12-20T12:30:00Z') }; // 兰州 20:30 / 东京 21:30
        const { world: wTk } = await bootWorld(dirTokyo, {
          cfgPatch: { homeCity: '兰州', departMode: 'auto', moneyEnabled: true, budget: 20000 },
          nowRef: tkNow,
          statePatch: {
            phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0,
            pledge: {
              cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null,
              days: 2, withPet: '小满', withPets: ['小满'], inviteId: 'f6c0000000000005',
              acceptedAt: tkNow.cur.toISOString(), arrivedAt: null,
            },
          },
        });
        wTk.bootedAt = tkNow.cur.getTime() - 10 * 60_000;
        wTk.refreshHomeWeather = async () => { wTk.cfg.homeCity = '东京'; };
        await wTk.tick();
        assert.equal(wTk.st.phase, 'home', '迁入已入夜东京（21:30）严禁发车');
        assert.equal(wTk.st.spent, 0);
        assert.equal(wTk.st.ask, null);
        assert.equal(wTk.st.pledge?.inviteId, 'f6c0000000000005');

        tkNow.cur = new Date('2026-12-20T21:59:59Z'); // 东京 06:59:59
        wTk.refreshHomeWeather = async () => {};
        await wTk.tick();
        assert.equal(wTk.st.phase, 'home', '东京 06:59:59 仍停');

        tkNow.cur = new Date('2026-12-20T22:00:00Z'); // 东京 07:00
        await wTk.tick();
        assert.equal(wTk.st.phase, 'traveling', '次日东京 07:00 放行');
        assert.equal(wTk.st.leg?.toId, 'xian', '次日 07:00 必须按 X+M 去指定会合点西安而非随机');
        wTk.stop();
      } finally { rmSync(dirTokyo, { recursive: true, force: true }); }
      wP10.stop();
    } finally { rmSync(dirP10, { recursive: true, force: true }); }

    // K6/T5：真实夜停后迁入终点/M 与可控屏障挂起 party-status 迁入两站（均零票零卡零 leave 并推冲突）
    for (const conflictCity of ['西安', '成都']) {
      for (const waitAt of ['night-after', 'party-barrier']) {
        const dirM = mkdtempSync(join(tmpdir(), `jr-358-r4-p10-${waitAt}-`));
        const mNow = { cur: new Date(waitAt === 'night-after' ? '2026-12-20T13:30:00Z' : '2026-12-20T02:00:00Z') };
        const mEvents = [];
        let mLeaves = 0;
        const psEntered = makeGate();
        const psRelease = makeGate();
        globalThis.fetch = async (url) => {
          const u = String(url);
          if (u.includes('/leave')) { mLeaves++; return jsonRes({ ok: true, data: {} }); }
          if (u.includes('party-status')) {
            if (waitAt === 'party-barrier') { psEntered.resolve(); await psRelease.promise; }
            return jsonRes({ ok: true, data: { inviteStatus: 'open', serverNow: mNow.cur.toISOString(), members: [{ petId: 'pet_m', displayName: '小满', partyStatus: 'joined', profile: null }] } });
          }
          return jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } });
        };
        const { world: wM } = await bootWorld(dirM, {
          hubUrl: 'https://hub.test', events: mEvents, nowRef: mNow,
          cfgPatch: { homeCity: '兰州', departMode: 'auto', moneyEnabled: true, budget: 20000 },
          statePatch: {
            phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0,
            pledge: {
              cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null,
              days: 2, withPet: '小满', withPets: ['小满'], withPetIds: ['pet_m'], rememberedPetIds: ['pet_m'],
              inviteId: 'f6d0000000000004', acceptedAt: mNow.cur.toISOString(), arrivedAt: null,
            },
          },
        });
        try {
          wM.bootedAt = mNow.cur.getTime() - 10 * 60_000;
          wM.poolProbe = null;
          if (waitAt === 'night-after') {
            await wM.tick();
            assert.equal(wM.st.phase, 'home', '夜停应留在 home');
            wM.cfg.homeCity = conflictCity;
            mNow.cur = new Date('2026-12-20T23:00:00Z'); // 次日 07:00
            await wM.tick();
          } else {
            const tp = wM.tick();
            await psEntered.promise;
            assert.equal(wM.st.phase, 'home', 'party-status 挂起中间态不得发车');
            assert.equal(wM.st.spent, 0);
            wM.cfg.homeCity = conflictCity;
            psRelease.resolve();
            await tp;
          }
          assert.equal(wM.st.phase, 'home', `${waitAt}/${conflictCity}: 不得发车`);
          assert.equal(wM.st.ask, null);
          assert.equal(wM.st.spent, 0);
          assert.equal(mLeaves, 0);
          assert.equal(wM.st.pledge?.inviteId, 'f6d0000000000004');
          assert.ok(mEvents.some((e) => e.type === 'journey.pledge' && e.senderKey?.startsWith('pledge-home-conflict-')));
          wM.stop();
        } finally { rmSync(dirM, { recursive: true, force: true }); }
      }
    }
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
        for (const meetMode of ['blank', 'explicit-dest', 'xian-meet']) {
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
              assert.equal(body.meet, meetMode === 'xian-meet' ? 'xian' : '', `${proto}/${entry}/${meetMode} 线协议 meet 不符`);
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
              statePatch: { phase: 'staying', hereId: meetMode === 'xian-meet' ? 'zhengzhou' : 'xian', homeId: 'haerbin', tripHomeId: 'haerbin' },
            });

            const meetArg = meetMode === 'blank' ? '' : (meetMode === 'xian-meet' ? '西安' : '成都');
            if (entry === 'tool') {
              const tr = await toolOf(owner, 'journey_invite').handler({ to: '成都', days: 2, meet: meetArg, note: '直达/碰头' });
              assert.ok(!tr.isError, tr.text);
            } else {
              const pr = await owner.inviteFromPanel(['成都', meetArg, 2, '直达/碰头', '']);
              assert.ok(pr.ok, pr.text);
            }
            const inviteId = serverInvites[0].id;

            // 负例：对显式操作取 403 增量（不含启动期自动探测）
            const rejBefore = wrongAuthRejected;
            const selfTake = await owner.takeInvite(inviteId, true);
            assert.equal(selfTake.isError, true, `${proto} 错身份自接必须被 403 拒绝`);
            assert.equal(selfTake.outcome, 'rejected');
            assert.equal(wrongAuthRejected - rejBefore, 1, `${proto} 自接显式操作必须触发 +1 次 403`);

            const rejBeforeMine = wrongAuthRejected;
            await peer.claimTakenInvite(proto === 'hub' ? await peer.meetOptionsAsync() : peer.meetOptions(), nowRef.cur);
            assert.equal(peer.st.pledge, null, `${proto} 接方越权 mine=1 必须被拒绝`);
            assert.equal(wrongAuthRejected - rejBeforeMine, 1, `${proto} 越权 mine=1 显式操作必须触发 +1 次 403`);

            // 正例：接方真实 list & accept，发方真实 mine & claim
            const lr = await peer.listNearbyInvites();
            assert.ok(!lr.isError, lr.text);
            const trPeer = await peer.takeInvite(inviteId, true);
            assert.ok(!trPeer.isError, trPeer.text);
            assert.equal(peer.st.pledge?.inviteId, inviteId);
            assert.equal(peer.st.pledge?.meetCityId, meetMode === 'xian-meet' ? 'xian' : undefined);
            assert.equal(pledgeStopOf(peer.st.pledge), meetMode === 'xian-meet' ? 'xian' : 'chengdu');

            await owner.claimTakenInvite(proto === 'hub' ? await owner.meetOptionsAsync() : owner.meetOptions(), nowRef.cur);
            assert.equal(owner.st.pledge?.inviteId, inviteId);
            assert.equal(owner.st.pledge?.meetCityId, meetMode === 'xian-meet' ? 'xian' : undefined);
            assert.equal(pledgeStopOf(owner.st.pledge), meetMode === 'xian-meet' ? 'xian' : 'chengdu');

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

test('R3b-3 (F2): 真实 life-public.json 忙碌批准落盘 pendingDepart 重启后经真实 tick 收取消/全退/放弃零扣款 + 独立工具手排 Y 正常买票', async () => {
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
        const { world } = await bootWorld(dir, {
          hubUrl: 'https://hub.test',
          cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 },
          nowRef,
          statePatch: {
            phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0,
            pledge: { cityId: 'xian', days: 2, withPet: '小敏', withPets: ['小敏'], withPetIds: ['pet_m'], rememberedPetIds: ['pet_m'], inviteId: 'f2b0000000000001', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
          },
        });
        // 经真实 askToDepart 产出 X 卡（非手塞），再写入真实 life-public.json 占位活动 10 分钟
        await world.askToDepart(nowRef.cur);
        const realAsk = world.st.ask;
        assert.equal(realAsk?.pledgeInviteId, 'f2b0000000000001');
        writeLifeBusy(dir, nowRef.cur.getTime(), 10, 8000);
        await world.webUi().invoke('now', 'answerAsk', [true, { askId: realAsk.askId, kind: realAsk.kind, cityId: realAsk.cityId, pledgeInviteId: realAsk.pledgeInviteId }]);
        const savedPd = new StateStore(dir).load('lanzhou').state.pendingDepart;
        assert.equal(savedPd?.pledgeInviteId, 'f2b0000000000001');
        assert.equal(savedPd?.originPhase, 'home');
        assert.equal(savedPd?.originCityId, 'lanzhou');
        assert.equal(savedPd?.toId, 'xian');
        world.stop();

        // 带着 pendingDepart 重启并解除活动，经真实 tick 核查收取消 / 全退 / 主动放弃
        nowRef.cur = new Date(nowRef.cur.getTime() + 11 * 60_000);
        writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
        const { world: w2 } = await bootWorld(dir, {
          hubUrl: 'https://hub.test',
          cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 },
          nowRef,
        });
        assert.equal(w2.st.pendingDepart?.pledgeInviteId, 'f2b0000000000001', '重启后磁盘必须带回绑定 pendingDepart');
        w2.poolProbe = null;
        if (reason === 'give_up') await toolOf(w2, 'journey_give_up').handler({});
        await w2.tick();
        assert.equal(w2.st.phase, 'home', `${reason} 不得买 X 票`);
        assert.equal(w2.st.spent, 0, `${reason} 零扣款`);
        assert.equal(w2.st.pledge, null, `${reason} 约定已清除`);
        assert.equal(w2.st.pendingDepart, null, `${reason} 内存待办必清`);
        assert.equal(new StateStore(dir).load('lanzhou').state.pendingDepart, null, `${reason} 磁盘待办必清`);
        if (reason !== 'give_up') assert.equal(w2.st.ask, null, `${reason} 取消/全退当拍无随机卡`);
        w2.stop();
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }

    // 独立工具手排 Y（无绑定）在放弃 X 后忙完正常买票
    const dirY = mkdtempSync(join(tmpdir(), 'jr-358-r3b3-tool-y-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const yEvents = [];
      const { world } = await bootWorld(dirY, {
        events: yEvents,
        cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 },
        nowRef,
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0,
          pledge: { cityId: 'xian', days: 2, withPet: '小敏', withPets: ['小敏'], inviteId: 'f2b0000000000002', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
        },
      });
      writeLifeBusy(dirY, nowRef.cur.getTime(), 10, 8000);
      await toolOf(world, 'journey_go_to').handler({ city: '成都' });
      assert.equal(world.st.pendingDepart?.toId, 'chengdu');
      assert.equal(world.st.pendingDepart?.pledgeInviteId, undefined);
      nowRef.cur = new Date(nowRef.cur.getTime() + 11 * 60_000);
      writeLifeAllowance(dirY, nowRef.cur.getTime(), 8000);
      await world.tick();
      assert.equal(world.st.phase, 'traveling');
      assert.equal(world.st.leg?.toId, 'chengdu');
      const departEvts = yEvents.filter((e) => e.type === 'journey.depart');
      assert.equal(departEvts.length, 1, '独立手排 Y 首拍票数必须为 1');
      const spentOnceY = world.st.spent;
      assert.ok(spentOnceY > 0 && spentOnceY === world.st.leg.ticketFare, '扣款差须等于票面');
      await world.tick();
      assert.equal(world.st.spent, spentOnceY, '复拍实扣不得增长');
      assert.equal(yEvents.filter((e) => e.type === 'journey.depart').length, 1);
      world.stop();
    } finally { rmSync(dirY, { recursive: true, force: true }); }
  } finally { globalThis.fetch = origFetch; }
});

test('R3b-4 (F5): 完整 tick 写盘失败回滚并在 party-status 返回前断言原引用与解锁 —— 零写回/零 joined/零 ack/保时间冷却，重启补记 1/6', async () => {
  const origFetch = globalThis.fetch;
  const dir = mkdtempSync(join(tmpdir(), 'jr-358-r3b4-f5-'));
  const tmpBlocker = join(dir, 'journey-state.json.tmp');
  let acks = 0;
  let partyHit = false;
  let blockOnce = true;
  let unlockedOk = false;
  let refChecksPassed = false;
  let worldRef = null;
  let origStRef = null;
  let origPetsRef = null;
  let origPledgeRef = null;
  let origWithPetIdsRef = null;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/status')) return jsonRes({ ok: true, data: { pool: 1, mineTaken: 1, list: [] } });
    if (u.includes('mine=1')) {
      if (blockOnce) {
        blockOnce = false;
        if (worldRef) {
          origStRef = worldRef.st;
          origPetsRef = worldRef.st.pets;
          origPledgeRef = worldRef.st.pledge;
          origWithPetIdsRef = worldRef.st.pledge.withPetIds;
        }
        mkdirSync(tmpBlocker);
      }
      return jsonRes({ ok: true, data: { list: [
        { id: 'f5b0000000000001', pet: '甲', petId: 'pet_a', to: 'xian', days: 2, note: '', mode: '' },
        { id: 'f5b0000000000001', pet: '乙', petId: 'pet_b', to: 'xian', days: 2, note: '', mode: '' },
      ] } });
    }
    if (u.includes('party-status')) {
      partyHit = true;
      // 关键：在 party-status 返回前显式断言失败确已发生且严格引用相等，并无吞错确认恢复写权限。
      assert.equal(worldRef.claimPersistFailedThisTick, true, 'party-status 前必须已发生主档写盘失败回滚');
      assert.equal(worldRef.st, origStRef, '回滚后 st 必须严格 === 原引用');
      assert.equal(worldRef.st.pets, origPetsRef, '回滚后 pets 必须严格 === 原引用');
      assert.equal(worldRef.st.pledge, origPledgeRef, '回滚后 pledge 必须严格 === 原引用');
      assert.equal(worldRef.st.pledge.withPetIds, origWithPetIdsRef, '回滚后 withPetIds 必须严格 === 原引用');
      refChecksPassed = true;
      rmdirSync(tmpBlocker);
      unlockedOk = true;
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
      cfgPatch: { departMode: 'auto', moneyEnabled: true, budget: 8000 },
      statePatch: {
        phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0,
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
    world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
    worldRef = world;
    origStRef = world.st;
    origPetsRef = world.st.pets;
    origPledgeRef = world.st.pledge;
    origWithPetIdsRef = world.st.pledge.withPetIds;
    const partyLogBefore = new PartyLog(dir).list();
    let savesAfterUnlock = 0;
    const origSave = world.store.save.bind(world.store);
    world.store.save = (st) => { if (unlockedOk) savesAfterUnlock++; return origSave(st); };
    world.poolProbe = null;
    await world.tick();

    assert.equal(partyHit, true, '完整 tick 必须真实触发 party-status');
    assert.equal(refChecksPassed, true);
    assert.equal(unlockedOk, true, '写权限必须确已恢复');
    assert.equal(savesAfterUnlock, 0, '恢复写权限后同拍绝不得二次保存该批新成员');
    assert.equal(world.st.phase, 'home', '外层 tick 必须零驱动不买票');
    assert.equal(world.st.spent, 0);
    assert.equal(world.st.pledge.withPetIds.includes('pet_b'), false);
    assert.equal(world.st.pets['乙'], undefined);
    assert.equal(world.st.pledge.acceptedAtRealMs, origRealMs);
    assert.equal(world.st.askNoAt, origCoolAt);
    assert.equal(world.st.askNoInviteId, 'f5b0000000000001');
    assert.equal(acks, 0);
    assert.deepEqual(new PartyLog(dir).list(), partyLogBefore, '同行簿不得新增');
    assert.equal(events.some((e) => e.senderKey?.startsWith('pledge-joined-')), false);
    world.stop();

    // 重启后重放补记乙 1/6，甲仍 1/6，时间与冷却保留
    const { world: wRe } = await bootWorld(dir, { hubUrl: 'https://hub.test', nowRef });
    await wRe.claimTakenInvite(await wRe.meetOptionsAsync(), nowRef.cur);
    assert.equal(wRe.st.pets['甲']?.times, 1);
    assert.equal(wRe.st.pets['甲']?.warmth, 6);
    assert.equal(wRe.st.pets['乙']?.times, 1);
    assert.equal(wRe.st.pets['乙']?.warmth, 6);
    assert.equal(wRe.st.pledge.acceptedAtRealMs, origRealMs);
    assert.equal(wRe.st.askNoAt, origCoolAt);
    assert.equal(wRe.st.askNoInviteId, 'f5b0000000000001');
    wRe.stop();
  } finally {
    try { rmdirSync(tmpBlocker); } catch {}
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R3b-5: stayTick 精确满 96h(stayDaysSoFar===4) 普通 depart 卡双回复与换城/换阶段双方向 + 老服双入口 seen 计数===0', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. 精确推进 96 小时并显式断言 stayDaysSoFar === 4，同路径经 stayTick 自然产出普通 depart 卡
    for (const action of ['approve', 'reject']) {
      const dir = mkdtempSync(join(tmpdir(), `jr-358-r3b5-stay4-${action}-`));
      globalThis.fetch = async () => jsonRes({ ok: true, pool: 0, mineTaken: 0, list: [] });
      try {
        const startIso = '2026-12-10T02:00:00Z';
        const nowRef = { cur: new Date(startIso) };
        const { world } = await bootWorld(dir, {
          cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', waitMode: false, moneyEnabled: false },
          nowRef,
          statePatch: {
            phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou', tripHomeId: 'lanzhou',
            stayStartedAt: startIso, stayDateKey: '2026-12-14', decidedOn: '2026-12-13', pledge: null,
          },
        });
        nowRef.cur = new Date(Date.parse(startIso) + 96 * 3_600_000);
        assert.equal(world.stayDaysSoFar(nowRef.cur), 4, '必须精确满 4 天（96 小时）');
        await world.stayTick(nowRef.cur);
        assert.equal(world.st.ask?.kind, 'depart', `${action}: 满 4 天 stayTick 应自然产出普通 depart 卡`);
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

// ==================== R4 · H1–H9 终局产品回归与剩余仓内必测 ====================

test('R4-H1: 停留态通知后共用整趟复核（武夷山家/福州停留/厦门会合/台北2天无mode，双协议×双入口 8000→5000/100 停驶保约零退团 + 8000 正例）', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const proto of ['sight', 'hub']) {
      for (const entry of ['tool', 'panel']) {
        for (const nextAllow of [5000, 100, 8000]) {
          const dir = mkdtempSync(join(tmpdir(), `jr-358-r4h1-${proto}-${entry}-${nextAllow}-`));
          const invId = '1a00000000000001';
          const noticeEntered = makeGate();
          const noticeRelease = makeGate();
          let leaves = 0;
          let moveOnCount = 0;
          let extraTicks = 0;
          let willingLegs = null;
          globalThis.fetch = async (url, init) => {
            const u = String(url);
            if (u.includes('/leave')) { leaves++; return jsonRes({ ok: true, data: {} }); }
            if (init?.method === 'POST' && u.includes('/accept')) {
              return proto === 'hub'
                ? jsonRes({ ok: true, data: { with: '小厦', petId: 'pet_xia', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' } })
                : jsonRes({ ok: true, with: '小厦', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' });
            }
            if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
              const list = [{ id: invId, pet: '小厦', petId: 'pet_xia', from: 'xiamen', to: 'taibei', meet: 'xiamen', days: 2, note: '', pace: 1, mode: '' }];
              return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
            }
            return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
          };
          try {
            const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
            const events = [];
            const world = new JourneyWorld({
              cfg: {
                ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '武夷山',
                ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
                askBeforeDepart: entry === 'panel', departMode: entry === 'panel' ? 'ask_user' : 'auto',
                moneyEnabled: true, budget: 0, payFromLife: false,
              },
              dataDir: dir, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
            });
            seedState(dir, {
              phase: 'staying', hereId: 'fuzhou', homeId: 'wuyishan', tripHomeId: 'wuyishan',
              stayStartedAt: '2026-12-19T02:00:00Z', stayDateKey: '2026-12-20', decidedOn: '2026-12-20', spent: 0,
            });
            if (proto === 'hub') writeHubAuth(dir, 'https://hub.test', 'pet_owner_h1', 'tok_owner_h1', '大肥鱼');
            else writeMeetId(dir);
            writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
            await world.start({
              log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
              pushEvent: async (e) => {
                events.push(e);
                if (e.senderKey === `invite-${invId}`) { noticeEntered.resolve(); await noticeRelease.promise; }
                return { ...e, cursor: events.length, blobs: [] };
              },
              pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
            });
            const origMoveOn = world.moveOn.bind(world);
            world.moveOn = async (...a) => { moveOnCount++; return origMoveOn(...a); };
            const origTick = world.tick.bind(world);
            world.tick = async () => { extraTicks++; return origTick(); };
            const origWilling = world.travelWillingCheck.bind(world);
            world.travelWillingCheck = (inp) => {
              if (inp.kind === 'accept') willingLegs = inp.legs;
              return origWilling(inp);
            };

            let callP;
            if (entry === 'panel') {
              const askR = await world.takeInvite(invId, false);
              assert.ok(!askR.isError, askR.text);
              const a = world.st.ask;
              assert.equal(a?.kind, 'accept');
              callP = world.webUi().invoke('now', 'answerAsk', [true, { askId: a.askId, kind: a.kind, cityId: a.cityId, pledgeInviteId: null }]);
            } else {
              callP = world.takeInvite(invId, true);
            }
            await Promise.race([
              noticeEntered.promise,
              callP.then((r) => { throw new Error(`${proto}/${entry}/${nextAllow} 未进入通知即早退: ${JSON.stringify(r)}`); }),
            ]);
            writeLifeAllowance(dir, nowRef.cur.getTime(), nextAllow);
            noticeRelease.resolve();
            const res = await callP;

            assert.deepEqual(willingLegs?.map((l) => [l.from.id, l.to.id]), [
              ['fuzhou', 'xiamen'],
              ['xiamen', 'taibei'],
              ['taibei', 'wuyishan'],
            ], `${proto}/${entry}/${nextAllow} 停留通知后须按完整三腿复核`);
            assert.equal(leaves, 0, `${proto}/${entry}/${nextAllow} 严禁自动 /leave`);

            if (nextAllow === 8000) {
              assert.ok(!res.askError && !res.isError, `${proto}/${entry} 8000 正例应正常接成`);
              assert.equal(world.st.pledge?.inviteId, invId);
              assert.equal(Boolean(world.st.pledge?.autoPaused), false);
            } else {
              if (entry === 'panel') {
                assert.ok(res.askError, `${proto}/panel/${nextAllow} 应返回冲突提示`);
                assert.doesNotMatch(res.askError, /没成/);
              } else {
                assert.equal(res.outcome, 'accepted_conflict', `${proto}/tool/${nextAllow} 应返回 accepted_conflict`);
              }
              assert.equal(extraTicks, 0, `${proto}/${entry}/${nextAllow} 冲突不得补拍 tick`);
              assert.equal(moveOnCount, 0, `${proto}/${entry}/${nextAllow} 冲突不得触发 moveOn`);
              assert.equal(world.st.spent, 0, `${proto}/${entry}/${nextAllow} 冲突零扣款`);
              assert.equal(world.st.phase, 'staying');
              assert.equal(world.st.pledge?.inviteId, invId, '须保留约定');
              assert.equal(world.st.pledge?.autoPaused, true, '须落盘 autoPaused');
              assert.ok(events.some((e) => e.senderKey === `invite-accept-push-conflict-${invId}`));

              // 后续次日 stayTick 在低档位下仍须停驶保约，不得 dropPledge / moveOn / 购票 / /leave
              nowRef.cur = new Date('2026-12-21T02:00:00Z');
              writeLifeAllowance(dir, nowRef.cur.getTime(), nextAllow);
              // 首拍跨当地零点切日（仅住宿/排表），次拍真正进入离店决策点验证 autoPaused 停驶保约。
              await world.stayTick(nowRef.cur);
              const spentBeforeDecide = world.st.spent;
              await world.stayTick(nowRef.cur);
              assert.equal(world.st.pledge?.inviteId, invId, `${nextAllow} 次日 stayTick 不得清约`);
              assert.equal(world.st.pledge?.autoPaused, true, `${nextAllow} 次日 stayTick 仍须保持 autoPaused`);
              assert.equal(world.st.phase, 'staying');
              assert.equal(world.st.leg, null);
              assert.equal(moveOnCount, 0, `${nextAllow} 次日 stayTick 零 moveOn`);
              assert.equal(world.st.spent, spentBeforeDecide, `${nextAllow} 次日决策零车票扣款`);
              assert.equal(leaves, 0);
            }
            world.stop();
          } finally { rmSync(dir, { recursive: true, force: true }); }
        }
      }
    }
  } finally { globalThis.fetch = origFetch; }
});

test('R4-H2: 在家 auto 通知未决防抢拍 + 降档/迁入冲突暂停约重验整趟（先拍再放 & 先放再拍 + 恢复正例）', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const order of ['tick-during-notice', 'notice-then-tick']) {
      for (const mode of ['drop-5000', 'move-wuyishan', 'keep-8000']) {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-r4h2-${order}-${mode}-`));
        const invId = '2b00000000000002';
        const noticeEntered = makeGate();
        const noticeRelease = makeGate();
        let leaves = 0;
        globalThis.fetch = async (url, init) => {
          const u = String(url);
          if (u.includes('/leave')) { leaves++; return jsonRes({ ok: true, data: {} }); }
          if (init?.method === 'POST' && u.includes('/accept')) {
            return jsonRes({ ok: true, data: { with: '小厦', petId: 'pet_xia', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' } });
          }
          if (u.includes('/v1/journey/invites?') && !u.includes('mine=1')) {
            return jsonRes({ ok: true, data: { list: [{ id: invId, pet: '小厦', petId: 'pet_xia', from: 'xiamen', to: 'taibei', meet: 'xiamen', days: 2, note: '', pace: 1, mode: '' }] } });
          }
          return jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } });
        };
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const startHome = mode === 'move-wuyishan' ? '福州' : '武夷山';
          const startHomeId = mode === 'move-wuyishan' ? 'fuzhou' : 'wuyishan';
          const startAllow = mode === 'move-wuyishan' ? 5000 : 8000;
          const world = new JourneyWorld({
            cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: startHome, hubUrl: 'https://hub.test', departMode: 'auto', moneyEnabled: true, budget: 0 },
            dataDir: dir, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
          });
          seedState(dir, { phase: 'home', hereId: startHomeId, homeId: startHomeId, tripHomeId: startHomeId, spent: 0 });
          writeHubAuth(dir, 'https://hub.test', 'pet_owner_h2', 'tok_owner_h2', '大肥鱼');
          writeLifeAllowance(dir, nowRef.cur.getTime(), startAllow);
          await world.start({
            log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
            pushEvent: async (e) => {
              if (e.senderKey === `invite-${invId}`) { noticeEntered.resolve(); await noticeRelease.promise; }
              return { ...e, cursor: 1, blobs: [] };
            },
            pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
          });
          world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;

          const takeP = world.takeInvite(invId, true);
          await Promise.race([
            noticeEntered.promise,
            takeP.then((r) => { throw new Error(`${order}/${mode} 未进入通知即早退: ${JSON.stringify(r)}`); }),
          ]);
          if (mode === 'drop-5000') writeLifeAllowance(dir, nowRef.cur.getTime(), 5000);
          if (mode === 'move-wuyishan') world.cfg.homeCity = '武夷山';

          if (order === 'tick-during-notice') {
            nowRef.cur = new Date(nowRef.cur.getTime() + 60_000);
            if (mode === 'drop-5000') writeLifeAllowance(dir, nowRef.cur.getTime(), 5000);
            if (mode === 'keep-8000') writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
            await world.tick();
            assert.equal(world.st.phase, 'home', `${order}/${mode} 通知未决期 tick 严禁抢购票`);
            assert.equal(world.st.leg, null);
            assert.equal(world.st.spent, 0);
          }
          noticeRelease.resolve();
          const res = await takeP;
          assert.equal(leaves, 0);

          if (mode === 'keep-8000') {
            assert.equal(res.outcome, 'accepted');
            if (order === 'tick-during-notice') {
              assert.equal(world.st.phase, 'traveling', '未降档正例放行后正常出发');
            }
          } else {
            assert.equal(res.outcome, 'accepted_conflict');
            assert.equal(world.st.phase, 'home');
            assert.equal(world.st.spent, 0);
            assert.equal(world.st.pledge?.autoPaused, true);
            // 下一拍条件仍不满足 → 保持停驶保约
            nowRef.cur = new Date(nowRef.cur.getTime() + 60_000);
            writeLifeAllowance(dir, nowRef.cur.getTime(), 5000);
            await world.tick();
            assert.equal(world.st.phase, 'home', `${order}/${mode} 冲突未解除下拍严禁购票`);
            assert.equal(world.st.spent, 0);
            assert.equal(world.st.pledge?.inviteId, invId);
            assert.equal(leaves, 0);
            // 恢复 8000 后下拍自动清 autoPaused 并放行去厦门
            writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
            await world.tick();
            assert.equal(world.st.phase, 'traveling', '条件恢复后须清 autoPaused 放行');
            assert.equal(world.st.leg?.toId, 'xiamen');
            assert.equal(Boolean(world.st.pledge?.autoPaused), false);
          }
          world.stop();
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }
    }
  } finally { globalThis.fetch = origFetch; }
});

test('R4-H3: 通知期真实 life-public.json 忙碌（双阶段×双入口×双协议）与停留生病均走 accepted_conflict 零 depart/零 pendingDepart', async () => {
  const origFetch = globalThis.fetch;
  try {
    const cases = [];
    for (const proto of ['sight', 'hub']) {
      for (const phase of ['home', 'staying']) {
        for (const entry of ['tool', 'panel']) cases.push({ proto, phase, entry, kind: 'busy' });
      }
      cases.push({ proto, phase: 'staying', entry: 'panel', kind: 'sick' });
    }
    for (const c of cases) {
      const dir = mkdtempSync(join(tmpdir(), `jr-358-r4h3-${c.proto}-${c.phase}-${c.entry}-${c.kind}-`));
      const invId = '3c00000000000003';
      const noticeEntered = makeGate();
      const noticeRelease = makeGate();
      let departCalls = 0;
      let extraTicks = 0;
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST' && u.includes('/accept')) {
          return c.proto === 'hub'
            ? jsonRes({ ok: true, data: { with: '小周', petId: 'pet_z', to: 'chengdu', meet: 'xian', days: 2, note: '', mode: '' } })
            : jsonRes({ ok: true, with: '小周', to: 'chengdu', meet: 'xian', days: 2, note: '', mode: '' });
        }
        if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
          const list = [{ id: invId, pet: '小周', petId: 'pet_z', from: 'xian', to: 'chengdu', meet: 'xian', days: 2, note: '', pace: 1, mode: '' }];
          return c.proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
        }
        return c.proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
      };
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const events = [];
        const world = new JourneyWorld({
          cfg: {
            ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州',
            ...(c.proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
            askBeforeDepart: c.entry === 'panel', departMode: c.entry === 'panel' ? 'ask_user' : 'auto',
            moneyEnabled: true, budget: 0,
          },
          dataDir: dir, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
        });
        seedState(dir, {
          phase: c.phase, hereId: c.phase === 'home' ? 'lanzhou' : 'tianshui', homeId: 'lanzhou', tripHomeId: 'lanzhou',
          ...(c.phase === 'staying' ? { stayStartedAt: '2026-12-19T02:00:00Z', stayDateKey: '2026-12-20', decidedOn: '2026-12-20' } : {}),
          spent: 0,
        });
        if (c.proto === 'hub') writeHubAuth(dir, 'https://hub.test', 'pet_owner_h3', 'tok_owner_h3', '大肥鱼');
        else writeMeetId(dir);
        writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
        await world.start({
          log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
          pushEvent: async (e) => {
            events.push(e);
            if (e.senderKey === `invite-${invId}`) { noticeEntered.resolve(); await noticeRelease.promise; }
            return { ...e, cursor: events.length, blobs: [] };
          },
          pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
        });
        const origDepart = world.depart.bind(world);
        world.depart = async (...a) => { departCalls++; return origDepart(...a); };
        const origTick = world.tick.bind(world);
        world.tick = async () => { extraTicks++; return origTick(); };

        let callP;
        if (c.entry === 'panel') {
          await world.takeInvite(invId, false);
          const a = world.st.ask;
          callP = world.webUi().invoke('now', 'answerAsk', [true, { askId: a.askId, kind: a.kind, cityId: a.cityId, pledgeInviteId: null }]);
        } else {
          callP = world.takeInvite(invId, true);
        }
        await Promise.race([
          noticeEntered.promise,
          callP.then((r) => { throw new Error(`${c.proto}/${c.phase}/${c.entry}/${c.kind} 未进入通知即早退: ${JSON.stringify(r)}`); }),
        ]);
        if (c.kind === 'busy') writeLifeBusy(dir, nowRef.cur.getTime(), 30, 8000);
        else writeLifeSick(dir, nowRef.cur.getTime(), 30, 8000);
        noticeRelease.resolve();
        const res = await callP;

        const tag = `${c.proto}/${c.phase}/${c.entry}/${c.kind}`;
        if (c.entry === 'panel') {
          assert.ok(res.askError, `${tag}: 必须返回冲突文案`);
          assert.doesNotMatch(res.askError, /没成/);
        } else {
          assert.equal(res.outcome, 'accepted_conflict', `${tag}: 必须返回 accepted_conflict`);
        }
        assert.equal(departCalls, 0, `${tag}: 零 depart`);
        assert.equal(world.st.pendingDepart, null, `${tag}: 零 pendingDepart`);
        assert.equal(extraTicks, 0, `${tag}: 零补拍`);
        assert.equal(world.st.spent, 0, `${tag}: 零购票`);
        assert.equal(world.st.pledge?.autoPaused, true, `${tag}: 落盘 autoPaused`);
        assert.ok(events.some((e) => e.senderKey === `invite-accept-push-conflict-${invId}`));
        world.stop();
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  } finally { globalThis.fetch = origFetch; }
});

test('R4-H4: 真实 dist/webui.js now 面板在 s.ask 为空时仍可见展示冲突提示条（排除 hidden），有新卡 B 时完整保留 B 按钮与内容', async () => {
  class MiniNode {
    constructor(tag) {
      this.tagName = String(tag).toUpperCase();
      this.children = []; this.className = ''; this.textContent = '';
      this.dataset = {}; this.handlers = {}; this.style = {}; this.hidden = false; this.disabled = false;
    }
    append(...ns) { for (const n of ns) if (n != null) this.children.push(typeof n === 'string' ? Object.assign(new MiniNode('#text'), { textContent: n }) : n); }
    appendChild(n) { this.append(n); return n; }
    replaceChildren(...ns) { this.children = []; this.append(...ns); }
    setAttribute(k, v) { this[k] = v; }
    addEventListener(t, fn) { (this.handlers[t] || (this.handlers[t] = [])).push(fn); }
    visibleText() {
      if (this.hidden) return '';
      if (!this.children.length) return this.textContent;
      return this.children.map((c) => (c.visibleText ? c.visibleText() : '')).join(' ');
    }
    all(pred, out = []) { if (pred(this)) out.push(this); for (const c of this.children) c.all?.(pred, out); return out; }
  }
  const prevDoc = globalThis.document;
  globalThis.document = {
    createElement: (t) => new MiniNode(t),
    createTextNode: (t) => Object.assign(new MiniNode('#text'), { textContent: t }),
    createDocumentFragment: () => new MiniNode('#frag'),
  };
  try {
    const bundle = (await import(`../dist/webui.js?r4h4=${Date.now()}`)).default;
    const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
    const baseSnap = {
      mode: 'home', guideSeen: true,
      place: { id: 'lanzhou', name: '兰州', region: '甘肃', tz: 'Asia/Shanghai', lat: 36, lon: 103 },
      home: '兰州', leg: null, weather: null, plan: null, schedule: null, meet: null,
      recentPhotos: [], wishes: [], stayed: [], stats: { trips: 0, cities: 0, km: 0 },
      ask: { askId: 'ask-h4-1', kind: 'accept', cityId: 'xian', pledgeInviteId: null, city: '西安', days: 2, withPet: '小周', note: '', line: '确认接小周的约？' },
    };
    const makeCtx = (root, invoke) => ({
      pageId: 'world:journey', panelId: 'now', language: 'zh', root,
      signal: { aborted: false, addEventListener() {} }, invoke,
      invokeBinary: async () => new Blob(), pickPath: async () => null, setConfig: async () => '',
      interval: () => ({ dispose() {} }), timeout: () => ({ dispose() {} }), frame: () => ({ dispose() {} }),
      own: (d) => d, memo: { get: (_k, f) => f, set() {} }, guardLeave: () => ({ dispose() {} }),
      scope: {}, mountSlot: async () => ({ dispose() {} }), ui: {}, refresh: async () => {},
    });

    // 无剩余卡：ask=null 但 askError 非空 → 可见文本含冲突文案、不含「没成」、零确认按钮
    const r1 = new MiniNode('div');
    let step1 = 0;
    await bundle.panels.now.mount(makeCtx(r1, async (m) => {
      if (m === 'answerAsk') return { ...baseSnap, ask: null, askError: '接约已提交，但通知期间已停止自动发车，请手动核对处理。' };
      return step1++ === 0 ? baseSnap : { ...baseSnap, ask: null };
    }));
    await flush();
    r1.all((n) => n.tagName === 'BUTTON' && n.textContent.includes('好'))[0].handlers.click[0]();
    await flush();
    const vis1 = r1.visibleText();
    assert.match(vis1, /已提交/);
    assert.match(vis1, /停止/);
    assert.match(vis1, /核对/);
    assert.doesNotMatch(vis1, /没成/);
    assert.equal(r1.all((n) => !n.hidden && n.tagName === 'BUTTON' && (n.textContent === '好' || n.textContent.includes('不好'))).length, 0);

    // 有新卡 B：保留 B 内容与按钮，同时展示冲突提示
    const r2 = new MiniNode('div');
    const cardB = { askId: 'ask-h4-b', kind: 'accept', cityId: 'beijing', pledgeInviteId: null, city: '北京', days: 3, withPet: '新同伴', note: '', line: '确认接北京新卡 B？' };
    await bundle.panels.now.mount(makeCtx(r2, async (m) => (
      m === 'answerAsk' ? { ...baseSnap, ask: cardB, askError: '旧约已提交但发生冲突，已保留新卡。' } : baseSnap
    )));
    await flush();
    r2.all((n) => n.tagName === 'BUTTON' && n.textContent.includes('好'))[0].handlers.click[0]();
    await flush();
    const vis2 = r2.visibleText();
    assert.match(vis2, /确认接北京新卡 B/);
    assert.match(vis2, /已保留新卡/);
    assert.equal(r2.all((n) => n.tagName === 'BUTTON' && (n.textContent === '好' || n.textContent.includes('不好'))).length, 2);
  } finally { globalThis.document = prevDoc; }
});

test('R4-H5: 查单/POST 404/500 并发搬家（家中迁天水 & 停留搬北京）—— 原审批直捕 rejected、place.id 与两读一致、停留保 tripHomeId', async () => {
  const origFetch = globalThis.fetch;
  try {
    for (const proto of ['sight', 'hub']) {
      for (const phase of ['home', 'staying']) {
        for (const failAt of ['list', 'post']) {
          for (const statusCode of [404, 500]) {
            const dir = mkdtempSync(join(tmpdir(), `jr-358-r4h5-${proto}-${phase}-${failAt}-${statusCode}-`));
            const invId = '4d00000000000004';
            let postCalls = 0;
            let worldRef = null;
            globalThis.fetch = async (url, init) => {
              const u = String(url);
              if (init?.method === 'POST' && u.includes('/accept')) {
                postCalls++;
                if (failAt === 'post') {
                  worldRef.cfg.homeCity = phase === 'home' ? '天水' : '北京';
                  return jsonRes({ ok: false, error: `server ${statusCode}` }, statusCode);
                }
                return proto === 'hub'
                  ? jsonRes({ ok: true, data: { with: '小周', petId: 'pet_z', to: 'chengdu', days: 2, note: '', mode: '' } })
                  : jsonRes({ ok: true, with: '小周', to: 'chengdu', days: 2, note: '', mode: '' });
              }
              if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
                if (failAt === 'list') {
                  worldRef.cfg.homeCity = phase === 'home' ? '天水' : '北京';
                  return jsonRes({ ok: false, error: `list ${statusCode}` }, statusCode);
                }
                const list = [{ id: invId, pet: '小周', petId: 'pet_z', from: 'xian', to: 'chengdu', days: 2, note: '', pace: 1, mode: '' }];
                return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
              }
              return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
            };
            try {
              const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
              const { world } = await bootWorld(dir, {
                ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
                cfgPatch: { homeCity: '兰州', askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: false },
                nowRef,
                statePatch: {
                  phase, hereId: phase === 'home' ? 'lanzhou' : 'tianshui', homeId: 'lanzhou', tripHomeId: 'lanzhou',
                  askSeq: 1,
                  ask: { askId: 'ask-h5', kind: 'accept', cityId: 'chengdu', days: 2, inviteId: invId, withPet: '小周', note: '', askedAt: nowRef.cur.toISOString(), pledgeInviteId: null, originPhase: phase, originCityId: phase === 'home' ? 'lanzhou' : 'tianshui', requireAskId: true },
                },
              });
              worldRef = world;
              // K6/H5：直捕原审批内部那一次 takeInvite 返回的 outcome（不额外发第二遍请求）。
              let origOutcome = null;
              const origTake = world.takeInvite.bind(world);
              world.takeInvite = async (...args) => { const out = await origTake(...args); origOutcome = out.outcome; return out; };
              const takeCheck = await world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-h5', kind: 'accept', cityId: 'chengdu', pledgeInviteId: null }]);
              const board = await world.webUi().invoke('invite', 'board', []);
              const plan = await world.webUi().invoke('invite', 'plan', ['西安', '']);
              const tag = `${proto}/${phase}/${failAt}/${statusCode}`;
              assert.equal(origOutcome, 'rejected', `${tag} 原审批内 takeInvite outcome 必须为 rejected`);
              assert.equal(takeCheck.place.id, 'tianshui', `${tag} place.id 不符`);
              assert.equal(board.here.id, takeCheck.place.id);
              assert.equal(plan.here.id, takeCheck.place.id);
              if (phase === 'staying') {
                assert.equal(world.st.homeId, 'beijing', `${tag} homeId 须同步为 beijing`);
                assert.equal(world.st.tripHomeId, 'lanzhou', `${tag} 停留同步家必须冻结 tripHomeId`);
              }
              assert.equal(postCalls, failAt === 'list' ? 0 : 1, `${tag} POST 次数不符`);
              assert.equal(world.st.pledge, null);
              assert.equal(world.st.spent ?? 0, 0);
              world.stop();
            } finally { rmSync(dir, { recursive: true, force: true }); }
          }
        }
      }
    }
  } finally { globalThis.fetch = origFetch; }
});

test('R4-H6: 迁入西安会合点或成都终点不等下拍立即 goTo 该城（闲/忙）—— 三处清失效绑定卡、推冲突、保约、不动无关新卡、零票零 leave', async () => {
  const origFetch = globalThis.fetch;
  let leaves = 0;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/leave')) leaves++;
    return jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } });
  };
  try {
    for (const target of ['西安', '成都']) {
      for (const busy of [false, true]) {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-r4h6-${busy ? 'b' : 'i'}-`));
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const events = [];
          const { world } = await bootWorld(dir, {
            hubUrl: 'https://hub.test', events, nowRef,
            cfgPatch: { homeCity: '兰州', departMode: 'ask_user', askBeforeDepart: true, moneyEnabled: true, budget: 8000 },
            statePatch: {
              phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0,
              pledge: { cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null, days: 2, withPet: '小满', withPets: ['小满'], inviteId: '5e00000000000005', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
              askSeq: 1,
              ask: { askId: 'ask-bound-h6', kind: 'depart', cityId: 'xian', days: null, inviteId: null, withPet: null, note: null, askedAt: nowRef.cur.toISOString(), pledgeInviteId: '5e00000000000005', originPhase: 'home', originCityId: 'lanzhou', requireAskId: true },
              pendingDepart: { kind: 'depart', toId: 'xian', modeId: null, modeWord: null, afterMs: nowRef.cur.getTime() + 60_000, reason: 'busy', pledgeInviteId: '5e00000000000005', originPhase: 'home', originCityId: 'lanzhou' },
            },
          });
          if (busy) writeLifeBusy(dir, nowRef.cur.getTime(), 30, 8000);
          world.cfg.homeCity = target;
          const res = await toolOf(world, 'journey_go_to').handler({ city: target });
          assert.equal(res.isError, true, `${target}/${busy} 必拦`);
          assert.equal(world.st.ask, null, `${target}/${busy} 内存失效绑定卡立即清`);
          assert.equal((await world.webUi().invoke('now', 'snapshot', [])).ask, null, `${target}/${busy} 面板立即清`);
          assert.equal(new StateStore(dir).load(target === '西安' ? 'xian' : 'chengdu').state.ask, null, `${target}/${busy} 磁盘立即清`);
          assert.equal(world.st.pendingDepart, null);
          assert.equal(world.st.pledge?.inviteId, '5e00000000000005');
          assert.equal(world.st.spent, 0);
          assert.equal(leaves, 0);
          assert.ok(events.some((e) => e.type === 'journey.pledge' && e.senderKey?.startsWith('pledge-home-conflict-')));
          world.stop();
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }
    }
    // 对照：无关新卡不被清
    const dirKeep = mkdtempSync(join(tmpdir(), 'jr-358-r4h6-keep-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dirKeep, {
        cfgPatch: { homeCity: '兰州', departMode: 'ask_user' }, nowRef,
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
          pledge: { cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null, days: 2, withPet: '小满', withPets: ['小满'], inviteId: '5e00000000000006', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
          askSeq: 2,
          ask: { askId: 'ask-other-new', kind: 'accept', cityId: 'wuhan', days: 2, inviteId: 'other00000000001', withPet: '他', note: '', askedAt: nowRef.cur.toISOString(), pledgeInviteId: null, originPhase: 'home', originCityId: 'lanzhou', requireAskId: true },
        },
      });
      world.cfg.homeCity = '西安';
      await toolOf(world, 'journey_go_to').handler({ city: '西安' });
      assert.equal(world.st.ask?.askId, 'ask-other-new', '无关新卡绝不能被误清');
      world.stop();
    } finally { rmSync(dirKeep, { recursive: true, force: true }); }
  } finally { globalThis.fetch = origFetch; }
});

test('R4-H7: 四人及六人不同名旧档迁移防重记、纯在场丁补 1/6、现代四人档维持 1/6、同名分批与同批均 2/12', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. 四人与六人不同名旧档（丢 ack，移去 rememberedPetIds 与 askSeq，保留 withPets 3 名与 PartyLog 全名单）
    for (const count of [4, 6]) {
      const names = ['甲', '乙', '丙', '丁', '戊', '己'].slice(0, count);
      const list = names.map((pet, i) => ({ id: `6f0000000000000${count}`, pet, petId: `pet_m${count}_${i + 1}`, to: 'xian', days: 2, note: '', mode: '' }));
      const dir = mkdtempSync(join(tmpdir(), `jr-358-r4h7-${count}-`));
      globalThis.fetch = async (url) => {
        if (String(url).includes('mine=1')) return jsonRes({ ok: true, data: { list } });
        if (String(url).includes('/invites/ack')) return jsonRes({ ok: false, error: 'drop ack' }, 500);
        return jsonRes({ ok: true, data: { pool: 1, mineTaken: 1, list: [] } });
      };
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const { world } = await bootWorld(dir, { hubUrl: 'https://hub.test', nowRef, statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' } });
        await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
        world.stop();

        // 模拟老版本存档（仅 3 展示名，缺 rememberedPetIds / askSeq）
        const sf = join(dir, 'journey-state.json');
        const raw = JSON.parse(readFileSync(sf, 'utf8'));
        assert.equal(raw.pledge.withPets.length, 3);
        assert.equal(raw.pledge.withPetIds.length, count);
        delete raw.pledge.rememberedPetIds;
        delete raw.pledge.legacyUnverifiedPetIds;
        delete raw.askSeq;
        writeFileSync(sf, JSON.stringify(raw), 'utf8');

        const { world: wRe } = await bootWorld(dir, { hubUrl: 'https://hub.test', nowRef });
        await wRe.claimTakenInvite(await wRe.meetOptionsAsync(), nowRef.cur);
        for (const n of names) {
          assert.equal(wRe.st.pets[n]?.times, 1, `${count}人旧档重放后 ${n} 必须维持 times=1`);
          assert.equal(wRe.st.pets[n]?.warmth, 6, `${count}人旧档重放后 ${n} 必须维持 warmth=6`);
        }
        assert.equal(wRe.st.pledge.legacyUnverifiedPetIds, undefined, '全部核实后待核列表应清空');
        assert.equal(wRe.st.pledge.rememberedPetIds.length, count);
        wRe.stop();

        // 现代档再重放仍维持 1/6
        const { world: wMod } = await bootWorld(dir, { hubUrl: 'https://hub.test', nowRef });
        await wMod.claimTakenInvite(await wMod.meetOptionsAsync(), nowRef.cur);
        assert.equal(wMod.st.pets['丁']?.times, 1);
        assert.equal(wMod.st.pets['丁']?.warmth, 6);
        wMod.stop();
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }

    // 2. 纯在场丁（无记忆、不在 PartyLog）旧档重启认领补 1/6
    const dirPure = mkdtempSync(join(tmpdir(), 'jr-358-r4h7-pure-'));
    globalThis.fetch = async (url) => {
      if (String(url).includes('mine=1')) {
        return jsonRes({ ok: true, data: { list: [
          { id: '6f00000000000099', pet: '甲', petId: 'p1', to: 'xian', days: 2, note: '', mode: '' },
          { id: '6f00000000000099', pet: '乙', petId: 'p2', to: 'xian', days: 2, note: '', mode: '' },
          { id: '6f00000000000099', pet: '丙', petId: 'p3', to: 'xian', days: 2, note: '', mode: '' },
          { id: '6f00000000000099', pet: '丁', petId: 'p4', to: 'xian', days: 2, note: '', mode: '' },
        ] } });
      }
      return jsonRes({ ok: true, data: {} });
    };
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      new PartyLog(dirPure).add({ id: '6f00000000000099', pets: ['甲', '乙', '丙'], days: 2, at: nowRef.cur.toISOString(), city: '西安' });
      const { world } = await bootWorld(dirPure, {
        hubUrl: 'https://hub.test', nowRef,
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
          claimedInvites: ['6f00000000000099'],
          pets: {
            '甲': { times: 1, warmth: 6, firstMet: '2026-12-20', lastMet: '2026-12-20' },
            '乙': { times: 1, warmth: 6, firstMet: '2026-12-20', lastMet: '2026-12-20' },
            '丙': { times: 1, warmth: 6, firstMet: '2026-12-20', lastMet: '2026-12-20' },
          },
          pledge: { cityId: 'xian', days: 2, withPet: '甲', withPets: ['甲', '乙', '丙'], withPetIds: ['p1', 'p2', 'p3', 'p4'], inviteId: '6f00000000000099', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
        },
      });
      await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
      assert.equal(world.st.pets['丁']?.times, 1, '纯在场丁必须补记 1/6');
      assert.equal(world.st.pets['丁']?.warmth, 6);
      assert.equal(world.st.pets['甲']?.times, 1);
      world.stop();
    } finally { rmSync(dirPure, { recursive: true, force: true }); }

    // 3. 同名分批增员与同批等值（2/12）
    const dirSplit = mkdtempSync(join(tmpdir(), 'jr-358-r4h7-split-'));
    let phase = 1;
    globalThis.fetch = async (url) => {
      if (String(url).includes('mine=1')) {
        const list = phase === 1
          ? [{ id: '6f00000000000088', pet: '同名', petId: 'dup_1', to: 'xian', days: 2, note: '', mode: '' }]
          : [
              { id: '6f00000000000088', pet: '同名', petId: 'dup_1', to: 'xian', days: 2, note: '', mode: '' },
              { id: '6f00000000000088', pet: '同名', petId: 'dup_2', to: 'xian', days: 2, note: '', mode: '' },
            ];
        return jsonRes({ ok: true, data: { list } });
      }
      return jsonRes({ ok: true, data: {} });
    };
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dirSplit, { hubUrl: 'https://hub.test', nowRef, statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou' } });
      await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
      assert.equal(world.st.pets['同名']?.times, 1);
      phase = 2;
      await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
      assert.equal(world.st.pets['同名']?.times, 2);
      assert.equal(world.st.pets['同名']?.warmth, 12);
      await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
      assert.equal(world.st.pets['同名']?.times, 2, '重放不再累加');
      world.stop();
    } finally { rmSync(dirSplit, { recursive: true, force: true }); }
  } finally { globalThis.fetch = origFetch; }
});

test('R4-G8-Remaining: T1 双写+board 同序零 POST、T2 真实二人等伴、T5 真实拒X搬家冷启增员冷却、跨日双键提醒、带约 119999/120000ms 宽限与停留终点到达', async () => {
  const origFetch = globalThis.fetch;
  try {
    // T1: 同一受阻状态逐次调工具/面板/board 比对且零 POST；非 called 无「他叫回来」；停留留空两写发 here.id
    let invitePosts = [];
    globalThis.fetch = async (url, init) => {
      if (init?.method === 'POST' && String(url).includes('/invite')) { invitePosts.push(parseBody(init)); return jsonRes({ ok: true, id: `t10000000000000${invitePosts.length}` }); }
      return jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
    };
    const dirT1 = mkdtempSync(join(tmpdir(), 'jr-358-r4t1-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dirT1, {
        meetUrl: 'https://sight.test', nowRef, cfgPatch: { moneyEnabled: false },
        statePatch: { phase: 'staying', hereId: 'xian', homeId: 'lanzhou', tripHomeId: 'lanzhou', returning: true, returnReason: 'done' },
      });
      const beforePosts = invitePosts.length;
      const bRet = await world.webUi().invoke('invite', 'board', []);
      const tRet = await toolOf(world, 'journey_invite').handler({ to: '成都', days: 2 });
      const pRet = await world.inviteFromPanel(['成都', '', 2, '', '']);
      assert.ok(bRet.canPost && tRet.isError && !pRet.ok);
      assert.equal(bRet.canPost, tRet.text);
      assert.equal(bRet.canPost, pRet.text, '三入口受阻理由须逐字一致');
      assert.doesNotMatch(bRet.canPost, /他叫回来/);
      assert.equal(invitePosts.length, beforePosts, '受阻态零 POST');

      world.st = { ...world.st, returning: false, returnReason: null };
      const plStayHome = await world.webUi().invoke('invite', 'plan', ['兰州', '']);
      assert.equal(plStayHome.ok, false); assert.ok(plStayHome.reason); assert.equal(plStayHome.atHome, false);
      const plSame = await world.webUi().invoke('invite', 'plan', ['西安', '']);
      assert.equal(plSame.ok, false); assert.ok(plSame.reason); assert.equal(plSame.atHome, false);
      await toolOf(world, 'journey_invite').handler({ to: '成都', days: 2, meet: '' });
      await world.inviteFromPanel(['成都', '', 2, '', '']);
      assert.deepEqual(invitePosts.slice(-2).map((p) => p.meet), ['xian', 'xian'], '停留留空双写均发 here.id');
      world.stop();
    } finally { rmSync(dirT1, { recursive: true, force: true }); }

    // T2: 真实增员成两人约后，首日查空(arrived=0)零 moveOn，次日仅 1 人到达恰 moveOn 1 次
    const dirWait = mkdtempSync(join(tmpdir(), 'jr-358-r4t2-wait-'));
    let dayIdx = 1;
    let statusHits = 0;
    let lastArrivedLen = -1;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('mine=1')) {
        return jsonRes({ ok: true, data: { list: [
          { id: '7a00000000000001', pet: '甲', petId: 'p_a', to: 'chengdu', meet: 'xian', days: 2, note: '', mode: '' },
          { id: '7a00000000000001', pet: '乙', petId: 'p_b', to: 'chengdu', meet: 'xian', days: 2, note: '', mode: '' },
        ] } });
      }
      if (u.includes('party-status')) {
        statusHits++;
        const members = dayIdx === 1
          ? [
              { petId: 'p_a', displayName: '甲', partyStatus: 'joined', profile: { cityId: 'zhengzhou', phase: 'staying' } },
              { petId: 'p_b', displayName: '乙', partyStatus: 'joined', profile: { cityId: 'zhengzhou', phase: 'staying' } },
            ]
          : [
              { petId: 'p_a', displayName: '甲', partyStatus: 'joined', profile: { cityId: 'xian', phase: 'staying' } },
              { petId: 'p_b', displayName: '乙', partyStatus: 'joined', profile: { cityId: 'zhengzhou', phase: 'staying' } },
            ];
        lastArrivedLen = members.filter((m) => m.profile.cityId === 'xian').length;
        return jsonRes({ ok: true, data: { inviteStatus: 'open', serverNow: dayIdx === 1 ? '2026-12-20T02:00:00Z' : '2026-12-21T02:00:00Z', members } });
      }
      return jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } });
    };
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dirWait, {
        hubUrl: 'https://hub.test', nowRef, cfgPatch: { moneyEnabled: false, departMode: 'auto' },
        statePatch: { phase: 'staying', hereId: 'xian', homeId: 'lanzhou', tripHomeId: 'lanzhou', stayStartedAt: '2026-12-19T02:00:00Z', stayDateKey: '2026-12-20', decidedOn: '2026-12-19' },
      });
      await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
      assert.equal(world.st.pledge?.withPetIds?.length, 2, '须经真实响应增员为两人约');
      let moveOns = 0;
      const origMove = world.moveOn.bind(world);
      world.moveOn = async (...a) => { moveOns++; return origMove(...a); };
      const partyResults = [];
      const origCheckPs = world.checkPartyStatus.bind(world);
      world.checkPartyStatus = async (...a) => { const r = await origCheckPs(...a); partyResults.push(r); return r; };
      await world.stayTick(nowRef.cur);
      assert.ok(statusHits >= 1 && partyResults.length >= 1, '首日须真实调用 checkPartyStatus');
      assert.notEqual(partyResults.at(-1).mode, 'error', '首日查空不得落入 error 兜底');
      assert.equal(partyResults.at(-1).arrivedNames?.length ?? 0, 0, '首日实际返回到场名单必须为 0');
      assert.equal(moveOns, 0, '首日零 moveOn');

      dayIdx = 2;
      nowRef.cur = new Date('2026-12-21T02:00:00Z');
      await world.stayTick(nowRef.cur);
      if (moveOns === 0) await world.stayTick(nowRef.cur);
      assert.notEqual(partyResults.at(-1).mode, 'error');
      assert.equal(partyResults.at(-1).arrivedNames?.length, 1, '次日实际返回到场名单必须为 1');
      assert.equal(moveOns, 1, '次日仅一人到达恰 moveOn 一次');
      world.stop();
    } finally { rmSync(dirWait, { recursive: true, force: true }); }

    // T5: 真实拒 X → 搬天水重启 → mine 增乙 → 24h-1ms 不问 / 24h 新 ID 问一次
    const dirCool = mkdtempSync(join(tmpdir(), 'jr-358-r4t5-cool-'));
    globalThis.fetch = async (url) => {
      if (String(url).includes('mine=1')) {
        return jsonRes({ ok: true, data: { list: [
          { id: '8b00000000000001', pet: '甲', petId: 'p1', to: 'chengdu', days: 2, note: '', mode: '' },
          { id: '8b00000000000001', pet: '乙', petId: 'p2', to: 'chengdu', days: 2, note: '', mode: '' },
        ] } });
      }
      return jsonRes({ ok: true, data: { pool: 1, mineTaken: 1, list: [] } });
    };
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dirCool, {
        hubUrl: 'https://hub.test', nowRef, cfgPatch: { homeCity: '兰州', askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: false },
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', claimedInvites: ['8b00000000000001'],
          pets: { '甲': { times: 1, warmth: 6, firstMet: '2026-12-20', lastMet: '2026-12-20' } },
          pledge: { cityId: 'chengdu', days: 2, withPet: '甲', withPets: ['甲'], withPetIds: ['p1'], rememberedPetIds: ['p1'], inviteId: '8b00000000000001', acceptedAt: nowRef.cur.toISOString(), acceptedAtRealMs: nowRef.cur.getTime(), arrivedAt: null },
        },
      });
      // 接受 → +1min 拒绝 → +1min 搬天水重启增乙，三操作不同时间戳验字段不变。
      nowRef.cur = new Date(nowRef.cur.getTime() + 60_000);
      await world.askToDepart(nowRef.cur);
      const a1 = world.st.ask;
      await world.webUi().invoke('now', 'answerAsk', [false, { askId: a1.askId, kind: a1.kind, cityId: a1.cityId, pledgeInviteId: a1.pledgeInviteId }]);
      const savedNoAt = world.st.askNoAt;
      const savedAcc = world.st.pledge.acceptedAt;
      const savedAccReal = world.st.pledge.acceptedAtRealMs;
      world.stop();

      nowRef.cur = new Date(nowRef.cur.getTime() + 60_000);
      const { world: w2 } = await bootWorld(dirCool, { hubUrl: 'https://hub.test', nowRef, cfgPatch: { homeCity: '天水', askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: false } });
      await w2.claimTakenInvite(await w2.meetOptionsAsync(), nowRef.cur);
      assert.ok(w2.st.pledge.withPetIds.includes('p2'), '必须真实增员乙');
      assert.equal(w2.st.askNoAt, savedNoAt);
      assert.equal(w2.st.askNoInviteId, '8b00000000000001');
      assert.equal(w2.st.pledge.acceptedAt, savedAcc);
      assert.equal(w2.st.pledge.acceptedAtRealMs, savedAccReal);
      assert.ok(Date.parse(savedNoAt) > Date.parse(savedAcc) && nowRef.cur.getTime() > Date.parse(savedNoAt), '三操作时间必须严格递增');
      nowRef.cur = new Date(Date.parse(savedNoAt) + ASK_COOLDOWN_MS - 1);
      await w2.tick();
      assert.equal(w2.st.ask, null, '24h-1ms 不得再问');
      nowRef.cur = new Date(Date.parse(savedNoAt) + ASK_COOLDOWN_MS);
      await w2.tick();
      assert.ok(w2.st.ask && w2.st.ask.askId !== a1.askId && w2.st.ask.pledgeInviteId === '8b00000000000001', '满 24h 新 askId 重问');
      w2.stop();
    } finally { rmSync(dirCool, { recursive: true, force: true }); }

    // 跨日双键提醒 + 带真实 X+M 与 life-public.json 占位活动解除的 119999ms/120000ms 宽限
    const dirGrace = mkdtempSync(join(tmpdir(), 'jr-358-r4t5-grace-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const events = [];
      const { world } = await bootWorld(dirGrace, {
        events, nowRef, cfgPatch: { homeCity: '兰州', departMode: 'pet_decide', moneyEnabled: false },
        statePatch: {
          phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
          pledge: { cityId: 'chengdu', meetCityId: 'xian', meetArrivedAt: null, days: 2, withPet: '小满', withPets: ['小满'], inviteId: '9c00000000000001', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
        },
      });
      await world.tick();
      nowRef.cur = new Date('2026-12-21T02:00:00Z');
      await world.tick();
      const remKeys = [...new Set(events.filter((e) => e.senderKey?.startsWith('depart-reminder-')).map((e) => e.senderKey))];
      assert.equal(remKeys.length, 2, '同实例跨日须有两条不同提醒键');

      world.cfg.departMode = 'auto';
      writeLifeBusy(dirGrace, nowRef.cur.getTime(), 5, 8000);
      await world.tick();
      assert.equal(world.st.phase, 'home');
      nowRef.cur = new Date(nowRef.cur.getTime() + 6 * 60_000);
      writeLifeAllowance(dirGrace, nowRef.cur.getTime(), 8000);
      world.bootedAt = nowRef.cur.getTime() - (BOOT_GRACE_MS - 1);
      await world.tick();
      assert.equal(world.st.phase, 'home', '119999ms 宽限期内不得出发');
      world.bootedAt = nowRef.cur.getTime() - BOOT_GRACE_MS;
      await world.tick();
      assert.equal(world.st.phase, 'traveling', '满 120000ms 放行');
      assert.equal(world.st.leg?.toId, 'xian');
      world.stop();
    } finally { rmSync(dirGrace, { recursive: true, force: true }); }

    // 停留已在外地终点经真实 mine 认领正常记 arrivedAt、零假票零 leave
    const dirArr = mkdtempSync(join(tmpdir(), 'jr-358-r4t5-arr-'));
    let arrLeaves = 0;
    globalThis.fetch = async (url) => {
      if (String(url).includes('/leave')) arrLeaves++;
      if (String(url).includes('mine=1')) {
        return jsonRes({ ok: true, data: { list: [{ id: '9d00000000000002', pet: '小北', petId: 'p_nb', to: 'chengdu', days: 2, note: '', mode: '' }] } });
      }
      return jsonRes({ ok: true, data: {} });
    };
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(dirArr, {
        hubUrl: 'https://hub.test', nowRef, cfgPatch: { homeCity: '兰州', moneyEnabled: false },
        statePatch: { phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou', tripHomeId: 'lanzhou' },
      });
      await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
      assert.equal(world.st.pledge?.cityId, 'chengdu');
      assert.ok(world.st.pledge?.arrivedAt, '停留外地终点真实 mine 须记 arrivedAt');
      assert.equal(world.st.leg, null);
      assert.equal(arrLeaves, 0);
      world.stop();
    } finally { rmSync(dirArr, { recursive: true, force: true }); }
  } finally { globalThis.fetch = origFetch; }
});

// ==================== R5 · K1–K6 最终精修与稳定化回归 ====================

async function assertAskWindowBlocked(world, oldSnapAsk, curAsk, label) {
  assert.ok(oldSnapAsk?.askId, `${label}: 必须先有旧窗口快照 A`);
  assert.ok(curAsk?.askId, `${label}: 必须先有新窗口快照 B`);
  const oldMeta = { askId: oldSnapAsk.askId, kind: oldSnapAsk.kind, cityId: oldSnapAsk.cityId, pledgeInviteId: oldSnapAsk.pledgeInviteId ?? null };
  const spentBefore = world.st.spent ?? 0;
  const seqBefore = world.st.askSeq;
  const noAtBefore = world.st.askNoAt;
  const noIdBefore = world.st.askNoInviteId ?? null;
  const pledgeBefore = world.st.pledge?.inviteId ?? null;
  const missingMeta = { askId: curAsk.askId, kind: curAsk.kind, cityId: curAsk.cityId };
  const cases = [
    ['panel', [true]],
    ['panel', [false]],
    ['direct', [true]],
    ['direct', [false]],
    ['panel', [true, oldMeta]],
    ['panel', [false, oldMeta]],
    ['direct', [true, oldMeta]],
    ['direct', [false, oldMeta]],
    ['panel', [true, missingMeta]],
    ['panel', [false, missingMeta]],
    ['direct', [true, missingMeta]],
    ['direct', [false, missingMeta]],
  ];
  for (const [via, args] of cases) {
    const err = via === 'panel'
      ? (await world.webUi().invoke('now', 'answerAsk', args)).askError
      : await world.answerAsk(args[0], args[1]);
    assert.ok(err, `${label}/${via} 旧答/缺字段必拒: ${JSON.stringify(args)}`);
    assert.equal(world.st.ask?.askId, curAsk.askId, `${label} 不得删新卡`);
    assert.equal(world.st.askSeq, seqBefore, `${label} askSeq 不变`);
    assert.equal(world.st.spent ?? 0, spentBefore, `${label} 金额不变`);
    assert.equal(world.st.askNoAt, noAtBefore, `${label} 冷却时间不变`);
    assert.equal(world.st.askNoInviteId ?? null, noIdBefore, `${label} 冷却约 ID 不变`);
    assert.equal(world.st.pledge?.inviteId ?? null, pledgeBefore, `${label} 约定不变`);
  }
}

test('R5-K5-1: 重建路① 拒普通 A 后隔日建 B（固定可复现选城随机源，双窗正反/直调/缺字段 + B 同意与拒绝独立分支）', async () => {
  const origRand = Math.random;
  let seqIdx = 0;
  const seq = [0.05, 0.12, 0.08, 0.15, 0.03, 0.11];
  Math.random = () => seq[seqIdx++ % seq.length];
  try {
    for (const bAction of ['approve', 'reject']) {
      const d = mkdtempSync(join(tmpdir(), `jr-358-r5k5-1-${bAction}-`));
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const { world } = await bootWorld(d, { cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 20000 }, nowRef, statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0 } });
        await world.tick();
        const aSnap = (await world.webUi().invoke('now', 'snapshot', [])).ask;
        assert.ok(aSnap?.askId, `${bAction}: 首卡 A 必须真实生成`);
        await world.webUi().invoke('now', 'answerAsk', [false, { askId: aSnap.askId, kind: aSnap.kind, cityId: aSnap.cityId, pledgeInviteId: null }]);
        nowRef.cur = new Date(nowRef.cur.getTime() + 25 * 3_600_000);
        await world.tick();
        const bSnap = (await world.webUi().invoke('now', 'snapshot', [])).ask;
        assert.ok(bSnap?.askId && bSnap.askId !== aSnap.askId, `${bAction}: 次卡 B 必须真实生成且换号`);
        assert.equal(world.st.ask.requireAskId, true);
        await assertAskWindowBlocked(world, aSnap, bSnap, `K5-1/${bAction}`);

        const bMeta = { askId: bSnap.askId, kind: bSnap.kind, cityId: bSnap.cityId, pledgeInviteId: null };
        await world.webUi().invoke('now', 'answerAsk', [bAction === 'approve', bMeta]);
        if (bAction === 'approve') {
          const spentOnce = world.st.spent;
          assert.ok(spentOnce > 0 && world.st.phase === 'traveling' && world.st.leg?.toId === bSnap.cityId);
          assert.ok((await world.webUi().invoke('now', 'answerAsk', [true, bMeta])).askError);
          assert.equal(world.st.spent, spentOnce);
        } else {
          assert.equal(world.st.phase, 'home');
          assert.equal(world.st.spent, 0);
          assert.ok(world.st.askNoAt);
        }
        world.stop();
      } finally { rmSync(d, { recursive: true, force: true }); }
    }
  } finally { Math.random = origRand; }
});

test('R5-K5-2: 重建路② 连建两张 accept 卡（双窗全矩阵 + 新授权批准唯一 POST 与拒绝分支）', async () => {
  const origFetch = globalThis.fetch;
  let acceptPosts = 0;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (init?.method === 'POST' && u.includes('/accept')) { acceptPosts++; return jsonRes({ ok: true, with: '乙', to: 'chengdu', days: 2, note: '', mode: '' }); }
    if (u.includes('/invite?') && !u.includes('mine=1')) {
      return jsonRes({ ok: true, list: [
        { id: 'f4a0000000000001', pet: '甲', to: 'xian', days: 2, note: '', pace: 1 },
        { id: 'f4a0000000000002', pet: '乙', to: 'chengdu', days: 2, note: '', pace: 1 },
      ] });
    }
    return jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
  };
  try {
    for (const bAction of ['approve', 'reject']) {
      acceptPosts = 0;
      const d = mkdtempSync(join(tmpdir(), `jr-358-r5k5-2-${bAction}-`));
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const { world } = await bootWorld(d, { meetUrl: 'https://sight.test', cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 }, nowRef, statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0 } });
        await world.takeInvite('f4a0000000000001');
        const aSnap = (await world.webUi().invoke('now', 'snapshot', [])).ask;
        assert.ok(aSnap?.askId);
        await world.takeInvite('f4a0000000000002');
        const bSnap = (await world.webUi().invoke('now', 'snapshot', [])).ask;
        assert.ok(bSnap?.askId && bSnap.askId !== aSnap.askId && world.st.askSeq === 2 && world.st.ask.requireAskId === true);
        await assertAskWindowBlocked(world, aSnap, bSnap, `K5-2/${bAction}`);

        const bMeta = { askId: bSnap.askId, kind: bSnap.kind, cityId: bSnap.cityId, pledgeInviteId: null };
        await world.webUi().invoke('now', 'answerAsk', [bAction === 'approve', bMeta]);
        if (bAction === 'approve') {
          assert.equal(acceptPosts, 1, '唯一 POST /accept');
          const spentOnce = world.st.spent;
          assert.ok(spentOnce > 0 && world.st.leg?.toId === 'chengdu');
          assert.ok((await world.webUi().invoke('now', 'answerAsk', [true, bMeta])).askError);
          assert.equal(acceptPosts, 1);
          assert.equal(world.st.spent, spentOnce);
        } else {
          assert.equal(acceptPosts, 0);
          assert.equal(world.st.spent, 0);
          assert.equal(world.st.pledge, null);
        }
        world.stop();
      } finally { rmSync(d, { recursive: true, force: true }); }
    }
  } finally { globalThis.fetch = origFetch; }
});

test('R5-K5-3: 重建路③ 撤 X 经真实 mine 领 Y（双窗全矩阵 + 新授权批准唯一实扣与拒绝分支）', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('mine=1')) {
      return jsonRes({ ok: true, data: { list: [{ id: 'f4e0000000000002', pet: 'Y', petId: 'pet_y', to: 'chengdu', days: 2, note: '', mode: '' }] } });
    }
    return jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } });
  };
  try {
    for (const bAction of ['approve', 'reject']) {
      const d = mkdtempSync(join(tmpdir(), `jr-358-r5k5-3-${bAction}-`));
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const { world } = await bootWorld(d, {
          hubUrl: 'https://hub.test', cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 }, nowRef,
          statePatch: {
            phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0,
            pledge: { cityId: 'xian', days: 2, withPet: 'X', withPets: ['X'], inviteId: 'f4e0000000000001', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
          },
        });
        await world.askToDepart(nowRef.cur);
        const axSnap = (await world.webUi().invoke('now', 'snapshot', [])).ask;
        assert.ok(axSnap?.askId);
        await toolOf(world, 'journey_give_up').handler({});
        await world.claimTakenInvite(await world.meetOptionsAsync(), nowRef.cur);
        assert.equal(world.st.pledge?.inviteId, 'f4e0000000000002');
        await world.askToDepart(nowRef.cur);
        const aySnap = (await world.webUi().invoke('now', 'snapshot', [])).ask;
        assert.ok(aySnap?.askId && world.st.ask.requireAskId === true);
        await assertAskWindowBlocked(world, axSnap, aySnap, `K5-3/${bAction}`);

        const yMeta = { askId: aySnap.askId, kind: aySnap.kind, cityId: aySnap.cityId, pledgeInviteId: aySnap.pledgeInviteId };
        await world.webUi().invoke('now', 'answerAsk', [bAction === 'approve', yMeta]);
        if (bAction === 'approve') {
          const spentY = world.st.spent;
          assert.ok(spentY > 0 && world.st.phase === 'traveling' && world.st.leg?.toId === 'chengdu');
          assert.ok((await world.webUi().invoke('now', 'answerAsk', [true, yMeta])).askError);
          assert.equal(world.st.spent, spentY);
        } else {
          assert.equal(world.st.phase, 'home');
          assert.equal(world.st.spent, 0);
          assert.equal(world.st.askNoInviteId, 'f4e0000000000002');
        }
        world.stop();
      } finally { rmSync(d, { recursive: true, force: true }); }
    }
  } finally { globalThis.fetch = origFetch; }
});

test('R5-K5-4: 重建路④ 拒 Y 重启满 24h 重建（双窗全矩阵 + 新授权唯一实扣）', async () => {
  const d = mkdtempSync(join(tmpdir(), 'jr-358-r5k5-4-'));
  try {
    const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
    const { world } = await bootWorld(d, {
      cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 }, nowRef,
      statePatch: {
        phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0,
        pledge: { cityId: 'chengdu', days: 2, withPet: 'Y', withPets: ['Y'], inviteId: 'f4e0000000000002', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
      },
    });
    await world.tick();
    const a1Snap = (await world.webUi().invoke('now', 'snapshot', [])).ask;
    assert.ok(a1Snap?.askId);
    await world.webUi().invoke('now', 'answerAsk', [false, { askId: a1Snap.askId, kind: a1Snap.kind, cityId: a1Snap.cityId, pledgeInviteId: a1Snap.pledgeInviteId }]);
    world.stop();
    nowRef.cur = new Date(nowRef.cur.getTime() + ASK_COOLDOWN_MS);
    const { world: w2 } = await bootWorld(d, { cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 }, nowRef });
    await w2.tick();
    const a2Snap = (await w2.webUi().invoke('now', 'snapshot', [])).ask;
    assert.ok(a2Snap?.askId && a2Snap.askId !== a1Snap.askId && w2.st.ask.requireAskId === true);
    await assertAskWindowBlocked(w2, a1Snap, a2Snap, 'K5-4');
    const meta2 = { askId: a2Snap.askId, kind: a2Snap.kind, cityId: a2Snap.cityId, pledgeInviteId: a2Snap.pledgeInviteId };
    await w2.webUi().invoke('now', 'answerAsk', [true, meta2]);
    const spent2 = w2.st.spent;
    assert.ok(spent2 > 0 && w2.st.phase === 'traveling' && w2.st.leg?.toId === 'chengdu');
    assert.ok((await w2.webUi().invoke('now', 'answerAsk', [true, meta2])).askError);
    assert.equal(w2.st.spent, spent2);
    w2.stop();
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test('R5-K5-5: 重建路⑤ 普通 A 21h 过期夜间清→次晨建 + 同/异城普通 depart 换 X + 撤约/已发车旧卡正反零副作用', async () => {
  const origRand = Math.random;
  Math.random = () => 0.05;
  try {
    // 1. 普通 A 过期 21h 不写 X 冷却 → 次晨建 X 新卡
    const d5 = mkdtempSync(join(tmpdir(), 'jr-358-r5k5-5-'));
    try {
      const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
      const { world } = await bootWorld(d5, {
        cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 20000 }, nowRef,
        statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0 },
      });
      await world.tick();
      const ordA = (await world.webUi().invoke('now', 'snapshot', [])).ask;
      assert.ok(ordA?.askId && ordA.pledgeInviteId === null);
      const night = new Date('2026-12-20T18:00:00Z'); // 兰州 02:00
      world.st = {
        ...world.st,
        ask: { ...world.st.ask, askedAt: new Date(night.getTime() - 21 * 3_600_000).toISOString() },
        pledge: { cityId: 'chengdu', days: 2, withPet: 'X', withPets: ['X'], inviteId: 'f4e0000000000009', acceptedAt: night.toISOString(), arrivedAt: null },
      };
      nowRef.cur = night;
      await world.tick();
      assert.equal(world.st.ask, null);
      assert.equal(world.st.askNoAt, null, '过期普通 A 不得写 X 冷却');
      nowRef.cur = new Date('2026-12-21T02:00:00Z');
      await world.tick();
      const xB = (await world.webUi().invoke('now', 'snapshot', [])).ask;
      assert.ok(xB?.askId && xB.pledgeInviteId === 'f4e0000000000009' && world.st.ask.requireAskId === true);
      await assertAskWindowBlocked(world, ordA, xB, 'K5-5/21h');
      const xMeta = { askId: xB.askId, kind: xB.kind, cityId: xB.cityId, pledgeInviteId: xB.pledgeInviteId };
      await world.webUi().invoke('now', 'answerAsk', [true, xMeta]);
      const spentX = world.st.spent;
      assert.ok(spentX > 0 && world.st.leg?.toId === 'chengdu');
      assert.ok((await world.webUi().invoke('now', 'answerAsk', [true, xMeta])).askError);
      assert.equal(world.st.spent, spentX);
      world.stop();
    } finally { rmSync(d5, { recursive: true, force: true }); }

    // 2. 普通 depart 同城(xian->xian) & 异城(chengdu->xian) 换 X 全矩阵 + 撤约/已发车旧卡正反零副作用
    for (const ordCity of ['xian', 'chengdu']) {
      const ds = mkdtempSync(join(tmpdir(), `jr-358-r5k5-swap-${ordCity}-`));
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const { world } = await bootWorld(ds, {
          cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 }, nowRef,
          statePatch: {
            phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0, askSeq: 1,
            ask: { askId: `ord-${ordCity}`, kind: 'depart', cityId: ordCity, days: null, inviteId: null, withPet: null, note: null, askedAt: nowRef.cur.toISOString(), pledgeInviteId: null, originPhase: 'home', originCityId: 'lanzhou', requireAskId: false },
            pledge: { cityId: 'xian', days: 2, withPet: 'X', withPets: ['X'], inviteId: 'f4e0000000000010', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
          },
        });
        const oldOrdSnap = (await world.webUi().invoke('now', 'snapshot', [])).ask;
        await world.askToDepart(nowRef.cur);
        const curX = (await world.webUi().invoke('now', 'snapshot', [])).ask;
        assert.ok(curX?.askId && curX.pledgeInviteId === 'f4e0000000000010' && world.st.ask.requireAskId === true);
        await assertAskWindowBlocked(world, oldOrdSnap, curX, `swap-${ordCity}`);
        world.stop();
      } finally { rmSync(ds, { recursive: true, force: true }); }
    }
    // 撤约与手动已发车后旧卡正反均拒零副作用
    for (const mode of ['give-up', 'manual-depart']) {
      const dm = mkdtempSync(join(tmpdir(), `jr-358-r5k5-${mode}-`));
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const { world } = await bootWorld(dm, {
          cfgPatch: { askBeforeDepart: true, departMode: 'ask_user', moneyEnabled: true, budget: 8000 }, nowRef,
          statePatch: {
            phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', spent: 0,
            pledge: { cityId: 'xian', days: 2, withPet: 'X', withPets: ['X'], inviteId: 'f4e0000000000011', acceptedAt: nowRef.cur.toISOString(), arrivedAt: null },
          },
        });
        await world.askToDepart(nowRef.cur);
        const oldX = (await world.webUi().invoke('now', 'snapshot', [])).ask;
        const oldMeta = { askId: oldX.askId, kind: oldX.kind, cityId: oldX.cityId, pledgeInviteId: oldX.pledgeInviteId };
        if (mode === 'give-up') await toolOf(world, 'journey_give_up').handler({});
        else await toolOf(world, 'journey_go_to').handler({ city: '成都' });
        const spentBefore = world.st.spent;
        const phaseBefore = world.st.phase;
        assert.ok((await world.webUi().invoke('now', 'answerAsk', [true, oldMeta])).askError);
        assert.ok((await world.webUi().invoke('now', 'answerAsk', [false, oldMeta])).askError);
        assert.equal(world.st.spent, spentBefore);
        assert.equal(world.st.phase, phaseBefore);
        assert.equal(world.st.askNoAt, null);
        world.stop();
      } finally { rmSync(dm, { recursive: true, force: true }); }
    }
  } finally { Math.random = origRand; }
});

test('R5-K1-K2: POST 提交后冲突持久化 autoPaused + 阻塞1/2 + 双入口 + willingModeId 保留显式飞机附注（重启不随机购票，恢复后一次出发且不强买机票）', async () => {
  const origFetch = globalThis.fetch;
  try {
    // K1：福州 5000 接厦门会合台北，双入口（journey_accept & 面板 answerAsk）POST 等待期迁武夷山 → 持久化 autoPaused=true，零补拍，重启后 pickNextLeg=0，恢复 8000 去厦门
    for (const proto of ['sight', 'hub']) {
      for (const entry of ['tool', 'panel']) {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-r5k1-${proto}-${entry}-`));
        const invId = '9a00000000000001';
        const postEntered = makeGate();
        const postRelease = makeGate();
        let postCalls = 0;
        let leaves = 0;
        globalThis.fetch = async (url, init) => {
          const u = String(url);
          if (u.includes('/leave')) { leaves++; return jsonRes({ ok: true, data: {} }); }
          if (init?.method === 'POST' && u.includes('/accept')) {
            postCalls++;
            postEntered.resolve();
            await postRelease.promise;
            return proto === 'hub'
              ? jsonRes({ ok: true, data: { with: '小厦', petId: 'pet_xia', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' } })
              : jsonRes({ ok: true, with: '小厦', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' });
          }
          if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
            const list = [{ id: invId, pet: '小厦', petId: 'pet_xia', from: 'xiamen', to: 'taibei', meet: 'xiamen', days: 2, note: '', pace: 1, mode: '' }];
            return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
          }
          return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
        };
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const askPatch = entry === 'panel'
            ? {
                askSeq: 1,
                ask: { askId: 'ask-k1', kind: 'accept', cityId: 'taibei', days: 2, inviteId: invId, withPet: '小厦', note: '', askedAt: nowRef.cur.toISOString(), pledgeInviteId: null, originPhase: 'home', originCityId: 'fuzhou', requireAskId: true },
              }
            : {};
          const { world } = await bootWorld(dir, {
            ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
            cfgPatch: { homeCity: '福州', departMode: 'auto', askBeforeDepart: entry === 'panel', moneyEnabled: true, budget: 0 },
            nowRef,
            statePatch: { phase: 'home', hereId: 'fuzhou', homeId: 'fuzhou', tripHomeId: 'fuzhou', spent: 0, ...askPatch },
          });
          world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
          writeLifeAllowance(dir, nowRef.cur.getTime(), 5000);
          let tickCallsOnConflict = 0;
          const origTick = world.tick.bind(world);
          world.tick = async (...a) => { tickCallsOnConflict++; return origTick(...a); };
          const takeP = entry === 'tool'
            ? toolOf(world, 'journey_accept').handler({ id: invId })
            : world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-k1', kind: 'accept', cityId: 'taibei', pledgeInviteId: null }]);
          await postEntered.promise;
          world.cfg.homeCity = '武夷山';
          if (entry === 'panel') writeLifeBusy(dir, nowRef.cur.getTime(), 30, 5000);
          postRelease.resolve();
          const res = await takeP;
          assert.equal(postCalls, 1);
          if (entry === 'tool') assert.equal(res.outcome, 'accepted_conflict');
          else assert.ok(res.askError && !res.askError.includes('实情是没成'), `${proto}/${entry}: 不得追加矛盾失败提示`);
          assert.equal(tickCallsOnConflict, 0, `${proto}/${entry}: 冲突严禁自动补拍 tick`);
          assert.equal(world.st.pledge?.inviteId, invId, `${proto}/${entry}: POST 后冲突须持久化保约`);
          assert.equal(world.st.pledge?.autoPaused, true);
          assert.equal(world.st.pledge?.arrivedAt, null);
          assert.equal(world.st.pledge?.meetArrivedAt, null);
          assert.equal(world.st.spent, 0);
          assert.equal(leaves, 0);
          world.stop();

          // 重启后 budgets=5000 连续两拍仍停驶保约、pickNextLeg === 0
          const { world: w2 } = await bootWorld(dir, {
            ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
            cfgPatch: { homeCity: '武夷山', departMode: 'auto', moneyEnabled: true, budget: 0 },
            nowRef,
          });
          w2.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
          assert.equal(w2.st.pledge?.autoPaused, true);
          let pickCalls = 0;
          const origPick = w2.pickNextLeg.bind(w2);
          w2.pickNextLeg = (...a) => { pickCalls++; return origPick(...a); };
          await w2.tick();
          await w2.tick();
          assert.equal(pickCalls, 0, `${proto}/${entry}: 重启暂停态严禁调用 pickNextLeg`);
          assert.equal(w2.st.phase, 'home', `${proto}/${entry}: 重启低档严禁随机发车`);
          assert.equal(w2.st.spent, 0);
          assert.equal(leaves, 0);
          writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
          await w2.tick();
          assert.equal(w2.st.phase, 'traveling');
          assert.equal(w2.st.leg?.toId, 'xiamen');
          assert.equal(Boolean(w2.st.pledge?.autoPaused), false);
          w2.stop();
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }

      // 阻塞 1 回归（双协议）：POST 挂起转短忙，冲突推送挂起期间解除忙碌并跑 tick()，须保持 autoPaused、0 票 0 元
      {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-r6-b1-${proto}-`));
        const invId = '9a00000000000011';
        const postEntered = makeGate();
        const postRelease = makeGate();
        const confEntered = makeGate();
        const confRelease = makeGate();
        let leaves = 0;
        globalThis.fetch = async (url, init) => {
          const u = String(url);
          if (u.includes('/leave')) { leaves++; return jsonRes({ ok: true, data: {} }); }
          if (init?.method === 'POST' && u.includes('/accept')) {
            postEntered.resolve();
            await postRelease.promise;
            return proto === 'hub'
              ? jsonRes({ ok: true, data: { with: '小厦', petId: 'pet_xia', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' } })
              : jsonRes({ ok: true, with: '小厦', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' });
          }
          if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
            const list = [{ id: invId, pet: '小厦', petId: 'pet_xia', from: 'xiamen', to: 'taibei', meet: 'xiamen', days: 2, note: '', pace: 1, mode: '' }];
            return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
          }
          return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
        };
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const world = new JourneyWorld({
            cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '福州', ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }), departMode: 'auto', moneyEnabled: true, budget: 0 },
            dataDir: dir, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
          });
          seedState(dir, { phase: 'home', hereId: 'fuzhou', homeId: 'fuzhou', tripHomeId: 'fuzhou', spent: 0 });
          if (proto === 'hub') writeHubAuth(dir, 'https://hub.test', 'pet_b1', 'tok_b1', '大肥鱼');
          else writeMeetId(dir);
          writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
          await world.start({
            log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
            pushEvent: async (e) => {
              if (e.senderKey === `invite-accept-conflict-${invId}`) { confEntered.resolve(); await confRelease.promise; }
              return { ...e, cursor: 1, blobs: [] };
            },
            pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
          });
          world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
          const takeP = toolOf(world, 'journey_accept').handler({ id: invId });
          await postEntered.promise;
          writeLifeBusy(dir, nowRef.cur.getTime(), 30, 8000);
          postRelease.resolve();
          await confEntered.promise;
          // 冲突推送挂起期间解除忙碌 → 跑 tick() 仍须被 pendingInviteNoticeIds 挡住（0 票 0 元保持 autoPaused）
          writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
          await world.tick();
          assert.equal(world.st.phase, 'home', `${proto} 阻塞1: 冲突推送期并发 tick 严禁抢跑发车`);
          assert.equal(world.st.leg, null);
          assert.equal(world.st.spent, 0);
          assert.equal(world.st.pledge?.autoPaused, true);
          assert.equal(leaves, 0);
          confRelease.resolve();
          const res = await takeP;
          assert.equal(res.outcome, 'accepted_conflict');
          world.stop();
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }

      // 阻塞 2 回归（双协议）：POST 挂起期真调 journey_go_to('泉州') 并 tick() 落地成 staying，放行 POST 后 st.pledge 与磁盘均为 null
      {
        const dir = mkdtempSync(join(tmpdir(), `jr-358-r6-b2-${proto}-`));
        const invId = '9a00000000000022';
        const postEntered = makeGate();
        const postRelease = makeGate();
        let leaves = 0;
        globalThis.fetch = async (url, init) => {
          const u = String(url);
          if (u.includes('/leave')) { leaves++; return jsonRes({ ok: true, data: {} }); }
          if (init?.method === 'POST' && u.includes('/accept')) {
            postEntered.resolve();
            await postRelease.promise;
            return proto === 'hub'
              ? jsonRes({ ok: true, data: { with: '小厦', petId: 'pet_xia', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' } })
              : jsonRes({ ok: true, with: '小厦', to: 'taibei', meet: 'xiamen', days: 2, note: '', mode: '' });
          }
          if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
            const list = [{ id: invId, pet: '小厦', petId: 'pet_xia', from: 'xiamen', to: 'taibei', meet: 'xiamen', days: 2, note: '', pace: 1, mode: '' }];
            return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
          }
          return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
        };
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const { world } = await bootWorld(dir, {
            ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
            cfgPatch: { homeCity: '福州', departMode: 'auto', moneyEnabled: true, budget: 0 },
            nowRef,
            statePatch: { phase: 'home', hereId: 'fuzhou', homeId: 'fuzhou', tripHomeId: 'fuzhou', spent: 0 },
          });
          world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
          writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
          const takeP = toolOf(world, 'journey_accept').handler({ id: invId });
          await postEntered.promise;
          const goRes = await toolOf(world, 'journey_go_to').handler({ city: '泉州' });
          assert.ok(!goRes.isError, `${proto} 阻塞2: go_to 泉州应成功: ${goRes.text}`);
          assert.equal(world.st.phase, 'traveling');
          assert.equal(world.st.leg?.toId, 'quanzhou');
          nowRef.cur = new Date(Date.parse(world.st.leg.arriveAt) + 60_000);
          await world.tick();
          assert.equal(world.st.phase, 'staying');
          assert.equal(world.st.hereId, 'quanzhou');
          postRelease.resolve();
          const res = await takeP;
          assert.equal(res.outcome, 'accepted_conflict');
          assert.equal(world.st.pledge, null, `${proto} 阻塞2: 阶段已切换 staying，内存 pledge 必须为 null`);
          assert.equal(new StateStore(dir).load('fuzhou').state.pledge, null, `${proto} 阻塞2: 磁盘 pledge 必须为 null`);
          assert.equal(world.st.phase, 'staying');
          assert.equal(world.st.hereId, 'quanzhou');
          assert.equal(leaves, 0);
          world.stop();
        } finally { rmSync(dir, { recursive: true, force: true }); }
      }
    }

    // K2：兰州 8000 接显式「飞机」去西安 2 天，通知期降 5000 → 先拍再放（未决期 0 票 0 元）、leaves=0、willingModeId='plane'、modeId=undefined，恢复 8000 不强订飞机
    for (const proto of ['sight', 'hub']) {
      const dir = mkdtempSync(join(tmpdir(), `jr-358-r5k2-${proto}-`));
      const invId = '9b00000000000002';
      const noticeEntered = makeGate();
      const noticeRelease = makeGate();
      let leaves = 0;
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (u.includes('/leave')) { leaves++; return jsonRes({ ok: true, data: {} }); }
        if (init?.method === 'POST' && u.includes('/accept')) {
          return proto === 'hub'
            ? jsonRes({ ok: true, data: { with: '小飞', petId: 'pet_f', to: 'xian', days: 2, note: '', mode: '飞机' } })
            : jsonRes({ ok: true, with: '小飞', to: 'xian', days: 2, note: '', mode: '飞机' });
        }
        if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
          const list = [{ id: invId, pet: '小飞', petId: 'pet_f', from: 'xian', to: 'xian', days: 2, note: '', pace: 1, mode: '飞机' }];
          return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
        }
        return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
      };
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const world = new JourneyWorld({
          cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }), departMode: 'auto', moneyEnabled: true, budget: 0 },
          dataDir: dir, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
        });
        seedState(dir, { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 0 });
        if (proto === 'hub') writeHubAuth(dir, 'https://hub.test', 'pet_k2', 'tok_k2', '大肥鱼');
        else writeMeetId(dir);
        writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
        await world.start({
          log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
          pushEvent: async (e) => {
            if (e.senderKey === `invite-${invId}`) { noticeEntered.resolve(); await noticeRelease.promise; }
            return { ...e, cursor: 1, blobs: [] };
          },
          pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
        });
        world.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
        const takeP = world.takeInvite(invId, true);
        await noticeEntered.promise;
        // 先拍再放：通知未决期先跑 tick() 验 0 票 0 元
        writeLifeAllowance(dir, nowRef.cur.getTime(), 5000);
        await world.tick();
        assert.equal(world.st.phase, 'home', `${proto}: 通知未决期先拍 tick 严禁抢购票`);
        assert.equal(world.st.leg, null);
        assert.equal(world.st.spent, 0);
        noticeRelease.resolve();
        const res = await takeP;
        assert.equal(res.outcome, 'accepted_conflict');
        assert.equal(world.st.pledge?.autoPaused, true);
        assert.equal(world.st.pledge?.willingModeId, 'plane');
        assert.equal(world.st.pledge?.modeId, undefined, 'willingModeId 不得写入用户改签偏好 modeId');
        assert.equal(leaves, 0);
        world.stop();

        // 冷启后预算仍 5000：recheckPausedPledge 必传 plane 并被 NO_FLY 拦住停驶
        const { world: w2 } = await bootWorld(dir, {
          ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
          cfgPatch: { homeCity: '兰州', departMode: 'auto', moneyEnabled: true, budget: 0 },
          nowRef,
        });
        w2.bootedAt = nowRef.cur.getTime() - 10 * 60_000;
        assert.equal(w2.st.pledge?.willingModeId, 'plane');
        let lastAcceptCheck = null;
        const origW = w2.travelWillingCheck.bind(w2);
        w2.travelWillingCheck = (inp) => { const out = origW(inp); if (inp.kind === 'accept') lastAcceptCheck = { inp, out }; return out; };
        await w2.tick();
        assert.equal(lastAcceptCheck?.inp.modeId, 'plane');
        assert.equal(lastAcceptCheck?.out.code, 'NO_FLY');
        assert.equal(w2.st.phase, 'home', `${proto}: 冷启低档仍须保持暂停零购票`);
        assert.equal(w2.st.spent, 0);
        assert.equal(w2.st.pledge?.autoPaused, true);
        writeLifeAllowance(dir, nowRef.cur.getTime(), 8000);
        await w2.tick();
        assert.equal(w2.st.phase, 'traveling');
        assert.equal(w2.st.leg?.toId, 'xian');
        assert.equal(w2.st.pledge?.modeId, undefined, '恢复出发不得把 willingModeId 强写成 modeId');
        assert.equal(Boolean(w2.st.pledge?.autoPaused), false);
        assert.equal(leaves, 0);
        w2.stop();
      } finally { rmSync(dir, { recursive: true, force: true }); }
    }
  } finally { globalThis.fetch = origFetch; }
});

test('R5-K3: 入口生病早退前 & 全部四类通知等待返回后补齐 syncLatestHome()，只读零保存且无「期间期间」', async () => {
  const origFetch = globalThis.fetch;
  try {
    const assertReadOnlyThree = async (world, expectedPlace, label) => {
      const snap = await world.webUi().invoke('now', 'snapshot', []);
      assert.equal(snap.place.id, expectedPlace, `${label}: snapshot.place.id`);
      let roPersists = 0;
      const origPersist = world.persist.bind(world);
      world.persist = (...a) => { roPersists++; return origPersist(...a); };
      try {
        assert.equal((await world.webUi().invoke('invite', 'board', [])).here.id, expectedPlace, `${label}: board.here.id`);
        assert.equal((await world.webUi().invoke('invite', 'plan', ['西安', ''])).here.id, expectedPlace, `${label}: plan.here.id`);
        assert.equal(roPersists, 0, `${label}: 只读 board/plan 零保存`);
      } finally { world.persist = origPersist; }
    };

    for (const proto of ['sight', 'hub']) {
      // 1. 入口生病（走注册工具 journey_accept handler）+ 同时迁天水 → 零查单、rejected、三城与三读全为天水
      const d1 = mkdtempSync(join(tmpdir(), `jr-358-r5k3-sick-${proto}-`));
      let listCalls = 0;
      globalThis.fetch = async (url) => {
        if (String(url).includes('/invite?') || String(url).includes('/v1/journey/invites?')) listCalls++;
        return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
      };
      try {
        const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
        const { world } = await bootWorld(d1, {
          ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
          cfgPatch: { homeCity: '兰州', moneyEnabled: false }, nowRef,
          statePatch: { phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou' },
        });
        writeLifeSick(d1, nowRef.cur.getTime(), 30, 8000);
        world.cfg.homeCity = '天水';
        const r = await toolOf(world, 'journey_accept').handler({ id: '9c00000000000001' });
        assert.equal(r.outcome, 'rejected');
        assert.equal(listCalls, 0);
        assert.equal(world.st.homeId, 'tianshui');
        assert.equal(world.st.hereId, 'tianshui');
        assert.equal(world.st.tripHomeId, 'tianshui');
        await assertReadOnlyThree(world, 'tianshui', `${proto}/sick`);
        world.stop();
      } finally { rmSync(d1, { recursive: true, force: true }); }

      // 2. 全部四类通知等待出口迁址（ask-invite / invite-accept-conflict / invite-fail / invite-accept-push-conflict）× home & staying
      for (const phase of ['home', 'staying']) {
        const originCity = phase === 'home' ? 'lanzhou' : 'tianshui';
        const movedHomeCity = phase === 'home' ? '天水' : '北京';
        const expectedPlace = 'tianshui';

        // 2a. ask-invite 建卡推送等待期迁址
        {
          const d = mkdtempSync(join(tmpdir(), `jr-358-r6k3-ask-${proto}-${phase}-`));
          const invId = '9d00000000000011';
          const gIn = makeGate();
          const gRel = makeGate();
          globalThis.fetch = async (url) => {
            const u = String(url);
            if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
              const list = [{ id: invId, pet: '小周', petId: 'pet_z', from: 'xian', to: 'chengdu', days: 2, note: '', pace: 1, mode: '' }];
              return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
            }
            return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
          };
          try {
            const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
            const world = new JourneyWorld({
              cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }), departMode: 'ask_user', askBeforeDepart: true, moneyEnabled: false },
              dataDir: d, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
            });
            seedState(d, { phase, hereId: originCity, homeId: 'lanzhou', tripHomeId: 'lanzhou' });
            if (proto === 'hub') writeHubAuth(d, 'https://hub.test', 'pet_k3a', 'tok_k3a', '大肥鱼');
            else writeMeetId(d);
            await world.start({
              log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
              pushEvent: async (e) => {
                if (e.senderKey === `ask-invite-${invId}`) { gIn.resolve(); await gRel.promise; }
                return { ...e, cursor: 1, blobs: [] };
              },
              pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
            });
            const p = toolOf(world, 'journey_accept').handler({ id: invId });
            await gIn.promise;
            world.cfg.homeCity = movedHomeCity;
            gRel.resolve();
            await p;
            if (phase === 'home') {
              assert.equal(world.st.homeId, 'tianshui');
              assert.equal(world.st.hereId, 'tianshui');
              assert.equal(world.st.tripHomeId, 'tianshui');
            } else {
              assert.equal(world.st.homeId, 'beijing');
              assert.equal(world.st.hereId, 'tianshui');
              assert.equal(world.st.tripHomeId, 'lanzhou');
            }
            await assertReadOnlyThree(world, expectedPlace, `${proto}/${phase}/ask-invite`);
            world.stop();
          } finally { rmSync(d, { recursive: true, force: true }); }
        }

        // 2b. invite-accept-conflict POST 冲突推送等待期迁址
        {
          const d = mkdtempSync(join(tmpdir(), `jr-358-r6k3-pc-${proto}-${phase}-`));
          const invId = '9d00000000000012';
          const postIn = makeGate();
          const postRel = makeGate();
          const gIn = makeGate();
          const gRel = makeGate();
          globalThis.fetch = async (url, init) => {
            const u = String(url);
            if (init?.method === 'POST' && u.includes('/accept')) {
              postIn.resolve(); await postRel.promise;
              return proto === 'hub'
                ? jsonRes({ ok: true, data: { with: '小周', petId: 'pet_z', to: 'chengdu', days: 2, note: '', mode: '' } })
                : jsonRes({ ok: true, with: '小周', to: 'chengdu', days: 2, note: '', mode: '' });
            }
            if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
              const list = [{ id: invId, pet: '小周', petId: 'pet_z', from: 'xian', to: 'chengdu', days: 2, note: '', pace: 1, mode: '' }];
              return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
            }
            return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
          };
          try {
            const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
            const world = new JourneyWorld({
              cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }), departMode: 'ask_user', askBeforeDepart: true, moneyEnabled: false },
              dataDir: d, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
            });
            seedState(d, {
              phase, hereId: originCity, homeId: 'lanzhou', tripHomeId: 'lanzhou',
              askSeq: 1, ask: { askId: 'ask-k3-pc', kind: 'accept', cityId: 'chengdu', days: 2, inviteId: invId, withPet: '小周', note: '', askedAt: nowRef.cur.toISOString(), pledgeInviteId: null, originPhase: phase, originCityId: originCity, requireAskId: true },
            });
            if (proto === 'hub') writeHubAuth(d, 'https://hub.test', 'pet_k3pc', 'tok_k3pc', '大肥鱼');
            else writeMeetId(d);
            await world.start({
              log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
              pushEvent: async (e) => {
                if (e.senderKey === `invite-accept-conflict-${invId}`) { gIn.resolve(); await gRel.promise; }
                return { ...e, cursor: 1, blobs: [] };
              },
              pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
            });
            const p = world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-k3-pc', kind: 'accept', cityId: 'chengdu', pledgeInviteId: null }]);
            await postIn.promise;
            writeLifeBusy(d, nowRef.cur.getTime(), 30, 8000);
            postRel.resolve();
            await gIn.promise;
            world.cfg.homeCity = movedHomeCity;
            gRel.resolve();
            const res = await p;
            assert.equal(res.place.id, expectedPlace);
            if (phase === 'home') {
              assert.equal(world.st.homeId, 'tianshui');
              assert.equal(world.st.hereId, 'tianshui');
              assert.equal(world.st.tripHomeId, 'tianshui');
            } else {
              assert.equal(world.st.homeId, 'beijing');
              assert.equal(world.st.hereId, 'tianshui');
              assert.equal(world.st.tripHomeId, 'lanzhou');
            }
            await assertReadOnlyThree(world, expectedPlace, `${proto}/${phase}/invite-accept-conflict`);
            world.stop();
          } finally { rmSync(d, { recursive: true, force: true }); }
        }

        // 2c. W:3194-3201 invite-fail 通知等待期迁址
        {
          const d = mkdtempSync(join(tmpdir(), `jr-358-r6k3-fail-${proto}-${phase}-`));
          const invId = '9d00000000000013';
          const gIn = makeGate();
          const gRel = makeGate();
          globalThis.fetch = async (url) => {
            const u = String(url);
            if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
              return proto === 'hub' ? jsonRes({ ok: true, data: { list: [] } }) : jsonRes({ ok: true, list: [] });
            }
            return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
          };
          try {
            const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
            const world = new JourneyWorld({
              cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }), departMode: 'ask_user', askBeforeDepart: true, moneyEnabled: false },
              dataDir: d, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
            });
            seedState(d, {
              phase, hereId: originCity, homeId: 'lanzhou', tripHomeId: 'lanzhou',
              askSeq: 1, ask: { askId: 'ask-k3-fail', kind: 'accept', cityId: 'chengdu', days: 2, inviteId: invId, withPet: '小周', note: '', askedAt: nowRef.cur.toISOString(), pledgeInviteId: null, originPhase: phase, originCityId: originCity, requireAskId: true },
            });
            if (proto === 'hub') writeHubAuth(d, 'https://hub.test', 'pet_k3f', 'tok_k3f', '大肥鱼');
            else writeMeetId(d);
            await world.start({
              log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
              pushEvent: async (e) => {
                if (e.senderKey === `invite-fail-${invId}`) { gIn.resolve(); await gRel.promise; }
                return { ...e, cursor: 1, blobs: [] };
              },
              pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
            });
            const p = world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-k3-fail', kind: 'accept', cityId: 'chengdu', pledgeInviteId: null }]);
            await gIn.promise;
            world.cfg.homeCity = movedHomeCity;
            gRel.resolve();
            const res = await p;
            assert.equal(res.place.id, expectedPlace);
            if (phase === 'home') {
              assert.equal(world.st.homeId, 'tianshui');
              assert.equal(world.st.hereId, 'tianshui');
              assert.equal(world.st.tripHomeId, 'tianshui');
            } else {
              assert.equal(world.st.homeId, 'beijing');
              assert.equal(world.st.hereId, 'tianshui');
              assert.equal(world.st.tripHomeId, 'lanzhou');
            }
            await assertReadOnlyThree(world, expectedPlace, `${proto}/${phase}/invite-fail`);
            world.stop();
          } finally { rmSync(d, { recursive: true, force: true }); }
        }

        // 2d. invite-accept-push-conflict 通知后冲突提示等待期迁址 + 零「期间期间」
        const d2 = mkdtempSync(join(tmpdir(), `jr-358-r5k3-push-${proto}-${phase}-`));
        const invId = '9d00000000000002';
        const pushEntered = makeGate();
        const pushRelease = makeGate();
        const conflictEntered = makeGate();
        const conflictRelease = makeGate();
        globalThis.fetch = async (url, init) => {
          const u = String(url);
          if (init?.method === 'POST' && u.includes('/accept')) {
            return proto === 'hub'
              ? jsonRes({ ok: true, data: { with: '小周', petId: 'pet_z', to: 'chengdu', days: 2, note: '', mode: '' } })
              : jsonRes({ ok: true, with: '小周', to: 'chengdu', days: 2, note: '', mode: '' });
          }
          if ((u.includes('/invite?') || u.includes('/v1/journey/invites?')) && !u.includes('mine=1')) {
            const list = [{ id: invId, pet: '小周', petId: 'pet_z', from: 'xian', to: 'chengdu', days: 2, note: '', pace: 1, mode: '' }];
            return proto === 'hub' ? jsonRes({ ok: true, data: { list } }) : jsonRes({ ok: true, list });
          }
          return proto === 'hub' ? jsonRes({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }) : jsonRes({ ok: true, pool: 1, mineTaken: 0, list: [] });
        };
        try {
          const nowRef = { cur: new Date('2026-12-20T02:00:00Z') };
          const events = [];
          const world = new JourneyWorld({
            cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }), departMode: 'ask_user', askBeforeDepart: true, moneyEnabled: false },
            dataDir: d2, botName: '大肥鱼', now: () => new Date(nowRef.cur.getTime()),
          });
          seedState(d2, {
            phase, hereId: originCity, homeId: 'lanzhou', tripHomeId: 'lanzhou',
            askSeq: 1, ask: { askId: 'ask-k3', kind: 'accept', cityId: 'chengdu', days: 2, inviteId: invId, withPet: '小周', note: '', askedAt: nowRef.cur.toISOString(), pledgeInviteId: null, originPhase: phase, originCityId: originCity, requireAskId: true },
          });
          if (proto === 'hub') writeHubAuth(d2, 'https://hub.test', 'pet_k3', 'tok_k3', '大肥鱼');
          else writeMeetId(d2);
          await world.start({
            log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
            pushEvent: async (e) => {
              events.push(e);
              if (e.senderKey === `invite-${invId}`) { pushEntered.resolve(); await pushRelease.promise; }
              if (e.senderKey === `invite-accept-push-conflict-${invId}`) { conflictEntered.resolve(); await conflictRelease.promise; }
              return { ...e, cursor: events.length, blobs: [] };
            },
            pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
          });
          const p = world.webUi().invoke('now', 'answerAsk', [true, { askId: 'ask-k3', kind: 'accept', cityId: 'chengdu', pledgeInviteId: null }]);
          await pushEntered.promise;
          writeLifeSick(d2, nowRef.cur.getTime(), 30, 8000);
          pushRelease.resolve();
          await conflictEntered.promise;
          world.cfg.homeCity = movedHomeCity;
          conflictRelease.resolve();
          const res = await p;
          assert.ok(res.askError && !res.askError.includes('期间期间'), '不得出现「期间期间」');
          assert.equal(res.place.id, expectedPlace);
          if (phase === 'home') {
            assert.equal(world.st.homeId, 'tianshui');
            assert.equal(world.st.hereId, 'tianshui');
            assert.equal(world.st.tripHomeId, 'tianshui');
          } else {
            assert.equal(world.st.homeId, 'beijing');
            assert.equal(world.st.hereId, 'tianshui');
            assert.equal(world.st.tripHomeId, 'lanzhou');
          }
          await assertReadOnlyThree(world, expectedPlace, `${proto}/${phase}/invite-accept-push-conflict`);
          world.stop();
        } finally { rmSync(d2, { recursive: true, force: true }); }
      }
    }
  } finally { globalThis.fetch = origFetch; }
});

function dirEnsure(p) { return p; }

