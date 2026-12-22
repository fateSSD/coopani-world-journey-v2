/**
 * 「她是哪一版」和「现在最新是哪一版」。
 *
 * ## 为什么要有这个（2026-11-08 Mr.Q）
 *
 * 「能往 UI 加个版本号和最新版本号提示嘛？我看好多人版本都落后的。」
 *
 * 这个扩展靠用户自己去市场里更新，而**面板上原来一个版本号都没有** ——
 * 报障的时候第一句话永远是「我这是不是最新版」，两边都要猜。
 *
 * ## 三条硬规矩
 *
 * 1. **查最新版这件事不能拖慢任何东西。** 面板要的是「立刻能画出来」，
 *    所以 `state()` 只读缓存，网络那一半在 `refresh()` 里异步跑，超时 8 秒就放弃。
 * 2. **查不到就说不知道，不许猜。** 断网、被墙、npm 挂了，`latest` 就是空串，
 *    面板只显示自己的版本，不显示「已是最新」—— **「不知道」和「是最新」不是一回事**。
 * 3. **别天天打 npm。** 三小时一次；启动时另有一次（`startupRefresh`）。
 *    结果落在 `dataDir` 里，重启不重查 —— 但**启动那次会强查**，见那个方法的说明。
 *    这类「顺手查一下」的请求最容易变成每次启动一个连接，npm 那边会记账。
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** 面板要的那几个数。 */
export interface VersionState {
  /** 她自己的版本。 */
  readonly current: string;
  /** npm 上的最新版；不知道就是空串。 */
  readonly latest: string;
  /** 上一次查成功的时间（ISO）；从来没成功过就是空串。 */
  readonly checkedAt: string;
  /** 明确知道有新版才为 true —— 不知道的时候是 false。 */
  readonly outdated: boolean;
  /** 新版的发布时间（ISO）；查不到就是空串。 */
  readonly publishedAt: string;
  /** 1–3 条人话更新亮点；只有 Hub 给了才有值，npm 回退时是空数组。 */
  readonly highlights: readonly string[];
  /** 这次结论是从哪儿来的：Hub 清单 / npm dist-tags / 还没查到。 */
  readonly source: 'hub' | 'npm' | '';
  /** 是否已过扩展市场的 24 小时安全缓冲；不知道发布时间时为 true（不瞎猜）。 */
  readonly marketReady: boolean;
}

/** 扩展市场对新版本的安全缓冲：发布不满一天，市场里可能还刷不出更新按钮。 */
export const MARKET_RELEASE_AGE_MS = 24 * 3_600_000;

function isMarketReady(publishedAt: string, nowMs = Date.now()): boolean {
  if (!publishedAt) return true;
  const pubMs = Date.parse(publishedAt);
  return !Number.isFinite(pubMs) || nowMs - pubMs >= MARKET_RELEASE_AGE_MS;
}

/** 三小时。同一天里反复开面板，不该反复打 npm。 */
const TTL_MS = 3 * 3_600_000;

/**
 * 启动时那次检查的冷却：十五分钟内查过就不重查。
 *
 * 只挡「连着重启三次」，不挡正常的开机。见 `startupRefresh`。
 */
const STARTUP_COOLDOWN_MS = 15 * 60_000;

/** 查一次最多等这么久。面板不该为用户的一次网络抖动卡住。 */
const FETCH_TIMEOUT_MS = 8_000;

/** Hub 那份清单只是一个 GET，比 npm 更该快；它慢了就直接去问 npm。 */
const HUB_TIMEOUT_MS = 4_000;

/**
 * 比版本号。只认 `x.y.z`，预发布后缀先剥掉。
 *
 * 不用 semver 包：这里只要「谁新」，而多一个依赖就多一条升级路径。
 * 返回 -1 / 0 / 1。
 */
