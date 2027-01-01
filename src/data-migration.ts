/**
 * `<dataDir>` 自用文件/目录命名隔离（`journey-*` 前缀）与老存档无损平滑迁移工具。
 *
 * 所有 World 扩展共用同一个部署 `<dataDir>`。本扩展纯自用文件与目录统一带 `journey-`
 * 前缀以防与其他扩展撞名；同时维护轻量迁移账本 `journey-migration.json`：
 * 1. 严格区分「无需迁移」「已有新档」「迁移成功」「部分迁入/冲突」「迁移失败」，绝不静默吞错；
 * 2. 账本读取严格三态化（`missing` / `ok` / `unreadable`）：凡 `unreadable` 一律 fail-closed，
 *    暂停从旧裸名导入并禁止以空账本覆写已有类别记录；
 * 3. 账本写入显式返回 `{ ok, error? }`，绝不吞掉替换失败异常，清除入口须「先落清空意图、再删现数据」；
 * 4. 支持目录逐文件增量补齐与冲突双保留（不因新目录非空而跳过剩余旧月日记）。
 */
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync,
  renameSync, rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

export const MIGRATION_LEDGER_FILE = 'journey-migration.json';

export type MigrationCategory =
  | 'state'
  | 'photos'
  | 'ui'
  | 'diary'
  | 'travelMemory'
  | 'partyLog'
  | 'poiCache'
  | 'eateryCache'
  | 'weatherCache'
  | 'meetUid';

export interface MigrationCategoryRecord {
  migratedAt?: string;
  clearedAt?: string;
  lastError?: string;
  conflicts?: string[];
}

export interface MigrationLedger {
  version: 1;
  categories: Partial<Record<MigrationCategory, MigrationCategoryRecord>>;
}

export type MigrationLedgerReadResult =
  | { readonly status: 'missing'; readonly ledger: MigrationLedger }
  | { readonly status: 'ok'; readonly ledger: MigrationLedger }
  | { readonly status: 'unreadable'; readonly error: string };

export interface LedgerWriteResult {
  readonly ok: boolean;
  readonly error?: string;
}

export type FileMigrationStatus = 'none' | 'already-new' | 'migrated' | 'failed';

export interface FileMigrationResult {
  readonly status: FileMigrationStatus;
  readonly ledgerUnreadable?: boolean;
  readonly error?: string;
}

export type DirMigrationStatus = 'none' | 'already-new' | 'migrated' | 'partial' | 'failed';

export interface DirMigrationResult {
  readonly status: DirMigrationStatus;
  readonly migratedFiles: readonly string[];
  readonly failedFiles: readonly string[];
  readonly conflicts: readonly string[];
  readonly ledgerUnreadable?: boolean;
  readonly error?: string;
}

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

export function migrationLedgerPath(dataDir: string): string {
  return join(dataDir, MIGRATION_LEDGER_FILE);
}

/**
 * 三态读取迁移账本：
 * - `missing`：文件确为 `ENOENT`（首次运行尚未建立账本）；
 * - `ok`：读取且解析成功；
 * - `unreadable`：文件存在（或访问报错非 `ENOENT`）但无法读取/解析（例如 Windows 句柄独占、权限不足、内容损坏）。
 */
export function readMigrationLedgerResult(dataDir: string): MigrationLedgerReadResult {
  const empty: MigrationLedger = { version: 1, categories: {} };
  if (!dataDir) return { status: 'missing', ledger: empty };
  const p = migrationLedgerPath(dataDir);
  let text: string;
  try {
    text = readFileSync(p, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') return { status: 'missing', ledger: empty };
    return { status: 'unreadable', error: errMsg(e) };
  }
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, '')) as Partial<MigrationLedger>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !raw.categories || typeof raw.categories !== 'object' || Array.isArray(raw.categories)) {
      return { status: 'unreadable', error: '迁移账本结构损坏（缺少 categories 对象）' };
    }
    return { status: 'ok', ledger: { version: 1, categories: { ...raw.categories } } };
  } catch (e) {
    return { status: 'unreadable', error: `迁移账本 JSON 解析失败：${errMsg(e)}` };
  }
}

export function readMigrationLedger(dataDir: string): MigrationLedger {
  const res = readMigrationLedgerResult(dataDir);
  return res.status === 'unreadable' ? { version: 1, categories: {} } : res.ledger;
}

/**
 * 原子写入迁移账本，显式回报成功或失败，绝不静默吞掉替换异常；失败时清理临时文件。
 */
