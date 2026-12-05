import { createHash, randomUUID } from 'node:crypto';
import { closeSync, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ENGINE, FEATURES, MAX_BYTES, PROTOCOL, REVISION_PATTERN, fail, validateRules } from './schema.mjs';

export const hashBytes = bytes => createHash('sha256').update(bytes).digest('hex');
const bytesOf = value => Buffer.from(JSON.stringify(value) + '\n');
export const hashValue = value => hashBytes(bytesOf(value));
const missing = Symbol('missing');
const noPointer = Symbol('no pointer');
function readBytes(path) {
  const fd = openSync(path, 'r');
  try {
    if (fstatSync(fd).size > MAX_BYTES) fail('RELEASE_INVALID', '文件超过 2 MiB');
    return readFileSync(fd);
  } finally { closeSync(fd); }
}
function readJson(path, fallback = missing) {
  try { return JSON.parse(readBytes(path)); }
  catch (error) {
    if (error.code === 'ENOENT' && fallback !== missing) return fallback;
    throw error;
  }
}
function atomic(path, value, immutable = false) {
  const bytes = bytesOf(value);
  if (bytes.length > MAX_BYTES) fail('INVALID_RULE', '写入内容超过 2 MiB');
  mkdirSync(dirname(path), { recursive: true });
  const temp = path + '.' + randomUUID() + '.tmp';
  const dest = immutable ? path : temp;
  const fd = openSync(dest, 'wx');
  try {
    try {
      writeFileSync(fd, bytes);
      fsyncSync(fd);
    } finally { closeSync(fd); }
    if (!immutable) renameSync(temp, path);
  } catch (error) {
    rmSync(dest, { force: true });
    throw error;
  }
  return hashBytes(bytes);
}
const revOk = r => typeof r === 'string' && REVISION_PATTERN.test(r);
const shaOk = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function readPublished(root) {
  try {
    const pointer = readJson(join(root, 'active.json'), noPointer);
    if (pointer === noPointer) return null;
    if (!pointer || typeof pointer !== 'object' || Array.isArray(pointer)) fail('RELEASE_INVALID', '发布指针格式无效');
    if (pointer.protocol !== PROTOCOL || pointer.protocolVersion !== 1) fail('UNSUPPORTED_PROTOCOL', '发布协议不兼容');
    if (!revOk(pointer.revision) || pointer.file !== 'published/' + pointer.revision + '.json' || !shaOk(pointer.sha256)) {
      fail('RELEASE_INVALID', '发布指针无效');
    }
    const bytes = readBytes(join(root, pointer.file));
    if (hashBytes(bytes) !== pointer.sha256) fail('RELEASE_INVALID', '发布包校验和不匹配');
    return { release: validateRelease(JSON.parse(bytes), pointer.revision), releaseHash: pointer.sha256 };
  } catch (e) {
    if (['RELEASE_INVALID','UNSUPPORTED_PROTOCOL','UNSUPPORTED_ENGINE','UNSUPPORTED_SCHEMA'].includes(e.code)) throw e;
    fail('RELEASE_INVALID', '无法读取或校验当前发布包');
  }
}
function validateRelease(r, revision) {
  if (r?.protocol !== PROTOCOL || r.protocolVersion !== 1) fail('UNSUPPORTED_PROTOCOL', '发布协议不兼容');
  if (r.engineId !== ENGINE) fail('UNSUPPORTED_ENGINE', '编译器版本不兼容');
  if (r.revision !== revision || !Number.isFinite(Date.parse(r.publishedAt)) ||
      !Array.isArray(r.requiredFeatures) || r.requiredFeatures.some(f => !FEATURES.includes(f))) {
    fail('RELEASE_INVALID', '发布包元数据无效');
  }
  return { ...r, document: validateRules(r.document) };
}

