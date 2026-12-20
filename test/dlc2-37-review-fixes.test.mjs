/**
 * 单 37 首验返修回归（Journey 侧）：跨日防重复收款、回执三键/金额校验与降房回滚、
 * 提前离店退差、拒票合并回滚与 save 失败无投影泄露、本地降房单次净额、多趟归途不截断与完整 ACK、
 * 卧铺 P1 真实会话/起点、自然到点醒与早醒区分及历史有效睡段。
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
import { StateStore, initialState } from '../src/state.ts';
import { roomTypeForTier } from '../src/plan/lodging.ts';
import { resolveSleepArbitrationSlice, buildTravelSleepSlice } from '../src/sleep-arbitration.ts';
import { initSimState } from './fixtures/life-pending-sim.mjs';

const NOW0 = '2026-12-05T02:00:00.000Z';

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

function setupEnv({ ownCash = 5000, allowanceCash = 5000, sleepSessionId = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-review37-'));
  initSimState(dir, { ownCash, allowanceCash });
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
    version: 1,
    updatedAt: NOW0,
    asleepFrom: '',
    asleepUntil: '',
    sleepSessionId,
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

const clock = { v: new Date(NOW0) };

async function bootWorld(dir, extraCfg = {}) {
  const w = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true,
      payFromLife: true, budget: 50000, amapKey: '', sightUrl: '', hubUrl: '', ...extraCfg,
    },
    dataDir: dir,
    botName: '测试',
    now: () => clock.v,
  });
  await w.start(fakeHost([]));
  return w;
}

function seedStaying(w, {
  cityId = 'xining', dateKey = '2026-12-05', price = 400, tier = 'view', kind = '山景房',
  name = '山景客栈', stayNights = {}, spent = 0, changeVersion = 0, pledge = null,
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
    tripId: 'trip-review', tripVisited: [cityId], stayStartedAt, stayDateKey: dateKey,
    spent, pledge,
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
const writeReceipt = (dir, id, obj) => {
  mkdirSync(join(dir, 'life-pending', 'receipts'), { recursive: true });
  writeFileSync(join(dir, 'life-pending', 'receipts', `${id}.json`), JSON.stringify({ pendingId: id, ...obj }, null, 2), 'utf8');
};
const netOf = (n) => Math.round(n.confirmedPaidAmount) - Math.round(n.refundedAmount);
const changeWithRnd = async (w, want = 'nicer', rnd = 0) => {
  const orig = Math.random;
  Math.random = () => rnd;
  try { return await w.changeLodging(want, 'review'); } finally { Math.random = orig; }
};
function cleanup(dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }

/* ------------------------------------------------------------------ */
/* 1. 跨日重复收款                                                      */
/* ------------------------------------------------------------------ */