export function writeMigrationLedger(dataDir: string, ledger: MigrationLedger): LedgerWriteResult {
  if (!dataDir) return { ok: false, error: '未提供有效的 dataDir' };
  const p = migrationLedgerPath(dataDir);
  const tmp = `${p}.tmp-${process.pid}-${Date.now().toString(36)}`;
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8');
    renameSync(tmp, p);
    return { ok: true };
  } catch (e) {
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
    return { ok: false, error: errMsg(e) };
  }
}

/**
 * 安全更新账本：先三态读取，若现有账本不可读则立刻中止写入，绝不拿空对象覆盖其他类别已有记录。
 */
function updateMigrationLedger(
  dataDir: string,
  mutate: (ledger: MigrationLedger) => void,
): LedgerWriteResult {
  if (!dataDir) return { ok: false, error: '未提供有效的 dataDir' };
  const readRes = readMigrationLedgerResult(dataDir);
  if (readRes.status === 'unreadable') {
    return {
      ok: false,
      error: `迁移账本 ${MIGRATION_LEDGER_FILE} 当前不可读（${readRes.error}），为保护已有记录已中止更新，请解除占用后重试`,
    };
  }
  const next: MigrationLedger = {
    version: 1,
    categories: { ...readRes.ledger.categories },
  };
  mutate(next);
  return writeMigrationLedger(dataDir, next);
}

export function isCategoryCleared(dataDir: string, category: MigrationCategory): boolean {
  if (!dataDir) return false;
  const res = readMigrationLedgerResult(dataDir);
  if (res.status !== 'ok') return false;
  const rec = res.ledger.categories[category];
  return typeof rec?.clearedAt === 'string' && rec.clearedAt.length > 0;
}

export function markMigrationCleared(
  dataDir: string,
  category: MigrationCategory,
  now = new Date(),
): LedgerWriteResult {
  return updateMigrationLedger(dataDir, (ledger) => {
    const prev = ledger.categories[category] ?? {};
    const next: MigrationCategoryRecord = {
      ...prev,
      clearedAt: now.toISOString(),
    };
    delete next.lastError;
    delete next.conflicts;
    ledger.categories[category] = next;
  });
}

export function markMigrationDone(
  dataDir: string,
  category: MigrationCategory,
  now = new Date(),
): LedgerWriteResult {
  return updateMigrationLedger(dataDir, (ledger) => {
    const prev = ledger.categories[category] ?? {};
    const next: MigrationCategoryRecord = {
      ...prev,
      migratedAt: now.toISOString(),
    };
    delete next.lastError;
    delete next.conflicts;
    ledger.categories[category] = next;
  });
}

export function recordMigrationIssue(
  dataDir: string,
  category: MigrationCategory,
  issue: { readonly error?: string; readonly conflicts?: readonly string[] },
): LedgerWriteResult {
  return updateMigrationLedger(dataDir, (ledger) => {
    const prev = ledger.categories[category] ?? {};
    const next: MigrationCategoryRecord = { ...prev };
    if (issue.error) next.lastError = issue.error;
    else delete next.lastError;
    if (issue.conflicts && issue.conflicts.length > 0) next.conflicts = [...issue.conflicts];
    else delete next.conflicts;
    ledger.categories[category] = next;
  });
}

/**
 * 将单个旧裸名文件平滑迁移到带 `journey-` 前缀的新路径。
 * - 若新路径已存在：直接返回 `already-new`；
 * - 若准备从旧文件导入且账本 `unreadable`：fail-closed 暂停导入并返回 `ledgerUnreadable: true`；
 * - 若账本已记录该类别 `clearedAt`：跳过导入，绝不复活已清空旧档。
 */
