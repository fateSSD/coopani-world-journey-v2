/**
 * journey 单 3：拍照地点口头覆盖 / 导演词唯一占位符按插位去重。
 *
 * 这里盯的是策划单 v5 的三条硬门：
 * 1. 凌晨在酒店 + 待补拍任务 + 只写 prompt：地点/动作/标题中立化，导演词恰好一次；
 * 2. 白天跨景点只写 prompt：不再带回旧景点动作；
 * 3. 短词导演词（soft）撞上固定描述（soft shadows / soft backlight）时只剥占位符、零误删。
 *
 * 端到端用例真起一个假生图接口，断言**最终提交给后端的请求体**，而不是只看中间字符串。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { JourneyWorld } from '../src/world.ts';
import { cityById } from '../src/geo/cities.ts';
import { mergeCenterPromptWithDirection, makeShotDirectionSentinel } from '../src/world-photo.ts';

const REL = 'rel_00000000-0000-4000-8000-000000000003';
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const CD = '2026-12-14'; // 成都当地日期（UTC+8）

function mod(id, channel, prompt, extra = {}) {
  return {
    id, name: id, category: 'presentation', channel, scope: 'all', mode: 'scene',
    enabled: true, priority: 0, prompt, candidates: [], ...extra,
  };
}

/** 种一份中心发布包：positive 与两个 director 模块都含 {{shotDirection}} 插位。 */
function seedCenter(dir, opts = {}) {
  const positiveSlots = opts.positive ?? ['Soft shadows, {{shotDirection}}.'];
  const directorSlots = opts.director ?? [
    'Framing: {{shotDirection}}, eye-level shot.',
    'Lighting: golden hour, {{shotDirection}}, soft backlight.',
  ];
  const root = join(dir, 'journey-prompt-editor', 'v2');
  mkdirSync(join(root, 'published'), { recursive: true });
  const release = {
    protocol: 'coopanion.image-prompts', protocolVersion: 1, revision: REL,
    publishedAt: '2026-12-14T00:00:00Z', engineId: 'ipc-template/1',
    requiredFeatures: [],
    document: {
      schemaVersion: 2,
      commonModules: [mod('style', 'positive', 'Natural photography.', { mode: 'fixed' })],
      profiles: [{
        id: 'journey-photo', target: { world: 'journey', purpose: 'photo' },
        modules: [
          mod('scene', 'positive', 'Travel location: {{place}}. Activity: {{activity}}. Mood: {{mood}}.'),
          ...positiveSlots.map((p, i) => mod(`pos-${i}`, 'positive', p)),
          ...directorSlots.map((p, i) => mod(`dir-${i}`, 'director', p)),
        ],
        modelOverrides: [],
        referencePolicy: { character: 'none', outfit: 'none', scene: 'none', props: 'none', maxImages: 4 },
        requiredFeatures: [],
      }],
    },
  };
  const bytes = Buffer.from(JSON.stringify(release) + '\n');
  writeFileSync(join(root, 'published', `${REL}.json`), bytes);
  writeFileSync(join(root, 'active.json'), JSON.stringify({
    protocol: 'coopanion.image-prompts', protocolVersion: 1, revision: REL,
    file: `published/${REL}.json`,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }));
}

async function fakeImageApi() {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({ url: req.url, body: JSON.parse(body || '{}') });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: [{ b64_json: PNG_B64 }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    api: `http://127.0.0.1:${server.address().port}/v1`,
    seen,
    close: () => new Promise((r) => server.close(r)),
  };
}

function makeHost() {
  const events = [];
  return {
    events,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      const env = {
        ...e, cursor: events.length + 1,
        blobs: (e.blobs ?? []).map((b, i) => ({
          handle: `log:override${events.length}-${i}.png`, mime: b.mime, name: b.name,
        })),
      };
      events.push(env);
      return env;
    },
    reportUsage: () => {},
    store: {},
    drainPendingEvents: async () => [],
    modelFacts: { accepts: () => true },
  };
}

async function makeWorld(dir, api, nowIso) {
  const world = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      enabled: true, homeCity: '兰州',
      imagePromptSource: 'center', imageApi: api, imageKey: 'sk-test', imageModel: 'gpt-image-1',
    },
    dataDir: dir, botName: '大肥鱼', now: () => new Date(nowIso),
  });
  const host = makeHost();
  await world.start(host);
  return { world, host };
}

