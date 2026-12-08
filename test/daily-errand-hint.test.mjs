import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');

// 当地正午前后，留足下午可修改的行程格子
const NOON = new Date('2026-11-09T04:00:00Z');

async function bootStaying(cityId, t = NOON) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-errand-'));
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', amapKey: 'test-key' },
    dataDir: dir,
    botName: 'Chloe',
    now: () => t,
  });
  w.st = {
    ...w.st,
    phase: 'staying',
    hereId: cityId,
    currentCityId: cityId,
    arrivedAt: '2026-11-08T02:00:00Z',
    days: 3,
    tripStartedAt: '2026-11-01T02:00:00Z',
  };
  await w.rebuildPlan(t, 'full', 0);
  return {
    w,
    goTo: w.tools().find((tool) => tool.name === 'journey_go_to'),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test('日常出门（超市/便利店/附近咖啡馆等）识别为日常外出并引导至正确工具', async () => {
  const { w, goTo, cleanup } = await bootStaying('nanjing');
  try {
    // 1) journey_go_to: 「南京超市」不走城际找城报错，改为引导日常工具
    const rGo = await goTo.handler({ city: '南京超市' });
    assert.equal(rGo.isError, true);
    assert.match(String(rGo.text), /日常去处/);
    assert.match(String(rGo.text), /journey_set_slot/);
    assert.doesNotMatch(String(rGo.text), /可去这些地方|没去过这座/);

    // 2) changePlan: 多种日常场所表达命中提示且不甩 8 景点列表
    for (const place of ['市区商圈超市', '楼下便利店', '附近的咖啡馆', '菜场买菜']) {
      const rPlan = await w.changePlan(place, '');
      assert.equal(rPlan.isError, true, `${place} 应返回纠偏提示`);
      assert.match(String(rPlan.text), /日常去处/, `${place} 未命中日常提示：${rPlan.text}`);
      assert.match(String(rPlan.text), /journey_set_slot|journey_eat|journey_taste/);
      assert.doesNotMatch(String(rPlan.text), /今日已有/, `${place} 不应甩出当日景点清单`);
    }

    // 3) 反向保护：真城名 / 真景点 / 普通未知地点不被误伤
    const rRealSpot = await w.changePlan('夫子庙', '');
    assert.doesNotMatch(String(rRealSpot.text), /日常去处/, `真景点「夫子庙」不应被拦：${rRealSpot.text}`);
    assert.ok(!rRealSpot.isError || /本来就要去|已在/.test(String(rRealSpot.text)), `真景点「夫子庙」未走正常行程解析：${rRealSpot.text}`);

    const rUnknown = await w.changePlan('随便一个陌生地方xyz', '');
    assert.equal(rUnknown.isError, true);
    assert.doesNotMatch(String(rUnknown.text), /日常去处/, '普通未知地点不应误走日常提示');

    const rRealCity = await goTo.handler({ city: '成都' });
    assert.equal(rRealCity.isError, undefined, `真城市「成都」不应被误拦：${rRealCity.text}`);
    assert.equal(w.st.phase, 'traveling');
    assert.equal(w.st.leg?.toId, 'chengdu');
  } finally {
    cleanup();
  }
});

test('北海停留期间「涠洲岛」真景点绝不被 dailyErrandHint 误拦', async () => {
  const { w, cleanup } = await bootStaying('beihai');
  try {
    const r = await w.changePlan('涠洲岛', '');
    assert.doesNotMatch(String(r.text), /日常去处/, `「涠洲岛」不应被 dailyErrandHint 误拦：${r.text}`);
    assert.ok(!r.isError || /本来就要去|已在/.test(String(r.text)), `「涠洲岛」未按真景点解析：${r.text}`);
  } finally {
    cleanup();
  }
});
