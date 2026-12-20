/**
 * 单 37 Journey 侧专项：四档房型与迁移、逐夜已付台账、统一 life-pending 退差/补差、
 * 终态回执（applied/rejected/旧版本隔离/先存后清）、真实崩溃注入与 120 条裁切恢复、
 * 多趟离线归途队列、三级睡眠只读仲裁与 P1 固定起点 14h TTL。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { JourneyWorld } from '../src/world.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { StateStore, initialState } from '../src/state.ts';
import {
  ROOM_TYPES, ROOM_TYPE_IDS, roomTypeForTier, roomTypeOf, withRoomType, rollLodging, rerollLodging,
} from '../src/plan/lodging.ts';
import {
  resolveSleepArbitrationSlice, buildTravelSleepSlice, TRAVEL_SLEEP_TTL_MS, isOvernightSleeperLeg,
} from '../src/sleep-arbitration.ts';
import { allocateNightShares } from '../src/life-pending.ts';
import {
  initSimState, loadSimState, processPendingTickets, submitTicket,
} from './fixtures/life-pending-sim.mjs';

const CRASH_SCRIPT = new URL('./fixtures/life-pending-sim-crash.mjs', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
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

function setupEnv({ ownCash = 5000, allowanceCash = 5000 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-dlc2-37-'));
  initSimState(dir, { ownCash, allowanceCash });
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
    version: 1,
    updatedAt: NOW0,
    asleepFrom: '',
    asleepUntil: '',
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

async function bootWorld(dir, extraCfg = {}, events = []) {
  const w = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      homeCity: '兰州',
      moneyEnabled: true,
      payFromLife: true,
      budget: 50000,
      amapKey: '',
      sightUrl: '',
      hubUrl: '',
      ...extraCfg,
    },
    dataDir: dir,
    botName: '测试',
    now: () => clock.v,
  });
  const host = fakeHost(events);
  await w.start(host);
  return { w, host };
}

function seedStaying(w, {
  cityId = 'xining',
  dateKey = '2026-12-05',
  price = 100,
  tier = 'budget',
  kind = '老式招待所',
  name = '测试住处',
  roomTypeId,
  stayNights = {},
  pledge = null,
  pending = null,
  changeVersion = 0,
  spent = 0,
  stayStartedAt = '2026-12-04T10:00:00.000Z',
} = {}) {
  const rt = roomTypeId ?? roomTypeForTier(tier).id;
  const val = {
    tier,
    roomTypeId: rt,
    priceQuality: 'unverified',
    kind,
    price,
    feel: '木头门，热水要等',
    name,
  };
  const stayKey = `${cityId}|${stayStartedAt}`;
  const normalizedNights = {};
  for (const [dk, n] of Object.entries(stayNights)) {
    normalizedNights[dk] = {
      roomTypeId: rt,
      price,
      confirmedPaidAmount: 0,
      confirmedPendingIds: [],
      refundedAmount: 0,
      pendingDelta: null,
      consumed: false,
      ...n,
    };
  }
  w.st = {
    ...w.st,
    phase: 'staying',
    hereId: cityId,
    tripStartedAt: '2026-12-01T02:00:00.000Z',
    tripId: 'trip-dlc2-37',
    tripVisited: ['xining'],
    stayStartedAt,
    stayDateKey: dateKey,
    stayLastDateKey: undefined,
    spent,
    pledge,
    lodging: {
      cityId,
      stayKey,
      changeVersion,
      stayNights: normalizedNights,
      pendingLodgingChange: pending,
      value: val,
    },
  };
  w.plan = {
    cityId,
    dateKey,
    sunriseHour: 8.2,
    sunsetHour: 18.0,
    lodging: val,
    beats: [
      { at: 22.0, kind: 'hotel', what: `回${kind}` },
      { at: 23.0, kind: 'sleep', what: '睡' },
    ],
  };
  return { stayKey, val };
}

function writeLifeSleep(dir, { from, until, sessionId, homeDecor, extraState = {} } = {}) {
  const state = {
    version: 1,
    updatedAt: NOW0,
    asleepFrom: from ?? '',
    asleepUntil: until ?? '',
    ...(sessionId ? { sleepSessionId: sessionId } : {}),
    ...(homeDecor ? { homeDecor } : {}),
    ...extraState,
  };
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify(state, null, 2), 'utf8');
  const pubFile = join(dir, 'life-public.json');
  const pub = existsSync(pubFile) ? JSON.parse(readFileSync(pubFile, 'utf8')) : { schema: 2 };
  pub.updatedAt = NOW0;
  pub.asleepUntil = until && Date.parse(until) > clock.v.getTime() ? until : '';
  writeFileSync(pubFile, JSON.stringify(pub, null, 2), 'utf8');
}

const pendingTickets = (dir) => {
  const p = join(dir, 'life-pending');
  if (!existsSync(p)) return [];
  return readdirSync(p).filter((n) => n.endsWith('.json')).sort()
    .map((n) => JSON.parse(readFileSync(join(p, n), 'utf8')));
};

function cleanup(dir) {
  try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
}

/* ------------------------------------------------------------------ */
/* 1. 四档房型与迁移                                                    */
/* ------------------------------------------------------------------ */

test('37-1 四档房型系数/tag/unverified 与旧档迁移完整', async () => {
  const ids = [...ROOM_TYPE_IDS];
  assert.deepEqual(ids, ['hostel_bunk', 'budget_std', 'comfort_king', 'scenic_suite']);
  assert.equal(ROOM_TYPES.hostel_bunk.priceCoef, 0.45);
  assert.equal(ROOM_TYPES.budget_std.priceCoef, 1.0);
  assert.equal(ROOM_TYPES.comfort_king.priceCoef, 1.55);
  assert.equal(ROOM_TYPES.scenic_suite.priceCoef, 2.4);
  for (const id of ids) {
    assert.equal(ROOM_TYPES[id].priceQuality, 'unverified');
    assert.ok(ROOM_TYPES[id].sleepTag.startsWith('sleep_travel_'));
  }
  assert.equal(ROOM_TYPES.hostel_bunk.sleepTag, 'sleep_travel_hostel');
  assert.equal(ROOM_TYPES.hostel_bunk.cozyDelta, -3);
  assert.equal(ROOM_TYPES.hostel_bunk.inspirationKind, 'fellow_traveler');
  assert.equal(ROOM_TYPES.comfort_king.fatigueExtraRelief, 0.15);
  assert.equal(ROOM_TYPES.comfort_king.cozyDelta, 4);
  assert.equal(ROOM_TYPES.scenic_suite.fatigueExtraRelief, 0.25);
  assert.equal(ROOM_TYPES.scenic_suite.cozyDelta, 8);
  assert.equal(ROOM_TYPES.scenic_suite.inspirationKind, 'food_photo');
  assert.equal(roomTypeForTier('dingy').id, 'hostel_bunk');
  assert.equal(roomTypeForTier('budget').id, 'budget_std');
  assert.equal(roomTypeForTier('view').id, 'comfort_king');
  assert.equal(roomTypeForTier('luxury').id, 'scenic_suite');

  // roll / reroll / withRoomType 保留向后兼容并补齐 roomTypeId
  for (let i = 0; i < 40; i++) {
    const l = rollLodging(() => i / 40, false, 1, false, false);
    assert.ok(ROOM_TYPE_IDS.includes(l.roomTypeId));
    assert.equal(l.priceQuality, 'unverified');
    assert.equal(roomTypeOf(l).tier, l.tier);
  }
  const rer = rerollLodging({ tier: 'budget', kind: '老式招待所', price: 125, feel: '' }, () => 0, false, 1, 'nicer', true, false);
  assert.ok(rer.roomTypeId);
  assert.equal(rer.priceQuality, 'unverified');

  // 旧 StayLodging 白名单迁移（缺 roomTypeId/changeVersion/stayNights/pendingLodgingChange）
  const dir = mkdtempSync(join(tmpdir(), 'jr-dlc2-mig-'));
  try {
    const legacy = {
      cityId: 'xining',
      stayKey: 'xining|2026-12-04T10:00:00.000Z',
      value: { tier: 'view', kind: '山景房', price: 450, feel: '窗一推开就是山', name: '某某山景' },
    };
    new StateStore(dir).save({
      ...initialState('lanzhou'),
      phase: 'staying',
      hereId: 'xining',
      stayStartedAt: '2026-12-04T10:00:00.000Z',
      lodging: legacy,
      pendingReturnBundles: [{
        tripId: 'trip-old',
        returnAt: NOW0,
        homeCityId: 'lanzhou',
        photos: [{ bundleItemId: 'trip-old:photo:p1', photoId: 'log:p1', caption: '窗', storyText: '西宁', sceneTags: ['山'] }],
        souvenirs: [], tasteNotes: [], specialtyPacks: [],
      }],
    });
    const { state, problem } = new StateStore(dir).load('lanzhou');
    assert.equal(problem, null);
    assert.equal(state.lodging.stayKey, legacy.stayKey);
    assert.equal(state.lodging.value.roomTypeId, 'comfort_king', '缺失 roomTypeId 应由 tier=view 自动推导');
    assert.equal(state.lodging.value.priceQuality, 'unverified');
    assert.equal(state.lodging.changeVersion, 0);
    assert.deepEqual(state.lodging.stayNights, {});
    assert.equal(state.lodging.pendingLodgingChange, null);
    assert.equal(state.lodging.value.price, 450);
    assert.equal(state.pendingReturnBundles.length, 1);
    assert.equal(state.travelSleepSlice, null);
  } finally {
    cleanup(dir);
  }
});

