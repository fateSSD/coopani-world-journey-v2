import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { JourneyWorld } from '../src/world.ts';
import { rerollLodging, withHotel } from '../src/plan/lodging.ts';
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

test('3. 先换贵房后换便宜房：未结算撤条子 + 带明晰备注；已结算发 kind=refund 退差价条子', async () => {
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
    writeLifePublic(dir, 5000);
    seedStayingXining(w, 125);

    const origRnd = Math.random;
    Math.random = () => 0;
    try {
      const upRes = await w.changeLodging('nicer', '洗个热水澡');
      assert.match(upRes.text, /换到/);
      assert.ok(w.plan.lodging.price > 125);
      const upDiff = w.plan.lodging.price - 125;

      const spendDir = join(dir, 'life-spend');
      const afterUpFiles = readdirSync(spendDir).filter((f) => f.endsWith('.json'));
      assert.equal(afterUpFiles.length, 1);
      const upTicket = JSON.parse(readFileSync(join(spendDir, afterUpFiles[0]), 'utf8'));
      assert.equal(upTicket.amount, upDiff);
      assert.match(upTicket.note, /换酒店差价/);

      // A) 尚未被 life 结算前立刻换回便宜房：直接撤回或冲减原条子
      const downRes = await w.changeLodging('cheaper', '还是省点钱');
      assert.match(downRes.text, /省/);
      const downFiles = readdirSync(spendDir).filter((f) => f.endsWith('.json'));
      const netDelta = w.plan.lodging.price - 125;
      if (netDelta <= 0) {
        // 原条子被彻底撤销，且若有净省则追加少量退差价
        const refundOnly = downFiles.map((f) => JSON.parse(readFileSync(join(spendDir, f), 'utf8')));
        assert.ok(refundOnly.every((t) => t.kind === 'refund'), '多余差价走 refund，原正扣条子已撤销');
      } else {
        const remTicket = JSON.parse(readFileSync(join(spendDir, downFiles[0]), 'utf8'));
        assert.equal(remTicket.amount, netDelta, '未结条子应精确冲减到净差价');
      }

      // 清理并模拟：先把条子标成已结算，再换便宜房 -> 必须写入 kind='refund' 退款条子
      for (const f of readdirSync(spendDir)) rmSync(join(spendDir, f));
      w.plan.lodging = { tier: 'luxury', kind: '五星级酒店', price: 600, feel: '' };
      writeFileSync(join(spendDir, 'sp-already.json'), JSON.stringify({ id: 'sp-already', dateKey: '2026-12-05', at: new Date().toISOString(), amount: 475, note: '换酒店差价（五星级酒店）' }), 'utf8');
      writeFileSync(join(dir, 'life-spend-settled.json'), JSON.stringify({ v: 1, at: new Date().toISOString(), settled: [{ id: 'sp-already', status: 'applied' }] }), 'utf8');

      const downAfterSettle = await w.changeLodging('cheaper', '换实惠的');
      assert.match(downAfterSettle.text, /省/);
      const filesAfter = readdirSync(spendDir).filter((f) => f.endsWith('.json'));
      const tickets = filesAfter.map((f) => JSON.parse(readFileSync(join(spendDir, f), 'utf8')));
      const refTicket = tickets.find((t) => t.kind === 'refund');
      assert.ok(refTicket && refTicket.amount > 0, '已结算换贵房后退回便宜房必须生成 kind=refund 退款条子');
      assert.match(refTicket.note, /换酒店退差价/);
      assert.equal(refTicket.dateKey, '2026-12-05');
      assert.equal(refTicket.ref, 'sp-already');
    } finally {
      Math.random = origRnd;
    }

    await w.stop();
  } finally {
    globalThis.fetch = origFetch;
    cleanupDir(dir);
  }
});

test('4. 跨日换房退差价不误吃昨夜未结算换房条子，同日 refund 附带 dateKey 与 ref', async () => {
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
    writeLifePublic(dir, 5000);
    seedStayingXining(w, 600);
    w.plan.lodging = { tier: 'luxury', kind: '五星级酒店', price: 600, feel: '' };

    const spendDir = join(dir, 'life-spend');
    mkdirSync(spendDir, { recursive: true });
    const yestPath = join(spendDir, 'sp-yesterday.json');
    writeFileSync(yestPath, JSON.stringify({
      id: 'sp-yesterday',
      at: '2026-12-04T23:30:00+08:00',
      dateKey: '2026-12-04',
      amount: 475,
      note: '换酒店差价（五星级酒店）',
    }), 'utf8');

    const origRnd = Math.random;
    Math.random = () => 0;
    try {
      const downRes = await w.changeLodging('cheaper', '今晚想省点');
      assert.match(downRes.text, /省/);
    } finally {
      Math.random = origRnd;
    }

    // 昨日条子不得被今日降级删除或冲减
    assert.ok(existsSync(yestPath), '昨日未结算条子必须保留');
    const yestAfter = JSON.parse(readFileSync(yestPath, 'utf8'));
    assert.equal(yestAfter.amount, 475);

    // 今日应独立生成带今日 dateKey 的 refund 条子
    const tickets = readdirSync(spendDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(spendDir, f), 'utf8')));
    const refTicket = tickets.find((t) => t.kind === 'refund');
    assert.ok(refTicket && refTicket.amount > 0);
    assert.equal(refTicket.dateKey, '2026-12-05');

    // 验证 lastLodgingSpend 持久化到 state.json 后，重启实例仍可关联同日 ref
    for (const f of readdirSync(spendDir)) rmSync(join(spendDir, f));
    w.plan.lodging = { tier: 'budget', kind: '老式招待所', price: 125, feel: '' };
    const origRnd2 = Math.random;
    Math.random = () => 0;
    try {
      await w.changeLodging('nicer', '换高档试试');
    } finally {
      Math.random = origRnd2;
    }
    const savedSpendId = w.st.lastLodgingSpend?.id;
    assert.ok(savedSpendId, '升房后 lastLodgingSpend.id 必须写入 state');
    await w.stop();

    // 模拟已结算并删除原文件后重建实例（Core 重启）
    for (const f of readdirSync(spendDir)) rmSync(join(spendDir, f));
    writeFileSync(join(dir, 'life-spend-settled.json'), JSON.stringify({
      v: 1,
      at: new Date().toISOString(),
      settled: [{ id: savedSpendId, status: 'applied' }],
    }), 'utf8');

    const w2 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, moneyEnabled: true, payFromLife: true, amapKey: '', sightUrl: '', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-12-05T11:00:00+08:00'),
    });
    await w2.start(makeHost());
    assert.equal(w2.st.lastLodgingSpend?.id, savedSpendId, '重启后必须从 state.json 恢复 lastLodgingSpend');
    w2.plan.lodging = { tier: 'luxury', kind: '五星级酒店', price: 600, feel: '' };
    const origRnd3 = Math.random;
    Math.random = () => 0;
    try {
      await w2.changeLodging('cheaper', '重启后再降级');
    } finally {
      Math.random = origRnd3;
    }
    const ticketsAfterRestart = readdirSync(spendDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => JSON.parse(readFileSync(join(spendDir, f), 'utf8')));
    const refAfterRestart = ticketsAfterRestart.find((t) => t.kind === 'refund');
    assert.equal(refAfterRestart?.ref, savedSpendId, '重启后降级发出的 refund 必须带出持久化保存的 ref');
    await w2.stop();
  } finally {
    globalThis.fetch = origFetch;
    cleanupDir(dir);
  }
});
