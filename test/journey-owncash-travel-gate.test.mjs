/**
 * 自有资金出游硬门槛（单 43，2026-12-21）
 *
 * 守的是《life-journey-schedule-panel-and-travel-gate.md》判据 3：
 *   - 只看 ownCash、不算零花钱，与 moneyEnabled / willingnessEnabled / payFromLife 解耦；
 *   - 12 组受管入口一律硬拦并报精确差额，goTo 赶在跨城包车引导之前拦；
 *   - 持久策略 + 严格更新时间戳守卫：旧零 / 同毫秒零 / 过期零都冲不掉持久正门槛；
 *   - 文件缺失 / 损坏 / 无效 ownCash / 过期：持久正门槛时 fail-closed 并区分原因；
 *   - 5 条返程回家路径无条件豁免；已确认的跨城包车票据照常履约。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { evaluateLifeTravelGate, parseStrictIsoUtcMs, LIFE_GATE_FRESH_MS } = await import('../src/travel-gate.ts');
const { applyAgreedStop } = await import('../src/duo-trip-bridge.ts');
const { BRIDGE_SCHEMA, LIVE_FILE } = await import('../src/bridge.ts');
const { initialState, StateStore } = await import('../src/state.ts');

const NOW = new Date('2026-12-17T04:00:00Z'); // 兰州当地 12:00
const T = NOW.getTime();
const quietLogger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };
const STAY = {
  phase: 'staying', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17',
};

function makeHost(events) {
  return {
    log: quietLogger,
    pushEvent: async (e) => { events.push(e); return { ...e, cursor: events.length, blobs: [] }; },
    pushDeferred() {},
    pushCandidate: async () => null,
    broadcastState() {},
    drainPendingEvents: async () => [],
    store: {},
  };
}

function writeGate(dir, { ownCash = 1500, allowanceCash = 5000, minOwnCash = 2000, updatedAtMs = T } = {}) {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    updatedAt: new Date(updatedAtMs).toISOString(),
    ledger: { cash: ownCash + allowanceCash, ownCash, allowanceCash, travelAllowance: 12000, currency: 'CNY' },
    travelGate: { minOwnCash, updatedAt: new Date(updatedAtMs).toISOString(), updatedAtMs },
  }), 'utf8');
}

function writeRawLife(dir, { ownCash = 1500, minOwnCash = 2000, updatedAtMs = T, updatedAt = null } = {}) {
  const iso = updatedAt ?? (updatedAtMs === null ? 'not-a-date' : new Date(updatedAtMs).toISOString());
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    updatedAt: iso,
    ledger: { cash: 5000, ownCash, allowanceCash: 5000, travelAllowance: 12000, currency: 'CNY' },
    travelGate: { minOwnCash, updatedAt: iso, updatedAtMs },
  }), 'utf8');
}

function makeWorld({ dir, cfg = {}, state = {}, life = null } = {}) {
  const dataDir = dir ?? mkdtempSync(join(tmpdir(), 'jr-gate-'));
  if (life) writeGate(dataDir, life);
  const events = [];
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://meet.test', restDays: 0, ...cfg },
    dataDir,
    botName: '大肥鱼',
    now: () => NOW,
  });
  w.host = makeHost(events);
  w.bootedAt = T - 10 * 60_000;
  w.st = { ...w.st, phase: 'home', hereId: 'lanzhou', restingUntil: null, restUntil: null, spent: 0, earned: 0, returning: false, ...state };
  return { w, events, dir: dataDir };
}

/** 关掉记账与意愿分档：证明门槛与它们解耦。 */
const DECOUPLED = { moneyEnabled: false, willingnessEnabled: false, payFromLife: false };

function installFetchMock() {
  const orig = globalThis.fetch;
  const calls = [];
  const invite = { id: 'a1b2c3d4e5f60718', pet: '小满', petId: 'p'.repeat(16), to: 'xian', days: 2, note: '', fromCity: 'xian', pace: 1 };
  globalThis.fetch = async (input, init) => {
    const u = String(input instanceof URL ? input : (input?.url ?? input));
    calls.push(`${init?.method ?? 'GET'} ${u}`);
    if (u.includes('/accept')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, with: invite.pet, to: invite.to, days: invite.days, meet: 'xian', pace: 1, petId: invite.petId }) };
    }
    if (u.includes('/invite')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, list: [invite], pool: 0 }) };
    }
    if (u.includes('open-meteo')) return { ok: true, status: 200, json: async () => ({ daily: { time: [], weather_code: [] } }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, status: '0', message: 'stub', list: [], pool: 0, pois: [], forecasts: [], lives: [] }) };
  };
  return { calls, restore: () => { globalThis.fetch = orig; } };
}

/* ---------------- 纯判定矩阵 ---------------- */

const snap = (o) => ({ readState: 'ok', ownCash: 1500, minOwnCash: 2000, updatedAtMs: T, ...o });

test('状态 1：从未见过 Life 且文件不存在 → 放行', () => {
  const v = evaluateLifeTravelGate(null, { readState: 'missing', ownCash: null, minOwnCash: null, updatedAtMs: null }, T);
  assert.equal(v.ok, true);
  assert.equal(v.code, 'NO_LIFE');
});

test('状态 3：新鲜快照同步策略；不足硬拦并报精确差额 ¥500，不把 allowanceCash 算进来', () => {
  const v = evaluateLifeTravelGate(null, snap(), T);
  assert.equal(v.ok, false);
  assert.equal(v.code, 'OWN_CASH_GATE');
  assert.match(v.reason, /还差 ¥500/);
  assert.deepEqual(v.policy, { minOwnCash: 2000, syncedAtMs: T, lifeSeen: true });
  assert.equal(v.policyChanged, true);
  assert.equal(evaluateLifeTravelGate(null, snap({ ownCash: 2000 }), T).ok, true);
  assert.equal(evaluateLifeTravelGate(null, snap({ ownCash: 9999 }), T).ok, true);
});

test('守卫：旧 / 同毫秒 / 过期的 0 都清不掉持久正门槛，且一律硬拦不放行', () => {
  const policy = { minOwnCash: 2000, syncedAtMs: T, lifeSeen: true };
  for (const [label, updatedAtMs] of [
    ['旧（<T，未过期）', T - 60_000],
    ['同毫秒（===T）', T],
    ['过期（>30m）', T - LIFE_GATE_FRESH_MS - 1000],
  ]) {
    const v = evaluateLifeTravelGate(policy, snap({ minOwnCash: 0, updatedAtMs }), T);
    assert.equal(v.ok, false, `${label} 的 0 不得放行`);
    assert.equal(v.policy.minOwnCash, 2000, `${label} 的 0 不得清零持久门槛`);
    assert.equal(v.policyChanged, false);
  }
  // 过期的 0 连策略都不许碰（minOwnCash 留在 2000）
  const expired = evaluateLifeTravelGate(policy, snap({ minOwnCash: 0, updatedAtMs: T - LIFE_GATE_FRESH_MS - 1000 }), T);
  assert.equal(expired.policy.syncedAtMs, T);
  assert.match(expired.reason, /超过 30 分钟未更新/);
  // 正门槛：>= 可同步（同毫秒取高者），更旧的忽略
  const same = evaluateLifeTravelGate(policy, snap({ minOwnCash: 900, updatedAtMs: T }), T);
  assert.equal(same.policy.minOwnCash, 2000);
  const up = evaluateLifeTravelGate(policy, snap({ minOwnCash: 3000, updatedAtMs: T + 1 }), T + 1);
  assert.equal(up.policy.minOwnCash, 3000);
  assert.equal(up.policy.syncedAtMs, T + 1);
  const older = evaluateLifeTravelGate(policy, snap({ minOwnCash: 3000, updatedAtMs: T - 1000 }), T);
  assert.equal(older.policy.minOwnCash, 2000);
  // 只有新鲜且严格更新的 0 才清零
  const clear = evaluateLifeTravelGate(policy, snap({ minOwnCash: 0, updatedAtMs: T + 1 }), T + 1);
  assert.equal(clear.ok, true);
  assert.deepEqual(clear.policy, { minOwnCash: 0, syncedAtMs: T + 1, lifeSeen: true });
});