export function migrateLegacyFile(
  newPath: string,
  legacyPath: string,
  opts?: {
    readonly copyOnly?: boolean;
    readonly dataDir?: string;
    readonly category?: MigrationCategory;
  },
): FileMigrationResult {
  if (!newPath || !legacyPath || newPath === legacyPath) return { status: 'none' };
  if (existsSync(newPath)) return { status: 'already-new' };
  if (!existsSync(legacyPath)) return { status: 'none' };

  const dataDir = opts?.dataDir;
  const category = opts?.category;
  if (dataDir && category) {
    const led = readMigrationLedgerResult(dataDir);
    if (led.status === 'unreadable') {
      return {
        status: 'failed',
        ledgerUnreadable: true,
        error: `迁移账本 ${MIGRATION_LEDGER_FILE} 暂时不可读（${led.error}），已暂停从旧文件自动导入以防已清空数据复活；请解除占用后重启重试。`,
      };
    }
    if (led.status === 'ok') {
      const rec = led.ledger.categories[category];
      if (typeof rec?.clearedAt === 'string' && rec.clearedAt.length > 0) {
        return { status: 'none' };
      }
    }
  }

  try {
    if (!statSync(legacyPath).isFile()) return { status: 'none' };
  } catch (e) {
    const error = errMsg(e);
    if (dataDir && category) recordMigrationIssue(dataDir, category, { error });
    return { status: 'failed', error };
  }

  try {
    mkdirSync(dirname(newPath), { recursive: true });
  } catch (e) {
    const error = errMsg(e);
    if (dataDir && category) recordMigrationIssue(dataDir, category, { error });
    return { status: 'failed', error };
  }

  if (opts?.copyOnly) {
    const tmp = `${newPath}.mig-${process.pid}.tmp`;
    try {
      copyFileSync(legacyPath, tmp);
      renameSync(tmp, newPath);
      if (dataDir && category) markMigrationDone(dataDir, category);
      return { status: 'migrated' };
    } catch (e) {
      try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
      const error = errMsg(e);
      if (dataDir && category) recordMigrationIssue(dataDir, category, { error });
      return { status: 'failed', error };
    }
  }

  try {
    renameSync(legacyPath, newPath);
    if (dataDir && category) markMigrationDone(dataDir, category);
    return { status: 'migrated' };
  } catch {
    const tmp = `${newPath}.mig-${process.pid}.tmp`;
    try {
      copyFileSync(legacyPath, tmp);
      renameSync(tmp, newPath);
      try { unlinkSync(legacyPath); } catch { /* 保留旧文件不阻塞已成功迁出的新档 */ }
      if (dataDir && category) markMigrationDone(dataDir, category);
      return { status: 'migrated' };
    } catch (e) {
      try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
      const error = errMsg(e);
      if (dataDir && category) recordMigrationIssue(dataDir, category, { error });
      return { status: 'failed', error };
    }
  }
}

/**
 * 将旧裸名目录（如 `<dataDir>/diary`）增量平滑迁移到带 `journey-` 前缀的新目录（如 `<dataDir>/journey-diary`）。
 * - 若旧目录不存在：返回 `already-new` / `none`；
 * - 若账本 `unreadable`：fail-closed 暂停从旧目录导入，防止已清空日记回流复活；
 * - 若该类别已记录 `clearedAt`：跳过导入，绝不复活旧档；
 * - 即使新目录已非空，只要旧目录仍存在且未清空就逐文件扫描补齐缺失文件；
 * - 若某旧文件被短暂占用：记录 `failedFiles` 跳过，下次启动继续补齐；
 * - 若新旧目录存在同名但内容不同的文件：保留新文件且保留旧文件，记录 `conflicts`，绝不静默覆盖。
 */
