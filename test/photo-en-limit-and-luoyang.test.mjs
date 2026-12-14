/**
 * journey 单 9（v2）：英文提示词按整数码点权重截断 + 洛阳地标全名/短名同值锚点。
 *
 * 对应策划单 `plan/journey-photo-en-limit-and-luoyang.md` 的三条判据：
 * 1. 20/7 整数权重、完整词边界（无 24 字符回退上限）、超长首词规则、码点不拆代理对；
 * 2. sanitizeDirectorText 的 394/700 字符英文不砍末词、builtin/center 双模式整段透传、
 *    图鉴参考图 280 字符英文外观不截断、describe.ts 与 describe.json 同一套权重口径；
 * 3. 洛阳三景点 matchSpot 归一 → spotLook 精确键 → 最终生图提示词全链路命中且不串景。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { clipPromptByWeight, photoPrompt } = await import('../src/photo.ts');
const { sanitizeDirectorText } = await import('../src/photo-facts.ts');
const { cityById, spotLook } = await import('../src/geo/cities.ts');
const { matchSpot } = await import('../src/helpers.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DESCRIBE } = await import('../src/describe.ts');

const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const REL = 'rel_00000000-0000-4000-8000-000000000009';
const CD = '2026-12-15';

/** 权重口径：逐码点，非 ASCII 20、ASCII 7。 */
const weight = (s) => [...s].reduce((n, ch) => n + (ch.codePointAt(0) > 0x7f ? 20 : 7), 0);

/** 拼一段超过 n 字符、但只在整词处断句的英文（末词永远是 street）。 */
function englishWords(n) {
  const phrase = 'warm light falls on the old stone street';
  let out = '';
  while (out.length < n) out = out ? `${out} ${phrase}` : phrase;
  return out;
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
          handle: `log:enlimit${events.length}-${i}.png`, mime: b.mime, name: b.name,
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

async function makeWorld(dir, api, nowIso, source = 'builtin') {
  const world = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      enabled: true, homeCity: '兰州',
      imagePromptSource: source, imageApi: api, imageKey: 'sk-test', imageModel: 'gpt-image-1',
    },
    dataDir: dir, botName: '大肥鱼', now: () => new Date(nowIso),
  });
  await world.start(makeHost());
  return world;
}

