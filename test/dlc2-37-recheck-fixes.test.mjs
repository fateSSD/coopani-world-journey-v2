/**
 * 单 37 独立复验退回返修回归（Journey 侧）：
 * S1 在途换房期间提前归家：applied 后自动补发未住预付夜退差，lp-leave rejected 可重试；
 * S2 在途换房期间换城离宿（preservedStayLedgers）：不销毁旧账本，自动补发退差，结清后清理；
 * S3 真早醒后晚于原定醒点巡检：优先判早醒，结束时刻取 lastSleepSegment 真实值，不记虚假自然醒；
 * S4 reconcileLodgingBalance 逐夜真实差额（非对称补扣/退差、混合正负串行、不越 Life 限额）；
 * S5 preservedStayLedgers 在途逐夜扣费 pendingCharges 回执按三键更新并衔接离店退差；
 * S6 跨城包车离宿与 moveOn 一致触发 finalizeLodgingOnLeave。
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
const clock = { v: new Date(NOW0) };

function fakeHost(events = []) {
  return {
    events,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => { events.push(e); return { ...e, blobs: [] }; },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

function setupEnv({ ownCash = 5000, allowanceCash = 5000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-recheck37-'));
  initSimState(dir, { ownCash, allowanceCash });
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
    version: 1,
    updatedAt: NOW0,
    asleepFrom: '',
    asleepUntil: '',
    sleepSessionId: '',
    homeDecor: { ownedIds: [], placed: {} },
  }), 'utf8');
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    schemaVersion: 2,
    updatedAt: NOW0,
    asleepUntil: '',
    ledger: { cash: ownCash + allowanceCash, ownCash, allowanceCash, travelAllowance: allowanceCash, currency: 'CNY' },
  }), 'utf8');
  return dir;
}

async function bootWorld(dir, events = []) {
  const w = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true,
      payFromLife: true, budget: 50000, amapKey: '', sightUrl: '', hubUrl: '',
    },
    dataDir: dir,
    botName: '测试',
    now: () => clock.v,
  });
  await w.start(fakeHost(events));
  return w;
}

function seedStaying(w, {
  cityId = 'chengdu', dateKey = '2026-12-05', price = 400, tier = 'view', kind = '山景房',
  name = '山景客栈', stayNights = {}, spent = 0, changeVersion = 0,
  stayStartedAt = '2026-12-04T10:00:00.000Z',
} = {}) {
  const rt = roomTypeForTier(tier).id;
  const val = { tier, roomTypeId: rt, priceQuality: 'unverified', kind, price, feel: '木头门，热水要等', name };
  const stayKey = `${cityId}|${stayStartedAt}`;
  const nights = {};
  for (const [dk, n] of Object.entries(stayNights)) {
    nights[dk] = {
      roomTypeId: rt, price, confirmedPaidAmount: 0, confirmedPendingIds: [],
      refundedAmount: 0, pendingDelta: null, consumed: false, ...n,
    };
  }
  w.st = {
    ...w.st, phase: 'staying', hereId: cityId, tripStartedAt: '2026-12-01T02:00:00.000Z',
    tripId: 'trip-recheck', tripVisited: [cityId], stayStartedAt, stayDateKey: dateKey,
    spent,
    lodging: { cityId, stayKey, changeVersion, stayNights: nights, pendingLodgingChange: null, value: val },
  };
  w.plan = {
    cityId, dateKey, sunriseHour: 8.2, sunsetHour: 18, lodging: val,
    beats: [{ at: 22, kind: 'hotel', what: `回${kind}` }, { at: 23, kind: 'sleep', what: '睡' }],
  };
  w.persist();
  return { stayKey, rt, val };
}

const ticketFiles = (dir) => {
  const p = join(dir, 'life-pending');
  if (!existsSync(p)) return [];
  return readdirSync(p).filter((n) => n.endsWith('.json')).sort()
    .map((n) => JSON.parse(readFileSync(join(p, n), 'utf8')));
};
const refundTickets = (dir) => ticketFiles(dir).filter((t) => t.kind === 'travel_refund');
const writeReceipt = (dir, id, obj) => {
  mkdirSync(join(dir, 'life-pending', 'receipts'), { recursive: true });
  writeFileSync(join(dir, 'life-pending', 'receipts', `${id}.json`), JSON.stringify({ pendingId: id, ...obj }, null, 2), 'utf8');
};
const netOf = (n) => Math.round(n.confirmedPaidAmount) - Math.round(n.refundedAmount);
function cleanup(dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }

/* 在途升房至 465：夜1 已消费 400，夜2 预付未消费 400，pendingDelta +65。 */
function seedInFlightUpgrade(w, { cityId = 'chengdu', pendingId = 'up-in-flight', stayKey } = {}) {
  const dkConsumed = '2026-12-04';
  const dkPrepaid = '2026-12-05';
  const seeded = seedStaying(w, {
    cityId,
    price: 400,
    tier: 'view',
    kind: '山景房',
    stayNights: {
      [dkConsumed]: { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-consumed'], consumed: true },
      [dkPrepaid]: {
        price: 400,
        confirmedPaidAmount: 400,
        confirmedPendingIds: ['orig-prepaid'],
        consumed: false,
        pendingDelta: {
          pendingId,
          delta: 65,
          changeVersion: 0,
          targetRoomTypeId: 'comfort_king',
          targetPrice: 465,
        },
      },
    },
  });
  const ledger = w.st.lodging;
  const nights = { ...ledger.stayNights };
  const rt = roomTypeOfLodging(ledger.value);
  const pending = {
    pendingId,
    kind: 'travel_basic',
    stayKey: seeded.stayKey,
    changeVersion: 0,
    delta: 65,
    fromLodging: { ...ledger.value },
    toLodging: { ...ledger.value, price: 465, roomTypeId: rt },
    targetRoomTypeId: rt,
    targetPrice: 465,
    nightDateKeys: [dkPrepaid],
    requestedAtMs: Date.parse(NOW0),
    rollbackSnapshot: {
      lodging: JSON.parse(JSON.stringify(ledger)),
      planLodging: JSON.parse(JSON.stringify(w.plan.lodging)),
      spent: w.st.spent,
      stayNights: JSON.parse(JSON.stringify(ledger.stayNights)),
      pledgeRoomTypeId: rt,
      hadPledge: false,
    },
  };
  w.st = {
    ...w.st,
    lodging: { ...ledger, stayNights: nights, pendingLodgingChange: pending },
  };
  w.persist();
  return { stayKey: seeded.stayKey, dkConsumed, dkPrepaid, pendingId };
}
function roomTypeOfLodging(v) {
  return v?.roomTypeId ?? roomTypeForTier(v?.tier ?? 'view').id;
}
function writeUpgradeApplied(dir, stayKey, pendingId) {
  const dkPrepaid = '2026-12-05';
  writeReceipt(dir, pendingId, {
    kind: 'travel_basic',
    status: 'applied',
    stayKey,
    changeVersion: 0,
    nightDateKeys: [dkPrepaid],
    nightShares: { [dkPrepaid]: { ownPaid: 65, allowancePaid: 0 } },
    ownPaid: 65,
    allowancePaid: 0,
  });
}
function writeLeaveRefundReceipt(dir, ticket, status, { nightKey = '2026-12-05', stayKey, amount = 465, version = 0 } = {}) {
  if (status === 'applied') {
    writeReceipt(dir, ticket.id, {
      kind: 'travel_refund',
      status: 'applied',
      stayKey: stayKey ?? ticket.stayKey,
      changeVersion: version ?? ticket.changeVersion,
      nightDateKeys: ticket.nightDateKeys ?? [nightKey],
      nightShares: { [nightKey]: { ownRefunded: amount, allowanceRefunded: 0 } },
      ownBack: amount,
      allowBack: 0,
    });
  } else {
    writeReceipt(dir, ticket.id, {
      kind: 'travel_refund',
      status: 'rejected',
      stayKey: stayKey ?? ticket.stayKey,
      changeVersion: version ?? ticket.changeVersion,
      reason: 'INSUFFICIENT_OWN_CASH',
    });
  }
}

/* ------------------------------------------------------------------ */
/* S1 [P0] 在途换房期间提前归家：applied 后自动补发离店退差，rejected 可重试 */
/* ------------------------------------------------------------------ */

test('S1 在途升房期间提前归家：回执 applied 后自动补发 465 退差票；lp-leave rejected 重试成功且不漏退', async () => {
  const dir = setupEnv();
  try {
    const events = [];
    const w = await bootWorld(dir, events);
    const { stayKey, dkPrepaid, pendingId } = seedInFlightUpgrade(w);
    await w.settleHome(clock.v, w.cityOrNull('chengdu'), 'done', 1);
    assert.equal(w.st.phase, 'home');
    assert.equal(typeof w.st.lodging.leftAtMs, 'number', '在途离店必须标记 leftAtMs');
    assert.equal(w.st.lodging.needsLeaveRefund, true, '在途离店必须标记 needsLeaveRefund');
    assert.equal(refundTickets(dir).length, 0, '在途未落地前不应盲发退差票');

    // 升房 applied 落地：自动补发 465 元未住夜退差
    writeUpgradeApplied(dir, stayKey, pendingId);
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.stayNights[dkPrepaid].confirmedPaidAmount, 465);
    assert.equal(w.st.lodging.stayNights[dkPrepaid].consumed, false);
    assert.equal(w.st.lodging.stayNights['2026-12-04'].confirmedPaidAmount, 400, '已消费夜不受影响');
    const leaveTickets = refundTickets(dir);
    assert.equal(leaveTickets.length, 1, 'applied 后必须自动补发 1 笔离店退差票');
    const leave1 = leaveTickets[0];
    assert.equal(leave1.amount, 465, '未住预付夜升级后净付 465 必须全退');
    assert.deepEqual(leave1.nightDateKeys, [dkPrepaid], '排除已消费夜');
    assert.deepEqual(leave1.nightDeltas, { [dkPrepaid]: -465 });
    assert.equal(leave1.stayKey, stayKey);
    assert.ok((leave1.paymentRefs ?? []).some((r) => r.pendingId === 'orig-prepaid' && r.dateKey === dkPrepaid));
    assert.ok(w.st.lodging.pendingLodgingChange, '离店退差挂起等待终态');
    assert.equal(w.st.lodging.pendingLodgingChange.pendingId, leave1.id);
    assert.equal(w.st.spent, 0, '归家后 spent 保持 0');

    // lp-leave rejected：保留待结账本并自动重发新票，不丢账
    writeLeaveRefundReceipt(dir, leave1, 'rejected', { stayKey });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.stayNights[dkPrepaid].refundedAmount, 0, 'rejected 不得记退款');
    const retryTickets = refundTickets(dir).filter((t) => !t.id.startsWith('cp-'));
    const leave2 = retryTickets.find((t) => t.id !== leave1.id);
    assert.ok(leave2, 'lp-leave rejected 后必须保留待结账本并重新补发退差票');
    assert.equal(leave2.amount, 465);
    assert.equal(w.st.lodging.pendingLodgingChange?.pendingId, leave2.id);
    assert.equal(w.st.lodging.needsLeaveRefund, true);

    // 再应用成功：净付归 0、账本结清，不再重复发放
    writeLeaveRefundReceipt(dir, leave2, 'applied', { stayKey });
    await w.reconcileFailedPendingTickets();
    assert.equal(netOf(w.st.lodging.stayNights[dkPrepaid]), 0, '退款成功后未住夜净付归 0');
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(w.st.lodging.needsLeaveRefund, false);
    assert.equal(refundTickets(dir).filter((t) => t.id !== leave1.id && t.id !== leave2.id).length, 0, '结清后不再发票');
    // 重启重放幂等
    await w.stop();
    const w2 = await bootWorld(dir);
    await w2.reconcileFailedPendingTickets();
    assert.equal(netOf(w2.st.lodging.stayNights[dkPrepaid]), 0);
    assert.equal(w2.st.lodging.pendingLodgingChange, null);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${leave2.id}.json`)), false);
    await w2.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* S2 [P0] 在途换房期间换城离宿：preserved 不销毁，自动补发退差，结清后清理 */
/* ------------------------------------------------------------------ */

test('S2 在途升房期间换城入住新店：保留账本不销毁并补发 465 退差，退款成功后清理 preserved', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const { stayKey, dkPrepaid, pendingId } = seedInFlightUpgrade(w, { cityId: 'chengdu' });
    w.finalizeLodgingOnLeave(clock.v, w.cityOrNull('chengdu'));
    const oldLedger = w.st.lodging;
    assert.equal(oldLedger.needsLeaveRefund, true);
    assert.ok(oldLedger.leftAtMs);
    // 换城入住重庆：旧成都账本归档进 preservedStayLedgers，当前新住宿干净
    const newKey = 'chongqing|2026-12-06T00:00:00.000Z';
    const newVal = { tier: 'budget', roomTypeId: 'budget_std', priceQuality: 'unverified', kind: '快捷酒店', price: 180, feel: '干净', name: '重庆住处' };
    w.st = {
      ...w.st, phase: 'staying', hereId: 'chongqing', stayStartedAt: '2026-12-06T00:00:00.000Z', stayDateKey: '2026-12-06',
      tripVisited: ['chengdu', 'chongqing'],
      preservedStayLedgers: { ...(w.st.preservedStayLedgers ?? {}), [stayKey]: oldLedger },
      lodging: {
        cityId: 'chongqing', stayKey: newKey, changeVersion: 0, pendingLodgingChange: null, value: newVal,
        stayNights: {
          '2026-12-06': { roomTypeId: 'budget_std', price: 180, confirmedPaidAmount: 0, confirmedPendingIds: [], refundedAmount: 0, pendingDelta: null, consumed: false },
        },
      },
    };
    w.persist();

    // 成都升房 applied 回执到达
    writeUpgradeApplied(dir, stayKey, pendingId);
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.stayKey, newKey, '当前新住宿不受旧回执影响');
    const pl = w.st.preservedStayLedgers?.[stayKey];
    assert.ok(pl, '保留账本不得被直接 delete 销毁');
    assert.equal(pl.stayNights[dkPrepaid].confirmedPaidAmount, 465);
    const leaveTickets = refundTickets(dir).filter((t) => t.stayKey === stayKey);
    assert.equal(leaveTickets.length, 1, '换城路径也必须自动补发离店退差票');
    const leave = leaveTickets[0];
    assert.equal(leave.amount, 465);
    assert.deepEqual(leave.nightDateKeys, [dkPrepaid]);
    assert.ok(pl.pendingLodgingChange && pl.pendingLodgingChange.pendingId === leave.id);
    assert.equal(pl.needsLeaveRefund, true);

    // 退款回执跨重启后仍能识别保留账本的离店退差 pending
    await w.stop();
    const wReloaded = await bootWorld(dir);
    const plReloaded = wReloaded.st.preservedStayLedgers?.[stayKey];
    assert.ok(plReloaded?.pendingLodgingChange, '重载后保留账本的离店退差 pending 不得丢失');
    assert.equal(plReloaded.pendingLodgingChange.pendingId, leave.id);
    assert.equal(plReloaded.needsLeaveRefund, true);
    assert.equal(typeof plReloaded.leftAtMs, 'number');
    // 退款 applied：结清后清理 preserved
    writeLeaveRefundReceipt(dir, leave, 'applied', { stayKey, amount: 465, version: 0 });
    await wReloaded.reconcileFailedPendingTickets();
    assert.equal(wReloaded.st.preservedStayLedgers?.[stayKey], undefined, '未住夜净付归 0 且无在途票据后才清理 preserved');
    assert.equal(wReloaded.st.lodging.stayKey, newKey);
    assert.equal(refundTickets(dir).filter((t) => t.stayKey === stayKey).length, 1, '不重复发退差票');
    await wReloaded.stop();
  } finally { cleanup(dir); }
});

test('S2b 已离店保留账本无在途时由巡检补发未住夜退差（覆盖票写入失败/重启遗留）', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const dk = '2026-12-05';
    const oldStayKey = 'chengdu|2026-12-04T10:00:00.000Z';
    const oldLedger = {
      cityId: 'chengdu', stayKey: oldStayKey, changeVersion: 0, pendingLodgingChange: null,
      leftAtMs: Date.parse(NOW0), needsLeaveRefund: true,
      value: { tier: 'view', roomTypeId: 'comfort_king', priceQuality: 'unverified', kind: '山景房', price: 400, feel: '木头门', name: '旧店' },
      stayNights: {
        [dk]: { roomTypeId: 'comfort_king', price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-old'], refundedAmount: 0, pendingDelta: null, consumed: false },
      },
    };
    const newKey = 'xian|2026-12-06T00:00:00.000Z';
    w.st = {
      ...w.st, phase: 'staying', hereId: 'xian',
      preservedStayLedgers: { [oldStayKey]: oldLedger },
      lodging: {
        cityId: 'xian', stayKey: newKey, changeVersion: 0, pendingLodgingChange: null,
        value: { tier: 'budget', roomTypeId: 'budget_std', priceQuality: 'unverified', kind: '快捷', price: 180, feel: '新店' },
        stayNights: { '2026-12-06': { roomTypeId: 'budget_std', price: 180, confirmedPaidAmount: 0, confirmedPendingIds: [], refundedAmount: 0, pendingDelta: null, consumed: false } },
      },
    };
    w.persist();
    await w.reconcilePendingLodgingReceipts();
    const tickets = refundTickets(dir).filter((t) => t.stayKey === oldStayKey);
    assert.equal(tickets.length, 1, '巡检必须对遗留离店账本补发退差票');
    assert.equal(tickets[0].amount, 400);
    assert.equal(w.st.preservedStayLedgers?.[oldStayKey]?.pendingLodgingChange?.pendingId, tickets[0].id);
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* S3 [P1] 真早醒晚巡检：不得误标 natural_wake / 虚假 8h 睡段            */
/* ------------------------------------------------------------------ */

test('S3 真早醒 3h 后 8.1h 才巡检：标 early_wake 且用 lastSleepSegment 真实 3h 结束，不记 natural_wake', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    seedStaying(w, {
      price: 450, tier: 'view', roomTypeId: 'comfort_king', kind: '山景房',
      stayNights: { '2026-12-06': { price: 450 } },
    });
    const t0 = Date.parse('2026-12-05T23:00:00.000Z');
    const tEarly = t0 + 3 * 3_600_000;
    const tPlanned = t0 + 8 * 3_600_000;
    const tLate = tPlanned + 6 * 60_000; // 8.1h 才巡检
    const sleepState = {
      version: 1,
      updatedAt: new Date(t0).toISOString(),
      asleepFrom: new Date(t0).toISOString(),
      asleepUntil: new Date(tPlanned).toISOString(),
      sleepSessionId: 'S-early-1',
      homeDecor: { ownedIds: [], placed: {} },
    };
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify(sleepState), 'utf8');
    clock.v = new Date(t0);
    w.updateTravelSleepSlice(clock.v);
    assert.equal(w.st.travelSleepSlice.active, true);
    assert.equal(w.st.travelSleepSlice.sleepSessionId, 'S-early-1');
    assert.equal(w.st.travelSleepSlice.plannedWakeAtMs, tPlanned);

    // 3h 真早醒（Life applyAct wake 语义：earlyWakeSessionId + lastSleepWake + lastSleepSegment 3h）
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
      ...sleepState,
      updatedAt: new Date(tEarly).toISOString(),
      asleepFrom: '',
      asleepUntil: '',
      earlyWakeSessionId: 'S-early-1',
      lastSleepWake: { sessionId: 'S-early-1', reason: 'early_wake' },
      lastSleepSegment: {
        sessionId: 'S-early-1',
        startedAtMs: t0,
        endedAtMs: tEarly,
        durationMs: 3 * 3_600_000,
        naturalWake: false,
        endReason: 'early_wake',
        roomTypeId: 'comfort_king',
        sleepTag: 'sleep_travel_comfort',
      },
    }), 'utf8');
    clock.v = new Date(tLate);
    w.updateTravelSleepSlice(clock.v);
    const slice = w.st.travelSleepSlice;
    assert.equal(slice.active, false);
    assert.equal(slice.endReason, 'early_wake', '真早醒晚巡检不得被 naturalByTime 误标 natural_wake');
    assert.equal(slice.endedAtMs, tEarly, '早醒结束时刻取 lastSleepSegment 真实 endedAtMs');
    const seg = (w.st.validSleepSegments ?? []).find((s) => s.sleepSessionId === 'S-early-1');
    assert.ok(seg, '必须记录真实早醒睡段');
    assert.equal(seg.wakeReason, 'early_wake');
    assert.equal(seg.naturalWake, false);
    assert.equal(seg.startedAtMs, t0);
    assert.equal(seg.endedAtMs, tEarly);
    assert.equal(seg.durationMs, 3 * 3_600_000, '时长必须为真实 3h，绝非 8h 虚假自然醒');
    assert.equal((w.st.validSleepSegments ?? []).some((s) => s.wakeReason === 'natural_wake'), false);
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* S4 [P1] reconcileLodgingBalance 逐夜真实差额                          */
/* ------------------------------------------------------------------ */

test('S4a 非对称补扣：逐夜真实差额 deltas 直接入 pendingDelta/nightDeltas，不再均分且应用后收敛', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const d1 = '2026-12-05', d2 = '2026-12-06';
    const { stayKey } = seedStaying(w, {
      price: 400, dateKey: d2, spent: 500,
      stayNights: {
        [d1]: { price: 400, confirmedPaidAmount: 300, confirmedPendingIds: ['pay-1'], consumed: false },
        [d2]: { price: 400, confirmedPaidAmount: 200, confirmedPendingIds: ['pay-2'], consumed: false },
      },
    });
    w.reconcileLodgingBalance();
    const pending = w.st.lodging.pendingLodgingChange;
    assert.ok(pending, '应发补扣补偿票');
    assert.equal(pending.kind, 'travel_basic');
    assert.equal(pending.delta, 300, '总分差额 = 100 + 200');
    assert.equal(w.st.lodging.stayNights[d1].pendingDelta.delta, 100, '夜1 真实差额 100，不得均分为 150');
    assert.equal(w.st.lodging.stayNights[d2].pendingDelta.delta, 200, '夜2 真实差额 200，不得均分为 150');
    const ticket = ticketFiles(dir).find((t) => t.id === pending.pendingId);
    assert.ok(ticket);
    assert.equal(ticket.amount, 300);
    assert.deepEqual(ticket.nightDeltas, { [d1]: 100, [d2]: 200 });
    // 合法回执（逐夜按真实差额）应用后 confirmedPaid == price
    writeReceipt(dir, pending.pendingId, {
      kind: 'travel_basic', status: 'applied', stayKey, changeVersion: pending.changeVersion,
      nightDateKeys: [d1, d2],
      nightShares: { [d1]: { ownPaid: 100, allowancePaid: 0 }, [d2]: { ownPaid: 200, allowancePaid: 0 } },
      ownPaid: 300, allowancePaid: 0,
    });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(w.st.lodging.stayNights[d1].confirmedPaidAmount, 400);
    assert.equal(w.st.lodging.stayNights[d2].confirmedPaidAmount, 400);
    assert.equal(netOf(w.st.lodging.stayNights[d1]), 400);
    assert.equal(netOf(w.st.lodging.stayNights[d2]), 400);
    w.reconcileLodgingBalance();
    assert.equal(w.st.lodging.pendingLodgingChange, null, '收敛后不再发补偿票');
    await w.stop();
  } finally { cleanup(dir); }
});

test('S4b 非对称退差：逐夜 -100/-300 不越限不卡死，应用后净付各归 400', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const d1 = '2026-12-05', d2 = '2026-12-06';
    const { stayKey } = seedStaying(w, {
      price: 400, dateKey: d2, spent: 1000,
      stayNights: {
        [d1]: { price: 400, confirmedPaidAmount: 500, confirmedPendingIds: ['pay-1'], consumed: false },
        [d2]: { price: 400, confirmedPaidAmount: 700, confirmedPendingIds: ['pay-2'], consumed: false },
      },
    });
    w.reconcileLodgingBalance();
    const pending = w.st.lodging.pendingLodgingChange;
    assert.ok(pending);
    assert.equal(pending.kind, 'travel_refund');
    assert.equal(pending.delta, -400);
    assert.equal(w.st.lodging.stayNights[d1].pendingDelta.delta, -100);
    assert.equal(w.st.lodging.stayNights[d2].pendingDelta.delta, -300);
    const ticket = ticketFiles(dir).find((t) => t.id === pending.pendingId);
    assert.equal(ticket.amount, 400);
    assert.deepEqual(ticket.nightDeltas, { [d1]: -100, [d2]: -300 }, '逐夜退差按实际可退限额');
    assert.equal(ticket.stayKey, stayKey);
    writeReceipt(dir, pending.pendingId, {
      kind: 'travel_refund', status: 'applied', stayKey, changeVersion: pending.changeVersion,
      nightDateKeys: [d1, d2],
      nightShares: { [d1]: { ownRefunded: 100, allowanceRefunded: 0 }, [d2]: { ownRefunded: 300, allowanceRefunded: 0 } },
      ownBack: 400, allowBack: 0,
    });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(w.st.lodging.stayNights[d1].refundedAmount, 100);
    assert.equal(w.st.lodging.stayNights[d2].refundedAmount, 300);
    assert.equal(netOf(w.st.lodging.stayNights[d1]), 400);
    assert.equal(netOf(w.st.lodging.stayNights[d2]), 400);
    w.reconcileLodgingBalance();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    await w.stop();
  } finally { cleanup(dir); }
});

test('S4c 混合正负逐夜差额：同符号分组串行处理，先补少付夜再退多付夜，最终逐夜收敛', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const d1 = '2026-12-05', d2 = '2026-12-06';
    const { stayKey } = seedStaying(w, {
      price: 400, dateKey: d2, spent: 800,
      stayNights: {
        [d1]: { price: 400, confirmedPaidAmount: 500, confirmedPendingIds: ['pay-1'], consumed: false },
        [d2]: { price: 400, confirmedPaidAmount: 300, confirmedPendingIds: ['pay-2'], consumed: false },
      },
    });
    w.reconcileLodgingBalance();
    const first = w.st.lodging.pendingLodgingChange;
    assert.ok(first);
    assert.equal(first.kind, 'travel_basic');
    assert.deepEqual(first.nightDateKeys, [d2], '同符号分组：先补少付夜，不混正负均分');
    assert.equal(w.st.lodging.stayNights[d2].pendingDelta.delta, 100);
    assert.equal(w.st.lodging.stayNights[d1].pendingDelta, null);
    writeReceipt(dir, first.pendingId, {
      kind: 'travel_basic', status: 'applied', stayKey, changeVersion: first.changeVersion,
      nightDateKeys: [d2], nightShares: { [d2]: { ownPaid: 100, allowancePaid: 0 } }, ownPaid: 100, allowancePaid: 0,
    });
    await w.reconcileFailedPendingTickets();
    assert.equal(netOf(w.st.lodging.stayNights[d2]), 400);
    // 下一拍再退多付夜
    w.reconcileLodgingBalance();
    const second = w.st.lodging.pendingLodgingChange;
    assert.ok(second);
    assert.equal(second.kind, 'travel_refund');
    assert.deepEqual(second.nightDateKeys, [d1]);
    assert.equal(w.st.lodging.stayNights[d1].pendingDelta.delta, -100);
    writeReceipt(dir, second.pendingId, {
      kind: 'travel_refund', status: 'applied', stayKey, changeVersion: second.changeVersion,
      nightDateKeys: [d1], nightShares: { [d1]: { ownRefunded: 100, allowanceRefunded: 0 } }, ownBack: 100, allowBack: 0,
    });
    await w.reconcileFailedPendingTickets();
    assert.equal(netOf(w.st.lodging.stayNights[d1]), 400);
    assert.equal(netOf(w.st.lodging.stayNights[d2]), 400);
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* S5 [P1] preservedStayLedgers 在途逐夜扣费 pendingCharges 回执         */
/* ------------------------------------------------------------------ */

test('S5 保留账本 pendingCharges 回执：错键隔离不应用，合法三键更新 confirmedPaid 并衔接离店退差', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const oldKey = 'chengdu|old';
    const dk = '2026-12-05';
    const pid = 'nc-old-1';
    const oldLedger = {
      cityId: 'chengdu', stayKey: oldKey, changeVersion: 0, pendingLodgingChange: null,
      leftAtMs: Date.parse(NOW0), needsLeaveRefund: true,
      value: { tier: 'view', roomTypeId: 'comfort_king', priceQuality: 'unverified', kind: '山景房', price: 400, feel: '木门', name: '成都旧店' },
      stayNights: {
        [dk]: {
          roomTypeId: 'comfort_king', price: 400, confirmedPaidAmount: 0, confirmedPendingIds: [],
          refundedAmount: 0, pendingDelta: null, consumed: false,
          pendingChargeIds: [pid],
          pendingCharges: { [pid]: { amount: 400, dateKey: dk, changeVersion: 2 } },
        },
      },
    };
    const newKey = 'chongqing|2026-12-06T00:00:00.000Z';
    w.st = {
      ...w.st, phase: 'staying', hereId: 'chongqing',
      preservedStayLedgers: { [oldKey]: oldLedger },
      lodging: {
        cityId: 'chongqing', stayKey: newKey, changeVersion: 0, pendingLodgingChange: null,
        value: { tier: 'budget', roomTypeId: 'budget_std', priceQuality: 'unverified', kind: '快捷', price: 180, feel: '新店' },
        stayNights: { '2026-12-06': { roomTypeId: 'budget_std', price: 180, confirmedPaidAmount: 0, confirmedPendingIds: [], refundedAmount: 0, pendingDelta: null, consumed: false } },
      },
    };
    w.persist();

    const appliedBody = {
      kind: 'travel_basic', status: 'applied',
      nightDateKeys: [dk],
      nightShares: { [dk]: { ownPaid: 400, allowancePaid: 0 } },
      ownPaid: 400, allowancePaid: 0,
    };
    // 错键（旧 changeVersion 123）先到：隔离不应用，不占 handled
    writeReceipt(dir, pid, { ...appliedBody, stayKey: oldKey, changeVersion: 123 });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.preservedStayLedgers[oldKey].stayNights[dk].confirmedPaidAmount, 0, '错版本回执不得应用');
    assert.equal(w.st.preservedStayLedgers[oldKey].stayNights[dk].pendingCharges[pid].amount, 400);
    assert.equal(w.st.handledPendingReceiptIds.includes(pid), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${pid}.json`)), false, '错键文件仅隔离清理');

    // 错 stayKey 也不得应用
    writeReceipt(dir, pid, { ...appliedBody, stayKey: 'other|key', changeVersion: 2 });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.preservedStayLedgers[oldKey].stayNights[dk].confirmedPaidAmount, 0);
    assert.equal(w.st.handledPendingReceiptIds.includes(pid), false);

    // 合法三键：更新保留账本 confirmedPaidAmount，清 pendingCharges，并衔接离店退差 400
    writeReceipt(dir, pid, { ...appliedBody, stayKey: oldKey, changeVersion: 2 });
    await w.reconcileFailedPendingTickets();
    const afterPay = w.st.preservedStayLedgers?.[oldKey];
    assert.ok(afterPay, '保留账本在全部退差结清前不得清理');
    assert.equal(afterPay.stayNights[dk].confirmedPaidAmount, 400);
    assert.equal(afterPay.stayNights[dk].pendingCharges, undefined, 'pendingCharges 必须清理');
    assert.equal(afterPay.stayNights[dk].pendingChargeIds, undefined);
    assert.equal(w.st.handledPendingReceiptIds.includes(pid), true);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${pid}.json`)), false);
    const leaveTickets = refundTickets(dir).filter((t) => t.stayKey === oldKey);
    assert.equal(leaveTickets.length, 1, '在途扣费结清后离店账本必须衔接离店退差');
    assert.equal(leaveTickets[0].amount, 400);
    assert.equal(afterPay.pendingLodgingChange?.pendingId, leaveTickets[0].id);
    // 退差应用后清理保留账本
    writeLeaveRefundReceipt(dir, leaveTickets[0], 'applied', { stayKey: oldKey, amount: 400, version: 0 });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.preservedStayLedgers?.[oldKey], undefined);
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* S6 跨城包车离宿触发 finalizeLodgingOnLeave                           */
/* ------------------------------------------------------------------ */

test('S6 跨城包车从在住切入在途：与 moveOn 一致结算未住夜离店退差', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const dkTomorrow = '2026-12-05';
    seedStaying(w, {
      cityId: 'chengdu', price: 400, spent: 400,
      stayNights: {
        '2026-12-04': { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-consumed'], consumed: true },
        [dkTomorrow]: { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-tomorrow'], consumed: false },
      },
    });
    w.readLive = () => ({
      id: 'live-charter-s6', service: 'charter', crossCity: true,
      fromCityId: 'chengdu', toCityId: 'chongqing', distanceKm: 300, hours: 5,
      worldStartedAt: new Date(clock.v.getTime()).toISOString(),
    });
    await w.syncCrossCityCharterFromLive(clock.v);
    assert.equal(w.st.phase, 'traveling');
    assert.equal(w.st.leg?.crossCityCharter, true);
    const refunds = refundTickets(dir);
    assert.equal(refunds.length, 1, '跨城包车离宿必须发未住夜退差票');
    assert.equal(refunds[0].amount, 400);
    assert.deepEqual(refunds[0].nightDateKeys, [dkTomorrow]);
    assert.ok(w.st.lodging.pendingLodgingChange);
    assert.equal(w.st.spent, 0, '离店退差后 spent 扣减 400');
    await w.stop();
  } finally { cleanup(dir); }
});


/* ------------------------------------------------------------------ */
/* S7 [P1 复验] lp-leave-* 永久拒退/达上限终止重发，不再无限发票         */
/* ------------------------------------------------------------------ */

async function setupOpenLeaveRefund(dir, events = []) {
  const w = await bootWorld(dir, events);
  const { stayKey, pendingId } = seedInFlightUpgrade(w);
  await w.settleHome(clock.v, w.cityOrNull('chengdu'), 'done', 1);
  writeUpgradeApplied(dir, stayKey, pendingId);
  await w.reconcileFailedPendingTickets();
  const leave = w.st.lodging.pendingLodgingChange;
  assert.ok(leave && leave.kind === 'travel_refund' && String(leave.pendingId).startsWith('lp-leave-'), '前提：已挂起 lp-leave 离店退款票');
  return { w, leave: refundTickets(dir).find((t) => t.id === leave.pendingId) };
}

test('S7 lp-leave 永久拒退立即终止；瞬时错最多重试至 3 次；重载保真不复活、不无限发票/回执', async () => {
  // A. 永久错误码 PENDING_PAYMENT_NOT_FOUND：首拒即终止
  const dirA = setupEnv();
  try {
    const { w } = await setupOpenLeaveRefund(dirA);
    const beforeTickets = ticketFiles(dirA).length;
    assert.equal(beforeTickets, 1, '首张 lp-leave 已发');
    for (let round = 0; round < 6; round++) {
      const pending = w.st.lodging.pendingLodgingChange;
      if (!pending) break;
      writeReceipt(dirA, pending.pendingId, {
        kind: 'travel_refund', status: 'rejected', stayKey: pending.stayKey,
        changeVersion: pending.changeVersion, reason: 'PENDING_PAYMENT_NOT_FOUND',
      });
      await w.reconcileFailedPendingTickets();
    }
    assert.equal(refundTickets(dirA).length, 1, '永久拒退后不得再发新 lp-leave 票');
    assert.equal(ticketFiles(dirA).length, 1);
    assert.equal(w.st.lodging.pendingLodgingChange, null, '不得继续挂起离店退款票');
    assert.equal(w.st.lodging.needsLeaveRefund, false, '永久拒退必须置 needsLeaveRefund=false 终止重发');
    assert.equal(w.st.lodging.leaveRefundAttempts, 1);
    // 后续多轮巡检不再复活、不产生新票/新回执
    const receiptsDoneDir = join(dirA, 'life-pending', 'receipts', 'done');
    const doneBefore = existsSync(receiptsDoneDir) ? readdirSync(receiptsDoneDir).length : 0;
    for (let i = 0; i < 6; i++) await w.reconcilePendingLodgingReceipts();
    assert.equal(ticketFiles(dirA).length, 1, '终止后巡检不得复活离店退款票');
    assert.equal(existsSync(receiptsDoneDir) ? readdirSync(receiptsDoneDir).length : 0, doneBefore, '不再产生新回执归档');
    assert.equal(w.st.lodging.needsLeaveRefund, false);
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    // 重载保真：needsLeaveRefund=false 与 attempts 持久，重启不复活
    await w.stop();
    const w2 = await bootWorld(dirA);
    assert.equal(w2.st.lodging.needsLeaveRefund, false, '重载后显式 false 不得被省略成 undefined');
    assert.equal(w2.st.lodging.leaveRefundAttempts, 1, '重载后尝试次数保持');
    for (let i = 0; i < 4; i++) await w2.reconcilePendingLodgingReceipts();
    assert.equal(ticketFiles(dirA).length, 1, '重启巡检不复活');
    assert.equal(w2.st.lodging.pendingLodgingChange, null);
    await w2.stop();
  } finally { cleanup(dirA); }

  // B. 瞬时错：最多重试到尝试上限（3 次拒票，共 3 张票）后终止
  const dirB = setupEnv();
  try {
    const { w } = await setupOpenLeaveRefund(dirB);
    for (let round = 0; round < 8; round++) {
      const pending = w.st.lodging.pendingLodgingChange;
      if (!pending) break;
      writeReceipt(dirB, pending.pendingId, {
        kind: 'travel_refund', status: 'rejected', stayKey: pending.stayKey,
        changeVersion: pending.changeVersion, reason: 'TEMPORARY_LEDGER_BUSY',
      });
      await w.reconcileFailedPendingTickets();
    }
    assert.equal(refundTickets(dirB).length, 3, '瞬时拒退仅允许重试至上限：共发 3 张（初始 1 + 重试 2）');
    assert.equal(w.st.lodging.leaveRefundAttempts, 3);
    assert.equal(w.st.lodging.needsLeaveRefund, false, '达上限后终止重发');
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    for (let i = 0; i < 5; i++) await w.reconcilePendingLodgingReceipts();
    assert.equal(refundTickets(dirB).length, 3, '达上限后不再发新票');
    await w.stop();
  } finally { cleanup(dirB); }
});

/* ------------------------------------------------------------------ */
/* S8 [P1 复验] 仅 local-night:* 引用：不发无引用票，走本地退账并置 false */
/* ------------------------------------------------------------------ */

test('S8 未住夜仅 local-night 引用：buildLeaveRefund 拒绝无引用票，本地退账并置 needsLeaveRefund=false 且重载保真', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const consumedDk = '2026-12-04';
    const dk = '2026-12-05';
    seedStaying(w, {
      price: 400, spent: 800, dateKey: dk,
      stayNights: {
        [consumedDk]: { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-consumed'], consumed: true },
        [dk]: { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['local-night:2026-12-05'], consumed: false },
      },
    });
    const ledgerBefore = w.st.lodging;
    // buildLeaveRefund 本身禁止生成无远端 paymentRefs 的 travel_refund
    assert.equal(w.buildLeaveRefund(ledgerBefore, w._remainingUnconsumedNights(ledgerBefore)), null, '无远端原支付引用不得构造 travel_refund 票');
    // 离店结算：走本地退账，不发无引用票、不挂 pending
    w.finalizeLodgingOnLeave(clock.v, w.cityOrNull('chengdu'));
    assert.equal(refundTickets(dir).length, 0, '不得向 Life 发无引用 travel_refund 票');
    assert.equal(ticketFiles(dir).length, 0, '不得产生任何待 Life 票据');
    assert.equal(w.st.lodging.pendingLodgingChange, null, '不挂无引用 pending');
    assert.equal(w.st.lodging.needsLeaveRefund, false, '本地退账后置 needsLeaveRefund=false');
    assert.equal(w.st.lodging.stayNights[dk].refundedAmount, 400, '本地退账口径：refundedAmount 补记应退净额');
    assert.equal(netOf(w.st.lodging.stayNights[dk]), 0);
    assert.equal(w.st.spent, 400, '本地退账同步扣减 spent（与既有本地模式一致）');
    // 多轮巡检不复活、不产生待票/回执
    for (let i = 0; i < 6; i++) await w.reconcilePendingLodgingReceipts();
    assert.equal(ticketFiles(dir).length, 0, '巡检不得复活无引用票');
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts')) ? readdirSync(join(dir, 'life-pending', 'receipts')).filter((n) => n.endsWith('.json')).length : 0, 0, '不产生拒票/回执记录');
    assert.equal(w.st.lodging.needsLeaveRefund, false);
    // 重载保真：显式 false 不被省略，不复活
    await w.stop();
    const w2 = await bootWorld(dir);
    assert.equal(w2.st.lodging.needsLeaveRefund, false, '重载后 needsLeaveRefund=false 保持');
    assert.equal(w2.st.lodging.stayNights[dk].refundedAmount, 400);
    await w2.reconcilePendingLodgingReceipts();
    assert.equal(ticketFiles(dir).length, 0, '重启后仍不发无引用票');
    await w2.stop();

    // 保留账本同样仅 local-* 引用：巡检本地冲账并清理，不发无引用票
    const dirP = setupEnv();
    try {
      const wp = await bootWorld(dirP);
      const oldKey = 'chengdu|local-old';
      const pk = 'chongqing|new';
      wp.st = {
        ...wp.st, phase: 'staying', hereId: 'chongqing',
        preservedStayLedgers: {
          [oldKey]: {
            cityId: 'chengdu', stayKey: oldKey, changeVersion: 0, pendingLodgingChange: null,
            leftAtMs: Date.parse(NOW0), needsLeaveRefund: true,
            value: { tier: 'view', roomTypeId: 'comfort_king', priceQuality: 'unverified', kind: '山景房', price: 400, feel: '旧店' },
            stayNights: {
              '2026-12-05': {
                roomTypeId: 'comfort_king', price: 400, confirmedPaidAmount: 400,
                confirmedPendingIds: ['local-night:2026-12-05'], refundedAmount: 0, pendingDelta: null, consumed: false,
              },
            },
          },
        },
        lodging: {
          cityId: 'chongqing', stayKey: pk, changeVersion: 0, pendingLodgingChange: null,
          value: { tier: 'budget', roomTypeId: 'budget_std', priceQuality: 'unverified', kind: '快捷', price: 180, feel: '新店' },
          stayNights: { '2026-12-06': { roomTypeId: 'budget_std', price: 180, confirmedPaidAmount: 0, confirmedPendingIds: [], refundedAmount: 0, pendingDelta: null, consumed: false } },
        },
      };
      wp.persist();
      await wp.reconcilePendingLodgingReceipts();
      assert.equal(refundTickets(dirP).filter((t) => t.stayKey === oldKey).length, 0, '保留账本仅本地引用不得发无引用票');
      assert.equal(wp.st.preservedStayLedgers?.[oldKey], undefined, '保留账本已本地结清后清理');
      await wp.stop();
    } finally { cleanup(dirP); }
  } finally { cleanup(dir); }
});


/* ------------------------------------------------------------------ */
/* S9 [P1 终验] 同宿混合 local-* 夜 + 远端夜：按夜分流，远端退票 1:1   */
/* ------------------------------------------------------------------ */

test('S9 同宿含仅 local-* 夜与远端支付夜：本地夜先本地退账，远端票仅含远端夜 400 且 nightDateKeys/nightDeltas/paymentRefs 1:1，应用后两夜清零', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const localDk = '2026-12-06';
    const remoteDk = '2026-12-07';
    const { stayKey } = seedStaying(w, {
      price: 400, spent: 800, dateKey: '2026-12-05',
      stayNights: {
        [localDk]: { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['local-night:2026-12-06'], consumed: false },
        [remoteDk]: { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['init-pay-1'], consumed: false },
      },
    });
    // 离店（提前归家）：同宿混合引用
    await w.settleHome(clock.v, w.cityOrNull('chengdu'), 'done', 1);
    assert.equal(w.st.phase, 'home');
    const refunds = refundTickets(dir);
    assert.equal(refunds.length, 1, '只应对远端夜发 1 张 travel_refund 票');
    const t = refunds[0];
    assert.equal(t.amount, 400, '票面金额仅远端夜 400，不得把本地夜 400 打包成 800');
    assert.deepEqual(t.nightDateKeys, [remoteDk], 'nightDateKeys 仅远端夜');
    assert.deepEqual(t.nightDeltas, { [remoteDk]: -400 });
    assert.deepEqual(t.paymentRefs, [{ pendingId: 'init-pay-1', dateKey: remoteDk }], 'paymentRefs 与 nightDateKeys 1:1 对齐');
    assert.equal(t.stayKey, stayKey);
    // 本地夜已本地退账，远端夜挂 pending
    assert.equal(w.st.lodging.stayNights[localDk].refundedAmount, 400, '仅 local-* 夜走本地退账');
    assert.equal(netOf(w.st.lodging.stayNights[localDk]), 0);
    assert.equal(w.st.lodging.stayNights[localDk].pendingDelta, null);
    assert.equal(w.st.lodging.stayNights[remoteDk].pendingDelta.delta, -400);
    assert.equal(w.st.lodging.pendingLodgingChange.pendingId, t.id);
    assert.equal(w.st.lodging.pendingLodgingChange.delta, -400);
    assert.equal(w.st.lodging.needsLeaveRefund, true);
    // 模拟 Life 1d30f02 合法 applied 回执（仅远端夜 400）
    writeLeaveRefundReceipt(dir, t, 'applied', { stayKey, nightKey: remoteDk, amount: 400, version: t.changeVersion });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(netOf(w.st.lodging.stayNights[remoteDk]), 0, '远端夜实退 400 后清零');
    assert.equal(w.st.lodging.stayNights[remoteDk].refundedAmount, 400);
    assert.equal(netOf(w.st.lodging.stayNights[localDk]), 0);
    assert.equal(w.st.lodging.needsLeaveRefund, false);
    // 多轮巡检不重发
    for (let i = 0; i < 5; i++) await w.reconcilePendingLodgingReceipts();
    assert.equal(refundTickets(dir).length, 1, '清零后不得重发');
    await w.stop();
  } finally { cleanup(dir); }
});


/* ------------------------------------------------------------------ */
/* S10/S11 [P0 后续返修] 在途换房跨日：已住夜不可退，终态后只退未住夜  */
/* ------------------------------------------------------------------ */

function seedPendingUpgrade600(w) {
  const dk1 = '2026-12-05';
  const dk2 = '2026-12-06';
  const seeded = seedStaying(w, {
    cityId: 'xining',
    dateKey: dk1,
    price: 400,
    tier: 'view',
    kind: '山景房',
    name: '山景客栈',
    spent: 1200,
    stayNights: {
      [dk1]: { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-a'], consumed: false },
      [dk2]: { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-b'], consumed: false },
    },
  });
  const { stayKey } = seeded;
  const ledger = w.st.lodging;
  const upgradedVal = { ...ledger.value, tier: 'luxury', roomTypeId: 'scenic_suite', price: 600, kind: '特色景观房' };
  const nights = {
    [dk1]: {
      ...ledger.stayNights[dk1],
      pendingDelta: { pendingId: 'up-600', delta: 200, changeVersion: 0, targetRoomTypeId: 'scenic_suite', targetPrice: 600 },
    },
    [dk2]: {
      ...ledger.stayNights[dk2],
      pendingDelta: { pendingId: 'up-600', delta: 200, changeVersion: 0, targetRoomTypeId: 'scenic_suite', targetPrice: 600 },
    },
  };
  const pending = {
    pendingId: 'up-600',
    kind: 'travel_basic',
    stayKey,
    changeVersion: 0,
    delta: 400,
    fromLodging: { ...ledger.value },
    toLodging: { ...upgradedVal },
    targetRoomTypeId: 'scenic_suite',
    targetPrice: 600,
    nightDateKeys: [dk1, dk2],
    requestedAtMs: Date.parse(NOW0),
    rollbackSnapshot: {
      lodging: JSON.parse(JSON.stringify(ledger)),
      planLodging: JSON.parse(JSON.stringify(w.plan.lodging)),
      spent: 800,
      stayNights: JSON.parse(JSON.stringify(ledger.stayNights)),
      pledgeRoomTypeId: 'comfort_king',
      hadPledge: false,
    },
  };
  w.st = {
    ...w.st,
    stayDateKey: dk1,
    lodging: {
      ...ledger,
      changeVersion: 0,
      value: upgradedVal,
      stayNights: nights,
      pendingLodgingChange: pending,
    },
  };
  w.plan = { ...w.plan, dateKey: dk1, commute: { price: 0 }, extras: { price: 0 }, lodging: { ...upgradedVal } };
  w.persist();
  return { stayKey, dk1, dk2 };
}

function writeUpgrade600Receipt(dir, stayKey, dk1, dk2, status, reason) {
  if (status === 'applied') {
    writeReceipt(dir, 'up-600', {
      kind: 'travel_basic',
      status: 'applied',
      stayKey,
      changeVersion: 0,
      nightDateKeys: [dk1, dk2],
      nightShares: {
        [dk1]: { ownPaid: 200, allowancePaid: 0 },
        [dk2]: { ownPaid: 200, allowancePaid: 0 },
      },
      ownPaid: 400,
      allowancePaid: 0,
    });
  } else {
    writeReceipt(dir, 'up-600', {
      kind: 'travel_basic',
      status: 'rejected',
      stayKey,
      changeVersion: 0,
      reason: reason ?? 'REJECTED',
    });
  }
}

test('S10 在途升房跨零点：chargeStayNight 记录待结消费日并标已消费，applied 后归家只退未住夜 600，净付 [600,0]，跨重启保持', async () => {
  const dir = setupEnv();
  const prevClock = clock.v;
  try {
    clock.v = new Date('2026-12-05T02:00:00.000Z');
    let w = await bootWorld(dir);
    const { stayKey, dk1, dk2 } = seedPendingUpgrade600(w);
    // 真实跨零点 stayTick（西宁 UTC+8：12-06 00:05）
    clock.v = new Date('2026-12-05T16:05:00.000Z');
    await w.stayTick(clock.v);
    assert.equal(w.st.stayDateKey, '2026-12-06', 'stayTick 跨到次日');
    assert.equal(w.st.lodging.stayNights[dk1].consumed, true, '在途跨日已住夜必须标 consumed=true');
    assert.ok((w.st.lodging.pendingConsumeDateKeys ?? []).includes(dk1), '必须持久记录待结消费日');
    assert.equal(w.st.lodging.stayNights[dk2].consumed, false, '未住夜仍为未消费');
    // 在途期跨重启：待结消费日与已住标记必须保真
    await w.stop();
    w = await bootWorld(dir);
    assert.equal(w.st.lodging.stayNights[dk1].consumed, true, '在途跨重启已住夜仍为已消费');
    assert.ok((w.st.lodging.pendingConsumeDateKeys ?? []).includes(dk1), '重载保留待结消费日 pendingConsumeDateKeys');
    assert.ok(w.st.lodging.pendingLodgingChange, '重载保留在途换房');
    // 升房回执 applied 结算
    writeUpgrade600Receipt(dir, stayKey, dk1, dk2, 'applied');
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(w.st.lodging.pendingConsumeDateKeys, undefined, '终态后待结消费日落定并清空');
    assert.equal(w.st.lodging.stayNights[dk1].consumed, true);
    assert.equal(w.st.lodging.stayNights[dk2].consumed, false);
    assert.equal(w.st.lodging.stayNights[dk1].confirmedPaidAmount, 600);
    assert.equal(w.st.lodging.stayNights[dk2].confirmedPaidAmount, 600);
    assert.equal(w.st.lodging.stayNights[dk1].price, 600);
    // 跨重启保持已消费事实
    await w.stop();
    const w2 = await bootWorld(dir);
    assert.equal(w2.st.lodging.stayNights[dk1].consumed, true, '重载后已住夜仍不可退');
    assert.equal(w2.st.lodging.stayNights[dk2].consumed, false);
    assert.equal(w2.st.lodging.pendingConsumeDateKeys, undefined);
    // 归家：只退未住的夜 2（600），夜 1 已住不退
    await w2.settleHome(clock.v, w2.cityOrNull('xining'), 'done', 1);
    const refunds = refundTickets(dir);
    assert.equal(refunds.length, 1, '应只发 1 张未住夜退差票');
    const t = refunds[0];
    assert.equal(t.amount, 600, '只退夜 2 的 600，不得多退夜 1 的 600');
    assert.deepEqual(t.nightDateKeys, [dk2], '排除已消费的夜 1');
    assert.equal(w2.st.lodging.stayNights[dk1].pendingDelta, null);
    assert.equal(w2.st.lodging.stayNights[dk2].pendingDelta.delta, -600);
    writeLeaveRefundReceipt(dir, t, 'applied', { stayKey, nightKey: dk2, amount: 600, version: t.changeVersion });
    await w2.reconcileFailedPendingTickets();
    assert.equal(netOf(w2.st.lodging.stayNights[dk1]), 600, '夜 1 已住净付保留 600');
    assert.equal(netOf(w2.st.lodging.stayNights[dk2]), 0, '夜 2 未住退清');
    assert.equal(w2.st.lodging.stayNights[dk1].refundedAmount, 0);
    assert.equal(w2.st.lodging.needsLeaveRefund, false);
    await w2.stop();
  } finally {
    clock.v = prevClock;
    cleanup(dir);
  }
});

test('S11 在途升房跨零点回执 rejected：夜 1 已住不可回退成未消费/不可退，仅夜 2 按原价 400 退', async () => {
  const dir = setupEnv();
  const prevClock = clock.v;
  try {
    clock.v = new Date('2026-12-05T02:00:00.000Z');
    const w = await bootWorld(dir);
    const { stayKey, dk1, dk2 } = seedPendingUpgrade600(w);
    clock.v = new Date('2026-12-05T16:05:00.000Z');
    await w.stayTick(clock.v);
    assert.equal(w.st.lodging.stayNights[dk1].consumed, true);
    assert.ok((w.st.lodging.pendingConsumeDateKeys ?? []).includes(dk1));
    // 拒绝升房回执：回滚价格到 400，但已住事实必须保留
    writeUpgrade600Receipt(dir, stayKey, dk1, dk2, 'rejected', 'INSUFFICIENT_OWN_CASH');
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(w.st.lodging.pendingConsumeDateKeys, undefined, '终态后清空待结消费日');
    assert.equal(w.st.lodging.stayNights[dk1].consumed, true, 'rejected 回滚不得把已住夜回退成未消费');
    assert.equal(w.st.lodging.stayNights[dk2].consumed, false);
    assert.equal(w.st.lodging.stayNights[dk1].price, 400);
    assert.equal(w.st.lodging.stayNights[dk2].price, 400);
    assert.equal(w.st.lodging.stayNights[dk1].confirmedPaidAmount, 400);
    assert.equal(w.st.lodging.stayNights[dk2].confirmedPaidAmount, 400);
    assert.equal(w.st.lodging.stayNights[dk1].pendingDelta, null);
    // 归家：夜 1 已住不退，仅夜 2 按原价 400 退
    await w.settleHome(clock.v, w.cityOrNull('xining'), 'done', 1);
    const refunds = refundTickets(dir);
    assert.equal(refunds.length, 1);
    const t = refunds[0];
    assert.equal(t.amount, 400, '仅退夜 2 原价 400，不得多退夜 1');
    assert.deepEqual(t.nightDateKeys, [dk2]);
    writeLeaveRefundReceipt(dir, t, 'applied', { stayKey, nightKey: dk2, amount: 400, version: t.changeVersion });
    await w.reconcileFailedPendingTickets();
    assert.equal(netOf(w.st.lodging.stayNights[dk1]), 400, '夜 1 已住保留原价净付 400');
    assert.equal(netOf(w.st.lodging.stayNights[dk2]), 0);
    assert.equal(w.st.lodging.stayNights[dk1].refundedAmount, 0);
    assert.equal(w.st.lodging.needsLeaveRefund, false);
    await w.stop();
  } finally {
    clock.v = prevClock;
    cleanup(dir);
  }
});
