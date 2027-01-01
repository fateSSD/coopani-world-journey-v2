/**
 * `<dataDir>` 自用文件/目录命名隔离（`journey-*` 前缀）与老存档无损平滑迁移工具。
 *
 * 所有 World 扩展共用同一个部署 `<dataDir>`。本扩展纯自用文件与目录统一带 `journey-`
 * 前缀以防与其他扩展撞名；同时维护轻量迁移账本 `journey-migration.json`：
 * 1. 严格区分「无需迁移」「已有新档」「迁移成功」「部分迁入/冲突」「迁移失败」，绝不静默吞错；
 * 2. 支持目录逐文件增量补齐与冲突双保留（不因新目录非空而跳过剩余旧月日记）；
 * 3. 支持记录用户主动清空标记（`clearedAt`），防止清空相册/日记/记忆/状态后重启从旧裸名复活。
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

export type FileMigrationStatus = 'none' | 'already-new' | 'migrated' | 'failed';

export interface FileMigrationResult {
  readonly status: FileMigrationStatus;
  readonly error?: string;
}

export type DirMigrationStatus = 'none' | 'already-new' | 'migrated' | 'partial' | 'failed';

export interface DirMigrationResult {
  readonly status: DirMigrationStatus;
  readonly migratedFiles: readonly string[];
  readonly failedFiles: readonly string[];
  readonly conflicts: readonly string[];
  readonly error?: string;
}

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

export function migrationLedgerPath(dataDir: string): string {
  return join(dataDir, MIGRATION_LEDGER_FILE);
}

export function readMigrationLedger(dataDir: string): MigrationLedger {
  const empty: MigrationLedger = { version: 1, categories: {} };
  if (!dataDir) return empty;
  const p = migrationLedgerPath(dataDir);
  if (!existsSync(p)) return empty;
  try {
    const raw = JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, '')) as Partial<MigrationLedger>;
    if (!raw || typeof raw !== 'object' || !raw.categories || typeof raw.categories !== 'object') {
      return empty;
    }
    return { version: 1, categories: { ...raw.categories } };
  } catch {
    return empty;
  }
}

export function writeMigrationLedger(dataDir: string, ledger: MigrationLedger): void {
  if (!dataDir) return;
  const p = migrationLedgerPath(dataDir);
  const tmp = `${p}.tmp-${process.pid}`;
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(ledger, null, 2)}\n`, 'utf8');
    renameSync(tmp, p);
  } catch {
    try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
  }
}

export function isCategoryCleared(dataDir: string, category: MigrationCategory): boolean {
  if (!dataDir) return false;
  const rec = readMigrationLedger(dataDir).categories[category];
  return typeof rec?.clearedAt === 'string' && rec.clearedAt.length > 0;
}

export function markMigrationCleared(
  dataDir: string,
  category: MigrationCategory,
  now = new Date(),
): void {
  if (!dataDir) return;
  const ledger = readMigrationLedger(dataDir);
  const prev = ledger.categories[category] ?? {};
  ledger.categories[category] = {
    ...prev,
    clearedAt: now.toISOString(),
  };
  delete ledger.categories[category]?.lastError;
  delete ledger.categories[category]?.conflicts;
  writeMigrationLedger(dataDir, ledger);
}

export function markMigrationDone(
  dataDir: string,
  category: MigrationCategory,
  now = new Date(),
): void {
  if (!dataDir) return;
  const ledger = readMigrationLedger(dataDir);
  const prev = ledger.categories[category] ?? {};
  ledger.categories[category] = {
    ...prev,
    migratedAt: now.toISOString(),
  };
  delete ledger.categories[category]?.lastError;
  delete ledger.categories[category]?.conflicts;
  writeMigrationLedger(dataDir, ledger);
}

export function recordMigrationIssue(
  dataDir: string,
  category: MigrationCategory,
  issue: { readonly error?: string; readonly conflicts?: readonly string[] },
): void {
  if (!dataDir) return;
  const ledger = readMigrationLedger(dataDir);
  const prev = ledger.categories[category] ?? {};
  const next: MigrationCategoryRecord = { ...prev };
  if (issue.error) next.lastError = issue.error;
  else delete next.lastError;
  if (issue.conflicts && issue.conflicts.length > 0) next.conflicts = [...issue.conflicts];
  else delete next.conflicts;
  ledger.categories[category] = next;
  writeMigrationLedger(dataDir, ledger);
}

/**
 * 将单个旧裸名文件平滑迁移到带 `journey-` 前缀的新路径。
 * 返回显式结构化状态，不把「无需迁移」与「迁移失败」混同为布尔值。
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
  const dataDir = opts?.dataDir;
  const category = opts?.category;
  if (dataDir && category && isCategoryCleared(dataDir, category)) {
    return { status: 'none' };
  }
  if (existsSync(newPath)) return { status: 'already-new' };
  if (!existsSync(legacyPath)) return { status: 'none' };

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
 * - 若该类别已记录 `clearedAt`（用户主动清空）：跳过，绝不复活旧档；
 * - 即使新目录已非空，只要旧目录仍存在就逐文件扫描补齐缺失文件；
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
  const empty = (status: DirMigrationStatus, error?: string): DirMigrationResult => ({
    status,
    migratedFiles: [],
    failedFiles: [],
    conflicts: [],
    ...(error ? { error } : {}),
  });
  if (!newDir || !legacyDir || newDir === legacyDir) return empty('none');
  const dataDir = opts?.dataDir;
  const category = opts?.category;
  if (dataDir && category && isCategoryCleared(dataDir, category)) {
    return empty('none');
  }
  if (!existsSync(legacyDir)) {
    return empty(existsSync(newDir) ? 'already-new' : 'none');
  }

  let legacyEntries: string[];
  try {
    if (!statSync(legacyDir).isDirectory()) return empty('none');
    legacyEntries = readdirSync(legacyDir);
  } catch (e) {
    const error = errMsg(e);
    if (dataDir && category) recordMigrationIssue(dataDir, category, { error });
    return empty('failed', error);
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
      return empty('failed', error);
    }
  } catch (e) {
    const error = errMsg(e);
    if (dataDir && category) recordMigrationIssue(dataDir, category, { error });
    return empty('failed', error);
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
