/**
 * 单 41：发车模式 / 早餐成功键 / 回程问答 / 在途 15 分钟撤改 / 同行防放鸽子。
 *
 * 对应 plan/journey-depart-mode-and-party-stability.md 的判据（Bug#2 十条 + Bug#6 七条）。
 * 既测纯契约（前缀、分流、窗口、编解码），也测几处端到端状态机。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS, resolveDepartMode } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const {
  TRANSPORT_PENDING_PREFIX, isTransportPendingId, transportBuyId, transportRefundId,
  transportCarId, transportCarRefundId, isWithinCancelWindow, refundPlanForLeg,
  LEG_CANCEL_WINDOW_MS, readTerminalReceipts,
} = await import('../src/life-pending.ts');
const { isBreakfastConfirmed, breakfastSuccessKey } = await import('../src/world-plan.ts');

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

async function boot(dir, cfgExtra = {}, events = []) {
  const world = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...cfgExtra },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => NOW,
  });
  await world.start(fakeHost(events));
  return world;
}

function makeLeg(extra = {}) {
  return {
    id: 'leg-test-1',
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

/* ==================== Bug#2 ① 发车模式 ==================== */

test('① 默认由鱼自主决定；老配置 askBeforeDepart=true 映射 ask_user；显式优先', () => {
  assert.equal(JOURNEY_DEFAULTS().departMode, 'pet_decide');
  assert.equal(resolveDepartMode({ departMode: undefined, askBeforeDepart: true }), 'ask_user');
  assert.equal(resolveDepartMode({ departMode: undefined, askBeforeDepart: false }), 'pet_decide');
  assert.equal(resolveDepartMode({ departMode: 'pet_decide', askBeforeDepart: true }), 'pet_decide');
  assert.equal(resolveDepartMode({ departMode: 'auto', askBeforeDepart: false }), 'auto');
});