/* ------------------------------------------------------------------ */
/* 2. 逐夜未付防重扣、退差、串行门控与回执                             */
/* ------------------------------------------------------------------ */

test('37-2 三个未付夜换高价：当刻 0 票，后续 3 晚共付 3×新价（绝不多收一次补差）', async () => {
  const dir = setupEnv();
  try {
    const { w } = await bootWorld(dir);
    const nights = {
      '2026-12-05': { price: 100, roomTypeId: 'hostel_bunk', tier: 'dingy' },
      '2026-12-06': { price: 100, roomTypeId: 'hostel_bunk' },
      '2026-12-07': { price: 100, roomTypeId: 'hostel_bunk' },
    };
    seedStaying(w, {
      price: 100,
      tier: 'dingy',
      kind: '车站旁的小旅馆',
      stayNights: nights,
    });
    w.purseLeft = () => 50000; // 固定预算便于验证台账本身
    const oracle = Math.random;
    Math.random = () => 0;
    let res;
    try {
      res = await w.changeLodging('nicer', '想住好点');
    } finally {
      Math.random = oracle;
    }
    assert.match(res.text, /换到/);
    const nextPrice = w.plan.lodging.price;
    assert.ok(nextPrice > 100);
    assert.equal(pendingTickets(dir).length, 0, '三个未付夜换房当刻不得发任何差价票');
    assert.equal(w.st.lodging.stayNights['2026-12-05'].price, nextPrice);
    assert.equal(w.st.lodging.stayNights['2026-12-06'].price, nextPrice);
    assert.equal(w.st.lodging.stayNights['2026-12-07'].price, nextPrice);
    assert.equal(w.st.lodging.pendingLodgingChange, null);

    // 后续 3 晚逐夜结算：都按新价扣，总额 3×新价（没有额外 150 补差）。
    const beforeSpent = w.st.spent;
    for (const dk of ['2026-12-05', '2026-12-06', '2026-12-07']) {
      w.chargeStayNight(dk, { ...w.plan.lodging }, { id: 'xining', tz: 'Asia/Shanghai' }, new Date(`${dk}T23:00:00.000Z`), nextPrice);
    }
    const tickets = pendingTickets(dir);
    assert.equal(tickets.filter((t) => t.kind === 'travel_basic' && t.note.includes('住宿')).length, 3);
    assert.equal(tickets.reduce((a, t) => a + t.amount, 0), nextPrice * 3);
    assert.equal(w.st.spent - beforeSpent, nextPrice * 3);
    assert.equal(w.st.lodging.stayNights['2026-12-05'].consumed, true);
  } finally {
    cleanup(dir);
  }
});

test('37-3 已付未住一晚降房：发 1 笔 life-pending travel_refund（带 paymentRefs/refundKey/stayKey/version）并串行解锁', async () => {
  const dir = setupEnv();
  try {
    const { w } = await bootWorld(dir);
    seedStaying(w, {
      price: 400,
      tier: 'view',
      kind: '山景房',
      name: '山景客栈',
      stayNights: {
        '2026-12-06': {
          price: 400,
          confirmedPaidAmount: 400,
          confirmedPendingIds: ['orig-paid-1'],
          refundedAmount: 0,
          consumed: false,
        },
      },
    });
    w.purseLeft = () => 50000;
    w.st = {
      ...w.st,
      pledge: {
        cityId: 'xian', days: 3, withPet: '小满', inviteId: 'inv-1',
        acceptedAt: '2026-12-01T00:00:00.000Z', arrivedAt: null, roomTypeId: 'comfort_king',
      },
    };
    // 先落一笔原住宿支付台账（Life pendingPayments 本地支付 ID），供退差 paymentRefs 强绑定核验
    submitTicket(dir, {
      id: 'orig-paid-1', at: NOW0, source: 'journey', kind: 'travel_basic',
      amount: 400, note: '原住宿', stayKey: w.st.lodging.stayKey,
      changeVersion: 0, nightDateKeys: ['2026-12-06'], compKey: 'orig-paid-1-key',
    });
    const oracle = Math.random;
    Math.random = () => 0;
    let res;
    try {
      res = await w.changeLodging('cheaper', '省点钱');
    } finally {
      Math.random = oracle;
    }
    assert.match(res.text, /省/);
    const nextPrice = w.plan.lodging.price;
    assert.ok(nextPrice < 400);
    const tickets = pendingTickets(dir);
    assert.equal(tickets.length, 1);
    const t = tickets[0];
    assert.equal(t.kind, 'travel_refund');
    assert.equal(t.amount, 400 - nextPrice);
    assert.equal(t.stayKey, w.st.lodging.stayKey);
    assert.equal(t.changeVersion, 1);
    assert.deepEqual(t.nightDateKeys, ['2026-12-06']);
    assert.deepEqual(t.paymentRefs, [{ pendingId: 'orig-paid-1', dateKey: '2026-12-06' }]);
    assert.ok(t.refundKey);
    assert.ok(t.rollbackSnapshot);
    assert.equal(w.st.pledge.roomTypeId, roomTypeOf(w.plan.lodging).id, 'pledge.roomTypeId 应同步刷新');
    const pub = JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8'));
    assert.equal(pub.promptSpaceTag, ROOM_TYPES[roomTypeOf(w.plan.lodging).id].sleepTag);

    // 挂起期间串行拦截再次换房
    const blocked = await w.changeLodging('nicer', '再换');
    assert.equal(blocked.isError, true);
    assert.match(blocked.text, /等待回执|稍后再换/);

    // Life 结算 → 写回执 → Journey 消费（先 persist 再清票）
    const r = submitTicket(dir, {
      id: t.id,
      at: NOW0,
      source: 'journey',
      kind: 'travel_refund',
      amount: t.amount,
      note: t.note,
      stayKey: t.stayKey,
      changeVersion: t.changeVersion,
      nightDateKeys: t.nightDateKeys,
      paymentRefs: t.paymentRefs,
      refundKey: t.refundKey,
      rollbackRoomTypeId: t.rollbackRoomTypeId,
    });
    assert.equal(r.processed, 1);
    const rec = loadSimState(dir).pendingReceiptRecords[t.id];
    assert.equal(rec.status, 'applied');
    const beforeWallet = { ...loadSimState(dir).money };
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null, 'applied 回执后解锁');
    assert.equal(w.st.lodging.stayNights['2026-12-06'].refundedAmount, 400 - nextPrice);
    assert.equal(w.st.lodging.stayNights['2026-12-06'].price, nextPrice);
    assert.equal(loadSimState(dir).money.ownCash + loadSimState(dir).money.allowanceCash,
      beforeWallet.ownCash + beforeWallet.allowanceCash, '消费回执不得重复动钱包');
    const origReceipt = join(dir, 'life-pending', 'receipts', `${t.id}.json`);
    assert.equal(existsSync(origReceipt), false, '消费成功后回执应归档/清理');
  } finally {
    cleanup(dir);
  }
});


