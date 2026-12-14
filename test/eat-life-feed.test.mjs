/**
 * 她吃了饭，「模拟鱼生」那头得真的吃到（2026-12-11 Mr.Q 报障）。
 *
 * 原话：「journey 吃了饭，life 却没有吃饭，饱食度也没回复」。
 *
 * ## 病根两层
 *
 * ① `journey_eat` 的描述就是「Go eat a dish right now」，可它的实现只调了
 *    `setSlot()` 改日程那行字 —— 五维一点没动。她嘴上说吃过了，面板上还饿着。
 * ② 节拍反哺（`advanceBeats`）只认 `breakfast / lunch / dinner` 三种 kind。
 *    落在空档里的自由格是 `kind: 'beat'`，就算写着「吃了碗牛肉面」也永远不给饱腹。
 *
 * ## 这条测试守四件事
 *
 * 1. 空档里当场去吃 → 立刻有一张 food=30 的条子；
 * 2. 同一格稍后又被节拍走过 → **不重复加**（一顿饭只算一次）；
 * 3. 自由格里自己写的饭（没走 journey_eat）→ 节拍也给 +18；
 * 4. 落点是今天还没到点的三餐格 → 不当场喂，交给节拍到点反哺一次。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { cityById } = await import('../src/geo/cities.ts');

/** 重庆当地 13:00（UTC+8 → 05:00Z）：午饭过去了，下午还没排满。 */
const NOON = new Date('2026-11-09T05:00:00Z');

function tickets(dir) {
  const d = join(dir, 'life-spend');
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((n) => n.endsWith('.json'))
    .map((n) => JSON.parse(readFileSync(join(d, n), 'utf8')));
}

function stubFetch(pois) {
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ status: '1', pois }),
  });
  return () => { globalThis.fetch = real; };
}

const okPois = [
  { name: '巷口老灶面馆', address: '渝中区民生路', type: '餐饮服务;中餐厅;面馆', biz_ext: { rating: '4.5' } },
];

async function settled(now = NOON) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-eat-life-'));
  writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', amapKey: 'test-key' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => now,
  });
  w.st = {
    ...w.st,
    phase: 'staying',
    hereId: 'chongqing',
    currentCityId: 'chongqing',
    arrivedAt: '2026-11-08T02:00:00Z',
    days: 3,
    tripStartedAt: '2026-11-01T02:00:00Z',
  };
  await w.rebuildPlan(now, 'full', 0);
  return { w, dir };
}

test('预约未来空档格（15:30）：当下 0 笔，到点精确 1 笔，再推进仍 1 笔', async () => {
  const { w, dir } = await settled();
  const restore = stubFetch(okPois);
  try {
    const r = await w.tools().find((t) => t.name === 'journey_eat').handler({ dish: '牛肉面', time: '15:30' });
    assert.equal(r.isError, undefined, `调用失败：${r.text}`);
    assert.match(r.text, /到点再结算饱腹/, '预约回执要说明到点才结算');
    assert.equal(tickets(dir).filter((x) => x.note === '旅途正餐').length, 0, '预约当下不能先发饱腹');
    assert.equal(w.st.lifeEffectLedger.scheduledMeals.length, 1, '预约要落进持久化账本');

    /* 推进到 15:30 —— 只结算一次 */
    await w.advanceBeats(new Date(NOON.getTime() + 2.5 * 3_600_000), cityById('chongqing'), 15.5, '2026-11-09');
    const due = tickets(dir).filter((x) => x.note === '旅途正餐');
    assert.equal(due.length, 1, `到点只该加一次：${JSON.stringify(tickets(dir))}`);
    assert.equal(due[0].vitalsDelta.food, 30);
    assert.equal(due[0].amount, 0, '五维反哺不扣钱');
    assert.match(due[0].moodlet?.text ?? '', /巷口老灶面馆/, '查到真店时应带一条合口味的心情');
    assert.equal(w.st.lifeEffectLedger.scheduledMeals.length, 0, '结算后预约出账');

    /* 再推进到 16:00 —— 不能重复 */
    await w.advanceBeats(new Date(NOON.getTime() + 3 * 3_600_000), cityById('chongqing'), 16.0, '2026-11-09');
    assert.equal(tickets(dir).filter((x) => x.note === '旅途正餐').length, 1, '同一顿不该算两回');
  } finally {
    restore();
    await w.stop?.();
  }
});

