/**
 * 单 41 集成栈终审 4 个 P1 修复回归：
 * 1) activeReturnHome 返回 City（不再误读 .city）—— 中途搬家后回家/改道方向正确、回执不露英文 id；
 * 2) 面板 away_depart 中文问答文案 + 首页中文三档发车模式选择器（真实消费 snapshot 字段）；
 * 3) 低 ownCash 在途非回家改道先过门槛，拒绝时原腿/票/账原样保留；回家仍无条件豁免；
 * 4) 正常 tick 收口在途 life 原票/租车终态回执并清无主历史回执，未知状态不归档。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, readdirSync, mkdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const { transportBuyId, transportCarId } = await import('../src/life-pending.ts');

const NOW = new Date('2026-12-21T02:00:00Z'); // 成都 10:00
const silent = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };
const fakeHost = (events = []) => ({
  log: silent,
  pushEvent: async (e) => { events.push(e); return { ...e, blobs: [] }; },
  pushDeferred() {},
  store: {},
  drainPendingEvents: async () => [],
});

function seed(dir, extra = {}) {
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    lastSeenAt: NOW.toISOString(),
    ...extra,
  });
}

function makeLeg(extra = {}) {
  return {
    id: 'leg-audit-1',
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
    fare: 300,
    ticketFare: 300,
    ...extra,
  };
}

async function boot(dir, cfgExtra = {}, clock = { now: NOW }, events = []) {
  const world = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...cfgExtra },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => clock.now,
  });
  await world.start(fakeHost(events));
  return world;
}

function writeGate(dir, { ownCash = 1500, minOwnCash = 2000, updatedAtMs = NOW.getTime() } = {}) {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    updatedAt: new Date(updatedAtMs).toISOString(),
    ledger: { cash: ownCash + 5000, ownCash, allowanceCash: 5000, travelAllowance: 12000, currency: 'CNY' },
    travelGate: { minOwnCash, updatedAt: new Date(updatedAtMs).toISOString(), updatedAtMs },
  }), 'utf8');
}

/* ==================== P1-① activeReturnHome ==================== */

