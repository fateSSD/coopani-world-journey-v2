import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { spotProfile } = await import('../src/geo/spot-profile.ts');
const { buildPhotoFacts } = await import('../src/photo-facts.ts');
const { photoTitle } = await import('../src/photo.ts');
const { localMoment } = await import('../src/clock.ts');

function stayingWorld(dir, nowRef, beats) {
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => nowRef.val,
  });
  const city = cityById('chengdu');
  const moment = localMoment(nowRef.val, city.tz);
  w.st.phase = 'staying';
  w.st.hereId = 'chengdu';
  w.st.lodging = { name: '门徒酒店', kind: '快捷连锁', feel: '干净舒服', daily: 160, tier: 'standard' };
  w.plan = beats === null ? null : {
    cityId: 'chengdu',
    dateKey: moment.dateKey,
    shape: 'full',
    beats,
  };
  return { w, city, moment };
}

test('Bug 1 回归：23 点酒店节点后、跨零点未到首节点、计划为空凌晨均准确判定为「门徒酒店房间（室内）」', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-wherenow-'));
  try {
    // 1) 23:10 人在酒店，哪怕当天有宽窄巷子活动节点
    const nowRef = { val: new Date('2026-12-01T23:10:00+08:00') };
    const { w, city } = stayingWorld(dir, nowRef, [
      { at: 7, kind: 'wake', what: '起床' },
      { at: 14, kind: 'activity', what: '下午，宽窄巷子', spot: '宽窄巷子' },
      { at: 21, kind: 'hotel', what: '回酒店歇着' },
    ]);
    assert.deepEqual(w.whereNowAt(23.16), { kind: 'lodging', spot: '门徒酒店房间' });
    const sc1 = w.photoSceneNow();
    assert.equal(sc1.ok, true);
    if (sc1.ok) {
      assert.equal(sc1.spot, '门徒酒店房间');
      assert.equal(photoTitle(city.name, sc1.spot, sc1.hour, 'ground', 'ground'), '成都门徒酒店房间');
      const facts = buildPhotoFacts({ city, hour: sc1.hour, dateKey: sc1.dateKey, spot: sc1.spot, weather: null });
      assert.equal(facts.indoor, true);
      assert.equal(facts.placeLabel, '成都·门徒酒店房间');
    }

    // 2) 跨零点 00:15：当天 plan.beats 全在未来（at >= 7），last 为空但处于 staying，仍应判门徒酒店房间
    nowRef.val = new Date('2026-12-02T00:15:00+08:00');
    const sc2 = stayingWorld(dir, nowRef, [
      { at: 7, kind: 'wake', what: '起床' },
      { at: 9, kind: 'activity', what: '宽窄巷子', spot: '宽窄巷子' },
    ]).w.photoSceneNow();
    assert.equal(sc2.ok, true);
    if (sc2.ok) {
      assert.equal(sc2.spot, '门徒酒店房间');
      assert.equal(photoTitle('成都', sc2.spot, sc2.hour, 'ground', 'ground'), '成都门徒酒店房间');
    }

    // 3) plan 为空且凌晨 00:15 (< 7) 或夜里 22:00 (>= 21) -> 返回门徒酒店房间
    nowRef.val = new Date('2026-12-02T00:15:00+08:00');
    assert.deepEqual(stayingWorld(dir, nowRef, null).w.whereNowAt(0.25), { kind: 'lodging', spot: '门徒酒店房间' });
    nowRef.val = new Date('2026-12-01T22:00:00+08:00');
    assert.deepEqual(stayingWorld(dir, nowRef, null).w.whereNowAt(22), { kind: 'lodging', spot: '门徒酒店房间' });

    // 4) 白天 14:30 在宽窄巷子：保持返回「宽窄巷子」室外景点，不被误判为室内酒店
    nowRef.val = new Date('2026-12-01T14:30:00+08:00');
    const dayW = stayingWorld(dir, nowRef, [
      { at: 7, kind: 'wake', what: '起床' },
      { at: 14, kind: 'activity', what: '宽窄巷子', spot: '宽窄巷子' },
      { at: 21, kind: 'hotel', what: '回酒店' },
    ]).w;
    assert.deepEqual(dayW.whereNowAt(14.5), { kind: 'spot', spot: '宽窄巷子' });
    assert.equal(photoTitle('成都', '宽窄巷子', 14.5), '午后的宽窄巷子');

    // 5) 守门：spotProfile 仅识别房间/客房/套房为室内 lodging，不误伤普通室外街巷/博物馆
    assert.equal(spotProfile('门徒酒店房间').indoor, true);
    assert.equal(spotProfile('宽窄巷子').indoor, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