test('当下立即进食（传当前时刻）：journey_eat 立刻递一张 food=30 的条子，节拍再走过不重复', async () => {
  const { w, dir } = await settled();
  const restore = stubFetch(okPois);
  try {
    const r = await w.tools().find((t) => t.name === 'journey_eat').handler({ dish: '牛肉面', time: '13:00' });
    assert.equal(r.isError, undefined, `调用失败：${r.text}`);
    const meal = tickets(dir).filter((x) => x.note === '旅途正餐');
    assert.equal(meal.length, 1, `应当场递一张餐食条子，实际：${JSON.stringify(tickets(dir))}`);
    assert.equal(meal[0].vitalsDelta.food, 30);
    assert.equal(meal[0].amount, 0, '五维反哺不扣钱');
    assert.match(meal[0].moodlet?.text ?? '', /巷口老灶面馆/, '查到真店时应带一条合口味的心情');

    /* 这一格稍后被节拍走过 —— 不能再加一份饱腹 */
    await w.advanceBeats(new Date(NOON.getTime() + 3 * 3_600_000), cityById('chongqing'), 16.0, '2026-11-09');
    assert.equal(tickets(dir).filter((x) => x.note === '旅途正餐').length, 1, `同一顿不该算两回：${JSON.stringify(tickets(dir))}`);
  } finally {
    restore();
    await w.stop?.();
  }
});

test('自由格里自己写的饭（没走 journey_eat）：节拍也给一口饱腹', async () => {
  const { w, dir } = await settled();
  try {
    w.plan = {
      ...w.plan,
      beats: [
        ...w.plan.beats.filter((b) => b.at !== 15.5),
        { kind: 'beat', at: 15.5, what: '在巷口小馆吃了碗牛肉面' },
      ],
    };
    w.st = { ...w.st, lastBeatKey: '2026-11-09|breakfast|7.5' };
    await w.advanceBeats(new Date(NOON.getTime() + 3_600_000), cityById('chongqing'), 16.0, '2026-11-09');
    const meal = tickets(dir).filter((x) => x.note === '旅途加餐');
    assert.equal(meal.length, 1, `自由格的饭也该算一顿：${JSON.stringify(tickets(dir))}`);
    assert.equal(meal[0].vitalsDelta.food, 18);
  } finally {
    await w.stop?.();
  }
});

test('落点还是今天没到点的三餐格：不当场喂，到点由节拍给一次（不叠两份）', async () => {
  const { w, dir } = await settled();
  const restore = stubFetch(okPois);
  try {
    const r = await w.tools().find((t) => t.name === 'journey_eat').handler({ dish: '牛肉面', time: '晚饭' });
    assert.equal(r.isError, undefined, `调用失败：${r.text}`);
    assert.equal(tickets(dir).length, 0, '晚饭还没到点，这时候不该先加一份饱腹');

    w.st = { ...w.st, lastBeatKey: '2026-11-09|lunch|12.5' };
    await w.advanceBeats(new Date(NOON.getTime() + 6 * 3_600_000), cityById('chongqing'), 18.6, '2026-11-09');
    const meal = tickets(dir).filter((x) => x.note === '旅途正餐');
    assert.equal(meal.length, 1, `到点只该加一次：${JSON.stringify(tickets(dir))}`);
    assert.equal(meal[0].vitalsDelta.food, 30);
  } finally {
    restore();
    await w.stop?.();
  }
});
