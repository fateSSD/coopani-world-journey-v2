/**
 * 「旅行花她的钱」—— 递条子，不自己扣（2026-11-15）。
 *
 * Mr.Q 的原话：「journey 没开钱（无上限）鱼生这边的钱该怎么算」。
 * 答案不是二选一，是分清两本账：
 *
 * - **这一趟花了多少** → journey 自己的 `spent`（`moneyEnabled` 管）
 * - **这笔谁出** → `payFromLife` 管：关着是他请，打开就从她的钱包扣
 *
 * 而「扣」这件事**不能由 journey 直接做** —— `life-state.json` 只有一个写者。
 * 所以这里只验证递条子这一半；扣钱那一半在 life 的冒烟里（`test/smoke.mjs` [31]）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS, journeyConfigGroups } = await import('../src/config.ts');

function opts(dir, cfgOver = {}) {
  return {
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...cfgOver },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date('2026-11-15T09:00:00Z'),
  };
}

const dirWithLife = () => {
  const dir = mkdtempSync(join(tmpdir(), 'jw-spend-'));
  /* 她在场的事实：life 的那份状态文件在。**判在场不判开关**（卷二十 §4）。 */
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify({ version: 1 }));
  return dir;
};

test('旅行花她的钱：递条子，不写她的状态文件', () => {
  const dir = dirWithLife();
  const w = new JourneyWorld(opts(dir, { payFromLife: true }));
  /* 私有方法在运行时就是普通属性 —— 这条测的是「递没递出去」，不是封装好不好看。 */
  w.addSpent(451, '路费');

  const files = readdirSync(join(dir, 'life-spend')).filter((n) => n.endsWith('.json'));
  assert.equal(files.length, 1, '该递一张条子');
  const one = JSON.parse(readFileSync(join(dir, 'life-spend', files[0]), 'utf8'));
  assert.equal(one.amount, 451);
  assert.equal(one.note, '路费');
  /* 文件名必须等于 id —— 坏文件要靠它回一条 rejected。 */
  assert.equal(files[0], `${one.id}.json`, '文件名要等于 id');

  /* 她的状态文件一个字节都没被写（写者唯一）。 */
  assert.equal(readFileSync(join(dir, 'life-state.json'), 'utf8'), JSON.stringify({ version: 1 }));
});

test('没装 life：不递条子（只有 journey 的人在用自己的预算）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jw-spend-'));
  const w = new JourneyWorld(opts(dir, { payFromLife: true }));
  w.addSpent(120, '路费');
  assert.throws(() => readdirSync(join(dir, 'life-spend')), '不该建这个目录');
});

test('开关关着（默认 = 你请）：也不递条子', () => {
  const dir = dirWithLife();
  const w = new JourneyWorld(opts(dir, { payFromLife: false }));
  w.addSpent(120, '路费');
  assert.throws(() => readdirSync(join(dir, 'life-spend')), '不该建这个目录');
});

test('请客模式（payFromLife=false）：不扣她的钱包，但按旅费分档决定愿不愿出门', () => {
  const dir = dirWithLife();
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2, asleepUntil: '', ledger: { cash: 0, travelAllowance: 0 },
  }));
  const w = new JourneyWorld(opts(dir, { payFromLife: false, budget: 0 }));
  w.st = { ...w.st, spent: 207 };
  /* 请客只影响谁扣款：purseLeft/purseStage 旧口径不变（null/ok）。 */
  assert.equal(w.purseLeft(), null);
  assert.equal(w.purseStage(), 'ok');
  /* 单 25：意愿分档独立读 life 广播 —— 0 元落到 stay 档。 */
  assert.equal(w.travelWillingLeft(), 0);
  assert.equal(w.travelWillingTier(0), 'stay');
  const money = w.moneyLine();
  const travel = w.purseTravelLine();
  assert.match(money, /由他出钱（不扣你的钱包）/);
  assert.doesNotMatch(money, /还能动用/);
  assert.match(travel, /由他出钱（不扣你的钱包）/);
  assert.match(travel, /stay 宅家档/);
  assert.match(travel, /低于 1000 元/);
  assert.doesNotMatch(travel, /见底|还能动用/);

  const badges = w.settingBadges();
  const treat = badges.find((b) => b.label === '你请客');
  assert.ok(treat, '请客模式下设置页徽章应标为「你请客」而非「花销」');
  assert.equal(treat.value, '207 元');
  const snap = w.uiSnapshot();
  assert.equal(snap.trip.payFromLife, false);
});