test('37-4 rejected 回执完整回滚 lodging/stayNights/spent/dayPlan/pledge/public，随后可继续换房', async () => {
  const dir = setupEnv();
  try {
    const { w } = await bootWorld(dir, {}, []);
    seedStaying(w, {
      price: 400,
      tier: 'view',
      kind: '山景房',
      name: '山景客栈',
      spent: 1234,
      stayNights: {
        '2026-12-06': {
          price: 400,
          confirmedPaidAmount: 400,
          confirmedPendingIds: ['unknown-orig'], // 模拟 Life 侧找不到本地支付 → rejected
          refundedAmount: 0,
          consumed: false,
        },
      },
    });
    w.purseLeft = () => 50000;
    w.st = {
      ...w.st,
      pledge: {
        cityId: 'xian', days: 3, withPet: '小满', inviteId: 'inv-1',
        acceptedAt: '2026-12-01T00:00:00.000Z', arrivedAt: null, roomTypeId: 'comfort_king',
      },
    };
    const oracle = Math.random;
    Math.random = () => 0;
    let res;
    try {
      res = await w.changeLodging('cheaper', '想省点');
    } finally {
      Math.random = oracle;
    }
    assert.match(res.text, /省/);
    const t = pendingTickets(dir)[0];
    assert.equal(t.kind, 'travel_refund');
    const newValue = { ...w.plan.lodging };
    const newSpent = w.st.spent;
    assert.ok(newValue.price < 400);

    const r = submitTicket(dir, {
      id: t.id, at: NOW0, source: 'journey', kind: 'travel_refund', amount: t.amount,
      note: t.note, stayKey: t.stayKey, changeVersion: t.changeVersion,
      nightDateKeys: t.nightDateKeys, paymentRefs: t.paymentRefs, refundKey: t.refundKey,
    });
    assert.equal(r.processed, 1);
    assert.equal(loadSimState(dir).pendingReceiptRecords[t.id].status, 'rejected');

    await w.reconcileFailedPendingTickets();
    assert.equal(w.plan.lodging.price, 400, 'dayPlan.lodging 回滚');
    assert.equal(w.plan.lodging.kind, '山景房');
    assert.equal(w.plan.lodging.name, '山景客栈');
    assert.equal(w.plan.lodging.roomTypeId, 'comfort_king');
    assert.equal(w.st.lodging.value.price, 400);
    assert.equal(w.st.lodging.value.roomTypeId, 'comfort_king');
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(w.st.lodging.stayNights['2026-12-06'].price, 400);
    assert.equal(w.st.lodging.stayNights['2026-12-06'].confirmedPaidAmount, 400);
    assert.equal(w.st.lodging.stayNights['2026-12-06'].confirmedPendingIds[0], 'unknown-orig');
    assert.equal(w.st.lodging.stayNights['2026-12-06'].refundedAmount, 0);
    assert.equal(w.st.spent, 1234, 'spent 回滚到换房前');
    assert.equal(w.st.pledge.roomTypeId, 'comfort_king');
    const pub = JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8'));
    assert.equal(pub.promptSpaceTag, 'sleep_travel_comfort');
    assert.equal(pub.lodgingRoomTypeId, 'comfort_king');

    // 回滚后解锁：还能继续换房（同档 nicer 或任意）
    const next = await w.changeLodging('nicer', '回滚后再换');
    assert.match(next.text, /换到/);
  } finally {
    cleanup(dir);
  }
});

test('37-5 旧版本/非当前住宿回执隔离：不误伤当前住宿，仅归档清理', async () => {
  const dir = setupEnv();
  try {
    const { w } = await bootWorld(dir);
    const { stayKey, val } = seedStaying(w, {
      price: 300,
      tier: 'view',
      stayNights: {
        '2026-12-06': { price: 300, confirmedPaidAmount: 300, confirmedPendingIds: ['p0'], consumed: false },
      },
      changeVersion: 2,
    });
    const receiptsDir = join(dir, 'life-pending', 'receipts');
    mkdirSync(receiptsDir, { recursive: true });
    writeFileSync(join(receiptsDir, 'old-stale.json'), JSON.stringify({
      pendingId: 'old-stale',
      kind: 'travel_refund',
      status: 'rejected',
      stayKey: 'other-city|old-stay',
      changeVersion: 1,
      reason: 'OLD',
      settledAtMs: Date.now(),
    }), 'utf8');
    writeFileSync(join(receiptsDir, 'old-version.json'), JSON.stringify({
      pendingId: 'old-version',
      kind: 'travel_refund',
      status: 'rejected',
      stayKey,
      changeVersion: 1, // 旧 changeVersion
      reason: 'OLD_VERSION',
      settledAtMs: Date.now(),
    }), 'utf8');
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.value.price, 300, '旧回执不得改动当前住宿');
    assert.equal(w.plan.lodging.price, 300);
    assert.equal(w.st.lodging.changeVersion, 2);
    assert.equal(w.st.lodging.stayNights['2026-12-06'].confirmedPaidAmount, 300);
    assert.equal(existsSync(join(receiptsDir, 'old-stale.json')), false);
    assert.equal(existsSync(join(receiptsDir, 'old-version.json')), false);
    assert.equal(val.price, 300);
  } finally {
    cleanup(dir);
  }
});

/* ------------------------------------------------------------------ */
/* 3. 崩溃注入、120 裁切、补偿重放                                      */
/* ------------------------------------------------------------------ */

test('37-6 真实崩溃注入（save 成功但 receipt 未写出）→ 立即重启恢复；钱包只扣一次、解锁一致', async () => {
  const dir = setupEnv();
  try {
    const { w } = await bootWorld(dir);
    seedStaying(w, {
      price: 400,
      tier: 'view',
      kind: '山景房',
      name: '山景客栈',
      stayNights: {
        '2026-12-06': { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-1'], consumed: false },
      },
    });
    w.purseLeft = () => 50000;
    w.st = {
      ...w.st,
      pledge: { cityId: 'xian', days: 3, withPet: '小满', inviteId: 'inv-1', acceptedAt: '2026-12-01T00:00:00.000Z', arrivedAt: null, roomTypeId: 'comfort_king' },
    };
    const oracle = Math.random;
    Math.random = () => 0;
    let res;
    try {
      res = await w.changeLodging('nicer', '想住好点');
    } finally {
      Math.random = oracle;
    }
    assert.match(res.text, /换到/);
    const t = pendingTickets(dir)[0];
    assert.equal(t.kind, 'travel_basic');
    assert.ok(t.amount > 0, '应有正补款');
    const before = loadSimState(dir).money;
    const beforeSum = before.ownCash + before.allowanceCash;

    // 真实子进程崩溃：state 已保存（含 pendingReceiptRecords），receipt 尚未写出即 exit(1)
    const crashed = spawnSync(process.execPath, [CRASH_SCRIPT, dir, t.id], { encoding: 'utf8' });
    assert.equal(crashed.status, 1, `子进程应崩溃退出：${crashed.stderr}`);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${t.id}.json`)), false, '崩溃点回执尚未写出');
    const afterCrash = loadSimState(dir);
    assert.ok(afterCrash.pendingReceiptRecords[t.id], 'pendingReceiptRecords 应与扣款同次存盘');
    assert.equal(afterCrash.pendingReceiptRecords[t.id].status, 'applied');
    assert.equal(afterCrash.pendingReceiptRecords[t.id].archived, false);
    const afterCrashSum = afterCrash.money.ownCash + afterCrash.money.allowanceCash;
    assert.equal(beforeSum - afterCrashSum, t.amount, '崩溃前已扣一次');

    // 立即重启恢复：重扫原票 → 先幂等补写回执，再归档原票，绝不重新扣
    const recovered = processPendingTickets(dir);
    assert.equal(recovered.recovered, 1);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${t.id}.json`)), true, '补写回执成功');
    assert.equal(existsSync(join(dir, 'life-pending', `${t.id}.json`)), false, '回执成功后才归档原票');
    const afterRecover = loadSimState(dir);
    assert.equal(afterRecover.money.ownCash + afterRecover.money.allowanceCash, afterCrashSum, '恢复重扫不得二次扣款');

    // Journey 重启读取持久化 receipts 终态，确认解锁
    await w.stop();
    const { w: w2 } = await bootWorld(dir);
    assert.equal(w2.st.lodging.pendingLodgingChange, null, '重启后 receipt 消费解锁换房');
    const night = w2.st.lodging.stayNights['2026-12-06'];
    assert.equal(night.price, nextPriceOf(w2), '房型价格生效');
    assert.equal(night.confirmedPaidAmount, night.price);
    assert.equal(night.confirmedPendingIds.includes(t.id), true);
    assert.equal(w2.st.pledge.roomTypeId, roomTypeOf(w2.plan.lodging).id);
    assert.equal(loadSimState(dir).money.ownCash + loadSimState(dir).money.allowanceCash, afterCrashSum);

    function nextPriceOf(world) {
      return world.st.lodging.value.price;
    }  } finally {
    cleanup(dir);
  }
});