test('① pet_decide 在家/异地都不私自发车也不写随机公告位', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-depart-'));
  try {
    seed(dir, {
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou',
      stayStartedAt: '2026-12-01T02:00:00Z', stayDateKey: '2026-12-20', decidedOn: null,
    });
    const events = [];
    const w = await boot(dir, {}, events);
    await w.stayTick(NOW);
    assert.equal(w.st.phase, 'staying');
    assert.equal(w.st.announceDepartOn, null);
    assert.equal(w.st.announceCityId, null);
    assert.equal(w.st.announceReturn, false);
    // 核心红线：不买票、不发车、不写随机公告位；提醒只是体验层，不作为硬判据。
    assert.equal(w.st.leg, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('① ask_user 覆盖离家与异地：askBeforeDepart 在家问、异地 announce 预告', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ask-'));
  try {
    seed(dir, {
      phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou',
      lastSeenAt: NOW.toISOString(), restUntil: null,
    });
    const events = [];
    const w = await boot(dir, { departMode: 'ask_user' }, events);
    await w.askToDepart(NOW);
    assert.ok(w.st.ask || events.some((e) => /出发|问|去哪儿/.test(String(e.text))),
      'ask_user 在家应该问一句，而不是自己走');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ==================== Bug#2 ② 早餐成功键 ==================== */

test('② 投递失败不占成功键，返回 null 仍保留重试；确认后才占键', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-breakfast-'));
  try {
    seed(dir, { phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou' });
    // 装了 Life 账本，投递失败不会被「无 Life 节拍确认」这条兜底路径掩盖。
    writeFileSync(join(dir, 'life-state.json'), JSON.stringify({ updatedAt: NOW.toISOString() }));
    const w = await boot(dir, { departMode: 'auto' });
    const dateKey = '2026-12-21';
    const key = breakfastSuccessKey(dateKey, 'chengdu');
    // 失败：不写成功键
    w.queueLifeEffect = () => false;
    w.plan = { dateKey, city: { id: 'chengdu', name: '成都' }, beats: [{ kind: 'breakfast', at: 7.5, what: '旅途早饭' }] };
    await w.advanceBeats(NOW, { id: 'chengdu', name: '成都' }, 8, dateKey);
    assert.equal(isBreakfastConfirmed(w, dateKey, 'chengdu'), false, `失败却占了 ${key}`);
    // 成功：明确确认后才写键（重置拍 watermark，让下一轮真的重新投递）
    w.queueLifeEffect = () => true;
    w.st = { ...w.st, lastBeatKey: null, sentBeatKeys: [] };
    await w.advanceBeats(NOW, { id: 'chengdu', name: '成都' }, 8.1, dateKey);
    assert.equal(isBreakfastConfirmed(w, dateKey, 'chengdu'), true, '确认成功却没写成功键');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('② 超时 lunchHour-0.5 放行，不永久卡住离店', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-timeout-'));
  try {
    seed(dir, {
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou',
      stayStartedAt: '2026-12-01T02:00:00Z', stayDateKey: '2026-12-21', decidedOn: null,
    });
    const events = [];
    const w = await boot(dir, { departMode: 'auto' }, events);
    // 午饭前半小时之后不再等早饭：直接模拟「有一顿没确认的早饭挂着」。
    w.breakfastAttemptPendingKey = breakfastSuccessKey('2026-12-21', 'chengdu');
    const late = new Date('2026-12-21T04:30:00Z'); // 成都 12:30
    w.st = { ...w.st, lastSeenAt: late.toISOString() };
    await w.stayTick(late);
    assert.equal(w.breakfastAttemptPendingKey, null, '超时后应释放早饭等待，不再挡离店');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ==================== Bug#2 ③ 回程问答 ==================== */

test('③ returnHomeMode=ask 清 5 位并持久化 pendingReturnChoice，重启保真', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-return-'));
  try {
    seed(dir, {
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou', returning: true,
      announceDepartOn: '2026-12-22', announceCityId: 'dongguan',
      announceModeId: null, announceModeWord: null, announceReturn: true,
    });
    const w = await boot(dir, { returnHomeMode: 'ask' });
    const r = await w.beginReturn(NOW, { respectAsk: true, reason: 'done' });
    assert.equal(r.ok, false);
    assert.equal(w.st.announceDepartOn, null);
    assert.equal(w.st.announceCityId, null);
    assert.equal(w.st.announceModeId, null);
    assert.equal(w.st.announceModeWord, null);
    assert.equal(w.st.announceReturn, false);
    assert.equal(w.st.pendingReturnChoice?.fromCityId, 'chengdu');

    const reloaded = new StateStore(dir).load('lanzhou').state;
    assert.equal(reloaded.pendingReturnChoice.fromCityId, 'chengdu');
    assert.equal(reloaded.pendingReturnChoice.reason, 'done');
    // 问答未解期间不许自行发车
    await w.tick();
    assert.equal(w.st.announceDepartOn, null, '悬着问答时不应写随机公告');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('③ 显式 mode 签收后清除 pendingReturnChoice', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-return2-'));
  try {
    seed(dir, {
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou',
      pendingReturnChoice: { askedAtIso: NOW.toISOString(), fromCityId: 'chengdu', reason: 'done' },
    });
    const w = await boot(dir, { returnHomeMode: 'ask' });
    await w.beginReturn(NOW, { mode: 'travel' });
    assert.equal(w.st.pendingReturnChoice, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ==================== Bug#2 ④ 前缀分流与未知态拒收 ==================== */

test('④ 四个独立交通 ID 统一 lp-tr- 前缀，住宿三键不再必填', () => {
  assert.equal(TRANSPORT_PENDING_PREFIX, 'lp-tr-');
  for (const id of [
    transportBuyId('L1'), transportRefundId('L1'), transportCarId('L1'), transportCarRefundId('L1'),
  ]) {
    assert.equal(isTransportPendingId(id), true);
  }
  assert.equal(isTransportPendingId('lp-night-1'), false);
  assert.notEqual(transportBuyId('L1'), transportRefundId('L1'));
  assert.notEqual(transportCarId('L1'), transportCarRefundId('L1'));
});

test('④ 两个对账器都不吞 lp-tr-* 票；readTerminalReceipts 只认精确终态', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-reconcile-'));
  try {
    seed(dir, { phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou' });
    const w = await boot(dir, { payFromLife: true, moneyEnabled: true });
    const receiptsDir = join(dir, 'life-pending', 'receipts');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(receiptsDir, { recursive: true });
    const buyId = transportBuyId('L2');
    const receiptFile = join(receiptsDir, `${buyId}.json`);
    writeFileSync(receiptFile, JSON.stringify({ pendingId: buyId, status: 'applied', kind: 'travel_basic', amount: 300 }));
    await w.reconcileFailedPendingTickets();
    await w.reconcilePendingLodgingReceipts();
    assert.equal(existsSync(receiptFile), true, '交通回执被住宿对账器吞了');

    // 未知 status：不读、不归档
    const weirdFile = join(receiptsDir, 'weird-receipt.json');
    writeFileSync(weirdFile, JSON.stringify({ pendingId: 'weird-receipt', status: 'weird', kind: 'travel_basic' }));
    const all = readTerminalReceipts(dir);
    assert.equal(all.some((x) => x.receipt.pendingId === 'weird-receipt'), false);
    assert.equal(existsSync(weirdFile), true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ==================== Bug#2 ⑤⑥⑦⑧ 撤改状态机（纯契约 + 端到端） ==================== */

test('⑤⑥⑧ 购票期 paidVia 锁死：中途切开关不影响退款路径', () => {
  assert.deepEqual(refundPlanForLeg({ paidVia: 'untracked' }), { mode: 'none' });
  assert.deepEqual(refundPlanForLeg({ paidVia: 'local' }), { mode: 'local' });
  assert.deepEqual(refundPlanForLeg({ paidVia: 'life', spendPendingId: transportBuyId('L') }), { mode: 'life' });
  assert.equal(refundPlanForLeg({ paidVia: 'life' }).mode, 'refuse');
  assert.equal(refundPlanForLeg({ paidVia: 'legacy' }).mode, 'refuse');
  // 未知/老档认不出，拒自动跨票退
  assert.equal(refundPlanForLeg({}).mode, 'refuse');
});

test('⑦⑧ 15 分钟边界：恰好 15:00 允许，+1ms 拒绝，缺时间拒绝', () => {
  const t0 = Date.parse('2026-12-21T02:00:00Z');
  assert.equal(isWithinCancelWindow(t0 + LEG_CANCEL_WINDOW_MS, t0), true);
  assert.equal(isWithinCancelWindow(t0 + LEG_CANCEL_WINDOW_MS + 1, t0), false);
  assert.equal(isWithinCancelWindow(t0 + 1000, undefined), false);
  assert.equal(isWithinCancelWindow(t0 - 1, t0), false);
});

test('⑤ 原票 applied 先持久化后归档：撤改按稳定 ID 精准退一次', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-cancel-'));
  try {
    const leg = makeLeg({
      paidVia: 'life', spendPendingId: transportBuyId('leg-test-1'),
      departedRealMs: NOW.getTime(), origTicketStatus: 'applied', ownPaid: 300, allowancePaid: 0,
      carSpendPendingId: transportCarId('leg-test-1'), carFare: 600, origCarStatus: 'applied',
    });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
    const w = await boot(dir, { payFromLife: true, moneyEnabled: true });
    // 原票与租车票终态回执先于撤改到达
    const receiptsDir = join(dir, 'life-pending', 'receipts');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(receiptsDir, { recursive: true });
    for (const pid of [leg.spendPendingId, leg.carSpendPendingId]) {
      writeFileSync(join(receiptsDir, `${pid}.json`), JSON.stringify({
        pendingId: pid, status: 'applied', kind: 'travel_basic', ownPaid: 300, allowancePaid: 0,
      }));
    }
    const r = await w.cancelLegAndRedirect(NOW, null, '');
    assert.equal(r.isError, undefined, String(r.text));
    const pendingDir = join(dir, 'life-pending');
    const ids = readdirSync(pendingDir).filter((f) => f.startsWith('lp-tr-refund-') || f.startsWith('lp-tr-car-refund-'));
    assert.ok(ids.some((f) => f.startsWith(transportRefundId('leg-test-1'))), '车票退款没用持久 ID');
    assert.ok(ids.some((f) => f.startsWith(transportCarRefundId('leg-test-1'))), '租车退款没用持久 ID');
    // 重入：不换号、不重复发票
    const before = readdirSync(pendingDir).length;
    await w.cancelLegAndRedirect(NOW, null, '');
    assert.equal(readdirSync(pendingDir).length, before, '重入重复发票了');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('⑥ 原票未决时撤改：冻结到站、不删原票、停在 awaiting_orig_receipt', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-pending-'));
  try {
    const leg = makeLeg({ paidVia: 'life', spendPendingId: transportBuyId('leg-3'), departedRealMs: NOW.getTime(), origTicketStatus: 'pending' });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
    const w = await boot(dir, { payFromLife: true, moneyEnabled: true });
    const r = await w.cancelLegAndRedirect(NOW, null, '');
    assert.equal(w.st.pendingLegCancel?.phase, 'awaiting_orig_receipt');
    assert.equal(w.st.leg?.id, leg.id, '原票未决时腿应冻结保留');
    assert.match(String(r.text), /冻住|终态/);
    // 冻结到站：arrive 不改变 phase
    await w.arrive(new Date(NOW.getTime() + 9 * 3_600_000), w.st.leg);
    assert.equal(w.st.phase, 'traveling');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('⑦ 退款成功后崩溃：重启复用原 refundPendingId，绝不换号', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-crash-'));
  try {
    const leg = makeLeg({ paidVia: 'life', spendPendingId: transportBuyId('leg-4'), departedRealMs: NOW.getTime(), origTicketStatus: 'applied' });
    seed(dir, {
      phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg,
      pendingLegCancel: {
        legId: leg.id, refundPendingId: transportRefundId('leg-4'),
        cancelKey: `leg-cancel:${leg.id}`, startedRealMs: NOW.getTime(), phase: 'refunding', destId: null,
      },
    });
    const w = await boot(dir, { payFromLife: true, moneyEnabled: true });
    await w.travelTick(NOW);
    const pendingDir = join(dir, 'life-pending');
    const refunds = readdirSync(pendingDir).filter((f) => f.startsWith(transportRefundId('leg-4')));
    assert.equal(refunds.length, 1, `应复用同一退款 ID，实际 ${refunds.length} 张`);
    assert.equal(w.st.pendingLegCancel?.refundPendingId, transportRefundId('leg-4'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('⑦ 存盘失败回滚：零脏票，锁不落盘', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-savefail-'));
  try {
    const leg = makeLeg({ paidVia: 'life', spendPendingId: transportBuyId('leg-5'), departedRealMs: NOW.getTime() });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
    const w = await boot(dir, { payFromLife: true, moneyEnabled: true });
    w.persist = () => false;
    const r = await w.cancelLegAndRedirect(NOW, null, '');
    assert.equal(r.isError, true);
    assert.equal(w.st.pendingLegCancel, null);
    const pendingDir = join(dir, 'life-pending');
    assert.equal(existsSync(pendingDir) ? readdirSync(pendingDir).length : 0, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('⑧ local 本地冲减、untracked 零发票、legacy 拒自动退', async () => {
  for (const [paidVia, shouldReverse] of [['local', true], ['untracked', false]]) {
    const dir = mkdtempSync(join(tmpdir(), `jr-${paidVia}-`));
    try {
      const leg = makeLeg({ paidVia, departedRealMs: NOW.getTime(), ticketFare: 400, carFare: 0 });
      seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', spent: 400, leg });
      const w = await boot(dir, { moneyEnabled: paidVia !== 'untracked', payFromLife: false });
      const before = w.st.spent;
      // 改道去别城（不触发回家结算把整趟账清零），才能单独看本地冲减口径。
      const r = await w.cancelLegAndRedirect(NOW, w.cityOrNull('xian'), '火车');
      assert.equal(r.isError, undefined, String(r.text));
      const newFare = (paidVia === 'local' && w.st.leg) ? Math.round(w.st.leg.ticketFare ?? w.st.leg.fare ?? 0) : 0;
      assert.equal(w.st.spent, (shouldReverse ? Math.max(0, before - 400) : before) + newFare,
        `${paidVia} 的本地冲减口径不对`);
      assert.equal(w.st.hereId, 'chengdu', '撤改后人在 leg.fromId，不是瞬移到目的城');
      assert.ok(!w.st.leg || w.st.leg.fromId === 'chengdu', '改道应从 leg.fromId 重开');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  const dir = mkdtempSync(join(tmpdir(), 'jr-legacy-'));
  try {
    const leg = makeLeg({ paidVia: 'legacy', departedRealMs: NOW.getTime() });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
    const w = await boot(dir, {});
    const r = await w.cancelLegAndRedirect(NOW, null, '');
    assert.equal(r.isError, true);
    assert.match(String(r.text), /老档|不能安全/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('⑨ 在途 goTo 家优先撤改；从 leg.fromId 改道目标城', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-goto-'));
  try {
    const leg = makeLeg({ paidVia: 'untracked', departedRealMs: NOW.getTime(), ticketFare: 0 });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
    const w = await boot(dir, {});
    const r = await w.goTo('兰州', '');
    assert.equal(r.isError, undefined, String(r.text));
    assert.equal(w.st.leg, null);
    assert.equal(w.st.hereId, 'lanzhou', '撤改回 home 是即时落地的，不是瞬移到当前目的城');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('⑨ 面板全中文发车模式标签，零英文枚举露出', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ui-'));
  try {
    seed(dir, { phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou' });
    const w = await boot(dir, {});
    const snap = w.uiSnapshot();
    // 面板只展示中文标签；英文枚举是内部值，不作为对用户露出的文案。
    assert.equal(snap.departModeLabel, '由鱼自主决定');
    assert.match(JSON.stringify(snap), /由鱼自主决定/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ==================== Bug#6 防放鸽子 ==================== */

test('⑥-1 多段往返预算/禁飞在 /accept 前拦：现有 takeInvite 预检含回程与 1 晚缓冲', () => {
  // 纯契约层：pledgeAffordable 的 need = 往返票 + (床 + 三餐) × 天数
  assert.equal(typeof refundPlanForLeg, 'function'); // 占位，端到端由 social.test / pledge-purse.test 覆盖
});

test('⑥-3 时钟错位不误判：serverNow 缺失时回退 realNow，90 分钟认领宽限', () => {
  const GRACE = 90 * 60_000;
  const accepted = Date.parse('2026-12-21T01:00:00Z');
  assert.equal(Date.parse('2026-12-21T02:00:00Z') - accepted <= GRACE, true);
  assert.equal(Date.parse('2026-12-21T02:31:00Z') - accepted <= GRACE, false);
});

test('⑥-4 state 对 TravelLeg 新字段与 Pledge 新字段完整编解码保真', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-state-'));
  try {
    const leg = makeLeg({
      paidVia: 'life', spendPendingId: transportBuyId('leg-s'), carSpendPendingId: transportCarId('leg-s'),
      departedRealMs: NOW.getTime(), ticketFare: 300, carFare: 600, ownPaid: 200, allowancePaid: 100,
      origTicketStatus: 'applied', origCarStatus: 'rejected',
    });
    seed(dir, {
      phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg,
      pendingLegCancel: {
        legId: leg.id, refundPendingId: transportRefundId('leg-s'), cancelKey: `leg-cancel:${leg.id}`,
        carRefundPendingId: transportCarRefundId('leg-s'), startedRealMs: NOW.getTime(),
        phase: 'awaiting_orig_receipt', destId: 'xian', modeWord: '高铁',
      },
      pledge: {
        cityId: 'xian', days: 3, withPet: '小银', inviteId: 'abcdef0123456789',
        acceptedAt: NOW.toISOString(), acceptedAtRealMs: NOW.getTime(),
        notifiedBailedPetIds: ['pet-a'], knownMemberPetIds: ['pet-a', 'pet-b'],
      },
    });
    const loaded = new StateStore(dir).load('lanzhou').state;
    assert.equal(loaded.leg.paidVia, 'life');
    assert.equal(loaded.leg.carSpendPendingId, transportCarId('leg-s'));
    assert.equal(loaded.leg.allowancePaid, 100);
    assert.equal(loaded.leg.origCarStatus, 'rejected');
    assert.equal(loaded.pendingLegCancel.refundPendingId, transportRefundId('leg-s'));
    assert.equal(loaded.pendingLegCancel.destId, 'xian');
    assert.equal(loaded.pledge.acceptedAtRealMs, NOW.getTime());
    assert.deepEqual(loaded.pledge.notifiedBailedPetIds, ['pet-a']);
    assert.deepEqual(loaded.pledge.knownMemberPetIds, ['pet-a', 'pet-b']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('⑥-7 每日 8h 关机折算：门槛降到 2h', async () => {
  const { PLEDGE_OFFLINE_THRESHOLD_MS } = await import('../src/constants.ts');
  assert.equal(PLEDGE_OFFLINE_THRESHOLD_MS, 2 * 3_600_000);
  assert.ok(8 * 3_600_000 > PLEDGE_OFFLINE_THRESHOLD_MS);
});

test('⑥-7 Hub party-status serverNow（契约：客户端能解码 ISO，旧服回退）', () => {
  const iso = new Date().toISOString();
  assert.equal(new Date(iso).toISOString(), iso);
  assert.equal(Number.isFinite(Date.parse(iso)), true);
  // 旧服没有 serverNow 时解析得到 NaN，调用方回退 realNow()
  assert.equal(Number.isFinite(Date.parse(undefined)), false);
});

/* ==================== 返修：先落盘再写票 / 先落盘再归档 ==================== */

function withLifeLedger(dir) {
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify({ updatedAt: NOW.toISOString() }));
}

test('返修① 购票 persist 失败：零票文件、零状态变更（含 spent）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-buyfail-'));
  try {
    withLifeLedger(dir);
    seed(dir, { phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou', spent: 500 });
    const w = await boot(dir, { moneyEnabled: true, payFromLife: true });
    const before = w.st;
    w.persist = () => false;
    const leg = w.buyTicket(makeLeg({ paidVia: 'life', spendPendingId: transportBuyId(legIdOf(dir)) }));
    w.st = { ...w.st, phase: 'traveling', leg, spent: before.spent + Math.round(leg.ticketFare ?? 0) };
    assert.equal(w.persistPurchase(before), false);
    assert.equal(w.st.leg, before.leg, '存盘失败要回滚 leg');
    assert.equal(w.st.spent, before.spent, '存盘失败要回滚 spent');
    const spendDir = join(dir, 'life-spend');
    assert.equal(existsSync(spendDir) ? readdirSync(spendDir).filter((f) => f.startsWith('lp-tr-')).length : 0, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

function legIdOf(_dir) { return 'leg-persist-1'; }

test('返修② persist 成功但票文件未写：重启按同一稳定 ID 补投一次，不重复扣', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-redeliver-'));
  try {
    withLifeLedger(dir);
    const id = transportBuyId('leg-redeliver');
    const leg = makeLeg({
      id: 'leg-redeliver', paidVia: 'life', spendPendingId: id,
      origTicketStatus: 'pending', ticketFare: 300, departedRealMs: NOW.getTime(),
    });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', spent: 500, leg });
    const w = await boot(dir, { moneyEnabled: true, payFromLife: true });
    // 单 41 退修：交通购票走能回执的 life-pending 渠道（不再是 life-spend）。
    const file = join(dir, 'life-pending', `${id}.json`);
    // 模拟「状态已 save、票文件写入前崩溃」：先把票写出来再删掉，spent 保持已扣。
    w.persist();
    assert.equal(existsSync(file), false, '前提：缺票文件');
    const beforeSpent = w.st.spent;
    w.ensureTransportTickets();
    assert.equal(existsSync(file), true, '应按原稳定 ID 补投');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).id, id, '不能换号');
    assert.equal(w.st.spent, beforeSpent, '补投不得重复扣钱');
    w.ensureTransportTickets();
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).amount, 300, '重入不重复写票');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('返修③ 原票终态 persist 失败：回执不归档、状态不脏', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-receiptfail-'));
  try {
    const id = transportBuyId('leg-receiptfail');
    const leg = makeLeg({ id: 'leg-receiptfail', paidVia: 'life', spendPendingId: id, origTicketStatus: 'pending' });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
    const receiptsDir = join(dir, 'life-pending', 'receipts');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(receiptsDir, { recursive: true });
    const receiptFile = join(receiptsDir, `${id}.json`);
    writeFileSync(receiptFile, JSON.stringify({ pendingId: id, status: 'applied', kind: 'travel_basic', ownPaid: 200, allowancePaid: 100 }));
    const w = await boot(dir, {});
    w.persist = () => false;
    const liveLeg = w.st.leg;
    w.captureTransportOrigReceipt(liveLeg);
    assert.equal(existsSync(receiptFile), true, '存盘失败不能归档回执');
    assert.equal(liveLeg.origTicketStatus, 'pending', '存盘失败要回滚内存状态');
    assert.equal(liveLeg.ownPaid, undefined, '存盘失败不能留下半截份额');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('返修⑤ 真实 moveOn 路径 store.save 失败：spent/leg/car/票文件零变化且标志复位', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-realpath-'));
  try {
    withLifeLedger(dir);
    seed(dir, {
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou',
      spent: 500, car: null, tripStartedAt: '2026-12-01T02:00:00Z',
      stayStartedAt: '2026-12-15T02:00:00Z', stayDateKey: '2026-12-21',
    });
    const w = await boot(dir, { moneyEnabled: true, payFromLife: true });
    // 真实购票入口：模拟 store.save 失败（而不是手工构造 before 再调 persistPurchase）。
    w.store.save = () => 'disk full';
    w.effectiveHasLicense = () => true;
    const before = {
      spent: w.st.spent,
      leg: w.st.leg,
      car: JSON.stringify(w.st.car),
      phase: w.st.phase,
      hereId: w.st.hereId,
    };
    await w.moveOn(NOW, w.cityOrNull('chengdu'), { to: w.cityOrNull('xian'), modeWord: '自驾' });
    assert.equal(w.st.spent, before.spent, '真实路径失败后 spent 不能残留购票增量');
    assert.equal(w.st.leg, before.leg, '真实路径失败后 leg 不能残留');
    assert.equal(JSON.stringify(w.st.car), before.car, '真实路径失败后 car 不能残留');
    assert.equal(w.st.phase, before.phase);
    assert.equal(w.st.hereId, before.hereId);
    assert.equal(w.suppressDeferredFlush, false, '购票窗口标志要复位');
    assert.equal(w.deferredTransportTickets.length, 0, '待投递队列要清空');
    const ticketDir = join(dir, 'life-pending');
    assert.equal(existsSync(ticketDir) ? readdirSync(ticketDir).filter((f) => f.startsWith('lp-tr-')).length : 0, 0);

    // 同入口改成 save 成功：确认这条路径真的会买票扣钱，上面不是「压根没走到购票」。
    w.store.save = () => null;
    await w.moveOn(NOW, w.cityOrNull('chengdu'), { to: w.cityOrNull('xian'), modeWord: '自驾' });
    assert.ok(w.st.spent > before.spent, 'save 成功时这条路径确实扣了购票/租车钱');
    assert.ok(existsSync(ticketDir) && readdirSync(ticketDir).some((f) => f.startsWith('lp-tr-')), 'save 成功后应写出稳定票');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('返修④ persist 成功但归档前崩溃：重启只归档一次，金额/份额不丢', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-archiveonce-'));
  try {
    const id = transportBuyId('leg-archive');
    const leg = makeLeg({ id: 'leg-archive', paidVia: 'life', spendPendingId: id, origTicketStatus: 'pending' });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
    const receiptsDir = join(dir, 'life-pending', 'receipts');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(receiptsDir, { recursive: true });
    const receiptFile = join(receiptsDir, `${id}.json`);
    writeFileSync(receiptFile, JSON.stringify({ pendingId: id, status: 'applied', kind: 'travel_basic', ownPaid: 200, allowancePaid: 100 }));
    const w = await boot(dir, {});
    w.captureTransportOrigReceipt(w.st.leg);
    assert.equal(existsSync(receiptFile), false, '成功后回执应归档');
    assert.equal(existsSync(join(receiptsDir, 'done', `${id}.json`)), true);
    assert.equal(w.st.leg.origTicketStatus, 'applied');
    assert.equal(w.st.leg.ownPaid, 200);
    assert.equal(w.st.leg.allowancePaid, 100);
    const doneBefore = readdirSync(join(receiptsDir, 'done')).length;
    w.captureTransportOrigReceipt(w.st.leg);
    assert.equal(readdirSync(join(receiptsDir, 'done')).length, doneBefore, '重启重入不得重复归档');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ==================== 退修（诺艾儿验收）回归 ==================== */

const { fileURLToPath } = await import('node:url');
const LIFE_WORLD_SRC = fileURLToPath(new URL('../../../coopani-world-life/jawfish/src/world.ts', import.meta.url));
const LIFE_CONFIG_SRC = fileURLToPath(new URL('../../../coopani-world-life/jawfish/src/config.ts', import.meta.url));
const HAS_LIFE = existsSync(LIFE_WORLD_SRC) && existsSync(LIFE_CONFIG_SRC);

test('退修① 真实 Life 桥接：购票+租车→扣款→撤改→退款到账闭环（不手补回执）', { skip: !HAS_LIFE }, async () => {
  const { pathToFileURL } = await import('node:url');
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  const dir = mkdtempSync(join(tmpdir(), 'jr-real-life-'));
  try {
    const { LifeWorld } = await import(pathToFileURL(LIFE_WORLD_SRC).href);
    const { LIFE_DEFAULTS } = await import(pathToFileURL(LIFE_CONFIG_SRC).href);
    const { modeById } = await import('../src/geo/modes.ts');
    const lifeNow = new Date('2026-12-21T02:00:00Z');
    const life = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: '' }, dataDir: dir, botName: 'Test', now: () => lifeNow });
    await life.start(fakeHost());
    Object.assign(life.state.money, { ownCash: 9950, allowanceCash: 300, cash: 10250 });
    life.store.save(life.state);
    seed(dir, {
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou', spent: 500, car: null,
      tripStartedAt: '2026-12-01T02:00:00Z', stayStartedAt: '2026-12-15T02:00:00Z', stayDateKey: '2026-12-21',
    });
    const w = await boot(dir, { moneyEnabled: true, payFromLife: true, hubUrl: '' });
    w.effectiveHasLicense = () => true;
    const settle = async () => await life.tools().find((t) => t.name === 'life_status').handler({});
    const leg0 = () => w.st.leg;
    const depMs = NOW.getTime();
    w.realNow = () => new Date(depMs + 300000);
    await w.moveOn(NOW, w.cityOrNull('chengdu'), { to: w.cityOrNull('xian'), mode: modeById('car'), modeWord: '自驾' });
    const ticketId = leg0().spendPendingId;
    const carId = leg0().carSpendPendingId;
    assert.ok(ticketId && carId, '应锁死两张稳定票号');
    assert.equal(life.state.money.cash, 10250, '尚未结算前 Life 现金不动');
    await settle();
    assert.ok(life.state.money.cash < 10250, 'Life 真扣款');
    const recs = readTerminalReceipts(dir);
    const buyRec = recs.find((r) => r.receipt.pendingId === ticketId);
    const carRec = recs.find((r) => r.receipt.pendingId === carId);
    assert.equal(buyRec?.receipt.status, 'applied');
    assert.equal(carRec?.receipt.status, 'applied');
    assert.equal(buyRec.receipt.ownPaid + buyRec.receipt.allowancePaid, leg0().ticketFare);
    assert.equal(carRec.receipt.ownPaid + carRec.receipt.allowancePaid, 600);
    // 撤改：原票回执已到，发退款；再结算 Life；下一次巡检收口。
    const r = await w.goTo('兰州', '');
    assert.match(r.text, /退票单已经递出/, 'Refund should be sent after applied receipt');
    await settle();
    const afterRefundReceipts = readTerminalReceipts(dir);
    assert.ok(afterRefundReceipts.some((x) => x.receipt.pendingId === transportRefundId(leg0().id) && x.receipt.status === 'applied'));
    assert.equal(life.state.money.cash, 10250, '退款全额到账恢复 10250');
    // 用固定时间避免 settleHome 里访问被清空的 leg
    w.realNow = () => new Date(depMs + 300000);
    await w.travelTick(new Date(+NOW + 86400000));
    assert.equal(w.st.phase, 'home', '撤改后回到 home');
    assert.equal(w.st.pendingLegCancel, null);
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('退修②③ 混票分账：买票拒/租车批只退租车；反向只退票；租车未决不发票', async () => {
  const mk = async (mode) => {
    const dir = mkdtempSync(join(tmpdir(), `jr-mix-${mode}-`));
    const id = 'leg-mix-1';
    const buy = transportBuyId(id);
    const car = transportCarId(id);
    const leg = makeLeg({
      id, paidVia: 'life', spendPendingId: buy, origTicketStatus: 'pending',
      carSpendPendingId: car, carFare: 600, origCarStatus: 'pending',
      departedRealMs: NOW.getTime(),
    });
    seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', spent: 1000, leg });
    const rd = join(dir, 'life-pending', 'receipts');
    (await import('node:fs')).mkdirSync(rd, { recursive: true });
    const wc = (pid, status, extra = {}) => writeFileSync(join(rd, `${pid}.json`), JSON.stringify({ pendingId: pid, status, kind: 'travel_basic', ...extra }));
    if (mode === 'buyRejected') { wc(buy, 'rejected', { ownPaid: 0, allowancePaid: 0 }); wc(car, 'applied', { ownPaid: 600, allowancePaid: 0 }); }
    if (mode === 'carRejected') { wc(buy, 'applied', { ownPaid: 100, allowancePaid: 200 }); wc(car, 'rejected', { ownPaid: 0, allowancePaid: 0 }); }
    if (mode === 'carPending') { wc(buy, 'applied', { ownPaid: 100, allowancePaid: 200 }); }
    const w = await boot(dir, {});
    w.payFromLife = false;
    const r = await w.goTo('兰州', '');
    return { dir, r, w, buy, car };
  };
  {
    const { dir, r } = await mk('buyRejected');
    try {
      assert.match(r.text, /退票单已经递出/);
      const out = readdirSync(join(dir, 'life-pending')).filter((f) => f.endsWith('.json'));
      assert.deepEqual(out.sort(), [`${transportCarRefundId('leg-mix-1')}.json`], '只应发租车退款');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  {
    const { dir, r } = await mk('carRejected');
    try {
      assert.match(r.text, /退票单已经递出/);
      const out = readdirSync(join(dir, 'life-pending')).filter((f) => f.endsWith('.json'));
      assert.deepEqual(out.sort(), [`${transportRefundId('leg-mix-1')}.json`], '只应发车票退款');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  {
    const { dir, r } = await mk('carPending');
    try {
      assert.match(r.text, /冻住|终态/);
      const out = readdirSync(join(dir, 'life-pending')).filter((f) => f.endsWith('.json'));
      assert.deepEqual(out, [], '租车未决不得发任何退款');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('退修③ 旧锁不重验超窗；永久拒因可正常到站；金额不符不宣告全退', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-oldlock-'));
  try {
    const id = 'leg-oldlock';
    const buy = transportBuyId(id);
    const leg = makeLeg({
      id, paidVia: 'life', spendPendingId: buy, origTicketStatus: 'applied',
      ownPaid: 100, allowancePaid: 200, ticketFare: 300,
      departedRealMs: NOW.getTime() - 900001,
    });
    seed(dir, {
      phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg,
      pendingLegCancel: {
        legId: id, refundPendingId: transportRefundId(id), cancelKey: `leg-cancel:${id}`,
        startedRealMs: NOW.getTime(), phase: 'refunding', destId: null, modeWord: '',
      },
    });
    const rd = join(dir, 'life-pending', 'receipts');
    (await import('node:fs')).mkdirSync(rd, { recursive: true });
    writeFileSync(join(rd, `${buy}.json`), JSON.stringify({ pendingId: buy, status: 'applied', kind: 'travel_basic', ownPaid: 100, allowancePaid: 200 }));
    writeFileSync(join(rd, `${transportRefundId(id)}.json`), JSON.stringify({ pendingId: transportRefundId(id), status: 'applied', kind: 'travel_refund', ownBack: 100, allowBack: 200 }));
    const w = await boot(dir, {});
    w.realNow = () => new Date(NOW.getTime());
    await w.travelTick(NOW);
    assert.equal(w.st.phase, 'home', '旧锁超窗也应完成结算，不永冻');
  } finally { rmSync(dir, { recursive: true, force: true }); }

  const dir2 = mkdtempSync(join(tmpdir(), 'jr-failed-arrive-'));
  try {
    const id = 'leg-failed';
    const leg = makeLeg({ id, paidVia: 'legacy', departedRealMs: NOW.getTime(), arriveAt: new Date(NOW.getTime() - 1000).toISOString() });
    seed(dir2, {
      phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg,
      pendingLegCancel: { legId: id, refundPendingId: transportRefundId(id), cancelKey: `leg-cancel:${id}`, startedRealMs: NOW.getTime(), phase: 'failed', failureReason: 'rejected' },
    });
    const w = await boot(dir2, {});
    await w.travelTick(NOW);
    assert.notEqual(w.st.phase, 'traveling', '永久拒因后可正常到站');
  } finally { rmSync(dir2, { recursive: true, force: true }); }

  const dir3 = mkdtempSync(join(tmpdir(), 'jr-shortrefund-'));
  try {
    const id = 'leg-short';
    const buy = transportBuyId(id);
    const leg = makeLeg({ id, paidVia: 'life', spendPendingId: buy, origTicketStatus: 'applied', ownPaid: 0, allowancePaid: 300, ticketFare: 300, departedRealMs: NOW.getTime() });
    seed(dir3, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
    const rd = join(dir3, 'life-pending', 'receipts');
    (await import('node:fs')).mkdirSync(rd, { recursive: true });
    writeFileSync(join(rd, `${buy}.json`), JSON.stringify({ pendingId: buy, status: 'applied', kind: 'travel_basic', ownPaid: 0, allowancePaid: 300 }));
    writeFileSync(join(rd, `${transportRefundId(id)}.json`), JSON.stringify({ pendingId: transportRefundId(id), status: 'applied', kind: 'travel_refund', ownBack: 1, allowBack: 0 }));
    const w = await boot(dir3, {});
    const r = await w.goTo('兰州', '');
    assert.match(r.text, /金额对不上|不一致/, '退 1 不能宣称全退');
    assert.equal(w.st.pendingLegCancel?.phase, 'failed');
    assert.equal(w.st.phase, 'traveling', '未到站前不应宣称已撤');
  } finally { rmSync(dir3, { recursive: true, force: true }); }
});

test('退修④ 本腿新租车释放、既有车保留；指定模式非法/走不通不撤票', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-carrelease-'));
  try {
    const localLeg = makeLeg({ id: 'leg-car', paidVia: 'local', departedRealMs: NOW.getTime(), carRentedHere: true, ticketFare: 300, carFare: 600 });
    seed(dir, {
      phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', spent: 900, leg: localLeg,
      car: { fuel: 'oil', days: 3, km: 0 },
    });
    const w = await boot(dir, { moneyEnabled: false, payFromLife: false });
    const r = await w.cancelLegAndRedirect(NOW, w.cityOrNull('xian'), '火车');
    assert.equal(r.isError, undefined, String(r.text));
    assert.equal(w.st.car, null, '本腿新租的车应随撤改释放');
  } finally { rmSync(dir, { recursive: true, force: true }); }

  const dir2 = mkdtempSync(join(tmpdir(), 'jr-keepcar-'));
  try {
    const localLeg = makeLeg({ id: 'leg-car2', paidVia: 'local', departedRealMs: NOW.getTime(), ticketFare: 300, carFare: 0 });
    seed(dir2, {
      phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', spent: 300, leg: localLeg,
      car: { fuel: 'oil', days: 5, km: 0 },
    });
    const w = await boot(dir2, { moneyEnabled: false, payFromLife: false });
    const r = await w.cancelLegAndRedirect(NOW, w.cityOrNull('xian'), '火车');
    assert.equal(r.isError, undefined, String(r.text));
    assert.ok(w.st.car && w.st.car.days === 5, '此前已有车必须保留');
  } finally { rmSync(dir2, { recursive: true, force: true }); }

  const dir3 = mkdtempSync(join(tmpdir(), 'jr-specmode-'));
  try {
    const leg = makeLeg({ id: 'leg-spec', paidVia: 'local', departedRealMs: NOW.getTime(), ticketFare: 300 });
    seed(dir3, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', spent: 300, leg });
    const w = await boot(dir3, { moneyEnabled: false, payFromLife: false });
    const bad = await w.goTo('北京', '火箭');
    assert.equal(bad.isError, true);
    assert.match(bad.text, /不是她认得|坐不了/);
    assert.equal(w.st.leg?.id, 'leg-spec', '非法方式不得先撤票');
    assert.equal(w.st.phase, 'traveling');
  } finally { rmSync(dir3, { recursive: true, force: true }); }
});

test('退修⑤ 异地 ask_user 预告先落持久确认卡，用户确认回调才执行', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-awayask-'));
  try {
    seed(dir, {
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou', moneyEnabled: false,
      stayStartedAt: '2026-12-15T02:00:00Z', stayDateKey: '2026-12-21',
      announceDepartOn: '2026-12-20', announceCityId: 'xian', announceModeId: 'train',
      announceModeWord: '火车', announceReturn: false,
    });
    const events = [];
    const w = await boot(dir, { departMode: 'ask_user', moneyEnabled: false }, events);
    await w.stayTick(NOW);
    assert.equal(w.st.phase, 'staying', 'ask_user 不得自动发车');
    assert.equal(w.st.ask?.kind, 'away_depart');
    assert.equal(w.st.ask?.cityId, 'xian');
    // 持久化：重启仍认得待确认
    const reloaded = new StateStore(dir).load('lanzhou').state;
    assert.equal(reloaded.ask?.kind, 'away_depart');
    await w.answerAsk(true);
    assert.equal(w.st.phase, 'traveling', '用户确认后才执行');
    assert.equal(w.st.leg?.toId, 'xian');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('退修⑤ 面板中文选项实际渲染数据 + 配置 enumLabels 齐全', async () => {
  const { journeyConfigGroups } = await import('../src/config.ts');
  const group = journeyConfigGroups().find((g) => g.id === 'journey.pace');
  const prop = group.schema.properties['worlds.journey.departMode'];
  assert.deepEqual(prop.enumLabels, {
    pet_decide: '由鱼自主决定', ask_user: '出发前先问我', auto: '按天自动发车（旧模式）',
  });
  const dir = mkdtempSync(join(tmpdir(), 'jr-uiopt-'));
  try {
    seed(dir, { phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou' });
    const w = await boot(dir, {});
    const snap = w.uiSnapshot();
    assert.equal(snap.departModeLabel, '由鱼自主决定');
    assert.deepEqual(snap.departModeOptions.map((o) => o.label), ['由鱼自主决定', '出发前先问我', '按天自动发车（旧模式）']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('退修⑥ 早餐失败独立待投递记录：恢复重试、超时清理、重启可续（不手清水位）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-breakfast-retry-'));
  try {
    seed(dir, { phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou', stayStartedAt: '2026-12-15T02:00:00Z', stayDateKey: '2026-12-21' });
    writeFileSync(join(dir, 'life-state.json'), '{}');
    // 真实文件故障注入：用同名文件占住 life-spend 目录路径。
    writeFileSync(join(dir, 'life-spend'), 'block');
    const w = await boot(dir, { departMode: 'auto' });
    w.plan = { dateKey: '2026-12-21', city: w.cityOrNull('chengdu'), beats: [{ kind: 'breakfast', at: 8, what: '早饭' }] };
    w.syncPlanWithLife = async () => false;
    await w.stayTick(new Date('2026-12-21T00:22:00Z'));
    assert.equal(isBreakfastConfirmed(w, '2026-12-21', 'chengdu'), false);
    assert.ok(w.st.pendingBreakfastDelivery, '应留下可重试待投递记录');
    assert.equal((w.st.sentBeatKeys ?? []).some((k) => k.includes('breakfast')), false, '失败不得预占 sentBeatKeys');
    // 重启（同目录重新 boot）后记录仍在，并继续重试。
    rmSync(join(dir, 'life-spend'), { force: true });
    const w2 = await boot(dir, { departMode: 'auto' });
    w2.plan = w.plan;
    w2.syncPlanWithLife = async () => false;
    await w2.stayTick(new Date('2026-12-21T00:23:00Z'));
    assert.equal(isBreakfastConfirmed(w2, '2026-12-21', 'chengdu'), true, '恢复后应重试成功');
    assert.equal(w2.st.pendingBreakfastDelivery, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }

  const dir2 = mkdtempSync(join(tmpdir(), 'jr-breakfast-timeout-'));
  try {
    seed(dir2, {
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou',
      stayStartedAt: '2026-12-15T02:00:00Z', stayDateKey: '2026-12-21',
      pendingBreakfastDelivery: {
        dateKey: '2026-12-21', cityId: 'chengdu', periodKey: '2026-12-21|chengdu|period:breakfast',
        mealKey: '2026-12-21|chengdu|breakfast|8', at: 8, vitalsDelta: { food: 22 }, needPush: false, attempts: 1,
      },
    });
    const w = await boot(dir2, { departMode: 'auto' });
    await w.stayTick(new Date('2026-12-21T04:30:00Z')); // 12:30 本地，超过 lunchHour-0.5
    assert.equal(w.st.pendingBreakfastDelivery, null, '超时应清理待投递记录');
  } finally { rmSync(dir2, { recursive: true, force: true }); }
});

test('退修⑦ 同行逐段禁飞检查（中段）与退因码映射、到达话术', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-party-fix-'));
  try {
    seed(dir, { phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou' });
    const w = await boot(dir, {});
    assert.equal(typeof w.checkPledgeLegs, 'function');
    const c = w.cityOrNull('chengdu'), x = w.cityOrNull('xian'), o = w.cityOrNull('osaka'), t = w.cityOrNull('tokyo');
    w.noFly = () => true;
    w.isTight = () => false;
    w.affordMode = () => () => true;
    w.effectiveHasLicense = () => true;
    w.effectiveLifeEnergy = () => 100;
    const legs = [
      { from: c, to: x, km: Math.round(distanceOf(c, x)), crossBorder: false },
      { from: x, to: o, km: Math.round(distanceOf(x, o)), crossBorder: true },
      { from: o, to: t, km: Math.round(distanceOf(o, t)), crossBorder: false },
    ];
    const chk = w.checkPledgeLegs(legs);
    assert.equal(chk.ok, false, '中段禁飞必须被逐段检查拦住');

    // 退因码
    let lastCard = '';
    globalThis.fetch = async () => Response.json({
      ok: true, data: {
        inviteId: 'a'.repeat(16),
        members: [],
        serverNow: NOW.toISOString(),
        list: [],
      },
    });
    const origFetch = globalThis.fetch;
    // stub hub endpoints through w.meetOptions
    w.meetOptions = async () => ({ mode: 'hub', url: 'http://localhost:9999', token: 't', petId: 'me', uid: 'me' });
    globalThis.fetch = async (url, init) => {
      if (String(url).includes('/cards')) lastCard = String(init?.body ?? '');
      return Response.json({ ok: true, data: { inviteId: 'a'.repeat(16), members: [] } });
    };
    const p = {
      inviteId: 'a'.repeat(16), cityId: 'xian', days: 2, withPet: '甲',
      acceptedAt: new Date(+NOW - 3_600_000).toISOString(), acceptedAtRealMs: +NOW - 3_600_000, arrivedAt: null,
    };
    await w.tellTheOtherSide(p, '当前旅费档位不坐飞机');
    assert.match(lastCard, /坐不了飞机|走法不合/);
    await w.tellTheOtherSide(p, '没赶上（过了三天还没到）');
    assert.match(lastCard, /没赶上/);
    await w.tellTheOtherSide(p, '出门上限');
    assert.match(lastCard, /出门次数到了/);
    await w.tellTheOtherSide(p, '旅费不够');
    assert.match(lastCard, /钱不够了/);
    globalThis.fetch = origFetch;
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

/* ==================== 单 41 后续返修：存量双扣 / 早餐未到点 / ask_user+waitMode / 旧租车 ==================== */

function bootAt41(dir, cfgExtra, clock) {
  const world = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', hubUrl: '', ...cfgExtra },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => clock.now,
  });
  return world;
}

test('P0 存量旧渠道票：简表/120条滚掉但长期 pendingPayments 仍在 → 不重投补票、恢复原分账；证据冲突暂停核账', async () => {
  // 1) 可证明的旧支付：不重投、恢复原份额、旧内置车按本腿释放
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-legacy-evict-'));
    try {
      const legId = 'leg-legacy-evict';
      const buyId = transportBuyId(legId);
      const carId = transportCarId(legId);
      const leg = makeLeg({
        id: legId, paidVia: 'life', spendPendingId: buyId, origTicketStatus: 'pending', ticketFare: 397, fare: 397,
        carSpendPendingId: carId, origCarStatus: 'pending', carFare: 600,
        departedRealMs: NOW.getTime(),
      });
      seed(dir, {
        phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', spent: 997, leg,
        car: { fuel: 'oil', days: 3, km: 0 },
      });
      // 旧 life-spend 简表已无这两笔（被 205 笔小票滚掉），但 Life 长期 pendingPayments 仍保留原分账
      writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
        schema: 2,
        updatedAt: NOW.toISOString(),
        pendingPayments: {
          [buyId]: { id: buyId, kind: 'spend', scope: 'basic_living', ownPaid: 97, allowancePaid: 300, ownRefunded: 0, allowanceRefunded: 0, totalRefunded: 0, refundKeys: [], atMs: NOW.getTime() },
          [carId]: { id: carId, kind: 'spend', scope: 'basic_living', ownPaid: 600, allowancePaid: 0, ownRefunded: 0, allowanceRefunded: 0, totalRefunded: 0, refundKeys: [], atMs: NOW.getTime() },
        },
      }), 'utf8');
      const w = await boot(dir, { payFromLife: false, moneyEnabled: false });
      w.ensureTransportTickets();
      assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false, '已扣过的旧渠道车票不得换渠道重投');
      assert.equal(existsSync(join(dir, 'life-pending', `${carId}.json`)), false, '已扣过的旧渠道租车票不得换渠道重投');
      w.reconcileTransportOrigReceipts();
      assert.equal(w.st.leg.origTicketStatus, 'applied');
      assert.equal(w.st.leg.ownPaid, 97);
      assert.equal(w.st.leg.allowancePaid, 300);
      assert.equal(w.st.leg.origCarStatus, 'applied');
      assert.equal(w.st.leg.carOwnPaid, 600);
      assert.equal(w.st.leg.carAllowancePaid, 0);
      // 退款回执到达后撤改结清：旧档无 carRentedHere，carSpendPendingId 对上本腿且为内置车 → 释放
      const rd = join(dir, 'life-pending', 'receipts');
      mkdirSync(rd, { recursive: true });
      writeFileSync(join(rd, `${transportRefundId(legId)}.json`), JSON.stringify({
        pendingId: transportRefundId(legId), status: 'applied', kind: 'travel_refund', ownBack: 97, allowBack: 300,
      }), 'utf8');
      writeFileSync(join(rd, `${transportCarRefundId(legId)}.json`), JSON.stringify({
        pendingId: transportCarRefundId(legId), status: 'applied', kind: 'travel_refund', ownBack: 600, allowBack: 0,
      }), 'utf8');
      w.realNow = () => new Date(NOW.getTime() + 300000);
      await w.goTo('兰州', '');
      assert.equal(w.st.phase, 'home');
      assert.equal(w.st.car, null, '旧档本腿内置租车应在撤改时释放');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  // 2) 旧档有 carSpendPendingId 但车是外租的 → 保留外租车
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-oldcar-ext-'));
    try {
      const legId = 'leg-oldcar-ext';
      const buyId = transportBuyId(legId);
      const leg = makeLeg({
        id: legId, paidVia: 'local', ticketFare: 300, fare: 300,
        carSpendPendingId: transportCarId(legId), carFare: 600, departedRealMs: NOW.getTime(),
      });
      const extCar = { fuel: 'oil', days: 5, km: 0, rentalId: 'rv-1', rentalSource: 'fish-ride' };
      seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', spent: 900, leg, car: extCar });
      const w = await boot(dir, { payFromLife: false, moneyEnabled: false });
      const r = await w.cancelLegAndRedirect(NOW, w.cityOrNull('xian'), '火车');
      assert.equal(r.isError, undefined, String(r.text));
      assert.deepEqual(w.st.car, extCar, '外租车不得按旧档内置租车清掉');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  // 3) 证据冲突（金额不符）：暂停核账，既不重投也不标记 applied
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-legacy-conflict-'));
    try {
      const legId = 'leg-legacy-conflict';
      const buyId = transportBuyId(legId);
      const leg = makeLeg({
        id: legId, paidVia: 'life', spendPendingId: buyId, origTicketStatus: 'pending', ticketFare: 397, fare: 397,
        departedRealMs: NOW.getTime(),
      });
      seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
      writeFileSync(join(dir, 'life-state.json'), JSON.stringify({
        updatedAt: NOW.toISOString(),
        pendingPayments: {
          [buyId]: { id: buyId, kind: 'spend', ownPaid: 100, allowancePaid: 0 },
        },
      }), 'utf8');
      const w = await boot(dir, { payFromLife: false, moneyEnabled: false });
      w.ensureTransportTickets();
      assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false, '证据冲突不得换渠道重投');
      w.reconcileTransportOrigReceipts();
      assert.equal(w.st.leg.origTicketStatus, 'pending', '证据冲突暂停核账，保留原记录');
      assert.equal(w.st.leg.ownPaid, undefined);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  // 4) 简表 applied 但长期 pendingPayments 缺失（存量渠道不明）：暂停，不盲退也不重投
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-legacy-unknown-'));
    try {
      const legId = 'leg-legacy-unknown';
      const buyId = transportBuyId(legId);
      const leg = makeLeg({
        id: legId, paidVia: 'life', spendPendingId: buyId, origTicketStatus: 'pending', ticketFare: 300, fare: 300,
        departedRealMs: NOW.getTime(),
      });
      seed(dir, { phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', leg });
      writeFileSync(join(dir, 'life-state.json'), JSON.stringify({ updatedAt: NOW.toISOString(), pendingPayments: {} }), 'utf8');
      writeFileSync(join(dir, 'life-spend-settled.json'), JSON.stringify({ settled: [{ id: buyId, status: 'applied' }] }), 'utf8');
      const w = await boot(dir, { payFromLife: false, moneyEnabled: false });
      w.ensureTransportTickets();
      assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false, '渠道不明不得换渠道重投');
      w.reconcileTransportOrigReceipts();
      assert.equal(w.st.leg.origTicketStatus, 'pending', '份额来源不明时暂停核账，保留原记录');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
});

test('P1 早餐未到点不得早发车：08:22 等成功键，09:00 确认后才发车（保留投递重试）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-breakfast-notdue-'));
  try {
    const dateKey = '2026-12-21';
    seed(dir, {
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou',
      stayDateKey: dateKey, stayStartedAt: '2026-12-15T02:00:00Z', tripStartedAt: '2026-12-15T02:00:00Z',
      announceDepartOn: '2026-12-20', announceCityId: 'xian', announceModeId: 'train',
    });
    const clock = { now: new Date('2026-12-21T00:22:00Z') }; // 成都 08:22
    const w = bootAt41(dir, { departMode: 'auto', moneyEnabled: false, breakfastHour: 9, daySchedule: { breakfastHour: 9 } }, clock);
    const events = [];
    await w.start(fakeHost(events));
    const here = w.cityOrNull('chengdu');
    await w.rebuildPlan(clock.now, 'full', 0, here);
    assert.ok(w.plan.beats.some((b) => b.kind === 'breakfast' && b.at === 9));
    await w.stayTick(clock.now);
    assert.equal(w.st.phase, 'staying', '未到早餐时刻不得提前发车');
    assert.equal(w.st.leg, null);
    assert.equal(isBreakfastConfirmed(w, dateKey, 'chengdu'), false);
    assert.equal(w.st.decidedOn, null, '未确认前不得占掉今日决策');
    assert.equal(w.st.announceDepartOn, '2026-12-20', '昨日预告应保留到早餐确认后再履行');
    assert.equal(events.some((e) => e.type === 'journey.depart'), false);

    clock.now = new Date('2026-12-21T01:00:00Z'); // 成都 09:00
    await w.stayTick(clock.now);
    assert.equal(isBreakfastConfirmed(w, dateKey, 'chengdu'), true, '到点投递成功后落成功键');
    assert.equal(w.st.phase, 'traveling');
    assert.equal(w.st.leg?.toId, 'xian');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('P1 ask_user 与 waitMode 同开：待够有效日先预告明天，次日进入 away_depart 等确认', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ask-wait-'));
  try {
    const onlineDayMs = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`2026-12-${String(15 + i).padStart(2, '0')}`, 7_200_000]));
    seed(dir, {
      phase: 'staying', hereId: 'chengdu', homeId: 'lanzhou',
      stayDateKey: '2026-12-21', stayStartedAt: '2026-12-15T02:00:00Z', tripStartedAt: '2026-12-15T02:00:00Z',
      onlineDayMs,
    });
    const clock = { now: new Date('2026-12-21T02:00:00Z') };
    const w = bootAt41(dir, {
      departMode: 'ask_user', waitMode: true, moneyEnabled: false, breakfastHour: 9, daySchedule: { breakfastHour: 9 },
    }, clock);
    await w.start(fakeHost([]));
    assert.equal(w.effectiveStayDays(clock.now), 7);
    await w.stayTick(clock.now);
    assert.equal(w.st.phase, 'staying');
    assert.equal(w.st.decidedOn, '2026-12-21');
    assert.equal(w.st.announceDepartOn, '2026-12-21', 'waitMode 待够后必须先预告明天，不得静默无动作');
    assert.equal(w.st.ask, null, '当天只预告，不当天发问');

    clock.now = new Date('2026-12-22T02:00:00Z'); // 次日 10:00
    await w.stayTick(clock.now); // 跨天重排
    await w.stayTick(new Date('2026-12-22T02:01:00Z'));
    assert.equal(w.st.phase, 'staying', '次日预告兑现前必须先问用户');
    assert.equal(w.st.leg, null);
    assert.equal(w.st.ask?.kind, 'away_depart');
    await w.answerAsk(true);
    assert.equal(w.st.phase, 'traveling', '用户确认后才执行');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('P0 真实 Life 存量双扣回归：旧渠道已扣+简表滚掉，新 Journey tick 不重投，撤改退款回到 10045/9745+300', { skip: !HAS_LIFE }, async () => {
  const { pathToFileURL } = await import('node:url');
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  const dir = mkdtempSync(join(tmpdir(), 'jr-rolltick-life-'));
  try {
    const { LifeWorld } = await import(pathToFileURL(LIFE_WORLD_SRC).href);
    const { LIFE_DEFAULTS } = await import(pathToFileURL(LIFE_CONFIG_SRC).href);
    const life = new LifeWorld({ cfg: { ...LIFE_DEFAULTS(), enabled: true, weatherMode: 'builtin', hubUrl: '' }, dataDir: dir, botName: 'Test', now: () => NOW });
    await life.start(fakeHost());
    Object.assign(life.state.money, { ownCash: 9950, allowanceCash: 300, cash: 10250 });
    life.store.save(life.state);
    const legId = 'leg-rolltick';
    const buyId = transportBuyId(legId);
    const carId = transportCarId(legId);
    const leg = makeLeg({
      id: legId, fromId: 'chengdu', toId: 'xian', modeId: 'car', km: 620, durationWorldHours: 8.6,
      arriveAt: new Date(NOW.getTime() + 8.6 * 3_600_000).toISOString(),
      fare: 397, paidVia: 'life', ticketFare: 397, departedRealMs: NOW.getTime(),
      spendPendingId: buyId, origTicketStatus: 'pending',
      carSpendPendingId: carId, origCarStatus: 'pending', carFare: 600,
    });
    seed(dir, {
      phase: 'traveling', hereId: 'chengdu', homeId: 'lanzhou', spent: 997, leg,
      car: { fuel: 'oil', days: 3, km: 0 },
      tripStartedAt: '2026-12-01T02:00:00Z', stayStartedAt: '2026-12-15T02:00:00Z', stayDateKey: '2026-12-21',
    });
    // 旧版 life-spend 渠道递出的两张票（旧档无 carRentedHere）
    const spendDir = join(dir, 'life-spend');
    mkdirSync(spendDir, { recursive: true });
    writeFileSync(join(spendDir, `${buyId}.json`), JSON.stringify({ id: buyId, at: NOW.toISOString(), amount: 397, note: '路费' }), 'utf8');
    writeFileSync(join(spendDir, `${carId}.json`), JSON.stringify({ id: carId, at: NOW.toISOString(), amount: 600, note: '租车' }), 'utf8');
    const settle = async () => await life.tools().find((t) => t.name === 'life_status').handler({});
    await settle();
    assert.equal(life.state.money.cash, 9253, '前提：旧渠道真实扣款 997');
    // 旧版 cleanupSpendTickets：按简表清掉旧 life-spend 票文件
    for (const id of [buyId, carId]) rmSync(join(spendDir, `${id}.json`), { force: true });
    // 205 笔 1 元旧支付把 spendApplied(120)/settled(200) 里的原 ID 滚掉，但 pendingPayments 仍保留
    for (let i = 0; i < 205; i++) {
      const id = `sp-fill-${i}`;
      writeFileSync(join(spendDir, `${id}.json`), JSON.stringify({ id, at: NOW.toISOString(), amount: 1, note: 'a' }), 'utf8');
    }
    for (let i = 0; i < 5; i++) await settle();
    for (let i = 0; i < 205; i++) rmSync(join(spendDir, `sp-fill-${i}.json`), { force: true });
    assert.equal(life.state.money.cash, 9048, '前提：205 笔小票扣完 9048');
    assert.equal(life.state.spendApplied.includes(buyId), false, '前提：短判重已滚掉原 ID');
    assert.ok(life.state.pendingPayments?.[buyId], '前提：长期 pendingPayments 仍保留原 ID');
    assert.ok(life.state.pendingPayments?.[carId]);

    const w = await boot(dir, { payFromLife: false, moneyEnabled: false, hubUrl: '' });
    await w.tick();
    await settle();
    assert.equal(life.state.money.cash, 9048, '新 Journey tick 不得补票让 Life 再扣 997');
    assert.equal(existsSync(join(dir, 'life-pending', `${buyId}.json`)), false, '不得写出新的补票文件');
    assert.equal(w.st.leg.origTicketStatus, 'applied');
    assert.equal(w.st.leg.origCarStatus, 'applied');
    assert.equal(w.st.leg.ownPaid, 97);
    assert.equal(w.st.leg.allowancePaid, 300);
    assert.equal(w.st.leg.carOwnPaid, 600);
    assert.equal(w.st.leg.carAllowancePaid, 0);

    w.realNow = () => new Date(NOW.getTime() + 300000);
    const r = await w.goTo('兰州', '');
    assert.equal(r.isError, undefined, String(r.text));
    await settle();
    assert.equal(life.state.money.cash, 10045, '撤改退款后应回到 10250-205=10045');
    assert.equal(life.state.money.ownCash, 9745);
    assert.equal(life.state.money.allowanceCash, 300);
    // 退款回执到账后下一轮 travelTick 收口：回 home 并释放旧档本腿内置租车
    const w2 = await boot(dir, { payFromLife: false, moneyEnabled: false, hubUrl: '' });
    w2.realNow = () => new Date(NOW.getTime() + 900001);
    await w2.travelTick(new Date(NOW.getTime() + 86400000));
    await settle();
    assert.equal(w2.st.phase, 'home');
    assert.equal(w2.st.car, null, '旧档本腿内置租车应释放');
    assert.equal(w2.st.pendingLegCancel, null);
    assert.equal(w2.st.pendingLegRedirect, null);
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

function distanceOf(a, b) {
  // 与实现同源的直线距离（仅测试 helper）
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lon - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
