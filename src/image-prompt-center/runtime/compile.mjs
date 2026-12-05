import { ENGINE, fail, validateRules, VARIABLE_PATTERN } from './schema.mjs';
const REQUIRED = new Set(['place','life.room','cover.month','cover.title']);

export function resolveProfile(document, world, purpose, backendCaps = {}) {
  const profile = document.profiles.find(p => p.target.world === world && p.target.purpose === purpose);
  if (!profile) fail('PROFILE_NOT_FOUND', '未配置对应 World 和用途的规则');
  const matches = profile.modelOverrides.filter(entry => Object.entries(entry.match)
    .every(([key, value]) => String(backendCaps[key] ?? '').trim() === value))
    .sort((a, b) => b.priority - a.priority);
  if (matches.length > 1 && matches[0].priority === matches[1].priority) fail('PROFILE_AMBIGUOUS', '多个覆盖同时匹配且优先级相同');
  return { profile, override: matches[0] ?? null };
}

function choice(seed, id, length) {
  let hash = 2166136261;
  for (const ch of seed + ':' + id) hash = Math.imul(hash ^ ch.codePointAt(0), 16777619);
  return (hash >>> 0) % length;
}

export function compileImagePrompt({ release, document, world, purpose, scene = {}, cast, moduleSeed,
  referenceFacts = {}, backendCaps = {}, shotDirection }) {
  if (release && release.engineId !== ENGINE) fail('UNSUPPORTED_ENGINE', '不支持的编译器');
  document = validateRules(release?.document ?? document);
  if (typeof cast !== 'boolean' || typeof moduleSeed !== 'string' || !moduleSeed.length || moduleSeed.length > 512) {
    fail('SCENE_REQUIRED', '需要明确出镜状态与模块种子');
  }
  const { profile, override } = resolveProfile(document, world, purpose, backendCaps);
  const supported = new Set(backendCaps.features ?? []);
  if (backendCaps.negative === true) supported.add('negative');
  for (const feature of [...(release?.requiredFeatures ?? []), ...profile.requiredFeatures]) {
    if (!supported.has(feature)) fail('BACKEND_UNSUPPORTED', '缺少必需能力 ' + feature);
  }
  const merged = new Map();
  const apply = (list, layer) => list.forEach(m => merged.set(m.id, { m, layer }));
  apply(document.commonModules, 'common');
  apply(profile.modules, profile.id);
  if (override) apply(override.modules, profile.id + '/' + override.id);
  const warnings = new Set(), usedModuleIds = [], trace = [];
  const output = { positive: [], negative: [], director: [] };
  const phase = ['day','night','dawn','dusk'].includes(scene.timePhase) ? scene.timePhase : 'unknown';
  const hasFaceRef = cast && referenceFacts.hasFaceRef === true;
  const lookup = name => {
    if (name === 'timePhase') return phase;
    if (name === 'shotDirection') return shotDirection;
    if (name === 'reference.notes') return referenceFacts.notes;
    const [namespace, key] = name.split('.');
    return key ? scene[namespace]?.[key] : scene[namespace];
  };
  for (const { m, layer } of [...merged.values()].sort((a,b) => b.m.priority - a.m.priority)) {
    let reason, selected = null, prompt = m.prompt;
    if (!m.enabled || m.mode === 'disabled') reason = 'disabled';
    else if (m.scope !== 'all' && m.scope !== (cast ? 'character' : 'landscape')) reason = 'scope';
    else if ((m.when?.timePhase && !m.when.timePhase.includes(phase)) ||
        (m.when?.hasFaceRef !== undefined && m.when.hasFaceRef !== hasFaceRef)) reason = 'condition';
    if (!reason && m.mode === 'random') {
      selected = choice(moduleSeed, m.id, m.candidates.length);
      prompt = m.candidates[selected];
    }
    if (!reason && m.mode === 'scene') prompt = prompt.replace(VARIABLE_PATTERN, (_full, name) => {
      const value = lookup(name);
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (REQUIRED.has(name)) fail('SCENE_REQUIRED', m.id + ' 缺少场景变量 ' + name);
      warnings.add('缺少可选场景变量 ' + name + '，已留空');
      return '';
    });
    if (!reason && !prompt.trim()) reason = 'empty';
    if (!reason) {
      output[m.channel].push(prompt.trim());
      usedModuleIds.push(m.id);
    }
    trace.push({ id: m.id, layer, channel: m.channel, used: !reason, reason: reason ?? null, selected });
  }
  if (!output.positive.length) fail('EMPTY_PROMPT', '当前场景没有可用的正向提示词');
  if (backendCaps.negative !== true && output.negative.length) warnings.add('后端负向能力未确认或不可用');
  return { positive: output.positive.join('\n\n'), negative: output.negative.join('\n\n'),
    directorBrief: output.director.join('\n\n'), usedModuleIds, trace, warnings: [...warnings],
    negativeAction: backendCaps.negative !== true ? 'unsupported' : output.negative.length ? 'replace' : 'clear',
    referencePolicy: profile.referencePolicy, revision: release?.revision ?? null,
    source: release ? 'center' : 'draft', engineId: ENGINE };
}
