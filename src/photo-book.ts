/**
 * 照片簿 —— 她拍过哪些张，一张一行。
 *
 * ## 只记索引，不存字节
 *
 * 字节在宿主的媒体库里（`data/media/`，内容寻址、自动去重），这里只留句柄。
 * 分开的好处：同一张图被重复生成时，字节只有一份；而这个文件很小，读写随便。
 *
 * ## 和日记不是一类东西
 *
 * 日记跟着人走（同步盘），照片跟着机器走（本机媒体库）。原因写在 `state.ts` 顶部：
 * 同步盘里塞几百张 PNG，同步就废了。照片丢了还能再拍，日记丢了就真没了。
 *
 * ## 一天一张是按「当地日期 + 城市」判的
 *
 * 用真实日期会错：24x 下一天能跨好几个城市，按真实日期算，一天只能拍一张，
 * 之后所有城市都没有照片。所以用的是**她那里的日期**。
 */
import {
  existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { migrateLegacyFile, type FileMigrationResult } from './data-migration.ts';

/**
 * 这张照片的提示词执行回执（IPC/1 P6）。
 *
 * `sceneSnapshot` 是重拍 `current` 的唯一事实来源：没有它就不能拿今天的
 * 旅行状态冒充当时，只能明确走 `recorded` 或阻止重绘。
 */
export interface JourneyPhotoPromptMeta {
  protocolVersion: number;
  revision: string | null;
  releaseHash: string | null;
  engineId: string;
  mode: 'center' | 'builtin' | 'recorded';
  source: 'center' | 'cached' | 'builtin' | 'recorded';
  sceneSnapshot: Record<string, unknown>;
  moduleSeed: string;
  usedModuleIds: string[];
  positive: string;
  negative: string;
  negativeAction: 'replace' | 'clear' | 'unsupported' | 'builtin';
  referenceIds: string[];
  referenceHashes: string[];
  backendFingerprint: string;
  /** 夜拍 CFG 等会影响出图的执行参数，随计划一起留痕。 */
  cfg?: number;
  warnings: string[];
}

export interface JourneyPhotoGeneration {
  readonly handle: string;
  readonly at: string;
  readonly prompt: string;
  readonly refs?: string[];
  readonly promptMeta?: JourneyPhotoPromptMeta;
}

export interface PhotoRecord {
  /** 宿主给的附件句柄，形如 `log:ab12cd34.png`。UI 拿它换图。 */
  readonly handle: string;
  readonly cityId: string;
  readonly cityName: string;
  /** 当地日期 `YYYY-MM-DD`。 */
  readonly dateKey: string;
  /** 短标题，如「黄昏的麦积山」。 */
  readonly title: string;
  /** 具体地点，没有就是空串。 */
  readonly spot: string;
  /** 真实时刻（ISO）。排序用 —— 世界时间在高倍速下会跑到未来，不能当排序键。 */
  readonly at: string;
  /**
   * 生成这张用的提示词（2026-11-11，用户 TwoTwo：「AI 生成的照片有些不满意，
   * 能否加一个重新生成或者删除」）。
   *
   * 存下来只为一件件事：让他在相册页**看见它、改它、拿着改过的再去拍一张**。
   * 所以它原样存，不做归一化 —— 用户改的是这一整段话。
   *
   * **老记录没有这一格。** 那时候还不存，读出来是 undefined。别把它当损坏：
   * 前端见到空串就说明这张拍得早、没留下提示词。
   */
  readonly prompt?: string;
  /**
   * 生成这张时用到的参考图**名单**（文件名，不含目录）。
   *
   * 存名单而不是"当前配置"：重拍要复现同一张脸。要是重拍时临时去读现在的
   * 图鉴配置，用户中途换过参考图，出来的就是另一个人，而相册里还显示同一张。
   *
   * 老记录没有这一格，读出来是 undefined —— 按「没有参考图」处理。
   */
  readonly refs?: string[];
  /** 老记录没有这一格 —— 读出来是 undefined，不是损坏。 */
  readonly promptMeta?: JourneyPhotoPromptMeta;
  /** 重拍前的历史代次（只追加，保留最多 20 条，不删旧媒体）。 */
  readonly generations?: readonly JourneyPhotoGeneration[];
}

/** 读回 promptMeta：白名单只做类型归一，**不丢新字段**（P6）。 */
function parsePromptMeta(raw: unknown): JourneyPhotoPromptMeta | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const o = raw as Record<string, unknown>;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const mode = o.mode === 'center' || o.mode === 'recorded' || o.mode === 'builtin' ? o.mode : 'builtin';
  const source = o.source === 'center' || o.source === 'cached' || o.source === 'recorded' ? o.source : 'builtin';
  const action = o.negativeAction === 'replace' || o.negativeAction === 'clear' || o.negativeAction === 'unsupported'
    ? o.negativeAction
    : 'builtin';
  return {
    protocolVersion: Number.isFinite(Number(o.protocolVersion)) ? Number(o.protocolVersion) : 1,
    revision: typeof o.revision === 'string' ? o.revision : null,
    releaseHash: typeof o.releaseHash === 'string' ? o.releaseHash : null,
    engineId: str(o.engineId),
    mode,
    source,
    sceneSnapshot: o.sceneSnapshot && typeof o.sceneSnapshot === 'object' && !Array.isArray(o.sceneSnapshot)
      ? (o.sceneSnapshot as Record<string, unknown>)
      : {},
    moduleSeed: str(o.moduleSeed),
    usedModuleIds: list(o.usedModuleIds),
    positive: str(o.positive),
    negative: str(o.negative),
    negativeAction: action,
    referenceIds: list(o.referenceIds),
    referenceHashes: list(o.referenceHashes),
    backendFingerprint: str(o.backendFingerprint),
    ...(Number.isFinite(Number(o.cfg)) ? { cfg: Number(o.cfg) } : {}),
    warnings: list(o.warnings),
  };
}