test('R1 跨日住宿扣费扣除已确认净额与在途占款：只发剩余正差额，已消费防重入，换房在途等待', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const dk = '2026-12-05';
    // 原票 800 已确认两晚各 400：跨日不得再收 400（净付保持 [400,400]，余额不变）
    seedStaying(w, {
      price: 400, spent: 800,
      stayNights: {
        [dk]: { confirmedPaidAmount: 400, confirmedPendingIds: ['orig'], consumed: false },
        '2026-12-06': { confirmedPaidAmount: 400, confirmedPendingIds: ['orig'], consumed: false },
      },
    });
    const beforeSpent = w.st.spent;
    w.chargeStayNight(dk, w.plan.lodging, w.cityOrNull('xining'), clock.v, 400);
    assert.equal(ticketFiles(dir).filter((t) => t.note?.includes('住宿')).length, 0, '已确认净额足够的夜不得重复发扣款票');
    assert.equal(w.st.spent, beforeSpent, '已确认夜不得重复记 spent');
    assert.equal(netOf(w.st.lodging.stayNights[dk]), 400);
    assert.equal(w.st.lodging.stayNights[dk].consumed, true, '已确认足够的夜标记已消费');
    // 已消费再调用防重入
    w.chargeStayNight(dk, w.plan.lodging, w.cityOrNull('xining'), clock.v, 400);
    assert.equal(ticketFiles(dir).filter((t) => t.note?.includes('住宿')).length, 0);
    assert.equal(w.st.spent, beforeSpent);

    // 在途占款 400：不得再发第二张 400 票
    seedStaying(w, {
      price: 400, spent: 400,
      stayNights: {
        [dk]: {
          confirmedPaidAmount: 0, confirmedPendingIds: [], consumed: false,
          pendingChargeIds: ['pc-inflight'],
          pendingCharges: { 'pc-inflight': { amount: 400, dateKey: dk, changeVersion: 0 } },
        },
      },
    });
    w.chargeStayNight(dk, w.plan.lodging, w.cityOrNull('xining'), clock.v, 400);
    assert.equal(ticketFiles(dir).filter((t) => t.note?.includes('住宿')).length, 0, '在途占款已覆盖应付，不得重复扣');
    assert.equal(w.st.spent, 400);
    assert.equal(w.st.lodging.stayNights[dk].consumed, true);

    // 已确认 300 + 在途 0 → 只补剩余正差额 100
    seedStaying(w, {
      price: 400, spent: 300,
      stayNights: { [dk]: { confirmedPaidAmount: 300, confirmedPendingIds: ['orig-part'], consumed: false } },
    });
    w.chargeStayNight(dk, w.plan.lodging, w.cityOrNull('xining'), clock.v, 400);
    const tickets = ticketFiles(dir).filter((t) => t.note?.includes('住宿'));
    assert.equal(tickets.length, 1);
    assert.equal(tickets[0].amount, 100, '只发剩余正差额');
    assert.equal(w.st.spent, 400);

    // 单 37 后续返修：换房在途（pendingDelta）仍不发日扣费票，但已住事实不可丢：
    // 直接标 consumed=true 并记录待结消费日（终态回执落地补标；离店退差入口视为已消费不可退）
    seedStaying(w, {
      price: 600, spent: 0,
      stayNights: {
        [dk]: {
          price: 400, confirmedPaidAmount: 0, confirmedPendingIds: [], consumed: false,
          pendingDelta: { pendingId: 'lp-pending', delta: 200, changeVersion: 1, targetRoomTypeId: 'scenic_suite', targetPrice: 600 },
        },
      },
    });
    const beforeTickets = ticketFiles(dir).length;
    w.chargeStayNight(dk, w.plan.lodging, w.cityOrNull('xining'), clock.v, 600);
    assert.equal(ticketFiles(dir).length, beforeTickets, '换房在途不得抢发日扣费票');
    assert.equal(w.st.lodging.stayNights[dk].consumed, true, '在途跨日已住夜必须保留已消费事实');
    assert.ok((w.st.lodging.pendingConsumeDateKeys ?? []).includes(dk), '必须持久记录待结消费日');
    assert.equal(w.st.spent, 0);
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* 2. 降房回执校验（三键/总分/账户/逐夜净额）                           */
/* ------------------------------------------------------------------ */

test('R2 换房回执严格校验总分/两账户/逐夜净额：异常不应用不补扣，valid 才入账且重放不重复', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const dk1 = '2026-12-05', dk2 = '2026-12-06';
    seedStaying(w, {
      price: 400, spent: 800, dateKey: dk1,
      stayNights: {
        [dk1]: { confirmedPaidAmount: 400, confirmedPendingIds: ['orig'], consumed: false },
        [dk2]: { confirmedPaidAmount: 400, confirmedPendingIds: ['orig'], consumed: false },
      },
    });
    w.purseLeft = () => 50000;
    const res = await changeWithRnd(w, 'cheaper', 0);
    assert.match(res.text, /省/);
    const nextPrice = w.plan.lodging.price;
    assert.ok(nextPrice < 400);
    const p = w.st.lodging.pendingLodgingChange;
    assert.ok(p && p.kind === 'travel_refund');
    const expectedEach = 400 - nextPrice;
    assert.equal(expectedEach, Math.abs(w.st.lodging.stayNights[dk1].pendingDelta.delta));
    assert.equal(expectedEach, Math.abs(w.st.lodging.stayNights[dk2].pendingDelta.delta));
    const tickets = ticketFiles(dir);
    assert.equal(tickets.length, 1);
    const t = tickets[0];
    assert.deepEqual(t.paymentRefs, [{ pendingId: 'orig', dateKey: dk1 }, { pendingId: 'orig', dateKey: dk2 }], '按唯一(原款,日期)去重绑定');
    const id = t.id;
    const spentAfterChange = w.st.spent;

    const assertUnchanged = (label) => {
      const n = w.st.lodging.pendingLodgingChange;
      assert.ok(n && n.pendingId === id, `${label}：挂起不得解锁`);
      assert.equal(netOf(w.st.lodging.stayNights[dk1]), 400, `${label}：夜1 不被误入账`);
      assert.equal(netOf(w.st.lodging.stayNights[dk2]), 400, `${label}：夜2 不被误入账`);
      assert.equal(w.st.spent, spentAfterChange, `${label}：spent 不变`);
      assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${id}.json`)), true, `${label}：异常回执保留待核查`);
      assert.equal(w.st.handledPendingReceiptIds.includes(id), false, `${label}：不得标记已处理`);
    };
    // 异常 A：总分/账户爆炸（旧 Life 翻倍回执）
    writeReceipt(dir, id, {
      kind: 'travel_refund', status: 'applied', stayKey: p.stayKey, changeVersion: p.changeVersion,
      nightDateKeys: [dk1, dk2],
      nightShares: { [dk1]: { ownRefunded: 600, allowanceRefunded: 268 }, [dk2]: { ownRefunded: 600, allowanceRefunded: 268 } },
      ownBack: 1200, allowBack: 536,
    });
    await w.reconcileFailedPendingTickets();
    assertUnchanged('总分超限');
    // 不能触发补扣补偿
    w.reconcileLodgingBalance();
    assert.equal(w.st.lodging.pendingLodgingChange?.pendingId, id);
    assert.equal(ticketFiles(dir).length, 1, '异常回执不得触发补偿补扣票');

    // 异常 B：总分正确但账户 own/allow 分摊与逐夜不一致
    writeReceipt(dir, id, {
      kind: 'travel_refund', status: 'applied', stayKey: p.stayKey, changeVersion: p.changeVersion,
      nightDateKeys: [dk1, dk2],
      nightShares: {
        [dk1]: { ownRefunded: expectedEach, allowanceRefunded: 0 },
        [dk2]: { ownRefunded: expectedEach, allowanceRefunded: 0 },
      },
      ownBack: expectedEach, allowBack: expectedEach, // 账户总额和逐夜 own 之和不一致
    });
    await w.reconcileFailedPendingTickets();
    assertUnchanged('账户不一致');

    // 异常 C：逐夜上限/分配不均（夜1超限、夜2少退，总分仍正确）
    writeReceipt(dir, id, {
      kind: 'travel_refund', status: 'applied', stayKey: p.stayKey, changeVersion: p.changeVersion,
      nightDateKeys: [dk1, dk2],
      nightShares: {
        [dk1]: { ownRefunded: expectedEach + 66, allowanceRefunded: 0 },
        [dk2]: { ownRefunded: expectedEach - 66, allowanceRefunded: 0 },
      },
      ownBack: expectedEach * 2, allowBack: 0,
    });
    await w.reconcileFailedPendingTickets();
    assertUnchanged('逐夜超限');

    // 合法回执：总分/两账户/逐夜净额全部一致 → 入账解锁
    const half = Math.round(expectedEach * 0.6);
    const rest = expectedEach - half;
    writeReceipt(dir, id, {
      kind: 'travel_refund', status: 'applied', stayKey: p.stayKey, changeVersion: p.changeVersion,
      nightDateKeys: [dk1, dk2],
      nightShares: {
        [dk1]: { ownRefunded: half, allowanceRefunded: rest },
        [dk2]: { ownRefunded: half, allowanceRefunded: rest },
      },
      ownBack: half * 2, allowBack: rest * 2,
    });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(w.st.lodging.stayNights[dk1].refundedAmount, expectedEach);
    assert.equal(w.st.lodging.stayNights[dk2].refundedAmount, expectedEach);
    assert.equal(netOf(w.st.lodging.stayNights[dk1]), nextPrice);
    assert.equal(netOf(w.st.lodging.stayNights[dk2]), nextPrice);
    assert.equal(w.st.handledPendingReceiptIds.includes(id), true);
    // 重放同回执不重复累计
    writeReceipt(dir, id, {
      kind: 'travel_refund', status: 'applied', stayKey: p.stayKey, changeVersion: p.changeVersion,
      nightDateKeys: [dk1, dk2],
      nightShares: {
        [dk1]: { ownRefunded: half, allowanceRefunded: rest },
        [dk2]: { ownRefunded: half, allowanceRefunded: rest },
      },
      ownBack: half * 2, allowBack: rest * 2,
    });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.stayNights[dk1].refundedAmount, expectedEach, '重放不得重复累计退差');
    assert.equal(w.st.lodging.stayNights[dk2].refundedAmount, expectedEach);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${id}.json`)), false);
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* 3. 提前离店退差                                                      */
/* ------------------------------------------------------------------ */

