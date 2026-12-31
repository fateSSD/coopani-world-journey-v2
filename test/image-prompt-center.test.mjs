/**
 * IPC/1「生图提示词中心」接入的回归测试。
 *
 * 这一组测的不是「能不能编译」，而是几条**接错就会静默出错**的边界：
 *
 * - 默认必须是 builtin：磁盘上出现 v2 发布包**不许**自己切过去；
 * - 发布包坏了只能用 LKG，连 LKG 都没有时必须**在调用图片接口之前**失败；
 * - center 模式下本地写通道（正文/方案/模块/模板/回滚/自动切换）必须真的关掉；
 * - 迁移导出只能带提示词白名单，不许夹带密钥与工作流；
 * - promptMeta 落盘后重载不能丢字段 —— 重拍 `current` 全靠它。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { JourneyWorld } from '../src/world.ts';
import { PhotoBook } from '../src/photo-book.ts';
import { probeComfyNegative, shootComfy } from '../src/comfy.ts';
import { shootPhoto } from '../src/photo.ts';
import { resolveImageBackend } from '../src/image-backend.ts';
import { compileImagePrompt } from '../src/image-prompt-center/runtime/compile.mjs';

const EXAMPLE = new URL('./fixtures/ipc1', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const REL = 'rel_00000000-0000-4000-8000-000000000001';
const PNG_B64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
]).toString('base64');

function seedCenter(dir) {
  mkdirSync(join(dir, 'journey-prompt-editor', 'v2', 'published'), { recursive: true });
  // 统一 LF 写出，避免 Windows git autocrlf 检出导致固定 fixture 的 SHA-256 校验失败
  const copyLf = (src, dst) => writeFileSync(dst, readFileSync(src, 'utf8').replace(/\r\n/g, '\n'), 'utf8');
  copyLf(join(EXAMPLE, 'active.json'), join(dir, 'journey-prompt-editor', 'v2', 'active.json'));
  copyLf(join(EXAMPLE, 'published', `${REL}.json`), join(dir, 'journey-prompt-editor', 'v2', 'published', `${REL}.json`));
}

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [{ handle: 'log:ipc.png', mime: 'image/png' }] }),
    reportUsage: () => {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function makeWorld(dir, extra = {}) {
  const world = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      homeCity: '兰州',
      imageProtocol: 'openai',
      imageApi: 'https://img.test/v1',
      imageKey: 'sk-test',
      imageModel: 'gpt-image-1',
      ...extra,
    },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date('2026-12-05T06:00:00Z'),
  });
  await world.start(makeHost());
  return world;
}

/** 云端出图桩：只回一张 1×1 PNG。 */
function stubImageApi() {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://registry.npmjs.org/')) {
      return { ok: true, status: 200, json: async () => ({ latest: '0.0.0' }) };
    }
    return new Response(JSON.stringify({ data: [{ b64_json: PNG_B64 }] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  };
  return () => { globalThis.fetch = orig; };
}

test('1. 默认 builtin：磁盘上有发布包也不自己切，本地写通道照常', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-builtin-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir);
    const cap = await w.webUi().invoke('prompts', 'imagePromptCapabilities', []);
    assert.equal(cap.mode, 'builtin');
    assert.equal(cap.status, 'builtin');
    assert.deepEqual(cap.supportedPurposes, ['photo']);

    /*
     * builtin 下模块保存必须可用（这就是「默认行为一个字不变」的判据）。
     * 这里故意提交一份非法文档：**报的必须是校验错，而不是「被中心接管」** ——
     * 前者说明写通道是通的，只是内容不对。
     */
    await assert.rejects(
      () => w.webUi().invoke('prompts', 'moduleSave', [{ document: null, revision: null }]),
      (e) => !/中心/.test(String(e && e.message)),
    );
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2. center：能力发现、只读预览、负向语义如实回执', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-center-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center' });
    const cap = await w.webUi().invoke('prompts', 'imagePromptCapabilities', []);
    assert.equal(cap.status, 'current');
    assert.equal(cap.activeRevision, REL);
    assert.equal(cap.rpc.testGenerate, false);
    assert.equal(cap.coverage.cover, 'unavailable');
    assert.equal(cap.coverage.currentRepaint, 'supported');

    const prev = await w.webUi().invoke('prompts', 'imagePromptPreview', [{}]);
    assert.equal(prev.ok, true, JSON.stringify(prev));
    assert.match(prev.positive, /Travel location:/);
    /*
     * 样例发布包里的 journey 档案**没有负向模块**，而云端后端也不吃负向字段 ——
     * 两件事都必须如实体现：正文空串、动作 `unsupported`。
     * 绝不能拿正向的某一段来冒充负向（那正是协议里明令禁止的）。
     */
    assert.equal(prev.negative, '');
    assert.equal(prev.negativeAction, 'unsupported');
    assert.equal(prev.source, 'center');
    assert.equal(prev.revision, REL);
    assert.equal(prev.previewToken, null);
    assert.equal(prev.sceneOrigin, 'live');
    assert.ok(prev.sceneSnapshot.city);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3. center 全链路：真的拍一张，promptMeta 记下发布版本与场景快照', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-shoot-'));
  const restore = stubImageApi();
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center' });
    const r = await w.maybePhoto(
      w.cityOrNull('lanzhou'), 14, '2026-12-05', '', null, true,
    );
    assert.equal(r.ok, true, `没拍成：${r.reason}`);
    const rec = w.photos.list()[0];
    const meta = rec.promptMeta;
    assert.ok(meta, '照片没记 promptMeta');
    assert.equal(meta.mode, 'center');
    assert.equal(meta.source, 'center');
    assert.equal(meta.revision, REL);
    assert.equal(meta.releaseHash, '13182a8e6db7b21a5461ce8a07bbe2d79e3680212ecded8dd523a44a4e876ad3');
    assert.equal(meta.engineId, 'ipc-template/1');
    assert.equal(meta.negativeAction, 'unsupported');
    assert.ok(meta.positive.length > 0);
    assert.ok(meta.sceneSnapshot.city, '场景快照缺城市 —— 重拍 current 就没依据了');
    assert.ok(meta.moduleSeed.length > 0);
    assert.ok(meta.backendFingerprint.length > 0);
    await w.stop();
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('4. 发布损坏 → 只用 LKG；连 LKG 都没有 → 在调用图片接口前失败', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-lkg-'));
  const restore = stubImageApi();
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center' });
    // 先成功编译一次，写入 LKG
    assert.equal((await w.webUi().invoke('prompts', 'imagePromptPreview', [{}])).ok, true);
    writeFileSync(join(dir, 'journey-prompt-editor', 'v2', 'active.json'), '{"protocol":"broken"}', 'utf8');

    const prev = await w.webUi().invoke('prompts', 'imagePromptPreview', [{}]);
    assert.equal(prev.ok, true);
    assert.equal(prev.source, 'cached');
    assert.equal(prev.revision, REL);
    /*
     * `source: 'cached'` 就是「这一张用的是上次验证过的版本」的机器可读信号；
     * 人话那一条在日志里（`提示词中心：当前发布不可用…`）。
     */

    const cap = await w.webUi().invoke('prompts', 'imagePromptCapabilities', []);
    assert.equal(cap.status, 'cached');
    assert.equal(cap.lastGoodRevision, REL);
    assert.ok(cap.error);
    await w.stop();

    // 干净目录：没有发布、没有 LKG
    const dir2 = mkdtempSync(join(tmpdir(), 'jr-ipc-blocked-'));
    try {
      const w2 = await makeWorld(dir2, { imagePromptSource: 'center' });
      const shot = await w2.maybePhoto(w2.cityOrNull('lanzhou'), 14, '2026-12-05', '', null, true);
      assert.equal(shot.ok, false);
      assert.match(shot.reason, /发布规则|NO_PUBLISHED_RULES/);
      const cap2 = await w2.webUi().invoke('prompts', 'imagePromptCapabilities', []);
      assert.equal(cap2.status, 'blocked');
      await w2.stop();
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. center 模式服务端拦截本地写通道（面板 + 工具 + 自动切换）', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-gate-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center', allowModelEditPrompts: true });
    const cases = [
      ['moduleSave', [{ document: {}, revision: null }]],
      ['moduleDiscardPending', [{}]],
      ['moduleTemplate', [{ name: 'x' }]],
      ['modulePreview', [{ cast: true }]],
      ['moduleTest', [{ cast: true }]],
      ['saveProfile', [{ profileId: 'p1', name: 'n', fromCurrent: true }]],
      ['applyProfile', [{ profileId: 'p1' }]],
      ['rollback', [{ target: 'before' }]],
    ];
    for (const [method, args] of cases) {
      await assert.rejects(
        () => w.webUi().invoke('prompts', method, args),
        /中心/,
        `${method} 没被拦住`,
      );
    }
    // 工具那条通道也要关：它绕的是面板，不是服务
    const tool = w.tools().find((t) => t.name === 'journey_prompt_save');
    const res = await tool.handler({ imageStyle: 'x' });
    assert.equal(res.isError, true);
    assert.match(res.text, /中心/);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('6. 迁移导出只给提示词白名单，不夹带密钥/工作流', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-export-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, {
      imagePromptSource: 'center',
      imageKey: 'secret-key',
      imageWorkflow: '{"1":{}}',
      comfyNegative: 'blurry',
    });
    const exp = await w.webUi().invoke('prompts', 'imagePromptExportLegacy', []);
    assert.equal(exp.world, 'journey');
    assert.ok(exp.sourceHash);
    assert.ok(exp.warnings.length > 0);
    const text = JSON.stringify(exp);
    assert.doesNotMatch(text, /secret-key/);
    assert.doesNotMatch(text, /imageWorkflow/);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('7. promptMeta 落盘后重载不丢字段（含 cfg）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-meta-'));
  try {
    const book = new PhotoBook(dir);
    book.add({
      handle: 'log:p1.png', cityId: 'lanzhou', cityName: '兰州', dateKey: '2026-12-05',
      title: 't', spot: '', at: '2026-12-05T06:00:00.000Z', prompt: 'P',
      promptMeta: {
        protocolVersion: 1, revision: REL, releaseHash: 'a'.repeat(64), engineId: 'ipc-template/1',
        mode: 'center', source: 'cached', sceneSnapshot: { city: '兰州', timePhase: 'night' },
        moduleSeed: 'seed', usedModuleIds: ['a', 'b'], positive: 'P', negative: 'N',
        negativeAction: 'replace', referenceIds: ['角色:她'], referenceHashes: ['h1'],
        backendFingerprint: 'fp', cfg: 3.3, warnings: ['w'],
      },
    });
    const got = new PhotoBook(dir).list()[0];
    assert.equal(got.promptMeta.revision, REL);
    assert.equal(got.promptMeta.source, 'cached');
    assert.equal(got.promptMeta.sceneSnapshot.timePhase, 'night');
    assert.deepEqual(got.promptMeta.usedModuleIds, ['a', 'b']);
    assert.equal(got.promptMeta.cfg, 3.3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('8. ComfyUI 负向：显式非空找不到节点必须报错，空串（清空）不报错', async () => {
  const orig = globalThis.fetch;
  let touched = false;
  globalThis.fetch = async () => { touched = true; throw new Error('不该联网'); };
  try {
    // 只有正向节点，没有负向节点
    const wf = {
      1: { class_type: 'CLIPTextEncode', inputs: { text: 'pos' } },
      2: { class_type: 'KSampler', inputs: { positive: ['1', 0], seed: 1 } },
    };
    await assert.rejects(
      () => shootComfy({ api: 'http://127.0.0.1:8188', workflow: JSON.stringify(wf), prompt: 'P', negative: 'N' }),
      /负向提示词节点/,
    );
    assert.equal(touched, false, '报错之前不该发请求');
    // 空串是「明确清空」，没有节点可清也无所谓 —— 只会继续往下走到网络那一步
    await assert.rejects(
      () => shootComfy({ api: 'http://127.0.0.1:8188', workflow: JSON.stringify(wf), prompt: 'P', negative: '' }),
      (e) => !/负向提示词节点/.test(String(e && e.message)),
    );
    assert.equal(touched, true, '空串负向不该在本地就拦下来');
  } finally {
    globalThis.fetch = orig;
  }
});

test('9. 重拍两种语义：current 用历史场景快照重编译，recorded 原样重试', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-regen-'));
  const restore = stubImageApi();
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center' });
    const first = await w.maybePhoto(w.cityOrNull('lanzhou'), 14, '2026-12-05', '', null, true);
    assert.equal(first.ok, true, `第一张没拍成：${first.reason}`);
    const before = w.photos.list()[0];
    const oldPrompt = before.prompt;

    /*
     * 她换城了再重拍。**场景必须跟着照片走**，不能跟着「此刻在哪」——
     * 拿兰州那张按天津重拍，出来的就是另一张照片。
     */
    w.st = { ...w.st, phase: 'staying', hereId: 'tianjin' };

    const cur = await w.webUi().invoke('album', 'regen', [before.handle, '', 'current']);
    assert.ok(cur.photos.length > 0);
    const afterCurrent = w.photos.list()[0];
    assert.equal(afterCurrent.promptMeta.mode, 'center');
    assert.equal(afterCurrent.promptMeta.sceneSnapshot.city, '兰州');
    assert.equal(afterCurrent.promptMeta.moduleSeed, before.promptMeta.moduleSeed);

    const rec = await w.webUi().invoke('album', 'regen', [afterCurrent.handle, oldPrompt, 'recorded']);
    assert.ok(rec.photos.length > 0);
    const afterRecorded = w.photos.list()[0];
    assert.equal(afterRecorded.promptMeta.mode, 'recorded');
    assert.equal(afterRecorded.promptMeta.source, 'recorded');
    assert.equal(afterRecorded.prompt, oldPrompt);
    assert.equal(afterRecorded.promptMeta.revision, REL);
    await w.stop();
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('10. ComfyUI clearNegative 置空原负向、显式节点冲突报错与 probeComfyNegative 探测', async () => {
  const wf = JSON.stringify({
    '3': { class_type: 'KSampler', inputs: { positive: ['6', 0], negative: ['7', 0] } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: 'old pos' } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: 'old neg should clear' } },
  });
  const probeOk = probeComfyNegative(wf, '6');
  assert.equal(probeOk.ok, true);
  assert.equal(probeOk.nodeId, '7');
  assert.equal(probeComfyNegative(wf, '6', '999').ok, false);
  assert.equal(probeComfyNegative('{ bad json', '6').ok, false);

  let postedPrompt = null;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const s = String(url);
    if (s.endsWith('/prompt')) {
      postedPrompt = JSON.parse(String(init?.body ?? '{}')).prompt;
      return new Response(JSON.stringify({ prompt_id: 'pid-1' }), { status: 200 });
    }
    if (s.includes('/history/pid-1')) {
      return new Response(JSON.stringify({
        'pid-1': { outputs: { '9': { images: [{ filename: 'a.png', subfolder: '', type: 'output' }] } } },
      }), { status: 200 });
    }
    if (s.includes('/view')) {
      return new Response(Buffer.from(PNG_B64, 'base64'), { status: 200, headers: { 'content-type': 'image/png' } });
    }
    return new Response('{}', { status: 404 });
  };
  try {
    await shootComfy({
      api: 'http://127.0.0.1:8188',
      workflow: wf,
      promptNode: '6',
      prompt: 'new pos',
      clearNegative: true,
    });
    assert.equal(postedPrompt['6'].inputs.text, 'new pos');
    assert.equal(postedPrompt['7'].inputs.text, '');

    await assert.rejects(
      () => shootComfy({
        api: 'http://127.0.0.1:8188',
        workflow: wf,
        promptNode: '6',
        negativeNode: '6',
        prompt: 'new pos',
        negative: 'bad neg',
      }),
      /同一个节点|negativeNode|正/,
    );
    await assert.rejects(
      () => shootComfy({
        api: 'http://127.0.0.1:8188',
        workflow: wf,
        promptNode: '6',
        negativeNode: '999',
        prompt: 'new pos',
        negative: 'bad neg',
      }),
      /999|负向节点/,
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('11. forbidRefDrop=true 时带参考图失败绝不静默降级为纯文本重绘', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-refdrop-'));
  const refFile = join(dir, 'face.png');
  writeFileSync(refFile, Buffer.from(PNG_B64, 'base64'));
  let calls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: { message: 'image reference unsupported on model' } }), {
      status: 400, headers: { 'content-type': 'application/json' },
    });
  };
  try {
    await assert.rejects(
      () => shootPhoto({
        api: 'https://img.test/v1',
        protocol: 'openai',
        key: 'sk-test',
        model: 'gpt-image-1',
        prompt: 'test scene',
        refs: [{ path: refFile, mime: 'image/png' }],
        forbidRefDrop: true,
      }),
      /image reference unsupported|400|出图/,
    );
    assert.equal(calls, 1, '开启 forbidRefDrop 后不得退回无参考图重试第二次');
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('12. imagePromptCenterCaps 按真实后端/开关回报 maxRefs 且支持 ComfyUI negative 探测', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-caps-'));
  try {
    const w = await makeWorld(dir, { imagePreset: 'doubao', imageModel: 'doubao-seedream', imageUseRefs: true });
    assert.equal(w.imagePromptCenterCaps(resolveImageBackend({ imageProtocol: 'openai', imagePreset: 'doubao' })).maxRefs, 10);
    w.cfg.imagePreset = 'gemini';
    assert.equal(w.imagePromptCenterCaps(resolveImageBackend({ imageProtocol: 'openai', imagePreset: 'gemini' })).maxRefs, 6);
    w.cfg.imagePreset = 'openai';
    assert.equal(w.imagePromptCenterCaps(resolveImageBackend({ imageProtocol: 'openai', imagePreset: 'openai' })).maxRefs, 4);
    w.cfg.imagePreset = 'qwen';
    assert.equal(w.imagePromptCenterCaps(resolveImageBackend({ imageProtocol: 'openai', imagePreset: 'qwen' })).maxRefs, 3);

    w.cfg.imageUseRefs = false;
    assert.equal(w.imagePromptCenterCaps(resolveImageBackend({ imageProtocol: 'openai', imagePreset: 'doubao' })).maxRefs, 0);

    const wf = JSON.stringify({
      '3': { class_type: 'KSampler', inputs: { positive: ['6', 0], negative: ['7', 0] } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: 'p' } },
      '7': { class_type: 'CLIPTextEncode', inputs: { text: 'n' } },
    });
    w.cfg.imageWorkflow = wf;
    w.cfg.imagePromptNode = '6';
    const comfyCaps = w.imagePromptCenterCaps(resolveImageBackend({ imageProtocol: 'comfyui', imageWorkflow: wf, imagePromptNode: '6' }));
    assert.equal(comfyCaps.negative, true);
    assert.deepEqual(comfyCaps.features, ['negative']);
    assert.equal(comfyCaps.maxRefs, 0);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('13. 太阳高度 centerTimePhase 与 center 态出镜判定不被空 imageCast 误判', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-phase-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center', imageCast: '', imageCastChance: 1 });
    const lanzhou = w.cityOrNull('lanzhou');
    assert.equal(w.centerTimePhase(13, lanzhou, 7, 15), 'day');
    assert.equal(w.centerTimePhase(23, lanzhou, 7, 15), 'night');
    assert.equal(w.centerTimePhase(Number.NaN, lanzhou, 7, 15), 'unknown');
    assert.equal(w.centerPromptPreview({ mode: 'current' }).cast, true, 'center 模式下空 imageCast 且概率为 1 时应正常判定出镜');
    w.cfg.imageCastChance = 0;
    assert.equal(w.centerPromptPreview({ mode: 'current' }).cast, false);
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('14. center 模式下 previewChanges/stageModules 与 saveImageSettings 守住写入边界', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-l7-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center', allowModelEditPrompts: true });
    const toolMap = new Map(w.tools().map((t) => [t.name, t]));
    const prevRes = await toolMap.get('journey_prompt_preview').handler({ imageStyle: 'bad override' });
    assert.equal(prevRes.isError, true);
    assert.match(prevRes.text, /提示词中心|center/);

    const discardRes = await toolMap.get('journey_prompt_preview').handler({ discardDraft: true });
    assert.equal(discardRes.isError, true);
    assert.match(discardRes.text, /提示词中心|center/);

    const modRead = await toolMap.get('journey_prompt_modules_read').handler({});
    const parsedRead = JSON.parse(modRead.text);
    const rev = parsedRead?.revision ?? '';
    const stageRes = await toolMap.get('journey_prompt_modules_stage').handler({ revision: rev, changes: [] });
    assert.equal(stageRes.isError, true);
    assert.match(stageRes.text, /提示词中心|center/);

    assert.throws(() => w.saveImageSettings({ imageStyle: 'override' }), /PROMPT_MANAGED_EXTERNALLY|提示词中心/);
    const switchedBack = w.saveImageSettings({ imagePromptSource: 'builtin' });
    assert.equal(switchedBack.promptSource, 'builtin');
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('15. album.regen 在 center+current 下拒绝无 sceneSnapshot 的早期照片，重拍追加 generations 并持久化', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-regen-gen-'));
  const restore = stubImageApi();
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center' });
    const legacyHandle = 'log:legacy-no-snap.png';
    writeFileSync(join(dir, 'journey-photos.json'), JSON.stringify([{
      handle: legacyHandle,
      title: '老照片',
      cityName: '兰州',
      cityId: 'lanzhou',
      dateKey: '2026-12-01',
      at: '2026-12-01T12:00:00.000Z',
      spot: '中山桥',
      prompt: 'old prompt without snapshot',
      promptMeta: { version: 1, mode: 'builtin', source: 'builtin', positive: 'old prompt without snapshot' },
    }]), 'utf8');
    w.photos.load();

    await assert.rejects(
      () => w.webUi().invoke('album', 'regen', [legacyHandle, '', 'current']),
      /sceneSnapshot|历史场景快照/,
    );

    const fresh = await w.maybePhoto(w.cityOrNull('lanzhou'), 14, '2026-12-05', '', null, true);
    assert.equal(fresh.ok, true);
    const firstPhoto = w.photos.list().find((p) => p.handle !== legacyHandle);
    assert.ok(firstPhoto);

    await w.webUi().invoke('album', 'regen', [firstPhoto.handle, '', 'current']);
    const afterUi = w.photos.list().find((p) => p.handle === firstPhoto.handle);
    assert.ok(Array.isArray(afterUi.generations) && afterUi.generations.length >= 1, '重拍后应记录 generations 历史');

    const book2 = new PhotoBook(dir);
    book2.load();
    const reloaded = book2.list().find((p) => p.handle === firstPhoto.handle);
    assert.ok(Array.isArray(reloaded?.generations) && reloaded.generations.length >= 1, 'generations 落盘重载后不能丢');
    await w.stop();
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('16. centerPromptPreview 覆盖协议错、用途错、builtin 只读预览不写 LKG、draftDocument 与 recorded 预览', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-preview-'));
  const restore = stubImageApi();
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'builtin' });
    assert.equal(w.centerPromptPreview({ protocolVersion: 99 }).error?.code, 'UNSUPPORTED_PROTOCOL');
    assert.equal(w.centerPromptPreview({ purpose: 'cover' }).error?.code, 'PROFILE_NOT_FOUND');

    const builtinCur = w.centerPromptPreview({ mode: 'current' });
    assert.equal(builtinCur.ok, true);
    assert.equal(builtinCur.source, 'center');
    assert.match(String(builtinCur.warnings?.[0] ?? ''), /builtin.*只读预览/);
    assert.equal(existsSync(join(dir, 'journey-prompt-center-cache', 'v2', 'last-good.json')), false, 'builtin 试预览不得写入 LKG');

    const release = JSON.parse(readFileSync(join(EXAMPLE, 'published', `${REL}.json`), 'utf8'));
    const draftRes = w.centerPromptPreview({ mode: 'current', draftDocument: release.document, subject: 'food', direction: 'close-up bowl' });
    assert.equal(draftRes.ok, true);
    assert.equal(draftRes.source, 'draft');
    assert.match(String(draftRes.warnings?.[0] ?? ''), /草稿内存预览/);
    assert.equal(draftRes.sceneSnapshot?.subject, 'food');
    assert.equal(draftRes.sceneSnapshot?.shotDirection, 'close-up bowl');

    const shot = await w.maybePhoto(w.cityOrNull('lanzhou'), 14, '2026-12-05', '', null, true);
    assert.equal(shot.ok, true);
    const h = w.photos.list()[0].handle;
    const recRes = w.centerPromptPreview({ mode: 'recorded', photoId: h });
    assert.equal(recRes.ok, true);
    assert.equal(recRes.source, 'recorded');
    assert.equal(w.centerPromptPreview({ mode: 'recorded', photoId: 'missing-id' }).error?.code, 'SCENE_REQUIRED');
    await w.stop();
  } finally {
    restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('17. 黄金用例 cases.json（journey 与 SCENE_REQUIRED）与中心运行时编译器对齐', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-ipc-cases-'));
  try {
    seedCenter(dir);
    const w = await makeWorld(dir, { imagePromptSource: 'center' });
    const cases = JSON.parse(readFileSync(join(EXAMPLE, 'cases.json'), 'utf8'));
    const journeyCase = cases.find((c) => c.input?.world === 'journey');
    const missingSceneCase = cases.find((c) => c.error === 'SCENE_REQUIRED');
    assert.ok(journeyCase && missingSceneCase);

    const okRes = w.imagePromptCenter.compile({
      purpose: 'photo',
      scene: journeyCase.input.scene,
      cast: journeyCase.input.cast,
      moduleSeed: 'golden-journey',
      backendCaps: journeyCase.input.backendCaps,
    }, 'center');
    assert.equal(okRes.ok, true);
    assert.equal(okRes.positive, journeyCase.expected.positive);
    assert.equal(okRes.negative, journeyCase.expected.negative);
    assert.equal(okRes.negativeAction, journeyCase.expected.negativeAction);
    assert.deepEqual(okRes.usedModuleIds, journeyCase.expected.usedModuleIds);

    const release = JSON.parse(readFileSync(join(EXAMPLE, 'published', `${REL}.json`), 'utf8'));
    assert.throws(
      () => compileImagePrompt({
        release,
        world: missingSceneCase.input.world,
        purpose: 'photo',
        scene: missingSceneCase.input.scene,
        cast: missingSceneCase.input.cast,
        moduleSeed: 'golden-missing',
        backendCaps: missingSceneCase.input.backendCaps,
      }),
      (err) => err?.code === 'SCENE_REQUIRED',
    );
    await w.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
