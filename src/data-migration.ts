/**
 * `<dataDir>` 自用文件/目录命名隔离（`journey-*` 前缀）与老存档无损平滑迁移工具。
 *
 * 所有 World 扩展共用同一个部署 `<dataDir>`。自本版起，本扩展纯自用文件与目录统一带 `journey-`
 * 前缀以防与其他扩展撞名；启动或首次实例化 Store 时若新路径尚不存在而旧裸名存在，则自动完成一次性
 * 原子迁移，确保老用户历史存档零丢失。
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * 将单个旧裸名文件平滑迁移到带 `journey-` 前缀的新路径。
 * - 新路径已存在：不动（新路径优先）。
 * - 旧路径不存在：不动。
 * - `copyOnly: true`（用于与未升级的旧版协同扩展仍可能只读访问的 `meet-uid.txt`）：
 *   原子复制到新路径并保留旧文件，避免跨包裂号。
 * - 默认：优先 `renameSync`（同盘原子移动），跨盘或权限受限时降级为原子复制 + 清理旧文件。
 */
export function migrateLegacyFile(
  newPath: string,
  legacyPath: string,
  opts?: { readonly copyOnly?: boolean },
): boolean {
  if (!newPath || !legacyPath || newPath === legacyPath) return false;
  try {
    if (existsSync(newPath) || !existsSync(legacyPath)) return false;
    if (!statSync(legacyPath).isFile()) return false;
    mkdirSync(dirname(newPath), { recursive: true });
    if (opts?.copyOnly) {
      const tmp = `${newPath}.mig-${process.pid}.tmp`;
      try {
        copyFileSync(legacyPath, tmp);
        renameSync(tmp, newPath);
        return true;
      } catch {
        try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
        return false;
      }
    }
    try {
      renameSync(legacyPath, newPath);
      return true;
    } catch {
      const tmp = `${newPath}.mig-${process.pid}.tmp`;
      try {
        copyFileSync(legacyPath, tmp);
        renameSync(tmp, newPath);
        try { unlinkSync(legacyPath); } catch { /* ignore */ }
        return true;
      } catch {
        try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* ignore */ }
        return false;
      }
    }
  } catch {
    return false;
  }
}

/**
 * 将旧裸名目录（如 `<dataDir>/diary`）平滑迁移到带 `journey-` 前缀的新目录（如 `<dataDir>/journey-diary`）。
 * - 若新目录已存在且非空：不动。
 * - 若旧目录不存在或不是目录：不动。
 * - 优先 `renameSync`；新目录已存在但为空、或跨盘/占用导致重命名失败时，复制内容到新目录并清理旧目录。
 */
export function migrateLegacyDir(newDir: string, legacyDir: string): boolean {
  if (!newDir || !legacyDir || newDir === legacyDir) return false;
  try {
    if (!existsSync(legacyDir) || !statSync(legacyDir).isDirectory()) return false;
    const legacyEntries = readdirSync(legacyDir);
    if (legacyEntries.length === 0) return false;
    if (existsSync(newDir)) {
      if (!statSync(newDir).isDirectory()) return false;
      if (readdirSync(newDir).length > 0) return false;
      // 新目录已存在但为空：逐项迁入
      for (const name of legacyEntries) {
        const src = join(legacyDir, name);
        const dst = join(newDir, name);
        try {
          renameSync(src, dst);
        } catch {
          cpSync(src, dst, { recursive: true, force: false });
          try { rmSync(src, { recursive: true, force: true }); } catch { /* ignore */ }
        }
      }
      try { rmSync(legacyDir, { recursive: true, force: true }); } catch { /* ignore */ }
      return true;
    }
    mkdirSync(dirname(newDir), { recursive: true });
    try {
      renameSync(legacyDir, newDir);
      return true;
    } catch {
      cpSync(legacyDir, newDir, { recursive: true, force: false });
      try { rmSync(legacyDir, { recursive: true, force: true }); } catch { /* ignore */ }
      return true;
    }
  } catch {
    return false;
  }
}
