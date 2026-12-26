/**
 * 自有资金出游硬门槛（单 43）—— 纯判定，不碰文件。
 *
 * 模拟鱼生在 `life-public.json` 里原子广播 `travelGate.minOwnCash` 与 `ledger.ownCash`；
 * 巡游世界把门槛同步进 `lifeTravelGatePolicy` 持久化，这样 Life 停摆/文件丢失时
 * 也不会退回「不限制」。
 *
 * 只看 `ownCash`，不算零花钱，与记账开关、意愿分档、`payFromLife` 全部解耦。
 */
export interface LifeTravelGatePolicy {
  minOwnCash: number;
  syncedAtMs: number;
  lifeSeen: boolean;
}

export interface LifeTravelGateSnapshot {
  readState: 'ok' | 'missing' | 'corrupt';
  ownCash: number | null;
  /** `travelGate.minOwnCash`；旧版 Life / 旧夹具没有这一段时为 null。 */
  minOwnCash: number | null;
  updatedAtMs: number | null;
}

export interface LifeTravelGateVerdict {
  ok: boolean;
  code: string;
  reason: string;
  minOwnCash: number;
  ownCash: number | null;
  policy: LifeTravelGatePolicy | null;
  policyChanged: boolean;
}

/** 与 `lifeAllowance()` 同口径：广播超过 30 分钟视为过期。 */
export const LIFE_GATE_FRESH_MS = 30 * 60_000;

/**
 * 金额/门槛严格按分接受：有限、非负、至多两位小数。其余（null/空串/布尔/字符串数字/
 * 负数/超过两位小数）返回 null，由调用方保守处理，绝不强转成 0。
 */
export function toCents(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return null;
  const c = Math.round(v * 100);
  if (!Number.isSafeInteger(c)) return null;
  // 正数却凑不满 1 分（如科学计数法 1e-12）：当作非法值，不强转成 0
  if (v > 0 && c === 0) return null;
  if (Math.abs(v * 100 - c) > 1e-6) return null;
  const s = String(v);
  if (s.includes('e') || s.includes('E')) {
    if (Math.abs(v * 100 - c) > 1e-9) return null;
  } else {
    const dot = s.indexOf('.');
    if (dot >= 0 && s.length - dot - 1 > 2) return null;
  }
  return c === 0 ? 0 : c;
}

/**
 * 单 50 复验：严格 ISO8601 带时区解析为整数 UTC 毫秒。
 * 只接受 YYYY-MM-DDTHH:mm:ss(.fraction)?(Z|±HH:MM)，严格校验真实日历与时分秒范围，
 * 小数秒最多 3 位（非零亚毫秒一律拒绝），绝不借助 Date.parse 的自动进位/截断。
 */
export function parseStrictIsoUtcMs(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6]);
  const frac = m[7] ?? '';
  const tz = m[8];
  if (month < 1 || month > 12) return null;
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (day < 1 || day > days) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  if (frac.length > 3) return null;
  const ms = frac ? Number(frac.padEnd(3, '0')) : 0;
  let offsetMin = 0;
  if (tz !== 'Z') {
    const sign = tz[0] === '+' ? 1 : -1;
    const offH = Number(tz.slice(1, 3));
    const offM = Number(tz.slice(4, 6));
    if (offH > 23 || offM > 59) return null;
    offsetMin = sign * (offH * 60 + offM);
  }
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, ms);
  const utc = date.getTime() - offsetMin * 60_000;
  if (!Number.isSafeInteger(utc)) return null;
  return utc;
}

const same = (a: LifeTravelGatePolicy | null, b: LifeTravelGatePolicy | null): boolean =>  a === b || (a !== null && b !== null
    && toCents(a.minOwnCash) === toCents(b.minOwnCash) && a.syncedAtMs === b.syncedAtMs && a.lifeSeen === b.lifeSeen);

const yuan = (n: number): string => {
  const c = Math.round(n * 100);
  return c % 100 === 0 ? `¥${c / 100}` : `¥${(c / 100).toFixed(2)}`;
};

