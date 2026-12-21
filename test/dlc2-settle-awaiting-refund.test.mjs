/**
 * 单 37 终验返修 P0 回归：已住夜补款三次上限耗尽后退款才到账的三种离店顺序。
 *
 * 合成场景：夜1 未付、夜2 预付 400，升房到 600/夜；夜1 欠 600 的 lp-night 票连续被拒。
 * 仅改变离店时点（第 1/2/3 次拒付后离店），未住夜 600 退款到账后都应把欠额补回：
 * late1 / late2 / late3 全部 net paid [600,0]、只一扣一退、巡检/重启/原票重放不重复发票。
 *
 * 运行：node --import <tsx loader> --test test/dlc2-settle-awaiting-refund.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { JourneyWorld } from '../src/world.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { roomTypeForTier } from '../src/plan/lodging.ts';
import { initSimState } from './fixtures/life-pending-sim.mjs';

const NOW0 = '2026-12-05T02:00:00.000Z';
const DK1 = '2026-12-05';
const DK2 = '2026-12-06';
const clock = { v: new Date(NOW0) };

function fakeHost(events = []) {
  return {
    events,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { events.push(e); return { ...e, blobs: [] }; },
    pushDeferred() {}, store: {}, drainPendingEvents: async () => [],
  };
}

function setupEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'jr-settle-await-'));
  initSimState(dir, { ownCash: 0, allowanceCash: 70 });
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
    version: 1, updatedAt: NOW0, asleepFrom: '', asleepUntil: '', sleepSessionId: '',
    homeDecor: { ownedIds: [], placed: {} },
  }), 'utf8');
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2, schemaVersion: 2, updatedAt: NOW0, asleepUntil: '',
    ledger: { cash: 70, ownCash: 0, allowanceCash: 70, travelAllowance: 70, currency: 'CNY' },
  }), 'utf8');
  return dir;
}

async function bootWorld(dir) {
  const w = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true,
      payFromLife: true, budget: 50000, amapKey: '', sightUrl: '', hubUrl: '',
    },
    dataDir: dir, botName: '测试', now: () => clock.v,
  });
  await w.start(fakeHost());
  return w;
}

function cleanup(dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }

const ticketFiles = (dir) => {
  const p = join(dir, 'life-pending');
  if (!existsSync(p)) return [];
  return readdirSync(p).filter((n) => n.endsWith('.json')).sort()
    .map((n) => JSON.parse(readFileSync(join(p, n), 'utf8')));
};
const chargeTickets = (dir, dk) => ticketFiles(dir).filter((t) => t.kind === 'travel_basic' && t.nightDateKeys?.[0] === dk);
const refundTickets = (dir) => ticketFiles(dir).filter((t) => t.kind === 'travel_refund');
const netOf = (n) => Math.round(n.confirmedPaidAmount) - Math.round(n.refundedAmount);

function writeReceipt(dir, id, obj) {
  mkdirSync(join(dir, 'life-pending', 'receipts'), { recursive: true });
  writeFileSync(join(dir, 'life-pending', 'receipts', `${id}.json`), JSON.stringify({ pendingId: id, ...obj }, null, 2), 'utf8');
}

/** 合成夜1 未付、夜2 预付 400 的在途升房（升到 600/夜）。 */
function seedMixed(w) {
  const rt = roomTypeForTier('luxury').id;
  const val = { tier: 'luxury', roomTypeId: rt, priceQuality: 'unverified', kind: '特色景观房', price: 600, feel: '木头门，热水要等', name: '山景客栈' };
  const stayKey = `xining|2026-12-04T10:00:00.000Z`;
  const pending = {
    pendingId: 'up-mixed', kind: 'travel_basic', stayKey, changeVersion: 0, delta: 200,
    fromLodging: { ...val, price: 400, tier: 'view' }, toLodging: val,
    targetRoomTypeId: rt, targetPrice: 600, nightDateKeys: [DK2],
    requestedAtMs: Date.parse(NOW0),
    rollbackSnapshot: {
      lodging: null, planLodging: null, spent: 600, stayNights: {},
      pledgeRoomTypeId: rt, hadPledge: false,
    },
  };
  const ledger = {
    cityId: 'xining', stayKey, changeVersion: 0,
    stayNights: {
      [DK1]: { roomTypeId: rt, price: 600, confirmedPaidAmount: 0, confirmedPendingIds: [], refundedAmount: 0, pendingDelta: null, consumed: false },
      [DK2]: {
        roomTypeId: rt, price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-b'], refundedAmount: 0, consumed: false,
        pendingDelta: { pendingId: 'up-mixed', delta: 200, changeVersion: 0, targetRoomTypeId: rt, targetPrice: 600 },
      },
    },
    pendingLodgingChange: pending, value: val,
  };
  w.st = {
    ...w.st, phase: 'staying', hereId: 'xining', cityName: '山景客栈',
    tripStartedAt: '2026-12-01T02:00:00.000Z', tripId: 'trip-settle-await', tripVisited: ['xining'],
    stayStartedAt: '2026-12-04T10:00:00.000Z', stayDateKey: DK1, spent: 600,
    lodging: ledger,
  };
  w.plan = {
    cityId: 'xining', dateKey: DK1, sunriseHour: 8.2, sunsetHour: 18, lodging: val,
    commute: { price: 0 }, extras: { price: 0 },
    beats: [{ at: 22, kind: 'hotel', what: '回山景房' }, { at: 23, kind: 'sleep', what: '睡' }],
  };
  w.persist();
  return { stayKey };
}

