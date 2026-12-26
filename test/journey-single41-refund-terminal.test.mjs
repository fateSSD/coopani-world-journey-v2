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

test('41J⑤ 升级前已裁切旧档：按 Life 账本历史已全退视为终端，不补票不重算退款；不完整历史暂停', async () => {
  const legId = 'leg-hist-1';
  const buyId = transportBuyId(legId);
  const carId = transportCarId(legId);
  const ledgerRows = (complete) => [
    { id: `spend-${buyId}`, ts: NOW.toISOString(), kind: 'expense', amount: 397, source: 'journey', ownDelta: -97, allowanceDelta: -300, ownAfter: 9853, allowanceAfter: 0, tripId: 'legacy-hist', category: 'travel_basic', purpose: 'travel_basic' },
    { id: `spend-${carId}`, ts: NOW.toISOString(), kind: 'expense', amount: 600, source: 'journey', ownDelta: -600, allowanceDelta: 0, ownAfter: 9253, allowanceAfter: 0, tripId: 'legacy-hist', category: 'travel_basic', purpose: 'travel_basic' },
    ...(complete ? [
      { id: 'pending-refund-lp-tr-refund-hist', ts: NOW.toISOString(), kind: 'income', amount: 397, source: 'journey', ownDelta: 97, allowanceDelta: 300, pendingId: 'lp-tr-refund-hist', refPendingId: buyId, category: 'travel_basic', purpose: 'travel_refund' },
      { id: 'pending-refund-lp-tr-car-refund-hist', ts: NOW.toISOString(), kind: 'income', amount: 600, source: 'journey', ownDelta: 600, allowanceDelta: 0, pendingId: 'lp-tr-car-refund-hist', refPendingId: carId, category: 'travel_basic', purpose: 'travel_refund' },
    ] : []),
  ];
  // 完整历史：证据直接可证全退
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-41-hist-ok-'));
    try {
      writeJson(join(dir, 'life-state.json'), {
        updatedAt: NOW.toISOString(),
        money: { cash: 10044, ownCash: 9745, allowanceCash: 299 },
        pendingPayments: {},
      });
      writeFileSync(join(dir, 'life-ledger.jsonl'), ledgerRows(true).map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
      const term = readLifePaymentTerminal(dir, buyId, 397);
      assert.equal(term.status, 'terminal');
      assert.equal(term.terminalStatus, 'refunded');
      const ev = readLifePendingPaymentEvidence(dir, buyId, 397);
      assert.equal(ev.status, 'refunded');
      assert.equal(ev.ownPaid, 97);
      assert.equal(ev.allowancePaid, 300);
      assert.equal(writeTransportBuyTicket(dir, buyId, 397, '路费', NOW.toISOString()), false);
      assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false);
      assert.equal(readLegacySpendStatus(dir, buyId).settled, 'rejected');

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
      const clock = { now: NOW };
      const w = await boot(dir, { payFromLife: false, moneyEnabled: false }, clock);
      await w.tick();
      assert.equal(w.st.leg?.origTicketStatus, 'rejected');
      assert.equal(w.st.leg?.origCarStatus, 'rejected');
      assert.equal(w.st.leg?.ownPaid, undefined);
      assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false, '历史已退不得重投原票');
      assert.equal(existsSync(join(dir, 'life-pending', `${carId}.json`)), false);
      clock.now = new Date(NOW.getTime() + 300_000);
      const r = await w.goTo('兰州', '');
      assert.equal(r.isError, undefined, String(r.text));
      assert.equal(w.st.phase, 'home');
      const pendingDir = join(dir, 'life-pending');
      const files = existsSync(pendingDir) ? readdirSync(pendingDir).filter((f) => f.endsWith('.json')) : [];
      assert.deepEqual(files, [], '历史已退不得再发退款票');
      assert.deepEqual(readJson(join(dir, 'life-state.json')).money, { cash: 10044, ownCash: 9745, allowanceCash: 299 });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  // 不完整历史（只有原支出无退款）：冲突暂停，不补票不假装 paid
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-41-hist-bad-'));
    try {
      writeJson(join(dir, 'life-state.json'), {
        updatedAt: NOW.toISOString(),
        money: { cash: 10044, ownCash: 9745, allowanceCash: 299 },
        pendingPayments: {},
      });
      writeFileSync(join(dir, 'life-ledger.jsonl'), ledgerRows(false).map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
      const term = readLifePaymentTerminal(dir, buyId, 397);
      assert.equal(term.status, 'conflict');
      const ev = readLifePendingPaymentEvidence(dir, buyId, 397);
      assert.equal(ev.status, 'conflict');
      assert.equal(writeTransportBuyTicket(dir, buyId, 397, '路费', NOW.toISOString()), false, '历史证据不完整不得重投');
      assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false);
      const leg = makeLeg({
        id: legId, paidVia: 'life', spendPendingId: buyId, origTicketStatus: 'pending',
        ticketFare: 397, fare: 397, departedRealMs: NOW.getTime(),
      });
      seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
      const clock = { now: NOW };
      const w = await boot(dir, { payFromLife: false, moneyEnabled: false }, clock);
      await w.tick();
      assert.equal(w.st.leg?.origTicketStatus, 'pending', '历史证据冲突保持暂停，不 applied');
      assert.equal(w.st.leg?.ownPaid, undefined);
      assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('41J⑥ 损坏终态逐账户退足：under/over/partial 冲突暂停，legit 全退正常返回 terminal', () => {
  const id = 'p-dmg';
  for (const [label, ownRef, allowRef, expected] of [
    ['under', 0, 300, 'conflict'],
    ['over', 98, 300, 'conflict'],
    ['partial', 50, 300, 'conflict'],
    ['legit', 97, 300, 'terminal'],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), `jr-41-dmg-${label}-`));
    try {
      writeJson(join(dir, 'life-state.json'), {
        updatedAt: NOW.toISOString(),
        pendingPayments: {},
        pendingPaymentTerminals: {
          [id]: {
            id, kind: 'spend', ownPaid: 97, allowancePaid: 300,
            ownRefunded: ownRef, allowanceRefunded: allowRef,
            totalRefunded: ownRef + allowRef, amount: 397,
            status: 'refunded', settledAtMs: NOW.getTime(),
          },
        },
      });
      const term = readLifePaymentTerminal(dir, id, 397);
      assert.equal(term.status, expected, `${label}: ${JSON.stringify(term)}`);
      const ev = readLifePendingPaymentEvidence(dir, id, 397);
      if (expected === 'conflict') {
        assert.equal(ev.status, 'conflict', `${label} 不得当 paid/refunded`);
        assert.equal(writeTransportBuyTicket(dir, id, 397, '路费', NOW.toISOString()), false);
        assert.equal(existsSync(join(dir, 'life-pending', `${id}.json`)), false);
      } else {
        assert.equal(ev.status, 'refunded');
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('41J⑦ 账本历史证据：重复退款标识/支出身份矛盾/非法来源冲突暂停，不同退款 ID 合法分退保持 terminal', async () => {
  const buyId = 'lp-tr-buy-hist7';
  const charge = {
    id: `spend-${buyId}`, ts: NOW.toISOString(), kind: 'expense', amount: 397, source: 'journey',
    ownDelta: -97, allowanceDelta: -300, ownAfter: 9853, allowanceAfter: 0,
    tripId: 'legacy-hist7', category: 'travel_basic', purpose: 'travel_basic',
  };
  const refund = {
    id: 'pending-refund-lp-tr-refund-hist7', ts: NOW.toISOString(), kind: 'income', amount: 397, source: 'journey',
    ownDelta: 97, allowanceDelta: 300, pendingId: 'lp-tr-refund-hist7', refPendingId: buyId,
    category: 'travel_basic', purpose: 'travel_refund',
  };
  const half = { ...refund, ownDelta: 48.5, allowanceDelta: 150, amount: 198.5 };
  const variants = [
    ['full', [charge, refund], 'refunded'],
    ['distinct', [charge, half, { ...half, id: 'pending-refund-other', pendingId: 'other' }], 'refunded'],
    ['legacy-no-source', [{ ...charge, source: undefined }, refund], 'refunded'],
    ['legacy-refund-id', [charge, { ...refund, id: 'bogus' }], 'refunded'],
    ['legacy-missing-pending', [charge, { ...refund, id: 'legacy-refund-row', pendingId: undefined }], 'refunded'],
    ['twicehalf', [charge, half, half], 'conflict'],
    ['wrongpid', [charge, { ...refund, pendingId: 'other' }], 'conflict'],
    ['missingpid', [charge, { ...refund, pendingId: undefined }], 'conflict'],
    ['mixeddup', [charge, { ...half, pendingId: undefined }, { ...half, id: 'pending-refund-other' }], 'conflict'],
    ['swapids', [charge, { ...half, pendingId: 'other' }, { ...half, id: 'pending-refund-other' }], 'conflict'],
    ['alias-missing-pending', [charge, half, { ...half, id: 'pending-refund-other', pendingId: undefined }], 'conflict'],
    ['wrongid-pending', [{ ...charge, pendingId: 'other' }, refund], 'conflict'],
    ['wrongid-rowid', [{ ...charge, id: 'spend-other', pendingId: buyId }, refund], 'conflict'],
    ['badsource', [{ ...charge, source: 'mystery' }, refund], 'conflict'],
    ['nullsource', [{ ...charge, source: null }, refund], 'conflict'],
    ['missing-refund-id', [charge, { ...refund, id: undefined }], 'conflict'],
    ['dup-refund-pending', [charge, half, { ...half, id: 'pending-refund-other' }], 'conflict'],
  ];
  for (const [label, rows, expected] of variants) {
    const dir = mkdtempSync(join(tmpdir(), `jr-41-hist7-${label}-`));
    try {
      writeJson(join(dir, 'life-state.json'), {
        updatedAt: NOW.toISOString(),
        money: { cash: 10044, ownCash: 9745, allowanceCash: 299 },
        pendingPayments: {},
      });
      writeFileSync(join(dir, 'life-ledger.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
      const term = readLifePaymentTerminal(dir, buyId, 397);
      const ev = readLifePendingPaymentEvidence(dir, buyId, 397);
      if (expected === 'conflict') {
        assert.equal(term.status, 'conflict', `${label} 终态读取 => ${JSON.stringify(term)}`);
        assert.equal(ev.status, 'conflict', `${label} 支付证据 => ${JSON.stringify(ev)}`);
      } else {
        assert.equal(term.status, 'terminal', `${label} 终态读取 => ${JSON.stringify(term)}`);
        assert.equal(term.terminalStatus, 'refunded');
        assert.equal(ev.status, 'refunded');
        assert.equal(ev.ownPaid, 97);
        assert.equal(ev.allowancePaid, 300);
      }
      assert.equal(writeTransportBuyTicket(dir, buyId, 397, '路费', NOW.toISOString()), false);
      assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false, `${label} 不得叠投新票`);

      // 恢复 Journey 退款前在途档后真实 tick：冲突保持 pending，合法全退/分退为 rejected；余额均不变
      const leg = makeLeg({
        id: `leg-hist7-${label}`, paidVia: 'life',
        spendPendingId: buyId, origTicketStatus: 'pending',
        ticketFare: 397, fare: 397, departedRealMs: NOW.getTime(),
      });
      seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 397, leg });
      const w = await boot(dir, { payFromLife: false, moneyEnabled: false });
      try {
        await w.tick();
        if (expected === 'conflict') {
          assert.equal(w.st.leg?.origTicketStatus, 'pending', `${label} 冲突保票待核账，不得 rejected`);
          assert.equal(w.st.leg?.ownPaid, undefined);
        } else {
          assert.equal(w.st.leg?.origTicketStatus, 'rejected', `${label} 合法历史终态应判 rejected`);
        }
        assert.deepEqual(readJson(join(dir, 'life-state.json')).money, { cash: 10044, ownCash: 9745, allowanceCash: 299 }, `${label} 余额不变`);
        assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false);
      } finally {
        await w.stop?.();
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});
