/**
 * 单 34：Journey 侧双宠约定桥接端到端测试（文件桥单写者 + 幂等消费 + 多站队列 + 回执恢复）。
 */
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const origFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error('offline'); };
after(() => { globalThis.fetch = origFetch; });

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { buildOpenSpotPool } = await import('../src/plan/dayplan.ts');
const { DUO_TICKET_FILE, DUO_RECEIPTS_FILE, mapDuoTransportMode } = await import('../src/duo-trip-bridge.ts');

const NOW_ISO = '2026-12-07T02:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);
const DATE = '2026-11-10';

function writeTicket(dir, agreements) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, DUO_TICKET_FILE), JSON.stringify({
    schemaVersion: 1,
    updatedAtMs: Date.now(),
    agreements,
  }, null, 2), 'utf8');
}

function makeAgreement(over = {}) {
  return {
    agreementId: 'agr-trip-single',
    tripId: 'trip-single',
    status: 'active',
    routeStops: [
      { stopIndex: 0, cityId: 'chengdu', city: '成都', days: 3, preferredSpots: ['锦里', '不存在的景点', '宽窄巷子'] },
    ],
    transportMode: '高铁',
    budgetSplit: 'AA',
    withPetId: 'chloe',
    withPetName: '克罗艾',
    withPetIds: ['chloe'],
    withPetNames: ['克罗艾'],
    agreedAtMs: 1000,
    ...over,
  };
}

function readReceipts(dir) {
  const file = join(dir, DUO_RECEIPTS_FILE);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8'));
}