test('状态 4：持久正门槛 + 文件缺失 / 损坏 / 缺 ownCash / 过期 → fail-closed 且区分原因', () => {
  const policy = { minOwnCash: 2000, syncedAtMs: T, lifeSeen: true };
  const base = { ownCash: 0, minOwnCash: null, updatedAtMs: null };
  const miss = evaluateLifeTravelGate(policy, { ...base, readState: 'missing' }, T);
  assert.equal(miss.ok, false);
  assert.match(miss.reason, /同步文件缺失/);
  const bad = evaluateLifeTravelGate(policy, { ...base, readState: 'corrupt' }, T);
  assert.equal(bad.ok, false);
  assert.match(bad.reason, /读取损坏/);
  const noCash = evaluateLifeTravelGate(policy, { readState: 'ok', ownCash: null, minOwnCash: 2000, updatedAtMs: T }, T);
  assert.equal(noCash.ok, false);
  assert.match(noCash.reason, /缺少有效的自有资金/);
  const old = evaluateLifeTravelGate(policy, { readState: 'ok', ownCash: 0, minOwnCash: 2000, updatedAtMs: T - LIFE_GATE_FRESH_MS - 1000 }, T);
  assert.equal(old.ok, false);
  assert.match(old.reason, /超过 30 分钟未更新/);
  // 快照本身是正门槛、即使没有持久策略，过期也拦
  const snapOnly = evaluateLifeTravelGate(null, { readState: 'ok', ownCash: 0, minOwnCash: 500, updatedAtMs: T - LIFE_GATE_FRESH_MS - 1 }, T);
  assert.equal(snapOnly.ok, false);
});

test('状态 2：收到新鲜且严格更新的 0 之后文件缺失 → 按「已明确不限制」放行；全新未见也放行', () => {
  const cleared = evaluateLifeTravelGate({ minOwnCash: 2000, syncedAtMs: T, lifeSeen: true }, snap({ minOwnCash: 0, updatedAtMs: T + 1 }), T + 1).policy;
  const v = evaluateLifeTravelGate(cleared, { readState: 'missing', ownCash: null, minOwnCash: null, updatedAtMs: null }, T + 5000);
  assert.equal(v.ok, true);
  assert.equal(v.code, 'NO_LIMIT_REMEMBERED');
  // 老夹具（无 travelGate）+ 无持久策略：照常放行
  const legacy = evaluateLifeTravelGate(null, snap({ minOwnCash: null }), T);
  assert.equal(legacy.ok, true);
  assert.deepEqual(legacy.policy, { minOwnCash: 0, syncedAtMs: 0, lifeSeen: true }, '老夹具没有门槛字段，不推进同步时间');
});

/* ---------------- 12 组受管入口 ---------------- */

test('ownCash=1500 / allowanceCash=5000 / minOwnCash=2000（关记账与意愿分档）：受管入口全拦并报差额 ¥500', async () => {
  const mock = installFetchMock();
  try {
    // depart
    {
      const { w, events } = makeWorld({ cfg: DECOUPLED, life: {} });
      w.pickNextLeg = () => ({ city: cityById('xian'), km: 502 });
      await w.depart(NOW);
      assert.equal(w.st.phase, 'home');
      assert.equal(events.some((e) => e.type === 'journey.depart'), false);
      assert.equal(w.st.lifeTravelGatePolicy?.minOwnCash, 2000, '新鲜快照的门槛已同步进持久策略');
    }
    // goTo（普通 + 跨城包车引导之前）
    {
      const { w } = makeWorld({ cfg: DECOUPLED, life: {} });
      const goTo = w.tools().find((t) => t.name === 'journey_go_to').handler;
      const r = await goTo({ city: '西安' });
      assert.equal(r.isError, true);
      assert.match(r.text, /还差 ¥500/);
      assert.equal(w.st.phase, 'home');
      const charter = await goTo({ city: '西安', mode: '跨城包车' });
      assert.equal(charter.isError, true);
      assert.doesNotMatch(charter.text, /鱼鱼出行|ride_quote/, '必须在引导跨城包车之前拦');
      assert.match(charter.text, /还差 ¥500/);
    }
    // askToDepart / announceDepart
    {
      const { w } = makeWorld({ cfg: DECOUPLED, life: {} });
      w.pickNextLeg = () => ({ city: cityById('xian'), km: 502 });
      await w.askToDepart(NOW);
      assert.equal(w.st.ask ?? null, null);
      await w.announceDepart(NOW, cityById('lanzhou'));
      assert.equal(w.st.announceDepartOn ?? null, null);
    }
    // moveOn 非返程
    {
      const { w } = makeWorld({ cfg: DECOUPLED, life: {}, state: { ...STAY, hereId: 'lanzhou' } });
      await w.moveOn(NOW, cityById('lanzhou'));
      assert.equal(w.st.phase, 'staying');
      assert.equal(w.st.hereId, 'lanzhou');
    }
    // stayTick：拦新出发，但吃饭节拍照常推进（不被吞）
    {
      const { w } = makeWorld({ cfg: DECOUPLED, life: {}, state: { ...STAY, hereId: 'lanzhou' } });
      w.pickNextLeg = () => ({ city: cityById('xian'), km: 502 });
      let beats = 0;
      const origBeats = w.advanceBeats.bind(w);
      w.advanceBeats = (...a) => { beats += 1; return origBeats(...a); };
      await w.stayTick(NOW);
      assert.equal(w.st.phase, 'staying');
      assert.equal(w.st.hereId, 'lanzhou');
      assert.equal(beats, 1, '吃饭/活动节拍照常推进，不被门槛吞掉');
    }
    // inviteSomeone / takeInvite（零 /accept、不写 pledge）/ listNearbyInvites 标不可接
    {
      const { w } = makeWorld({ cfg: DECOUPLED, life: {}, state: { ...STAY, hereId: 'lanzhou' } });
      const inv = await w.inviteSomeone('西安', 2, '');
      assert.equal(inv.isError, true);
      assert.match(inv.text, /还差 ¥500/);
      assert.equal(mock.calls.some((c) => c.includes('/invite') && c.startsWith('POST')), false, '发约请求不得发出');
    }
    {
      const { w } = makeWorld({ cfg: DECOUPLED, life: {}, state: { ...STAY, hereId: 'lanzhou' } });
      const r = await w.takeInvite('a1b2c3d4e5f60718', true);
      assert.equal(r.isError, true);
      assert.match(r.text, /还差 ¥500/);
      assert.equal(w.st.pledge ?? null, null, '拒绝时不得写 pledge');
      assert.equal(mock.calls.some((c) => c.includes('/accept')), false, '不得调用 /accept');
      const list = await w.listNearbyInvites();
      assert.match(String(list?.text ?? list), /自有资金还没到出游门槛/, String(list?.text));
    }
    // claimTakenInvite：门槛不足不认领新接单
    {
      const { w } = makeWorld({ cfg: DECOUPLED, life: {}, state: { ...STAY, hereId: 'lanzhou' } });
      await w.claimTakenInvite(w.meetOptions(), NOW);
      assert.equal(w.st.pledge ?? null, null);
    }
    // 双宠协商：写 rejected 回执
    {
      const { w } = makeWorld({ cfg: DECOUPLED, life: {}, state: { ...STAY, hereId: 'lanzhou' } });
      const r = await applyAgreedStop(w, {
        agreementId: 'agr-1', transportMode: '', budgetSplit: '', withPetId: 'p-1', withPetName: '小满', withPetIds: [], withPetNames: [],
      }, { stopIndex: 0, cityId: 'xian', city: '西安', days: 2 }, NOW);
      assert.equal(r.status, 'rejected');
      assert.equal(r.code, 'OWN_CASH_GATE');
      assert.match(r.reason, /还差 ¥500/);
      assert.equal(w.st.pledge ?? null, null);
    }
    // journey-public.json 同步输出只读切片
    {
      const { w, dir } = makeWorld({ cfg: DECOUPLED, life: {} });
      w.writePublic();
      const pub = JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8'));
      assert.deepEqual(pub.travelGate, { blocked: true, minOwnCash: 2000, ownCash: 1500, reason: pub.travelGate.reason });
      assert.equal(pub.pledgeSummary, null);
    }
  } finally { mock.restore(); }
});