function writeUpgradeApplied(dir, stayKey) {
  writeReceipt(dir, 'up-mixed', {
    kind: 'travel_basic', status: 'applied', stayKey, changeVersion: 0,
    nightDateKeys: [DK2], nightShares: { [DK2]: { ownPaid: 200, allowancePaid: 0 } },
    ownPaid: 200, allowancePaid: 0,
  });
}
function writeChargeApplied(dir, ticket) {
  const dk = ticket.nightDateKeys[0];
  writeReceipt(dir, ticket.id, {
    kind: 'travel_basic', status: 'applied', stayKey: ticket.stayKey, changeVersion: ticket.changeVersion,
    nightDateKeys: [dk], nightShares: { [dk]: { ownPaid: ticket.amount, allowancePaid: 0 } },
    ownPaid: ticket.amount, allowancePaid: 0,
  });
}
function writeChargeRejected(dir, ticket) {
  writeReceipt(dir, ticket.id, {
    kind: 'travel_basic', status: 'rejected', stayKey: ticket.stayKey, changeVersion: ticket.changeVersion,
    reason: 'INSUFFICIENT_TOTAL_CASH',
  });
}
function writeRefundApplied(dir, ticket) {
  const dk = ticket.nightDateKeys[0];
  writeReceipt(dir, ticket.id, {
    kind: 'travel_refund', status: 'applied', stayKey: ticket.stayKey, changeVersion: ticket.changeVersion,
    nightDateKeys: ticket.nightDateKeys, nightShares: { [dk]: { ownRefunded: ticket.amount, allowanceRefunded: 0 } },
    ownBack: ticket.amount, allowBack: 0,
  });
}

/** 60 秒巡检 + 重启（later.mjs 风格每轮重启）。 */
async function patrolRestart(dir, getW) {
  clock.v = new Date(+clock.v + 60000);
  let w = getW();
  await w.stop();
  w = await bootWorld(dir);
  await w.reconcilePendingLodgingReceipts();
  return w;
}

/**
 * 驱动一次 late 场景；leaveAfter ∈ {1,2,3} 表示第 N 次拒付后离店。
 * 返回最终世界、票据统计与所有写过的回执（供重放）。
 */
