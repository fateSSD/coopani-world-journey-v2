import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { cityById } = await import('../src/geo/cities.ts');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const FIXED_NOW = new Date('2026-11-24T06:31:00Z');

async function fakeImageApi() {
  const seen = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push(JSON.parse(body || '{}'));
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

function fakeHost() {
  const events = [];
  return {
    events,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      const env = { ...e, cursor: events.length + 1, blobs: (e.blobs ?? []).map((b, i) => ({ handle: `log:d-${events.length}-${i}.png`, mime: b.mime, name: b.name })) };
      events.push(env);
      return env;
    },
    pushDeferred() {},
    store: {},
    drainPendingEvents: async () => [],
    modelFacts: { accepts: () => true },
  };
}

async function makeWorld(dir, apiUrl, overrides = {}) {
  const cfg = {
    ...JOURNEY_DEFAULTS(),
    enabled: true,
    homeCity: '兰州',
    imageApi: apiUrl,
    imageKey: 'sk-test',
    imageModel: 'gpt-image-1',
    imagePromptLang: 'zh',
    ...overrides,
  };
  const w = new JourneyWorld({ cfg, dataDir: dir, botName: '大肥鱼', now: () => new Date(FIXED_NOW) });
  await w.start(fakeHost());
  return w;
}

function writeLifePublic(dir, policy = 'off') {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    updatedAt: FIXED_NOW.toISOString(),
    imagePolicy: { policy, cooldownMin: 60 },
  }), 'utf8');
}

test('在家且 life 在线：journey_photo 拒绝并指向 life_photo，不发任何生图请求；life 离线则放行', async () => {
  const api = await fakeImageApi();
  const dir = mkdtempSync(join(tmpdir(), 'j-split-home-'));
  try {
    writeLifePublic(dir, 'off');
    const w = await makeWorld(dir, api.api);
    const photoTool = w.tools().find((t) => t.name === 'journey_photo');

    w.st = { ...w.st, phase: 'home', hereId: 'lanzhou' };
    const homeRes = await photoTool.handler({});
    assert.equal(homeRes.isError, true);
    assert.match(homeRes.text, /life_photo/);
    assert.equal(api.seen.length, 0, '在家被拦时不许发生图请求');
    assert.equal(w.currentNowPhotoTag(), '', '在家 life 在线时不输出旅途实时拍照提示');

    // 旅途在途：即便 life imagePolicy=off，journey_photo 照常能拍（出去旅游用 journey）
    w.st = { ...w.st, phase: 'staying', hereId: 'chengdu', cityId: 'chengdu' };
    const tripRes = await photoTool.handler({ prompt: '成都宽窄巷子的午后阳光，她回头看镜头' });
    assert.match(tripRes.text, /拍好了/, tripRes.text);
    assert.equal(api.seen.length, 1);

    // life-public.json 过期（模拟鱼生未在运行）：回到家时 journey_photo 不再被 life 拦死
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      updatedAt: new Date(FIXED_NOW.getTime() - 60 * 60_000).toISOString(),
    }), 'utf8');
    w.st = { ...w.st, phase: 'home', hereId: 'lanzhou' };
    const staleLifeRes = await photoTool.handler({ prompt: '家里书桌前的一杯热茶' });
    assert.match(staleLifeRes.text, /拍好了/, staleLifeRes.text);
    assert.equal(api.seen.length, 2);
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('在家绝不触发旅途自动拍照（triggerAutoPhoto 与 autoPhotoOfferLine 都静默）', async () => {
  const api = await fakeImageApi();
  const dir = mkdtempSync(join(tmpdir(), 'j-split-auto-'));
  try {
    writeLifePublic(dir, 'off');
    const w = await makeWorld(dir, api.api);
    w.st = { ...w.st, phase: 'home', hereId: 'lanzhou', cityId: 'lanzhou' };
    const city = cityById('lanzhou');
    w.triggerAutoPhoto(city, 14, '2026-11-24', '黄河边', null, false, '');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(api.seen.length, 0, '在家 triggerAutoPhoto 不得触发后台生图');
    assert.equal(w.autoPhotoOfferLine(city, 14, '2026-11-24', '黄河边', null, false, ''), '');
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('旅途途中 imageEnabled=false 时 journey_photo 与自动闸一起关闭', async () => {
  const api = await fakeImageApi();
  const dir = mkdtempSync(join(tmpdir(), 'j-split-off-'));
  try {
    writeLifePublic(dir, 'active');
    const w = await makeWorld(dir, api.api, { imageEnabled: false });
    w.st = { ...w.st, phase: 'traveling', hereId: 'chengdu', cityId: 'chengdu', leg: null };
    const photoTool = w.tools().find((t) => t.name === 'journey_photo');
    const res = await photoTool.handler({});
    assert.match(res.text, /旅行出图开关已关闭/);
    assert.equal(api.seen.length, 0);
    w.st = { ...w.st, phase: 'staying' };
    const city = cityById('chengdu');
    w.triggerAutoPhoto(city, 14, '2026-11-24', '锦里', null, false, '');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(api.seen.length, 0);
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('配置组暴露 worlds.journey.imageEnabled 默认 true 且无 markdown 加粗', async () => {
  const { journeyConfigGroups } = await import('../src/config.ts');
  assert.equal(JOURNEY_DEFAULTS().imageEnabled, true);
  const field = journeyConfigGroups()
    .flatMap((g) => Object.entries(g.schema.properties || {}))
    .find(([k]) => k === 'worlds.journey.imageEnabled')?.[1];
  assert.ok(field, '缺少 worlds.journey.imageEnabled 配置项');
  assert.equal(field.default, true);
  assert.doesNotMatch(field.description, /\*\*/);
});
