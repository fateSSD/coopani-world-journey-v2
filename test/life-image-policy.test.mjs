import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { photoMethods } = await import('../src/world-photo.ts');
const { PhotoBook } = await import('../src/photo-book.ts');
const { cityById } = await import('../src/geo/cities.ts');

/**
 * 2026-12-24 出图分闸口径（Mr.Q：「出去旅游用journey，在家用life」）：
 * - journey 的旅途自动闸 `autoPhotoGate` 只看环游世界自己的规则（imageEnabled、配置、7–20 时段、同城同日一张），
 *   不再读取 life-public.json 里的 `imagePolicy`（那一份只管在家 life_photo）；
 * - `readLifeImagePolicy()` 保留仅为兼容旧调用，任何返回值都不得影响旅途自动拍照。
 */
function makeCtx(dir, nowMs, overrides = {}) {
  const photos = new PhotoBook(dir);
  const ctx = {
    opts: { dataDir: dir },
    cfg: {
      imageEnabled: true,
      imageProtocol: 'openai',
      imageApi: 'http://127.0.0.1:1/v1',
      imageModel: 'mock-model',
      imageUrl: 'http://127.0.0.1:1/mock',
      imageKey: 'test-key',
      imageModel: 'mock',
      imageCast: true,
      imageCastChance: 1,
      ...overrides.cfg,
    },
    photos,
    st: { phase: 'staying', cityId: 'chengdu', hereId: 'chengdu' },
    plan: null,
    shooting: false,
    log: null,
    realNow: () => new Date(nowMs),
    photoConfigProblem: photoMethods.photoConfigProblem,
    readLifeActivityNow: photoMethods.readLifeActivityNow,
    readLifeImagePolicy: photoMethods.readLifeImagePolicy,
    autoPhotoGate: photoMethods.autoPhotoGate,
    maybePhoto: photoMethods.maybePhoto,
    ...overrides,
  };
  ctx.photoConfigProblem = overrides.photoConfigProblem
    ? overrides.photoConfigProblem
    : () => photoMethods.photoConfigProblem.call(ctx);
  return { ctx, photos };
}

function writeLifePublic(dir, updatedAtIso, policy, cooldownMin) {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    updatedAt: updatedAtIso,
    imagePolicy: { policy, cooldownMin },
  }));
}

test('旅途自动闸不再受 life imagePolicy=off 影响（出去旅游用 journey）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-policy-'));
  try {
    const now = Date.parse('2026-11-18T04:00:00Z');
    writeLifePublic(dir, new Date(now - 60_000).toISOString(), 'off', 60);
    const { ctx } = makeCtx(dir, now, { photoConfigProblem: () => null });
    ctx.autoPhotoGate = (c, h, d, r) => photoMethods.autoPhotoGate.call(ctx, c, h, d, r);
    const city = cityById('chengdu');
    const gate = ctx.autoPhotoGate(city, 12, '2026-11-18', false);
    assert.equal(gate.ok, true, JSON.stringify(gate));
    assert.equal(gate.sceneId, 'chengdu');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('旅途自动闸不再受 life 冷却分钟影响，但同城同日只拍一张仍生效', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-policy-'));
  try {
    const now = Date.parse('2026-11-18T04:00:00Z');
    writeLifePublic(dir, new Date(now - 60_000).toISOString(), 'active', 1440);
    const { ctx, photos } = makeCtx(dir, now);
    photos.add({
      handle: 'log:prev.png',
      cityId: 'chengdu',
      cityName: '成都',
      dateKey: '2026-11-18',
      title: '上午的宽窄巷子',
      spot: '宽窄巷子',
      at: new Date(now - 10 * 60_000).toISOString(),
    });
    const city = cityById('chengdu');
    // 同城同日已拍 -> 去重拦下（与 life 冷却无关）
    assert.equal(photoMethods.autoPhotoGate.call(ctx, city, 12, '2026-11-18', false).ok, false);
    // 不同日期 -> life 的 1440 分钟冷却管不到 journey
    assert.equal(photoMethods.autoPhotoGate.call(ctx, city, 12, '2026-11-19', false).ok, true);
    // 在途 road 不受 city.id 去重以外的 life 策略影响
    assert.equal(photoMethods.autoPhotoGate.call(ctx, city, 12, '2026-11-18', true).ok, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('journey 自己的出图总开关 imageEnabled=false 同时拦住自动闸与手动补拍', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-policy-'));
  try {
    const now = Date.parse('2026-11-18T04:00:00Z');
    const { ctx } = makeCtx(dir, now, { cfg: { imageEnabled: false } });
    // 补齐 resolveImageBackend 能认出的配置字段
    ctx.cfg.imageProtocol = 'openai';
    ctx.cfg.imageApi = 'http://127.0.0.1:1/v1';
    ctx.cfg.imageModel = 'mock-model';
    const problem = ctx.photoConfigProblem();
    assert.match(problem ?? '', /旅行出图开关已关闭/);
    const gate = photoMethods.autoPhotoGate.call(ctx, cityById('chengdu'), 12, '2026-11-18', false);
    assert.equal(gate.ok, false);
    assert.match(gate.reason ?? '', /旅行出图开关已关闭/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('readLifeImagePolicy 读取接口仍保留兼容（过期返回 null）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-policy-'));
  try {
    const now = Date.parse('2026-11-18T04:00:00Z');
    writeLifePublic(dir, new Date(now - 45 * 60_000).toISOString(), 'off', 60);
    const { ctx } = makeCtx(dir, now);
    assert.equal(ctx.readLifeImagePolicy(), null);
    writeLifePublic(dir, new Date(now - 60_000).toISOString(), 'active', 30);
    assert.deepEqual(ctx.readLifeImagePolicy(), { policy: 'active', cooldownMin: 30 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