test('请客模式下直接调 queueLifeSpend 不写扣款条子，纯状态 queueLifeEffect 仍正常保留', () => {
  const dir = dirWithLife();
  const w = new JourneyWorld(opts(dir, { payFromLife: false }));
  w.queueLifeSpend(200, '路费');
  assert.throws(() => readdirSync(join(dir, 'life-spend')), '请客模式下 amount>0 不得落盘扣款条子');

  w.queueLifeEffect('逛景点', { vitalsDelta: { fun: 10 } });
  const files = readdirSync(join(dir, 'life-spend')).filter((n) => n.endsWith('.json'));
  assert.equal(files.length, 1);
  const one = JSON.parse(readFileSync(join(dir, 'life-spend', files[0]), 'utf8'));
  assert.equal(one.amount, 0);
  assert.equal(one.vitalsDelta.fun, 10);
});

test('运行中将 payFromLife 热切为 false 时 tick() 清掉未结算扣款条子并保留纯状态条子；配置均含 x-hot', async () => {
  const life = journeyConfigGroups().find((g) => g.id === 'journey.life');
  for (const key of ['worlds.journey.moneyEnabled', 'worlds.journey.payFromLife']) {
    const prop = life?.schema.properties[key];
    assert.ok(prop, `缺少 ${key}`);
    assert.equal(prop['x-hot'], true, `${key} 须声明 x-hot: true`);
    assert.doesNotMatch(prop.description ?? '', /\*/, `${key} 描述不应含 markdown 星号`);
  }

  const dir = dirWithLife();
  const w = new JourneyWorld(opts(dir, { payFromLife: true }));
  await w.start({
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
    store: {},
    drainPendingEvents: async () => [],
    modelFacts: { accepts: () => true },
  });
  w.addSpent(300, '酒店');
  w.queueLifeEffect('旅途早饭', { vitalsDelta: { food: 22 } });
  assert.equal(readdirSync(join(dir, 'life-spend')).length, 2);

  // 热切换为请客模式 -> tick() 自动清理尚未结算的正数扣款条子
  w.cfg.payFromLife = false;
  await w.tick();
  const left = readdirSync(join(dir, 'life-spend')).filter((n) => n.endsWith('.json'));
  assert.equal(left.length, 1, '正数扣款条子应被清理，仅保留 amount===0 状态反哺条子');
  const remained = JSON.parse(readFileSync(join(dir, 'life-spend', left[0]), 'utf8'));
  assert.equal(remained.amount, 0);
  assert.equal(remained.note, '旅途早饭');
});

test('payFromLife 默认关闭，且通过 journey-prefs.json 沿用用户已修改设置不随版本更新改回默认', async () => {
  assert.equal(JOURNEY_DEFAULTS().payFromLife, false);
  const { existsSync, writeFileSync: wf } = await import('node:fs');
  const dir = dirWithLife();
  wf(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2, asleepUntil: '', ledger: { cash: 2000, travelAllowance: 1400 },
  }));
  const patches = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
    store: {},
    drainPendingEvents: async () => [],
  };

  // 1. 首次显式开启 payFromLife=true -> 同步写入 journey-prefs.json
  const w1 = new JourneyWorld({
    ...opts(dir, { payFromLife: true }),
    persist: (p) => patches.push(p),
  });
  await w1.start(host);
  assert.equal(existsSync(join(dir, 'journey-prefs.json')), true);
  assert.equal(JSON.parse(readFileSync(join(dir, 'journey-prefs.json'), 'utf8')).payFromLife, true);
  await w1.stop?.();

  // 2. 模拟升级后 config.json 缺键（undefined）-> start() 应从 journey-prefs.json 恢复为 true
  const cfg2 = { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' };
  delete cfg2.payFromLife;
  const w2 = new JourneyWorld({
    cfg: cfg2,
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date('2026-11-15T09:00:00Z'),
    persist: (p) => patches.push(p),
  });
  await w2.start(host);
  assert.equal(cfg2.payFromLife, true, '缺失配置键时应沿用历史选择 true');
  assert.equal(patches.some((p) => p.payFromLife === true), true);

  // 3. 运行中热切换为 false -> tick() 写入 journey-prefs.json
  w2.cfg.payFromLife = false;
  await w2.tick();
  assert.equal(JSON.parse(readFileSync(join(dir, 'journey-prefs.json'), 'utf8')).payFromLife, false);
  await w2.stop?.();
});

