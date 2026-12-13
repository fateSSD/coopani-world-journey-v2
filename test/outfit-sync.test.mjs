import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { JourneyWorld } from '../src/world.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { StateStore, initialState } from '../src/state.ts';
import { SCENE_KEYS, defaultDocument } from '../src/prompt-module-runtime.ts';
import { VARIABLES, validateRules } from '../src/image-prompt-center/runtime/schema.mjs';
import { compileImagePrompt } from '../src/image-prompt-center/runtime/compile.mjs';

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({
      ...e,
      cursor: 1,
      blobs: Array.isArray(e?.blobs) ? e.blobs.map((_, i) => ({ handle: `log:outfit-${i}.png`, mime: 'image/png' })) : [],
    }),
    reportUsage() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

test('Journey {{outfit}} 变量：空闲同步 life-public.json 顶层 outfit，防居家服泄漏到外地旅途，并双向回写 journey-public.json', async () => {
  assert.ok(SCENE_KEYS.includes('outfit'));
  assert.ok(VARIABLES.includes('outfit'));

  const dir = mkdtempSync(join(tmpdir(), 'jr-outfit-sync-'));
  const realFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('images/generations')) {
      requests.push(JSON.parse(String(init.body || '{}')));
      return new Response(JSON.stringify({ data: [{ b64_json: PNG_BYTES.toString('base64') }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  };

  try {
    const libRoot = join(dir, 'image-library');
    mkdirSync(join(libRoot, 'outfits', 'knit-top'), { recursive: true });
    writeFileSync(join(libRoot, 'outfits', 'knit-top', 'entry.json'), JSON.stringify({
      id: 'knit-top',
      category: 'outfits',
      slot: 'top',
      name: '米白针织衫',
      aliases: [],
      appearance: '软糯米白绞花针织衫',
      images: [],
    }));

    // 1) 写入 activity=null 但顶层带 manual outfit 的 life-public.json
    const now = new Date('2026-12-05T06:00:00.000Z'); // 洛阳 14:00
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      updatedAt: now.toISOString(),
      libraryDir: libRoot,
      activity: null,
      outfitHint: '米白针织衫、格纹半裙',
      outfit: {
        hint: '米白针织衫、格纹半裙',
        text: '米白针织衫（软糯米白绞花针织衫）＋格纹半裙',
        source: 'manual',
        dateKey: '2026-12-05',
        updatedAt: '2026-12-05T04:00:00.000Z',
      },
    }));

    new StateStore(dir).save({
      ...initialState('lanzhou'),
      phase: 'staying',
      hereId: 'luoyang',
      tripStartedAt: '2026-12-01T00:00:00.000Z',
      stayStartedAt: '2026-12-04T09:00:00.000Z',
      plan: {
        cityId: 'luoyang',
        dateKey: '2026-12-05',
        slots: [{ at: '09:00', end: '17:00', kind: 'stroll', what: '在龙门石窟慢慢逛', spot: '龙门石窟' }],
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
      weatherMode: 'builtin',
    };

    const world = new JourneyWorld({
      cfg,
      dataDir: dir,
      botName: '大肥鱼',
      now: () => now,
      persist: (p) => Object.assign(cfg, p),
    });
    await world.start(makeHost());

    // 1a) 模块预览拿到统一 outfit
    const ui = world.webUi();
    const modDoc = { ...defaultDocument(), enabled: true };
    const prevMod = await ui.invoke('prompts', 'modulePreview', [{ document: modDoc, cast: true }]);
    assert.equal(prevMod.live, true);
    assert.match(prevMod.prompt, /outfit: 米白针织衫（软糯米白绞花针织衫）＋格纹半裙/);
    assert.match(prevMod.prompt, /Dress the character according to "米白针织衫（软糯米白绞花针织衫）＋格纹半裙"/);

    // 1b) Center 预览与编译均支持 {{outfit}} 并拿到同一套穿搭
    const docCenter = validateRules({
      schemaVersion: 2,
      commonModules: [
        {
          id: 'outfitMod',
          name: '穿搭',
          category: 'variation',
          channel: 'positive',
          scope: 'character',
          mode: 'scene',
          enabled: true,
          priority: 0,
          prompt: 'Outfit={{outfit}}.',
          candidates: [],
        },
      ],
      profiles: [
        {
          id: 'journey-photo',
          target: { world: 'journey', purpose: 'photo' },
          modules: [],
          modelOverrides: [],
          referencePolicy: { character: 'none', outfit: 'auto', scene: 'auto', props: 'auto', maxImages: 2 },
          requiredFeatures: [],
        },
      ],
    });
    const prevCenter = await ui.invoke('prompts', 'imagePromptPreview', [{ cast: true, draftDocument: docCenter }]);
    assert.equal(prevCenter.ok, true, JSON.stringify(prevCenter));
    assert.equal(prevCenter.sceneSnapshot.outfit, '米白针织衫（软糯米白绞花针织衫）＋格纹半裙');
    assert.equal(prevCenter.positive, 'Outfit=米白针织衫（软糯米白绞花针织衫）＋格纹半裙.');

    const compiledCenter = compileImagePrompt({
      document: docCenter,
      world: 'journey',
      purpose: 'photo',
      scene: prevCenter.sceneSnapshot,
      cast: true,
      moduleSeed: 'j1',
    });
    assert.equal(compiledCenter.positive, 'Outfit=米白针织衫（软糯米白绞花针织衫）＋格纹半裙.');

    // 1c) 经典模式拍照也会带出统一服装锚点
    await ui.invoke('prompts', 'moduleSave', [{ document: { ...modDoc, enabled: false }, revision: null }]);
    requests.length = 0;
    const classicRes = await world.maybePhoto(
      world.cityOrNull('luoyang'), 14, '2026-12-05', '龙门石窟', null, true, false, '',
    );
    assert.equal(classicRes.ok, true);
    assert.match(requests[0].prompt, /软糯米白绞花针织衫/);
    assert.match(requests[0].prompt, /格纹半裙/);

    // 2) 防居家服/睡衣泄漏：Life 在家默认穿「日常家居便服」或「睡衣」时，外地旅途绝不照抄，回退气温着装
    for (const homeWear of ['日常家居便服', '睡衣']) {
      writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
        schema: 2,
        updatedAt: now.toISOString(),
        libraryDir: libRoot,
        activity: null,
        outfitHint: homeWear,
        outfit: {
          hint: homeWear,
          text: homeWear,
          source: homeWear === '睡衣' ? 'sleep' : 'default',
          dateKey: '2026-12-05',
          updatedAt: now.toISOString(),
        },
      }));
      const guarded = world.resolvePhotoOutfit({
        dateKey: '2026-12-05',
        clothingHint: '偏冷 6℃，穿秋冬厚外套/大衣或毛衣，勿穿短袖夏装',
      });
      assert.equal(guarded.source, 'fallback');
      assert.doesNotMatch(guarded.promptText, /日常家居便服|睡衣/);
      assert.match(guarded.promptText, /偏冷 6℃/);
    }

    // 3) journey_photo({ outfit }) 持久化到 st.currentOutfit 并广播进 journey-public.json，后续预览沿用
    const tool = world.tools().find((t) => t.name === 'journey_photo');
    const shotTool = await tool.handler({ subject: 'street', outfit: '藏蓝风衣配贝雷帽' });
    assert.equal(shotTool.isError, undefined);
    assert.equal(world.st.currentOutfit?.hint, '藏蓝风衣配贝雷帽');
    const pubAfter = JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8'));
    assert.equal(pubAfter.outfit?.hint, '藏蓝风衣配贝雷帽');
    assert.equal(pubAfter.outfit?.dateKey, '2026-12-05');

    const prevReused = await ui.invoke('prompts', 'modulePreview', [{ document: modDoc, cast: true }]);
    assert.match(prevReused.prompt, /outfit: 藏蓝风衣配贝雷帽/);

    // 4) 回归校验：过期 / 缺失 updatedAt 或跨天旧 work/activity 的 life-public.json 绝不覆盖当天穿搭与气温兜底
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      libraryDir: libRoot,
      outfitHint: '已卸载残留制服',
      outfit: { hint: '已卸载残留制服', text: '已卸载残留制服', source: 'work', dateKey: '2026-12-05' },
    }));
    const noTs = world.resolvePhotoOutfit({ dateKey: '2026-12-05', clothingHint: '偏冷 6℃' });
    assert.equal(noTs.source, 'manual');
    assert.equal(noTs.hint, '藏蓝风衣配贝雷帽');

    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      updatedAt: new Date(now.getTime() - 45 * 60_000).toISOString(),
      libraryDir: libRoot,
      outfitHint: '过期工服',
      outfit: { hint: '过期工服', text: '过期工服', source: 'work', dateKey: '2026-12-05' },
    }));
    const expiredLife = world.resolvePhotoOutfit({ dateKey: '2026-12-05', clothingHint: '偏冷 6℃' });
    assert.equal(expiredLife.source, 'manual');
    assert.equal(expiredLife.hint, '藏蓝风衣配贝雷帽');

    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      updatedAt: now.toISOString(),
      libraryDir: libRoot,
      outfitHint: '昨日戏服',
      outfit: { hint: '昨日戏服', text: '昨日戏服', source: 'work', dateKey: '2026-12-04', updatedAt: now.toISOString() },
    }));
    const staleDateWork = world.resolvePhotoOutfit({ dateKey: '2026-12-05', clothingHint: '偏冷 6℃' });
    assert.equal(staleDateWork.source, 'manual');
    assert.equal(staleDateWork.hint, '藏蓝风衣配贝雷帽');

    // 5) 回归校验：经典模式单次拼接穿着不重复两遍；天空空景不把 explicitOutfit 写入 currentOutfit
    requests.length = 0;
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      updatedAt: now.toISOString(),
      libraryDir: libRoot,
      activity: null,
      outfitHint: '米白针织衫、格纹半裙',
      outfit: { hint: '米白针织衫、格纹半裙', text: '米白针织衫、格纹半裙', source: 'manual', dateKey: '2026-12-05', updatedAt: new Date(now.getTime() + 60_000).toISOString() },
    }));
    const classicOnce = await world.maybePhoto(
      world.cityOrNull('luoyang'), 14, '2026-12-05', '龙门石窟', null, true, false, '',
    );
    assert.equal(classicOnce.ok, true);
    const matches = requests[0].prompt.match(/软糯米白绞花针织衫/g) ?? [];
    assert.equal(matches.length, 1);

    const skyRes = await tool.handler({ subject: 'sky', outfit: '晚霞金丝裙' });
    assert.equal(skyRes.isError, undefined);
    assert.equal(world.st.currentOutfit?.hint, '藏蓝风衣配贝雷帽');

    await world.stop?.();
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