export function migrateLegacyDir(
  newDir: string,
  legacyDir: string,
  opts?: {
    readonly dataDir?: string;
    readonly category?: MigrationCategory;
  },
): DirMigrationResult {
  const empty = (
    status: DirMigrationStatus,
    extra?: { readonly error?: string; readonly ledgerUnreadable?: boolean },
  ): DirMigrationResult => ({
    status,
    migratedFiles: [],
    failedFiles: [],
    conflicts: [],
    ...(extra?.ledgerUnreadable ? { ledgerUnreadable: true } : {}),
    ...(extra?.error ? { error: extra.error } : {}),
  });
  if (!newDir || !legacyDir || newDir === legacyDir) return empty('none');
  if (!existsSync(legacyDir)) {
    return empty(existsSync(newDir) ? 'already-new' : 'none');
  }

  const dataDir = opts?.dataDir;
  const category = opts?.category;
  if (dataDir && category) {
    const led = readMigrationLedgerResult(dataDir);
    if (led.status === 'unreadable') {
      return empty('failed', {
        ledgerUnreadable: true,
        error: `迁移账本 ${MIGRATION_LEDGER_FILE} 暂时不可读（${led.error}），已暂停从旧日记目录自动导入以防已清空日记复活；请解除占用后重启重试。`,
      });
    }
    if (led.status === 'ok') {
      const rec = led.ledger.categories[category];
      if (typeof rec?.clearedAt === 'string' && rec.clearedAt.length > 0) {
        return empty('none');
      }
    }
  }

  let legacyEntries: string[];
  try {
    if (!statSync(legacyDir).isDirectory()) return empty('none');
    legacyEntries = readdirSync(legacyDir);
  } catch (e) {
    const error = errMsg(e);
    if (dataDir && category) recordMigrationIssue(dataDir, category, { error });
    return empty('failed', { error });
  }

  if (legacyEntries.length === 0) {
    try { rmSync(legacyDir, { recursive: true, force: true }); } catch { /* ignore */ }
    return empty(existsSync(newDir) ? 'already-new' : 'none');
  }

  // 新目录尚不存在时先尝试整目录原子重命名；失败（如单文件被占用或跨盘）则自动降级为逐文件增量补齐
  if (!existsSync(newDir)) {
    try {
      mkdirSync(dirname(newDir), { recursive: true });
      renameSync(legacyDir, newDir);
      if (dataDir && category) markMigrationDone(dataDir, category);
      return {
        status: 'migrated',
        migratedFiles: legacyEntries,
        failedFiles: [],
        conflicts: [],
      };
    } catch {
      // fall through to per-file incremental migration
    }
  }

  try {
    mkdirSync(newDir, { recursive: true });
    if (!statSync(newDir).isDirectory()) {
      const error = `目标路径不是目录：${newDir}`;
      if (dataDir && category) recordMigrationIssue(dataDir, category, { error });
      return empty('failed', { error });
    }
  } catch (e) {
    const error = errMsg(e);
    if (dataDir && category) recordMigrationIssue(dataDir, category, { error });
    return empty('failed', { error });
  }

  const migratedFiles: string[] = [];
  const failedFiles: string[] = [];
  const conflicts: string[] = [];
  let lastError: string | undefined;

  const walk = (srcDir: string, dstDir: string, prefix: string): void => {
    let entries: string[];
    try {
      entries = readdirSync(srcDir);
    } catch (e) {
      lastError = errMsg(e);
      failedFiles.push(prefix || '.');
      return;
    }
    for (const name of entries) {
      const rel = prefix ? `${prefix}/${name}` : name;
      const srcPath = join(srcDir, name);
      const dstPath = join(dstDir, name);
      let st;
      try {
        st = statSync(srcPath);
      } catch (e) {
        lastError = errMsg(e);
        failedFiles.push(rel);
        continue;
      }
      if (st.isDirectory()) {
        try {
          mkdirSync(dstPath, { recursive: true });
        } catch (e) {
          lastError = errMsg(e);
          failedFiles.push(rel);
          continue;
        }
        walk(srcPath, dstPath, rel);
        try {
          if (readdirSync(srcPath).length === 0) {
            rmSync(srcPath, { recursive: true, force: true });
          }
        } catch { /* ignore */ }
        continue;
      }
      if (!st.isFile()) continue;

      if (existsSync(dstPath)) {
        try {
          const srcBuf = readFileSync(srcPath);
          const dstBuf = readFileSync(dstPath);
          if (srcBuf.equals(dstBuf)) {
            // 内容完全一致的残留重复文件，静默清理旧副本
            try { unlinkSync(srcPath); } catch { /* ignore */ }
            continue;
          }
        } catch {
          // 任一侧读取失败也按冲突保守双保留，不覆盖新档也不删旧档
        }
        conflicts.push(rel);
        continue;
      }

      try {
        renameSync(srcPath, dstPath);
        migratedFiles.push(rel);
      } catch {
        const tmp = `${dstPath}.mig-${process.pid}.tmp`;
        try {
          copyFileSync(srcPath, tmp);
          renameSync(tmp, dstPath);
          try { unlinkSync(srcPath); } catch { /* ignore */ }
          migratedFiles.push(rel);
        } catch (e) {
          try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
          lastError = errMsg(e);
          failedFiles.push(rel);
        }
      }
    }
  };

  walk(legacyDir, newDir, '');

  if (failedFiles.length === 0 && conflicts.length === 0) {
    try {
      if (existsSync(legacyDir) && readdirSync(legacyDir).length === 0) {
        rmSync(legacyDir, { recursive: true, force: true });
      }
    } catch { /* ignore */ }
  }

  let status: DirMigrationStatus;
  if (failedFiles.length > 0 && migratedFiles.length === 0 && conflicts.length === 0) {
    status = 'failed';
  } else if (failedFiles.length > 0 || conflicts.length > 0) {
    status = 'partial';
  } else if (migratedFiles.length > 0) {
    status = 'migrated';
  } else {
    status = 'already-new';
  }

  if (dataDir && category) {
    if (status === 'migrated') {
      markMigrationDone(dataDir, category);
    } else if (status === 'partial' || status === 'failed') {
      recordMigrationIssue(dataDir, category, { error: lastError, conflicts });
    }
  }

  return {
    status,
    migratedFiles,
    failedFiles,
    conflicts,
    ...(lastError ? { error: lastError } : {}),
  };
}
