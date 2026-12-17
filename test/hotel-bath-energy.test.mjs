/**
 * 单 27 Journey 侧：酒店夜间洗浴「洗澡放松、缓慢回精力」数值对齐。
 *
 * 判据：
 *  - 普通酒店冲澡（冲个澡 / 冲热水澡）由 { clean: 50 } 改为 { clean: 50, energy: 6 }
 *  - 泡澡（泡澡 / luxury / view）保持 { clean: 55, energy: 6 }
 *  - onsen / spa 保持 { clean: 45, energy: 20, fun: 15 }
 *  - 既有票据描述/去重测试（journey-life-vitals-sync / life-vitals-bridge）不破
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { hotelNightLifeEffect } = await import('../src/plan/leisure.ts');

test('单27：hotelNightLifeEffect 普通酒店冲澡补 energy=6，泡澡/onsen/spa 数值不变', () => {
  for (const label of ['冲个澡', '冲热水澡']) {
    const eff = hotelNightLifeEffect('bath', label, 'budget');
    assert.equal(eff.vitalsDelta.clean, 50, `${label} clean 应保持 50`);
    assert.equal(eff.vitalsDelta.energy, 6, `${label} energy 应为 6（与泡澡对齐、消除不放松）`);
    assert.equal(eff.note, '酒店冲热水澡');
    assert.equal(eff.moodlet?.kind, 'good');
  }

  /* 泡澡（普通酒店 label=泡澡、或 luxury/view 酒店）保持 clean 55 / energy 6。 */
  for (const eff of [
    hotelNightLifeEffect('bath', '泡澡', 'budget'),
    hotelNightLifeEffect('bath', '冲个澡', 'luxury'),
    hotelNightLifeEffect('bath', '冲个澡', 'view'),
  ]) {
    assert.equal(eff.vitalsDelta.clean, 55);
    assert.equal(eff.vitalsDelta.energy, 6);
    assert.equal(eff.note, '酒店泡澡');
  }

  /* onsen / spa 保持 energy 20。 */
  const onsen = hotelNightLifeEffect('onsen', '泡汤', 'mid');
  assert.equal(onsen.vitalsDelta.clean, 45);
  assert.equal(onsen.vitalsDelta.energy, 20);
  assert.equal(onsen.vitalsDelta.fun, 15);
  const spa = hotelNightLifeEffect('spa', 'SPA', 'luxury');
  assert.equal(spa.vitalsDelta.clean, 45);
  assert.equal(spa.vitalsDelta.energy, 20);
  assert.equal(spa.vitalsDelta.fun, 15);
});
