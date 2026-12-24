import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cityByName, cityById, CITIES } from '../src/geo/cities.ts';

test('香港 / 澳门 登记为中国香港 / 中国澳门 的别称', () => {
  assert.equal(cityByName('香港')?.id, 'xianggang');
  assert.equal(cityByName('中国香港')?.id, 'xianggang');
  assert.equal(cityByName('澳门')?.id, 'aomen');
  assert.equal(cityByName('中国澳门')?.id, 'aomen');
  assert.equal(cityByName('澳門')?.id, 'aomen');
  assert.equal(cityByName('香港市')?.id, 'xianggang');
  assert.equal(cityByName('香港特别行政区')?.id, 'xianggang');
  assert.equal(cityByName('澳门特别行政区')?.id, 'aomen');
  assert.equal(cityByName('HK')?.id, 'xianggang');
  assert.equal(cityByName('hongkong')?.id, 'xianggang');
  assert.equal(cityByName('Hong Kong')?.id, 'xianggang');
  assert.equal(cityByName('macau')?.id, 'aomen');
  assert.equal(cityByName('macao')?.id, 'aomen');
  assert.equal(cityByName('xianggang')?.id, 'xianggang');
  assert.equal(cityByName('aomen')?.id, 'aomen');
  assert.equal(cityById('xianggang')?.name, '中国香港');
  assert.equal(cityById('aomen')?.name, '中国澳门');
  assert.equal(CITIES.length, 267, '别名不得扩充城市总数');
  assert.equal(cityByName('北京')?.id, 'beijing');
  assert.equal(cityByName('不存在的城市xyz'), null);
});
