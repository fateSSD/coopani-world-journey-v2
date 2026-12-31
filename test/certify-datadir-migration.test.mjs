/**
 * 官方 [certify] `<dataDir>` 文件命名隔离（journey-* 前缀）与老存档无损平滑迁移测试。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { JourneyWorld } from '../src/world.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { initialState, StateStore } from '../src/state.ts';
import { PhotoBook } from '../src/photo-book.ts';
import { UiStore } from '../src/ui.ts';
import { DiaryStore } from '../src/diary.ts';
import { TravelMemoryStore } from '../src/travel-memory.ts';
import { PartyLog } from '../src/party-log.ts';
import { probeLegacyUid } from '../src/hub-client.ts';

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'jr-cert-mig-'));
}

test('老存档全部 10 项裸名文件/目录在启动后无损迁移至 journey-* 前缀', () => {
  const dir = makeTempDir();
  try {
    // 准备 10 项旧版裸名存档
    const legacyState = { ...initialState('chengdu'), hereId: 'nanjing', everVisited: ['chengdu', 'nanjing'], spent: 888 };
    writeFileSync(join(dir, 'state.json'), JSON.stringify(legacyState, null, 2), 'utf8');
    writeFileSync(join(dir, 'photos.json'), JSON.stringify([
      { handle: 'log:test1', dateKey: '2026-12-30', cityId: 'nanjing', cityName: '南京', title: '玄武湖', at: '2026-12-30T10:00:00Z' },
    ]), 'utf8');
    writeFileSync(join(dir, 'ui.json'), JSON.stringify({ guideSeenAt: '2026-12-30T08:00:00Z', guideVersion: 1 }), 'utf8');
    mkdirSync(join(dir, 'diary'), { recursive: true });
    writeFileSync(join(dir, 'diary', '2026-12.md'), [
      '# 2026 年 12 月 · 旅行日记',
      '',
      '---',
      'date: 2026-12-30',
      'city: 南京',
      'cityId: nanjing',
      '---',
      '',
      '在玄武湖边散步。',
      '',
    ].join('\n'), 'utf8');
    writeFileSync(join(dir, 'poi-cache.json'), JSON.stringify({ version: 4, entries: {} }), 'utf8');
    writeFileSync(join(dir, 'eatery-cache.json'), JSON.stringify({ entries: {} }), 'utf8');
    writeFileSync(join(dir, 'weather-cache.json'), JSON.stringify({ entries: {} }), 'utf8');
    writeFileSync(join(dir, 'travel-memory.json'), JSON.stringify({
      version: 1, everVisited: ['chengdu', 'nanjing', 'kyoto'], wishes: ['nara'], spent: 999, earned: 100, updatedAt: '2026-12-30T12:00:00Z',
    }), 'utf8');
    writeFileSync(join(dir, 'party-log.json'), JSON.stringify([
      { id: '0123456789abcdef', pets: ['小满'], days: 3, at: '2026-12-20T00:00:00Z', city: '京都' },
    ]), 'utf8');
    const legacyUid = 'aabbccddeeff001122334455';
    writeFileSync(join(dir, 'meet-uid.txt'), `${legacyUid}\n`, 'utf8');

    // 构造 JourneyWorld 触发全量迁移
    const cfg = { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '成都' };
    const w = new JourneyWorld({ cfg, dataDir: dir, botName: '大肥鱼' });

    // 1-9：纯自用文件与目录已迁移到 journey-*
    for (const newName of [
      'journey-state.json',
      'journey-photos.json',
      'journey-ui.json',
      'journey-diary',
      'journey-poi-cache.json',
      'journey-eatery-cache.json',
      'journey-weather-cache.json',
      'journey-travel-memory.json',
      'journey-party-log.json',
    ]) {
      assert.equal(existsSync(join(dir, newName)), true, `迁移后应存在 ${newName}`);
    }

    // 数据内容 100% 无损读回
    const loadedState = w.store.load('chengdu');
    assert.equal(loadedState.problem, null);
    assert.equal(loadedState.state.hereId, 'nanjing');
    assert.equal(loadedState.state.spent, 888);

    assert.equal(w.photos.count(), 1);
    assert.equal(w.photos.list()[0].cityId, 'nanjing');

    assert.equal(w.diary.current.dir, join(dir, 'journey-diary'));
    const entry = w.diary.read('2026-12-30');
    assert.ok(entry && entry.body.includes('玄武湖'));

    const mem = w.travelMemory.read();
    assert.ok(mem && mem.everVisited.includes('kyoto') && mem.wishes.includes('nara'));

    const parties = w.partyLog.list();
    assert.equal(parties.length, 1);
    assert.equal(parties[0].city, '京都');

    // 10：meet-uid.txt 平滑复制到 journey-meet-uid.txt，同时保留旧 meet-uid.txt 防未升级跨包裂号
    const uid = w.meetUid();
    assert.equal(uid, legacyUid);
    assert.equal(existsSync(join(dir, 'journey-meet-uid.txt')), true);
    assert.equal(readFileSync(join(dir, 'journey-meet-uid.txt'), 'utf8').trim(), legacyUid);
    assert.equal(existsSync(join(dir, 'meet-uid.txt')), true, '应保留旧 meet-uid.txt 兼容未升级的协同扩展');
    assert.equal(probeLegacyUid(dir), legacyUid);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('新路径已存在时，旧裸名文件绝不覆盖新存档', () => {
  const dir = makeTempDir();
  try {
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ ...initialState('chengdu'), hereId: 'xian', spent: 111 }), 'utf8');
    writeFileSync(join(dir, 'journey-state.json'), JSON.stringify({ ...initialState('chengdu'), hereId: 'osaka', spent: 777 }), 'utf8');

    const store = new StateStore(dir);
    const loaded = store.load('chengdu');
    assert.equal(loaded.state.hereId, 'osaka');
    assert.equal(loaded.state.spent, 777);

    writeFileSync(join(dir, 'photos.json'), JSON.stringify([{ handle: 'log:old', dateKey: '2026-01-01', cityId: 'xian', cityName: '西安', title: '旧图', at: '2026-01-01T00:00:00Z' }]), 'utf8');
    writeFileSync(join(dir, 'journey-photos.json'), JSON.stringify([{ handle: 'log:new', dateKey: '2026-12-31', cityId: 'osaka', cityName: '大阪', title: '新图', at: '2026-12-31T00:00:00Z' }]), 'utf8');
    const pb = new PhotoBook(dir);
    assert.equal(pb.list()[0].handle, 'log:new');

    writeFileSync(join(dir, 'ui.json'), JSON.stringify({ guideSeenAt: null, guideVersion: 0 }), 'utf8');
    writeFileSync(join(dir, 'journey-ui.json'), JSON.stringify({ guideSeenAt: '2026-12-31T00:00:00Z', guideVersion: 1 }), 'utf8');
    const ui = new UiStore(dir);
    assert.equal(ui.guideSeen, true);

    mkdirSync(join(dir, 'diary'), { recursive: true });
    writeFileSync(join(dir, 'diary', '2026-01.md'), '---\ndate: 2026-01-01\ncity: 西安\ncityId: xian\n---\n\n旧日记。\n', 'utf8');
    mkdirSync(join(dir, 'journey-diary'), { recursive: true });
    writeFileSync(join(dir, 'journey-diary', '2026-12.md'), '---\ndate: 2026-12-31\ncity: 大阪\ncityId: osaka\n---\n\n新日记。\n', 'utf8');
    const ds = new DiaryStore(dir);
    assert.ok(ds.read('2026-12-31'));
    assert.equal(ds.read('2026-01-01'), null);

    writeFileSync(join(dir, 'travel-memory.json'), JSON.stringify({ version: 1, everVisited: ['xian'], wishes: [], spent: 1, earned: 0, updatedAt: '2026-01-01T00:00:00Z' }), 'utf8');
    writeFileSync(join(dir, 'journey-travel-memory.json'), JSON.stringify({ version: 1, everVisited: ['nara'], wishes: [], spent: 2, earned: 0, updatedAt: '2026-12-31T00:00:00Z' }), 'utf8');
    const tm = new TravelMemoryStore(dir);
    assert.deepEqual(tm.read()?.everVisited, ['nara']);

    writeFileSync(join(dir, 'party-log.json'), JSON.stringify([{ id: '1111111111111111', pets: ['旧'], days: 1, at: '2026-01-01T00:00:00Z', city: '西安' }]), 'utf8');
    writeFileSync(join(dir, 'journey-party-log.json'), JSON.stringify([{ id: '2222222222222222', pets: ['新'], days: 2, at: '2026-12-31T00:00:00Z', city: '奈良' }]), 'utf8');
    const pl = new PartyLog(dir);
    assert.equal(pl.list()[0].city, '奈良');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