/** 种一份 center 发布包，positive 与 director 都含 {{shotDirection}} 插位。 */
function seedCenter(dir) {
  const mod = (id, channel, prompt, extra = {}) => ({
    id, name: id, category: 'presentation', channel, scope: 'all', mode: 'scene',
    enabled: true, priority: 0, prompt, candidates: [], ...extra,
  });
  const root = join(dir, 'journey-prompt-editor', 'v2');
  mkdirSync(join(root, 'published'), { recursive: true });
  const release = {
    protocol: 'coopanion.image-prompts', protocolVersion: 1, revision: REL,
    publishedAt: '2026-12-15T00:00:00Z', engineId: 'ipc-template/1',
    requiredFeatures: [],
    document: {
      schemaVersion: 2,
      commonModules: [mod('style', 'positive', 'Natural photography.', { mode: 'fixed' })],
      profiles: [{
        id: 'journey-photo', target: { world: 'journey', purpose: 'photo' },
        modules: [
          mod('scene', 'positive', 'Travel location: {{place}}. Activity: {{activity}}. Mood: {{mood}}.'),
          mod('pos-0', 'positive', 'Soft shadows, {{shotDirection}}.'),
          mod('dir-0', 'director', 'Framing: {{shotDirection}}, eye-level shot.'),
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

/* ---------------- 判据 1：精确整数码点权重与长词/首词边界 ---------------- */

test('1a 精确整数权重：33 汉字 + 20 ASCII = 800 权，恰好不截；多 1 字符才截断', () => {
  const exact = '中'.repeat(33) + 'a'.repeat(20);
  assert.equal(weight(exact), 800, '前置条件：权重应恰好 800');
  assert.equal(clipPromptByWeight(exact, 40), exact, '预算恰好相等时不该截断');
  const over = '中'.repeat(33) + 'a'.repeat(21);
  const cut = clipPromptByWeight(over, 40);
  assert.notEqual(cut, over, '超出预算后必须截断');
  assert.ok(weight(cut) <= 800, `结果超预算：${weight(cut)}`);
  assert.ok(cut.endsWith('…'), '截断该有省略号标记');
});

test('1b 完整词边界：81 字符前缀 + 44 字母长词，整段退到长词之前而不砍断它', () => {
  const prefix = 'a'.repeat(81);
  const raw = `${prefix} ${'b'.repeat(44)}`;
  const cut = clipPromptByWeight(raw, 40);
  assert.ok(cut.startsWith(prefix), '81 字符前缀没保住');
  assert.ok(!cut.slice(0, -1).includes('b'), '44 字母长词的字母露出来了');
  assert.ok(cut.endsWith('…'));
  assert.ok(weight(cut) <= 800, `结果超预算：${weight(cut)}`);
  assert.ok([...cut].length <= 82, `没退回完整词边界：${[...cut].length} 码点`);
});

test('1c 超长首词：按不超预算的最大码点前缀截取加省略号，非空且不超预算', () => {
  const cut = clipPromptByWeight('x'.repeat(150), 40);
  assert.ok(cut.length > 0, '绝不能返回空串');
  assert.ok(cut.endsWith('…'), '缺省略号标记');
  const body = cut.slice(0, -1);
  assert.match(body, /^x+$/, '正文应是最大码点前缀');
  assert.equal([...body].length, 111, '省略号计 20 权时应取 111 个 ASCII（111*7+20=797<=800）');
  assert.ok(weight(cut) <= 800, `结果超预算：${weight(cut)}`);
});

test('1d 码点口径：emoji 代理对不拆断，中文按码点计 1', () => {
  const cut = clipPromptByWeight('😀'.repeat(50), 40);
  assert.equal([...cut].filter((ch) => ch === '😀').length, 39, 'emoji 没按整码点截');
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(cut), '留下了落单高位代理');
  assert.ok(!/(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(cut), '留下了落单低位代理');
  assert.ok(weight(cut) <= 800, `结果超预算：${weight(cut)}`);
  assert.equal(clipPromptByWeight('中'.repeat(41), 40), '中'.repeat(39) + '…', '汉字应按码点逐字截');
});

test('1e 收尾干净：截断不留悬空连接符或重复标点', () => {
  const raw = `${'a'.repeat(81)} ${'b'.repeat(44)}, and more`;
  const cut = clipPromptByWeight(raw, 40);
  assert.doesNotMatch(cut, /[,，、;；:：\-–—。.]+…$/, '省略号前挂着连接符/重复标点');
  assert.doesNotMatch(cut, /\s…$/, '省略号前有空白');
  assert.ok(cut.endsWith('…'));
  assert.ok(weight(cut) <= 800);
});

/* ---------------- 判据 2：sanitizeDirectorText 与双模式透传 ---------------- */

test('2a sanitizeDirectorText：394 / 700 字符英文完整保留末词；超长中文仍按 360 字截', () => {
  const s394 = englishWords(394);
  assert.equal(sanitizeDirectorText(s394), s394, '394 字符英文被旧 360 硬切砍了');
  const s700 = englishWords(700);
  const out700 = sanitizeDirectorText(s700);
  assert.equal(out700, s700, '700 字符英文被截断');
  assert.ok(out700.endsWith('street'), '末词被砍');
  assert.ok(!out700.endsWith('…'), 'ellipsis:false 不该追加省略号');
  const zh = '中'.repeat(400);
  const outZh = sanitizeDirectorText(zh);
  assert.equal([...outZh].length, 360, '超长中文没按 360 字截到限内');
  assert.doesNotMatch(outZh, /…/, '中文截断也不带省略号');
});

test('2b builtin：700 字符英文 prompt 端到端完整透传至最终请求体', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-en-limit-builtin-'));
  const api = await fakeImageApi();
  try {
    const world = await makeWorld(dir, api.api, '2026-12-15T07:00:00Z', 'builtin');
    const cd = cityById('chengdu');
    world.st = { ...world.st, phase: 'staying', hereId: cd.id, leg: null, stayDateKey: CD };
    world.plan = {
      cityId: cd.id, dateKey: CD,
      beats: [{ at: 14, kind: 'activity', spot: '宽窄巷子', what: '在宽窄巷子闲逛' }],
    };
    const authored = englishWords(700);
    await world.takePhotoForUser('ground', 'ground', '', '', undefined, authored, '');
    assert.equal(api.seen.length, 1, `请求打了 ${api.seen.length} 次`);
    const finalPrompt = String(api.seen[0].body.prompt ?? '');
    assert.equal(finalPrompt.split(authored).length - 1, 1, '700 字符 prompt 没整段进入最终请求体（含末词 street）');
    await world.stop();
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2c center：700 字符英文 prompt 端到端完整透传至最终请求体', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-en-limit-center-'));
  const api = await fakeImageApi();
  try {
    seedCenter(dir);
    const world = await makeWorld(dir, api.api, '2026-12-15T07:00:00Z', 'center');
    const cd = cityById('chengdu');
    world.st = { ...world.st, phase: 'staying', hereId: cd.id, leg: null, stayDateKey: CD };
    world.plan = {
      cityId: cd.id, dateKey: CD,
      beats: [{ at: 14, kind: 'activity', spot: '宽窄巷子', what: '在宽窄巷子闲逛' }],
    };
    const authored = englishWords(700);
    await world.takePhotoForUser('ground', 'ground', '', '', undefined, authored, '');
    assert.equal(api.seen.length, 1, `请求打了 ${api.seen.length} 次`);
    const finalPrompt = String(api.seen[0].body.prompt ?? '');
    assert.equal(finalPrompt.split(authored).length - 1, 1, 'center 模式下 700 字符 prompt 没整段进入请求体');
    assert.ok(finalPrompt.includes('street.'), 'center 模式末词被截');
    await world.stop();
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2d 图鉴参考图外观：280 字符英文按 200 单位不截断', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-en-limit-lib-'));
  try {
    const root = join(dir, 'lib');
    const chDir = join(root, 'characters', 'fish');
    mkdirSync(chDir, { recursive: true });
    const appearance = englishWords(280);
    writeFileSync(join(chDir, 'entry.json'), JSON.stringify({
      id: 'fish', category: 'characters', name: '大肥鱼', aliases: ['肥鱼'],
      appearance, images: [],
    }));
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({ libraryDir: root }));
    const world = new JourneyWorld({ cfg: JOURNEY_DEFAULTS(), dataDir: dir, botName: '大肥鱼' });
    const got = world.readLifeLibraryHint('ground', true, '', '大肥鱼', '');
    assert.equal(got, appearance, '280 字符英文外观被旧 160 字符硬切砍了');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2e describe.ts 与 describe.json 的字数口径单源一致', () => {
  const onDisk = JSON.parse(readFileSync(new URL('../describe.json', import.meta.url), 'utf8'));
  for (const tool of JOURNEY_DESCRIBE.tools) {
    const mirror = onDisk.tools.find((t) => t.name === tool.name);
    assert.equal(mirror.description, tool.description, `${tool.name} 的描述两边漂了`);
  }
  const decl = JOURNEY_DESCRIBE.tools.find((t) => t.name === 'journey_photo');
  assert.ok(decl, '找不到 journey_photo 工具声明');
  for (const key of ['describe', 'focus', 'prompt']) {
    const desc = decl.parameters.properties[key].description;
    assert.match(desc, /codepoint weight/, `${key} 没说明整数码点权重口径`);
    assert.match(desc, /whole words kept/, `${key} 没说明完整词收口`);
  }
  assert.match(decl.parameters.properties.prompt.description, /<=360 Chinese chars/);
  assert.match(decl.parameters.properties.describe.description, /<=120 Chinese chars/);
  assert.match(decl.parameters.properties.focus.description, /<=40 Chinese chars/);
});

/* ---------------- 判据 3：洛阳三景点全名/短名同值且全链路命中 ---------------- */

test('3a 洛阳三景点：matchSpot 归一 → spotLook 全名/短名同值 → 生图提示词命中且不串景', () => {
  const luoyang = cityById('luoyang');
  assert.ok(luoyang.spots.includes('隋唐洛阳城明堂天堂'), '明堂天堂没进景点表');
  assert.ok(luoyang.spots.includes('九洲池'), '九洲池没进景点表');
  assert.ok(luoyang.spots.includes('隋唐洛阳城应天门遗址'), '应天门全名丢了');
  const cases = [
    { short: '应天门', full: '隋唐洛阳城应天门遗址', hit: /三出阙/, miss: /八角重檐|亭桥/ },
    { short: '明堂天堂', full: '隋唐洛阳城明堂天堂', hit: /八角重檐/, miss: /三出阙|亭桥/ },
    { short: '九洲池', full: '九洲池', hit: /亭桥/, miss: /三出阙|八角重檐/ },
  ];
  for (const { short, full, hit, miss } of cases) {
    assert.equal(matchSpot(luoyang.spots, short), full, `${short} 没归一到 ${full}`);
    const lookShort = spotLook('luoyang', short);
    const lookFull = spotLook('luoyang', full);
    assert.ok(lookShort, `${short} 短名落空`);
    assert.equal(lookShort, lookFull, `${short} 全名/短名没有同值`);
    assert.match(lookShort, hit, `${short} 锚点内容不对`);
    assert.doesNotMatch(lookShort, miss, `${short} 锚点串了别的景点`);
    for (const spot of [short, full]) {
      const p = photoPrompt({
        city: '洛阳', cityId: 'luoyang', month: 12, day: 15, hour: 15,
        subject: 'ground', spot,
      });
      assert.match(p, hit, `spot=${spot} 的锚点没进入最终生图提示词`);
      assert.doesNotMatch(p, miss, `spot=${spot} 串了别的景点锚点`);
    }
  }
});

test('3b 端到端：matchSpot 归一后的全名锚点进入最终请求体', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-en-limit-luoyang-'));
  const api = await fakeImageApi();
  try {
    const world = await makeWorld(dir, api.api, '2026-12-15T07:00:00Z', 'builtin');
    const ly = cityById('luoyang');
    const full = matchSpot(ly.spots, '应天门');
    world.st = { ...world.st, phase: 'staying', hereId: ly.id, leg: null, stayDateKey: CD };
    world.plan = {
      cityId: ly.id, dateKey: CD,
      beats: [{ at: 14, kind: 'activity', spot: full, what: `在${full}参观` }],
    };
    await world.takePhotoForUser('ground', 'ground', '', '', undefined, '', '');
    assert.equal(api.seen.length, 1, `请求打了 ${api.seen.length} 次`);
    const finalPrompt = String(api.seen[0].body.prompt ?? '');
    assert.match(finalPrompt, /三出阙/, '归一后的应天门锚点没进入最终请求体');
    assert.doesNotMatch(finalPrompt, /八角重檐|亭桥/, '串了洛阳其它景点锚点');
    await world.stop();
  } finally {
    await api.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