export function evaluateLifeTravelGate(
  policy: LifeTravelGatePolicy | null,
  snap: LifeTravelGateSnapshot,
  realNowMs: number,
): LifeTravelGateVerdict {
  let p: LifeTravelGatePolicy | null = policy ? { ...policy } : null;
  let changed = false;
  const set = (next: LifeTravelGatePolicy): void => {
    if (!same(p, next)) changed = true;
    p = next;
  };
  const out = (ok: boolean, code: string, reason: string): LifeTravelGateVerdict =>
    ({ ok, code, reason, minOwnCash: p?.minOwnCash ?? 0, ownCash: snap.ownCash, policy: p, policyChanged: changed });

  const ownCents = snap.ownCash === null ? null : toCents(snap.ownCash);
  const minCents = snap.minOwnCash === null ? null : toCents(snap.minOwnCash);
  const tsValid = snap.updatedAtMs !== null && Number.isSafeInteger(snap.updatedAtMs) && snap.updatedAtMs > 0;
  const fresh = snap.readState === 'ok' && tsValid && Math.abs(realNowMs - snap.updatedAtMs!) <= LIFE_GATE_FRESH_MS;
  const expired = snap.readState === 'ok' && tsValid && !fresh;

  /*
   * 文件缺失/读坏/没有效 ownCash/无有效时间戳/过期：拿不到可信余额，只在已知门槛为正时保守硬拦。
   * 当前快照的正门槛也算在内，绝不在余额未知时 fail-open；过期的快照不拿来同步策略（哪怕它报的是 0）。
   */
  if (!fresh || ownCents === null) {
    const snapMinCents = snap.readState === 'ok' && minCents !== null && minCents > 0 ? minCents : 0;
    // 正门槛即便余额或时间戳不完整也保守记进持久策略（只升不降），重启后仍守得住。
    if (snapMinCents > 0 && snap.readState === 'ok') {
      const prevMinCents = toCents(p?.minOwnCash) ?? 0;
      const syncedAtMs = p?.syncedAtMs ?? 0;
      if (fresh && ownCents === null) {
        const at = snap.updatedAtMs as number;
        if (at >= syncedAtMs) set({ minOwnCash: Math.max(prevMinCents, snapMinCents) / 100, syncedAtMs: at, lifeSeen: true });
      } else if (!tsValid || snap.updatedAtMs! >= syncedAtMs) {
        set({ minOwnCash: Math.max(prevMinCents, snapMinCents) / 100, syncedAtMs, lifeSeen: true });
      }
    }
    const heldMinCents = Math.max(toCents(p?.minOwnCash) ?? 0, snapMinCents);
    if (heldMinCents <= 0) {
      return snap.readState === 'missing' && p?.lifeSeen
        ? out(true, 'NO_LIMIT_REMEMBERED', '模拟鱼生暂未广播，但此前已明确不设出游资金门槛，照常出门。')
        : out(true, 'NO_LIFE', '');
    }
    const why = snap.readState === 'missing' ? '同步文件缺失'
      : snap.readState === 'corrupt' ? '同步文件读取损坏'
      : expired ? '同步已超过 30 分钟未更新'
      : snap.readState === 'ok' && !tsValid ? '同步时间无效'
      : '缺少有效的自有资金数据';
    return out(false, 'OWN_CASH_GATE',
      `模拟鱼生设了 ${yuan(heldMinCents / 100)} 的自有资金出游门槛，但${why}，无法确认她现在的自有资金；为守住这笔钱先不出门（返程回家不受影响）。`);
  }

  /*
   * 快照合法且新鲜：按更新时间戳守卫同步策略。
   * 严格更新的时间戳可以下调正门槛；同毫秒冲突取高；更旧的忽略。
   * 报 0 必须严格更新（updatedAtMs > syncedAtMs）才允许清掉持久正门槛。
   */
  const syncedAtMs = p?.syncedAtMs ?? 0;
  const prevMinCents = toCents(p?.minOwnCash) ?? 0;
  const at = snap.updatedAtMs as number;
  let nextCents = prevMinCents;
  let nextAt = syncedAtMs;
  if (minCents !== null && minCents > 0) {
    if (at > syncedAtMs) { nextCents = minCents; nextAt = at; }
    else if (at === syncedAtMs) nextCents = Math.max(prevMinCents, minCents);
  } else if (minCents === 0 && at > syncedAtMs) {
    nextCents = 0;
    nextAt = at;
  }
  set({ minOwnCash: nextCents / 100, syncedAtMs: nextAt, lifeSeen: true });
  if (nextCents === 0) return out(true, 'NO_LIMIT', '');
  if (ownCents >= nextCents) return out(true, 'ENOUGH', '');
  return out(false, 'OWN_CASH_GATE',
    `模拟鱼生设了 ${yuan(nextCents / 100)} 的自有资金出游门槛，她现在自有资金 ${yuan(ownCents / 100)}，还差 ${yuan((nextCents - ownCents) / 100)}；`
    + '为守住这笔钱，这趟先不出门（返程回家不受影响）。');
}