export class PhotoBook {
  private readonly file: string;
  private items: PhotoRecord[] = [];
  private gen = 0;
  private readonly migrationResult: FileMigrationResult;

  constructor(private readonly dir: string) {
    this.file = join(dir, 'journey-photos.json');
    this.migrationResult = migrateLegacyFile(this.file, join(dir, 'photos.json'), {
      dataDir: dir,
      category: 'photos',
    });
    this.load();
  }

  get migration(): FileMigrationResult {
    return this.migrationResult;
  }

  get migrationNotice(): string | null {
    if (this.migrationResult.status !== 'failed') return null;
    return this.migrationResult.error ?? '旧相册索引迁移暂未完成，请解除文件占用后重启重试。';
  }

  /** 当前图鉴代数（每次 clear() 自增，用于拦截在途生图跨清理写回）。 */
  generation(): number {
    return this.gen;
  }

  list(): readonly PhotoRecord[] {
    return this.items;
  }

  count(): number {
    return this.items.length;
  }

  /** 这一天、这个城市已经拍过了吗。 */
  has(dateKey: string, cityId: string): boolean {
    return this.items.some((p) => p.dateKey === dateKey && p.cityId === cityId);
  }

  add(rec: PhotoRecord, replaceDay?: { dateKey: string; cityId: string }): void {
    const rest = replaceDay
      ? this.items.filter((p) => p.dateKey !== replaceDay.dateKey || p.cityId !== replaceDay.cityId)
      : this.items;
    this.commit([rec, ...rest]);
  }

  /**
   * 从相册里拿掉一张（2026-11-11，用户 TwoTwo 来信：AI 生成的照片不满意，想要重生成或删除）。
   *
   * **只摘记录，不删媒体文件。** 三条理由：
   *
   * 1. 媒体是内容寻址的（`log:cf799f4c…`），同一张图可能被别的记录或别的会话引用；
   * 2. 已经生成的月报 HTML 里嵌的就是那张，删了字节那边就裂；
   * 3. 「不满意」是主观的，她替用户判断该不该真删，等于替人扔掉照片。
   *
   * 想彻底删就去媒体目录自己删 —— 面板只负责让它别碍眼。
   */
  remove(handle: string): boolean {
    const next = this.items.filter((p) => p.handle !== handle);
    if (next.length === this.items.length) return false;
    this.commit(next);
    return true;
  }

  /**
   * 把「这一天、这个城市」的旧记录摘掉，只留新拍的这一张。
   *
   * 用在手动补拍上：他点了「补一张」就是想要一张新的，不该被「一天一张」挡住。
   * 旧的媒体文件不删 —— 内容寻址，删了别人那条会话就断了。
   *
   * ## 为什么会出现「几张一模一样的」
   *
   * 原来的过滤条件是 `handle !== keepHandle`，意思是「留新的、删旧的」。
   * 但**同一张图被拍两次时，两个 handle 是一样的**，于是条件不成立，
   * 旧记录一条都删不掉，照片簿里就堆出 N 条相同记录。
   *
   * 2026-11-04 Mr.Q 撞上了：wf 里 seed 固定 → ComfyUI 命中执行缓存 →
   * 连点几下秒回同一张图 → 照片簿多了三条一模一样的。
   *
   * 现在改成「同城同日只留一条」：按 handle 认，保留最前面那条（`add` 是头插，
   * 最前面就是最新的），其余全删。这样不论新旧 handle 是否相同都收敛到一条。
   */
  replaceDay(dateKey: string, cityId: string, keepHandle: string): number {
    let kept = false;
    const next = this.items.filter((p) => {
      if (p.dateKey !== dateKey || p.cityId !== cityId) return true;
      if (p.handle === keepHandle && !kept) { kept = true; return true; }
      return false;
    });
    const removed = this.items.length - next.length;
    if (removed) this.commit(next);
    return removed;
  }