async function boot({ state = {}, ticket = null, cfg = {}, nowIso = NOW_ISO } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-duo-bridge-'));
  const saveState = {
    ...initialState('lanzhou'),
    phase: 'home',
    homeId: 'lanzhou',
    tripHomeId: 'lanzhou',
    hereId: 'lanzhou',
    homeAt: null,
    ...state,
  };
  new StateStore(dir).save(saveState);
  if (ticket) writeTicket(dir, ticket);
  let currentNow = new Date(nowIso);
  const events = [];
  const warns = [];
  const host = {
    log: {
      trace() {}, debug() {}, info() {},
      warn: (m, ...rest) => warns.push([String(m), ...rest].join(' ')),
      error() {},
    },
    pushEvent: async (e) => { const env = { ...e, blobs: [] }; events.push(env); return env; },
    pushDeferred: () => {},
    store: {},
    drainPendingEvents: async () => [],
  };
  const world = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', restDays: 0, ...cfg },
    dataDir: dir,
    botName: '测试',
    now: () => currentNow,
  });
  await world.start(host);
  events.length = 0;
  warns.length = 0;
  return {
    dir,
    world,
    events,
    warns,
    getNow: () => currentNow,
    setNow: (iso) => { currentNow = new Date(iso); },
    cleanup: async () => {
      try { await world.stop?.(); } catch { /* ignore */ }
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('单站消费：Pledge 精确映射、出发 goTo、preferredSpots 写入且候选池置顶标「同行约定」、不自动生成 activity、回执 applied', async () => {
  const b = await boot({ ticket: [makeAgreement()] });
  try {
    await b.world.tick();
    const st = b.world.st;
    assert.equal(st.phase, 'traveling');
    assert.ok(st.leg);
    assert.equal(st.leg.toId, 'chengdu');
    const p = st.pledge;
    assert.ok(p);
    assert.equal(p.cityId, 'chengdu');
    assert.equal(p.days, 3);
    assert.equal(p.withPet, '克罗艾');
    assert.deepEqual(p.withPets, ['克罗艾']);
    assert.deepEqual(p.withPetIds, ['chloe']);
    assert.equal(p.inviteId, 'duo:agr-trip-single:0');
    assert.equal(new Date(p.acceptedAt).toISOString(), p.acceptedAt);
    assert.equal(p.arrivedAt, null);
    assert.equal(p.modeId, 'train');

    const pref = st.duoBridge.preferredSpots.chengdu;
    assert.ok(pref);
    assert.equal(pref.agreementId, 'agr-trip-single');
    assert.deepEqual(pref.spots, ['锦里', '宽窄巷子']);
    assert.ok(pref.recordedAtIso);
    assert.ok(st.duoBridge.appliedAgreementIds.includes('agr-trip-single'));
    assert.equal(st.duoBridge.pendingRoutes.length, 0);

    const rf = readReceipts(b.dir);
    assert.equal(rf.schemaVersion, 1);
    assert.equal(rf.receipts.length, 1);
    assert.equal(rf.receipts[0].agreementId, 'agr-trip-single');
    assert.equal(rf.receipts[0].stopIndex, 0);
    assert.equal(rf.receipts[0].status, 'applied');
    assert.equal(rf.receipts[0].cityId, 'chengdu');
    assert.ok(rf.receipts[0].appliedAtMs > 0);
    assert.ok(rf.receipts[0].worldAtMs > 0);
    console.log('[single34][journey-bridge-fixture]', JSON.stringify({
      ticket: makeAgreement(),
      receipts: rf.receipts,
      pledge: st.pledge,
      preferredSpots: st.duoBridge.preferredSpots,
    }));

    // 单 33 候选池置顶标注「同行约定」；不自动写 activity/Patch/访问账本
    const pool = buildOpenSpotPool(cityById('chengdu'), DATE, { duoBridge: st.duoBridge });
    assert.equal(pool[0].tag, '同行约定');
    assert.equal(pool[1].tag, '同行约定');
    assert.ok(pool[0].spot === '锦里' || pool[0].spot === '宽窄巷子');
    assert.equal(st.planPatches.length, 0);
    assert.equal(st.spotVisits.length, 0);

    // 重复 tick / 同票重放 / 持久化 state 重建 World 都幂等
    const beforeUpdated = JSON.stringify(st.pledge);
    await b.world.tick();
    await b.world.tick();
    assert.equal(JSON.stringify(b.world.st.pledge), beforeUpdated);
    assert.equal(readReceipts(b.dir).receipts.length, 1);
    assert.equal(b.world.st.duoBridge.receipts.length, 1);

    // 同 agreementId 重放（更新 updatedAtMs）仍不重复发回执/不重复出发
    writeTicket(b.dir, [{ ...makeAgreement(), agreedAtMs: 1000, status: 'active' }]);
    await b.world.tick();
    assert.equal(readReceipts(b.dir).receipts.length, 1);
    assert.equal(b.world.st.duoBridge.appliedAgreementIds.filter((x) => x === 'agr-trip-single').length, 1);

    // 用持久化 state 从磁盘重建 World 再 tick：不重复出发/回执
    const legBefore = JSON.stringify(b.world.st.leg);
    const eventsBefore = b.events.length;
    await b.world.stop();
    const world2 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', restDays: 0 },
      dataDir: b.dir,
      botName: '测试',
      now: () => b.getNow(),
    });
    const host2 = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => ({ ...e, blobs: [] }),
      store: {},
      drainPendingEvents: async () => [],
    };
    await world2.start(host2);
    await world2.tick();
    assert.equal(readReceipts(b.dir).receipts.length, 1);
    assert.equal(JSON.stringify(world2.st.leg), legBefore);
    assert.ok(world2.st.duoBridge.appliedAgreementIds.includes('agr-trip-single'));
    await world2.stop();
  } finally {
    await b.cleanup();
  }
});

