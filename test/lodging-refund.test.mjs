import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { JourneyWorld } from '../src/world.ts';
import { rerollLodging, withHotel, roomTypeForTier } from '../src/plan/lodging.ts';
import { cityById } from '../src/geo/cities.ts';

function cleanupDir(dir) {
  rmSync(dir, { recursive: true, force: true });
}

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => e,
    pushDeferred: () => {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

function writeLifePublic(dir, cash) {
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify({ money: { cash } }), 'utf8');
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 1,
    updatedAt: new Date('2026-12-05T00:21:00+08:00').toISOString(),
    ledger: { cash, travelAllowance: cash },
  }), 'utf8');
}

function seedStayingXining(w, curHotelPrice = 125) {
  const xining = cityById('xining');
  w.st = { ...w.st, phase: 'staying', hereId: 'xining', stayStartedAt: '2026-12-04T15:53:14.132Z', spent: 2892 };
  w.plan = {
    cityId: 'xining',
    dateKey: '2026-12-05',
    sunriseHour: 8.2,
    sunsetHour: 18.0,
    lodging: { tier: 'budget', kind: '老式招待所', price: curHotelPrice, feel: '木头门' },
    beats: [{ at: 22.0, kind: 'hotel', what: '回老式招待所' }],
  };
  return xining;
}

test('1. withHotel 西宁实价防二次暴涨 + rerollLodging(nicer) 遵守 weight 权重', () => {
  const baseSuite = { tier: 'luxury', kind: '行政套房', price: 1350, feel: '' };
  const baseFive = { tier: 'luxury', kind: '五星级酒店', price: 600, feel: '' };
  const pois = [
    { name: '青海银龙酒店', cost: 379.44, tier: 'luxury', address: '东大街' },
    { name: '便宜样本店', cost: 90, tier: 'budget', address: '西大街' },
  ];
  const suiteOut = withHotel(baseSuite, pois, () => 0, 1, false);
  const fiveOut = withHotel(baseFive, pois, () => 0, 1, false);
  assert.ok(suiteOut.price <= 1350, `行政套房不应再被放大成 2300，实际 ${suiteOut.price}`);
  assert.ok(fiveOut.price <= 835, `西宁五星实价 379 不应超出实价护栏，实际 ${fiveOut.price}`);

  // 海外（abroad=true）仍允许最高 2.5x 上限，不被国内 1.5x 误收紧（rnd=0.99 命中最高价真店 2200）
  const abroadPois = [
    { name: 'Tokyo Palace Hotel', cost: 2200, tier: 'luxury', address: 'Chiyoda' },
    { name: 'Tokyo Mid Luxury', cost: 900, tier: 'luxury', address: 'Shinjuku' },
    { name: 'Tokyo Cheap Luxury', cost: 800, tier: 'luxury', address: 'Shibuya' },
  ];
  const abroadOut = withHotel(baseFive, abroadPois, () => 0.99, 1, true);
  assert.ok(abroadOut.price > baseFive.price * 1.5 && abroadOut.price <= baseFive.price * 2.5,
    `海外高于中位酒店应允许上浮至 1.5x~2.5x，实际 ${abroadOut.price}`);

  // rerollLodging('nicer') 验证权重生效：rnd < 4/8 = 0.5 应选到 weight=4 的五星级酒店
  const cur = { tier: 'budget', kind: '老式招待所', price: 125, feel: '' };
  const pickWeighted = rerollLodging(cur, () => 0.35, false, 1, 'nicer', true, false);
  assert.equal(pickWeighted.kind, '五星级酒店');
});

test('2. payFromLife 余额不足时换贵房绝不透支清零', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-lodging-cap-'));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({}), { status: 200 });
  try {
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, moneyEnabled: true, payFromLife: true, amapKey: '', sightUrl: '', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-12-05T00:21:30+08:00'),
    });
    await w.start(makeHost());
    writeLifePublic(dir, 100);
    seedStayingXining(w, 200);

    const origRnd = Math.random;
    Math.random = () => 0.99; // 原本会抽高价房
    let res;
    try {
      res = await w.changeLodging('nicer', '想住好点');
    } finally {
      Math.random = origRnd;
    }
    assert.match(res.text, /不够|先住/);
    assert.equal(w.plan.lodging.price, 200, '余额不足时房型不应变动');
    assert.equal(w.st.spent, 2892, '余额不足时不许扣 spent');
    const spendDir = join(dir, 'life-spend');
    const files = existsSync(spendDir) ? readdirSync(spendDir).filter((f) => f.endsWith('.json')) : [];
    assert.equal(files.length, 0, '余额不足时不许递出扣款条子');
    await w.stop();
  } finally {
    globalThis.fetch = origFetch;
    cleanupDir(dir);
  }
});