test('rebookLeg / rebookMode 非返程硬拦；返程票改签豁免', async () => {
  const pledge = { cityId: 'xian', days: 2, withPet: '小满', inviteId: 'a1b2c3d4e5f60718', acceptedAt: new Date(T - 3600_000).toISOString(), arrivedAt: null };
  const leg = {
    id: 'leg-1', fromId: 'lanzhou', toId: 'xian', modeId: 'train', km: 502, seatId: 'second-class', seat: '二等座', seatMult: 1,
    durationWorldHours: 4, departedAt: '2026-12-17T02:00:00.000Z', arriveAt: '2026-12-17T06:00:00.000Z', speed: 1, viaIds: [],
    createdAt: '2026-12-17T02:00:00.000Z', fare: 100,
  };
  {
    const { w } = makeWorld({ cfg: DECOUPLED, life: {}, state: { phase: 'traveling', hereId: 'lanzhou', leg } });
    const r = await w.rebookLeg(NOW, cityById('xian'), '飞机');
    assert.equal(r.isError, true);
    assert.match(r.text, /还差 ¥500/);
    const m = await w.rebookMode(NOW, pledge, cityById('xian'), '飞机');
    assert.equal(m.isError, true);
    assert.match(m.text, /还差 ¥500/);
  }
  {
    const homeLeg = { ...leg, toId: 'lanzhou', fromId: 'xian' };
    const { w } = makeWorld({ cfg: DECOUPLED, life: { ownCash: 0 }, state: { phase: 'traveling', hereId: 'xian', leg: homeLeg, returning: true } });
    assert.doesNotMatch(String((await w.rebookLeg(NOW, cityById('lanzhou'), '火车')).text), /出游门槛/, '返程票改签不受门槛影响');
  }
});

test('ownCash >= 2000：全放行，快照输出 blocked=false', async () => {
  const mock = installFetchMock();
  try {
    const life = { ownCash: 2000 };
    {
      const { w } = makeWorld({ cfg: DECOUPLED, life });
      w.pickNextLeg = () => ({ city: cityById('xian'), km: 502 });
      await w.depart(NOW);
      assert.equal(w.st.phase, 'traveling');
    }
    {
      const { w } = makeWorld({ cfg: DECOUPLED, life, state: { ...STAY, hereId: 'xian' } });
      const r = await w.takeInvite('a1b2c3d4e5f60718', true);
      assert.notEqual(r.isError, true, `门槛够了不该拦：${r.text}`);
      assert.ok(w.st.pledge, '接约应写 pledge');
    }
    {
      const { w, dir } = makeWorld({ cfg: DECOUPLED, life, state: { ...STAY, hereId: 'lanzhou' } });
      await w.takeInvite('a1b2c3d4e5f60718', true);
      w.writePublic();
      const pub = JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8'));
      assert.deepEqual(pub.travelGate, { blocked: false, minOwnCash: 2000, ownCash: 2000 });
      assert.equal(pub.pledgeSummary?.targetDateKey, null, '无可证日期来源必须为 null');
      assert.equal(pub.pledgeSummary?.cityId, 'xian');
    }
  } finally { mock.restore(); }
});

test('持久正门槛 + 文件缺失 / 损坏 / 过期：世界层 fail-closed，直到新鲜严格更新的 0 才按不限制放行', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-gate-policy-'));
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify({ version: 1 }), 'utf8');
  const policy = { minOwnCash: 2000, syncedAtMs: T, lifeSeen: true };
  const boot = (state = {}) => {
    const { w } = makeWorld({ dir, cfg: DECOUPLED, state: { ...STAY, hereId: 'lanzhou', lifeTravelGatePolicy: policy, ...state } });
    w.pickNextLeg = () => ({ city: cityById('xian'), km: 502 });
    return w;
  };
  // 文件缺失
  rmSync(join(dir, 'life-public.json'), { force: true });
  {
    const w = boot();
    const r = await w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
    assert.equal(r.isError, true);
    assert.match(r.text, /同步文件缺失/);
    assert.equal(w.st.lifeTravelGatePolicy.minOwnCash, 2000);
  }
  // 损坏 JSON
  writeFileSync(join(dir, 'life-public.json'), '{not json', 'utf8');
  {
    const w = boot();
    const r = await w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
    assert.equal(r.isError, true);
    assert.match(r.text, /读取损坏/);
  }
  // 过期 >30m 的 0：既不清零也不放行
  writeGate(dir, { minOwnCash: 0, updatedAtMs: T - LIFE_GATE_FRESH_MS - 1000 });
  {
    const w = boot();
    const r = await w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
    assert.equal(r.isError, true);
    assert.match(r.text, /超过 30 分钟未更新/);
    assert.equal(w.st.lifeTravelGatePolicy.minOwnCash, 2000);
  }
  // 新鲜且严格更新的 0：清零；之后文件缺失也按「已明确不限制」放行
  writeGate(dir, { ownCash: 0, minOwnCash: 0, updatedAtMs: T + 1 });
  {
    const w = boot();
    const r = await w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
    assert.notEqual(r.isError, true, `明确不限制后不该拦：${r.text}`);
    assert.equal(w.st.lifeTravelGatePolicy.minOwnCash, 0);
    assert.equal(w.st.lifeTravelGatePolicy.lifeSeen, true);
  }
  rmSync(join(dir, 'life-public.json'), { force: true });
  {
    const w = boot({ lifeTravelGatePolicy: { minOwnCash: 0, syncedAtMs: T + 1, lifeSeen: true } });
    const r = await w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
    assert.notEqual(r.isError, true, `文件缺失但已明确不限制：${r.text}`);
  }
  // 冷重启：策略从存档恢复
  {
    const dir2 = mkdtempSync(join(tmpdir(), 'jr-gate-restore-'));
    new StateStore(dir2).save({ ...initialState('lanzhou'), lifeTravelGatePolicy: policy });
    assert.deepEqual(new StateStore(dir2).load('lanzhou').state.lifeTravelGatePolicy, policy, '冷重启后策略仍在');
  }
});