test('多站（2 站）：只落地第 0 站并入 pendingRoutes；回 home 后下一 tick 落地第 1 站并清理/加入 applied；第 2 站失败记 rejected 并清理队列', async () => {
  const twoStops = makeAgreement({
    agreementId: 'agr-trip-multi',
    tripId: 'trip-multi',
    routeStops: [
      { stopIndex: 0, cityId: 'chengdu', city: '成都', days: 2, preferredSpots: ['锦里'] },
      { stopIndex: 1, cityId: 'xian', city: '西安', days: 3, preferredSpots: ['兵马俑'] },
    ],
  });
  const b = await boot({ ticket: [twoStops] });
  try {
    await b.world.tick();
    let st = b.world.st;
    assert.equal(st.phase, 'traveling');
    assert.equal(st.leg.toId, 'chengdu');
    assert.equal(st.duoBridge.pendingRoutes.length, 1);
    const pr = st.duoBridge.pendingRoutes[0];
    assert.equal(pr.agreementId, 'agr-trip-multi');
    assert.equal(pr.nextIndex, 1);
    assert.deepEqual(pr.stops.map((s) => s.cityId), ['chengdu', 'xian']);
    assert.equal(pr.meta.withPetId, 'chloe');
    assert.ok(!st.duoBridge.appliedAgreementIds.includes('agr-trip-multi'));
    let receipts = readReceipts(b.dir).receipts;
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].stopIndex, 0);
    assert.equal(receipts[0].status, 'applied');

    // 模拟第 0 站结束回到 home：下一 tick 只推进第 1 站
    b.world.st = {
      ...b.world.st,
      phase: 'home',
      hereId: 'lanzhou',
      tripHomeId: 'lanzhou',
      leg: null,
      pledge: null,
      returning: false,
    };
    b.world.persist();
    await b.world.consumeDuoAgreements(b.getNow());
    st = b.world.st;
    assert.equal(st.phase, 'traveling');
    assert.equal(st.leg.toId, 'xian');
    assert.equal(st.duoBridge.pendingRoutes.length, 0);
    assert.ok(st.duoBridge.appliedAgreementIds.includes('agr-trip-multi'));
    assert.equal(st.pledge.inviteId, 'duo:agr-trip-multi:1');
    assert.equal(st.duoBridge.preferredSpots.xian.spots[0], '兵马俑');
    receipts = readReceipts(b.dir).receipts;
    assert.equal(receipts.length, 2);
    assert.equal(receipts[1].stopIndex, 1);
    assert.equal(receipts[1].status, 'applied');
  } finally {
    await b.cleanup();
  }

  // 第 2 站失败：回执 rejected + 原因、不出发、移除队列并加入 applied
  const b2 = await boot({ ticket: [twoStops] });
  try {
    await b2.world.tick();
    assert.equal(b2.world.st.phase, 'traveling');
    b2.world.st = {
      ...b2.world.st,
      phase: 'home',
      hereId: 'lanzhou',
      leg: null,
      pledge: null,
      returning: false,
    };
    b2.world.persist();
    b2.world.travelWillingCheck = () => ({ ok: false, code: 'STAY', reason: '旅费不足，stay 档不接约' });
    await b2.world.consumeDuoAgreements(b2.getNow());
    const st = b2.world.st;
    assert.equal(st.phase, 'home');
    assert.equal(st.pledge, null);
    assert.equal(st.duoBridge.pendingRoutes.length, 0);
    assert.ok(st.duoBridge.appliedAgreementIds.includes('agr-trip-multi'));
    const receipts = readReceipts(b2.dir).receipts;
    assert.equal(receipts.length, 2);
    assert.equal(receipts[1].stopIndex, 1);
    assert.equal(receipts[1].status, 'rejected');
    assert.equal(receipts[1].code, 'STAY');
    assert.match(receipts[1].reason, /旅费不足/);
  } finally {
    await b2.cleanup();
  }
});