test('3. 换房差价统一走 life-pending：已付未住补差/退差契约 + 串行门控 + applied 解锁', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-lodging-refund-'));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({}), { status: 200 });
  try {
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, moneyEnabled: true, payFromLife: true, amapKey: '', sightUrl: '', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-12-05T00:21:30+08:00'),
    });
    await w.start(makeHost());
    writeLifePublic(dir, 50000);
    seedStayingXining(w, 125);
    const dk = w.plan.dateKey;
    const stayKey = `xining|${w.st.stayStartedAt ?? 'x'}`;
    const rt = roomTypeForTier(w.plan.lodging.tier).id;
    w.st = {
      ...w.st,
      lodging: {
        cityId: 'xining',
        stayKey,
        changeVersion: 0,
        stayNights: {
          [dk]: { roomTypeId: rt, price: 125, confirmedPaidAmount: 125, confirmedPendingIds: ['day-orig'], refundedAmount: 0, pendingDelta: null, consumed: false },
        },
        pendingLodgingChange: null,
        value: { tier: w.plan.lodging.tier, price: 125, roomTypeId: rt, priceQuality: 'unverified', kind: w.plan.lodging.kind, feel: w.plan.lodging.feel, ...(w.plan.lodging.name ? { name: w.plan.lodging.name } : {}) },
      },
    };
    w.plan.lodging = { ...w.plan.lodging, roomTypeId: rt, priceQuality: 'unverified' };

    const origRnd = Math.random;
    Math.random = () => 0;
    let upRes;
    try {
      upRes = await w.changeLodging('nicer', '洗个热水澡');
    } finally {
      Math.random = origRnd;
    }
    assert.match(upRes.text, /换到/);
    assert.ok(w.plan.lodging.price > 125);
    const upPrice = w.plan.lodging.price;
    const upDiff = upPrice - 125;
    const pendingDir = join(dir, 'life-pending');
    const upTickets = readdirSync(pendingDir).filter((f) => f.endsWith('.json'));
    assert.equal(upTickets.length, 1, '已付未住单次换房只发 1 笔 life-pending 票');
    const upTicket = JSON.parse(readFileSync(join(pendingDir, upTickets[0]), 'utf8'));
    assert.equal(upTicket.kind, 'travel_basic');
    assert.equal(upTicket.amount, upDiff);
    assert.equal(upTicket.stayKey, stayKey);
    assert.equal(upTicket.changeVersion, 1);
    assert.deepEqual(upTicket.nightDateKeys, [dk]);
    assert.ok(upTicket.rollbackSnapshot, '补差票须带 rollbackSnapshot');

    // 挂起未回执期间串行拦截第二次换房
    const blocked = await w.changeLodging('cheaper', '还是省点钱');
    assert.equal(blocked.isError, true);
    assert.match(blocked.text, /等待回执|稍后再换/);

    // 模拟 Life applied 终态回执，Journey 先 persist 再消费解锁
    mkdirSync(join(pendingDir, 'receipts'), { recursive: true });
    writeFileSync(join(pendingDir, 'receipts', `${upTicket.id}.json`), JSON.stringify({
      pendingId: upTicket.id,
      kind: 'travel_basic',
      status: 'applied',
      stayKey,
      changeVersion: 1,
      nightDateKeys: [dk],
      nightShares: { [dk]: { ownPaid: upDiff, allowancePaid: 0 } },
      ownPaid: upDiff,
      settledAtMs: Date.now(),
    }), 'utf8');
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.pendingLodgingChange, null, 'applied 后解锁');
    assert.equal(w.st.lodging.stayNights[dk].confirmedPaidAmount, upPrice);
    assert.equal(w.st.lodging.stayNights[dk].confirmedPendingIds.includes(upTicket.id), true);

    // 解锁后再降房：统一走 travel_refund，携带逐夜 paymentRefs/refundKey/changeVersion
    Math.random = () => 0;
    let downRes;
    try {
      downRes = await w.changeLodging('cheaper', '还是省点钱');
    } finally {
      Math.random = origRnd;
    }
    assert.match(downRes.text, /省/);
    const downTickets = readdirSync(pendingDir).filter((f) => f.endsWith('.json') && f !== upTickets[0]);
    const allTickets = readdirSync(pendingDir).filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(pendingDir, f), 'utf8')))
      .filter((t) => t.kind === 'travel_refund');
    assert.equal(allTickets.length, 1, '已付夜降房应发 1 笔 travel_refund');
    const refTicket = allTickets[0];
    assert.ok(refTicket.amount > 0);
    assert.match(refTicket.note, /退差价|住宿|换酒店/);
    assert.equal(refTicket.stayKey, stayKey);
    assert.equal(refTicket.changeVersion, 2);
    assert.deepEqual(refTicket.nightDateKeys, [dk]);
    assert.ok(refTicket.refundKey);
    assert.ok(refTicket.paymentRefs.some((r) => r.pendingId === upTicket.id && r.dateKey === dk));
    assert.ok(downTickets.length >= 0);
    await w.stop();
  } finally {
    globalThis.fetch = origFetch;
    cleanupDir(dir);
  }
});

