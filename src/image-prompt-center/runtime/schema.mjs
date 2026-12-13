export const PROTOCOL = 'coopanion.image-prompts';
export const ENGINE = 'ipc-template/1';
export const MAX_BYTES = 2 * 1024 * 1024;
export const TARGETS = { life: ['photo'], journey: ['photo', 'cover'] };
export const VARIABLES = ['city','place','weather','season','activity','mood','date','time','subject','outfit','timePhase',
  'shotDirection','reference.notes','life.room','life.decor','cover.month','cover.title','cover.summary'];
export const FEATURES = ['negative','reference.character','reference.outfit','reference.scene','reference.props'];
export const VARIABLE_PATTERN = /\{\{\s*([^{}]*?)\s*\}\}/g;
export const REVISION_PATTERN = /^rel_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

export function fail(code, message) {
  throw Object.assign(new Error(message), { code });
}

const enumeration = (...values) => ({ enum: values });
const str = (maxLength, minLength = 0) => ({ type: 'string', minLength, maxLength });
const id = { ...str(64, 1), pattern: '^[A-Za-z][A-Za-z0-9_-]*$' };
const int = (minimum, maximum) => ({ type: 'integer', minimum, maximum });
const bool = { type: 'boolean' };
const list = (items, maxItems, minItems = 0) => ({ type: 'array', items, maxItems, minItems });
const obj = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const conditions = obj({
  timePhase: list(enumeration('day','night','dawn','dusk','unknown'), 5, 1),
  hasFaceRef: bool,
}, []);
export const moduleSchema = obj({
  id, name: str(100, 1),
  category: enumeration('identity','variation','presentation','quality'),
  channel: enumeration('positive','negative','director'),
  scope: enumeration('all','character','landscape'), mode: enumeration('fixed','scene','random','disabled'),
  enabled: bool, priority: int(-10000, 10000), when: conditions,
  prompt: str(24000), candidates: list(str(24000, 1), 60),
}, ['id','name','category','channel','scope','mode','enabled','priority','prompt','candidates']);
const modelOverride = obj({
  id, priority: int(-10000, 10000),
  match: obj({ model: str(180, 1), protocol: str(96, 1), preset: str(180, 1) }, []),
  modules: list(moduleSchema, 256),
});
const profileSchema = obj({
  id, target: obj({ world: enumeration('life','journey'), purpose: enumeration('photo','cover') }),
  modules: list(moduleSchema, 256), modelOverrides: list(modelOverride, 32),
  referencePolicy: obj({ character: enumeration('face-only','full','none'), outfit: enumeration('auto','none'),
    scene: enumeration('auto','none'), props: enumeration('auto','none'), maxImages: int(0, 64) }),
  requiredFeatures: list(enumeration(...FEATURES), FEATURES.length),
});
export const documentSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  ...obj({ schemaVersion: enumeration(2), commonModules: list(moduleSchema, 256), profiles: list(profileSchema, 16, 1) }),
};
function check(spec, value, path) {
  const invalid = () => fail('INVALID_RULE', path + ' 格式无效');
  if (spec.enum) { if (!spec.enum.includes(value)) invalid(); return; }
  if (spec.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(spec.properties, key)) fail('INVALID_RULE', path + '.' + key + ' 是未知字段');
      check(spec.properties[key], value[key], path + '.' + key);
    }
    for (const key of spec.required) if (!Object.hasOwn(value, key)) fail('INVALID_RULE', path + '.' + key + ' 必填');
  } else if (spec.type === 'array') {
    if (!Array.isArray(value) || value.length < spec.minItems || value.length > spec.maxItems) invalid();
    value.forEach((item, i) => check(spec.items, item, path + '[' + i + ']'));
  } else if (spec.type === 'string') {
    if (typeof value !== 'string' || value.length < spec.minLength || value.length > spec.maxLength ||
      (spec.minLength && !value.trim()) || (spec.pattern && !new RegExp(spec.pattern).test(value))) invalid();
  } else if (spec.type === 'integer') {
    if (!Number.isSafeInteger(value) || value < spec.minimum || value > spec.maximum) invalid();
  } else if (typeof value !== spec.type) invalid();
}

function unique(items, key, label) {
  if (new Set(items.map(key)).size !== items.length) fail('INVALID_RULE', label + ' 重复');
}

export function validateRules(value) {
  if (value?.schemaVersion !== 2) fail('UNSUPPORTED_SCHEMA', '需要规则版本 2');
  if (Buffer.byteLength(JSON.stringify(value)) > MAX_BYTES) fail('INVALID_RULE', '规则超过 2 MiB');
  check(documentSchema, value, '规则');
  let count = 0;
  const modules = (items, target) => {
    count += items.length;
    unique(items, m => m.id, '模块标识');
    for (const m of items) {
      if (m.mode === 'random' && !m.candidates.length) fail('INVALID_RULE', m.id + ' 至少需要一个随机候选');
      if (m.mode !== 'scene') continue;
      for (const [, token] of m.prompt.matchAll(VARIABLE_PATTERN)) {
        if (!VARIABLES.includes(token) ||
            (token.startsWith('life.') && target?.world !== 'life') ||
            (token.startsWith('cover.') && target?.purpose !== 'cover')) {
          fail('INVALID_RULE', m.id + ' 使用了该范围不支持的变量 ' + token);
        }
      }
      if (m.prompt.replace(VARIABLE_PATTERN, '').match(/\{\{|\}\}/)) fail('INVALID_RULE', m.id + ' 变量括号不完整');
    }
  };
  unique(value.profiles, p => p.id, '规则组标识');
  unique(value.profiles, p => p.target.world + ':' + p.target.purpose, 'World 与用途');
  modules(value.commonModules);
  for (const p of value.profiles) {
    if (!TARGETS[p.target.world].includes(p.target.purpose)) fail('INVALID_RULE', '该 World 不支持此用途');
    modules(p.modules, p.target);
    unique(p.modelOverrides, x => x.id, '模型覆盖标识');
    unique(p.requiredFeatures, x => x, '必需能力');
    for (const x of p.modelOverrides) {
      if (!Object.keys(x.match).length || Object.values(x.match).some(v => v !== v.trim())) {
        fail('INVALID_RULE', x.id + ' 需要精确且无首尾空白的匹配条件');
      }
      modules(x.modules, p.target);
    }
  }
  if (count > 2048) fail('INVALID_RULE', '总模块数超过 2048');
  return structuredClone(value);
}
