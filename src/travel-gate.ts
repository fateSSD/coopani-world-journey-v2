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

const same = (a: LifeTravelGatePolicy | null, b: LifeTravelGatePolicy | null): boolean =>
  a === b || (a !== null && b !== null
    && a.minOwnCash === b.minOwnCash && a.syncedAtMs === b.syncedAtMs && a.lifeSeen === b.lifeSeen);

const yuan = (n: number): string => `¥${Math.round(n)}`;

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

  const fresh = snap.readState === 'ok' && snap.updatedAtMs !== null
    && Number.isFinite(snap.updatedAtMs) && Math.abs(realNowMs - snap.updatedAtMs) <= LIFE_GATE_FRESH_MS;
  const expired = snap.readState === 'ok' && snap.updatedAtMs !== null && !fresh;

  /*
   * 文件缺失/读坏/没有效 ownCash/过期：拿不到可信余额，只在已知门槛为正时保守硬拦。
   * 过期的快照一律不拿来同步策略（哪怕它报的是 0）。
   */
  if (!fresh || snap.ownCash === null) {
    const heldMin = Math.max(p?.minOwnCash ?? 0, expired ? (snap.minOwnCash ?? 0) : 0);
    if (heldMin <= 0) {
      return snap.readState === 'missing' && p?.lifeSeen
        ? out(true, 'NO_LIMIT_REMEMBERED', '模拟鱼生暂未广播，但此前已明确不设出游资金门槛，照常出门。')
        : out(true, 'NO_LIFE', '');
    }
    const why = snap.readState === 'missing' ? '同步文件缺失'
      : snap.readState === 'corrupt' ? '同步文件读取损坏'
      : expired ? '同步已超过 30 分钟未更新'
      : '缺少有效的自有资金数据';
    return out(false, 'OWN_CASH_GATE',
      `模拟鱼生设了 ${yuan(heldMin)} 的自有资金出游门槛，但${why}，无法确认她现在的自有资金；为守住这笔钱先不出门（返程回家不受影响）。`);
  }

  /*
   * 快照合法且新鲜：按更新时间戳守卫同步策略。
   * 报 0 必须严格更新（updatedAtMs > syncedAtMs）才允许清掉持久正门槛；
   * 报正数允许 >=（同毫秒取高者）；比已同步更旧的一律忽略。
   */
  const min = snap.minOwnCash;
  const syncedAtMs = p?.syncedAtMs ?? 0;
  let next: LifeTravelGatePolicy = { minOwnCash: p?.minOwnCash ?? 0, syncedAtMs, lifeSeen: true };
  if (min !== null && min > 0 && snap.updatedAtMs >= syncedAtMs) {
    next = { minOwnCash: Math.max(next.minOwnCash, min), syncedAtMs: snap.updatedAtMs, lifeSeen: true };
  } else if (min === 0 && snap.updatedAtMs > syncedAtMs) {
    next = { minOwnCash: 0, syncedAtMs: snap.updatedAtMs, lifeSeen: true };
  }
  set(next);
  if (next.minOwnCash === 0) return out(true, 'NO_LIMIT', '');
  if (snap.ownCash >= next.minOwnCash) return out(true, 'ENOUGH', '');
  return out(false, 'OWN_CASH_GATE',
    `模拟鱼生设了 ${yuan(next.minOwnCash)} 的自有资金出游门槛，她现在自有资金 ${yuan(snap.ownCash)}，还差 ${yuan(next.minOwnCash - snap.ownCash)}；`
    + '为守住这笔钱，这趟先不出门（返程回家不受影响）。');
}