async function driveLateCase(dir, leaveAfter, crossCity = false) {
  clock.v = new Date(NOW0);
  let w = await bootWorld(dir);
  const getW = () => w;
  const { stayKey } = seedMixed(w);
  clock.v = new Date('2026-12-05T16:05:00.000Z');
  await w.stayTick(clock.v);
  writeUpgradeApplied(dir, stayKey);
  await w.reconcilePendingLodgingReceipts();

  const receipts = [];
  const record = (id) => receipts.push([id, JSON.parse(readFileSync(join(dir, 'life-pending', 'receipts', `${id}.json`), 'utf8'))]);
  const handled = new Set();
  const nextTicket = () => chargeTickets(dir, DK1).find((t) => !handled.has(t.id));
  const issueNext = async () => {
    let t = nextTicket();
    for (let i = 0; i < 6 && !t; i++) { w = await patrolRestart(dir, getW); t = nextTicket(); }
    assert.ok(t, '下一张补款票应已发出');
    assert.equal(t.amount, 600);
    return t;
  };
  const reject = async (t) => {
    writeChargeRejected(dir, t);
    record(t.id);
    handled.add(t.id);
    await w.reconcilePendingLodgingReceipts();
    w = await patrolRestart(dir, getW);
  };
  const leaveNow = async () => {
    if (crossCity) {
      const old = w.st.lodging;
      const newKey = 'xian|2026-12-06T00:05:00.000Z';
      w.st = {
        ...w.st, phase: 'staying', hereId: 'xian', stayStartedAt: '2026-12-06T00:05:00.000Z',
        plan: null,
        preservedStayLedgers: {
          ...(w.st.preservedStayLedgers ?? {}),
          [stayKey]: { ...old, tripId: w.st.tripId ?? 'trip-settle-await', leftAtMs: Date.parse('2026-12-06T00:05:00.000Z'), needsLeaveRefund: true },
        },
        lodging: {
          cityId: 'xian', stayKey: newKey, tripId: w.st.tripId ?? 'trip-settle-await',
          changeVersion: 0, pendingLodgingChange: null,
          value: { tier: 'budget', roomTypeId: 'budget_std', priceQuality: 'unverified', kind: '快捷', price: 180, feel: '新店' },
          stayNights: { [DK2]: { roomTypeId: 'budget_std', price: 180, confirmedPaidAmount: 0, confirmedPendingIds: [], refundedAmount: 0, pendingDelta: null, consumed: false } },
        },
      };
      w.persist();
    } else {
      await w.settleHome(clock.v, w.cityOrNull('xining'), 'done', 1);
    }
    w = await patrolRestart(dir, getW);
  };
  const applyRefund = async () => {
    const refunds = refundTickets(dir).filter((t) => t.nightDateKeys?.includes(DK2));
    assert.ok(refunds.length >= 1, '应已发出未住夜退款票');
    const refund = refunds[refunds.length - 1];
    writeRefundApplied(dir, refund);
    record(refund.id);
    await w.reconcilePendingLodgingReceipts();
    w = await patrolRestart(dir, getW);
    return refund;
  };
  const applyCharge = async (t) => {
    writeChargeApplied(dir, t);
    record(t.id);
    handled.add(t.id);
    await w.reconcilePendingLodgingReceipts();
    w = await patrolRestart(dir, getW);
  };
  const ledgerOf = (world) => crossCity ? world.st.preservedStayLedgers?.[stayKey] : world.st.lodging;

  const t1 = await issueNext();
  await reject(t1);
  const t2 = await issueNext();

  if (leaveAfter === 1) {
    // late1：第一次拒付后离店、第二次拒付后退款到账，第三张票直接补结成功（不触发上限）。
    await leaveNow();
    await reject(t2);
    await applyRefund();
    const t3 = await issueNext();
    await applyCharge(t3);
    assert.equal(chargeTickets(dir, DK1).length, 3);
    assert.equal(refundTickets(dir).length, 1);
    return await finish(dir, w, ledgerOf, receipts, 3);
  }

  await reject(t2);
  const t3 = await issueNext();
  if (leaveAfter === 2) await leaveNow();
  await reject(t3); // 第三次拒付：上限耗尽 → 欠额转休眠待退款
  if (leaveAfter === 3) await leaveNow();

  const parked = ledgerOf(w)?.pendingSettleNights ?? [];
  assert.equal(parked.length, 1, '三次上限后欠额挂起，不丢弃');
  assert.equal(parked[0].awaitingRefund, true, '处于休眠待退款态');
  assert.equal(chargeTickets(dir, DK1).length, 3, '三次上限：共三张 lp-night 票');
  for (let i = 0; i < 4; i++) w = await patrolRestart(dir, getW);
  assert.equal(chargeTickets(dir, DK1).length, 3, '资金未改善的巡检/重启不发票');

  await applyRefund();
  const fresh = await issueNext();
  assert.notEqual(fresh.id, parked[0].lastAttemptId);
  assert.equal(ledgerOf(w)?.pendingSettleNights?.[0]?.awaitingRefund, undefined, '唤醒后清除休眠标记');
  await applyCharge(fresh);
  assert.equal(chargeTickets(dir, DK1).length, 4);
  return await finish(dir, w, ledgerOf, receipts, 4);
}