test('5 条返程回家路径：ownCash=0 或文件过期都无条件放行', async () => {
  const mock = installFetchMock();
  try {
    for (const [label, life] of [['ownCash=0', { ownCash: 0 }], ['文件过期', { ownCash: 0, updatedAtMs: T - LIFE_GATE_FRESH_MS - 1000 }]]) {
      // stayTick 返程分支 + moveOn 目标为家
      {
        const { w } = makeWorld({ cfg: DECOUPLED, life, state: { ...STAY, hereId: 'xian', returning: true, returnReason: 'broke' } });
        const home = w.activeReturnHome();
        await w.moveOn(NOW, cityById('xian'), { toward: home });
        assert.equal(w.st.phase, 'traveling', `${label}：返程被门槛卡住（应豁免）`);
      }
      // beginReturn / goHome：journey_return_home
      {
        const { w } = makeWorld({ cfg: DECOUPLED, life, state: { ...STAY, hereId: 'xian' } });
        const r = await w.tools().find((t) => t.name === 'journey_return_home').handler({ mode: 'travel' });
        assert.notEqual(r.isError, true, `${label}：journey_return_home 不该受限：${r.text}`);
      }
      // settleHome
      {
        const { w } = makeWorld({ cfg: DECOUPLED, life, state: { phase: 'traveling', hereId: 'xian', returning: true, leg: null } });
        await w.settleHome(NOW, cityById('xian'), 'done', 500);
        assert.equal(w.st.phase, 'home', `${label}：到家结算不该受限`);
      }
    }
  } finally { mock.restore(); }
});

test('全新未见 Life（无文件、无策略）→ 放行；goTo 目的地是家也走返程不受限', async () => {
  {
    const { w } = makeWorld({ cfg: DECOUPLED, allowance: null, state: { ...STAY, hereId: 'xian' } });
    const r = await w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '兰州' });
    assert.doesNotMatch(String(r.text), /出游门槛/, '回家路径不经过门槛');
  }
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-none-'));
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    w.pickNextLeg = () => ({ city: cityById('xian'), km: 502 });
    await w.depart(NOW);
    assert.equal(w.st.phase, 'traveling', '没装模拟鱼生照常出门');
    w.writePublic();
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8')).travelGate, { blocked: false, minOwnCash: 0, ownCash: null });
  }
});

test('P0 首见正门槛 + 余额缺失/非法或时间戳无效：守住当前正门槛硬拦并落盘策略', async () => {
  const goOf = (w) => w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
  const cases = [
    ['余额 null', { ownCash: null, minOwnCash: 2000, updatedAtMs: T }],
    ['余额空串', { ownCash: '', minOwnCash: 2000, updatedAtMs: T }],
    ['余额布尔', { ownCash: true, minOwnCash: 2000, updatedAtMs: T }],
    ['时间戳无效', { ownCash: 1500, minOwnCash: 2000, updatedAtMs: null }],
  ];
  for (const [label, life] of cases) {
    const { w, dir } = makeWorld({ cfg: DECOUPLED });
    writeRawLife(dir, life);
    const r = await goOf(w);
    assert.equal(r.isError, true, `${label}：正门槛下余额/时间不明确必须硬拦`);
    assert.match(r.text, /出游门槛/);
    assert.equal(w.st.phase, 'home', `${label}：不得发车`);
    assert.equal(w.st.lifeTravelGatePolicy?.minOwnCash, 2000, `${label}：正门槛应同步持久化`);
    // 删除同步文件后冷重启，策略仍守住
    rmSync(join(dir, 'life-public.json'), { force: true });
    const u = makeWorld({ dir, cfg: DECOUPLED }).w;
    await u.start(makeHost([]));
    const r2 = await goOf(u);
    assert.equal(r2.isError, true, `${label}：重启后仍应硬拦`);
    assert.match(r2.text, /同步文件缺失/);
  }
});

test('P0 拒单 / 仅写公开快照也立即落盘策略：删 life-public.json 重启继续拦截', async () => {
  for (const mode of ['reject', 'writePublic', 'persist']) {
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-reboot-'));
    writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T });
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    await w.start(makeHost([]));
    const go = w.tools().find((t) => t.name === 'journey_go_to').handler;
    if (mode === 'reject') {
      const r = await go({ city: '西安' });
      assert.equal(r.isError, true, '前提：1500/2000 应被拒');
    } else if (mode === 'writePublic') {
      w.writePublic();
    } else {
      assert.equal((await go({ city: '西安' })).isError, true);
      w.persist();
    }
    const disk = new StateStore(dir).load('lanzhou').state.lifeTravelGatePolicy;
    assert.equal(disk?.minOwnCash, 2000, `${mode}：策略必须已写进 state.json`);
    rmSync(join(dir, 'life-public.json'), { force: true });
    const u = makeWorld({ dir, cfg: DECOUPLED }).w;
    await u.start(makeHost([]));
    const r2 = await u.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
    assert.equal(r2.isError, true, `${mode}：重启后仍须硬拦`);
    assert.match(r2.text, /同步文件缺失/);
    assert.equal(u.st.phase, 'home');
  }
});

test('P0 非法值不强转清零；严格更新的正门槛可下调，同毫秒正冲突取高', async () => {
  const goOf = (w) => w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
  // 先由新鲜 2000 拦 1500，落盘策略 2000
  {
    const { w, dir } = makeWorld({ cfg: DECOUPLED });
    writeRawLife(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T });
    assert.equal((await goOf(w)).isError, true);
    // 晚 10ms 的空字符串不得被强转成 0 清门槛
    writeRawLife(dir, { ownCash: 1500, minOwnCash: '', updatedAtMs: T + 10 });
    const r = await goOf(w);
    assert.equal(r.isError, true, '空串门槛不得清零');
    assert.equal(w.st.lifeTravelGatePolicy.minOwnCash, 2000);
    // 非法余额（空串）按未知处理，守住正门槛
    writeRawLife(dir, { ownCash: '', minOwnCash: 0, updatedAtMs: T + 20 });
    const r2 = await goOf(w);
    assert.equal(r2.isError, true, '非法余额不得当 0');
    assert.match(r2.text, /缺少有效的自有资金/);
    assert.equal(w.st.lifeTravelGatePolicy.minOwnCash, 2000);
    // 同毫秒冲突：正门槛取高，0 不清除
    writeRawLife(dir, { ownCash: 1500, minOwnCash: 1000, updatedAtMs: T });
    assert.equal((await goOf(w)).isError, true, '同毫秒正冲突保守取高');
    assert.equal(w.st.lifeTravelGatePolicy.minOwnCash, 2000);
  }
  // 严格更新（晚 1ms）的正门槛 1000 可下调并放行余额 1500
  {
    const { w, dir } = makeWorld({ cfg: DECOUPLED });
    writeRawLife(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T });
    assert.equal((await goOf(w)).isError, true);
    writeRawLife(dir, { ownCash: 1500, minOwnCash: 1000, updatedAtMs: T + 1 });
    const r = await goOf(w);
    assert.notEqual(r.isError, true, `严格更新下调后 1500>=1000 应放行：${r.text}`);
    assert.equal(w.st.lifeTravelGatePolicy.minOwnCash, 1000);
    assert.equal(w.st.lifeTravelGatePolicy.syncedAtMs, T + 1);
  }
  // 新鲜同毫秒 0 + 余额 5000：持久正门槛不得被清零（余额够则按 2000 生效放行，策略仍 2000）
  {
    const { w, dir } = makeWorld({ cfg: DECOUPLED });
    writeRawLife(dir, { ownCash: 5000, minOwnCash: 2000, updatedAtMs: T });
    assert.notEqual((await goOf(w)).isError, true);
    const w2 = makeWorld({ dir, cfg: DECOUPLED, state: { lifeTravelGatePolicy: { minOwnCash: 2000, syncedAtMs: T, lifeSeen: true } } }).w;
    writeRawLife(dir, { ownCash: 5000, minOwnCash: 0, updatedAtMs: T });
    await goOf(w2);
    assert.equal(w2.st.lifeTravelGatePolicy.minOwnCash, 2000, '同毫秒 0 不得清掉持久正门槛');
  }
});

