import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { cityById, FEATURES, ferryTo, vistaOf } = await import('../src/geo/cities.ts');

test('putian 城市基础档案、交通可达性与 9 大景点完整', () => {
  const c = cityById('putian');
  assert.ok(c, 'putian 必须存在于 CITIES');
  assert.equal(c.name, '莆田');
  assert.equal(c.region, '福建');
  assert.equal(c.lat, 25.44);
  assert.equal(c.lon, 119.01);
  assert.equal(c.air, false);
  assert.equal(c.rail, true);
  assert.equal(c.port, true);
  assert.equal(c.priceIdx, 0.9);
  assert.equal(c.terrain?.sea, true);
  assert.equal(c.terrain?.mountain, true);
  assert.equal(c.terrain?.lake, false);
  assert.equal(c.archetype, 'coastal');
  assert.equal(c.climate, 'humid-hot');
  assert.ok(Array.isArray(c.spots) && c.spots.length >= 9);
  for (const spot of ['湄洲岛', '妈祖祖庙', '南日岛', '兴化府历史文化街区', '木兰陂', '广化寺', '九鲤湖']) {
    assert.ok(c.spots.includes(spot), `缺少景点：${spot}`);
  }
});

test('putian 特色饮食、风物锚点、VISTA 长度与渡轮航线符合规范', () => {
  const c = cityById('putian');
  assert.ok(c.foods.length >= 4);
  const feat = FEATURES.putian;
  assert.ok(feat?.landmark === '妈祖祖庙');
  assert.ok(c.foods.includes(feat.food), 'FEATURES.food 必须在 FOODS 列表中');
  assert.equal(c.foods.some((f) => /店|馆|酒楼|餐厅/.test(f)), false, '饮食列表不得出现具体餐厅店名');

  const vista = vistaOf('putian');
  assert.ok(vista.length >= 20 && vista.length <= 45, `VISTA 长度必须在 20-45 字内，实际 ${vista.length}`);

  assert.equal(ferryTo('putian', '湄洲岛')?.tier, 'short');
  assert.deepEqual(ferryTo('putian', '妈祖祖庙'), ferryTo('putian', '湄洲岛'));
  assert.equal(ferryTo('putian', '南日岛')?.tier, 'mid');
});

test('putian 两个农历跨月节庆与 city-play.json 夜间游玩条目完整', () => {
  const c = cityById('putian');
  const fests = c.festivals || [];
  assert.equal(fests.length, 2);
  const yuanxiao = fests.find((f) => f.name.includes('元宵'));
  const mazu = fests.find((f) => f.name.includes('妈祖'));
  assert.deepEqual(yuanxiao?.months, [2, 3]);
  assert.deepEqual(mazu?.months, [4, 5]);

  const playMap = JSON.parse(readFileSync(new URL('../data/city-play.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(playMap.putian) && playMap.putian.length >= 3);
});
