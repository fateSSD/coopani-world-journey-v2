/**
 * 官方 [certify] `<dataDir>` 文件命名隔离（journey-* 前缀）与老存档无损平滑迁移测试（含 1.4 / 1.5 / 1.6 专项回归）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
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

function fakeHost(warns = []) {
  return {
    log: {
      trace() {},
      debug() {},
      info() {},
      warn: (m) => warns.push(String(m)),
      error() {},
    },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

/**
 * 在 Windows 上使用 .NET FileShare.None 持有真实独占文件锁；
 * 非 Windows 平台退化为 chmod 0o000 模拟不可读/不可迁移。
 */
async function holdExclusiveLock(filePath) {
  if (process.platform === 'win32') {
    const script = [
      `$p = $env:JR_LOCK_PATH`,
      `$fs = [System.IO.File]::Open($p, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)`,
      `[Console]::Out.WriteLine('LOCKED')`,
      `[Console]::Out.Flush()`,
      `[void][Console]::In.ReadLine()`,
      `$fs.Dispose()`,
    ].join('; ');
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, JR_LOCK_PATH: filePath },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    await new Promise((resolve, reject) => {
      let buf = '';
      const timer = setTimeout(() => reject(new Error('lock helper timeout')), 10_000);
      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (buf.includes('LOCKED')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error(`lock helper exited early: ${code}`));
      });
    });
    return async () => {
      await new Promise((resolve) => {
        child.once('exit', () => resolve());
        try { child.stdin.end('\n'); } catch { /* ignore */ }
        setTimeout(() => { try { child.kill(); } catch { /* ignore */ } resolve(); }, 3000);
      });
    };
  }
  const { chmodSync } = await import('node:fs');
  chmodSync(filePath, 0o000);
  return async () => {
    chmodSync(filePath, 0o644);
  };
}

