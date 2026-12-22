/**
 * 更新播报：升级之后说说变了什么，线上有新版时提前打个招呼（2026-12-22）。
 *
 * 两条规矩：
 *
 * 1. **只有真的说出口才算播报过。** 草稿只是挂进宿主的搭车队列，版本号先不落盘；
 *    等宿主在真实对话里调 `render()`、并且开关开着、没在睡、没被另一个扩展抢麦，
 *    这时才原子写盘并返回文案。没 Key、睡眠期被拦下的那一单不会丢，下次巡检补挂。
 * 2. **几个扩展别同时开口。** 共用 `version-notice-cooldown.json`：谁刚播报过，
 *    另一个扩展等 10 分钟再说。
 *
 * 更新内容只读随包的 `CHANGELOG.md`，不联网。
 */

import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compareVersion, type VersionState } from './version-check.ts';

export interface UpdateNoticeState {
  lastAnnouncedVersion: string;
  announcedAt: string;
  notifiedLatest: string;
  notifiedAt: string;
}

export interface ChangelogSection {
  version: string;
  headingNote: string;
  items: string[];
}

export interface UpdateNoticeDraft {
  kind: 'installed' | 'available';
  targetVersion: string;
  senderKey: string;
  text: string;
}

/** 两个扩展共用一个冷却锁：另一个扩展刚播报过，这边等这么久。 */
export const PEER_COOLDOWN_MS = 10 * 60_000;
const MAX_INSTALLED_CHARS = 600;
const MAX_AVAILABLE_CHARS = 450;
/** CHANGELOG 有几百 KB，只读开头这么多；最近的版本都在前面。 */
const CHANGELOG_HEAD_BYTES = 65_536;
const MAX_VERSIONS = 3;
const MAX_ITEMS_PER_VERSION = 4;
const MAX_ITEM_CHARS = 90;

/** `## [3.8.0] - 2026-12-22` 和 `## 2.22.0 — 2026-12-22（摘要）` 两种写法都认。 */
const HEADING_RE = /^##\s+\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]?(?:\s*[-—–]\s*[^\n（(]*)?(.*)$/;
/** 纯工程的尾注（兼容校验、改了哪个文件），说给人听没有意义。 */
const SKIP_ITEM_RE = /^\**\s*(兼容|校验)|ENV_PROMPT|describe\.json/;

function clip(text: string, maxChars: number): string {
  const cps = Array.from(text);
  return cps.length <= maxChars ? text : `${cps.slice(0, Math.max(0, maxChars - 1)).join('')}…`;
}

/** 只读文件开头；截断处退回最后一个换行，不会把一个汉字劈成乱码。 */
function readHeadUtf8(file: string, maxBytes = CHANGELOG_HEAD_BYTES): string {
  if (!existsSync(file)) return '';
  if (statSync(file).size <= maxBytes) return readFileSync(file, 'utf8');
  const fd = openSync(file, 'r');
  try {
    const buf = Buffer.alloc(maxBytes);
    const n = readSync(fd, buf, 0, maxBytes, 0);
    const text = buf.subarray(0, n).toString('utf8');
    const cut = text.lastIndexOf('\n');
    return cut > 0 ? text.slice(0, cut) : text;
  } finally {
    closeSync(fd);
  }
}