test('4. 跨日/重启：已确认逐夜退差按夜持久化，不误吃昨夜已消费记录', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-lodging-crossday-'));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({}), { status: 200 });
  try {
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, moneyEnabled: true, payFromLife: true, amapKey: '', sightUrl: '', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-12-05T10:00:00+08:00'),
    });
    await w.start(makeHost());
    writeLifePublic(dir, 50000);
    seedStayingXining(w, 600);
    const today = w.plan.dateKey;
    const prevDay = '2026-12-04';
    const stayKey = `xining|${w.st.stayStartedAt ?? 'x'}`;
    const rt = roomTypeForTier(w.plan.lodging.tier).id;
    w.st = {
      ...w.st,
      lodging: {
        cityId: 'xining',
        stayKey,
        changeVersion: 0,
        stayNights: {
          [prevDay]: { roomTypeId: 'scenic_suite', price: 600, confirmedPaidAmount: 600, confirmedPendingIds: ['y-day'], refundedAmount: 0, pendingDelta: null, consumed: true },
          [today]: { roomTypeId: 'scenic_suite', price: 600, confirmedPaidAmount: 600, confirmedPendingIds: ['today-orig'], refundedAmount: 0, pendingDelta: null, consumed: false },
        },
        pendingLodgingChange: null,
        value: { tier: 'luxury', price: 600, roomTypeId: 'scenic_suite', priceQuality: 'unverified', kind: '五星级酒店', feel: '厚地毯', ...(w.plan.lodging.name ? { name: w.plan.lodging.name } : {}) },
      },
    };
    w.plan.lodging = { ...w.plan.lodging, tier: 'luxury', roomTypeId: 'scenic_suite', priceQuality: 'unverified', kind: '五星级酒店', price: 600, feel: '厚地毯' };

    const origRnd = Math.random;
    Math.random = () => 0;
    try {
      const downRes = await w.changeLodging('cheaper', '今晚想省点');
      assert.match(downRes.text, /省/);
    } finally {
      Math.random = origRnd;
    }
    const newPrice = w.plan.lodging.price;
    const pendingDir = join(dir, 'life-pending');
    const tickets = readdirSync(pendingDir).filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(pendingDir, f), 'utf8')));
    const refTicket = tickets.find((t) => t.kind === 'travel_refund');
    assert.ok(refTicket && refTicket.amount === 600 - newPrice);
    assert.deepEqual(refTicket.nightDateKeys, [today], '只对已确认未消费的今日夜退差');
    assert.deepEqual(refTicket.paymentRefs, [{ pendingId: 'today-orig', dateKey: today }]);
    assert.equal(refTicket.stayKey, stayKey);
    assert.equal(refTicket.changeVersion, 1);
    assert.ok(refTicket.refundKey);
    assert.ok(!refTicket.paymentRefs.some((r) => r.pendingId === 'y-day'));

    // applied 回执消费后重启：消费夜记录（含 refundedAmount/pending 清零）持久化
    mkdirSync(join(pendingDir, 'receipts'), { recursive: true });
    writeFileSync(join(pendingDir, 'receipts', `${refTicket.id}.json`), JSON.stringify({
      pendingId: refTicket.id,
      kind: 'travel_refund',
      status: 'applied',
      stayKey,
      changeVersion: 1,
      nightDateKeys: [today],
      nightShares: { [today]: { ownBack: refTicket.amount, allowBack: 0 } },
      ownBack: refTicket.amount,
      settledAtMs: Date.now(),
    }), 'utf8');
    await w.reconcileFailedPendingTickets();
    assert.equal(w.st.lodging.stayNights[today].refundedAmount, 600 - newPrice);
    assert.equal(w.st.lodging.stayNights[prevDay].refundedAmount, 0, '昨夜已消费记录不被误改');
    assert.equal(w.st.lodging.stayNights[prevDay].confirmedPaidAmount, 600);
    await w.stop();

    const w2 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, moneyEnabled: true, payFromLife: true, amapKey: '', sightUrl: '', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-12-05T11:00:00+08:00'),
    });
    await w2.start(makeHost());
    assert.equal(w2.st.lodging.value.price, newPrice);
    assert.equal(w2.st.lodging.stayNights[today].refundedAmount, 600 - newPrice);
    assert.equal(w2.st.lodging.stayNights[today].confirmedPendingIds.includes('today-orig'), true);
    assert.equal(w2.st.lodging.pendingLodgingChange ?? null, null);
    await w2.stop();
  } finally {
    globalThis.fetch = origFetch;
    cleanupDir(dir);
  }
});