test('1.3 回归：冷启动显式 payFromLife=false 绝不被旧 journey-prefs.json=true 改回并误开扣款票', async () => {
  const { existsSync, writeFileSync: wf } = await import('node:fs');
  const dir = dirWithLife();
  wf(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2, asleepUntil: '', ledger: { cash: 3000, travelAllowance: 2000 },
  }));
  // 模拟旧偏好残留为 true
  wf(join(dir, 'journey-prefs.json'), JSON.stringify({
    payFromLife: true, updatedAt: '2026-11-14T00:00:00Z',
  }));
  const patches = [];
  const host = {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
    store: {},
    drainPendingEvents: async () => [],
  };

  // (a) 冷启动显式 payFromLife=false + moneyEnabled=true + 旧偏好 true -> 必须保持 false 且产出 0 张扣款票
  const cfgFalse = { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true, payFromLife: false };
  const wFalse = new JourneyWorld({
    cfg: cfgFalse,
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date('2026-11-15T09:00:00Z'),
    persist: (p) => patches.push(p),
  });
  await wFalse.start(host);
  assert.equal(cfgFalse.payFromLife, false, '显式 payFromLife=false 不得在冷启动被旧偏好覆盖回 true');
  assert.equal(patches.some((p) => p.payFromLife === true), false, '不得反向 persist({ payFromLife: true })');
  assert.equal(JSON.parse(readFileSync(join(dir, 'journey-prefs.json'), 'utf8')).payFromLife, false);
  wFalse.addSpent(120, '路费测试');
  const spendDir = join(dir, 'life-spend');
  const tickets = existsSync(spendDir) ? readdirSync(spendDir).filter((n) => n.endsWith('.json')) : [];
  assert.equal(tickets.length, 0, 'payFromLife=false 时 addSpent(120) 必须产出 0 张扣款票');
  await wFalse.stop?.();

  // (b) 先开启 true -> 热关为 false 后未等 tick 立即重启 -> 重启后仍保持 false
  const cfgOn = { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true, payFromLife: true };
  const wOn = new JourneyWorld({
    cfg: cfgOn,
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date('2026-11-15T09:00:00Z'),
    persist: (p) => patches.push(p),
  });
  await wOn.start(host);
  assert.equal(JSON.parse(readFileSync(join(dir, 'journey-prefs.json'), 'utf8')).payFromLife, true);
  wOn.addSpent(99, '正常扣款');
  assert.equal(readdirSync(spendDir).filter((n) => n.endsWith('.json')).length, 1, 'payFromLife=true 时正常记账');
  // 模拟宿主热关配置为 false 后立即重启（不经过 tick）
  await wOn.stop?.();
  const cfgRestartFalse = { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true, payFromLife: false };
  const wRestartFalse = new JourneyWorld({
    cfg: cfgRestartFalse,
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date('2026-11-15T09:05:00Z'),
    persist: (p) => patches.push(p),
  });
  await wRestartFalse.start(host);
  assert.equal(cfgRestartFalse.payFromLife, false, '热关后立即重启必须保持 false');
  await wRestartFalse.stop?.();

  // (c) 配置缺键（undefined）时沿用旧偏好
  wf(join(dir, 'journey-prefs.json'), JSON.stringify({
    payFromLife: true, updatedAt: '2026-11-15T09:06:00Z',
  }));
  const cfgUndef = { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true };
  delete cfgUndef.payFromLife;
  const wUndef = new JourneyWorld({
    cfg: cfgUndef,
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date('2026-11-15T09:10:00Z'),
    persist: (p) => patches.push(p),
  });
  await wUndef.start(host);
  assert.equal(cfgUndef.payFromLife, true, 'payFromLife 缺键（undefined）时应沿用旧偏好 true');
  await wUndef.stop?.();
});