/** 终态断言 + 原票重放幂等校验。 */
async function finish(dir, w, ledgerOf, receipts, expectedCharges) {
  const finalLedger = ledgerOf(w);
  if (finalLedger) {
    assert.equal(finalLedger.pendingSettleNights?.length ?? 0, 0, '结清后待结清单清空');
    assert.equal(netOf(finalLedger.stayNights[DK1]), 600, '已住夜净付 600');
    assert.equal(netOf(finalLedger.stayNights[DK2]), 0, '未住夜净退 600');
  }
  // 跨城账本结清后由 ensureLeaveRefunds 清理，undefined 即视为已结清。
  const before = chargeTickets(dir, DK1).length;
  const refundCount = refundTickets(dir).length;
  for (const [id, obj] of receipts) writeReceipt(dir, id, obj);
  await w.reconcilePendingLodgingReceipts();
  assert.equal(chargeTickets(dir, DK1).length, before, '重放原票不重复发票');
  assert.equal(refundTickets(dir).length, refundCount, '重放原票不重复退款');
  const replayLedger = ledgerOf(w);
  if (replayLedger) {
    assert.equal(netOf(replayLedger.stayNights[DK1]), 600);
    assert.equal(netOf(replayLedger.stayNights[DK2]), 0);
    assert.equal((replayLedger.pendingSettleNights?.length ?? 0), 0, '结清后不复活');
  }
  return { w, chargeCount: expectedCharges, refundCount };
}

for (const leaveAfter of [1, 2, 3]) {
  test(`P0-late${leaveAfter}：第 ${leaveAfter} 次拒付后离店，退款到账后补结成功，净付 [600,0]，巡检/重启/原票重放不重复`, async () => {
    const dir = setupEnv();
    try {
      const { chargeCount, refundCount } = await driveLateCase(dir, leaveAfter);
      assert.equal(chargeCount, leaveAfter === 1 ? 3 : 4, 'late1 两次拒付+一次补结；late2/3 三次拒付+一次补结');
      assert.equal(refundCount, 1, '未住夜退款只发一次');
    } finally {
      cleanup(dir);
    }
  });
}

test('P0 跨城保留账本：休眠欠额在 preservedStayLedgers 中由退款唤醒，只补一张新票且重放幂等', async () => {
  const dir = setupEnv();
  try {
    const { chargeCount, refundCount } = await driveLateCase(dir, 2, true);
    assert.equal(chargeCount, 4);
    assert.equal(refundCount, 1);
  } finally {
    cleanup(dir);
  }
});

test('P0 休眠态持久化：normalizeStayLodging 保留 awaitingRefund，跨重启不丢', async () => {
  const dir = setupEnv();
  const prevClock = clock.v;
  try {
    clock.v = new Date(NOW0);
    let w = await bootWorld(dir);
    const { stayKey } = seedMixed(w);
    clock.v = new Date('2026-12-05T16:05:00.000Z');
    await w.stayTick(clock.v);
    writeUpgradeApplied(dir, stayKey);
    await w.reconcilePendingLodgingReceipts();
    const advance = async (excludeIds) => {
      for (let i = 0; i < 4; i++) {
        const t = chargeTickets(dir, DK1).find((x) => !excludeIds.includes(x.id));
        if (t) return t;
        await w.reconcilePendingLodgingReceipts();
      }
      throw new Error('未发出下一张补款票');
    };
    const first = await advance([]);
    writeChargeRejected(dir, first);
    await w.reconcilePendingLodgingReceipts();
    const second = await advance([first.id]);
    writeChargeRejected(dir, second);
    await w.reconcilePendingLodgingReceipts();
    const third = await advance([first.id, second.id]);
    writeChargeRejected(dir, third);
    await w.reconcilePendingLodgingReceipts();
    assert.equal(w.st.lodging.pendingSettleNights?.[0]?.awaitingRefund, true);
    await w.stop();
    w = await bootWorld(dir);
    assert.equal(w.st.lodging.pendingSettleNights?.[0]?.awaitingRefund, true, '重载保留休眠标记');
    assert.equal(chargeTickets(dir, DK1).length, 3, '重载不补发第四张票');
    await w.stop();
  } finally {
    clock.v = prevClock;
    cleanup(dir);
  }
});