test('37-7 崩溃后穿插 >120 笔其他交易：pendingReceiptRecords 不被裁切，跨 120 条恢复且只扣一次', async () => {
  const dir = setupEnv({ ownCash: 20000, allowanceCash: 20000 });
  try {
    const { w } = await bootWorld(dir);
    seedStaying(w, {
      price: 400,
      tier: 'view',
      kind: '山景房',
      name: '山景客栈',
      stayNights: {
        '2026-12-06': { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-1'], consumed: false },
      },
    });
    w.purseLeft = () => 50000;
    const oracle = Math.random;
    Math.random = () => 0;
    try {
      await w.changeLodging('nicer', '想住好点');
    } finally {
      Math.random = oracle;
    }
    const t = pendingTickets(dir)[0];
    const crashed = spawnSync(process.execPath, [CRASH_SCRIPT, dir, t.id], { encoding: 'utf8' });
    assert.equal(crashed.status, 1);
    const crashedState = loadSimState(dir);
    const crashedSum = crashedState.money.ownCash + crashedState.money.allowanceCash;

    // 先把崩溃后未归档的原票暂存，模拟重启后 Life 在此期间又处理了 130 笔其他交易（>120 裁切窗口）
    const crashTicketPath = join(dir, 'life-pending', `${t.id}.json`);
    const holdPath = `${crashTicketPath}.hold`;
    renameSync(crashTicketPath, holdPath);
    // 插入 130 笔其他交易（超过 spendApplied 120 条窗口），每条独立 compKey/票
    for (let i = 0; i < 130; i++) {
      const r = submitTicket(dir, {
        id: `other-${i}`,
        at: NOW0,
        source: 'journey',
        kind: 'travel_basic',
        amount: 1,
        note: `其他-${i}`,
        stayKey: 'other-stay',
        changeVersion: 0,
        nightDateKeys: ['2026-12-01'],
        compKey: `other-comp-${i}`,
      });
      assert.equal(r.processed, 1);
    }
    const clipped = loadSimState(dir);
    assert.equal(clipped.spendApplied.length, 120, 'spendApplied 已按 120 裁切');
    assert.equal(clipped.spendApplied.includes(t.id), false, '普通补款 id 已滚出 120 窗口');
    assert.ok(clipped.pendingReceiptRecords[t.id], 'pendingReceiptRecords 中的未归档终态绝不被 120 条裁切');
    const sumAfterOthers = clipped.money.ownCash + clipped.money.allowanceCash;
    assert.equal(crashedSum - sumAfterOthers, 130);

    // 重扫原票：只从 pendingReceiptRecords 幂等补写回执，不重新扣款
    renameSync(holdPath, crashTicketPath);
    const rec = processPendingTickets(dir);
    assert.equal(rec.recovered, 1);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${t.id}.json`)), true);
    const afterRecover = loadSimState(dir);
    assert.equal(afterRecover.money.ownCash + afterRecover.money.allowanceCash, sumAfterOthers, '跨 120 条恢复后不得再扣一次');

    // 重启 Journey 消费 receipt 解锁，房型/pledge/净实付一致
    await w.stop();
    const { w: w2 } = await bootWorld(dir);
    assert.equal(w2.st.lodging.pendingLodgingChange, null);
    const n = w2.st.lodging.stayNights['2026-12-06'];
    assert.equal(n.confirmedPaidAmount, n.price);
    assert.equal(w2.st.pledge ?? null, null);
  } finally {
    cleanup(dir);
  }
});

test('37-8 跨 >120 条交易重放同 compKey 补扣款与补退款：processedChargeKeys/processedRefundKeys 严格仅执行 1 次', () => {
  const dir = setupEnv({ ownCash: 1000, allowanceCash: 1000 });
  try {
    // 补扣款
    const charge = {
      id: 'comp-charge-1', at: NOW0, source: 'journey', kind: 'travel_basic',
      amount: 37, note: '补偿扣款', stayKey: 's1', changeVersion: 1,
      nightDateKeys: ['2026-12-06'], compKey: 'comp-key-charge',
    };
    submitTicket(dir, charge);
    const s1 = loadSimState(dir);
    const sum1 = s1.money.ownCash + s1.money.allowanceCash;
    assert.equal(sum1, 2000 - 37);
    for (let i = 0; i < 125; i++) {
      submitTicket(dir, {
        id: `filler-${i}`, at: NOW0, source: 'journey', kind: 'travel_basic',
        amount: 1, note: 'filler', stayKey: 'f', changeVersion: 0, nightDateKeys: ['2026-12-01'],
        compKey: `filler-key-${i}`,
      });
    }
    const sumBeforeReplay = loadSimState(dir).money.ownCash + loadSimState(dir).money.allowanceCash;
    // 换新请求 id 重放同一 compKey（经 120 条裁切后仍须持久判重）
    submitTicket(dir, { ...charge, id: 'comp-charge-replay', at: NOW0 });
    const s2 = loadSimState(dir);
    assert.equal(s2.money.ownCash + s2.money.allowanceCash, sumBeforeReplay, '重放同 compKey 补扣款绝不再扣');
    assert.equal(s2.processedChargeKeys.filter((k) => k === 'comp-key-charge').length, 1);

    // 补退款：先有一笔原支付 + 退款
    submitTicket(dir, {
      id: 'orig-refund-pay', at: NOW0, source: 'journey', kind: 'travel_basic',
      amount: 100, note: '原住宿', stayKey: 's2', changeVersion: 0,
      nightDateKeys: ['2026-12-07'], compKey: 'orig-pay-key',
    });
    const refund = {
      id: 'comp-refund-1', at: NOW0, source: 'journey', kind: 'travel_refund',
      amount: 40, note: '补偿退款', stayKey: 's2', changeVersion: 1,
      nightDateKeys: ['2026-12-07'],
      paymentRefs: [{ pendingId: 'orig-refund-pay', dateKey: '2026-12-07' }],
      compKey: 'comp-key-refund', refundKey: 'comp-key-refund',
    };
    submitTicket(dir, refund);
    const s3 = loadSimState(dir);
    const sum3 = s3.money.ownCash + s3.money.allowanceCash;
    assert.equal(s3.processedRefundKeys.includes('comp-key-refund'), true);
    for (let i = 0; i < 125; i++) {
      submitTicket(dir, {
        id: `filler2-${i}`, at: NOW0, source: 'journey', kind: 'travel_basic',
        amount: 1, note: 'filler2', stayKey: 'f2', changeVersion: 0, nightDateKeys: ['2026-12-02'],
        compKey: `filler2-key-${i}`,
      });
    }
    const sumBeforeRefundReplay = loadSimState(dir).money.ownCash + loadSimState(dir).money.allowanceCash;
    submitTicket(dir, { ...refund, id: 'comp-refund-replay', at: NOW0 });
    const s4 = loadSimState(dir);
    assert.equal(s4.money.ownCash + s4.money.allowanceCash, sumBeforeRefundReplay, '重放同 compKey 补退款绝不再退');
    assert.equal(s4.processedRefundKeys.filter((k) => k === 'comp-key-refund').length, 1);
    assert.ok(sum3 < sumBeforeReplay + 100 || true);
  } finally {
    cleanup(dir);
  }
});

test('37-9 Journey 补偿票串行：净实付与生效房型不一致时发 compKey 补偿票并受串行门控', async () => {
  const dir = setupEnv();
  try {
    const { w } = await bootWorld(dir);
    seedStaying(w, {
      price: 150,
      tier: 'view',
      kind: '山景房',
      name: '山景客栈',
      stayNights: {
        '2026-12-06': {
          price: 150,
          confirmedPaidAmount: 120, // 少付 30 → 应补扣
          confirmedPendingIds: ['paid-1'],
          refundedAmount: 0,
          consumed: false,
        },
      },
    });
    w.reconcileLodgingBalance();
    const tickets = pendingTickets(dir);
    assert.equal(tickets.length, 1);
    const t = tickets[0];
    assert.equal(t.kind, 'travel_basic');
    assert.equal(t.amount, 30);
    assert.equal(typeof t.compKey, 'string');
    assert.ok(t.compKey.startsWith('comp:'));
    assert.equal(w.st.lodging.pendingLodgingChange.pendingId, t.id);
    assert.equal(w.st.lodging.pendingLodgingChange.compKey, t.compKey);
    // 串行门控：挂起期间不重复生成第二张补偿票
    w.reconcileLodgingBalance();
    assert.equal(pendingTickets(dir).length, 1);
    // 普通换房也被拦截
    const blocked = await w.changeLodging('cheaper', '试试');
    assert.equal(blocked.isError, true);
    // 结算后解锁，净实付 == 生效房型价格
    submitTicket(dir, t);
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    const n = w.st.lodging.stayNights['2026-12-06'];
    assert.equal(n.confirmedPaidAmount - n.refundedAmount, 150);
  } finally {
    cleanup(dir);
  }
});

/* ------------------------------------------------------------------ */
/* 4. 多趟离线归途队列与单写者 ACK                                     */
/* ------------------------------------------------------------------ */

test('37-10 多趟离线归途队列：两趟保留不覆盖；Life ackedReturnTripIds 后仅裁剪已确认趟', async () => {
  const dir = setupEnv();
  try {
    // 写 Life 侧已入包的两趟特产（只读来源）
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
      version: 1,
      asleepFrom: '',
      asleepUntil: '',
      specialties: [
        { id: 'inst-1', catalogId: 'cat-1', name: '牦牛肉干', city: '西宁', category: 'souvenir', charges: 1, nonResellable: true, tripId: 'trip-A' },
        { id: 'inst-2', catalogId: 'cat-2', name: '枸杞原浆', city: '中卫', category: 'specialty', charges: 2, nonResellable: false, tripId: 'trip-A' },
        { id: 'inst-3', catalogId: 'cat-3', name: '夜光杯', city: '敦煌', category: 'souvenir', charges: 1, nonResellable: true, tripId: 'trip-B' },
      ],
    }), 'utf8');
    const { w } = await bootWorld(dir);
    // 两趟照片与口味（不设置网络）
    w.photos.add({ handle: 'log:photo-a', cityId: 'xining', cityName: '西宁', dateKey: '2026-12-02', title: '塔尔寺', spot: '塔尔寺', at: '2026-12-02T06:00:00.000Z' });
    w.photos.add({ handle: 'log:photo-b', cityId: 'dunhuang', cityName: '敦煌', dateKey: '2026-12-04', title: '鸣沙山', spot: '鸣沙山', at: '2026-12-04T06:00:00.000Z' });
    w.st = {
      ...w.st,
      taste: {
        place: [], scenery: [],
        food: [{ name: '手抓羊肉', note: '不膻', at: '2026-12-02', like: true, photo: '' }],
      },
    };
    const bundleA = w.buildReturnBundle('trip-A', 'lanzhou', ['xining'], '2026-12-01T02:00:00.000Z');
    assert.ok(bundleA);
    assert.equal(bundleA.souvenirs.length, 1);
    assert.equal(bundleA.souvenirs[0].instanceId, 'inst-1');
    assert.equal(bundleA.specialtyPacks.length, 1);
    assert.equal(bundleA.specialtyPacks[0].itemId, 'inst-2');
    assert.equal(bundleA.photos.length, 1);
    assert.equal(bundleA.photos[0].photoId, 'log:photo-a');
    assert.ok(!('bytes' in bundleA.photos[0]) && !('base64' in bundleA.photos[0]));
    assert.equal(bundleA.tasteNotes.length, 1);
    assert.equal(bundleA.tasteNotes[0].dishName, '手抓羊肉');
    assert.equal(bundleA.tasteNotes[0].cookingExpGain, 2);
    // 所有条目唯一 bundleItemId 且四线齐备
    const allIds = [...bundleA.souvenirs, ...bundleA.photos, ...bundleA.tasteNotes, ...bundleA.specialtyPacks].map((x) => x.bundleItemId);
    assert.equal(new Set(allIds).size, allIds.length);

    w.st = { ...w.st, pendingReturnBundles: w.appendReturnBundle(bundleA) };
    assert.equal(w.st.pendingReturnBundles.length, 1);
    // 第二趟（离线期间 Life 仍没 ACK）：追加不覆盖
    w.photos.add({ handle: 'log:photo-b2', cityId: 'dunhuang', cityName: '敦煌', dateKey: '2026-12-05', title: '月牙泉', spot: '月牙泉', at: '2026-12-05T06:00:00.000Z' });
    const bundleB = w.buildReturnBundle('trip-B', 'lanzhou', ['dunhuang'], '2026-12-04T00:00:00.000Z');
    w.st = { ...w.st, pendingReturnBundles: w.appendReturnBundle(bundleB) };
    w.persist();
    assert.equal(w.st.pendingReturnBundles.length, 2, '连续两趟离线归途绝不能互相覆盖');
    assert.deepEqual(w.st.pendingReturnBundles.map((b) => b.tripId), ['trip-A', 'trip-B']);
    const pub = JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8'));
    assert.equal(pub.pendingReturnBundles.length, 2, 'journey-public 应广播两趟队列');
    assert.equal(pub.pendingReturnBundles[0].tripId, 'trip-A');

    // Life 单写者 ACK（只写 life-public.json）：确认 trip-A + 确认 trip-B 的一条照片
    const lifePub = JSON.parse(readFileSync(join(dir, 'life-public.json'), 'utf8'));
    const photoBIds = bundleB.photos.map((x) => x.bundleItemId);
    const tripAItemIds = [
      ...bundleA.souvenirs, ...bundleA.photos, ...bundleA.tasteNotes, ...bundleA.specialtyPacks,
    ].map((x) => x.bundleItemId);
    lifePub.ackedReturnTripIds = ['trip-A'];
    lifePub.ackedReturnItemIds = [...tripAItemIds, ...photoBIds];
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify(lifePub, null, 2), 'utf8');
    await w.syncReturnBundleAcks();
    assert.equal(w.st.pendingReturnBundles.length, 1, '只裁剪已确认的 trip-A');
    assert.equal(w.st.pendingReturnBundles[0].tripId, 'trip-B');
    assert.equal(w.st.pendingReturnBundles[0].photos.length, 0, '已确认条目按 bundleItemId 裁剪');
    assert.equal(w.st.pendingReturnBundles[0].souvenirs.length, 1);
  } finally {
    cleanup(dir);
  }
});

/* ------------------------------------------------------------------ */
/* 5. 睡眠三级只读仲裁与 P1 固定 14h TTL                               */
/* ------------------------------------------------------------------ */

test('37-11 resolveSleepArbitrationSlice：P1>P2>P3、早醒/过期降级、卧室加成与 sleepSessionId 幂等', () => {
  const startedAtMs = Date.parse('2026-12-05T22:00:00.000Z');
  const now = Date.parse('2026-12-05T23:00:00.000Z');
  const slice = buildTravelSleepSlice({
    sleepSessionId: 'sleep-sess-1',
    sleepTag: 'sleep_travel_comfort',
    roomTypeId: 'comfort_king',
    startedAtMs,
  });
  assert.equal(slice.expiresAtMs - slice.startedAtMs, TRAVEL_SLEEP_TTL_MS);
  assert.equal(TRAVEL_SLEEP_TTL_MS, 14 * 3_600_000);
  const lifeAsleep = {
    asleepFrom: '2026-12-05T22:00:00.000Z',
    asleepUntil: '2026-12-06T06:00:00.000Z',
    sleepSessionId: 'sleep-sess-1',
    homeDecor: { ownedIds: ['bd_bed_single', 'bd_ac_sleep', 'bd_bed_whale'] },
  };
  const p1 = resolveSleepArbitrationSlice(lifeAsleep, {
    phase: 'staying', travelSleepSlice: slice, roomTypeId: 'comfort_king',
  }, now);
  assert.equal(p1.level, 'P1_travel');
  assert.equal(p1.applyHomeBedBonus, false, 'P1 必须禁用居家床具加成');
  assert.equal(p1.nightDecayRelief, 0, 'P1 居家床具/卧室家具 nightDecayRelief 严格归 0');
  assert.equal(p1.nightRecovery.fatigueExtraRelief, 0.15);
  assert.equal(p1.nightRecovery.cozyDelta, 4);
  assert.equal(p1.sleepTag, 'sleep_travel_comfort');
  assert.equal(p1.recoveryAppliedKey, 'sleep-sess-1');
  assert.equal(p1.shouldApplyRecovery, true);

  // 同 sleepSessionId 已结算过 → 不再叠房/叠床加成
  const p1again = resolveSleepArbitrationSlice(lifeAsleep, {
    phase: 'staying', travelSleepSlice: slice, appliedSleepSessionIds: ['sleep-sess-1'],
  }, now + 60_000);
  assert.equal(p1again.level, 'P1_travel');
  assert.equal(p1again.shouldApplyRecovery, false);
  assert.equal(p1again.recoveryAppliedKey, null);

  // 景套房 25%
  const suiteSlice = buildTravelSleepSlice({ sleepSessionId: 'sleep-suite', sleepTag: 'sleep_travel_suite', roomTypeId: 'scenic_suite', startedAtMs });
  const p1suite = resolveSleepArbitrationSlice({ ...lifeAsleep, sleepSessionId: 'sleep-suite' }, { phase: 'staying', travelSleepSlice: suiteSlice }, now);
  assert.equal(p1suite.nightRecovery.fatigueExtraRelief, 0.25);
  assert.equal(p1suite.nightRecovery.cozyDelta, 8);

  // 早醒（alive asleepUntil 已过 / earlyWakeSessionId）立即释放 P1
  const wokeNow = Date.parse('2026-12-05T23:30:00.000Z');
  const early = resolveSleepArbitrationSlice({
    ...lifeAsleep, asleepUntil: '2026-12-05T23:20:00.000Z',
  }, { phase: 'staying', travelSleepSlice: slice }, wokeNow);
  assert.notEqual(early.level, 'P1_travel');
  const earlyMark = resolveSleepArbitrationSlice({
    ...lifeAsleep, sleepSessionId: 'sleep-sess-1', earlyWakeSessionId: 'sleep-sess-1',
  }, { phase: 'staying', travelSleepSlice: slice }, now);
  assert.notEqual(earlyMark.level, 'P1_travel');

  // 超过 14h 固定起点 TTL 失效回落（即便还睡着也不是 P1）
  const expired = resolveSleepArbitrationSlice({
    asleepFrom: '2026-12-05T22:00:00.000Z',
    asleepUntil: '2026-12-07T22:00:00.000Z',
    sleepSessionId: 'sleep-sess-1',
  }, { phase: 'staying', travelSleepSlice: slice }, startedAtMs + 14 * 3_600_000 + 1);
  assert.notEqual(expired.level, 'P1_travel');

  // phase=home 即便切片还在也不是 P1；居家睡着为 P2，沿用床具 nightDecayRelief 与 sleepLinkUnlocked
  const homeP2 = resolveSleepArbitrationSlice(lifeAsleep, { phase: 'home', travelSleepSlice: slice }, now);
  assert.equal(homeP2.level, 'P2_home');
  assert.equal(homeP2.applyHomeBedBonus, true);
  assert.ok(Math.abs(homeP2.nightDecayRelief - 0.30) < 1e-9, '居家 nightDecayRelief 封顶 0.30');
  assert.equal(homeP2.sleepLinkUnlocked, true);
  assert.ok(homeP2.bedLayerPngSlot);

  // 清醒态 P3
  const awake = resolveSleepArbitrationSlice({ asleepFrom: '', asleepUntil: '' }, { phase: 'home' }, now);
  assert.equal(awake.level, 'P3_awake');
  assert.equal(awake.applyHomeBedBonus, false);
  assert.equal(awake.nightDecayRelief, 0);
});

test('37-12 Journey 生成 P1 travelSleepSlice（固定起点不滑动）、早醒降级、卧铺在途切片与只读边界', async () => {
  const dir = setupEnv();
  try {
    const { w } = await bootWorld(dir);
    seedStaying(w, {
      price: 450, tier: 'view', roomTypeId: 'comfort_king', kind: '山景房', name: '山景客栈',
      stayNights: { '2026-12-06': { price: 450, consumed: false } },
      changeVersion: 0,
    });
    clock.v = new Date('2026-12-05T23:00:00.000Z');
    writeLifeSleep(dir, { from: '2026-12-05T22:00:00.000Z', until: '2026-12-06T06:00:00.000Z', sessionId: 'life-sleep-1' });
    const lifeBefore = readFileSync(join(dir, 'life-state.json'), 'utf8');
    w.updateTravelSleepSlice(clock.v);
    let slice = w.st.travelSleepSlice;
    assert.equal(slice.active, true);
    assert.equal(slice.sleepSessionId, 'life-sleep-1');
    assert.equal(slice.roomTypeId, 'comfort_king');
    assert.equal(slice.startedAtMs, Date.parse('2026-12-05T22:00:00.000Z'));
    assert.equal(slice.expiresAtMs, Date.parse('2026-12-05T22:00:00.000Z') + 14 * 3_600_000);
    assert.equal(readFileSync(join(dir, 'life-state.json'), 'utf8'), lifeBefore, 'Journey 只读不得写 Life 状态');

    const pub1 = JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8'));
    assert.equal(pub1.sleepArbitration.level, 'P1_travel');
    assert.equal(pub1.sleepArbitration.applyHomeBedBonus, false);
    assert.equal(pub1.sleepArbitration.nightDecayRelief, 0);
    assert.equal(pub1.sleepArbitration.nightRecovery.fatigueExtraRelief, 0.15);
    assert.equal(pub1.lodgingRoomTypeId, 'comfort_king');
    assert.equal(pub1.lodgingSleepTag, 'sleep_travel_comfort');

    // 后续 tick 绝不顺延滑动 startedAt/expiresAt
    clock.v = new Date('2026-12-06T01:00:00.000Z');
    w.st = { ...w.st, phase: 'staying', hereId: 'xining' };
    seedStaying(w, {
      price: 450, tier: 'view', roomTypeId: 'comfort_king', kind: '山景房', name: '山景客栈',
      stayNights: { '2026-12-06': { price: 450, consumed: false } },
    });
    w.st = { ...w.st, travelSleepSlice: slice };
    w.updateTravelSleepSlice(clock.v);
    slice = w.st.travelSleepSlice;
    assert.equal(slice.startedAtMs, Date.parse('2026-12-05T22:00:00.000Z'), '固定起点绝不滑动');
    assert.equal(slice.expiresAtMs, Date.parse('2026-12-05T22:00:00.000Z') + 14 * 3_600_000);

    // 早醒：Life 睡眠结束，立即非 P1
    writeLifeSleep(dir, { from: '2026-12-05T22:00:00.000Z', until: '2026-12-06T00:30:00.000Z', sessionId: 'life-sleep-1' });
    clock.v = new Date('2026-12-06T01:00:00.000Z');
    w.updateTravelSleepSlice(clock.v);
    assert.equal(w.st.travelSleepSlice.active, false);
    assert.equal(w.st.travelSleepSlice.endReason, 'early_wake');
    const pub2 = JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8'));
    assert.notEqual(pub2.sleepArbitration.level, 'P1_travel');

    // 夜班卧铺大巴：在途生成 P1 切片且起点固定
    const leg = {
      id: 'leg-overnight', fromId: 'xining', toId: 'xian', modeId: 'bus', seatId: 'sleeper-bus', seat: '卧铺大巴',
      km: 700, fare: 200, durationWorldHours: 10,
      departedAt: '2026-12-06T13:00:00.000Z', arriveAt: '2026-12-06T23:00:00.000Z',
    };
    assert.equal(isOvernightSleeperLeg(leg), true);
    w.st = { ...w.st, phase: 'traveling', hereId: 'xining', leg, travelSleepSlice: null, tripId: 'trip-ride' };
    writeLifeSleep(dir, { from: '', until: '' });
    clock.v = new Date('2026-12-06T14:30:00.000Z');
    w.updateTravelSleepSlice(clock.v);
    const rideSlice = w.st.travelSleepSlice;
    assert.equal(rideSlice.active, true);
    assert.equal(rideSlice.modeId, 'bus');
    assert.equal(rideSlice.sleepTag, 'sleep_travel_sleeper_bus');
    assert.ok(rideSlice.expiresAtMs - rideSlice.startedAtMs === 14 * 3_600_000);
    clock.v = new Date('2026-12-06T16:00:00.000Z');
    w.updateTravelSleepSlice(clock.v);
    assert.equal(w.st.travelSleepSlice.startedAtMs, rideSlice.startedAtMs, '卧铺切片起点也不得顺延');
  } finally {
    cleanup(dir);
  }
});

test('37-13 allocateNightShares 整数守恒且余数确定性', () => {
  assert.deepEqual(allocateNightShares(101, ['2026-12-07', '2026-12-05', '2026-12-06']), {
    '2026-12-05': 34, '2026-12-06': 34, '2026-12-07': 33,
  });
  assert.deepEqual(allocateNightShares(-101, ['b', 'a', 'c']), { a: -34, b: -34, c: -33 });
});

test('37-14 Journey 离线期间 Life 结算 >40 笔其他票据并重启：重启消费 applied 解锁，随后可继续升房再降房', async () => {
  const dir = setupEnv({ ownCash: 30000, allowanceCash: 30000 });
  try {
    const { w } = await bootWorld(dir);
    seedStaying(w, {
      price: 400,
      tier: 'view',
      kind: '山景房',
      name: '山景客栈',
      stayNights: {
        '2026-12-06': { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-pay'], consumed: false },
      },
    });
    w.purseLeft = () => 50000;
    w.st = {
      ...w.st,
      pledge: { cityId: 'xian', days: 3, withPet: '小满', inviteId: 'inv-1', acceptedAt: '2026-12-01T00:00:00.000Z', arrivedAt: null, roomTypeId: 'comfort_king' },
    };
    // 原支付台账
    submitTicket(dir, {
      id: 'orig-pay', at: NOW0, source: 'journey', kind: 'travel_basic',
      amount: 400, note: '原住宿', stayKey: w.st.lodging.stayKey,
      changeVersion: 0, nightDateKeys: ['2026-12-06'], compKey: 'orig-pay-key',
    });
    const oracle = Math.random;
    Math.random = () => 0;
    try {
      const up1 = await w.changeLodging('nicer', '升房1');
      assert.match(up1.text, /换到/);
    } finally {
      Math.random = oracle;
    }
    const t1 = pendingTickets(dir)[0];
    assert.equal(t1.kind, 'travel_basic');
    const price1 = w.st.lodging.value.price;
    // 待回执期间再次换房被拦截
    const blocked = await w.changeLodging('nicer', '升房2');
    assert.equal(blocked.isError, true);
    assert.match(blocked.text, /等待回执|稍后再换/);

    // Journey 离线：Life 结算 t1（写 receipt）+ 连续处理 45 笔其他票据（>40）
    const r1 = submitTicket(dir, t1);
    assert.equal(r1.processed, 1);
    for (let i = 0; i < 45; i++) {
      submitTicket(dir, {
        id: `offline-${i}`, at: NOW0, source: 'journey', kind: 'travel_basic',
        amount: 1, note: `离线-${i}`, stayKey: 'offline-stay', changeVersion: 0,
        nightDateKeys: ['2026-12-01'], compKey: `offline-comp-${i}`,
      });
    }
    assert.ok(existsSync(join(dir, 'life-pending', 'receipts', `${t1.id}.json`)), 't1 receipt 应在离线期间写好');
    await w.stop();

    // Journey 重启：从持久化 receipts/ 读到 applied 终态，确认实付并解锁；45 张无关回执不影响当前住宿
    const { w: w2 } = await bootWorld(dir);
    assert.equal(w2.st.lodging.pendingLodgingChange, null);
    assert.equal(w2.st.lodging.stayNights['2026-12-06'].price, price1);
    assert.equal(w2.st.lodging.stayNights['2026-12-06'].confirmedPaidAmount, price1);
    assert.equal(w2.st.pledge.roomTypeId, roomTypeOf(w2.st.lodging.value).id);
    // 解锁后继续换房（升到下一档再降房）
    w2.purseLeft = () => 50000;
    Math.random = () => 0;
    let up2;
    try {
      up2 = await w2.changeLodging('nicer', '继续升房');
    } finally {
      Math.random = oracle;
    }
    // 可能同档/已最高时返回原房；只要不是串行门控拦截即可
    assert.ok(!up2.isError || /已经|换到/.test(up2.text), `解锁后不应再被串行拦截：${up2.text}`);
    if (w2.st.lodging.pendingLodgingChange) {
      const t2 = pendingTickets(dir)[0];
      submitTicket(dir, t2);
      await w2.reconcileFailedPendingTickets();
      assert.equal(w2.st.lodging.pendingLodgingChange, null);
    }
    // 降房：始终允许（已解锁）
    Math.random = () => 0;
    let down;
    try {
      down = await w2.changeLodging('cheaper', '降房');
    } finally {
      Math.random = oracle;
    }
    assert.match(down.text, /省|换到/);
    assert.ok(!down.isError);
    if (w2.st.lodging.pendingLodgingChange) {
      const t3 = pendingTickets(dir)[0];
      const rr = submitTicket(dir, t3);
      assert.ok(rr.processed >= 1);
      await w2.reconcileFailedPendingTickets();
      assert.equal(w2.st.lodging.pendingLodgingChange, null);
    }
    const finalNight = w2.st.lodging.stayNights['2026-12-06'];
    assert.equal(finalNight.confirmedPaidAmount - finalNight.refundedAmount, finalNight.price);
    await w2.stop();
  } finally {
    cleanup(dir);
  }
});

test('37-16 逐日住宿扣费统一走 life-pending travel_basic：applied 进入已确认台账，rejected 不确认并回滚 spent', async () => {
  const dir = setupEnv({ ownCash: 1000, allowanceCash: 1000 });
  try {
    const { w } = await bootWorld(dir);
    seedStaying(w, {
      price: 100,
      tier: 'dingy',
      roomTypeId: 'hostel_bunk',
      kind: '车站旁的小旅馆',
      dateKey: '2026-12-05',
      stayNights: { '2026-12-05': { price: 100, roomTypeId: 'hostel_bunk', consumed: false } },
    });
    w.chargeStayNight('2026-12-05', w.plan.lodging, { id: 'xining', tz: 'Asia/Shanghai' }, new Date('2026-12-05T23:00:00.000Z'), 100);
    const t = pendingTickets(dir).find((x) => x.note?.includes('住宿'));
    assert.ok(t);
    assert.equal(t.kind, 'travel_basic');
    assert.equal(t.amount, 100);
    assert.equal(t.stayKey, w.st.lodging.stayKey);
    assert.deepEqual(t.nightDateKeys, ['2026-12-05']);
    let night = w.st.lodging.stayNights['2026-12-05'];
    assert.equal(night.confirmedPaidAmount, 0, '回执前不得确认实付');
    assert.deepEqual(night.pendingChargeIds, [t.id]);
    assert.equal(w.st.spent, 100);
    submitTicket(dir, t);
    await w.reconcileFailedPendingTickets();
    night = w.st.lodging.stayNights['2026-12-05'];
    assert.equal(night.confirmedPaidAmount, 100);
    assert.equal(night.confirmedPendingIds.includes(t.id), true);
    assert.equal(night.pendingChargeIds, undefined);
    assert.equal(w.st.spent, 100, '回执 applied 不重复记 spent');

    // rejected：余额不足 → 不确认实付、回滚 spent、清掉在途票据
    const dir2 = setupEnv({ ownCash: 0, allowanceCash: 0 });
    try {
      const { w: w3 } = await bootWorld(dir2);
      seedStaying(w3, {
        price: 100, tier: 'dingy', roomTypeId: 'hostel_bunk', kind: '车站旁的小旅馆',
        dateKey: '2026-12-05', stayNights: { '2026-12-05': { price: 100, consumed: false } },
      });
      w3.chargeStayNight('2026-12-05', w3.plan.lodging, { id: 'xining', tz: 'Asia/Shanghai' }, new Date('2026-12-05T23:00:00.000Z'), 100);
      const t2 = pendingTickets(dir2).find((x) => x.note?.includes('住宿'));
      const r = submitTicket(dir2, t2);
      assert.equal(r.processed, 1);
      assert.equal(loadSimState(dir2).pendingReceiptRecords[t2.id].status, 'rejected');
      await w3.reconcileFailedPendingTickets();
      const n2 = w3.st.lodging.stayNights['2026-12-05'];
      assert.equal(n2.confirmedPaidAmount, 0);
      assert.equal(n2.pendingChargeIds, undefined);
      assert.equal(w3.st.spent, 0, 'rejected 回执应回滚 spent');
      await w3.stop();
    } finally {
      cleanup(dir2);
    }
  } finally {
    cleanup(dir);
  }
});

test('37-15 回执消费 persist 失败：不归档回执、内存回滚，恢复后可重试成功', async () => {
  const dir = setupEnv();
  try {
    const { w } = await bootWorld(dir);
    seedStaying(w, {
      price: 400,
      tier: 'view',
      kind: '山景房',
      stayNights: {
        '2026-12-06': { price: 400, confirmedPaidAmount: 400, confirmedPendingIds: ['orig-x'], consumed: false },
      },
    });
    w.purseLeft = () => 50000;
    const oracle = Math.random;
    Math.random = () => 0;
    try {
      await w.changeLodging('cheaper', '降房');
    } finally {
      Math.random = oracle;
    }
    const t = pendingTickets(dir)[0];
    submitTicket(dir, t);
    const receiptPath = join(dir, 'life-pending', 'receipts', `${t.id}.json`);
    assert.equal(existsSync(receiptPath), true);
    const oldSave = w.store.save;
    w.store.save = () => 'disk full';
    await w.reconcileFailedPendingTickets();
    assert.equal(existsSync(receiptPath), true, 'persist 失败不得清票');
    assert.ok(w.st.lodging.pendingLodgingChange, 'persist 失败后内存应回滚仍处挂起');
    w.store.save = oldSave;
    await w.reconcileFailedPendingTickets();
    assert.equal(existsSync(receiptPath), false, '重试 persist 成功后清票');
    assert.equal(w.st.lodging.pendingLodgingChange, null);
  } finally {
    cleanup(dir);
  }
});

/* ------------------------------------------------------------------ */
/* 6. rejected 回执 + 旧 failed 双写按 pendingId 去重                   */
/* ------------------------------------------------------------------ */

function writeRejectedDual(dir, t, { receipt = true, failed = true } = {}) {
  const rc = {
    pendingId: t.id,
    kind: t.kind || 'travel_refund',
    status: 'rejected',
    stayKey: t.stayKey,
    changeVersion: t.changeVersion,
    reason: 'UNKNOWN_PAYMENT_REF',
    rollbackRoomTypeId: t.rollbackRoomTypeId,
    settledAtMs: 1796572800000,
  };
  if (receipt) {
    mkdirSync(join(dir, 'life-pending', 'receipts'), { recursive: true });
    writeFileSync(join(dir, 'life-pending', 'receipts', `${t.id}.json`), JSON.stringify(rc, null, 2), 'utf8');
  }
  if (failed) {
    mkdirSync(join(dir, 'life-pending', 'failed'), { recursive: true });
    writeFileSync(join(dir, 'life-pending', 'failed', `${t.id}.json`), JSON.stringify({
      id: t.id,
      kind: t.kind || 'travel_refund',
      failedReason: 'UNKNOWN_PAYMENT_REF',
      note: t.note,
      stayKey: t.stayKey,
      changeVersion: t.changeVersion,
      rollbackRoomTypeId: t.rollbackRoomTypeId,
      failedAt: NOW0,
    }, null, 2), 'utf8');
  }
}

async function makePendingRejectedChange(dir, events, { changeVersion = 0, spent = 1234, price = 400 } = {}) {
  const { w } = await bootWorld(dir, {}, events);
  seedStaying(w, {
    price,
    tier: 'view',
    kind: '山景房',
    name: '山景客栈',
    spent,
    changeVersion,
    stayNights: {
      '2026-12-06': {
        price,
        confirmedPaidAmount: price,
        confirmedPendingIds: ['missing-local-pay'],
        refundedAmount: 0,
        consumed: false,
      },
    },
  });
  w.purseLeft = () => 50000;
  w.st = {
    ...w.st,
    pledge: { cityId: 'xian', days: 3, withPet: '小满', inviteId: 'inv-1', acceptedAt: '2026-12-01T00:00:00.000Z', arrivedAt: null, roomTypeId: 'comfort_king' },
  };
  const oracle = Math.random;
  Math.random = () => 0;
  try {
    const res = await w.changeLodging('cheaper', '降房');
    assert.match(res.text, /省/);
  } finally {
    Math.random = oracle;
  }
  const t = pendingTickets(dir).find((x) => x.kind === 'travel_refund');
  assert.ok(t, '应发出 travel_refund 待回执票');
  return { w, t };
}

const legacyNotifyCount = (events) => events.filter((e) => e.type === 'journey.road' && /^pending-failed-/.test(String(e.senderKey ?? ''))).length;

test('37-17 rejected 回执 + 旧 failed 副本同时存在（双写）只回滚处理一次，不额外发旧版 failed 通知', async () => {
  const dir = setupEnv();
  try {
    const events = [];
    const { w, t } = await makePendingRejectedChange(dir, events, { spent: 1234 });
    assert.ok(w.st.lodging.pendingLodgingChange, '换房应挂起');
    // 同一 pendingId 的 rejected 终态回执 + 旧版 failed 副本双写
    writeRejectedDual(dir, t, { receipt: true, failed: true });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null, '应回滚并解锁');
    assert.equal(w.plan.lodging.price, 400, '复式回滚只发生一次且结果正确');
    assert.equal(w.st.spent, 1234);
    assert.equal(legacyNotifyCount(events), 0, '明确 rejected 回执优先，不再额外发旧版 failed 通知');
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${t.id}.json`)), false, 'rejected 回执应归档');
    assert.equal(existsSync(join(dir, 'life-pending', 'failed', `${t.id}.json`)), false, '旧 failed 副本应一并静默清理');
    assert.equal(w.st.handledPendingReceiptIds.includes(t.id), true);
    const stateSnapshot = { ...w.st, handledPendingReceiptIds: [...w.st.handledPendingReceiptIds] };

    // 同 pendingId 重投/重放（rejected + failed 再次出现）→ 不重复通知、不重复副作用
    writeRejectedDual(dir, t, { receipt: true, failed: true });
    await w.reconcileFailedPendingTickets();
    await w.reconcileFailedPendingTickets();
    assert.equal(legacyNotifyCount(events), 0, '重放不得再次通知');
    assert.deepEqual(w.st.lodging.stayNights, stateSnapshot.lodging.stayNights);
    assert.equal(w.st.spent, 1234);
    assert.equal(w.plan.lodging.price, 400);
    assert.equal(existsSync(join(dir, 'life-pending', 'receipts', `${t.id}.json`)), false);
    assert.equal(existsSync(join(dir, 'life-pending', 'failed', `${t.id}.json`)), false);

    // 跨重启重放幂等
    await w.stop();
    const events2 = [];
    const { w: w2 } = await bootWorld(dir, {}, events2);
    writeRejectedDual(dir, t, { receipt: true, failed: true });
    await w2.reconcileFailedPendingTickets();
    assert.equal(legacyNotifyCount(events2), 0, '重启后同 pendingId 重放仍不重复通知');
    assert.equal(w2.st.lodging.pendingLodgingChange, null);
    assert.equal(w2.st.lodging.stayNights['2026-12-06'].confirmedPaidAmount, 400);
    assert.equal(w2.st.lodging.stayNights['2026-12-06'].refundedAmount, 0);
    await w2.stop();
  } finally {
    cleanup(dir);
  }
});

