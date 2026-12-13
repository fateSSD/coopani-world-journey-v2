/**
 * 生图提示词中心 IPC/1 —— World 侧消费者适配器。
 *
 * 职责边界（见交接包 P1/P2/P6）：
 * - **只读**中心发布目录 `journey-prompt-editor/v2`，绝不写正式规则、草稿、历史或指针；
 * - 一次任务只读一次指针，校验协议、revision、原始字节 sha256、engine 与所需能力；
 * - 校验失败时只回退到本 World 自己的 LKG（`<world>-prompt-center-cache/v2/last-good.json`），
 *   没有 LKG 就在调用收费模型之前失败，绝不静默切回旧本地提示词；
 * - 编译只调用共同纯运行时 `runtime/compile.mjs`，不联网、不持密钥、不读写世界存档。
 *
 * builtin 是升级默认值：完全不读中心，行为与旧版逐字一致。
 *
 * ## 为什么这份代码在两个扩展里各有一份（有意重复，别去合并）
 *
 * `coopani-world-life` 与 `coopani-world-journey` 是**两个独立发布、独立安装**的包，
 * 宿主按包名与版本各自加载，它们之间没有可以共享的模块解析路径 ——
 * 想共用就得引第三方依赖或者软链，两者都会让「只装其中一个」的人起不来。
 *
 * 所以 `src/image-prompt-center/` 与 `runtime/*.mjs` 在两个仓里是**同一份字节**：
 * 协议要求「同一份可独立分发的运行时」，这里就是那个「独立分发」。
 *
 * **改动规则**：动这个目录必须两个仓同步改，改完 `diff -r` 必须为空。
 * 唯一的差异允许出现在调用方（world.ts / world-photo.ts），不在这个目录里。
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileImagePrompt, resolveProfile } from './runtime/compile.mjs';
import { readPublished } from './runtime/store.mjs';
import { ENGINE, FEATURES, PROTOCOL, TARGETS, VARIABLES, validateRules } from './runtime/schema.mjs';

export type ImagePromptSource = 'builtin' | 'center';
export type ImagePromptWorld = 'life' | 'journey';
export type CenterStatus = 'builtin' | 'current' | 'cached' | 'blocked';
export type CenterSource = 'center' | 'cached';

export type CenterLoadedSnapshot =
  | { ok: true; release: any; releaseHash: string; source: CenterSource; cached: boolean; error?: { code: string; message: string } }
  | CenterFailure;

export interface CenterBackendCaps {
  protocol?: string;
  preset?: string;
  model?: string;
  negative?: boolean;
  features?: string[];
  maxRefs?: number;
  [key: string]: unknown;
}

export interface CenterReferencePolicy {
  character: 'face-only' | 'full' | 'none';
  outfit: 'auto' | 'none';
  scene: 'auto' | 'none';
  props: 'auto' | 'none';
  maxImages: number;
}

export interface CenterScene {
  city?: string;
  place?: string;
  weather?: string;
  season?: string;
  activity?: string;
  mood?: string;
  date?: string;
  time?: string;
  subject?: string;
  outfit?: string;
  timePhase?: 'day' | 'night' | 'dawn' | 'dusk' | 'unknown';
  life?: { room?: string; decor?: string };
  cover?: { month?: string; title?: string; summary?: string };
  [key: string]: unknown;
}

export interface CenterCompileInput {
  purpose?: 'photo' | 'cover';
  scene: CenterScene;
  cast: boolean;
  moduleSeed: string;
  referenceFacts?: { notes?: string; hasFaceRef?: boolean; ids?: string[]; hashes?: string[] };
  backendCaps?: CenterBackendCaps;
  shotDirection?: string;
}

export interface CenterCompileResult {
  ok: true;
  positive: string;
  negative: string;
  negativeAction: 'replace' | 'clear' | 'unsupported';
  directorBrief: string;
  usedModuleIds: string[];
  trace: unknown[];
  warnings: string[];
  referencePolicy: CenterReferencePolicy;
  revision: string | null;
  releaseHash: string;
  engineId: string;
  source: CenterSource;
  cached: boolean;
}

export interface CenterFailure {
  ok: false;
  code: string;
  message: string;
  cached: boolean;
}

export class ImagePromptCenterError extends Error {
  code: string;
  details?: Record<string, unknown>;
  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ImagePromptCenterError';
    this.code = code;
    if (details) this.details = details;
  }
}

const CACHE_VERSION = 1;
const SLEEP_WAIT_BUF = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms: number): void {
  try {
    Atomics.wait(SLEEP_WAIT_BUF, 0, 0, ms);
  } catch {
    // ignore in restricted environments
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

export class ImagePromptCenter {
  readonly dataDir: string;
  readonly world: ImagePromptWorld;
  readonly worldVersion: string;
  private readonly log?: { warn(msg: string): void; info?(msg: string): void };

  constructor(opts: {
    dataDir: string;
    world: ImagePromptWorld;
    worldVersion: string;
    log?: { warn(msg: string): void; info?(msg: string): void };
  }) {
    this.dataDir = opts.dataDir;
    this.world = opts.world;
    this.worldVersion = opts.worldVersion;
    this.log = opts.log;
  }

  /** 中心发布根目录：与中心、另一款 World 共用同一部署 dataDir。 */
  root(): string {
    return join(this.dataDir, 'journey-prompt-editor', 'v2');
  }

  /** 本 World 自己的 LKG 缓存（不是规则权威源）。 */
  cacheFile(): string {
    return join(this.dataDir, `${this.world}-prompt-center-cache`, 'v2', 'last-good.json');
  }

  /** 读取并校验当前发布包（含 Windows 指针替换瞬间短暂重试）。失败抛 `ImagePromptCenterError`。 */
  readCenter(): { release: any; releaseHash: string } {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const got = readPublished(this.root());
        if (!got) {
          if (attempt < maxAttempts && existsSync(join(this.root(), 'published'))) {
            sleepSync(20);
            continue;
          }
          throw new ImagePromptCenterError('NO_PUBLISHED_RULES', '中心还没有已发布的规则');
        }
        return { release: got.release, releaseHash: got.releaseHash };
      } catch (e) {
        if (e instanceof ImagePromptCenterError) throw e;
        const errCode = (e as { code?: unknown })?.code;
        const transient = errCode === 'ENOENT' || errCode === 'EPERM' || errCode === 'EBUSY';
        if (transient && attempt < maxAttempts) {
          sleepSync(20);
          continue;
        }
        const code = typeof errCode === 'string' ? String(errCode) : 'RELEASE_INVALID';
        throw new ImagePromptCenterError(code, (e as Error)?.message || '读取中心发布包失败');
      }
    }
    throw new ImagePromptCenterError('NO_PUBLISHED_RULES', '中心还没有已发布的规则');
  }

  readLastGood(): { release: any; releaseHash: string; savedAt?: string } | null {
    const file = this.cacheFile();
    if (!existsSync(file)) return null;
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      if (!isObject(raw) || raw.protocol !== PROTOCOL || raw.protocolVersion !== 1) return null;
      if (raw.engineId !== ENGINE || !isObject(raw.release)) return null;
      const release = raw.release as Record<string, unknown>;
      if (release.protocol !== PROTOCOL || release.protocolVersion !== 1 || release.engineId !== ENGINE) return null;
      const releaseHash = String(raw.releaseHash || '');
      if (!/^[a-f0-9]{64}$/.test(releaseHash)) return null;
      const document = validateRules(release.document);
      return {
        release: { ...release, document },
        releaseHash,
        savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : undefined,
      };
    } catch {
      return null;
    }
  }

  /** 把一次完整校验且 profile 已成功解析的发布包记为 LKG。 */
  remember(release: any, releaseHash: string): void {
    try {
      const file = this.cacheFile();
      mkdirSync(join(file, '..'), { recursive: true });
      const payload = {
        v: CACHE_VERSION,
        protocol: PROTOCOL,
        protocolVersion: 1,
        revision: String(release?.revision ?? ''),
        engineId: ENGINE,
        releaseHash,
        savedAt: new Date().toISOString(),
        release,
      };
      const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
      writeFileSync(tmp, JSON.stringify(payload), 'utf8');
      renameSync(tmp, file);
    } catch (e) {
      this.log?.warn(`提示词中心：LKG 缓存写入失败（${(e as Error)?.message ?? e}）`);
    }
  }

  clearCache(): void {
    try { rmSync(this.cacheFile(), { force: true }); } catch { /* ignore */ }
  }

  /**
   * 校验已解析 release 是否满足当前 World profile 与后端所需能力（P6 门禁）。
   */
  private assertReleaseApplicable(release: any, backendCaps: CenterBackendCaps, purpose: 'photo' | 'cover' = 'photo'): void {
    const { profile } = resolveProfile(release.document, this.world, purpose, backendCaps);
    const reqs = [
      ...(Array.isArray(release.requiredFeatures) ? release.requiredFeatures : []),
      ...(Array.isArray(profile.requiredFeatures) ? profile.requiredFeatures : []),
    ];
    const have = new Set(Array.isArray(backendCaps.features) ? backendCaps.features : []);
    if (backendCaps.negative === true) have.add('negative');
    for (const req of reqs) {
      if (!have.has(String(req))) {
        throw new ImagePromptCenterError('BACKEND_UNSUPPORTED', `当前生图后端不支持必需能力：${String(req)}`);
      }
    }
  }

  /**
   * 解析本次任务使用的发布包。
   * - builtin：直接返回 builtin，不读中心；
   * - center：先读中心，失败只用 LKG，并明确 `cached=true`；两者都没有则 blocked。
   */
  load(source: ImagePromptSource): CenterLoadedSnapshot {
    if (source !== 'center') {
      return { ok: false, code: 'BUILTIN', message: '当前来源是内置提示词', cached: false };
    }
    try {
      const got = this.readCenter();
      return { ok: true, ...got, source: 'center', cached: false };
    } catch (e) {
      const code = e instanceof ImagePromptCenterError ? e.code : 'RELEASE_INVALID';
      const message = (e as Error)?.message || '读取中心发布包失败';
      const last = this.readLastGood();
      if (last) {
        this.log?.warn(`提示词中心：当前发布不可用（${code}），改用上次验证成功的版本 ${String(last.release?.revision ?? '')}`);
        return { ok: true, ...last, source: 'cached', cached: true, error: { code, message } };
      }
      return { ok: false, code, message, cached: false };
    }
  }

  /**
   * 单任务锁定快照读盘：同一次预览/拍照先取 policy 再编译，严禁多次重读 `active.json` 混拼版本。
   * `allowBuiltinRead` 仅用于切换前只读预览，不触发 LKG 回退或写入。
   */
  loadSnapshot(source: ImagePromptSource, opts?: { allowBuiltinRead?: boolean }): CenterLoadedSnapshot {
    if (source === 'center') return this.load('center');
    if (!opts?.allowBuiltinRead) {
      return { ok: false, code: 'BUILTIN', message: '当前来源是内置提示词', cached: false };
    }
    try {
      const got = this.readCenter();
      return { ok: true, ...got, source: 'center', cached: false };
    } catch (e) {
      const code = e instanceof ImagePromptCenterError ? e.code : 'RELEASE_INVALID';
      const message = (e as Error)?.message || '读取中心发布包失败';
      return { ok: false, code, message, cached: false };
    }
  }

  status(source: ImagePromptSource, opts?: { backendCaps?: CenterBackendCaps; purpose?: 'photo' | 'cover' }): {
    status: CenterStatus;
    activeRevision: string | null;
    lastGoodRevision: string | null;
    error?: { code: string; message: string };
  } {
    const lastGood = this.readLastGood();
    const lastGoodRevision = lastGood?.release?.revision ?? null;
    if (source !== 'center') {
      return { status: 'builtin', activeRevision: null, lastGoodRevision };
    }
    try {
      const got = this.readCenter();
      if (opts?.backendCaps) {
        this.assertReleaseApplicable(got.release, opts.backendCaps, opts.purpose ?? 'photo');
      }
      return { status: 'current', activeRevision: String(got.release?.revision ?? '') || null, lastGoodRevision };
    } catch (e) {
      const code = e instanceof ImagePromptCenterError
        ? e.code
        : typeof (e as { code?: unknown })?.code === 'string'
          ? String((e as { code?: string }).code)
          : 'RELEASE_INVALID';
      const message = (e as Error)?.message || '读取中心发布包失败';
      return {
        status: lastGoodRevision ? 'cached' : 'blocked',
        activeRevision: null,
        lastGoodRevision,
        error: { code, message },
      };
    }
  }

  /** 从已锁定快照解析参考策略，不二次读盘。 */
  resolveReferencePolicy(
    backendCaps: CenterBackendCaps,
    purpose: 'photo' | 'cover' = 'photo',
    preloadedSnapshot?: CenterLoadedSnapshot | null,
  ): CenterReferencePolicy | null {
    const loaded = preloadedSnapshot ?? this.load('center');
    if (!loaded.ok) return null;
    try {
      const { profile } = resolveProfile(loaded.release.document, this.world, purpose, backendCaps);
      return profile.referencePolicy as CenterReferencePolicy;
    } catch {
      return null;
    }
  }

  /** 从草稿 RuleDocument 解析参考策略（仅内存校验，不写盘）。 */
  resolveProfileFromDocument(
    document: unknown,
    backendCaps: CenterBackendCaps,
    purpose: 'photo' | 'cover' = 'photo',
  ): CenterReferencePolicy | null {
    try {
      const doc = validateRules(document);
      const { profile } = resolveProfile(doc, this.world, purpose, backendCaps);
      return profile.referencePolicy as CenterReferencePolicy;
    } catch {
      return null;
    }
  }

  compile(
    input: CenterCompileInput,
    source: ImagePromptSource,
    preloadedSnapshot?: CenterLoadedSnapshot | null,
  ): CenterCompileResult | CenterFailure {
    const loaded = preloadedSnapshot ?? this.load(source);
    if (!loaded.ok) return loaded;
    try {
      const result = compileImagePrompt({
        release: loaded.release,
        world: this.world,
        purpose: input.purpose ?? 'photo',
        scene: input.scene,
        cast: input.cast,
        moduleSeed: input.moduleSeed,
        referenceFacts: input.referenceFacts ?? {},
        backendCaps: input.backendCaps ?? {},
        shotDirection: input.shotDirection ?? '',
      });
      /* 只有最新有效发布包完整编译成功才更新 LKG；LKG 降级态绝不覆写原 savedAt。 */
      if (!loaded.cached) {
        this.remember(loaded.release, loaded.releaseHash);
      }
      const warnings = [...(Array.isArray(result.warnings) ? result.warnings : [])];
      if (loaded.cached && loaded.error) {
        warnings.unshift(
          `当前提示词中心发布不可用（${loaded.error.code}），已降级使用缓存版本 ${String(result.revision ?? '')}`,
        );
      }
      return {
        ok: true,
        positive: result.positive,
        negative: result.negative,
        negativeAction: result.negativeAction,
        directorBrief: result.directorBrief,
        usedModuleIds: result.usedModuleIds,
        trace: result.trace,
        warnings,
        referencePolicy: result.referencePolicy,
        revision: result.revision,
        releaseHash: loaded.releaseHash,
        engineId: result.engineId,
        source: loaded.source,
        cached: loaded.cached,
      };
    } catch (e) {
      const code = typeof (e as { code?: unknown })?.code === 'string' ? String((e as { code?: string }).code) : 'EMPTY_PROMPT';
      return { ok: false, code, message: (e as Error)?.message || '中心规则编译失败', cached: loaded.cached };
    }
  }

  /**
   * 只读预览：不结算游戏、不写相册、不调图片接口、不新增 LLM。
   * 支持草稿 `draftDocument`（`source='draft'`）、`builtin` 下切换前只读预览、`center` 态预览；
   * 首版 `testGenerate=false`，`previewToken` 恒为 null。
   */
  preview(
    input: CenterCompileInput & { draftDocument?: unknown },
    source: ImagePromptSource,
    extra?: {
      backendFingerprint?: string;
      sceneOrigin?: 'live' | 'recorded' | 'sample';
      referenceSummary?: string;
      protocolVersion?: unknown;
      snapshot?: CenterLoadedSnapshot | null;
    },
  ): Record<string, unknown> {
    if (extra?.protocolVersion !== undefined && extra.protocolVersion !== 1) {
      return {
        ok: false,
        error: { code: 'UNSUPPORTED_PROTOCOL', message: `不支持的协议版本：${String(extra.protocolVersion)}` },
      };
    }
    const purpose = (input.purpose ?? 'photo') as 'photo' | 'cover';
    const supported = TARGETS[this.world as keyof typeof TARGETS] as readonly string[] | undefined;
    if (!supported || !supported.includes(purpose)) {
      return {
        ok: false,
        error: { code: 'PROFILE_NOT_FOUND', message: `当前 World（${this.world}）不支持用途：${String(purpose)}` },
      };
    }

    if (input.draftDocument !== undefined) {
      try {
        const doc = validateRules(input.draftDocument);
        const draftHash = sha256(JSON.stringify(doc));
        const result = compileImagePrompt({
          document: doc,
          world: this.world,
          purpose,
          scene: input.scene,
          cast: input.cast,
          moduleSeed: input.moduleSeed,
          referenceFacts: input.referenceFacts ?? {},
          backendCaps: input.backendCaps ?? {},
          shotDirection: input.shotDirection ?? '',
        });
        const warnings = [...(Array.isArray(result.warnings) ? result.warnings : [])];
        if (source !== 'center') {
          warnings.unshift('当前来源仍为 builtin，本次为草稿内存预览（未落盘，不触发写入）。');
        }
        return {
          ok: true,
          positive: result.positive,
          negative: result.negative,
          negativeAction: result.negativeAction,
          directorBrief: result.directorBrief,
          usedModuleIds: result.usedModuleIds,
          referenceSummary: extra?.referenceSummary ?? '',
          referencePolicy: result.referencePolicy,
          backendFingerprint: extra?.backendFingerprint ?? '',
          sceneSnapshot: input.scene,
          sceneOrigin: extra?.sceneOrigin ?? 'live',
          source: 'draft',
          revision: null,
          releaseHash: null,
          draftHash,
          engineId: result.engineId,
          warnings,
          previewToken: null,
          expiresAt: null,
        };
      } catch (e) {
        const code = typeof (e as { code?: unknown })?.code === 'string' ? String((e as { code?: string }).code) : 'INVALID_RULE';
        return { ok: false, error: { code, message: (e as Error)?.message || '草稿规则编译失败', cached: false } };
      }
    }

    const loaded = extra?.snapshot ?? this.loadSnapshot(source, { allowBuiltinRead: true });
    if (!loaded.ok) {
      return { ok: false, error: { code: loaded.code, message: loaded.message, cached: loaded.cached } };
    }
    try {
      const result = compileImagePrompt({
        release: loaded.release,
        world: this.world,
        purpose,
        scene: input.scene,
        cast: input.cast,
        moduleSeed: input.moduleSeed,
        referenceFacts: input.referenceFacts ?? {},
        backendCaps: input.backendCaps ?? {},
        shotDirection: input.shotDirection ?? '',
      });
      if (source === 'center' && !loaded.cached) {
        this.remember(loaded.release, loaded.releaseHash);
      }
      const warnings = [...(Array.isArray(result.warnings) ? result.warnings : [])];
      if (source !== 'center') {
        warnings.unshift('当前来源仍为 builtin，本次仅为切换前的中心规则只读预览。');
      }
      if (loaded.cached && loaded.error) {
        warnings.unshift(
          `当前提示词中心发布不可用（${loaded.error.code}），已降级使用缓存版本 ${String(result.revision ?? '')}`,
        );
      }
      return {
        ok: true,
        positive: result.positive,
        negative: result.negative,
        negativeAction: result.negativeAction,
        directorBrief: result.directorBrief,
        usedModuleIds: result.usedModuleIds,
        referenceSummary: extra?.referenceSummary ?? '',
        referencePolicy: result.referencePolicy,
        backendFingerprint: extra?.backendFingerprint ?? '',
        sceneSnapshot: input.scene,
        sceneOrigin: extra?.sceneOrigin ?? 'live',
        source: loaded.source,
        revision: result.revision,
        releaseHash: loaded.releaseHash,
        engineId: result.engineId,
        warnings,
        previewToken: null,
        expiresAt: null,
      };
    } catch (e) {
      const code = typeof (e as { code?: unknown })?.code === 'string' ? String((e as { code?: string }).code) : 'EMPTY_PROMPT';
      return { ok: false, error: { code, message: (e as Error)?.message || '中心规则编译失败', cached: loaded.cached } };
    }
  }

  capabilities(opts: {
    mode: ImagePromptSource;
    backendCaps?: CenterBackendCaps;
    backendFingerprint?: string;
    coverage?: Record<string, string>;
    supportedPurposes?: Array<'photo' | 'cover'>;
    purpose?: 'photo' | 'cover';
  }): Record<string, unknown> {
    const st = this.status(opts.mode, {
      backendCaps: opts.backendCaps,
      purpose: opts.purpose ?? 'photo',
    });
    return {
      protocol: PROTOCOL,
      protocolVersions: [1],
      schemaVersions: [2],
      engineIds: [ENGINE],
      world: this.world,
      worldVersion: this.worldVersion,
      mode: opts.mode,
      status: st.status,
      activeRevision: st.activeRevision,
      lastGoodRevision: st.lastGoodRevision,
      ...(st.error ? { error: st.error } : {}),
      supportedPurposes: opts.supportedPurposes ?? TARGETS[this.world as keyof typeof TARGETS],
      supportedVariables: VARIABLES,
      supportedFeatures: FEATURES,
      backendCaps: opts.backendCaps ?? {},
      backendFingerprint: opts.backendFingerprint ?? '',
      rpc: { preview: true, exportLegacy: true, testGenerate: false },
      coverage: opts.coverage ?? {},
    };
  }

  /** 迁移导出只回提示词相关白名单，由 World 侧组装；这里统一加上版本头。 */
  exportLegacy(payload: Record<string, unknown>): Record<string, unknown> {
    const fields = isObject(payload?.fields) ? payload.fields : {};
    const sourceHash = sha256(JSON.stringify({ world: this.world, fields, modules: payload?.modules ?? null, profiles: payload?.profiles ?? null }));
    return {
      version: 2,
      world: this.world,
      worldVersion: this.worldVersion,
      sourceHash,
      warnings: [],
      ...payload,
      fields,
    };
  }
}

/** 把协议错误码转成给模型/面板看的一句话（不吞错误）。 */
export function centerErrorText(code: string, message: string): string {
  const label: Record<string, string> = {
    NO_PUBLISHED_RULES: '提示词中心还没有发布规则',
    UNSUPPORTED_PROTOCOL: '提示词中心协议版本不兼容',
    UNSUPPORTED_SCHEMA: '提示词中心规则版本不兼容',
    UNSUPPORTED_ENGINE: '提示词中心编译语义不兼容',
    UNSUPPORTED_FEATURE: '当前生图后端缺少规则要求的必需能力',
    PROFILE_AMBIGUOUS: '多条模型覆盖同时匹配且优先级相同',
    PROFILE_NOT_FOUND: '中心没有为这款 World 配置 photo 规则',
    EMPTY_PROMPT: '当前场景没有可用的正向提示词',
    SCENE_REQUIRED: '规则需要的场景事实缺失',
    RELEASE_INVALID: '发布包校验失败',
    BACKEND_UNSUPPORTED: '当前生图后端不满足规则要求',
    PROMPT_MANAGED_EXTERNALLY: '提示词已由外部中心管理',
  };
  return `${label[code] ?? '提示词中心不可用'}（${code}）：${message}`;
}
