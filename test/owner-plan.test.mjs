/**
 * 我们一起定的行程（2026-12-05，读者建议 2/4 的最小组）。
 *
 * **没有单独的工具**：工具数已经卡在 Token 预算上限（默认 23 个），
 * 为一个新功能再加一格会把整份 payload 顶上去。所以她走这一条：
 *   主人面板写 → 提示词变量 `journey.ownerPlan` 让她每轮都看得见 → 她自己排行程。
 *
 * 钉四件事：
 * 1. 城市必须是真名字，凑不出来就拒绝；
 * 2. 面板能加能删，快照里读得到；
 * 3. 写进状态、落盘、读档还在；
 * 4. 提示词变量真的渲染出来 —— 否则她看不见，等于没做。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { JourneyWorld } from '../src/world.ts';
import { initialState, StateStore } from '../src/state.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';

function fakeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
    modelFacts: { accepts: () => false },
  };
}

async function boot() {
  const dataDir = mkdtempSync(join(tmpdir(), 'jr-owner-plan-'));
  new StateStore(dataDir).save(initialState('lanzhou'));
  const world = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' },
    dataDir,
    botName: '小满',
    now: () => new Date('2026-12-05T04:00:00Z'),
  });
  await world.start(fakeHost());
  return { world, dataDir, cleanup: () => rmSync(dataDir, { recursive: true, force: true }) };
}

test('共同行程超限拒绝整次提交，旧档预览按完整字素收尾', async () => {
  const { world, dataDir, cleanup } = await boot();
  try {
    const submit = (data) => world.panelInvoke('now', 'ownerPlanAdd', [{ city: '京都', ...data }]);
    const spot = '景'.repeat(59) + '𠮷';
    const note = '文'.repeat(139) + '𠮷';
    await assert.rejects(submit({ spot }), /景点最多 60/);
    await assert.rejects(submit({ note }), /备注最多 140/);
    await assert.rejects(submit({ spot: '景'.repeat(55) + '🏳️‍🌈' }), /60/);
    assert.equal(world.st.ownerPlans.length, 0);
    const valid = { spot: '景'.repeat(54) + '🏳️‍🌈', note: '文'.repeat(129) + '👨‍👩‍👧‍👦' };
    await submit(valid);
    const store = new StateStore(dataDir);
    const leg = store.load('lanzhou').state.ownerPlans[0];
    assert.deepEqual({ spot: leg.spot, note: leg.note }, valid);
    store.save({ ...world.st, ownerPlans: [{ ...leg, spot, note }],
      ask: { kind: 'depart', cityId: leg.cityId, withPet: '文'.repeat(23) + '𠮷',
        note: '文'.repeat(55) + '🏳️‍🌈', askedAt: new Date().toISOString() } });
    const saved = store.load('lanzhou').state;
    assert.equal(saved.ownerPlans[0].spot, '景'.repeat(59));
    assert.equal(saved.ownerPlans[0].note, '文'.repeat(139));
    assert.equal(saved.ask.withPet, '文'.repeat(23));
    assert.equal(saved.ask.note, '文'.repeat(55));
  } finally { world.stop(); cleanup(); }
});

test('共同行程：真实城市能加，编出来的地名一律拒绝', async () => {
  const { world, cleanup } = await boot();
  try {
    await assert.rejects(
      () => world.panelInvoke('now', 'ownerPlanAdd', [{ city: '霍格沃茨' }]),
      /城市表里没有/,
      '不存在的城市必须拒绝，不许静默接受',
    );
    await assert.rejects(
      () => world.panelInvoke('now', 'ownerPlanAdd', [{ city: '' }]),
      /要加哪座城/,
      '空城市名也要拦住',
    );

    const s = await world.panelInvoke('now', 'ownerPlanAdd', [{ city: '巴黎', days: 4, spot: '塞纳河边走一段' }]);
    assert.equal((s.ownerPlans ?? []).length, 1);
    assert.equal(s.ownerPlans[0].cityName, '巴黎');
    assert.equal(s.ownerPlans[0].source, 'both', '默认标成「一起定的」');
  } finally {
    cleanup();
  }
});

test('共同行程：面板能加能删，快照里读得到', async () => {
  const { world, cleanup } = await boot();
  try {
    const s1 = await world.panelInvoke('now', 'ownerPlanAdd', [{ city: '京都', days: 3, spot: '看一次町屋' }]);
    const rows = s1.ownerPlans ?? [];
    assert.equal(rows.length, 1);
    assert.equal(rows[0].days, 3);

    const s2 = await world.panelInvoke('now', 'ownerPlanRemove', [{ id: rows[0].id }]);
    assert.equal((s2.ownerPlans ?? []).length, 0);
  } finally {
    cleanup();
  }
});

test('共同行程：写进状态并落盘，读档还在', async () => {
  const { world, dataDir, cleanup } = await boot();
  try {
    await world.panelInvoke('now', 'ownerPlanAdd', [{ city: '巴黎', days: 2, note: '一起看海' }]);
    const again = new StateStore(dataDir).load('lanzhou').state;
    const saved = again.ownerPlans ?? [];
    assert.equal(saved.length, 1);
    assert.equal(saved[0].cityName, '巴黎');
    assert.equal(saved[0].note, '一起看海');
  } finally {
    cleanup();
  }
});

test('共同行程：写进提示词，她才看得见', async () => {
  const { world, cleanup } = await boot();
  try {
    const empty = world.envPromptVars()['journey.ownerPlan'];
    assert.match(String(empty), /还没有/, '没有计划时也要给一句人话，别给空串');

    await world.panelInvoke('now', 'ownerPlanAdd', [{ city: '巴黎', days: 4, spot: '坐船' }]);
    const vars = world.envPromptVars()['journey.ownerPlan'];
    assert.match(String(vars), /巴黎/);
    assert.match(String(vars), /坐船/);
  } finally {
    cleanup();
  }
});