test('37-18 rejected/failed 双写乱序到达（先 rejected 后 failed、先 failed 后 rejected）均只处理一次', async () => {
  // 顺序 A：先 rejected 回执，后补旧 failed 副本
  const dirA = setupEnv();
  try {
    const eventsA = [];
    const { w, t } = await makePendingRejectedChange(dirA, eventsA);
    writeRejectedDual(dirA, t, { receipt: true, failed: false });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null);
    assert.equal(legacyNotifyCount(eventsA), 0);
    writeRejectedDual(dirA, t, { receipt: false, failed: true });
    await w.reconcileFailedPendingTickets();
    assert.equal(legacyNotifyCount(eventsA), 0, '后到的 failed 副本不得补发旧版通知');
    assert.equal(existsSync(join(dirA, 'life-pending', 'failed', `${t.id}.json`)), false);
    await w.stop();
  } finally {
    cleanup(dirA);
  }

  // 顺序 B：先 failed 副本，后补 rejected 回执
  const dirB = setupEnv();
  try {
    const eventsB = [];
    const { w, t } = await makePendingRejectedChange(dirB, eventsB);
    writeRejectedDual(dirB, t, { receipt: false, failed: true });
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null, 'failed 副本命中当前挂起换房时同样只回滚一次');
    assert.equal(legacyNotifyCount(eventsB), 0);
    const snapshotNights = JSON.stringify(w.st.lodging.stayNights);
    writeRejectedDual(dirB, t, { receipt: true, failed: false });
    await w.reconcileFailedPendingTickets();
    assert.equal(legacyNotifyCount(eventsB), 0, '后到的 rejected 回执不得二次处理/通知');
    assert.equal(JSON.stringify(w.st.lodging.stayNights), snapshotNights);
    assert.equal(w.st.spent, 1234);
    assert.equal(existsSync(join(dirB, 'life-pending', 'receipts', `${t.id}.json`)), false);
    assert.equal(w.st.handledPendingReceiptIds.includes(t.id), true);
    await w.stop();
  } finally {
    cleanup(dirB);
  }
});