export class RuleStore {
  constructor(legacyRoot, initialDocument) {
    this.root = join(legacyRoot, 'v2');
    this.initialDocument = initialDocument;
  }
  #mutate(run) {
    mkdirSync(this.root, { recursive: true });
    const lock = join(this.root, 'write.lock');
    let fd;
    try { fd = openSync(lock, 'wx'); }
    catch (error) {
      if (error.code === 'EEXIST') fail('REVISION_CONFLICT', '另一个写入正在进行。若进程异常退出，请先停止所有中心实例，再清理 v2/write.lock。');
      throw error;
    }
    try { return run(); }
    finally { closeSync(fd); rmSync(lock, { force: true }); }
  }
  load() {
    let current, releaseError = null;
    try { current = readPublished(this.root); }
    catch (error) { releaseError = { code: error.code, message: error.message }; }
    const draft = readJson(join(this.root, 'drafts', 'manual.json'), null);
    const pending = readJson(join(this.root, 'drafts', 'assistant.json'), null);
    const baseRevision = current?.release.revision ?? null;
    const document = draft?.document ?? current?.release.document ?? this.initialDocument();
    return { current, releaseError, draft, pending, document, baseRevision,
      draftRevision: hashValue([baseRevision, draft, document]) };
  }
  #check(expected) {
    const state = this.load();
    if (expected !== state.draftRevision) fail('REVISION_CONFLICT', '草稿或发布版本已变化，请刷新后重试');
    return state;
  }
  #draft(state, document, author, metadata = {}) {
    const draft = { id: randomUUID(), document: validateRules(document), baseRevision: state.baseRevision,
      createdAt: new Date().toISOString(), author, ...metadata };
    atomic(join(this.root, 'drafts', author + '.json'), draft);
    return this.load();
  }
  save(document, expected) {
    return this.#mutate(() => this.#draft(this.#check(expected), document, 'manual'));
  }
  stage(document, expected, scope) {
    return this.#mutate(() => {
      const state = this.#check(expected);
      if (state.pending) fail('REVISION_CONFLICT', '请先处理已有 AI 草稿');
      return this.#draft(state, document, 'assistant', { scope, baseDraftRevision: expected });
    });
  }
  review(expected, pendingHash, accept) {
    return this.#mutate(() => {
      const state = this.#check(expected);
      if (!state.pending || hashValue(state.pending) !== pendingHash) fail('REVISION_CONFLICT', 'AI 草稿已变更');
      if (accept && state.pending.baseDraftRevision !== expected) fail('REVISION_CONFLICT', '人工草稿已变，无法采用过期 AI 草稿');
      if (accept) this.#draft(state, state.pending.document, 'manual', { reviewedFrom: 'assistant' });
      rmSync(join(this.root, 'drafts', 'assistant.json'));
      return this.load();
    });
  }
  migrate(result, expected, reviewedHash) {
    return this.#mutate(() => {
      const state = this.#check(expected);
      if (result.report.importId !== reviewedHash) fail('REVISION_CONFLICT', '迁移来源或目标已变，请重新预览');
      const path = join(this.root, 'migrations', reviewedHash + '.json');
      if (readJson(path, null)) fail('ALREADY_IMPORTED', '同一来源已导入该范围');
      atomic(path, { ...result.report, original: result.original }, true);
      try { return this.#draft(state, result.document, 'manual', { migration: reviewedHash }); }
      catch (error) { rmSync(path, { force: true }); throw error; }
    });
  }
  history() {
    const head = readPublished(this.root);
    if (!head) return [];
    const seen = new Set(), events = [];
    let revision = head.release.revision, sha = head.releaseHash;
    while (revision) {
      if (!revOk(revision) || seen.has(revision)) fail('RELEASE_INVALID', '历史链无效');
      seen.add(revision);
      const event = readJson(join(this.root, 'history', revision + '.json'));
      if (event.revision !== revision || event.sha256 !== sha) fail('RELEASE_INVALID', '历史记录校验失败');
      events.push(event);
      revision = event.previousRevision;
      sha = event.previousHash;
    }
    return events;
  }
  #historical(revision) {
    const event = this.history().find(x => x.revision === revision);
    if (!event) fail('RELEASE_INVALID', '找不到已提交的历史版本');
    const bytes = readBytes(join(this.root, 'published', revision + '.json'));
    if (hashBytes(bytes) !== event.sha256) fail('RELEASE_INVALID', '历史包校验失败');
    return validateRelease(JSON.parse(bytes), revision);
  }
  inspect(revision) { return this.#historical(revision); }
  restore(revision, expected) {
    return this.#mutate(() => this.#draft(this.#check(expected), this.#historical(revision).document, 'manual', { restoredFrom: revision }));
  }
  publish(expected, confirmed) {
    return this.#mutate(() => {
      const state = this.#check(expected);
      if (state.releaseError) fail(state.releaseError.code, state.releaseError.message);
      if (!state.draft || state.draft.baseRevision !== state.baseRevision || hashValue(state.draft.document) !== confirmed) {
        fail('REVISION_CONFLICT', '请先保存草稿，并审阅这份草稿后再发布');
      }
      const document = validateRules(state.draft.document);
      const revision = 'rel_' + randomUUID();
      const release = { protocol: PROTOCOL, protocolVersion: 1, revision, publishedAt: new Date().toISOString(),
        engineId: ENGINE, requiredFeatures: [], document };
      const file = 'published/' + revision + '.json';
      const sha256 = atomic(join(this.root, file), release, true);
      if (sha256 !== hashBytes(readBytes(join(this.root, file)))) fail('RELEASE_INVALID', '发布包写入校验失败');
      atomic(join(this.root, 'history', revision + '.json'), { revision, sha256, publishedAt: release.publishedAt,
        previousRevision: state.baseRevision, previousHash: state.current?.releaseHash ?? null,
        restoredFrom: state.draft.restoredFrom ?? null, actor: 'human' }, true);
      atomic(join(this.root, 'active.json'), { protocol: PROTOCOL, protocolVersion: 1, revision, file, sha256 });
      // The pointer is the commit. A leftover draft from an interrupted cleanup cannot be republished.
      try { rmSync(join(this.root, 'drafts', 'manual.json'), { force: true }); } catch { /* retained as stale */ }
      return this.load();
    });
  }
}