test('夹具：已确认发车的跨城包车票据在门槛拦截下照常履约（切城入账，不吞单）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-gate-charter-'));
  writeGate(dir, { ownCash: 0, updatedAtMs: Date.parse('2026-12-17T02:05:00.000Z') });
  const events = [];
  const w = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(), departMode: 'auto', enabled: true, homeCity: '兰州', moneyEnabled: true, payFromLife: true, budget: 8000,
      amapKey: '', hubUrl: '', sightUrl: '',
    },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date('2026-12-17T02:05:00.000Z'),
  });
  await w.start(makeHost(events));
  try {
    w.st = { ...w.st, ...STAY, hereId: 'chengdu', tripStartedAt: '2026-12-08T00:00:00.000Z', stayStartedAt: '2026-12-09T00:00:00.000Z' };
    assert.equal(w.lifeTravelGateCheck('go_to').ok, false, '前提：门槛处于硬拦');
    writeFileSync(join(dir, LIVE_FILE), JSON.stringify({
      schema: BRIDGE_SCHEMA, active: true, id: 'cc-trip-001', service: 'charter', status: 'in_trip', crossCity: true,
      fromCityId: 'chengdu', toCityId: 'chongqing', distanceKm: 308, hours: 4,
      worldStartedAt: '2026-12-17T02:00:00.000Z', worldArriveAt: '2026-12-17T06:00:00.000Z', expiresAt: '2026-12-17T10:00:00.000Z',
    }), 'utf8');
    await w.tick();
    assert.equal(w.st.phase, 'traveling', '既成包车票据应照常进入在途');
    assert.equal(w.st.leg?.crossCityCharter, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ---------------- 单 43 后续返修：两位小数精度 / 损坏门槛时间戳 / 保存失败重试 ---------------- */

test('P1 两位小数门槛：1999.75 < 2000 拒绝并报精确差额 ¥0.25，2000 放行，0.25 小门槛生效且可持久化', async () => {
  const goOf = (w) => w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
  // 纯判定：按分比较，不用浮点误差
  const v1 = evaluateLifeTravelGate(null, snap({ ownCash: 1999.75, minOwnCash: 2000 }), T);
  assert.equal(v1.ok, false);
  assert.match(v1.reason, /还差 ¥0\.25/);
  assert.equal(v1.policy.minOwnCash, 2000);
  assert.equal(evaluateLifeTravelGate(null, snap({ ownCash: 2000, minOwnCash: 2000 }), T).ok, true);
  const smallPass = evaluateLifeTravelGate(null, snap({ ownCash: 0.25, minOwnCash: 0.25 }), T);
  assert.equal(smallPass.ok, true);
  assert.equal(smallPass.policy.minOwnCash, 0.25);
  const smallBlock = evaluateLifeTravelGate(null, snap({ ownCash: 0.24, minOwnCash: 0.25 }), T);
  assert.equal(smallBlock.ok, false);
  assert.match(smallBlock.reason, /还差 ¥0\.01/);
  // 非法精度/类型仍保守：>2 位小数 ownCash 当未知，不四舍五入
  const badPrecision = evaluateLifeTravelGate(null, snap({ ownCash: 1999.755, minOwnCash: 2000 }), T);
  assert.equal(badPrecision.ok, false);
  assert.match(badPrecision.reason, /缺少有效的自有资金/);
  // 极小正数（科学计数法 1e-12）凑不满 1 分：当未知，不当 0；整数 0 仍是合法的 0
  const { toCents } = await import('../src/travel-gate.ts');
  assert.equal(toCents(1e-12), null);
  assert.equal(toCents(0), 0);

  // 世界层：1999.75/2000 拒绝且策略落盘，删公开文件重启仍守 2000
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-dec-'));
    writeGate(dir, { ownCash: 1999.75, minOwnCash: 2000, updatedAtMs: T });
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    const r = await goOf(w);
    assert.equal(r.isError, true);
    assert.match(r.text, /还差 ¥0\.25/);
    assert.equal(w.st.phase, 'home');
    assert.deepEqual(new StateStore(dir).load('lanzhou').state.lifeTravelGatePolicy, { minOwnCash: 2000, syncedAtMs: T, lifeSeen: true });
    rmSync(join(dir, 'life-public.json'), { force: true });
    const u = makeWorld({ dir, cfg: DECOUPLED }).w;
    await u.start(makeHost([]));
    const r2 = await goOf(u);
    assert.equal(r2.isError, true);
    assert.match(r2.text, /同步文件缺失/);
    assert.equal(u.st.lifeTravelGatePolicy?.minOwnCash, 2000);
  }
  // 世界层：2000 恰好放行
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-dec-ok-'));
    writeGate(dir, { ownCash: 2000, minOwnCash: 2000, updatedAtMs: T });
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    const r = await goOf(w);
    assert.notEqual(r.isError, true, `2000>=2000 应放行：${r.text}`);
    assert.equal(w.st.phase, 'traveling');
  }
  // 世界层：0.25 小门槛生效并随策略持久化（StateStore 解码两位小数）
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-small-'));
    writeGate(dir, { ownCash: 0.24, minOwnCash: 0.25, updatedAtMs: T });
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    const r = await goOf(w);
    assert.equal(r.isError, true);
    assert.match(r.text, /还差 ¥0\.01/);
    assert.deepEqual(new StateStore(dir).load('lanzhou').state.lifeTravelGatePolicy, { minOwnCash: 0.25, syncedAtMs: T, lifeSeen: true });
    rmSync(join(dir, 'life-public.json'), { force: true });
    const u = makeWorld({ dir, cfg: DECOUPLED }).w;
    await u.start(makeHost([]));
    const r2 = await goOf(u);
    assert.equal(r2.isError, true);
    assert.match(r2.text, /¥0\.25/);
  }
});