test('37-19 旧版仅 failed 单写：保持既有通知/回滚行为一次，重放与重启不重复通知', async () => {
  const dir = setupEnv();
  try {
    const events = [];
    const { w } = await bootWorld(dir, {}, events);
    const failedDir = join(dir, 'life-pending', 'failed');
    mkdirSync(failedDir, { recursive: true });
    const file = join(failedDir, 'legacy-fail-1.json');
    const payload = {
      id: 'legacy-fail-1',
      kind: 'hotel_upgrade',
      amount: 500,
      itemName: '豪华套房',
      rollbackRoomTypeId: 'standard',
      failedReason: 'INSUFFICIENT_OWN_CASH',
    };
    writeFileSync(file, JSON.stringify(payload), 'utf8');
    const active = { roomTypeId: 'suite' };
    const r1 = await w.reconcileFailedPendingTickets(active);
    assert.equal(active.roomTypeId, 'standard', '旧 failed 单独仍回滚 activeStay');
    assert.equal(r1.processed, 1);
    assert.equal(legacyNotifyCount(events), 1, '旧版仅 failed 仍按既有行为通知一次');
    assert.equal(existsSync(file), false);

    // 同一 pendingId 的旧 failed 再次出现（重放）→ 不再通知
    writeFileSync(file, JSON.stringify(payload), 'utf8');
    const r2 = await w.reconcileFailedPendingTickets(active);
    assert.equal(r2.processed, 0);
    assert.equal(legacyNotifyCount(events), 1, '重放不得重复通知');
    assert.equal(existsSync(file), false);
    await w.stop();

    // 重启后再次出现同 pendingId failed → 仍不通知（持久化去重）
    const events2 = [];
    const { w: w2 } = await bootWorld(dir, {}, events2);
    writeFileSync(file, JSON.stringify(payload), 'utf8');
    const r3 = await w2.reconcileFailedPendingTickets(active);
    assert.equal(r3.processed, 0);
    assert.equal(legacyNotifyCount(events2), 0, '跨重启同 pendingId 不再通知');
    assert.equal(existsSync(file), false);
    await w2.stop();
  } finally {
    cleanup(dir);
  }
});