test('P1-① 中途搬家后：回兰州按冻结本趟的家即时返回，回执中文且零英文 id 泄漏', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-home-'));
  try {
    const leg = makeLeg({ paidVia: 'untracked', ticketFare: 0, fare: 0, departedRealMs: NOW.getTime() - 5 * 60_000 });
    seed(dir, {
      phase: 'traveling', hereId: 'chengdu', homeId: 'shanghai', tripHomeId: 'lanzhou', leg,
    });
    // homeCity 留空 → resolveHome 认 pinned homeId=shanghai（中途搬家后的新常住地）。
    const w = await boot(dir, {
      homeCity: '', moneyEnabled: false, willingnessEnabled: false, payFromLife: false, departMode: 'auto',
    });
    assert.equal(w.cityOrNull('shanghai')?.name, '上海');
    const r = await w.goTo('兰州', '');
    assert.equal(r.isError, undefined, String(r.text));
    assert.equal(w.st.phase, 'home', '回兰州应真的回家，不应开一段去兰州的新腿');
    assert.equal(w.st.hereId, 'lanzhou');
    assert.equal(w.st.leg, null);
    assert.match(r.text, /兰州/, '回执应写中文城名');
    assert.doesNotMatch(r.text, /lanzhou/i, '回执不得漏英文 id');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('P1-① 中途搬家后：去上海应改道去上海，不会被误判成回家送回兰州', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-redirect-'));
  try {
    const leg = makeLeg({ paidVia: 'untracked', ticketFare: 0, fare: 0, departedRealMs: NOW.getTime() - 5 * 60_000 });
    seed(dir, {
      phase: 'traveling', hereId: 'chengdu', homeId: 'shanghai', tripHomeId: 'lanzhou', leg,
    });
    const w = await boot(dir, {
      homeCity: '', moneyEnabled: false, willingnessEnabled: false, payFromLife: false, departMode: 'auto',
    });
    const r = await w.goTo('上海', '');
    assert.equal(r.isError, undefined, String(r.text));
    assert.equal(w.st.phase, 'traveling', '去上海应开新改道腿');
    assert.equal(w.st.leg?.fromId, 'chengdu');
    assert.equal(w.st.leg?.toId, 'shanghai', '应改道去上海，不能当成回家送回兰州');
    assert.notEqual(w.st.hereId, 'lanzhou');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ==================== P1-② 面板问答与三档发车 UI ==================== */

test('P1-② 面板 away_depart：回家带中文家名、异地换城带目标城，均补全中文问句', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-ask-'));
  try {
    seed(dir, {
      phase: 'staying', hereId: 'chengdu', homeId: 'shanghai', tripHomeId: 'lanzhou',
      ask: { kind: 'away_depart', cityId: '', days: null, inviteId: null, withPet: null, note: null, askedAt: NOW.toISOString() },
    });
    const w = await boot(dir, { homeCity: '', moneyEnabled: false, willingnessEnabled: false, departMode: 'ask_user' });
    const ret = w.uiSnapshot().ask;
    assert.equal(ret.kind, 'away_depart');
    assert.equal(ret.city, '兰州', '回家确认应显示冻结的本趟家名');
    assert.match(ret.line, /回兰州/, `回家问句缺中文家名：${ret.line}`);
    assert.doesNotMatch(ret.line, /去。|去\s*。|，去。/);

    const dir2 = mkdtempSync(join(tmpdir(), 'jr-audit-ask2-'));
    try {
      seed(dir2, {
        phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou',
        ask: { kind: 'away_depart', cityId: 'xian', days: null, inviteId: null, withPet: null, note: null, askedAt: NOW.toISOString() },
      });
      const w2 = await boot(dir2, { moneyEnabled: false, willingnessEnabled: false, departMode: 'ask_user' });
      const away = w2.uiSnapshot().ask;
      assert.equal(away.kind, 'away_depart');
      assert.equal(away.city, '西安');
      assert.match(away.line, /去西安/, `异地确认缺目标城：${away.line}`);
      assert.doesNotMatch(away.line, /想出门了，去。/);
    } finally { rmSync(dir2, { recursive: true, force: true }); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ---------------- 最小 DOM 桩（同 test/ui-smoke.mjs 口径） ---------------- */
class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.className = '';
    this.textContent = '';
    this.dataset = {};
    this.handlers = {};
    this.style = {};
    this.hidden = false;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (n == null) continue;
      this.children.push(typeof n === 'string' ? new FakeNode('#text') : n);
    }
  }
  appendChild(n) { this.append(n); return n; }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(k, v) { this[k] = v; }
  addEventListener(type, fn) {
    (this.handlers[type] || (this.handlers[type] = [])).push(fn);
  }
  get text() {
    if (this.children.length === 0) return this.textContent;
    return this.children.map((c) => c.text ?? '').join('');
  }
  find(pred) {
    if (pred(this)) return this;
    for (const c of this.children) {
      const hit = c.find?.(pred);
      if (hit) return hit;
    }
    return null;
  }
  all(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) c.all?.(pred, out);
    return out;
  }
}

function installDom() {
  const prevDocument = globalThis.document;
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, writable: true, value: { clipboard: { writeText: async () => {} } },
  });
  globalThis.document = {
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (s) => {
      const n = new FakeNode('#text');
      n.textContent = String(s);
      return n;
    },
  };
  return () => {
    globalThis.document = prevDocument;
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    else delete globalThis.navigator;
  };
}

const UI_BASE = {
  dateKey: '2026-10-31',
  clock: '19:50',
  tzLabel: 'UTC+8',
  clockDriftMs: 0,
  weatherOutOfRange: false,
  mode: 'home',
  place: { id: 'lanzhou', name: '兰州', region: '甘肃', tz: 'Asia/Shanghai', lat: 36.06, lon: 103.83 },
  feeling: '',
  weather: '',
  leg: null,
  lodging: null,
  sunrise: null,
  timeline: [],
  trip: { days: 0, visited: 0, spent: 0, budget: 0, moneyOn: false },
  diary: { dir: '', days: 0, problem: null },
  photos: [],
  home: '兰州',
  tripHome: '兰州',
  speed: 1,
  guideSeen: true,
  version: '0.0.0',
  feedbackEmail: '',
  canDepart: true,
  restUntil: null,
  homeChanged: false,
  departMode: 'ask_user',
  departModeLabel: '出发前先问我',
  departModeOptions: [
    { value: 'pet_decide', label: '由鱼自主决定' },
    { value: 'ask_user', label: '出发前先问我' },
    { value: 'auto', label: '按天自动发车（旧模式）' },
  ],
  ask: {
    kind: 'away_depart',
    city: '兰州',
    line: '按昨天说好的，今天该回家了 —— 回兰州。让我走吗？',
  },
};

function makeCtx(root, invoke, setConfig) {
  return {
    pageId: 'world:journey',
    panelId: 'now',
    language: 'zh',
    root,
    signal: { aborted: false, addEventListener() {} },
    invoke,
    invokeBinary: async () => new Blob(),
    pickPath: async () => null,
    setConfig,
    interval: () => ({ dispose() {} }),
    timeout: () => ({ dispose() {} }),
    frame: () => ({ dispose() {} }),
    own: (d) => d,
    memo: { get: (_k, f) => f, set() {} },
    guardLeave: () => ({ dispose() {} }),
    scope: {},
    mountSlot: async () => ({ dispose() {} }),
    ui: {},
    refresh: async () => {},
  };
}

test('P1-② dist/webui.js 首页渲染中文三档发车选择器（改配置保存 departMode）+ "?" 说明 + away_depart 文案', async () => {
  const restore = installDom();
  try {
    const bundle = (await import(`../dist/webui.js?audit=${Date.now()}`)).default;
    const root = new FakeNode('div');
    const setCalls = [];
    const ctx = makeCtx(
      root,
      async () => UI_BASE,
      async (grp, vals) => { setCalls.push({ grp, vals }); return ''; },
    );
    await bundle.panels.now.mount(ctx);

    const sel = root.find((n) => n.tagName === 'SELECT');
    assert.ok(sel, '首页应渲染发车模式选择器');
    const opts = sel.all((n) => n.tagName === 'OPTION');
    assert.deepEqual(opts.map((o) => o.textContent), ['由鱼自主决定', '出发前先问我', '按天自动发车（旧模式）']);
    assert.equal(opts.find((o) => o.value === 'ask_user')?.selected, true, '当前模式应对应 s.departMode');
    assert.ok(root.find((n) => n.tagName === 'SUMMARY' && n.textContent === '?'), '缺「?」说明入口');
    assert.match(root.text, /发车模式/);
    assert.match(root.text, /出发前先问我：/);
    assert.match(root.text, /按昨天说好的，今天该回家了 —— 回兰州。让我走吗？/, 'away_depart 问句应真渲染');
    assert.equal(root.find((n) => n.tagName === 'INPUT' && n.type === 'checkbox'), null, '旧 askBeforeDepart 复选框应已移除');

    sel.value = 'auto';
    await sel.handlers.change[0]();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(setCalls.length, 1, `setConfig 调用次数不对：${JSON.stringify(setCalls)}`);
    assert.equal(setCalls[0].grp, 'journey.pace');
    assert.equal(setCalls[0].vals['worlds.journey.departMode'], 'auto');
    assert.equal('worlds.journey.askBeforeDepart' in setCalls[0].vals, false);
  } finally { restore(); }
});

test('P1-② dist/webui.js 源码已消费 departMode 字段并移除旧 askBeforeDepart 复选框', () => {
  const src = readFileSync(new URL('../dist/webui.js', import.meta.url), 'utf8');
  assert.match(src, /s\.departModeOptions/);
  assert.match(src, /s\.departMode\b/);
  assert.match(src, /s\.departModeLabel/);
  assert.match(src, /worlds\.journey\.departMode/);
  assert.doesNotMatch(src, /worlds\.journey\.askBeforeDepart/);
  assert.doesNotMatch(src, /s\.askBeforeDepart/);
});

/* ==================== P1-③ 低自有资金非回家改道 ==================== */

test('P1-③ 低 ownCash 在途改道去非家城：先拦门槛，保留原腿/票/账，不写 pendingLegRedirect', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-gate-'));
  try {
    const leg = makeLeg({ paidVia: 'local', ticketFare: 300, fare: 300, carFare: 0, departedRealMs: NOW.getTime() - 5 * 60_000 });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 300, leg });
    writeGate(dir);
    const w = await boot(dir, {
      moneyEnabled: false, willingnessEnabled: false, payFromLife: false, departMode: 'auto',
    });
    const beforeSpent = w.st.spent;
    const r = await w.goTo('北京', '');
    assert.equal(r.isError, true);
    assert.match(r.text, /还差 ¥500|自有资金/, `应返回门槛原因：${r.text}`);
    assert.equal(w.st.phase, 'traveling', '拒绝后应仍在途');
    assert.equal(w.st.leg?.id, leg.id, '原腿必须原样保留');
    assert.equal(w.st.leg?.toId, 'xian');
    assert.equal(w.st.pendingLegCancel ?? null, null, '不得创建撤改锁');
    assert.equal(w.st.pendingLegRedirect ?? null, null, '不得留下会每拍重试的改道意图');
    assert.equal(w.st.spent, beforeSpent, '不得先冲减/退款');
    const pendingDir = join(dir, 'life-pending');
    const transportFiles = existsSync(pendingDir)
      ? readdirSync(pendingDir).filter((f) => f.startsWith('lp-tr-'))
      : [];
    assert.deepEqual(transportFiles, [], '不得先写退款/新票文件');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('P1-③ 同样的低 ownCash 下回家目标仍无条件豁免（能撤改回兰州）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-gate-home-'));
  try {
    const leg = makeLeg({ paidVia: 'local', ticketFare: 300, fare: 300, carFare: 0, departedRealMs: NOW.getTime() - 5 * 60_000 });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 300, leg });
    writeGate(dir);
    const w = await boot(dir, {
      moneyEnabled: false, willingnessEnabled: false, payFromLife: false, departMode: 'auto',
    });
    assert.equal(w.lifeTravelGateCheck('go_to').ok, false, '前提：门槛确实在硬拦');
    const r = await w.goTo('兰州', '');
    assert.equal(r.isError, undefined, String(r.text));
    assert.equal(w.st.phase, 'home');
    assert.equal(w.st.hereId, 'lanzhou');
    assert.equal(w.st.leg, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ==================== P1-④ 正常巡检收口原票/租车终态回执 ==================== */

test('P1-④ 正常 tick/到站不撤改：life 原票+租车终态先落盘再归档，历史无主回执清走，未知状态不动', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-audit-receipts-'));
  try {
    const legId = 'leg-tick-receipt';
    const buyId = transportBuyId(legId);
    const carId = transportCarId(legId);
    const leg = makeLeg({
      id: legId, paidVia: 'life', spendPendingId: buyId, origTicketStatus: 'pending',
      carSpendPendingId: carId, origCarStatus: 'pending', carFare: 600,
      departedRealMs: NOW.getTime(), arriveAt: new Date(NOW.getTime() + 8 * 3_600_000).toISOString(),
    });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', tripHomeId: 'lanzhou', spent: 900, leg });
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
      schema: 2,
      updatedAt: NOW.toISOString(),
      ledger: { cash: 5000, ownCash: 5000, allowanceCash: 0, travelAllowance: 12000, currency: 'CNY' },
      pendingPayments: {
        [buyId]: { ownPaid: 300, allowancePaid: 0 },
        [carId]: { ownPaid: 0, allowancePaid: 600 },
      },
    }), 'utf8');
    const receiptsDir = join(dir, 'life-pending', 'receipts');
    mkdirSync(receiptsDir, { recursive: true });
    writeFileSync(join(receiptsDir, `${buyId}.json`), JSON.stringify({
      pendingId: buyId, status: 'applied', kind: 'travel_basic', ownPaid: 300, allowancePaid: 0, settledAtMs: NOW.getTime(),
    }));
    writeFileSync(join(receiptsDir, `${carId}.json`), JSON.stringify({
      pendingId: carId, status: 'applied', kind: 'travel_basic', ownPaid: 0, allowancePaid: 600, settledAtMs: NOW.getTime(),
    }));
    // 历史已结清腿的无主原票/租车终态回执 + 未知状态回执（绝不归档未知状态）
    const staleBuy = transportBuyId('leg-old-settled');
    const staleCar = transportCarId('leg-old-settled');
    writeFileSync(join(receiptsDir, `${staleBuy}.json`), JSON.stringify({
      pendingId: staleBuy, status: 'applied', kind: 'travel_basic', ownPaid: 100, allowancePaid: 0,
    }));
    writeFileSync(join(receiptsDir, `${staleCar}.json`), JSON.stringify({
      pendingId: staleCar, status: 'rejected', kind: 'travel_basic', reason: 'old',
    }));
    const unknownFile = join(receiptsDir, `${transportBuyId('leg-unknown')}.json`);
    writeFileSync(unknownFile, JSON.stringify({
      pendingId: transportBuyId('leg-unknown'), status: 'mystery', kind: 'travel_basic',
    }));

    const clock = { now: NOW };
    const w = await boot(dir, {
      moneyEnabled: true, payFromLife: true, departMode: 'auto', willingnessEnabled: false,
    }, clock);

    await w.tick();
    // 1) 状态份额先落盘（tick 返回后磁盘也可读回）
    const disk = new StateStore(dir).load('lanzhou').state;
    assert.equal(disk.leg?.origTicketStatus, 'applied');
    assert.equal(disk.leg?.origCarStatus, 'applied');
    assert.equal(disk.leg?.ownPaid, 300);
    assert.equal(disk.leg?.allowancePaid, 0);
    assert.equal(disk.leg?.carOwnPaid, 0);
    assert.equal(disk.leg?.carAllowancePaid, 600);
    assert.equal(w.st.leg?.origTicketStatus, 'applied');
    // 2) 已结清回执进 done，顶层 receipts 无 lp-tr-* 残渣（未知状态保留）
    const topAfterTick = readdirSync(receiptsDir).filter((f) => f.endsWith('.json'));
    assert.deepEqual(topAfterTick, [`${transportBuyId('leg-unknown')}.json`], `不应残留已知 lp-tr-*：${topAfterTick.join(',')}`);
    assert.equal(existsSync(unknownFile), true, '未知状态回执不得归档');
    const doneAfterTick = readdirSync(join(receiptsDir, 'done')).sort();
    assert.deepEqual(doneAfterTick, [`${buyId}.json`, `${carId}.json`, `${staleBuy}.json`, `${staleCar}.json`].sort());

    // 3) 幂等：再跑一拍不重复归档/改动
    await w.tick();
    assert.deepEqual(readdirSync(join(receiptsDir, 'done')).sort(), doneAfterTick);
    assert.equal(existsSync(unknownFile), true);
    assert.equal(w.st.leg?.origTicketStatus, 'applied');

    // 4) 正常到站（非撤改）后 leg 清掉，仍零 lp-tr-* 残留
    clock.now = new Date(NOW.getTime() + 9 * 3_600_000);
    await w.tick();
    assert.equal(w.st.leg, null, '到站应清腿');
    assert.equal(w.st.phase, 'staying');
    const residue = readdirSync(receiptsDir).filter((f) => f.startsWith('lp-tr-') && f !== `${transportBuyId('leg-unknown')}.json`);
    assert.deepEqual(residue, [], `到站后 receipts 顶层仍残留：${residue.join(',')}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
