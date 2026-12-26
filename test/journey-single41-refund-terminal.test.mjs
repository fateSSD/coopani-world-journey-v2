/**
 * 单 41 退修（双仓协调 Journey 侧）：Life 持久已退终态、来源/kind 校验与终态回执冲突暂停回归。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const {
  transportBuyId, transportCarId,
  readLifePendingPaymentEvidence, readLifePaymentTerminal, readLegacySpendStatus,
  writeTransportBuyTicket, validateLifeTerminalReceipt,
} = await import('../src/life-pending.ts');

const NOW = new Date('2026-12-21T02:00:00Z');
const silent = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };
const fakeHost = () => ({
  log: silent,
  pushEvent: async (e) => e,
  pushDeferred() {},
  store: {},
  drainPendingEvents: async () => [],
});
const writeJson = (file, obj) => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, JSON.stringify(obj), 'utf8');
};
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

function seed(dir, extra = {}) {
  new StateStore(dir).save({ ...initialState('lanzhou'), lastSeenAt: NOW.toISOString(), ...extra });
}

function makeLeg(extra = {}) {
  return {
    id: 'leg-term-1',
    fromId: 'chengdu',
    toId: 'xian',
    modeId: 'train',
    km: 800,
    durationWorldHours: 8,
    departedAt: NOW.toISOString(),
    arriveAt: new Date(NOW.getTime() + 8 * 3_600_000).toISOString(),
    speed: 1,
    viaIds: [],
    createdAt: NOW.toISOString(),
    fare: 397,
    ticketFare: 397,
    ...extra,
  };
}

async function boot(dir, cfgExtra = {}, clock = { now: NOW }) {
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', hubUrl: '', ...cfgExtra },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => clock.now,
    realNow: () => clock.now,
  });
  await w.start(fakeHost());
  return w;
}

test('41J① Life 证据/终态严格来源校验：未知来源、双缺暂停；合法旧 kind 缺 source 兼容；已退终态视为 terminal', () => {
  for (const [label, rec, expected] of [
    ['bad-source', { id: 'p1', kind: 'spend', source: 'mystery', ownPaid: 97, allowancePaid: 300 }, 'conflict'],
    ['bad-missing', { id: 'p1', ownPaid: 97, allowancePaid: 300 }, 'conflict'],
    ['missing-kind', { id: 'p1', source: 'journey', ownPaid: 97, allowancePaid: 300 }, 'conflict'],
    ['old-spend', { id: 'p1', kind: 'spend', ownPaid: 97, allowancePaid: 300 }, 'paid'],
    ['old-travel-basic', { id: 'p1', kind: 'travel_basic', ownPaid: 97, allowancePaid: 300 }, 'paid'],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), `jr-41-${label}-`));
    try {
      writeJson(join(dir, 'life-state.json'), { updatedAt: NOW.toISOString(), pendingPayments: { p1: rec } });
      const ev = readLifePendingPaymentEvidence(dir, 'p1', 397);
      assert.equal(ev.status, expected, `${label} => ${JSON.stringify(ev)}`);
      if (expected === 'paid') {
        assert.equal(ev.ownPaid, 97);
        assert.equal(ev.allowancePaid, 300);
      }
      const sent = writeTransportBuyTicket(dir, 'p1', 397, '路费', NOW.toISOString());
      assert.equal(sent, expected === 'paid' ? false : false, '已有支付或冲突证据都不得重投新票');
      assert.equal(existsSync(join(dir, 'life-pending', 'p1.json')), false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-41-terminal-'));
    try {
      writeJson(join(dir, 'life-state.json'), {
        updatedAt: NOW.toISOString(),
        pendingPayments: {},
        pendingPaymentTerminals: {
          p1: {
            id: 'p1', kind: 'spend', ownPaid: 97, allowancePaid: 300, ownRefunded: 97, allowanceRefunded: 300,
            totalRefunded: 397, amount: 397, status: 'refunded', settledAtMs: NOW.getTime(),
          },
          p2: {
            id: 'p2', kind: 'travel_basic', source: 'journey', ownPaid: 397, allowancePaid: 0, ownRefunded: 397, allowanceRefunded: 0,
            totalRefunded: 397, amount: 398, status: 'refunded', settledAtMs: NOW.getTime(),
          },
        },
      });
      const term = readLifePaymentTerminal(dir, 'p1', 397);
      assert.equal(term.status, 'terminal');
      assert.equal(term.terminalStatus, 'refunded');
      const ev = readLifePendingPaymentEvidence(dir, 'p1', 397);
      assert.equal(ev.status, 'refunded');
      assert.equal(writeTransportBuyTicket(dir, 'p1', 397, '路费', NOW.toISOString()), false, '已退终态不得重投');
      assert.equal(existsSync(join(dir, 'life-pending', 'p1.json')), false);
      assert.notEqual(readLifePendingPaymentEvidence(dir, 'p1', 398).status, 'paid', '面额不符不得当 paid');
      assert.equal(readLifePendingPaymentEvidence(dir, 'p2', 397).status, 'conflict', '终态金额与分账不一致须暂停');
      // 旧简表与 Life 终态冲突时 terminal 优先，不再当 applied 退款
      writeJson(join(dir, 'life-spend-settled.json'), { settled: [{ id: 'p1', status: 'applied' }] });
      const legacy = readLegacySpendStatus(dir, 'p1');
      assert.equal(legacy.settled, 'rejected');
      assert.match(String(legacy.reason), /LIFE_TERMINAL_REFUNDED/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('41J② 仅恢复 Journey 退款前在途档：tick/撤改不重投已退原票、不再发起退款', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-41-restore-'));
  try {
    const legId = 'leg-restore-1';
    const buyId = transportBuyId(legId);
    const carId = transportCarId(legId);
    const leg = makeLeg({
      id: legId, paidVia: 'life',
      spendPendingId: buyId, origTicketStatus: 'pending',
      carSpendPendingId: carId, origCarStatus: 'pending', carFare: 600,
      departedRealMs: NOW.getTime(),
    });
    seed(dir, {
      phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 997, leg,
      car: { fuel: 'oil', days: 3, km: 0 },
    });
    writeJson(join(dir, 'life-state.json'), {
      updatedAt: NOW.toISOString(),
      money: { cash: 10044, ownCash: 9745, allowanceCash: 299 },
      pendingPayments: {},
      pendingPaymentTerminals: {
        [buyId]: {
          id: buyId, kind: 'spend', ownPaid: 97, allowancePaid: 300, ownRefunded: 97, allowanceRefunded: 300,
          totalRefunded: 397, amount: 397, status: 'refunded', settledAtMs: NOW.getTime(),
        },
        [carId]: {
          id: carId, kind: 'spend', ownPaid: 600, allowancePaid: 0, ownRefunded: 600, allowanceRefunded: 0,
          totalRefunded: 600, amount: 600, status: 'refunded', settledAtMs: NOW.getTime(),
        },
      },
    });
    const clock = { now: NOW };
    const w = await boot(dir, { payFromLife: false, moneyEnabled: false }, clock);
    await w.tick();
    assert.equal(w.st.leg?.origTicketStatus, 'rejected', 'Life 已退终态必须视为 terminal；不得当 pending/paid');
    assert.equal(w.st.leg?.origCarStatus, 'rejected');
    assert.equal(w.st.leg?.ownPaid, undefined);
    assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false, '不得重投已退原票');
    assert.equal(existsSync(join(dir, 'life-pending', `${carId}.json`)), false);
    assert.deepEqual(readJson(join(dir, 'life-state.json')).money, { cash: 10044, ownCash: 9745, allowanceCash: 299 });

    clock.now = new Date(NOW.getTime() + 300_000);
    const r = await w.goTo('兰州', '');
    assert.equal(r.isError, undefined, String(r.text));
    assert.equal(w.st.phase, 'home');
    assert.equal(w.st.pendingLegCancel, null);
    assert.equal(w.st.car, null);
    const pendingDir = join(dir, 'life-pending');
    const files = existsSync(pendingDir) ? readdirSync(pendingDir).filter((f) => f.endsWith('.json')) : [];
    assert.deepEqual(files, [], '不得再发退款票或原票');
    assert.equal(readJson(join(dir, 'life-state.json')).pendingPayments[buyId], undefined);
    assert.equal(readJson(join(dir, 'life-state.json')).pendingPaymentTerminals[buyId].status, 'refunded');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('41J③ 已 applied 的原票等待退款收口时遇到 Life 已退终态：保留 applied 不降级', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-41-preserve-applied-'));
  try {
    const legId = 'leg-preserve';
    const buyId = transportBuyId(legId);
    const leg = makeLeg({
      id: legId, paidVia: 'life', spendPendingId: buyId,
      origTicketStatus: 'applied', ownPaid: 97, allowancePaid: 300,
      departedRealMs: NOW.getTime(),
    });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
    writeJson(join(dir, 'life-state.json'), {
      updatedAt: NOW.toISOString(),
      pendingPaymentTerminals: {
        [buyId]: {
          id: buyId, kind: 'travel_basic', source: 'journey', ownPaid: 97, allowancePaid: 300,
          ownRefunded: 97, allowanceRefunded: 300, totalRefunded: 397, amount: 397,
          status: 'refunded', settledAtMs: NOW.getTime(),
        },
      },
    });
    const w = await boot(dir, { moneyEnabled: false });
    w.captureTransportOrigReceipt(w.st.leg);
    assert.equal(w.st.leg.origTicketStatus, 'applied', '等待退款收口时不得被已退终态改成 rejected');
    assert.equal(w.st.leg.ownPaid, 97);
    assert.equal(w.st.leg.allowancePaid, 300);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('41J④ 原票回执与请求不一致（错额/来源未知/事件类型错）：暂停核账、不返回 applied、不发起退款、不归档', async () => {
  const variants = [
    { label: 'amount', receipt: { status: 'applied', kind: 'travel_basic', source: 'journey', ownPaid: 98, allowancePaid: 300 } },
    { label: 'source', receipt: { status: 'applied', kind: 'travel_basic', source: 'mystery', ownPaid: 97, allowancePaid: 300 } },
    { label: 'kind', receipt: { status: 'applied', kind: 'travel_refund', source: 'journey', ownPaid: 97, allowancePaid: 300 } },
    { label: 'missing-kind', receipt: { status: 'applied', kind: '', ownPaid: 97, allowancePaid: 300 } },
  ];
  for (const v of variants) {
    const dir = mkdtempSync(join(tmpdir(), `jr-41-receipt-${v.label}-`));
    try {
      const legId = `leg-r-${v.label}`;
      const buyId = transportBuyId(legId);
      const leg = makeLeg({
        id: legId, paidVia: 'life', spendPendingId: buyId,
        origTicketStatus: 'pending', ticketFare: 397, fare: 397,
        departedRealMs: NOW.getTime(),
      });
      seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
      const rdir = join(dir, 'life-pending', 'receipts');
      mkdirSync(rdir, { recursive: true });
      const rfile = join(rdir, `${buyId}.json`);
      writeJson(rfile, { pendingId: buyId, ...v.receipt });
      const clock = { now: NOW };
      const w = await boot(dir, { payFromLife: false, moneyEnabled: false }, clock);
      await w.tick();
      assert.equal(w.st.leg.origTicketStatus, 'pending', `${v.label} 冲突必须暂停，不得 applied/rejected 落定`);
      assert.equal(w.st.leg.ownPaid, undefined);
      assert.equal(existsSync(rfile), true, `${v.label} 冲突回执保留待核账`);
      assert.equal(existsSync(join(dir, 'life-pending', `${transportBuyId(legId).replace('buy', 'refund')}.json`)), false);
      clock.now = new Date(NOW.getTime() + 300_000);
      const r = await w.goTo('兰州', '');
      assert.match(String(r.text), /冻住|终态/, `${v.label} 冲突时撤改应冻结`);
      const files = existsSync(join(dir, 'life-pending'))
        ? readdirSync(join(dir, 'life-pending')).filter((f) => f.startsWith('lp-tr-refund-') || f.startsWith('lp-tr-car-refund-'))
        : [];
      assert.deepEqual(files, [], `${v.label} 不得发起退款票`);
      assert.equal(existsSync(rfile), true, `${v.label} 不得归档冲突回执`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  // 纯契约：合法旧 kind 缺 source 的回执仍兼容，未知来源/错额拒绝
  assert.equal(validateLifeTerminalReceipt(
    { pendingId: 'x', kind: 'travel_basic', status: 'applied', ownPaid: 97, allowancePaid: 300 },
    { id: 'x', kind: 'travel_basic', amount: 397 },
  ).ok, true);
  assert.equal(validateLifeTerminalReceipt(
    { pendingId: 'x', kind: 'travel_basic', status: 'applied', source: 'mystery', ownPaid: 97, allowancePaid: 300 },
    { id: 'x', kind: 'travel_basic', amount: 397 },
  ).ok, false);
  assert.equal(validateLifeTerminalReceipt(
    { pendingId: 'x', kind: 'travel_basic', status: 'applied', ownPaid: 98, allowancePaid: 300 },
    { id: 'x', kind: 'travel_basic', amount: 397 },
  ).ok, false);
});