test('开启 payFromLife 但关闭 moneyEnabled 时：settingBadges 与启动日志显式提示未生效', async () => {
  const dir = dirWithLife();
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2, asleepUntil: '', ledger: { cash: 807, travelAllowance: 565 },
  }));
  const warns = [];
  const w = new JourneyWorld(opts(dir, { moneyEnabled: false, payFromLife: true }));
  await w.start({
    log: { trace() {}, debug() {}, info() {}, warn: (m) => warns.push(m), error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
    store: {},
    drainPendingEvents: async () => [],
  });
  assert.ok(warns.some((m) => m.includes('记花销')), '应记录记花销未开启的提醒');
  const badge = w.settingBadges().find((b) => b.label === '花销');
  assert.ok(badge && badge.value.includes('未生效'), `settingBadges 应提示未生效：${JSON.stringify(badge)}`);
  await w.stop?.();
});

test('在途阶段（phase=traveling）且双开关全开时：nowSummary 明确提示花她自己的钱与可动用余额，不混淆为请客', async () => {
  const dir = dirWithLife();
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2, asleepUntil: '', ledger: { cash: 805, travelAllowance: 564 },
  }));
  const w = new JourneyWorld(opts(dir, { moneyEnabled: true, payFromLife: true, budget: 0 }));
  w.st = {
    ...w.st,
    phase: 'traveling',
    hereId: 'lanzhou',
    spent: 0,
    leg: {
      id: 'leg-test-1',
      fromId: 'lanzhou',
      toId: 'zhoushan',
      modeId: 'train',
      km: 1838,
      seatId: 'hard-sleeper',
      seat: '硬卧',
      seatMult: 1,
      durationWorldHours: 16.1,
      departedAt: '2026-11-27T00:25:27.330Z',
      arriveAt: '2026-11-27T16:31:27.330Z',
      speed: 1,
      viaIds: [],
      createdAt: '2026-11-27T00:25:27.330Z',
      fare: 386,
    },
  };
  const nowTxt = w.nowSummary();
  assert.match(nowTxt, /这一趟花你自己的钱（从「模拟鱼生」钱包扣）/);
  assert.match(nowTxt, /还能动用 564 块/);
  assert.doesNotMatch(nowTxt, /由他出钱/);

  const badge = w.settingBadges().find((b) => b.label === '花销');
  assert.ok(badge && badge.value.includes('动用自有旅费（已生效）'), `settingBadges 应标明已生效：${JSON.stringify(badge)}`);
  assert.equal(w.uiSnapshot().trip.hasLife, true);
});

test('设置页文案：请客只影响扣款，意愿分档独立读旅费（低于门槛不出门）', async () => {
  const { journeyConfigGroups } = await import('../src/config.ts');
  const lifeGroup = journeyConfigGroups().find((g) => g.id === 'journey.life');
  const moneyDesc = String(lifeGroup?.schema?.properties?.['worlds.journey.moneyEnabled']?.description ?? '');
  const payDesc = String(lifeGroup?.schema?.properties?.['worlds.journey.payFromLife']?.description ?? '');
  const willDesc = String(lifeGroup?.schema?.properties?.['worlds.journey.willingnessEnabled']?.description ?? '');
  assert.match(moneyDesc, /可用旅费分档/);
  assert.match(moneyDesc, /不再要求同时打开/);
  assert.match(moneyDesc, /不会按钱拦着出门/);
  assert.match(payDesc, /只决定谁掏钱，是否出门看旅费分档/);
  assert.match(payDesc, /不扣桌宠钱包/);
  assert.match(willDesc, /请客只影响扣款/);
  assert.equal(moneyDesc.includes('**') || payDesc.includes('**') || willDesc.includes('**'), false);
});