  /**
   * 用新记录替换旧的那一张（重新生成用，2026-11-11）。
   *
   * 和 `remove` + `add` 的唯一区别：**位置不动**。
   * 重新生成拍的是同一张照片（同一个日期、同一座城），不该因为重拍一次就跳到相册最前面。
   * 找不到旧 handle（已经被 × 摘掉了）返回 false，让调用方决定怎么办。
   */
  update(handle: string, rec: PhotoRecord): boolean {
    const i = this.items.findIndex((p) => p.handle === handle);
    if (i < 0) return false;
    const next = [...this.items];
    next[i] = rec;
    this.commit(next);
    return true;
  }

  /** 清空相册索引文件与内存列表（不吞删除异常，供宿主存储管理调用）。 */
  clear(): void {
    this.gen += 1;
    if (existsSync(this.file)) unlinkSync(this.file);
    this.items = [];
  }

  private load(): void {
    if (!existsSync(this.file)) return;
    try {
      // 去 BOM：PowerShell 的 `Set-Content -Encoding utf8` 会加，JSON.parse 当场抛。
      const raw = JSON.parse(readFileSync(this.file, 'utf8').replace(/^\uFEFF/, '')) as unknown;
      const arr = Array.isArray(raw) ? raw : (raw as { items?: unknown })?.items;
      if (!Array.isArray(arr)) return;
      this.items = arr
        .filter((x): x is PhotoRecord => {
          const r = x as Partial<PhotoRecord>;
          return typeof r?.handle === 'string' && typeof r?.dateKey === 'string'
            && typeof r?.cityId === 'string' && typeof r?.at === 'string';
        })
        .map((r) => {
          const promptMeta = parsePromptMeta(r.promptMeta);
          const generationsRaw = Array.isArray((r as { generations?: unknown }).generations)
            ? ((r as { generations: unknown[] }).generations)
            : [];
          const generations: JourneyPhotoGeneration[] = [];
          for (const item of generationsRaw) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            const g = item as Record<string, unknown>;
            const gHandle = typeof g.handle === 'string' ? g.handle : '';
            const gAt = typeof g.at === 'string' ? g.at : '';
            if (!gHandle || !gAt) continue;
            const gMeta = parsePromptMeta(g.promptMeta);
            generations.push({
              handle: gHandle,
              at: gAt,
              prompt: typeof g.prompt === 'string' ? g.prompt : '',
              ...(Array.isArray(g.refs) ? { refs: g.refs.filter((x): x is string => typeof x === 'string') } : {}),
              ...(gMeta ? { promptMeta: gMeta } : {}),
            });
          }
          return {
          handle: r.handle,
          cityId: r.cityId,
          cityName: typeof r.cityName === 'string' ? r.cityName : r.cityId,
          dateKey: r.dateKey,
          title: typeof r.title === 'string' ? r.title : '',
          spot: typeof r.spot === 'string' ? r.spot : '',
          at: r.at,
          /*
           * 提示词（2026-11-11）。这里是**白名单重建**，漏一个字段它就永远读不回来 ——
           * 第一版就是漏了这一行，面板上看得到、重开一次全没了。
           * 老记录没有这一格：留 undefined，不补空串（前端要能区分「没留下」和「被清空」）。
           */
          ...(typeof r.prompt === 'string' ? { prompt: r.prompt } : {}),
          /*
           * 参考图名单（2026-11-20 补）。**这里漏过一次**：`add()` 把 `refs` 写进了
           * 磁盘，读回来时这份白名单没带它 —— 于是「重拍沿用当初那份名单」
           * 只在同一次运行里成立，重启 Core 之后就退回当前配置，脸换了也不知道。
           * 白名单重建的规矩：`PhotoRecord` 加一个字段，这里必须跟着加一行。
           */
          ...(Array.isArray(r.refs) ? { refs: r.refs.filter((x): x is string => typeof x === 'string') } : {}),
          ...(promptMeta ? { promptMeta } : {}),
          ...(generations.length ? { generations } : {}),
          };
        });
    } catch {
      // 坏了就当没有。照片簿丢一张索引，比让 World 起不来轻得多。
      this.items = [];
    }
  }

  /** 单次原子提交：写盘失败就恢复内存，不能留下「界面成功、重开丢失」的半状态。 */
  private commit(next: PhotoRecord[]): void {
    const before = this.items;
    this.items = next;
    try {
      this.save();
    } catch (e) {
      this.items = before;
      throw e;
    }
  }

  private save(): void {
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify({ items: this.items }, null, 2), 'utf8');
    renameSync(tmp, this.file);
  }
}