test('拒绝分支：STAY / PLEDGE_EXISTS / TRAVEL_IN_PROGRESS / CANCELLED / UNKNOWN_CITY / MALFORMED_TICKET / GO_TO_FAILED', async () => {
  // a) STAY（stub travelWillingCheck）
  {
    const b = await boot({ ticket: [makeAgreement({ agreementId: 'agr-stay' })] });
    try {
      b.world.travelWillingCheck = () => ({ ok: false, code: 'STAY', reason: '手头能动用旅费不足' });
      await b.world.consumeDuoAgreements(b.getNow());
      const st = b.world.st;
      assert.equal(st.phase, 'home');
      assert.equal(st.pledge, null);
      assert.equal(undefined, st.duoBridge.preferredSpots.chengdu);
      assert.ok(st.duoBridge.appliedAgreementIds.includes('agr-stay'));
      const r = readReceipts(b.dir).receipts[0];
      assert.equal(r.status, 'rejected');
      assert.equal(r.code, 'STAY');
      assert.match(r.reason, /旅费/);
    } finally {
      await b.cleanup();
    }
  }
  // b) PLEDGE_EXISTS
  {
    const existingPledge = {
      cityId: 'xian',
      days: 2,
      withPet: '小满',
      inviteId: 'old-pledge',
      acceptedAt: NOW_ISO,
      arrivedAt: null,
    };
    const b = await boot({ state: { phase: 'staying', hereId: 'chengdu', pledge: existingPledge }, ticket: [makeAgreement({ agreementId: 'agr-pledge' })] });
    try {
      await b.world.consumeDuoAgreements(b.getNow());
      const st = b.world.st;
      assert.equal(st.pledge.inviteId, 'old-pledge');
      assert.ok(st.duoBridge.appliedAgreementIds.includes('agr-pledge'));
      const r = readReceipts(b.dir).receipts[0];
      assert.equal(r.status, 'rejected');
      assert.equal(r.code, 'PLEDGE_EXISTS');
    } finally {
      await b.cleanup();
    }
  }
  // c) TRAVEL_IN_PROGRESS
  {
    const b = await boot({ ticket: [makeAgreement({ agreementId: 'agr-travel' })] });
    try {
      b.world.st = { ...b.world.st, phase: 'traveling' };
      b.world.persist();
      await b.world.consumeDuoAgreements(b.getNow());
      const st = b.world.st;
      assert.equal(st.pledge, null);
      assert.ok(st.duoBridge.appliedAgreementIds.includes('agr-travel'));
      const r = readReceipts(b.dir).receipts[0];
      assert.equal(r.status, 'rejected');
      assert.equal(r.code, 'TRAVEL_IN_PROGRESS');
    } finally {
      await b.cleanup();
    }
  }
  // d) CANCELLED（含 pendingRoutes 取消）
  {
    const b = await boot({ ticket: [makeAgreement({ agreementId: 'agr-cancel', status: 'cancelled' })] });
    try {
      await b.world.consumeDuoAgreements(b.getNow());
      const st = b.world.st;
      assert.equal(st.pledge, null);
      assert.ok(st.duoBridge.appliedAgreementIds.includes('agr-cancel'));
      const r = readReceipts(b.dir).receipts[0];
      assert.equal(r.status, 'ignored');
      assert.equal(r.code, 'CANCELLED');
    } finally {
      await b.cleanup();
    }
  }
  // e) UNKNOWN_CITY
  {
    const b = await boot({
      ticket: [makeAgreement({
        agreementId: 'agr-unknown',
        routeStops: [{ stopIndex: 0, cityId: 'atlantis', city: '不存在城', days: 2, preferredSpots: [] }],
      })],
    });
    try {
      await b.world.consumeDuoAgreements(b.getNow());
      const st = b.world.st;
      assert.equal(st.pledge, null);
      assert.ok(st.duoBridge.appliedAgreementIds.includes('agr-unknown'));
      const r = readReceipts(b.dir).receipts[0];
      assert.equal(r.status, 'rejected');
      assert.equal(r.code, 'UNKNOWN_CITY');
    } finally {
      await b.cleanup();
    }
  }
  // f) MALFORMED_TICKET
  {
    const b = await boot({
      ticket: [makeAgreement({
        agreementId: 'agr-malformed',
        routeStops: [{ stopIndex: 0, cityId: 'chengdu', city: '成都', days: 0, preferredSpots: [] }],
      })],
    });
    try {
      await b.world.consumeDuoAgreements(b.getNow());
      const st = b.world.st;
      assert.equal(st.pledge, null);
      assert.ok(st.duoBridge.appliedAgreementIds.includes('agr-malformed'));
      const r = readReceipts(b.dir).receipts[0];
      assert.equal(r.status, 'rejected');
      assert.equal(r.code, 'MALFORMED_TICKET');
    } finally {
      await b.cleanup();
    }
  }
  // g) GO_TO_FAILED：回滚 pledge 与 preferredSpots
  {
    const b = await boot({ ticket: [makeAgreement({ agreementId: 'agr-goto' })] });
    try {
      b.world.goTo = async () => ({ text: '钱不够坐高铁，买不起票', isError: true });
      await b.world.consumeDuoAgreements(b.getNow());
      const st = b.world.st;
      assert.equal(st.phase, 'home');
      assert.equal(st.pledge, null);
      assert.equal(st.duoBridge.preferredSpots.chengdu, undefined);
      assert.ok(st.duoBridge.appliedAgreementIds.includes('agr-goto'));
      const r = readReceipts(b.dir).receipts[0];
      assert.equal(r.status, 'rejected');
      assert.equal(r.code, 'GO_TO_FAILED');
      assert.equal(r.reason, '钱不够坐高铁，买不起票');
    } finally {
      await b.cleanup();
    }
  }
  // h) 坏 JSON / 坏 schema 指令票：忽略并 log warn 不崩
  {
    const b = await boot({
      ticket: [makeAgreement({
        agreementId: 'agr-bad-schema',
        routeStops: [{ stopIndex: 0, cityId: 'chengdu', city: '成都', days: 2 }],
      })],
    });
    try {
      writeFileSync(join(b.dir, DUO_TICKET_FILE), '{not json', 'utf8');
      await b.world.consumeDuoAgreements(b.getNow());
      assert.equal(b.world.st.pledge, null);
      assert.ok(b.warns.some((w) => w.includes('JSON 损坏')));
      writeFileSync(join(b.dir, DUO_TICKET_FILE), JSON.stringify({ schemaVersion: 2, agreements: [] }), 'utf8');
      await b.world.consumeDuoAgreements(b.getNow());
      assert.ok(b.warns.some((w) => w.includes('schema')));
    } finally {
      await b.cleanup();
    }
  }
});

