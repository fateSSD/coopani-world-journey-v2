/**
 * 旅途模块化生图提示词运行时引擎。
 *
 * 原作者：frost77r（整合自 `journey-prompt-editor` 1.3.4，改写为 TypeScript 单源模块）。
 * 结合四分类图鉴视觉锚点（`libraryHint`）与人物脸部参考隔离，同时保留零私人角色私设的 20 项通用默认模块。
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PROMPT_MODULES_AUTHOR = 'frost77r';
export const MODULE_FILE = 'prompt-modules.json';
export const MODULE_DRAFT_FILE = 'prompt-module-draft.json';
export const MODULE_PREV_FILE = 'prompt-modules.previous.json';
export const MODULE_TEMPLATE_FILE = 'module-templates.json';

export const CATEGORIES = ['identity', 'variation', 'presentation', 'quality'] as const;
export type PromptModuleCategory = (typeof CATEGORIES)[number];

export const MODES = ['fixed', 'scene', 'random', 'disabled'] as const;
export type PromptModuleMode = (typeof MODES)[number];

export const LEGACY_FIELDS = ['imageStyle', 'imageCast', 'imageStyleCast'] as const;

export const SCOPES = ['all', 'character', 'landscape'] as const;
export type PromptModuleScope = (typeof SCOPES)[number];

export type PromptModuleStrategy = 'modules' | 'combined';

export const SCENE_KEYS = [
  'city', 'place', 'weather', 'season', 'activity', 'mood', 'date', 'time', 'subject', 'outfit',
] as const;
export type ModuleSceneKey = (typeof SCENE_KEYS)[number];

export const SCENE_FALLBACKS: Readonly<Record<ModuleSceneKey, string>> = Object.freeze({
  city: 'the destination',
  place: 'the current location',
  weather: 'natural local weather',
  season: 'the current season',
  activity: 'quietly exploring the surroundings',
  mood: 'relaxed travel atmosphere',
  date: 'today',
  time: 'daytime',
  subject: 'ground',
  outfit: 'comfortable travel clothing suited to the local weather and activity',
});

export interface PromptModuleItem {
  id: string;
  name: string;
  category: PromptModuleCategory;
  scope: PromptModuleScope;
  mode: PromptModuleMode;
  priority: number;
  enabled: boolean;
  prompt: string;
  candidates: string[];
}

export interface PromptModuleDocument {
  version: 1;
  enabled: boolean;
  model: string;
  strategy: PromptModuleStrategy;
  modules: PromptModuleItem[];
}

export type ModuleSceneContext = Partial<Record<ModuleSceneKey, string>>;

export interface CompileModulesOptions {
  cast?: boolean;
  facialReference?: boolean;
  seed?: string;
  legacy?: Partial<Record<'imageStyle' | 'imageCast' | 'imageStyleCast', string>>;
  libraryHint?: string;
}

export interface CompileModulesResult {
  prompt: string;
  used: string[];
}

export type ModuleCapture = {
  mode: 'preview' | 'test';
  document: PromptModuleDocument;
  cast: boolean;
  expectedPrompt?: string;
  expectedModel?: string;
  expectedCaptureKey?: string;
};

const DEFAULT_MODULE_TUPLES: readonly [
  id: string,
  name: string,
  category: PromptModuleCategory,
  mode: PromptModuleMode,
  scope: PromptModuleScope,
  priority: number,
  prompt: string,
][] = [
  [
    'identityCore', '角色身份与五官', 'identity', 'fixed', 'character', 0,
    'Keep the traveling companion character\'s core facial identity, facial proportions, eye shape, iris color, and recognizable features consistent across shots, while letting expression, blush, and gaze vary naturally with the moment.',
  ],
  [
    'anatomyCore', '体型与特征结构', 'identity', 'fixed', 'character', 0,
    'Maintain coherent body proportions, natural joints, and believable five-fingered hands. If the character has signature non-human traits (such as animal ears, horns, wings, or a tail), keep their attachment points, symmetry, and color pattern anatomically consistent whenever visible from the camera angle, without extra or duplicated appendages.',
  ],
  [
    'characterRenderStyle', '人物绘画风格', 'identity', 'fixed', 'character', 0,
    'Render the main character—including face, skin, hair, body, clothing, footwear, and carried items—in one cohesive 2D anime illustration style with clean colored linework, expressive eyes, layered cel shading, and controlled highlights. Avoid turning the character or their garments into photorealistic cosplay or 3D doll rendering.',
  ],
  [
    'hairColorSetting', '发色', 'variation', 'fixed', 'character', 0,
    'Preserve the character\'s signature hair color and tonal transitions consistently under changing environmental light.',
  ],
  [
    'hairStylingSetting', '发型', 'variation', 'scene', 'character', 0,
    'Keep the character\'s recognizable front bangs or signature hair silhouette consistent, while letting the rest of the hair move naturally with breeze and motion or take varied scene-suited styling (loose, tied up, braided, or half-up) for "{{place}}", "{{weather}}", and "{{activity}}".',
  ],
  [
    'accessorySetting', '装饰与配饰', 'variation', 'scene', 'character', 0,
    'Use optional, tasteful accessories or travel items when they suit "{{activity}}" and the outfit, varying or omitting them naturally across shots rather than repeating the exact same piece every time.',
  ],
  [
    'outfitSetting', '服装', 'variation', 'scene', 'character', 0,
    'Dress the character according to "{{outfit}}" (suited to "{{place}}", "{{activity}}", and real "{{weather}}" temperatures in "{{city}}"). Follow "{{outfit}}" and any explicit clothing details in "Visual reference notes:" ("穿着：...") or "Shot direction:" consistently without randomly switching to an unrelated outfit across shots.',
  ],
  [
    'sceneSetting', '场景', 'variation', 'scene', 'all', 0,
    'Photograph {{place}} in {{city}} on {{date}}, at {{time}} ({{weather}}). Let regional architecture, street layout, terrain, vegetation, and everyday local details make the location visually recognizable. Avoid invented entrance arches, prominent plaques bearing the place name, captions, or overlaid labels; keep ordinary street signage incidental.',
  ],
  [
    'subjectFocusSetting', '拍摄题材重点', 'presentation', 'scene', 'all', 0,
    'Adapt framing to shot subject "{{subject}}": for "ground" or "street", showcase recognizable scenery, streetscapes, and local life; for "food", make authentic local food, drinks, or street snacks a clear visual anchor—whether held in hand while strolling, bought at a stall, or enjoyed at a seat; for "sky", tilt upward so sky, clouds, sunset, or stars lead the frame; for "festival", highlight seasonal decorations and lively local atmosphere; for "detail", use a closer shot centered on tactile travel objects and small moments.',
  ],
  [
    'actionSetting', '动作', 'variation', 'scene', 'character', 0,
    'Let the character freely choose body posture, gesture, and movement according to their mood, "{{place}}", and context "{{activity}}", varying poses naturally across shots without repeating a static standing stance. Whether mid-motion, interacting with the surroundings, or posing naturally for a travel photo, keep balance, joints, and hand grips physically believable.',
  ],
  [
    'expressionSetting', '表情', 'variation', 'scene', 'character', 0,
    'Allow a full emotional range—let the character freely express whatever genuine feeling, mood, and gaze direction fit the moment and context "{{activity}}", whether looking toward the camera or engaging with the scene, rather than defaulting to the same neutral smile or distant side glance.',
  ],
  [
    'moodSetting', '情绪氛围', 'variation', 'scene', 'all', 0,
    'Convey the authentic atmosphere of {{place}} at {{time}} under {{weather}} through believable environmental details true to that specific indoor or outdoor setting, without forcing generic street or foliage elements where they do not belong.',
  ],
  [
    'storyMomentSetting', '故事瞬间', 'variation', 'scene', 'all', 0,
    'Capture a vivid, personal travel moment grounded in {{place}} (context: "{{activity}}"), letting the mood and storytelling feel authentic to the trip rather than a repetitive template shot.',
  ],
  [
    'cameraCompositionSetting', '镜头及构图', 'presentation', 'scene', 'all', 0,
    'Choose any camera angle, distance, focal length, and depth of field that best serves the moment—freely ranging across close-ups, handheld or selfie angles, medium shots, candid off-center framing, low or high viewpoints, over-the-shoulder views, and wide environmental compositions. Use natural background blur when focusing on close moments, and keep scenery clear when showcasing the location.',
  ],
  [
    'lightingSetting', '光照', 'presentation', 'scene', 'all', 0,
    'Use believable natural or practical light for {{time}} and {{weather}}, with balanced exposure, authentic colors, and consistent shadow direction.',
  ],
  [
    'backgroundStyleSetting', '背景画风', 'presentation', 'fixed', 'all', 0,
    'Render the surroundings—architecture, streets, landscapes, furniture, tableware, food, vegetation, water, and sky—as authentic photorealistic travel photography with genuine material textures. Incidental background people remain realistic and photographic.',
  ],
  [
    'visibilitySetting', '人物可见与遮挡', 'presentation', 'scene', 'character', -4,
    'Let framing, furniture, and perspective naturally determine which parts of the character are visible without forcing full-body shots. Keep garments and any character-specific features physically coherent with body orientation, gravity, and solid obstacles—never emerging from the wrong side of the body and never passing through solid chair backs, railings, tables, walls, or fabric.',
  ],
  [
    'integrationSetting', '人物与背景融合', 'presentation', 'fixed', 'character', -5,
    'Place the 2D illustrated character into the real photograph with matching perspective, human scale, light direction, color temperature, bounce light, and grounded contact shadows where shoes, clothes, or hands meet real surfaces. Avoid white sticker outlines, and never add unrequested extra anime characters or invented companion bodies.',
  ],
  [
    'qualityGuard', '通用质量约束', 'quality', 'fixed', 'all', 0,
    'Keep structures, proportions, physical contact, and material boundaries coherent with strict depth ordering. Avoid duplicated structures, unintended intersections, watermarks, borders, or garbled text.',
  ],
  [
    'directorPriority', '镜头导演指令衔接', 'quality', 'fixed', 'all', -10,
    'When a "Shot direction:" note appears below, treat its specific action, posture, expression, gaze, attire, food or props, and framing as the primary direction for this shot, overriding generic scene defaults above while strictly preserving all fixed art-style and identity rules.',
  ],
];

export function createDefaultModulesList(): PromptModuleItem[] {
  return DEFAULT_MODULE_TUPLES.map(([id, name, category, mode, scope, priority, prompt]) => ({
    id,
    name,
    category,
    mode,
    scope,
    prompt,
    candidates: [],
    priority,
    enabled: true,
  }));
}

export function defaultDocument(): PromptModuleDocument {
  return {
    version: 1,
    enabled: false,
    model: '',
    strategy: 'modules',
    modules: createDefaultModulesList(),
  };
}

export function migrateLegacy(
  fields: Partial<Record<'imageStyle' | 'imageCast' | 'imageStyleCast', string>>,
): PromptModuleDocument {
  const base = defaultDocument();
  const useCastStyle = Boolean(fields.imageStyleCast?.trim());
  const legacyDefs: Array<[
    'imageStyle' | 'imageCast' | 'imageStyleCast',
    string,
    PromptModuleScope,
  ]> = [
    ['imageStyle', '原默认画风', useCastStyle ? 'landscape' : 'all'],
    ['imageCast', '原出镜角色描述', 'character'],
    ['imageStyleCast', '原出镜专属画风', 'character'],
  ];
  const modules: PromptModuleItem[] = legacyDefs.map(([id, name, scope]) => ({
    id,
    name,
    scope,
    category: id === 'imageCast' ? 'identity' : 'presentation',
    mode: 'fixed',
    enabled: true,
    prompt: fields[id] ?? '',
    priority: 0,
    candidates: [],
  }));
  return {
    ...base,
    modules: [...modules, ...base.modules.map((module) => ({ ...module, enabled: false }))],
  };
}

function assertString(value: unknown, max = 24000): string {
  if (typeof value !== 'string' || value.length > max) {
    throw new Error('提示词配置的文本格式或长度无效');
  }
  return value;
}

export function validateDocument(value: unknown): PromptModuleDocument {
  const obj = value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
  if (
    !obj
    || obj.version !== 1
    || typeof obj.enabled !== 'boolean'
    || !Array.isArray(obj.modules)
    || obj.modules.length > 256
  ) {
    throw new Error('需要版本 1 的模块配置，最多可保存 256 项');
  }
  const ids = new Set<string>();
  const modules: PromptModuleItem[] = obj.modules.map((raw) => {
    const entry = raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
    const id = assertString(entry.id, 64).trim();
    const name = assertString(entry.name, 100).trim();
    if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(id) || ids.has(id) || !name) {
      throw new Error('名称不能为空，字段标识须唯一并以英文字母开头');
    }
    ids.add(id);
    if (
      !CATEGORIES.includes(entry.category as PromptModuleCategory)
      || !MODES.includes(entry.mode as PromptModuleMode)
      || !SCOPES.includes(entry.scope as PromptModuleScope)
      || !Number.isSafeInteger(entry.priority)
      || Math.abs(entry.priority as number) > 9999
      || typeof entry.enabled !== 'boolean'
      || !Array.isArray(entry.candidates)
      || entry.candidates.length > 60
    ) {
      throw new Error(`「${name}」的分类、模式、范围、优先级或候选配置无效`);
    }
    const candidates = entry.candidates
      .map((item) => assertString(item))
      .filter((item) => item.trim());
    if (entry.enabled && entry.mode === 'random' && !candidates.length) {
      throw new Error(`「${name}」至少需要一个候选`);
    }
    const prompt = assertString(entry.prompt);
    if (entry.enabled && entry.mode === 'scene') {
      for (const match of prompt.matchAll(/\{\{\s*(\w+)\s*\}\}/g)) {
        if (!SCENE_KEYS.includes(match[1] as ModuleSceneKey)) {
          throw new Error(`「${name}」使用了未知场景变量 ${match[1]}`);
        }
      }
    }
    return {
      id,
      name,
      category: entry.category as PromptModuleCategory,
      scope: entry.scope as PromptModuleScope,
      mode: entry.mode as PromptModuleMode,
      priority: entry.priority as number,
      enabled: entry.enabled as boolean,
      prompt,
      candidates,
    };
  });
  if (JSON.stringify(modules).length > 380000) {
    throw new Error('模块配置过大');
  }
  const strategy = obj.strategy === undefined ? 'modules' : obj.strategy;
  if (strategy !== 'modules' && strategy !== 'combined') {
    throw new Error('提示词组合模式无效');
  }
  return {
    version: 1,
    enabled: obj.enabled,
    model: assertString(obj.model ?? '', 180).trim(),
    strategy,
    modules,
  };
}

function candidateIndex(seed: string, id: string, count: number): number {
  let hash = 2166136261;
  for (const char of `${seed}:${id}`) {
    hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
  }
  return (hash >>> 0) % count;
}

export function moduleRevision(document: PromptModuleDocument | null): string | null {
  return document === null
    ? null
    : createHash('sha256').update(JSON.stringify(document)).digest('hex');
}

export function compileModules(
  document: PromptModuleDocument,
  scene: ModuleSceneContext,
  opts: CompileModulesOptions = {},
): CompileModulesResult {
  const { cast = false, facialReference = false, seed = '', legacy = {}, libraryHint = '' } = opts;
  const scope: PromptModuleScope = cast ? 'character' : 'landscape';
  const modules = document.modules
    .filter((module) => (
      module.enabled
      && module.mode !== 'disabled'
      && (module.scope === 'all' || module.scope === scope)
      && !(document.strategy === 'combined' && (LEGACY_FIELDS as readonly string[]).includes(module.id))
    ))
    .sort((a, b) => b.priority - a.priority);

  const used: string[] = [];
  const parts: string[] = [];
  if (document.strategy === 'combined') {
    const styleKey = cast && legacy.imageStyleCast?.trim() ? 'imageStyleCast' : 'imageStyle';
    for (const field of cast ? ([styleKey, 'imageCast'] as const) : ([styleKey] as const)) {
      const text = legacy[field]?.trim();
      if (!text || text.toLowerCase() === 'none') continue;
      parts.push(text);
      used.push(field);
    }
  }

  for (const module of modules) {
    let prompt = module.prompt;
    if (module.mode === 'scene') {
      prompt = prompt.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => {
        const raw = scene?.[key as ModuleSceneKey];
        const val = typeof raw === 'string' ? raw.trim() : '';
        return val || SCENE_FALLBACKS[key as ModuleSceneKey] || 'natural setting';
      });
    }
    if (module.mode === 'random') {
      prompt = module.candidates[candidateIndex(seed, module.id, module.candidates.length)] ?? '';
    }
    if (!prompt.trim()) continue;
    parts.push(prompt.trim());
    used.push(module.id);
  }

  if (!parts.length) return { prompt: '', used };

  const context = SCENE_KEYS
    .map((key) => {
      const raw = scene?.[key];
      const val = typeof raw === 'string' ? raw.trim() : '';
      return [key, val] as const;
    })
    .filter(([, val]) => Boolean(val))
    .map(([key, val]) => `${key}: ${val}`);
  if (context.length) {
    parts.unshift(`Current travel scene: ${context.join(' | ')}.`);
  }

  const trimmedHint = String(libraryHint || '').trim();
  if (trimmedHint) {
    parts.push(`Visual reference notes: ${trimmedHint}`);
  }

  parts.push(cast
    ? 'The main character appears in the scene.'
    : 'Frame the location without the main character or any featured subject. Incidental people may remain in the background.');
  if (cast && facialReference) {
    parts.push(
      "Use the facial reference solely for the main character's facial identity, facial proportions, eye design, and facial illustration style. Choose hairstyle arrangement, accessories, expression, pose, activity, camera, and composition from the current scene, and keep clothing faithful to the specified outfit or \"穿着：...\" note.",
    );
  }
  return { prompt: parts.join('\n\n'), used };
}

export function resolveModuleDocument(dataDir: string, model: string): PromptModuleDocument | null {
  try {
    const document = validateDocument(JSON.parse(readFileSync(
      join(dataDir, 'journey-prompt-editor', MODULE_FILE),
      'utf8',
    )));
    return document.enabled && (!document.model || document.model.toLowerCase() === model.toLowerCase())
      ? document
      : null;
  } catch {
    return null;
  }
}
