/**
 * 整合自 frost77r (`journey-prompt-editor` 1.3.4) 的模块化生图提示词系统测试：
 * 1) 20 个通用默认模块校验、SCENE_FALLBACKS 空值兜底、FNV-1a 随机候选、migrateLegacy、modules/combined、libraryHint
 * 2) journey_prompt_modules_read / journey_prompt_modules_stage 乐观锁、审阅保存与 previous 备份、模板增删
 * 3) modulePreview -> moduleTest captureKey 一致性、防篡改拦截、旅途 mood 隔离、facialRefsOnly 跳过服饰参考图、关闭回退旧三项
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const {
  CATEGORIES, SCENE_KEYS, SCENE_FALLBACKS,
  defaultDocument, migrateLegacy, validateDocument, compileModules,
} = await import('../src/prompt-module-runtime.ts');
const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');

function mkDir() {
  return mkdtempSync(join(tmpdir(), 'jr-pmod-'));
}

function makeHost() {
  const events = [];
  return {
    events,
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => {
      const list = Array.isArray(e?.blobs) ? e.blobs : [];
      const env = {
        ...e,
        cursor: events.length + 1,
        blobs: list.map((_, idx) => ({ handle: `blob:test-${events.length + 1}-${idx}.png` })),
      };
      events.push(env);
      return env;
    },
    store: {},
    drainPendingEvents: async () => [],
  };
}

function parseJsonResult(res) {
  assert.equal(Boolean(res.isError), false, `工具不应报错：${res.text}`);
  return JSON.parse(res.text);
}

test('模块引擎纯函数：20 模块校验、SCENE_FALLBACKS、migrateLegacy、随机确定性与 libraryHint', () => {
  const def = defaultDocument();
  assert.equal(def.modules.length, 20);
  assert.equal(def.enabled, false);
  for (const mod of def.modules) {
    assert.ok(CATEGORIES.includes(mod.category));
  }

  const verified = validateDocument({ ...def, enabled: true });
  assert.equal(verified.enabled, true);

  // 空场景变量走自然兜底，不出现 unspecified
  const fallbackRes = compileModules(verified, {}, { cast: true, seed: 'test-seed' });
  assert.ok(fallbackRes.prompt.length > 200);
  assert.equal(fallbackRes.prompt.includes('unspecified'), false);
  assert.ok(fallbackRes.prompt.includes(SCENE_FALLBACKS.place));

  // random 模式 FNV-1a 同 seed 确定性
  const withRandom = validateDocument({
    ...verified,
    modules: [
      ...verified.modules,
      {
        id: 'randomPose',
        name: '随机动作',
        category: 'variation',
        scope: 'character',
        mode: 'random',
        priority: 5,
        enabled: true,
        prompt: '',
        candidates: ['raising coffee cup', 'looking over railing', 'holding paper lantern'],
      },
    ],
  });
  const r1 = compileModules(withRandom, { city: '杭州' }, { cast: true, seed: 'same-seed' });
  const r2 = compileModules(withRandom, { city: '杭州' }, { cast: true, seed: 'same-seed' });
  assert.equal(r1.prompt, r2.prompt);

  // libraryHint 视觉锚点拼接 + 純风景不出现主角
  const landscape = compileModules(verified, { city: '杭州', place: '西湖' }, {
    cast: false,
    libraryHint: '青石板与白墙黛瓦',
  });
  assert.ok(landscape.prompt.includes('Visual reference notes: 青石板与白墙黛瓦'));
  assert.ok(landscape.prompt.includes('without the main character'));

  // migrateLegacy 无损迁移
  const mig = migrateLegacy({
    imageStyle: 'watercolor style',
    imageCast: 'blue-haired girl',
    imageStyleCast: 'anime cel',
  });
  assert.equal(mig.modules.slice(0, 3).map((m) => m.id).join(','), 'imageStyle,imageCast,imageStyleCast');
  assert.equal(mig.modules[0].scope, 'landscape');
  assert.equal(mig.modules[3].enabled, false);

  // combined 模式读取旧三字段并跳过旧占位模块
  const combined = validateDocument({ ...mig, enabled: true, strategy: 'combined' });
  const cRes = compileModules(combined, { city: '杭州' }, {
    cast: true,
    legacy: { imageStyle: 'photo', imageCast: 'travel girl', imageStyleCast: 'anime cel' },
  });
  assert.ok(cRes.prompt.includes('anime cel'));
  assert.ok(cRes.prompt.includes('travel girl'));
});

test('模块工具与面板审阅：read/stage 乐观锁、save previous 备份与模板上限', async () => {
  const dir = mkDir();
  try {
    const cfg = { ...JOURNEY_DEFAULTS(), enabled: true, allowModelEditPrompts: true, imageStyle: 'base-style', imageCast: 'heroine' };
    const world = new JourneyWorld({ cfg, dataDir: dir, botName: '大肥鱼', persist: (p) => Object.assign(cfg, p) });
    await world.start(makeHost());

    const readTool = world.tools().find((t) => t.name === 'journey_prompt_modules_read');
    const stageTool = world.tools().find((t) => t.name === 'journey_prompt_modules_stage');
    assert.ok(readTool && stageTool);

    const init = parseJsonResult(await readTool.handler({}));
    assert.ok(init.revision);

    // 1) 错误 revision 被乐观锁拒绝
    const badStage = await stageTool.handler({
      revision: 'wrong-revision',
      changes: [{ id: 'identityCore', enabled: false }],
    });
    assert.equal(badStage.isError, true);

    // 2) 合法暂存草稿
    const staged = parseJsonResult(await stageTool.handler({
      revision: init.revision,
      changes: [{ id: 'identityCore', prompt: 'Updated identity face description.' }],
    }));
    assert.equal(staged.pending, true);

    // 3) 通过 webUi().invoke('prompts', ...) 审阅并保存两轮，生成 previous 备份
    const ui = world.webUi();
    const loaded = await ui.invoke('prompts', 'moduleLoad', [{}]);
    assert.ok(loaded.pending && loaded.pending.revision === staged.revision);

    const nextDoc = validateDocument(loaded.pending.document);
    const saved1 = await ui.invoke('prompts', 'moduleSave', [{
      document: loaded.pending.document,
      revision: loaded.revision,
      pendingRevision: loaded.pending.revision,
    }]);
    assert.equal(saved1.document.modules.find((m) => m.id === 'identityCore')?.prompt, 'Updated identity face description.');

    const saved2 = await ui.invoke('prompts', 'moduleSave', [{
      document: { ...nextDoc, enabled: true, model: 'doubao-test' },
      revision: saved1.revision,
    }]);
    assert.equal(saved2.document.model, 'doubao-test');
    assert.equal(existsSync(join(dir, 'journey-prompt-editor', 'prompt-modules.previous.json')), true);

    // 4) 模板保存与删除
    const tpls = await ui.invoke('prompts', 'moduleTemplate', [{ name: '水墨模板', document: saved2.document }]);
    assert.ok(tpls['水墨模板']);
    const afterDel = await ui.invoke('prompts', 'moduleTemplate', [{ name: '水墨模板', remove: true }]);
    assert.equal(afterDel['水墨模板'], undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('端到端模块预览与测试生图：captureKey 校验、旅途情绪隔离、facialRefsOnly 与关闭回退', async () => {
  const dir = mkDir();
  const realFetch = globalThis.fetch;
  try {
    // 准备共享四分类图鉴与 life-public 室内活动（用于验证旅途中绝不泄漏居家 scene 词）
    const libRoot = join(dir, 'image-library');
    mkdirSync(join(libRoot, 'characters', 'big-fish'), { recursive: true });
    mkdirSync(join(libRoot, 'outfits', 'casual-out'), { recursive: true });
    writeFileSync(join(libRoot, 'characters', 'big-fish', 'ref-face.png'), PNG_BYTES);
    writeFileSync(join(libRoot, 'characters', 'big-fish', 'entry.json'), JSON.stringify({
      id: 'big-fish',
      category: 'characters',
      name: '大肥鱼',
      aliases: ['大肥鱼'],
      tags: [],
      appearance: '蓝白发饰少女',
      images: ['ref-face.png'],
      updatedAt: '2026-11-09T10:00:00.000Z',
    }));
    writeFileSync(join(libRoot, 'outfits', 'casual-out', 'ref-dress.png'), PNG_BYTES);
    writeFileSync(join(libRoot, 'outfits', 'casual-out', 'entry.json'), JSON.stringify({
      id: 'casual-out',
      category: 'outfits',
      name: '日常便装',
      aliases: ['出门', '闲逛'],
      tags: [],
      appearance: '卡其色风衣短裙',
      images: ['ref-dress.png'],
      updatedAt: '2026-11-09T10:00:00.000Z',
    }));
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      updatedAt: '2026-11-09T06:00:00.000Z',
      activity: {
        id: 'nap',
        label: '午休',
        until: '2026-11-09T08:00:00.000Z',
        scene: 'LEAKED_INDOOR_BEDROOM_SCENE',
        outfitHint: '日常便装',
      },
      libraryDir: libRoot,
    }));

    new StateStore(dir).save({
      ...initialState('lanzhou'),
      phase: 'staying',
      hereId: 'luoyang',
      tripStartedAt: '2026-11-01T00:00:00.000Z',
      stayStartedAt: '2026-11-08T09:00:00.000Z',
      plan: {
        cityId: 'luoyang',
        dateKey: '2026-11-09',
        slots: [
          { at: '09:00', end: '17:00', kind: 'stroll', what: '在龙门石窟慢慢逛', spot: '龙门石窟' },
        ],
        lodging: { tier: 'mid', name: '河洛小栈', price: 180 },
      },
    });

    const cfg = {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      imageEnabled: true,
      imageProtocol: 'openai',
      imagePreset: 'doubao',
      imageModel: 'doubao-seedream-5-0-260128',
      imageKey: 'test-key-123',
      imageUseRefs: true,
      imageCast: '蓝发少女',
      imageStyle: 'legacy-default-style',
    };

    const requests = [];
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      if (u.includes('images/generations')) {
        const body = JSON.parse(String(init.body || '{}'));
        requests.push(body);
        return new Response(
          JSON.stringify({ data: [{ b64_json: PNG_BYTES.toString('base64') }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    };

    const now = new Date('2026-11-09T06:00:00.000Z'); // 洛阳 14:00
    const world = new JourneyWorld({
      cfg,
      dataDir: dir,
      botName: '大肥鱼',
      now: () => now,
      persist: (p) => Object.assign(cfg, p),
    });
    const host = makeHost();
    await world.start(host);

    const modDoc = { ...defaultDocument(), enabled: true };
    const ui = world.webUi();

    // 1) Live 预览
    const prev = await ui.invoke('prompts', 'modulePreview', [{ document: modDoc, cast: true }]);
    assert.equal(prev.live, true);
    assert.match(prev.captureKey, /^[a-f0-9]{64}$/);
    assert.equal(prev.prompt.includes('LEAKED_INDOOR_BEDROOM_SCENE'), false, '旅途外拍不得混入居家室内场景');
    assert.ok(prev.prompt.includes('facial reference solely'));

    // 2) 篡改 expectedPrompt 必须拦截
    await assert.rejects(
      () => ui.invoke('prompts', 'moduleTest', [{
        document: modDoc,
        cast: true,
        expectedPrompt: `${prev.prompt} TAMPERED`,
        expectedModel: prev.model,
        expectedCaptureKey: prev.captureKey,
      }]),
      /重新预览/,
    );
    assert.equal(requests.length, 0);

    // 3) 校验一致后执行 moduleTest，并确认跳过 outfits 参考图仅传 characters 脸部参考
    const tested = await ui.invoke('prompts', 'moduleTest', [{
      document: modDoc,
      cast: true,
      expectedPrompt: prev.prompt,
      expectedModel: prev.model,
      expectedCaptureKey: prev.captureKey,
    }]);
    assert.equal(tested.ok, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].prompt, prev.prompt);
    const reqImgs = Array.isArray(requests[0].image) ? requests[0].image : [];
    assert.equal(reqImgs.length, 1, '模块模式下应跳过 outfits 服装参考图，只保留角色脸部参考图');

    // 4) 关闭模块开关后走回传统三字段流程（带上服饰图 + 旧画风）
    await ui.invoke('prompts', 'moduleSave', [{
      document: { ...modDoc, enabled: false },
      revision: null,
    }]);
    requests.length = 0;
    const legacyShot = await world.maybePhoto(
      world.cityOrNull('luoyang'), 14, '2026-11-09', '龙门石窟', null, true, false, '',
    );
    assert.equal(legacyShot.ok, true);
    assert.equal(requests.length, 1);
    assert.ok(requests[0].prompt.includes('legacy-default-style'));
    const legImgs = Array.isArray(requests[0].image) ? requests[0].image : [];
    assert.equal(legImgs.length, 2, '传统模式下应同时带上 characters 与 outfits 参考图');
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