test('P1 门槛时间戳损坏/借顶层时间：null/缺失/小数毫秒/冲突/同毫秒均不清零，重启仍守 2000', async () => {
  const goOf = (w) => w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
  const writeCustom = (dir, gate) => {
    const tg = { minOwnCash: gate.minOwnCash, updatedAt: gate.gateUpdatedAt };
    if (Object.hasOwn(gate, 'gateUpdatedAtMs')) tg.updatedAtMs = gate.gateUpdatedAtMs;
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      updatedAt: gate.topUpdatedAt,
      ledger: { cash: 6500, ownCash: 1500, allowanceCash: 5000, travelAllowance: 12000, currency: 'CNY' },
      travelGate: tg,
    }), 'utf8');
  };
  const modes = [
    ['nullTime', { gateUpdatedAt: new Date(T - 3600_000).toISOString(), gateUpdatedAtMs: null }],
    ['missingTime', { gateUpdatedAt: new Date(T - 3600_000).toISOString() }],
    ['fractional', { gateUpdatedAt: new Date(T).toISOString(), gateUpdatedAtMs: T - 9.5 }],
    ['conflictTopOnly', { gateUpdatedAt: new Date(T - 3600_000).toISOString(), gateUpdatedAtMs: T - 11 }],
    ['sameMs', { gateUpdatedAt: new Date(T - 10).toISOString(), gateUpdatedAtMs: T - 10 }],
  ];
  for (const [label, gate] of modes) {
    const dir = mkdtempSync(join(tmpdir(), `jr-gate-ts-${label}-`));
    writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T - 10 });
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    assert.equal((await goOf(w)).isError, true, `${label}：前提应先由 2000 拒绝 1500`);
    assert.equal(w.st.lifeTravelGatePolicy?.minOwnCash, 2000);
    // 顶层 updatedAt 很新鲜，但 gate 自身时间损坏/过期/冲突，报 0 不得清零
    writeCustom(dir, { minOwnCash: 0, topUpdatedAt: new Date(T).toISOString(), ...gate });
    const r = await goOf(w);
    assert.equal(r.isError, true, `${label}：损坏/冲突时间戳不得清零发车`);
    assert.match(r.text, /出游门槛/, `${label}：应报门槛拦截`);
    assert.equal(w.st.phase, 'home', `${label}：不得发车`);
    assert.equal(w.st.lifeTravelGatePolicy?.minOwnCash, 2000, `${label}：持久正门槛保持 2000`);
    // 删公开文件冷重启：仍守 2000
    rmSync(join(dir, 'life-public.json'), { force: true });
    const u = makeWorld({ dir, cfg: DECOUPLED }).w;
    await u.start(makeHost([]));
    const r2 = await goOf(u);
    assert.equal(r2.isError, true, `${label}：重启后仍须硬拦`);
    assert.match(r2.text, /同步文件缺失/);
    assert.equal(u.st.phase, 'home');
    assert.equal(u.st.lifeTravelGatePolicy?.minOwnCash, 2000);
  }
});

test('P1 门槛并存时间戳冲突：gate.updatedAtMs 与 gate.updatedAt 不一致/非法时拒绝更新，不清零不降档，合法双字段与单边兼容仍可更新', async () => {
  const goOf = (w) => w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
  const writeRaw = (dir, { minOwnCash, gateUpdatedAt, gateUpdatedAtMs, topUpdatedAt = T }) => {
    const tg = { minOwnCash };
    if (gateUpdatedAt !== undefined) tg.updatedAt = gateUpdatedAt;
    if (gateUpdatedAtMs !== undefined) tg.updatedAtMs = gateUpdatedAtMs;
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      updatedAt: new Date(topUpdatedAt).toISOString(),
      ledger: { cash: 6500, ownCash: 1500, allowanceCash: 5000, travelAllowance: 12000, currency: 'CNY' },
      travelGate: tg,
    }), 'utf8');
  };
  const dir = mkdtempSync(join(tmpdir(), 'jr-gate-conflict-'));
  writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T - 10 });
  const { w } = makeWorld({ dir, cfg: DECOUPLED });
  assert.equal((await goOf(w)).isError, true, '前提：先由 2000 门槛拒绝 1500 并持久化');
  assert.deepEqual(w.st.lifeTravelGatePolicy, { minOwnCash: 2000, syncedAtMs: T - 10, lifeSeen: true });

  // 冲突快照：fresh 整数毫秒 T + 旧 1 小时 ISO + 顶层 fresh → 视为时间戳无效，不得清零
  writeRaw(dir, {
    minOwnCash: 0,
    gateUpdatedAtMs: T,
    gateUpdatedAt: new Date(T - 3600_000).toISOString(),
    topUpdatedAt: T,
  });
  const r0 = await goOf(w);
  assert.equal(r0.isError, true, '冲突快照报 0 不得发车');
  assert.match(r0.text, /同步时间无效/);
  assert.equal(w.st.phase, 'home');
  assert.equal(w.lifeTravelGateVerdict(false).code, 'OWN_CASH_GATE');
  assert.deepEqual(w.st.lifeTravelGatePolicy, { minOwnCash: 2000, syncedAtMs: T - 10, lifeSeen: true });

  // 冲突快照：min=1000 降档也不得下调
  writeRaw(dir, {
    minOwnCash: 1000,
    gateUpdatedAtMs: T,
    gateUpdatedAt: new Date(T - 3600_000).toISOString(),
  });
  const r1 = await goOf(w);
  assert.equal(r1.isError, true, '冲突快照降档不得放行 1500');
  assert.match(r1.text, /同步时间无效/);
  assert.equal(w.st.phase, 'home');
  assert.deepEqual(w.st.lifeTravelGatePolicy, { minOwnCash: 2000, syncedAtMs: T - 10, lifeSeen: true });

  // updatedAtMs 小数毫秒：拒绝；ISO 非法：拒绝；gate 字段无效配顶层 fresh：拒绝
  for (const [label, tg] of [
    ['fractionalMs', { minOwnCash: 0, gateUpdatedAtMs: T + 0.5, gateUpdatedAt: new Date(T).toISOString() }],
    ['badIso', { minOwnCash: 0, gateUpdatedAtMs: T, gateUpdatedAt: 'not-a-date' }],
    ['badMs', { minOwnCash: 0, gateUpdatedAtMs: 'x', gateUpdatedAt: new Date(T - 3600_000).toISOString() }],
  ]) {
    writeRaw(dir, { ...tg, topUpdatedAt: T });
    const r = await goOf(w);
    assert.equal(r.isError, true, `${label}：不得清零发车`);
    assert.match(r.text, /出游门槛/, `${label}：应报门槛拦截`);
    assert.equal(w.st.phase, 'home', `${label}：不得发车`);
    assert.deepEqual(w.st.lifeTravelGatePolicy, { minOwnCash: 2000, syncedAtMs: T - 10, lifeSeen: true }, `${label}：持久正门槛保持 2000`);
  }

  // 一致双字段严格更新：可降到 1000
  writeGate(dir, { ownCash: 1500, minOwnCash: 1000, updatedAtMs: T + 1 });
  const rLower = await goOf(w);
  assert.notEqual(rLower.isError, true, `一致双字段严格更新降到 1000 应放行 1500：${rLower.text}`);
  assert.deepEqual(w.st.lifeTravelGatePolicy, { minOwnCash: 1000, syncedAtMs: T + 1, lifeSeen: true });
  // 重置回 home，再用一致双字段严格更新清零
  w.st = { ...w.st, phase: 'home', hereId: 'lanzhou', leg: null };
  writeGate(dir, { ownCash: 1500, minOwnCash: 0, updatedAtMs: T + 2 });
  const rClear = await goOf(w);
  assert.notEqual(rClear.isError, true, `一致双字段严格更新清零应放行：${rClear.text}`);
  assert.deepEqual(w.st.lifeTravelGatePolicy, { minOwnCash: 0, syncedAtMs: T + 2, lifeSeen: true });

  // 单边仅 updatedAtMs（无 updatedAt）旧兼容仍按严格更新降档
  {
    const dir2 = mkdtempSync(join(tmpdir(), 'jr-gate-msonly-'));
    writeGate(dir2, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T - 10 });
    const { w: w2 } = makeWorld({ dir: dir2, cfg: DECOUPLED });
    assert.equal((await goOf(w2)).isError, true);
    writeRaw(dir2, { minOwnCash: 1000, gateUpdatedAtMs: T });
    const r = await goOf(w2);
    assert.notEqual(r.isError, true, `单边 updatedAtMs 严格更新应放行：${r.text}`);
    assert.deepEqual(w2.st.lifeTravelGatePolicy, { minOwnCash: 1000, syncedAtMs: T, lifeSeen: true });
  }
});

