import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');

function estTokens(s) {
  const str = String(s ?? '');
  let nonAscii = 0;
  let ascii = 0;
  for (const ch of str) {
    if (ch.codePointAt(0) > 0x7f) nonAscii++;
    else ascii++;
  }
  return Math.round(nonAscii * 0.7 + ascii * 0.28);
}

const PROMPT_EDITOR_TOOLS = [
  'journey_prompt_profile_save',
  'journey_prompt_save',
  'journey_prompt_preview',
  'journey_prompt_modules_stage',
  'journey_prompt_rollback',
  'journey_prompt_profile_apply',
  'journey_prompt_history',
  'journey_prompt_profiles',
  'journey_prompt_profile_delete',
  'journey_prompt_read',
  'journey_prompt_modules_read',
];

function makeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
    store: {},
    drainPendingEvents: async () => [],
  };
}

test('Token 预算守门：默认配置门限、开关正反态、面板解耦与 journey_stats 合并', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-tok-'));
  try {
    const world = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', sightUrl: '', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-12-04T10:00:00+08:00'),
    });
    await world.start(makeHost());

    const tools = world.tools();
    assert.ok(tools.length <= 23, `默认工具数超标：${tools.length}`);
    const names = new Set(tools.map((t) => t.name));
    for (const pt of PROMPT_EDITOR_TOOLS) {
      assert.equal(names.has(pt), false, `默认关闭时不应注册 ${pt}`);
    }
    assert.equal(names.has('journey_monthly'), false, 'journey_monthly 应已合并进 journey_stats');
    assert.equal(names.has('journey_yearly'), false, 'journey_yearly 应已合并进 journey_stats');
    assert.equal(names.has('journey_stats'), true, 'journey_stats 必须保留');

    const payload = JSON.stringify(tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })));
    const toolsTok = estTokens(payload);
    assert.ok(payload.length <= 11_000, `toolsPayload 字符数超标：${payload.length}`);
    assert.ok(toolsTok <= 3_350, `toolsPayload 估算 Token 超标：${toolsTok}`);

    const envMd = readFileSync(new URL('../ENV_PROMPT.md', import.meta.url), 'utf8');
    const envTok = estTokens(envMd);
    assert.ok(envMd.length <= 2_300, `ENV_PROMPT.md 字符数超标：${envMd.length}`);
    assert.ok(envTok <= 1_100, `ENV_PROMPT.md 估算 Token 超标：${envTok}`);

    const vars = world.envPromptVars() || {};
    const rendered = envMd.replace(/\{\{([^}]+)\}\}/g, (_, k) => String(vars[k.trim()] ?? ''));
    const renTok = estTokens(rendered);
    assert.ok(renTok <= 1_300, `渲染后 ENV_PROMPT 估算 Token 超标：${renTok}`);

    // allowModelEditPrompts=false 时 WebUI 面板的提示词与模块读写仍 100% 可用
    const ui = world.webUi();
    const ov = await ui.invoke('prompts', 'overview', []);
    assert.ok(ov && ov.state, '关闭模型提示词工具时面板 prompts overview 仍应可用');
    const modSnap = await ui.invoke('prompts', 'moduleLoad', [{}]);
    assert.ok(modSnap && modSnap.document && modSnap.reviewRevision, '关闭模型提示词工具时面板 moduleLoad 仍应可用');
    const modDef = await ui.invoke('prompts', 'moduleDefaults', []);
    assert.ok(modDef && Array.isArray(modDef.modules) && modDef.modules.length > 0, '关闭模型提示词工具时面板 moduleDefaults 仍应可用');

    // journey_stats 三种 scope 均可正常返回
    const statsTool = tools.find((t) => t.name === 'journey_stats');
    const sumRes = await statsTool.handler({});
    assert.match(sumRes.text, /走了|待了|城市|日记/);
    const monRes = await statsTool.handler({ scope: 'monthly', period: '2026-12' });
    assert.ok(!monRes.isError && monRes.text.length > 0);
    const yrRes = await statsTool.handler({ scope: 'yearly', period: '2026' });
    assert.ok(!yrRes.isError && yrRes.text.length > 0);

    await world.stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 开启 allowModelEditPrompts: true 时 11 个提示词工具全量恢复
  const dir2 = mkdtempSync(join(tmpdir(), 'jr-tok-on-'));
  try {
    const worldOn = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, allowModelEditPrompts: true, homeCity: '兰州', sightUrl: '', hubUrl: '' },
      dataDir: dir2,
      botName: '大肥鱼',
      now: () => new Date('2026-12-04T10:00:00+08:00'),
    });
    await worldOn.start(makeHost());
    const onTools = worldOn.tools();
    assert.equal(onTools.length, 34, `开启 allowModelEditPrompts 后应为 34 工具，实际：${onTools.length}`);
    const onNames = new Set(onTools.map((t) => t.name));
    for (const pt of PROMPT_EDITOR_TOOLS) {
      assert.equal(onNames.has(pt), true, `开启开关后缺少 ${pt}`);
    }
    await worldOn.stop();
  } finally {
    rmSync(dir2, { recursive: true, force: true });
  }
});