test('R3 提前归家/离店：按已确认未住夜逐夜绑定原款退款（排除已消费/未付），归家保留账本且重试幂等', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const consumedDk = '2026-12-04', unpaidStayDk = '2026-12-05', tomorrowDk = '2026-12-06', unpaidDk = '2026-12-07';
    seedStaying(w, {
      price: 400, spent: 800, dateKey: unpaidStayDk,
      stayNights: {
        [consumedDk]: { confirmedPaidAmount: 400, confirmedPendingIds: ['orig-consumed'], consumed: true },
        [tomorrowDk]: { confirmedPaidAmount: 400, confirmedPendingIds: ['orig-tomorrow'], consumed: false },
        [unpaidDk]: { confirmedPaidAmount: 0, confirmedPendingIds: [], consumed: false },
      },
    });
    await w.settleHome(clock.v, w.cityOrNull('xining'), 'done', 1);
    assert.equal(w.st.phase, 'home');
    const tickets = ticketFiles(dir).filter((t) => t.kind === 'travel_refund');
    assert.equal(tickets.length, 1, '离店应发 1 笔未住夜退差票');
    const t = tickets[0];
    assert.equal(t.amount, 400);
    assert.deepEqual(t.nightDateKeys, [tomorrowDk], '只退已确认未消费夜，排除已消费/未付夜');
    assert.deepEqual(t.paymentRefs, [{ pendingId: 'orig-tomorrow', dateKey: tomorrowDk }], '逐夜绑定原款与日期');
    assert.ok(t.refundKey);
    assert.ok(w.st.lodging.pendingLodgingChange, '待退款账本随归家状态保留');
    // 重试 finalize 幂等：不重复发票
    w.finalizeLodgingOnLeave(clock.v, w.cityOrNull('xining') ?? { id: 'xining', tz: 'Asia/Shanghai' });
    assert.equal(ticketFiles(dir).filter((x) => x.kind === 'travel_refund').length, 1);
    // 应用合法回执：该夜净付归 0，已消费/未付夜不受影响
    const pending = w.st.lodging.pendingLodgingChange;
    writeReceipt(dir, t.id, {
      kind: 'travel_refund', status: 'applied', stayKey: pending.stayKey, changeVersion: pending.changeVersion,
      nightDateKeys: [tomorrowDk],
      nightShares: { [tomorrowDk]: { ownRefunded: 400, allowanceRefunded: 0 } },
      ownBack: 400, allowBack: 0,
    });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(netOf(w.st.lodging.stayNights[tomorrowDk]), 0);
    assert.equal(w.st.lodging.stayNights[consumedDk].refundedAmount, 0);
    assert.equal(w.st.lodging.stayNights[consumedDk].confirmedPaidAmount, 400);
    assert.equal(w.st.lodging.stayNights[unpaidDk].confirmedPaidAmount, 0);
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* 4. 回执三键隔离                                                      */
/* ------------------------------------------------------------------ */

test('R4 三键（pendingId+stayKey+changeVersion）严格隔离：旧/缺键回执只隔离文件不占票号；逐夜按原版本', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const dk = '2026-12-05';
    seedStaying(w, {
      price: 400, spent: 800,
      stayNights: { [dk]: { confirmedPaidAmount: 400, confirmedPendingIds: ['orig'], consumed: false } },
    });
    w.purseLeft = () => 50000;
    await changeWithRnd(w, 'cheaper', 0);
    const p = w.st.lodging.pendingLodgingChange;
    const id = p.pendingId;
    const oldPrice = w.plan.lodging.price;
    const spentPending = w.st.spent;

    for (const bad of [
      { label: '旧版本', obj: { kind: 'travel_refund', status: 'rejected', stayKey: p.stayKey, changeVersion: p.changeVersion - 1 } },
      { label: '旧 stayKey', obj: { kind: 'travel_refund', status: 'rejected', stayKey: 'past-stay', changeVersion: p.changeVersion } },
      { label: '缺两键', obj: { kind: 'travel_refund', status: 'rejected' } },
    ]) {
      writeReceipt(dir, id, bad.obj);
      await w.reconcileFailedPendingTickets();
      assert.ok(w.st.lodging.pendingLodgingChange && w.st.lodging.pendingLodgingChange.pendingId === id, `${bad.label}：不得回滚当前挂起`);
      assert.equal(w.st.handledPendingReceiptIds.includes(id), false, `${bad.label}：不得消耗当前票号`);
      assert.equal(w.plan.lodging.price, oldPrice, `${bad.label}：房型不动`);
      assert.equal(w.st.spent, spentPending, `${bad.label}：spent 不动`);
      assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${id}.json`)), false, `${bad.label}：旧票仅隔离该文件`);
    }
    // 正确 rejected 回执仍可回滚（未因旧票占号锁死）
    writeReceipt(dir, id, { kind: 'travel_refund', status: 'rejected', stayKey: p.stayKey, changeVersion: p.changeVersion });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(w.plan.lodging.price, 400);

    // 逐夜版本：pendingCharges 原版本 0，回执版本 123 不得确认 400
    const dir2 = setupEnv();
    try {
      const w2 = await bootWorld(dir2);
      seedStaying(w2, { price: 400, spent: 0, stayNights: { [dk]: { consumed: false } } });
      w2.chargeStayNight(dk, w2.plan.lodging, w2.cityOrNull('xining'), clock.v, 400);
      const nt = ticketFiles(dir2).find((t) => t.note?.includes('住宿'));
      const nrec = w2.st.lodging.stayNights[dk];
      assert.ok(nrec.pendingCharges[nt.id]);
      const pcv = nrec.pendingCharges[nt.id].changeVersion;
      writeReceipt(dir2, nt.id, {
        kind: 'travel_basic', status: 'applied', stayKey: w2.st.lodging.stayKey, changeVersion: pcv + 123,
        nightDateKeys: [dk], nightShares: { [dk]: { ownPaid: 400, allowancePaid: 0 } }, ownPaid: 400, allowancePaid: 0,
      });
      await w2.reconcileFailedPendingTickets();
      assert.equal(w2.st.lodging.stayNights[dk].confirmedPaidAmount, 0, '逐夜旧/错版本不得确认实付');
      assert.equal(w2.st.handledPendingReceiptIds.includes(nt.id), false);
      assert.equal(existsSync(join(dir2, 'life-pending', 'receipts', `${nt.id}.json`)), false);
      // 正确原版本回执仍可确认
      writeReceipt(dir2, nt.id, {
        kind: 'travel_basic', status: 'applied', stayKey: w2.st.lodging.stayKey, changeVersion: pcv,
        nightDateKeys: [dk], nightShares: { [dk]: { ownPaid: 400, allowancePaid: 0 } }, ownPaid: 400, allowancePaid: 0,
      });
      await w2.reconcileFailedPendingTickets();
      assert.equal(w2.st.lodging.stayNights[dk].confirmedPaidAmount, 400);
      await w2.stop();
    } finally { cleanup(dir2); }
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* 5. 拒票回滚合并 + save 失败无泄露                                     */
/* ------------------------------------------------------------------ */

test('R5 拒票仅撤本票差额保留后续支出/新夜；save 失败同退 plan/内存、不写公开投影，重试一致', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const dk = '2026-12-05', extraNight = '2026-12-08';
    seedStaying(w, {
      price: 400, spent: 800,
      stayNights: { [dk]: { confirmedPaidAmount: 400, confirmedPendingIds: ['orig'], consumed: false } },
    });
    w.purseLeft = () => 50000;
    await changeWithRnd(w, 'cheaper', 0);
    const p = w.st.lodging.pendingLodgingChange;
    const targetPrice = w.plan.lodging.price;
    // 换房后另外花了 37，且账本新增了一晚（后续动作必须保留）
    w.st = {
      ...w.st,
      spent: w.st.spent + 37,
      lodging: {
        ...w.st.lodging,
        stayNights: {
          ...w.st.lodging.stayNights,
          [extraNight]: { roomTypeId: 'budget_std', price: 166, confirmedPaidAmount: 0, confirmedPendingIds: [], refundedAmount: 0, pendingDelta: null, consumed: false },
        },
      },
    };
    w.persist();
    const spentBeforeReject = w.st.spent;
    // save 失败：不归档回执、内存与 plan 同步回到未提交前（挂起态一致），公开投影不泄露回滚
    writeReceipt(dir, p.pendingId, { kind: 'travel_refund', status: 'rejected', stayKey: p.stayKey, changeVersion: p.changeVersion });
    const pubBefore = readFileSync(join(dir, 'journey-public.json'), 'utf8');
    const origSave = w.store.save;
    w.store.save = () => 'disk-fault';
    await w.reconcileFailedPendingTickets();
    assert.ok(w.st.lodging.pendingLodgingChange, 'save 失败仍保持挂起');
    assert.equal(w.st.lodging.value.price, targetPrice, 'st.lodging 回到挂起目标价');
    assert.equal(w.plan.lodging.price, targetPrice, 'plan 同步回挂起目标价（不半回滚）');
    assert.equal(readFileSync(join(dir, 'journey-public.json'), 'utf8'), pubBefore, 'save 失败不得写公开投影');
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${p.pendingId}.json`)), true, 'save 失败不得清票');
    assert.equal(w.st.spent, spentBeforeReject);
    // 恢复存盘重试：仅撤本票差额（spent 保留后续 37），保留新增夜，房型/plan/pledge 完整回滚
    w.store.save = origSave;
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(w.st.spent, 837, `应只撤本票差额：800+37=837，实际 ${w.st.spent}`);
    assert.equal(w.st.lodging.value.price, 400);
    assert.equal(w.plan.lodging.price, 400);
    assert.equal(netOf(w.st.lodging.stayNights[dk]), 400);
    assert.ok(w.st.lodging.stayNights[extraNight], '换房后新增夜合并保留');
    assert.equal(w.st.lodging.stayNights[extraNight].price, 166);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${p.pendingId}.json`)), false);
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* 6. 本地降房双减                                                      */
/* ------------------------------------------------------------------ */

test('R6 本地模式（payFromLife=false）降房只累加 refundedAmount，净付与 spent 各只生效一次', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir, { payFromLife: false, moneyEnabled: true, budget: 50000 });
    const dk1 = '2026-12-05', dk2 = '2026-12-06';
    seedStaying(w, {
      price: 400, spent: 800,
      stayNights: {
        [dk1]: { confirmedPaidAmount: 400, confirmedPendingIds: ['orig'], consumed: false },
        [dk2]: { confirmedPaidAmount: 400, confirmedPendingIds: ['orig'], consumed: false },
      },
    });
    const res = await changeWithRnd(w, 'cheaper', 0);
    assert.match(res.text, /省/);
    const p = w.plan.lodging.price;
    assert.ok(p < 400);
    for (const dk of [dk1, dk2]) {
      const n = w.st.lodging.stayNights[dk];
      assert.equal(n.confirmedPaidAmount, 400, '降价不得减少 confirmedPaidAmount');
      assert.equal(n.refundedAmount, 400 - p, '降价只累加 refundedAmount');
      assert.equal(netOf(n), p, '净付只减一次');
    }
    assert.equal(w.st.spent, 800 - 2 * (400 - p), 'spent 为目标房价总额');
    assert.equal(ticketFiles(dir).length, 0, '本地模式不发 life-pending 票');
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* 7. 未 ACK 队列不截断 + 完整 ACK                                       */
/* ------------------------------------------------------------------ */

test('R7 51 趟/21 趟 561 项/61 张照片全部完整保留；整趟 ACK 未覆盖全部条目不清整趟', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    w.st = { ...w.st, phase: 'home' };
    for (let i = 0; i < 51; i++) {
      w.st = {
        ...w.st,
        pendingReturnBundles: w.appendReturnBundle({
          tripId: `T${i}`, returnAt: NOW0, homeCityId: 'lanzhou', souvenirs: [], photos: [], tasteNotes: [], specialtyPacks: [],
        }),
      };
    }
    assert.equal(w.st.pendingReturnBundles.length, 51, '51 趟不得被截成 50');
    w.persist();
    let loaded = new StateStore(dir).load('lanzhou').state;
    assert.equal(loaded.pendingReturnBundles.length, 51);
    assert.equal(loaded.pendingReturnBundles[0].tripId, 'T0');

    // 21 趟合计 561 项（首趟 61 张照片 + 20×25），重载完整
    const bundles21 = Array.from({ length: 21 }, (_, i) => ({
      tripId: `B${i}`, returnAt: NOW0, homeCityId: 'lanzhou', souvenirs: [], tasteNotes: [], specialtyPacks: [],
      photos: Array.from({ length: i === 0 ? 61 : 25 }, (_, k) => ({
        bundleItemId: `p${i}-${k}`, photoId: `p${i}-${k}`, caption: 'P', fileRef: `p${i}-${k}`, kind: 'photo',
      })),
    }));
    w.st = { ...w.st, pendingReturnBundles: bundles21 };
    w.persist();
    loaded = new StateStore(dir).load('lanzhou').state;
    assert.equal(loaded.pendingReturnBundles.length, 21, '21 趟重载不得只剩 20');
    assert.equal(loaded.pendingReturnBundles[0].photos.length, 61, '61 张照片重载不得截成 60');
    const totalItems = loaded.pendingReturnBundles.reduce((a, b) => a + b.photos.length, 0);
    assert.equal(totalItems, 561);

    // 写回 21 趟队列并 ACK 21 趟 + 560 项（故意漏掉最后一项）
    w.st = { ...w.st, pendingReturnBundles: bundles21 };
    w.persist();
    const allItemIds = bundles21.flatMap((b) => b.photos.map((p) => p.bundleItemId));
    const missingId = allItemIds[allItemIds.length - 1];
    const ackedItems = allItemIds.filter((id) => id !== missingId);
    const lifePub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    lifePub.ackedReturnTripIds = bundles21.map((b) => b.tripId);
    lifePub.ackedReturnItemIds = ackedItems;
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify(lifePub, null, 2), 'utf8');
    const lifeBefore = readFileSync(join(dir, 'life-public.json'), 'utf8');
    await w.syncReturnBundleAcks();
    const remaining = w.st.pendingReturnBundles;
    assert.ok(remaining.length >= 1, '整趟 ACK 未覆盖全部条目不得清成 0');
    const remainingIds = remaining.flatMap((b) => b.photos.map((p) => p.bundleItemId));
    assert.deepEqual(remainingIds, [missingId], '未 ACK 的 1 项必须完整保留，已 ACK 的 560 项裁剪');
    assert.equal(readFileSync(join(dir, 'life-public.json'), 'utf8'), lifeBefore, 'Journey 不得改写 Life ACK 文件');
    // 补齐最后一项 ACK → 整趟完整覆盖才清空
    lifePub.ackedReturnItemIds = allItemIds;
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify(lifePub, null, 2), 'utf8');
    await w.syncReturnBundleAcks();
    assert.equal(w.st.pendingReturnBundles.length, 0);
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* 8. 卧铺 P1：真实会话 ID/起点 + 行程 ID 独立 + 空会话不误命中           */
/* ------------------------------------------------------------------ */

test('R8 睡眠会话统一：卧铺/住宿使用 Life 真实非空 sleepSessionId 与真实入睡起点；空会话绝不 P1', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    seedStaying(w, {
      price: 450, tier: 'view', kind: '山景房', stayNights: { '2026-12-06': { price: 450 } },
    });
    const nowMs = Date.parse(NOW0);
    const fromMs = nowMs - 3_600_000; // 真实入睡在 1 小时前
    const untilMs = nowMs + 17 * 3_600_000;
    const lifeState = {
      version: 1,
      updatedAt: NOW0,
      asleepFrom: new Date(fromMs).toISOString(),
      asleepUntil: new Date(untilMs).toISOString(),
      sleepSessionId: 'sleep-xyz',
      homeDecor: { ownedIds: [], placed: {} },
    };
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify(lifeState), 'utf8');
    // 住宿
    w.st = { ...w.st, phase: 'staying' };
    w.updateTravelSleepSlice(clock.v);
    let s = w.st.travelSleepSlice;
    assert.equal(s.sleepSessionId, 'sleep-xyz', '住宿切片必须使用 Life 真实会话 ID');
    assert.equal(s.startedAtMs, fromMs, '起点为真实入睡时刻');
    assert.equal(resolveSleepArbitrationSlice(lifeState, { phase: 'staying', travelSleepSlice: s }, nowMs).level, 'P1_travel');

    // 夜班卧铺：同一真实会话与真实起点；行程 ID 单独字段，不能用 ride:A 充当会话 ID，也不能提前一小时
    w.st = {
      ...w.st, phase: 'traveling', leg: {
        id: 'A', modeId: 'train', seatId: 'hard_sleeper', seat: '卧铺', fromId: 'xining', toId: 'xian',
        departedAt: new Date(nowMs - 2 * 3_600_000).toISOString(),
        arriveAt: new Date(nowMs + 8 * 3_600_000).toISOString(),
      },
    };
    w.updateTravelSleepSlice(clock.v);
    s = w.st.travelSleepSlice;
    assert.equal(s.sleepSessionId, 'sleep-xyz', '卧铺必须使用 Life 真实睡眠会话 ID');
    assert.equal(s.startedAtMs, fromMs, '卧铺起点必须等于真实入睡起点，不得提前一小时估');
    assert.equal(s.legId, 'A', '行程 ID 单独存字段');
    const arbRide = resolveSleepArbitrationSlice(lifeState, { phase: 'traveling', travelSleepSlice: s }, nowMs);
    assert.equal(arbRide.level, 'P1_travel', 'Life 正睡同会话时卧铺 P1 必须命中');
    assert.equal(s.roomTypeId, null, '卧铺不套酒店房型');
    assert.equal(arbRide.nightRecovery, null);

    // 空 Life 会话绝不能命中 P1
    const emptyLife = { ...lifeState, sleepSessionId: '' };
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify(emptyLife), 'utf8');
    w.st = { ...w.st, phase: 'staying' };
    w.updateTravelSleepSlice(clock.v);
    const emptyArb = resolveSleepArbitrationSlice(emptyLife, { phase: 'staying', travelSleepSlice: w.st.travelSleepSlice }, nowMs);
    assert.notEqual(emptyArb.level, 'P1_travel', '空 sleepSessionId 不得误命中 P1');
    assert.equal(resolveSleepArbitrationSlice({ ...lifeState, sleepSessionId: 'other-session' }, { phase: 'staying', travelSleepSlice: s }, nowMs).level !== 'P1_travel', true, '异会话不得 P1');

    // 旧档 ride:A 切片迁移：下一次 tick 用真实 Life 会话与真实起点替换
    w.st = {
      ...w.st,
      phase: 'traveling',
      leg: {
        id: 'A', modeId: 'train', seatId: 'hard_sleeper', seat: '卧铺', fromId: 'xining', toId: 'xian',
        departedAt: new Date(nowMs - 2 * 3_600_000).toISOString(),
        arriveAt: new Date(nowMs + 8 * 3_600_000).toISOString(),
      },
      travelSleepSlice: buildTravelSleepSlice({
        sleepSessionId: 'ride:A', sleepTag: 'sleep_travel_sleeper_train', roomTypeId: null,
        modeId: 'train', legId: 'A', startedAtMs: nowMs - 2 * 3_600_000,
      }),
    };
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify(lifeState), 'utf8');
    w.updateTravelSleepSlice(clock.v);
    s = w.st.travelSleepSlice;
    assert.equal(s.sleepSessionId, 'sleep-xyz');
    assert.equal(s.startedAtMs, fromMs);
    assert.equal(s.legId, 'A');
    await w.stop();
  } finally { cleanup(dir); }
});

/* ------------------------------------------------------------------ */
/* 9. 自然到点醒 vs 真早醒 + 有效睡段历史                               */
/* ------------------------------------------------------------------ */

test('R9 自然到点醒不标早醒：J→L / L→J 两种顺序等效，历史有效区间幂等结算恢复一次，不延长实时 P1', async () => {
  const t0 = Date.parse('2026-12-05T22:00:00.000Z');
  const tWake = t0 + 8 * 3_600_000;
  const baseLife = {
    version: 1, updatedAt: new Date(t0).toISOString(),
    asleepFrom: new Date(t0).toISOString(),
    asleepUntil: new Date(tWake).toISOString(),
    sleepSessionId: 'S', homeDecor: { ownedIds: [], placed: {} },
  };
  async function runOrder(order) {
    const dir = setupEnv();
    try {
      const w = await bootWorld(dir);
      seedStaying(w, {
        price: 450, tier: 'view', roomTypeId: 'comfort_king', kind: '山景房',
        stayNights: { '2026-12-06': { price: 450 } },
      });
      clock.v = new Date(t0);
      writeFileSync(join(dir, 'life-state.json'), JSON.stringify(baseLife), 'utf8');
      w.updateTravelSleepSlice(clock.v);
      assert.equal(w.st.travelSleepSlice.sleepSessionId, 'S');
      assert.equal(w.st.travelSleepSlice.active, true);

      // 8.1h：自然到点已过
      const tLate = tWake + 6 * 60_000;
      clock.v = new Date(tLate);
      if (order === 'L-first') {
        // Life 先跑完 advance：清空 asleep 字段并记录 lastSleepWake=enough
        writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
          ...baseLife, asleepFrom: '', asleepUntil: '',
          lastSleepWake: { sessionId: 'S', reason: 'enough' },
        }), 'utf8');
      }
      // J 先/后巡检：离线 life 文件可能仍是旧 asleepFrom/until（已过期）或已清空
      w.updateTravelSleepSlice(clock.v);
      const slice = w.st.travelSleepSlice;
      assert.equal(slice.active, false);
      assert.equal(slice.endReason, 'natural_wake', '自然到点醒不得标 early_wake');
      assert.equal(slice.endedAtMs, tWake, '自然醒结束区间为 planned wake');
      const segs = w.st.validSleepSegments ?? [];
      const seg = segs.find((x) => x.sleepSessionId === 'S');
      assert.ok(seg, '必须持久记录同次有效睡段');
      assert.equal(seg.wakeReason, 'natural_wake');
      assert.equal(seg.startedAtMs, t0);
      assert.equal(seg.endedAtMs, tWake);
      // 历史醒点（Life advance 常取 sUntil-1）必须仍可结算 P1 恢复一次
      const evalMs = tWake - 1;
      const historicalView = { phase: 'staying', travelSleepSlice: slice, appliedSleepSessionIds: [] };
      const arbHist = resolveSleepArbitrationSlice(baseLife, historicalView, evalMs);
      assert.equal(arbHist.level, 'P1_travel', '历史有效区间仍可结算恢复');
      assert.equal(arbHist.shouldApplyRecovery, true);
      const arbOnced = resolveSleepArbitrationSlice(baseLife, { ...historicalView, appliedSleepSessionIds: ['S'] }, evalMs);
      assert.equal(arbOnced.shouldApplyRecovery, false, '同一 sleepSessionId 恢复只结算一次');
      // 实时 8.1h 不延长 P1
      const live = resolveSleepArbitrationSlice(
        { ...baseLife, asleepFrom: '', asleepUntil: '' },
        { phase: 'staying', travelSleepSlice: slice },
        tLate,
      );
      assert.notEqual(live.level, 'P1_travel', '自然醒后实时不得继续 P1');
      await w.stop();
      return { seg };
    } finally { cleanup(dir); }
  }
  const jFirst = await runOrder('J-first');
  const lFirst = await runOrder('L-first');
  assert.deepEqual(jFirst.seg, lFirst.seg, 'J 先与 L 先两种调度顺序必须得到相同有效睡段');

  // 真早醒（计划醒前饥饿/手动醒）仍标 early_wake 且不结算 P1 恢复
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    seedStaying(w, { price: 450, tier: 'view', roomTypeId: 'comfort_king', kind: '山景房', stayNights: { '2026-12-06': { price: 450 } } });
    clock.v = new Date(t0);
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify(baseLife), 'utf8');
    w.updateTravelSleepSlice(clock.v);
    const tEarly = t0 + 3 * 3_600_000;
    clock.v = new Date(tEarly);
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
      ...baseLife, asleepFrom: '', asleepUntil: '',
      earlyWakeSessionId: 'S', lastSleepWake: { sessionId: 'S', reason: 'hungry' },
    }), 'utf8');
    w.updateTravelSleepSlice(clock.v);
    assert.equal(w.st.travelSleepSlice.endReason, 'early_wake');
    assert.equal(w.st.travelSleepSlice.endedAtMs, tEarly);
    const arb = resolveSleepArbitrationSlice(
      { ...baseLife, asleepFrom: '', asleepUntil: '', earlyWakeSessionId: 'S', lastSleepWake: { sessionId: 'S', reason: 'hungry' } },
      { phase: 'staying', travelSleepSlice: w.st.travelSleepSlice },
      tEarly,
    );
    assert.notEqual(arb.level, 'P1_travel');
    await w.stop();
  } finally { cleanup(dir); }
});

test('R10 离店后跨城/归家保留账本：新住宿建立后旧 pending 回执仍可按三键核对消费且不动当前住宿', async () => {
  const dir = setupEnv();
  try {
    const w = await bootWorld(dir);
    const dk = '2026-12-05';
    const { stayKey } = seedStaying(w, {
      price: 400, spent: 400,
      stayNights: { [dk]: { confirmedPaidAmount: 400, confirmedPendingIds: ['orig'], consumed: false } },
    });
    w.finalizeLodgingOnLeave(clock.v, w.cityOrNull('xining'));
    const oldLedger = w.st.lodging;
    const oldPending = oldLedger.pendingLodgingChange;
    assert.ok(oldPending);
    const ticket = ticketFiles(dir).find((t) => t.kind === 'travel_refund');
    const newStayKey = 'xian|2026-12-06T00:00:00.000Z';
    const newVal = { tier: 'view', roomTypeId: 'comfort_king', priceQuality: 'unverified', kind: '山景房', price: 300, feel: '新店', name: '西安住处' };
    w.st = {
      ...w.st, phase: 'staying', hereId: 'xian', stayStartedAt: '2026-12-06T00:00:00.000Z', stayDateKey: '2026-12-06',
      preservedStayLedgers: { ...(w.st.preservedStayLedgers ?? {}), [stayKey]: oldLedger },
      lodging: {
        cityId: 'xian', stayKey: newStayKey, changeVersion: 0, pendingLodgingChange: null, value: newVal,
        stayNights: { '2026-12-06': { roomTypeId: 'comfort_king', price: 300, confirmedPaidAmount: 0, confirmedPendingIds: [], refundedAmount: 0, pendingDelta: null, consumed: false } },
      },
    };
    w.persist();
    writeReceipt(dir, ticket.id, {
      kind: 'travel_refund', status: 'applied', stayKey: oldPending.stayKey, changeVersion: oldPending.changeVersion,
      nightDateKeys: [dk], nightShares: { [dk]: { ownRefunded: 400, allowanceRefunded: 0 } }, ownBack: 400, allowBack: 0,
    });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.stayKey, newStayKey, '当前新住宿不受旧回执影响');
    assert.equal(w.st.lodging.stayNights['2026-12-06'].confirmedPaidAmount, 0);
    assert.equal(w.st.preservedStayLedgers?.[stayKey], undefined, '旧保留账本在终态回执消费后清理');
    assert.equal(w.st.handledPendingReceiptIds.includes(ticket.id), true);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${ticket.id}.json`)), false);
    await w.stop();
  } finally { cleanup(dir); }
});