export function compareVersion(a: string, b: string): number {
  const pick = (v: string): number[] => String(v || '0')
    .replace(/^v/i, '')
    .split('-')[0]!
    .split('.')
    .map((x) => Number.parseInt(x, 10) || 0);
  const x = pick(a);
  const y = pick(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

export class VersionCheck {
  private readonly file: string;
  private readonly current: string;
  private readonly pkg: string;
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly ttlMs: number;
  private readonly releasesUrl?: string | (() => string);
  private latest = '';
  private checkedAt = '';
  private publishedAt = '';
  private highlights: string[] = [];
  private source: VersionState['source'] = '';
  private etag = '';
  /** 上一次真正去问的时间（内存），用来防连点。 */
  private lastAttempt = 0;
  private running: Promise<VersionState> | null = null;

  constructor(opts: {
    dataDir: string;
    /** 她自己的版本，由调用方从 package.json 读好传进来。 */
    current: string;
    /** npm 包名。 */
    pkg?: string;
    /** 测试时换成一个假的。 */
    fetchImpl?: typeof fetch;
    /** Hub 的 `GET /v1/releases` 地址。不传就只问 npm（和原来一样，只发一个请求）。 */
    releasesUrl?: string | (() => string);
    ttlMs?: number;
  }) {
    this.current = String(opts.current || 'unknown');
    this.releasesUrl = opts.releasesUrl;
    this.pkg = opts.pkg ?? 'coopani-world-journey';
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as typeof fetch | undefined);
    this.ttlMs = opts.ttlMs ?? TTL_MS;
    /*
     * **缓存文件名必须带包名**（2026-11-17，Mr.Q 抓到的）。
     *
     * 原来是写死的 `version-check.json` —— 而这个 data 目录是**所有扩展共用**的，
     * 模拟鱼生和环游世界（各自实现了一份同样的检查）会往同一个文件里写。
     * 谁最后查谁覆盖：life 那边读到过 journey 的 1.12.3，面板角标显示成
     * 「v0.16.5 → v1.12.3」，而 life 从来没有 1.12.x。
     *
     * 撞在一起不只是显示错版本 —— **「要不要更新」的判断整个失真**，
     * 一个包会提示用户升级到另一个包的版本。
     *
     * 文件名只留 `[A-Za-z0-9._-]`，包名里的其他字符换成 `_`。
     */
    const slug = this.pkg.replace(/[^A-Za-z0-9._-]/g, '_');
    this.file = join(opts.dataDir, `version-check-${slug}.json`);
    this.load();
  }

  /** 现在的状态。**不联网**，随时可调。 */
  state(): VersionState {
    return {
      current: this.current,
      latest: this.latest,
      checkedAt: this.checkedAt,
      /* 只有「确实知道有新版」才算过时；查不到时一律 false。 */
      outdated: !!this.latest && compareVersion(this.latest, this.current) > 0,
      publishedAt: this.publishedAt,
      highlights: this.highlights,
      source: this.source,
      marketReady: isMarketReady(this.publishedAt),
    };
  }

  /**
   * **启动时那一次。它和定时那次不是一回事。**
   *
   * 定时是「顺手再问一遍」；启动是「确认现在这一版到底是不是最新」。
   * 而「已是最新」这个判断**会过期** —— 用户下午查的时候 latest 就等于他的版本，
   * 晚上新版本发了，六小时 TTL 会让他一直看到旧结论。
   *
   * 2026-11-08 Mr.Q 就撞上了这个：他 1.0.2，市场已经 1.0.3，面板一声不响。
   * 他的原话是「现在是 1.0.2 市场升到 1.0.3 了也没提醒啊」。
   *
   * 所以启动时只要距上次检查超过十五分钟就**强制查一次**。
   * 十五分钟只挡「连着重启三次」—— 那样打三次 npm 没意义。
   */
  startupRefresh(): Promise<VersionState> {
    const age = Date.now() - this.lastAttempt;
    return this.refresh(age > STARTUP_COOLDOWN_MS);
  }

  /**
   * 去问一次 npm。**永远不抛。**
   *
   * `force` 为 false 时按 TTL 跳过；正在跑的时候复用同一个 promise，
   * 免得面板连开几次连开几个请求。
   */
  async refresh(force = false): Promise<VersionState> {
    const fresh = Date.now() - this.lastAttempt < this.ttlMs;
    if (!force && this.checkedAt && fresh) return this.state();
    if (this.running) return this.running;
    this.running = this.doFetch().finally(() => { this.running = null; });
    return this.running;
  }

  private async doFetch(): Promise<VersionState> {
    this.lastAttempt = Date.now();
    if (!this.fetchImpl || this.current === 'unknown') return this.state();
    const hubUrl = typeof this.releasesUrl === 'function' ? this.releasesUrl() : this.releasesUrl;
    /* Hub 优先：它带着人话亮点。问不到、超时、清单里没有这个包，都安安静静去问 npm。 */
    if (hubUrl && await this.fetchHub(hubUrl)) return this.state();
    await this.fetchNpm();
    return this.state();
  }

  private async fetchHub(url: string): Promise<boolean> {
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), HUB_TIMEOUT_MS) : null;
    try {
      const res = await this.fetchImpl!(url, {
        ...(ctl ? { signal: ctl.signal } : {}),
        ...(this.etag ? { headers: { 'If-None-Match': this.etag } } : {}),
      });
      /* 清单没变：上次的结论（含亮点）照用，只把「查过」的时间刷新。 */
      if (res.status === 304 && this.latest) {
        this.checkedAt = new Date().toISOString();
        this.save();
        return true;
      }
      if (!res.ok) return false;
      const entry = (await res.json())?.data?.packages?.[this.pkg];
      const latest = typeof entry?.latest === 'string' ? entry.latest.trim() : '';
      if (!latest) return false;
      this.latest = latest;
      this.checkedAt = new Date().toISOString();
      this.publishedAt = typeof entry.publishedAt === 'string' ? entry.publishedAt : '';
      const rawHighlights: unknown[] = Array.isArray(entry.highlights) ? entry.highlights : [];
      this.highlights = rawHighlights
        .filter((h): h is string => typeof h === 'string')
        .map((h) => h.trim())
        .filter((h) => h && h.length <= 80)
        .slice(0, 3);
      this.source = 'hub';
      this.etag = res.headers?.get?.('etag') ?? '';
      this.save();
      return true;
    } catch {
      return false;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async fetchNpm(): Promise<void> {
    /*
     * `dist-tags` 只有几十个字节，比 `/<pkg>/latest` 那整份 manifest 轻得多 ——
     * 这个请求是「顺手查一下」，不该拉几十 KB 回来。
     */
    const url = `https://registry.npmjs.org/-/package/${encodeURIComponent(this.pkg)}/dist-tags`;
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS) : null;
    try {
      const res = await this.fetchImpl!(url, ctl ? { signal: ctl.signal } : undefined);
      if (!res.ok) return;
      const body = (await res.json()) as { latest?: unknown };
      const latest = typeof body.latest === 'string' ? body.latest.trim() : '';
      if (!latest) return;
      /* 版本换了，上一版的亮点就不能再挂着 —— 否则会把旧版的更新说成新版的。 */
      if (latest !== this.latest) {
        this.publishedAt = '';
        this.highlights = [];
      }
      this.latest = latest;
      this.checkedAt = new Date().toISOString();
      this.source = 'npm';
      this.save();
    } catch {
      /* 断网、超时、被墙、npm 挂了 —— 都当「这次没查到」，保留上次的结果。 */
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private load(): void {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>;
      this.latest = typeof raw.latest === 'string' ? raw.latest : '';
      this.checkedAt = typeof raw.checkedAt === 'string' ? raw.checkedAt : '';
      this.publishedAt = typeof raw.publishedAt === 'string' ? raw.publishedAt : '';
      this.highlights = Array.isArray(raw.highlights) ? raw.highlights.filter((h): h is string => typeof h === 'string') : [];
      this.source = raw.source === 'hub' || raw.source === 'npm' ? raw.source : '';
      this.etag = typeof raw.etag === 'string' ? raw.etag : '';
      /* 缓存里的时间也要参与 TTL 判断，否则每次重启都会重查一遍。 */
      const at = Date.parse(this.checkedAt);
      this.lastAttempt = Number.isFinite(at) ? at : 0;
    } catch {
      /* 没有缓存是正常的（第一次跑）。 */
    }
  }

  private save(): void {
    try {
      writeFileSync(this.file, `${JSON.stringify({
        latest: this.latest,
        checkedAt: this.checkedAt,
        publishedAt: this.publishedAt,
        highlights: this.highlights,
        source: this.source,
        etag: this.etag,
      }, null, 2)}\n`, 'utf8');
    } catch {
      /* 写不进去不影响这次显示，下次再查一遍就是。 */
    }
  }
}