test('老存档全部 10 项裸名文件/目录在启动后无损迁移至 journey-* 前缀', () => {
  const dir = makeTempDir();
  try {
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

    const cfg = { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '成都' };
    const w = new JourneyWorld({ cfg, dataDir: dir, botName: '大肥鱼' });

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

test('新路径已存在时，旧裸名文件绝不覆盖新存档；日记目录按月补齐缺失并双保留同名冲突', () => {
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

    // 日记：2026-01 仅旧目录有 -> 增量补齐；2026-12 新旧并存且内容不同 -> 保留新文件且保留旧文件加提示
    mkdirSync(join(dir, 'diary'), { recursive: true });
    writeFileSync(join(dir, 'diary', '2026-01.md'), '---\ndate: 2026-01-01\ncity: 西安\ncityId: xian\n---\n\n旧一月日记。\n', 'utf8');
    writeFileSync(join(dir, 'diary', '2026-12.md'), '---\ndate: 2026-12-31\ncity: 西安\ncityId: xian\n---\n\n冲突旧十二月。\n', 'utf8');
    mkdirSync(join(dir, 'journey-diary'), { recursive: true });
    writeFileSync(join(dir, 'journey-diary', '2026-12.md'), '---\ndate: 2026-12-31\ncity: 大阪\ncityId: osaka\n---\n\n新十二月日记。\n', 'utf8');
    const ds = new DiaryStore(dir);
    assert.ok(ds.read('2026-12-31')?.body.includes('新十二月日记'), '同名冲突时必须保留新文件');
    assert.ok(ds.read('2026-01-01')?.body.includes('旧一月日记'), '新目录缺失的月份必须增量补齐');
    assert.equal(existsSync(join(dir, 'diary', '2026-12.md')), true, '同名冲突时旧文件必须双保留');
    assert.ok(ds.migration.conflicts.includes('2026-12.md'), '应显式记录冲突文件');
    assert.ok(ds.migrationNotice && ds.migrationNotice.includes('2026-12.md'), '应生成明确冲突提示');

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

test('1.4 回归：旧 state.json 被独占占用时绝不落空 journey-state.json，解锁重启后完整恢复原行程', async () => {
  const dir = makeTempDir();
  const legacyPath = join(dir, 'state.json');
  const legacyState = { ...initialState('chengdu'), hereId: 'kyoto', phase: 'staying', everVisited: ['chengdu', 'kyoto'], spent: 1234 };
  writeFileSync(legacyPath, JSON.stringify(legacyState, null, 2), 'utf8');

  let unlock = null;
  try {
    unlock = await holdExclusiveLock(legacyPath);
    const warns = [];
    const wLocked = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '成都' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-10-15T09:00:00Z'),
    });
    await wLocked.start(fakeHost(warns));

    assert.equal(existsSync(join(dir, 'journey-state.json')), false, '旧 state.json 不可读/迁移失败时绝不能写出空 journey-state.json 遮盖旧档');
    assert.ok(wLocked.store.migrationProblem, 'StateStore 应标记迁移写保护提示');
    assert.ok(warns.some((m) => m.includes('state.json')), '启动日志应明确提示迁移被阻塞');
    const snap = wLocked.uiSnapshot();
    assert.ok(snap.migrationProblem && snap.migrationProblem.includes('state.json'), '面板快照应输出重试提示');
    const lamps = wLocked.worldLamps();
    assert.ok(lamps.some((l) => l.label === '存档迁移' && l.state === 'error'), '状态灯应显示存档迁移告警');
    await wLocked.stop?.();

    // 解锁后重启 -> 完整无损恢复旧行程
    await unlock();
    unlock = null;

    const wRecovered = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '成都' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-10-15T09:05:00Z'),
    });
    await wRecovered.start(fakeHost());
    assert.equal(existsSync(join(dir, 'journey-state.json')), true, '解锁重启后应完成迁移生成 journey-state.json');
    assert.equal(wRecovered.st.hereId, 'kyoto', '解锁重启后原城市应 100% 恢复');
    assert.equal(wRecovered.st.spent, 1234, '解锁重启后原花销应 100% 恢复');
    assert.equal(wRecovered.store.migrationProblem, null);
    await wRecovered.stop?.();
  } finally {
    if (unlock) await unlock();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('1.4 回归：diary/ 半迁移（1 月成功、2 月被占用失败）后解锁重启自动补齐 2 月', async () => {
  const dir = makeTempDir();
  mkdirSync(join(dir, 'diary'), { recursive: true });
  const jan = join(dir, 'diary', '2026-01.md');
  const feb = join(dir, 'diary', '2026-02.md');
  writeFileSync(jan, '---\ndate: 2026-01-10\ncity: 南京\ncityId: nanjing\n---\n\n一月玄武湖。\n', 'utf8');
  writeFileSync(feb, '---\ndate: 2026-02-14\ncity: 京都\ncityId: kyoto\n---\n\n二月鸭川。\n', 'utf8');

  let unlock = null;
  try {
    unlock = await holdExclusiveLock(feb);
    const ds1 = new DiaryStore(dir);
    assert.equal(ds1.migration.status, 'partial');
    assert.ok(ds1.migration.migratedFiles.includes('2026-01.md'));
    assert.ok(ds1.migration.failedFiles.includes('2026-02.md'));
    assert.ok(ds1.read('2026-01-10')?.body.includes('一月玄武湖'));
    assert.equal(ds1.read('2026-02-14'), null);
    assert.ok(ds1.migrationNotice && ds1.migrationNotice.includes('2026-02.md'));

    await unlock();
    unlock = null;

    // 解锁后重启：即使 journey-diary 已非空，仍继续扫描补齐 2 月
    const ds2 = new DiaryStore(dir);
    assert.equal(ds2.migration.status, 'migrated');
    assert.ok(ds2.migration.migratedFiles.includes('2026-02.md'));
    assert.ok(ds2.read('2026-01-10')?.body.includes('一月玄武湖'));
    assert.ok(ds2.read('2026-02-14')?.body.includes('二月鸭川'));
    assert.equal(existsSync(join(dir, 'diary')), false, '全部迁完后应清理空旧目录');
  } finally {
    if (unlock) await unlock();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('1.5 回归：新旧并存时经 WebUI 清空相册/日记/记忆/状态，重启绝不从旧裸名复活，且不伤及无关文件', async () => {
  const dir = makeTempDir();
  try {
    // 无关文件与模拟媒体原图
    const unrelated = join(dir, 'unrelated-note.txt');
    mkdirSync(join(dir, 'media'), { recursive: true });
    const mediaOrig = join(dir, 'media', 'orig.png');
    writeFileSync(unrelated, 'keep-me', 'utf8');
    writeFileSync(mediaOrig, 'PNGDATA', 'utf8');

    // 新旧并存
    writeFileSync(join(dir, 'photos.json'), JSON.stringify([
      { handle: 'log:legacy-p', dateKey: '2026-01-02', cityId: 'nanjing', cityName: '南京', title: '旧图', at: '2026-01-02T00:00:00Z' },
    ]), 'utf8');
    writeFileSync(join(dir, 'journey-photos.json'), JSON.stringify([
      { handle: 'log:new-p', dateKey: '2026-10-15', cityId: 'kyoto', cityName: '京都', title: '新图', at: '2026-10-15T00:00:00Z' },
    ]), 'utf8');

    mkdirSync(join(dir, 'diary'), { recursive: true });
    writeFileSync(join(dir, 'diary', '2026-10.md'), '# 2026 年 10 月 · 旅行日记\n\n---\ndate: 2026-10-01\ncity: 南京\ncityId: nanjing\n---\n\n旧十月。\n', 'utf8');
    mkdirSync(join(dir, 'journey-diary'), { recursive: true });
    writeFileSync(join(dir, 'journey-diary', '2026-10.md'), '# 2026 年 10 月 · 旅行日记\n\n---\ndate: 2026-10-15\ncity: 京都\ncityId: kyoto\n---\n\n新十月。\n', 'utf8');

    writeFileSync(join(dir, 'travel-memory.json'), JSON.stringify({
      version: 1, everVisited: ['nanjing'], wishes: ['osaka'], spent: 50, earned: 0, updatedAt: '2026-01-01T00:00:00Z',
    }), 'utf8');
    writeFileSync(join(dir, 'journey-travel-memory.json'), JSON.stringify({
      version: 1, everVisited: ['kyoto'], wishes: ['nara'], spent: 200, earned: 0, updatedAt: '2026-10-15T00:00:00Z',
    }), 'utf8');

    writeFileSync(join(dir, 'state.json'), JSON.stringify({ ...initialState('chengdu'), hereId: 'nanjing', spent: 50 }), 'utf8');
    writeFileSync(join(dir, 'journey-state.json'), JSON.stringify({ ...initialState('chengdu'), hereId: 'kyoto', spent: 200 }), 'utf8');

    const w1 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '成都' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-10-15T10:00:00Z'),
    });
    await w1.start(fakeHost());
    const storage = w1.webUi('zh').storage ?? [];
    const byKey = (k) => storage.find((s) => s.key === k);

    // 1) 单独清空相册 -> 即使旧 photos.json 仍在盘上，重启后相册也绝不复活
    byKey('journey.photos').clear();
    assert.equal(existsSync(join(dir, 'photos.json')), true, '旧 photos.json 留在盘上模拟残留');
    await w1.stop?.();

    const w2 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '成都' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-10-15T10:05:00Z'),
    });
    await w2.start(fakeHost());
    assert.equal(w2.photos.count(), 0, '清空相册后重启绝不能从旧 photos.json 复活');
    assert.equal(readFileSync(unrelated, 'utf8'), 'keep-me');
    assert.equal(readFileSync(mediaOrig, 'utf8'), 'PNGDATA');

    // 2) 连续清空日记、记忆、状态（并人为留一份旧 state.json / travel-memory.json 模拟残留）-> 重启全部不复活
    const storage2 = w2.webUi('zh').storage ?? [];
    const byKey2 = (k) => storage2.find((s) => s.key === k);
    byKey2('journey.diary').clear();
    byKey2('journey.memory').clear();
    byKey2('journey.state').clear();
    // 模拟残留旧裸名文件仍在
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ ...initialState('chengdu'), hereId: 'nanjing', spent: 555 }), 'utf8');
    writeFileSync(join(dir, 'travel-memory.json'), JSON.stringify({
      version: 1, everVisited: ['nanjing'], wishes: ['osaka'], spent: 555, earned: 0, updatedAt: '2026-01-01T00:00:00Z',
    }), 'utf8');
    await w2.stop?.();

    const w3 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '成都' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-10-15T10:10:00Z'),
    });
    await w3.start(fakeHost());
    assert.equal(w3.photos.count(), 0, '相册保持清空');
    assert.equal(w3.diary.count(), 0, '日记保持清空，不从旧 diary/ 复活');
    assert.equal(w3.travelMemory.read()?.everVisited?.includes('nanjing') ?? false, false, '记忆不从旧 travel-memory.json 复活');
    assert.equal(w3.st.hereId, 'chengdu', '状态保持回到出发地，不从旧 state.json 复活');
    assert.equal(w3.st.spent, 0);
    assert.equal(readFileSync(unrelated, 'utf8'), 'keep-me');
    assert.equal(readFileSync(mediaOrig, 'utf8'), 'PNGDATA');
    await w3.stop?.();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('1.6 回归：meet-uid 全场景（旧名先存 / 新版首启双写一致 / 旧名占用不另立永久号 / 冲突告警 / 双重启稳定）', async () => {
  // 场景 A：新版首启 -> 同时写出 journey-meet-uid.txt 与 meet-uid.txt 且完全一致，双重启稳定
  const dirFresh = makeTempDir();
  try {
    const w1 = new JourneyWorld({ cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://x.test' }, dataDir: dirFresh, botName: '大肥鱼' });
    const id1 = w1.meetUid();
    assert.match(id1, /^[a-f0-9]{24}$/i);
    assert.equal(readFileSync(join(dirFresh, 'journey-meet-uid.txt'), 'utf8').trim(), id1);
    assert.equal(readFileSync(join(dirFresh, 'meet-uid.txt'), 'utf8').trim(), id1, '兼容期内新版首启应同步维护 meet-uid.txt 一致');

    const w2 = new JourneyWorld({ cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://x.test' }, dataDir: dirFresh, botName: '大肥鱼' });
    assert.equal(w2.meetUid(), id1, '双重启标识 100% 稳定');
  } finally {
    rmSync(dirFresh, { recursive: true, force: true });
  }

  // 场景 B：旧 meet-uid.txt 存在但临时独占占用 -> 严禁生成并持久化第二个永久新编号；解锁重启后无损沿用原号
  const dirLocked = makeTempDir();
  const legacyUid = '1234567890abcdef12345678';
  const legacyFile = join(dirLocked, 'meet-uid.txt');
  writeFileSync(legacyFile, `${legacyUid}\n`, 'utf8');
  let unlock = null;
  try {
    unlock = await holdExclusiveLock(legacyFile);
    const warns = [];
    const wLocked = new JourneyWorld({ cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://x.test' }, dataDir: dirLocked, botName: '大肥鱼' });
    await wLocked.start(fakeHost(warns));
    const gotLocked = wLocked.meetUid();
    assert.equal(gotLocked, '', '旧 meet-uid.txt 不可读时应保持未就绪而非编造新号');
    assert.equal(wLocked.meetOptions(), null, '未就绪时不发假 uid 给碰面服');
    assert.equal(existsSync(join(dirLocked, 'journey-meet-uid.txt')), false, '严禁持久化第二个永久新编号');
    assert.ok(warns.some((m) => m.includes('meet-uid.txt')), '应记录明确告警');
    await wLocked.stop?.();

    await unlock();
    unlock = null;

    const wOk = new JourneyWorld({ cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://x.test' }, dataDir: dirLocked, botName: '大肥鱼' });
    assert.equal(wOk.meetUid(), legacyUid, '解锁重启后无损沿用原旧号');
    assert.equal(readFileSync(join(dirLocked, 'journey-meet-uid.txt'), 'utf8').trim(), legacyUid);
  } finally {
    if (unlock) await unlock();
    rmSync(dirLocked, { recursive: true, force: true });
  }

  // 场景 C：新旧并存且值不同 -> 优先保留新档、不覆盖旧档，并记录显式冲突告警
  const dirConflict = makeTempDir();
  try {
    const uidNew = 'aaaaaaaaaaaaaaaaaaaaaaaa';
    const uidOld = 'bbbbbbbbbbbbbbbbbbbbbbbb';
    writeFileSync(join(dirConflict, 'journey-meet-uid.txt'), `${uidNew}\n`, 'utf8');
    writeFileSync(join(dirConflict, 'meet-uid.txt'), `${uidOld}\n`, 'utf8');
    const warns = [];
    const wConf = new JourneyWorld({ cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', meetUrl: 'https://x.test' }, dataDir: dirConflict, botName: '大肥鱼' });
    await wConf.start(fakeHost(warns));
    assert.equal(wConf.meetUid(), uidNew);
    assert.equal(readFileSync(join(dirConflict, 'meet-uid.txt'), 'utf8').trim(), uidOld, '冲突时不得擅自覆盖旧 meet-uid.txt');
    assert.ok(warns.some((m) => m.includes('不一致')), '冲突时必须记录显式告警');
    await wConf.stop?.();
  } finally {
    rmSync(dirConflict, { recursive: true, force: true });
  }
});
