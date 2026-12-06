/**
 * 在家也能排「本地一日游」。（2026-12-05，Mr.Q 的诉求）
 *
 * 原来 `this.plan` 只在旅行时构建，home 时是 null，于是
 *   `journey_plan_change` → 「今天的日程还没排出来」
 *   `journey_set_slot` / `journey_eat` → 「她这会儿不在城里待着」
 * 当天来回的市内安排（下午去鹅岭、晚上吃火锅）进不了 state、不出行程卡。
 *
 * 现在 home 时按当前城市惰性建一份轻日程（住宿固定成「自己家」，不查酒店），
 * 只放开这三个入口；其余 `phase !== 'staying'` 的守卫照旧挡住。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { JourneyWorld } from '../src/world.ts';
import { initialState, StateStore } from '../src/state.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { cityById } from '../src/geo/cities.ts';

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

async function bootHome() {
  const dataDir = mkdtempSync(join(tmpdir(), 'jr-home-plan-'));
  new StateStore(dataDir).save(initialState('lanzhou'));
  const world = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' },
    dataDir,
    botName: '大肥鱼',
    /* 兰州当地中午 12:00 —— 还有下午和晚上可以排。 */
    now: () => new Date('2026-12-05T04:00:00Z'),
  });
  await world.start(fakeHost());
  return { world, cleanup: () => rmSync(dataDir, { recursive: true, force: true }) };
}

test('在家：日程是 null，这是原来的样子（前提没变）', async () => {
  const { world, cleanup } = await bootHome();
  try {
    assert.equal(world.st.phase, 'home');
    assert.equal(world.plan, null, 'home 启动时不该有旅行日程');
  } finally {
    cleanup();
  }
});

test('在家：改景点能排进去，日程会现建出来', async () => {
  const { world, cleanup } = await bootHome();
  try {
    const lz = cityById('lanzhou');
    /* 先用第一处景点把日程建出来（这时它可能本来就在表上，回执是「不用改」）。 */
    await world.changePlan(lz.slots[0], '');
    assert.ok(world.plan, '排完就该有一份日程');
    assert.equal(world.plan.lodging.kind, '自己家', '在家不该掷出酒店');

    /* 再挑一个今天还没排的，真换一次。 */
    await world.changePlan(lz.slots[0], '');
    const current = new Set(
      world.plan.beats.filter((b) => b.kind === 'activity').map((b) => b.spot ?? ''),
    );
    const spare = lz.slots.find((s) => ![...current].some((x) => x.includes(s) || s.includes(x)));
    assert.ok(spare, `兰州景点都被排进去了？至少要有备用：${[...current].join('、')}`);

    const r = await world.changePlan(spare, '');
    assert.equal(r.isError, undefined, `换景点失败：${r.text}`);
    const after = world.plan.beats.filter((b) => b.kind === 'activity').map((b) => b.spot ?? '');
    assert.ok(after.some((x) => x.includes(spare) || spare.includes(x)), `日程里没有「${spare}」：${after.join('、')}`);
  } finally {
    cleanup();
  }
});

test('在家：改作息与吃饭也不再被 phase 拒掉', async () => {
  const { world, cleanup } = await bootHome();
  try {
    const lz = cityById('lanzhou');
    await world.changePlan(lz.slots[0], '');

    const slot = world.setSlot('20:00', '晚上出门散步');
    assert.equal(slot.isError, undefined, `改作息失败：${slot.text}`);

    const eat = await world.eat('火锅', '晚饭');
    assert.equal(eat.isError, undefined, `找馆子失败：${eat.text}`);

    const texts = world.plan.beats.map((b) => b.what).join(' | ');
    assert.match(texts, /火锅|散步/, `日程里没留下安排：${texts}`);
  } finally {
    cleanup();
  }
});

test('在家说一句吃饭，日程里不许凭空冒出景点（2026-12-06 读者 donahuema）', async () => {
  const { world, cleanup } = await bootHome();
  try {
    /*
     * 现象：主人只说一句「走吧」，她调一次 `journey_eat`，
     * 原来 `bare` 还没加，`planDay(shape:'full')` 会把兰州景点库一次排满，
     * 回执里出现「14:30 下午、16:15 还在…」这种她跟本没说过的地方 ——
     * 她读成「主人安排的」，还写进日记。
     */
    const r = await world.eat('牛肉面', '');
    assert.equal(r.isError, undefined, `找馆子失败：${r.text}`);

    const acts = (world.plan?.beats ?? []).filter((b) => b.kind === 'activity');
    assert.equal(acts.length, 0, `凭空排了景点：${acts.map((b) => b.what).join('、')}`);
    assert.doesNotMatch(r.text, /下午，|还在/, `回执里带了没发生过的行程：${r.text}`);

    /* 三餐与回家睡觉要在 —— 这是骨架该有的。 */
    const kinds = new Set((world.plan?.beats ?? []).map((b) => b.kind));
    for (const k of ['breakfast', 'lunch', 'dinner', 'hotel', 'sleep']) {
      assert.ok(kinds.has(k), `骨架缺了「${k}」：${[...kinds].join('、')}`);
    }
  } finally {
    cleanup();
  }
});

test('在家：骨架里的景点是她自己加的，回执里说清不是主人排的', async () => {
  const { world, cleanup } = await bootHome();
  try {
    const lz = cityById('lanzhou');
    const r = await world.changePlan(lz.slots[0], '');
    assert.equal(r.isError, undefined, `加景点失败：${r.text}`);
    assert.match(r.text, /你自己定的|原本没排/, `回执没交代来源：${r.text}`);

    const acts = world.plan.beats.filter((b) => b.kind === 'activity');
    assert.equal(acts.length, 1, `只该加一格，实际 ${acts.length} 格`);
    assert.ok(acts[0].at >= 14 && acts[0].at <= 17.5, `时段不合理：${acts[0].at}`);
  } finally {
    cleanup();
  }
});

test('在家：路上（traveling）仍然不许改城里行程', async () => {
  const { world, cleanup } = await bootHome();
  try {
    world.st = { ...world.st, phase: 'traveling' };
    const r = await world.changePlan('中山桥', '');
    assert.equal(r.isError, true, '在路上不该能改城里行程');
    assert.match(r.text, /路上/);
  } finally {
    cleanup();
  }
});