test('P1 门槛合法严格更新：可降到 1000 或清零；gate.updatedAtMs 缺失时回退 gate.updatedAt', async () => {
  const goOf = (w) => w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
  // 严格更新降到 1000：1500 放行，策略 1000；删文件重启仍守 1000
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-lower-'));
    writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T - 10 });
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    assert.equal((await goOf(w)).isError, true);
    writeGate(dir, { ownCash: 1500, minOwnCash: 1000, updatedAtMs: T });
    const r = await goOf(w);
    assert.notEqual(r.isError, true, `严格更新降到 1000 应放行 1500：${r.text}`);
    assert.equal(w.st.lifeTravelGatePolicy?.minOwnCash, 1000);
    assert.equal(w.st.lifeTravelGatePolicy?.syncedAtMs, T);
    rmSync(join(dir, 'life-public.json'), { force: true });
    const u = makeWorld({ dir, cfg: DECOUPLED }).w;
    await u.start(makeHost([]));
    const r2 = await u.tools().find((t) => t.name === 'journey_go_to').handler({ city: '北京' });
    assert.equal(r2.isError, true);
    assert.match(r2.text, /¥1000/);
    assert.equal(u.st.lifeTravelGatePolicy?.minOwnCash, 1000);
  }
  // 严格更新清零（仅 gate.updatedAt 有效，updatedAtMs 缺失）：放行，重启按已明确不限制放行
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-clear-'));
    writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T - 10 });
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    assert.equal((await goOf(w)).isError, true);
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      updatedAt: new Date(T).toISOString(),
      ledger: { cash: 6500, ownCash: 1500, allowanceCash: 5000, travelAllowance: 12000, currency: 'CNY' },
      travelGate: { minOwnCash: 0, updatedAt: new Date(T).toISOString() },
    }), 'utf8');
    const r = await goOf(w);
    assert.notEqual(r.isError, true, `合法严格更新清零后应放行：${r.text}`);
    assert.equal(w.st.lifeTravelGatePolicy?.minOwnCash, 0);
    assert.equal(w.st.lifeTravelGatePolicy?.syncedAtMs, T);
    rmSync(join(dir, 'life-public.json'), { force: true });
    const u = makeWorld({ dir, cfg: DECOUPLED }).w;
    await u.start(makeHost([]));
    u.st = { ...u.st, phase: 'home', hereId: 'lanzhou', leg: null };
    const r2 = await goOf(u);
    assert.notEqual(r2.isError, true, `已明确不限制后文件缺失应放行：${r2.text}`);
    assert.equal(u.st.phase, 'traveling');
  }
});

test('P1 save 失败保持 dirty：恢复后同快照/同值重试落盘，仅 writePublic 也可重试，冷启仍守 2000', async () => {
  const goOf = (w) => w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
  const policy = { minOwnCash: 2000, syncedAtMs: T - 10, lifeSeen: true };
  // 拒单路径：注入一次 EIO，恢复后同一快照再次拒单必须重试 store.save
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-badsave-'));
    writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T - 10 });
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    const realSave = w.store.save.bind(w.store);
    w.store.save = () => 'EIO';
    const r1 = await goOf(w);
    assert.equal(r1.isError, true);
    assert.equal(w.st.phase, 'home');
    assert.equal(new StateStore(dir).load('lanzhou').state.lifeTravelGatePolicy ?? null, null, '首次 save 失败不应假装已落盘');
    w.store.save = realSave;
    const r2 = await goOf(w);
    assert.equal(r2.isError, true, '同快照再次拒单');
    assert.deepEqual(new StateStore(dir).load('lanzhou').state.lifeTravelGatePolicy, policy, '恢复 save 后必须重试落盘');
    rmSync(join(dir, 'life-public.json'), { force: true });
    const u = makeWorld({ dir, cfg: DECOUPLED }).w;
    await u.start(makeHost([]));
    const r3 = await goOf(u);
    assert.equal(r3.isError, true, '删公开文件冷启后仍守 2000');
    assert.match(r3.text, /同步文件缺失/);
    assert.equal(u.st.phase, 'home');
    assert.equal(u.st.lifeTravelGatePolicy?.minOwnCash, 2000);
  }
  // 仅 writePublic 路径：同样 dirty 重试
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-badsave-pub-'));
    writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T - 10 });
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    const realSave = w.store.save.bind(w.store);
    w.store.save = () => 'EIO';
    w.writePublic();
    assert.equal(new StateStore(dir).load('lanzhou').state.lifeTravelGatePolicy ?? null, null);
    w.store.save = realSave;
    w.writePublic();
    assert.deepEqual(new StateStore(dir).load('lanzhou').state.lifeTravelGatePolicy, policy);
    rmSync(join(dir, 'life-public.json'), { force: true });
    const u = makeWorld({ dir, cfg: DECOUPLED }).w;
    await u.start(makeHost([]));
    const r = await goOf(u);
    assert.equal(r.isError, true);
    assert.match(r.text, /同步文件缺失/);
  }
  // 成功写入冷启对照
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-goodsave-'));
    writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: T - 10 });
    const { w } = makeWorld({ dir, cfg: DECOUPLED });
    assert.equal((await goOf(w)).isError, true);
    assert.deepEqual(new StateStore(dir).load('lanzhou').state.lifeTravelGatePolicy, policy);
    rmSync(join(dir, 'life-public.json'), { force: true });
    const u = makeWorld({ dir, cfg: DECOUPLED }).w;
    await u.start(makeHost([]));
    const r = await goOf(u);
    assert.equal(r.isError, true);
    assert.match(r.text, /同步文件缺失/);
  }
});