/** 统计导演词作为「独立插入片段」的次数：剥掉两条固定描述后剩下的裸词数量。 */
function bareDirectionCount(text, dir, fixedDescriptions) {
  let rest = String(text);
  for (const fixed of fixedDescriptions) {
    rest = rest.replace(new RegExp(fixed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '');
  }
  return (rest.match(new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')) ?? []).length;
}

test('1. 唯一占位符插位去重：短词 soft 撞固定描述，固定描述一字不损', () => {
  const sentinel = makeShotDirectionSentinel('soft');
  const compiled = {
    positive: `Soft shadows, ${sentinel}.`,
    directorBrief: [
      `Framing: ${sentinel}, eye-level shot.`,
      `Lighting: golden hour, ${sentinel}, soft backlight.`,
    ].join('\n\n'),
  };
  const merged = mergeCenterPromptWithDirection(compiled, 'soft', true, sentinel);
  assert.equal(merged.directionInserted, true);
  assert.equal(merged.prompt.includes(sentinel), false, 'sentinel 残留');
  assert.match(merged.prompt, /soft shadows/i, '固定描述 soft shadows 被误删');
  assert.match(merged.prompt, /eye-level shot\./, '固定描述 eye-level shot. 被误删');
  assert.match(merged.prompt, /golden hour/, '固定描述 golden hour 被误删');
  assert.match(merged.prompt, /soft backlight\./, '固定描述 soft backlight. 被错删成 backlight');
  assert.equal(bareDirectionCount(merged.prompt, 'soft', ['soft shadows', 'soft backlight']), 1,
    '导演词 soft 应当恰好插入一次');
});

test('2. 唯一占位符插位去重：长导演词跨 positive/director 双通道只插一次', () => {
  const dir = '深夜雪地木屋街口特写';
  const sentinel = makeShotDirectionSentinel(dir);
  const compiled = {
    positive: `Soft shadows, ${sentinel}.`,
    directorBrief: `Framing: ${sentinel}, eye-level shot.\n\nLighting: golden hour, ${sentinel}, soft backlight.`,
  };
  const merged = mergeCenterPromptWithDirection(compiled, dir, true, sentinel);
  assert.equal(merged.directionInserted, true);
  assert.equal(merged.prompt.split(dir).length - 1, 1, '长导演词出现多次');
  assert.equal(merged.prompt.includes(sentinel), false);
  assert.match(merged.prompt, /soft shadows/i);
  assert.match(merged.prompt, /eye-level shot\./);
  assert.match(merged.prompt, /golden hour/);
  assert.match(merged.prompt, /soft backlight\./);
});

test('3. 零处模板插位：显式 prompt 追加 override 指令，普通追加 Shot direction', () => {
  const dir = '去锦里街头拍张夜景';
  const sentinel = makeShotDirectionSentinel(dir);
  const compiled = { positive: 'Natural photography.', directorBrief: 'Framing: eye-level shot.' };
  const explicit = mergeCenterPromptWithDirection(compiled, dir, true, sentinel);
  assert.equal(explicit.directionInserted, false);
  assert.match(explicit.prompt, /Shot direction \(override default location\/scene if specified\): 去锦里街头拍张夜景/);
  const normal = mergeCenterPromptWithDirection(compiled, dir, false, sentinel);
  assert.match(normal.prompt, /Shot direction: 去锦里街头拍张夜景/);
  assert.doesNotMatch(normal.prompt, /override default location/);
});

test('4. 凌晨 00:48 酒店 + 待补拍：只填 prompt，地点/动作/标题中立、导演词恰好一次', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-override-night-'));
  const api = await fakeImageApi();
  try {
    seedCenter(dir);
    // 成都 UTC+8：16:48Z = 当地 00:48
    const { world, host } = await makeWorld(dir, api.api, '2026-12-13T16:48:00Z');
    const cd = cityById('chengdu');
    assert.ok(cd, '成都不在城市表');
    world.st = { ...world.st, phase: 'staying', hereId: cd.id, leg: null, stayDateKey: CD };
    world.pendingBackfillPhoto = { cityId: cd.id, dateKey: CD, hour: 15, spot: '大熊猫繁育研究基地' };

    const authored = '去锦里街头拍张夜景，红灯笼映在青石板上';
    const res = await world.takePhotoForUser('ground', 'ground', '', '', undefined, authored, '');
    assert.equal(api.seen.length, 1, `请求打了 ${api.seen.length} 次`);
    const body = api.seen[0].body;
    const finalPrompt = String(body.prompt ?? '');

    // 没被白天补拍劫持：标题、房间动作都没有残留。
    assert.ok(res.text.includes('拍好了'), `回执不对：${res.text}`);
    assert.doesNotMatch(res.text, /别处也拍不到/, '回执还说着「别处也拍不到」');
    assert.doesNotMatch(res.text, /酒店房间|房间/, '回执标题残留酒店房间');
    assert.match(res.text, /按你写的画面取景/, '回执没说明按写的画面取景');
    assert.equal(world.pendingBackfillPhoto?.spot, '大熊猫繁育研究基地', '显式 prompt 不该消费白天补拍任务');

    assert.doesNotMatch(finalPrompt, /酒店房间|房间/, '最终请求体残留酒店房间');
    assert.doesNotMatch(finalPrompt, /大熊猫/, '最终请求体残留旧景点');
    assert.match(finalPrompt, /按画面描述自由取景/, '动作没中立化');
    assert.equal(finalPrompt.split(authored).length - 1, 1, '导演词（整句 prompt）没恰好出现一次');
    assert.match(finalPrompt, /soft shadows/i);
    assert.match(finalPrompt, /soft backlight\./);

    const photo = world.photos.list()[0];
    assert.ok(photo, '相册里没有照片');
    assert.doesNotMatch(photo.title, /酒店房间|房间/, '照片标题残留酒店房间');
    await world.stop();
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. 白天跨景点仅填 prompt：标题与动作不带大熊猫，地点降到城市级', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-override-day-'));
  const api = await fakeImageApi();
  try {
    seedCenter(dir);
    // 成都 UTC+8：07:00Z = 当地 15:00
    const { world } = await makeWorld(dir, api.api, '2026-12-14T07:00:00Z');
    const cd = cityById('chengdu');
    world.st = { ...world.st, phase: 'staying', hereId: cd.id, leg: null, stayDateKey: CD };
    world.plan = {
      cityId: cd.id, dateKey: CD,
      beats: [{ at: 14, kind: 'activity', spot: '大熊猫繁育研究基地', what: '在熊猫基地看大熊猫' }],
    };

    const authored = '宽窄巷子茶馆门口喝盖碗茶';
    await world.takePhotoForUser('ground', 'ground', '', '', undefined, authored, '');
    assert.equal(api.seen.length, 1);
    const finalPrompt = String(api.seen[0].body.prompt ?? '');
    assert.match(finalPrompt, /Travel location: 成都\./, '地点没降到城市级');
    assert.doesNotMatch(finalPrompt, /大熊猫|熊猫/, '旧景点动作还在');
    assert.match(finalPrompt, /按画面描述自由取景/, '动作没中立化');
    assert.equal(finalPrompt.split(authored).length - 1, 1, '导演词没恰好出现一次');
    const photo = world.photos.list()[0];
    assert.ok(photo);
    assert.doesNotMatch(photo.title, /大熊猫/, '照片标题残留大熊猫');
    assert.match(photo.title, /成都/, '照片标题没保留城市锚点');
    await world.stop();
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('6. 快照重拍保真：未传新 prompt 时旧 shotDirection 恰好一次、sceneSnapshot 不被污染', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-override-snapshot-'));
  const api = await fakeImageApi();
  try {
    seedCenter(dir);
    const { world } = await makeWorld(dir, api.api, '2026-12-14T07:00:00Z');
    const oldDirection = 'close-up bowl';
    const snapshot = {
      city: '成都', place: '成都', date: CD, time: '15:00 (Afternoon)',
      timePhase: 'day', shotDirection: oldDirection,
    };
    await world.maybePhoto(
      cityById('chengdu'), 15, CD, '', null, true, false, '', 'ground', 'ground', '', '',
      { prompt: '', replaceHandle: '', title: '', sceneSnapshot: snapshot, promptMeta: {} },
    );
    assert.equal(api.seen.length, 1);
    const finalPrompt = String(api.seen[0].body.prompt ?? '');
    assert.equal(finalPrompt.split(oldDirection).length - 1, 1, '旧导演词不是恰好一次');
    assert.equal(snapshot.shotDirection, oldDirection, '原始 sceneSnapshot 被污染');
    await world.stop();
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('7. 自动拍照零回归：无 prompt 仍按真实行程落酒店房间，不残留空引号', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-override-auto-'));
  const api = await fakeImageApi();
  try {
    seedCenter(dir);
    const { world } = await makeWorld(dir, api.api, '2026-12-13T16:48:00Z');
    const cd = cityById('chengdu');
    world.st = { ...world.st, phase: 'staying', hereId: cd.id, leg: null, stayDateKey: CD };
    await world.takePhotoForUser('ground', 'ground', '', '', undefined, '', '');
    assert.equal(api.seen.length, 1);
    const finalPrompt = String(api.seen[0].body.prompt ?? '');
    assert.match(finalPrompt, /成都/, '实景锚点丢了');
    assert.match(finalPrompt, /Activity: \S/, 'activity 空引号');
    assert.doesNotMatch(finalPrompt, /按画面描述自由取景/, '无 prompt 却走了中立化');
    assert.match(world.photos.list()[0].title, /酒店房间|成都/, '无 prompt 的酒店标题回归失败');
    await world.stop();
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