test('回执文件写失败保留 state、下轮补写不重复执行且仅 1 条；normalize 容错截断坏 duoBridge', async () => {
  const b = await boot({
    ticket: [makeAgreement({
      agreementId: 'agr-recover',
      status: 'cancelled',
      routeStops: [{ stopIndex: 0, cityId: 'chengdu', city: '成都', days: 2 }],
    })],
  });
  try {
    const receiptsPath = join(b.dir, DUO_RECEIPTS_FILE);
    // 用目录阻塞 rename 模拟写盘失败
    mkdirSync(receiptsPath, { recursive: true });
    writeFileSync(join(receiptsPath, 'blocker'), 'x', 'utf8');
    await b.world.consumeDuoAgreements(b.getNow());
    assert.equal(b.world.st.duoBridge.receipts.length, 1);
    assert.equal(b.world.st.duoBridge.receipts[0].status, 'ignored');
    assert.ok(b.warns.some((w) => w.includes('回执文件写入失败')));
    assert.equal(existsSync(join(receiptsPath, 'blocker')), true);

    // 清障后下一 tick 补写回执文件，且不重复执行/不重复追加
    rmSync(receiptsPath, { recursive: true, force: true });
    await b.world.consumeDuoAgreements(b.getNow());
    const rf = readReceipts(b.dir);
    assert.equal(rf.schemaVersion, 1);
    assert.equal(rf.receipts.length, 1);
    assert.equal(rf.receipts[0].agreementId, 'agr-recover');
    assert.equal(b.world.st.duoBridge.receipts.length, 1);
    await b.world.consumeDuoAgreements(b.getNow());
    assert.equal(readReceipts(b.dir).receipts.length, 1);
  } finally {
    await b.cleanup();
  }

  // normalize 坏数据：截断/丢弃/legacy 数组兼容
  const dir = mkdtempSync(join(tmpdir(), 'jr-duo-norm-'));
  try {
    const hugeApplied = Array.from({ length: 240 }, (_, i) => `agr-${i}`);
    const receipts = Array.from({ length: 120 }, (_, i) => ({
      agreementId: `agr-r-${i}`, stopIndex: 0, status: 'applied', appliedAtMs: i, worldAtMs: i,
    }));
    const pendingRoutes = Array.from({ length: 4 }, (_, i) => ({
      agreementId: `agr-p-${i}`,
      meta: { withPetId: 'p', withPetName: 'P', withPetIds: ['p'], withPetNames: ['P'], transportMode: '高铁', budgetSplit: 'AA' },
      stops: [{ stopIndex: 0, cityId: 'chengdu', city: '成都', days: 2, preferredSpots: ['锦里'] }],
      nextIndex: 0,
      acceptedAtIso: NOW_ISO,
    }));
    const prefSpots = { legacy: ['锦里', '', '锦里'] };
    for (let i = 0; i < 55; i++) prefSpots[`city${i}`] = { agreementId: 'agr', spots: ['锦里'], recordedAtIso: NOW_ISO };
    new StateStore(dir).save({
      ...initialState('lanzhou'),
      duoBridge: {
        appliedAgreementIds: [...hugeApplied, 123, ''],
        pendingRoutes: [...pendingRoutes, { agreementId: '', stops: [] }, 'bad'],
        preferredSpots: prefSpots,
        receipts: [...receipts, { agreementId: 'bad', stopIndex: -1, status: 'applied' }, { agreementId: 'x', stopIndex: 0, status: 'weird' }],
      },
    });
    const loaded = new StateStore(dir).load('lanzhou');
    assert.equal(loaded.problem, null);
    const db = loaded.state.duoBridge;
    assert.ok(db);
    assert.ok(db.appliedAgreementIds.length <= 200);
    assert.ok(db.appliedAgreementIds.every((x) => typeof x === 'string' && x.length > 0));
    assert.ok(db.pendingRoutes.length <= 2);
    assert.ok(db.pendingRoutes.every((r) => r.agreementId && r.stops.length >= 1));
    assert.ok(Object.keys(db.preferredSpots).length <= 40);
    assert.deepEqual(db.preferredSpots.legacy.spots, ['锦里']);
    assert.ok(db.receipts.length <= 100);
    assert.ok(db.receipts.every((r) => typeof r.agreementId === 'string' && r.status));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('单 34 P0：省略英文 cityId 仅中文「成都」出发仍规范化 pledge/leg/preferredSpots/回执，零 pledge-yield，冷重启存活', async () => {
  const b = await boot({
    ticket: [makeAgreement({
      agreementId: 'agr-trip-cn-city',
      tripId: 'trip-cn-city',
      transportMode: '飞机',
      routeStops: [
        { stopIndex: 0, cityId: '成都', city: '成都', days: 3, preferredSpots: ['锦里', '宽窄巷子'] },
      ],
    })],
  });
  try {
    await b.world.tick();
    const st = b.world.st;
    assert.equal(st.phase, 'traveling');
    assert.ok(st.leg);
    assert.equal(st.leg.toId, 'chengdu');
    assert.equal(st.leg.modeId, 'plane', '约定飞机必须生效，不能被误判改目的地后退回火车');
    assert.equal(st.pledge?.cityId, 'chengdu', 'pledge 必须写规范英文 cityId');
    assert.equal(st.pledge?.modeId, 'plane');
    assert.equal(st.duoBridge.preferredSpots['成都'], undefined, '不得混入中文城市 key');
    const pref = st.duoBridge.preferredSpots.chengdu;
    assert.ok(pref);
    assert.deepEqual(pref.spots, ['锦里', '宽窄巷子']);
    const pool = buildOpenSpotPool(cityById('chengdu'), DATE, { duoBridge: st.duoBridge });
    assert.equal(pool[0].tag, '同行约定');
    assert.equal(pool[1].tag, '同行约定');
    assert.equal(b.events.some((e) => /pledge-yield|改了目的地|只能推了/.test(JSON.stringify(e))), false, '不得误推 pledge-yield');
    const rf = readReceipts(b.dir);
    assert.equal(rf.receipts.length, 1);
    assert.equal(rf.receipts[0].status, 'applied');
    assert.equal(rf.receipts[0].cityId, 'chengdu', '回执 cityId 必须规范为英文 id');

    // 冷重启：state 归一后 pledge 仍存活
    await b.world.stop();
    const world2 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', restDays: 0 },
      dataDir: b.dir,
      botName: '测试',
      now: () => b.getNow(),
    });
    await world2.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => ({ ...e, blobs: [] }),
      pushDeferred() {},
      store: {},
      drainPendingEvents: async () => [],
    });
    assert.equal(world2.st.pledge?.cityId, 'chengdu', '冷重启后 pledge 必须存活');
    assert.equal(world2.st.pledge?.modeId, 'plane');
    assert.ok(world2.st.duoBridge.preferredSpots.chengdu);
    await world2.stop();
  } finally {
    await b.cleanup();
  }

  // 存量坏档归一：中文 pledge.cityId / preferredSpots key 也纠正为英文 id
  const dir = mkdtempSync(join(tmpdir(), 'jr-duo-cn-norm-'));
  try {
    new StateStore(dir).save({
      ...initialState('lanzhou'),
      phase: 'staying',
      hereId: 'chengdu',
      pledge: { cityId: '成都', days: 2, withPet: '克罗艾', inviteId: 'duo:old:0', acceptedAt: NOW_ISO, arrivedAt: null, modeId: 'plane' },
      duoBridge: {
        appliedAgreementIds: [], pendingRoutes: [], receipts: [],
        preferredSpots: { '成都': { agreementId: 'old', spots: ['锦里'], recordedAtIso: NOW_ISO } },
      },
    });
    const loaded = new StateStore(dir).load('lanzhou').state;
    assert.equal(loaded.pledge?.cityId, 'chengdu');
    assert.ok(loaded.duoBridge?.preferredSpots.chengdu);
    assert.equal(loaded.duoBridge?.preferredSpots['成都'], undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('mapMode：高铁/动车/火车/铁路→train、飞机/飞→plane、自驾/开车/汽车→car、巴士/大巴/公交→bus、轮/船→ship，未知省略', () => {
  for (const w of ['高铁', '动车', '火车', '铁路']) assert.equal(mapDuoTransportMode(w), 'train', w);
  for (const w of ['飞机', '飞']) assert.equal(mapDuoTransportMode(w), 'plane', w);
  for (const w of ['自驾', '开车', '汽车']) assert.equal(mapDuoTransportMode(w), 'car', w);
  for (const w of ['巴士', '大巴', '公交']) assert.equal(mapDuoTransportMode(w), 'bus', w);
  for (const w of ['游轮', '轮船', '船']) assert.equal(mapDuoTransportMode(w), 'ship', w);
  assert.equal(mapDuoTransportMode(''), undefined);
  assert.equal(mapDuoTransportMode('热气球'), undefined);
});

test('journey-public.json 写入 wishlist 与 plannedRoute（有 pledge 时），无计划时 plannedRoute 为 null', async () => {
  const b = await boot({
    state: {
      phase: 'staying',
      hereId: 'chengdu',
      wishes: ['chengdu', 'xian'],
      taste: { place: [{ name: '海边', like: true }], food: [], scenery: [] },
      pledge: {
        cityId: 'xian', days: 2, withPet: '克罗艾', inviteId: 'duo:agr-w:0',
        acceptedAt: NOW_ISO, arrivedAt: null, modeId: 'train',
      },
      ownerPlans: [{ id: 'op1', cityId: 'xian', cityName: '西安', days: 2, spot: '兵马俑', note: '', source: 'owner', createdAt: NOW_ISO }],
    },
  });
  try {
    b.world.writePublic();
    const pub = JSON.parse(readFileSync(join(b.dir, 'journey-public.json'), 'utf8'));
    assert.ok(Array.isArray(pub.wishlist));
    assert.ok(pub.wishlist.includes('成都') || pub.wishlist.includes('西安'));
    assert.ok(pub.wishlist.includes('西安'));
    assert.ok(JSON.stringify(pub.wishlist).length <= 300);
    assert.ok(pub.plannedRoute);
    assert.equal(pub.plannedRoute.toCityId, 'xian');
    assert.equal(pub.plannedRoute.toCity, '西安');
    assert.equal(pub.plannedRoute.days, 2);
    assert.equal(pub.plannedRoute.transportMode, '高铁');
    assert.deepEqual(pub.plannedRoute.userSpots, ['兵马俑']);
    assert.ok(JSON.stringify(pub.plannedRoute).length <= 400);
  } finally {
    await b.cleanup();
  }

  const b2 = await boot({ state: { phase: 'home', hereId: 'lanzhou', wishes: [] } });
  try {
    b2.world.writePublic();
    const pub = JSON.parse(readFileSync(join(b2.dir, 'journey-public.json'), 'utf8'));
    assert.deepEqual(pub.wishlist, []);
    assert.equal(pub.plannedRoute, null);
  } finally {
    await b2.cleanup();
  }
});

test('旧 Duo 旅票只接受唯一同伴，拒绝多人或矛盾字段时不查资金、不出发、不写同行计划', async () => {
  for (const over of [
    { withPetIds: ['p1', 'p2'], withPetNames: ['同名', '同名'] },
    { withPetIds: ['p2'] },
    { withPetNames: ['甲', '乙'] },
    { withPetId: '', withPetIds: [] },
  ]) {
    const a = makeAgreement({ withPetId: 'p1', withPetIds: ['p1'], withPetName: '甲', withPetNames: ['甲'], ...over });
    const b = await boot({ ticket: [a] });
    try {
      const w = b.world;
      const before = w.st.spent;
      const calls = [];
      for (const method of ['goTo', 'lifeTravelGateCheck', 'addSpent', 'queueLifeSpend']) {
        const original = w[method];
        w[method] = function (...args) { calls.push(method); return original.apply(this, args); };
      }
      await w.consumeDuoAgreements(b.getNow());
      await w.consumeDuoAgreements(b.getNow());
      assert.deepEqual(calls, []);
      assert.equal(w.st.phase, 'home');
      assert.equal(w.st.leg, null);
      assert.equal(w.st.pledge, null);
      assert.equal(w.st.spent, before);
      assert.equal(existsSync(join(b.dir, 'life-spend')), false);
      assert.equal(existsSync(join(b.dir, 'life-pending')), false);
      assert.deepEqual(w.st.duoBridge.preferredSpots, {});
      assert.deepEqual(w.st.duoBridge.pendingRoutes, []);
      assert.deepEqual(readReceipts(b.dir).receipts.map(r => [r.status, r.code]), [['rejected', 'MALFORMED_TICKET']]);
      assert.match(readReceipts(b.dir).receipts[0].reason, /唯一.*同伴/);
    } finally { await b.cleanup(); }
  }
});

test('旧 Duo 队列冷启及同号改票都不能给第三位续行，已完成站保留且取消优先', async () => {
  const a = makeAgreement({ withPetId: 'p1', withPetIds: ['p1'], withPetName: '甲', withPetNames: ['甲'] });
  const mixed = { ...a, withPetIds: ['p1', 'p2'], withPetNames: ['甲', '乙'] };
  for (const [meta, ticket, expected] of [
    [mixed, null, 'rejected'],
    [a, [mixed], 'rejected'],
    [a, [{ ...a, withPetId: 'p2', withPetIds: ['p2'] }], 'rejected'],
    [mixed, [{ ...mixed, status: 'cancelled' }], 'ignored'],
  ]) {
    const stops = [...a.routeStops, { stopIndex: 1, cityId: 'xian', city: '西安', days: 2 }];
    const prior = { agreementId: a.agreementId, stopIndex: 0, status: 'applied', cityId: 'chengdu', appliedAtMs: 1000, worldAtMs: 1000 };
    const pending = { agreementId: a.agreementId, tripId: a.tripId, nextIndex: 1, acceptedAtIso: NOW_ISO, meta, stops };
    const b = await boot({ state: { duoBridge: { appliedAgreementIds: [], preferredSpots: {}, pendingRoutes: [pending], receipts: [prior] } }, ticket });
    try {
      assert.equal(b.world.st.duoBridge.pendingRoutes.length, 1);
      await b.world.consumeDuoAgreements(b.getNow());
      const { st } = b.world;
      assert.equal(st.phase, 'home');
      assert.equal(st.pledge, null);
      assert.deepEqual(st.duoBridge.pendingRoutes, []);
      assert.deepEqual(st.duoBridge.receipts.map(r => [r.stopIndex, r.status]), [[0, 'applied'], [1, expected]]);
    } finally { await b.cleanup(); }
  }
});

test('旧 Duo 单值旅票照常出发；同名邻居和本人抵达都不能证实旅伴到场', async () => {
  const b = await boot({ ticket: [makeAgreement({ withPetId: 'p1', withPetName: '同名', withPetIds: undefined, withPetNames: undefined })] });
  try {
    const w = b.world;
    await w.consumeDuoAgreements(b.getNow());
    assert.equal(w.st.phase, 'traveling');
    assert.deepEqual(w.st.pledge.withPetIds, ['p1']);
    const pledge = w.st.pledge;
    w.st = { ...w.st, phase: 'staying', leg: null, hereId: 'xian',
      pledge: { ...pledge, meetCityId: 'xian', meetArrivedAt: NOW_ISO } };
    const board = { list: [{ pet: '同名', doing: '逛街' }], here: 1 };
    w.plan = { neighbors: board.list };
    w.noteNeighbors('xian', DATE, board, NOW_MS);
    assert.ok(!w.st.pledge.meetSeenAt);
    assert.match(w.mateLine(w.st.pledge, 'xian', 1, b.getNow()), /未确认/);
    assert.match(w.basePledgeText(b.getNow()), /未确认/);
    assert.deepEqual(await w.matesHere(w.st.pledge, cityById('xian'), b.getNow()), { names: [], ok: false });
    w.st = { ...w.st, hereId: 'chengdu', pledge: { ...pledge, arrivedAt: NOW_ISO } };
    assert.doesNotMatch(w.photoCompanionLabel('chengdu'), /同名/);
    assert.equal(w.impressionAsk(w.st.pledge), '');
    assert.match(w.mateLine(w.st.pledge, 'chengdu', 1, b.getNow()), /未确认/);
    assert.match(w.basePledgeText(b.getNow()), /未确认/);
    w.st.pledge = { ...w.st.pledge, withPetIds: ['p1', 'p2'] };
    assert.equal(w.activePledge(b.getNow()), null);
    w.st.pledge.inviteId = '12345678abcdef90';
    assert.ok(w.activePledge(b.getNow()), '原有联机多人约定仍有效');
  } finally { await b.cleanup(); }
});