test('单50复验 P1 严格日历/整数毫秒：非法日与亚毫秒不得清零/降档，合法闰日与等价时区可用，冷启仍守 2000', async () => {
  const T0 = new Date('2026-03-01T04:00:00Z');
  const t0 = T0.getTime();
  // 纯解析：真实日历、闰年、整数毫秒、等价时区
  assert.equal(parseStrictIsoUtcMs('2026-02-29T04:00:00.000Z'), null, '2026 非闰年 2 月 29 日必须拒绝');
  assert.equal(parseStrictIsoUtcMs('2028-02-29T04:00:00.000Z'), Date.parse('2028-02-29T04:00:00.000Z'), '2028 闰日合法');
  assert.equal(parseStrictIsoUtcMs('2026-03-01T04:00:00Z'), t0, '无小数秒合法');
  assert.equal(parseStrictIsoUtcMs('2026-03-01T12:00:00.000+08:00'), t0, '+08:00 等价时刻');
  assert.equal(parseStrictIsoUtcMs('2026-03-01T04:00:00.5Z'), t0 + 500, '1 位小数按百毫秒');
  assert.equal(parseStrictIsoUtcMs('2026-03-01T04:00:00.0009Z'), null, '非零亚毫秒必须拒绝');
  assert.equal(parseStrictIsoUtcMs('2026-03-01T04:00:00.0000Z'), null, '4 位小数保守拒绝');
  assert.equal(parseStrictIsoUtcMs('2026-03-01T24:00:00.000Z'), null, '24 点非法');
  assert.equal(parseStrictIsoUtcMs('2026-13-01T04:00:00.000Z'), null, '13 月非法');
  assert.equal(parseStrictIsoUtcMs('17 Dec 2026 04:00:00 GMT'), null, '非 ISO 字符串拒绝');
  assert.equal(parseStrictIsoUtcMs('2026-03-01T04:00:00.000'), null, '缺时区拒绝');

  const goAt = (w) => w.tools().find((t) => t.name === 'journey_go_to').handler({ city: '西安' });
  const writeRawGate = (dir, gate, topIso = T0.toISOString()) => {
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      updatedAt: topIso,
      ledger: { cash: 6500, ownCash: 1500, allowanceCash: 5000, travelAllowance: 12000, currency: 'CNY' },
      travelGate: gate,
    }), 'utf8');
  };
  const bootAt = (dir) => {
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://meet.test', restDays: 0, ...DECOUPLED },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => T0,
    });
    w.host = makeHost([]);
    w.bootedAt = t0 - 10 * 60_000;
    w.st = { ...w.st, phase: 'home', hereId: 'lanzhou', restingUntil: null, restUntil: null, spent: 0, earned: 0, returning: false };
    return w;
  };
  const lockAtT = (dir) => {
    writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: t0 - 10 });
    const w = bootAt(dir);
    return w;
  };
  for (const [label, gate] of [
    ['impossibleDayBoth', { minOwnCash: 0, updatedAtMs: t0, updatedAt: '2026-02-29T04:00:00.000Z' }],
    ['impossibleDayOnly', { minOwnCash: 0, updatedAt: '2026-02-29T04:00:00.000Z' }],
    ['impossibleDayLower', { minOwnCash: 1000, updatedAtMs: t0, updatedAt: '2026-02-29T04:00:00.000Z' }],
    ['subMsBoth', { minOwnCash: 0, updatedAtMs: t0, updatedAt: '2026-03-01T04:00:00.0009Z' }],
    ['subMsOnly', { minOwnCash: 0, updatedAt: '2026-03-01T04:00:00.0009Z' }],
    ['invalidDayOnly', { minOwnCash: 0, updatedAt: '2026-12-32T04:00:00.000Z' }],
    ['legacyString', { minOwnCash: 0, updatedAtMs: t0, updatedAt: '17 Dec 2026 04:00:00 GMT' }],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), `jr-gate-strict-${label}-`));
    try {
      const w = lockAtT(dir);
      assert.equal((await goAt(w)).isError, true, `${label} 前提应先由 2000 拒绝`);
      assert.deepEqual(w.st.lifeTravelGatePolicy, { minOwnCash: 2000, syncedAtMs: t0 - 10, lifeSeen: true });
      writeRawGate(dir, gate);
      const r = await goAt(w);
      assert.equal(r.isError, true, `${label}：非法时间戳不得放行`);
      assert.equal(w.st.phase, 'home');
      assert.deepEqual(w.st.lifeTravelGatePolicy, { minOwnCash: 2000, syncedAtMs: t0 - 10, lifeSeen: true }, `${label}：不降档不清零`);
      rmSync(join(dir, 'life-public.json'), { force: true });
      const u = bootAt(dir);
      await u.start(makeHost([]));
      const cold = await goAt(u);
      assert.equal(cold.isError, true, `${label}：冷启仍守 2000`);
      assert.equal(u.st.lifeTravelGatePolicy?.minOwnCash, 2000);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  // 合法等价时区与闰日（用 2028-02-29 冻结时钟）严格更新可清零/降档
  {
    const T2028 = new Date('2028-02-29T04:00:00Z');
    const t28 = T2028.getTime();
    const dir = mkdtempSync(join(tmpdir(), 'jr-gate-leap-'));
    try {
      writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: t28 - 10 });
      const w = new JourneyWorld({
        cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://meet.test', restDays: 0, ...DECOUPLED },
        dataDir: dir, botName: '大肥鱼', now: () => T2028,
      });
      w.host = makeHost([]);
      w.bootedAt = t28 - 10 * 60_000;
      w.st = { ...w.st, phase: 'home', hereId: 'lanzhou', restingUntil: null, restUntil: null, spent: 0, earned: 0, returning: false };
      assert.equal((await goAt(w)).isError, true);
      // 共存：updatedAtMs 整毫秒 + +08:00 等价 ISO（同一时刻）
      writeRawGate(dir, { minOwnCash: 1000, updatedAtMs: t28, updatedAt: '2028-02-29T12:00:00.000+08:00' }, T2028.toISOString());
      const r = await goAt(w);
      assert.notEqual(r.isError, true, `合法闰日+等价时区应放行：${r.text}`);
      assert.equal(w.st.lifeTravelGatePolicy?.minOwnCash, 1000);
      assert.equal(w.st.lifeTravelGatePolicy?.syncedAtMs, t28);
      // 单 ISO +08:00 同刻严格更新清零
      w.st = { ...w.st, phase: 'home', hereId: 'lanzhou', leg: null };
      writeRawGate(dir, { minOwnCash: 0, updatedAt: '2028-02-29T12:00:00.001+08:00' }, T2028.toISOString());
      const r2 = await goAt(w);
      assert.notEqual(r2.isError, true, `单 ISO 等价时区清零应放行：${r2.text}`);
      assert.equal(w.st.lifeTravelGatePolicy?.minOwnCash, 0);
      // 单 ISO 非法日（2028 闰年不存在 2 月 30 日）拒绝
      w.st = { ...w.st, phase: 'home', hereId: 'lanzhou', leg: null };
      writeGate(dir, { ownCash: 1500, minOwnCash: 2000, updatedAtMs: t28 + 10 });
      assert.equal((await goAt(w)).isError, true);
      w.st = { ...w.st, phase: 'home', hereId: 'lanzhou', leg: null };
      writeRawGate(dir, { minOwnCash: 0, updatedAt: '2028-02-30T04:00:00.000Z' }, T2028.toISOString());
      const r3 = await goAt(w);
      assert.equal(r3.isError, true, '2028-02-30 非法日必须拒绝');
      assert.equal(w.st.lifeTravelGatePolicy?.minOwnCash, 2000);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});