function cleanItem(line: string): string {
  const text = line.replace(/（[^（）]*(单\s*\d+|src\/|test\/|\.ts\b|\.js\b|\.mjs\b)[^（）]*）/g, '')
    .replace(/\*\*|`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clip(text, MAX_ITEM_CHARS);
}

/** 新的版本在前（和 CHANGELOG 的顺序一致）。 */
export function parseChangelog(markdown: string): ChangelogSection[] {
  const out: ChangelogSection[] = [];
  let cur: ChangelogSection | null = null;
  let skip = false;
  for (const raw of markdown.split(/\r?\n/)) {
    const heading = HEADING_RE.exec(raw);
    if (heading) {
      cur = { version: heading[1]!, headingNote: heading[2]!.trim(), items: [] };
      out.push(cur);
      skip = false;
      continue;
    }
    if (/^#{2,3}\s/.test(raw)) {
      if (/^##\s/.test(raw)) cur = null;
      skip = /^###\s*兼容与预算/.test(raw);
      continue;
    }
    if (!cur || skip) continue;
    const item = /^-\s+(.*)$/.exec(raw.trim());
    if (!item || SKIP_ITEM_RE.test(item[1]!)) continue;
    const text = cleanItem(item[1]!);
    if (text && cur.items.length < MAX_ITEMS_PER_VERSION) cur.items.push(text);
  }
  return out;
}

export class UpdateNotice {
  private readonly file: string;
  private readonly lockFile: string;
  private readonly pkg: string;
  private readonly displayName: string;
  private readonly current: string;
  private readonly sections: ChangelogSection[];

  constructor(opts: { dataDir: string; pkg: string; displayName: string; current: string; changelogPath: string }) {
    this.pkg = opts.pkg;
    this.displayName = opts.displayName;
    this.current = String(opts.current || 'unknown');
    const slug = this.pkg.replace(/[^A-Za-z0-9._-]/g, '_');
    this.file = join(opts.dataDir, `version-notice-${slug}.json`);
    this.lockFile = join(opts.dataDir, 'version-notice-cooldown.json');
    this.sections = parseChangelog(readHeadUtf8(opts.changelogPath));
  }

  /** 另一个扩展正在冷却期里（这边还没轮到）。 */
  peerCooling(nowMs: number): boolean {
    const lock = this.readLock();
    const age = nowMs - lock.at;
    return lock.pkg !== this.pkg && age >= 0 && age < PEER_COOLDOWN_MS;
  }

  /**
   * 升级之后的播报。四种情况：
   * 全新安装 → 只记下当前版本，不播；存量用户第一次 → 只说当前这一版；
   * 同一版重启 / 降级 → 不播；升级 → 说最近几版的变化。返回 `null` 表示这次没话说。
   */
  planInstalled(o: { enabled: boolean; hasExistingSave: boolean; nowMs?: number }): UpdateNoticeDraft | null {
    if (o.enabled === false || this.current === 'unknown') return null;
    const state = this.readState();
    const nowIso = new Date(o.nowMs ?? Date.now()).toISOString();
    if (!state) {
      const baseline = { lastAnnouncedVersion: this.current, announcedAt: nowIso, notifiedLatest: '', notifiedAt: '' };
      /* 全新安装：这次不算「更新」，只把当前版本记成起点。 */
      if (!o.hasExistingSave) {
        this.writeState(baseline);
        return null;
      }
      return this.installedDraft('', [this.current]);
    }
    const cmp = compareVersion(this.current, state.lastAnnouncedVersion);
    if (cmp < 0) this.writeState({ ...state, lastAnnouncedVersion: this.current, announcedAt: nowIso });
    if (cmp <= 0) return null;
    /* 按版本从新到旧挑，不依赖 CHANGELOG 的书写顺序。 */
    const crossed = this.sections
      .map((s) => s.version)
      .filter((v) => compareVersion(v, state.lastAnnouncedVersion) > 0 && compareVersion(v, this.current) <= 0)
      .sort((a, b) => compareVersion(b, a));
    return this.installedDraft(state.lastAnnouncedVersion, crossed.slice(0, MAX_VERSIONS), crossed.length);
  }

  /** 线上有更新的版本。同一个版本只提醒一次。 */
  planAvailable(v: VersionState, o: { enabled: boolean }): UpdateNoticeDraft | null {
    if (o.enabled === false || !v.outdated || !v.latest) return null;
    const state = this.readState();
    if (compareVersion(v.latest, state?.notifiedLatest ?? '') <= 0 || compareVersion(v.latest, this.current) <= 0) return null;
    const head = `[扩展有新版 · ${this.displayName} v${this.current} → v${v.latest}] 线上发布了新版本：`;
    const tail = '\n请下次跟对方聊天时顺嘴温和提醒一句即可，不催促（说人话，不要念版本号或工具名）。';
    const lines = v.highlights.length
      ? v.highlights.map((h) => `- ${h}`)
      : [`发现了新版本 v${v.latest}，具体更新了什么暂时还没拿到，请勿编造亮点。`];
    if (!v.marketReady) {
      lines.push('（刚发布不久，扩展市场有 24 小时安全缓冲，如果点开市场暂时还没刷出更新按钮，过一阵子再看就行）');
    }
    const body = clip(lines.join('\n'), MAX_AVAILABLE_CHARS - Array.from(head + tail).length);
    return { kind: 'available', targetVersion: v.latest, senderKey: `update-available-${v.latest}`, text: head + body + tail };
  }

  /**
   * 宿主真的要投递了：复核开关、磁盘上的版本号和另一个扩展的冷却锁，通过才落盘。
   * 返回 `null` 表示这次不投（没落盘，之后可以再挂）。
   */
  tryCommitRender(draft: UpdateNoticeDraft, o: { isAllowed: () => boolean; nowMs: number }): string | null {
    if (!o.isAllowed()) return null;
    const state = this.readState();
    const done = draft.kind === 'installed' ? state?.lastAnnouncedVersion : state?.notifiedLatest;
    if (compareVersion(draft.targetVersion, done ?? '') <= 0) return null;
    if (this.peerCooling(o.nowMs)) return null;
    const stamp = new Date(o.nowMs).toISOString();
    this.writeState(draft.kind === 'installed'
      ? { lastAnnouncedVersion: draft.targetVersion, announcedAt: stamp, notifiedLatest: state?.notifiedLatest ?? '', notifiedAt: state?.notifiedAt ?? '' }
      : { lastAnnouncedVersion: state?.lastAnnouncedVersion ?? '', announcedAt: state?.announcedAt ?? '', notifiedLatest: draft.targetVersion, notifiedAt: stamp });
    try {
      writeFileSync(this.lockFile, JSON.stringify({ pkg: this.pkg, at: o.nowMs }), 'utf8');
    } catch {
      /* 锁写不进去只影响错峰，不影响这次播报。 */
    }
    return draft.text;
  }

  /** `totalVersions` 是这次跨过的版本总数；超过挑出来的几版时说一声。 */
  private installedDraft(from: string, versions: string[], totalVersions = versions.length): UpdateNoticeDraft | null {
    const head = `[扩展已更新 · ${this.displayName}${from ? ` v${from} →` : ''} v${this.current}] 这次升级新添了这些变化：`;
    const tail = '\n请下次跟对方聊天时顺嘴自然提一句这些新变化（一两句话说人话，不要念版本号参数或工具名，也不必逐条背诵）。';
    const picked = versions
      .map((v) => [v, this.sections.find((s) => s.version === v)?.items ?? []] as const)
      .filter(([, items]) => items.length > 0);
    const lines = picked.length
      ? picked.map(([v, items]) => `- v${v}：${items.join('；')}`)
      : [`已更新到 v${this.current}，更新日志暂未收录具体条目，请勿编造内容。`];
    if (totalVersions > versions.length) lines.push(`（跨了 ${totalVersions} 个版本，以上为最近 ${versions.length} 版重点）`);
    const body = clip(lines.join('\n'), MAX_INSTALLED_CHARS - Array.from(head + tail).length);
    return { kind: 'installed', targetVersion: this.current, senderKey: `update-installed-${this.current}`, text: head + body + tail };
  }

  private readState(): UpdateNoticeState | null {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<UpdateNoticeState> | null;
    if (!raw || typeof raw !== 'object') return null;
    const str = (v: unknown): string => (typeof v === 'string' ? v : '');
    return {
      lastAnnouncedVersion: str(raw.lastAnnouncedVersion),
      announcedAt: str(raw.announcedAt),
      notifiedLatest: str(raw.notifiedLatest),
      notifiedAt: str(raw.notifiedAt),
    };
    } catch {
      return null;
    }
  }

  /** 先写临时文件再改名：写到一半断电也不会留下半份 JSON。 */
  private writeState(state: UpdateNoticeState): void {
    const tmp = `${this.file}.tmp`;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
      renameSync(tmp, this.file);
    } catch {
      /* 写不进去的后果只是下次再播一遍，不值得为它中断启动。 */
    }
  }

  private readLock(): { pkg: string; at: number } {
    try {
      const raw = JSON.parse(readFileSync(this.lockFile, 'utf8')) as { pkg?: unknown; at?: unknown };
      return { pkg: typeof raw?.pkg === 'string' ? raw.pkg : '', at: typeof raw?.at === 'number' ? raw.at : 0 };
    } catch {
      return { pkg: '', at: 0 };
    }
  }
}
