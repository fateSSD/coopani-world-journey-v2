/**
 * 二期 DLC 单 37：统一 `life-pending/` 渠道（Journey 侧契约）。
 *
 * Journey 只写 `{dataDir}/life-pending/<pendingId>.json`（ticket），
 * 只读 `{dataDir}/life-pending/receipts/*.json`（Life 写出的可重读终态回执）
 * 与旧版 `{dataDir}/life-pending/failed/*.json`（回退兼容）。
 * `life-state.json` / `life-public.json` 始终只由 Life 写。
 */
import {
  existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export const LIFE_PENDING_DIR = 'life-pending';
export const LIFE_PENDING_RECEIPTS_DIR = 'receipts';
export const LIFE_PENDING_DONE_DIR = 'done';

/**
 * 在途交通票的统一前缀（单 41）。住宿对账器与失败票对账器一律按这个前缀整类跳过，
 * 绝不把车票/租车票当作住宿票吞掉或归档。
 */
export const TRANSPORT_PENDING_PREFIX = 'lp-tr-';
export function isTransportPendingId(id: unknown): boolean {
  return typeof id === 'string' && id.startsWith(TRANSPORT_PENDING_PREFIX);
}
/** 四个独立持久 ID：同一段路的购票 / 车票退款 / 内置租车 / 租车退款互不串号。 */
export const transportBuyId = (legId: string): string => `lp-tr-buy-${legId}`;
export const transportRefundId = (legId: string): string => `lp-tr-refund-${legId}`;
export const transportCarId = (legId: string): string => `lp-tr-car-${legId}`;
export const transportCarRefundId = (legId: string): string => `lp-tr-car-refund-${legId}`;

/** 15 分钟安全撤改窗口：含恰好 15:00，+1ms 即拒绝；缺 departedRealMs 一律拒绝。 */
export const LEG_CANCEL_WINDOW_MS = 15 * 60_000;
export function isWithinCancelWindow(realNowMs: number, departedRealMs: unknown): boolean {
  return typeof departedRealMs === 'number'
    && Number.isFinite(departedRealMs)
    && Number.isFinite(realNowMs)
    && realNowMs >= departedRealMs
    && realNowMs - departedRealMs <= LEG_CANCEL_WINDOW_MS;
}
/**
 * 撤改退款路径严格按购票期锁死的 `paidVia` 分流，撤改期切开关绝不改变结果。
 */
export function refundPlanForLeg(leg: {
  paidVia?: string; spendPendingId?: string; carSpendPendingId?: string;
}): { mode: 'none' | 'local' | 'life' | 'refuse'; reason?: string } {
  switch (leg.paidVia) {
    case 'untracked':
      return { mode: 'none' };
    case 'local':
      return { mode: 'local' };
    case 'life':
      return leg.spendPendingId
        ? { mode: 'life' }
        : { mode: 'refuse', reason: '这张票没有稳定的购票票号，不能安全自动退票（老档需人工处理）' };
    case 'legacy':
    default:
      return { mode: 'refuse', reason: '购票时的支付渠道未知（老档），不做跨票盲退' };
  }
}

export type PendingTicketKind = 'travel_basic' | 'travel_refund';

let pendingIdSeq = 0;

/** 单调唯一票号（不依赖固定的世界/真实时钟，也不依赖可能被测试钉死的 Math.random）。 */
export function makePendingId(prefix: string, atMs: number): string {
  pendingIdSeq = (pendingIdSeq + 1) % 1_679_616;
  const rnd = Math.random().toString(36).slice(2, 8) || 'r';
  return `${prefix}-${Math.round(atMs).toString(36)}-${Date.now().toString(36)}-${pendingIdSeq.toString(36)}-${rnd}`;
}

export interface NightShareRecord {
  readonly ownPaid?: number;
  readonly allowancePaid?: number;
  readonly ownBack?: number;
  readonly allowBack?: number;
  readonly ownRefunded?: number;
  readonly allowanceRefunded?: number;
}

export interface PendingTicket {
  id: string;
  at: string;
  source: 'journey';
  kind: PendingTicketKind;
  amount: number;
  note: string;
  /** 只有住宿票必填；`lp-tr-*` 交通票/租车票不带住宿字段。 */
  stayKey?: string;
  changeVersion?: number;
  nightDateKeys?: string[];
  compKey?: string;
  refundKey?: string;
  paymentRefs?: { pendingId: string; dateKey: string }[];
  rollbackSnapshot?: Record<string, unknown>;
  rollbackRoomTypeId?: string;
  nightShares?: Record<string, NightShareRecord>;
  [k: string]: unknown;
}

export interface TerminalReceiptRecord {
  pendingId: string;
  kind: string;
  status: 'applied' | 'rejected';
  stayKey?: string;
  changeVersion?: number;
  compKey?: string;
  refundKey?: string;
  nightDateKeys?: string[];
  nightShares?: Record<string, NightShareRecord>;
  ownPaid?: number;
  allowancePaid?: number;
  ownBack?: number;
  allowBack?: number;
  reason?: string;
  settledAtMs?: number;
  archived?: boolean;
  rollbackRoomTypeId?: string;
}

/** 原子写一个票文件（先写 .tmp 再 rename）。 */
export function writePendingTicket(dataDir: string, ticket: PendingTicket): string {
  const dir = join(dataDir, LIFE_PENDING_DIR);
  mkdirSync(dir, { recursive: true });
  const full = join(dir, `${ticket.id}.json`);
  const tmp = `${full}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(ticket, null, 2), 'utf8');
  renameSync(tmp, full);
  return ticket.id;
}

export function pendingTicketPath(dataDir: string, id: string): string {
  return join(dataDir, LIFE_PENDING_DIR, `${id}.json`);
}

export function removePendingTicket(dataDir: string, id: string): void {
  try { unlinkSync(pendingTicketPath(dataDir, id)); } catch { /* ignore */ }
}

/**
 * 确定性整数分摊（整元）。余数按日期键升序依次 +1，保证守恒、零漂移。
 * 返回 `dateKey -> share`。
 */
export function allocateNightShares(total: number, nightDateKeys: readonly string[]): Record<string, number> {
  const keys = [...new Set(nightDateKeys.filter((k) => typeof k === 'string' && k))].sort();
  const out: Record<string, number> = {};
  if (!keys.length) return out;
  const amount = Math.round(Number(total) || 0);
  const sign = amount < 0 ? -1 : 1;
  const abs = Math.abs(amount);
  const base = Math.floor(abs / keys.length);
  let rem = abs - base * keys.length;
  for (const k of keys) {
    const share = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem -= 1;
    out[k] = sign * share;
  }
  return out;
}

function normalizeNightShares(raw: unknown): Record<string, NightShareRecord> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, NightShareRecord> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!k || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const o = v as Record<string, unknown>;
    const pick = (key: string): number | undefined => {
      const n = Number(o[key]);
      return Number.isFinite(n) ? n : undefined;
    };
    out[k] = {
      ...(pick('ownPaid') !== undefined ? { ownPaid: pick('ownPaid') } : {}),
      ...(pick('allowancePaid') !== undefined ? { allowancePaid: pick('allowancePaid') } : {}),
      ...(pick('ownBack') !== undefined ? { ownBack: pick('ownBack') } : {}),
      ...(pick('allowBack') !== undefined ? { allowBack: pick('allowBack') } : {}),
      ...(pick('ownRefunded') !== undefined ? { ownRefunded: pick('ownRefunded') } : {}),
      ...(pick('allowanceRefunded') !== undefined ? { allowanceRefunded: pick('allowanceRefunded') } : {}),
    };
  }
  return Object.keys(out).length ? out : undefined;
}

export interface LocatedReceipt {
  filePath: string;
  file: string;
  source: 'receipts' | 'failed';
  receipt: TerminalReceiptRecord;
}

/** 读所有 Life 侧终态回执（含旧 failed 兼容）。只读，不修改任何文件。 */
export function readTerminalReceipts(dataDir: string): LocatedReceipt[] {
  const out: LocatedReceipt[] = [];
  const receiptsDir = join(dataDir, LIFE_PENDING_DIR, LIFE_PENDING_RECEIPTS_DIR);
  try {
    for (const file of readdirSync(receiptsDir).filter((n) => n.endsWith('.json')).sort()) {
      const filePath = join(receiptsDir, file);
      try {
        const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
        // 单 41：只认精确的终态。未知/缺失/损坏的 status 一律跳过并告警，
        // 保留原文件现场（不归档、不入账），绝不把一张没结论的票当成 applied。
        if (raw?.status !== 'applied' && raw?.status !== 'rejected') {
          console.warn(`[life-pending] 回执 ${file} 的 status 不是 applied/rejected（${String(raw?.status)}），跳过等待核查。`);
          continue;
        }
        const pendingId = typeof raw?.pendingId === 'string' && raw.pendingId
          ? raw.pendingId
          : file.replace(/\.json$/, '');
        const status = raw.status;
        const nightShares = normalizeNightShares(raw?.nightShares);
        out.push({
          filePath,
          file,
          source: 'receipts',
          receipt: {
            pendingId,
            kind: typeof raw?.kind === 'string' ? raw.kind : '',
            status,
            ...(typeof raw?.stayKey === 'string' && raw.stayKey ? { stayKey: raw.stayKey } : {}),
            ...(Number.isFinite(Number(raw?.changeVersion)) ? { changeVersion: Number(raw.changeVersion) } : {}),
            ...(typeof raw?.compKey === 'string' && raw.compKey ? { compKey: raw.compKey } : {}),
            ...(typeof raw?.refundKey === 'string' && raw.refundKey ? { refundKey: raw.refundKey } : {}),
            ...(Array.isArray(raw?.nightDateKeys)
              ? { nightDateKeys: (raw.nightDateKeys as unknown[]).filter((x): x is string => typeof x === 'string') }
              : {}),
            ...(nightShares ? { nightShares } : {}),
            ...(Number.isFinite(Number(raw?.ownPaid)) ? { ownPaid: Number(raw.ownPaid) } : {}),
            ...(Number.isFinite(Number(raw?.allowancePaid)) ? { allowancePaid: Number(raw.allowancePaid) } : {}),
            ...(Number.isFinite(Number(raw?.ownBack)) ? { ownBack: Number(raw.ownBack) } : {}),
            ...(Number.isFinite(Number(raw?.allowBack)) ? { allowBack: Number(raw.allowBack) } : {}),
            ...(typeof raw?.reason === 'string' && raw.reason ? { reason: raw.reason } : {}),
            ...(Number.isFinite(Number(raw?.settledAtMs)) ? { settledAtMs: Number(raw.settledAtMs) } : {}),
            ...(raw?.archived === true ? { archived: true } : {}),
            ...(typeof raw?.rollbackRoomTypeId === 'string' && raw.rollbackRoomTypeId
              ? { rollbackRoomTypeId: raw.rollbackRoomTypeId }
              : {}),
          },
        });
      } catch { /* 坏回执留给下次/人工处理 */ }
    }
  } catch { /* 尚无目录 */ }
  const failedDir = join(dataDir, LIFE_PENDING_DIR, 'failed');
  try {
    for (const file of readdirSync(failedDir).filter((n) => n.endsWith('.json')).sort()) {
      const filePath = join(failedDir, file);
      try {
        const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, unknown>;
        const pendingId = typeof raw?.id === 'string' && raw.id ? raw.id : file.replace(/\.json$/, '');
        out.push({
          filePath,
          file,
          source: 'failed',
          receipt: {
            pendingId,
            kind: typeof raw?.kind === 'string' ? raw.kind : 'travel_basic',
            status: 'rejected',
            ...(typeof raw?.stayKey === 'string' && raw.stayKey ? { stayKey: raw.stayKey } : {}),
            ...(Number.isFinite(Number(raw?.changeVersion)) ? { changeVersion: Number(raw.changeVersion) } : {}),
            ...(typeof raw?.failedReason === 'string' && raw.failedReason ? { reason: raw.failedReason } : {}),
            ...(typeof raw?.rollbackRoomTypeId === 'string' && raw.rollbackRoomTypeId
              ? { rollbackRoomTypeId: raw.rollbackRoomTypeId }
              : {}),
          },
        });
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return out;
}

/**
 * 单 41 退修：存量已走旧 `life-spend/<id>.json` 渠道的查询（只读）。
 * 旧渠道只写 `life-spend-settled.json` 简表，不产 receipts；严禁换渠道盲重扣。
 */
export function readLegacySpendStatus(
  dataDir: string,
  id: string,
): { inLegacyFile: boolean; settled?: 'applied' | 'rejected'; reason?: string } {
  let inLegacyFile = false;
  try { inLegacyFile = existsSync(join(dataDir, 'life-spend', `${id}.json`)); } catch { /* ignore */ }
  try {
    const raw = JSON.parse(readFileSync(join(dataDir, 'life-spend-settled.json'), 'utf8')) as { settled?: unknown };
    const list = Array.isArray(raw?.settled) ? raw.settled : [];
    for (const item of list) {
      const o = item as { id?: unknown; status?: unknown; reason?: unknown };
      if (o?.id !== id) continue;
      const status = o.status === 'applied' || o.status === 'rejected' ? o.status : undefined;
      return { inLegacyFile, ...(status ? { settled: status } : {}), ...(typeof o.reason === 'string' && o.reason ? { reason: o.reason } : {}) };
    }
  } catch { /* 没有简表 */ }
  return { inLegacyFile };
}

/** 从 Life 的 pendingPayments 读取某笔票的实付份额（只读）；旧渠道也记在这里。 */
export function readLifePendingPaymentShares(
  dataDir: string,
  id: string,
): { ownPaid?: number; allowancePaid?: number; ownRefunded?: number; allowanceRefunded?: number } | null {
  try {
    const raw = JSON.parse(readFileSync(join(dataDir, 'life-state.json'), 'utf8')) as Record<string, unknown>;
    const pp = (raw?.pendingPayments as Record<string, unknown> | undefined)?.[id];
    if (!pp || typeof pp !== 'object') return null;
    const o = pp as Record<string, unknown>;
    const num = (v: unknown): number | undefined =>
      typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined;
    const out = {
      ...(num(o.ownPaid) !== undefined ? { ownPaid: num(o.ownPaid) } : {}),
      ...(num(o.allowancePaid) !== undefined ? { allowancePaid: num(o.allowancePaid) } : {}),
      ...(num(o.ownRefunded) !== undefined ? { ownRefunded: num(o.ownRefunded) } : {}),
      ...(num(o.allowanceRefunded) !== undefined ? { allowanceRefunded: num(o.allowanceRefunded) } : {}),
    };
    return Object.keys(out).length ? out : null;
  } catch { return null; }
}

export type LifePendingPaymentEvidence =
  | { status: 'none' }
  | { status: 'paid'; ownPaid: number; allowancePaid: number }
  | { status: 'conflict'; reason: string };

/**
 * 单 41 退修：按长期支付 ID 查 Life 持久 pendingPayments 台账，核对来源（travel_basic）与金额。
 * 旧 life-spend 简表和 Life 的 120 条判重都会被后续支付滚掉，但 pendingPayments 不会；
 * 补票前和旧渠道核账前必须查这里，避免把已扣过的存量票换渠道再扣一遍。
 * 证据冲突/损坏时返回 conflict，由调用方暂停核账并保留原记录。
 */
export function readLifePendingPaymentEvidence(
  dataDir: string,
  id: string,
  expectedAmount?: number,
): LifePendingPaymentEvidence {
  if (!id) return { status: 'none' };
  const file = join(dataDir, 'life-state.json');
  if (!existsSync(file)) return { status: 'none' };
  let raw: Record<string, unknown>;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { status: 'conflict', reason: 'life-state.json 格式损坏' };
    }
    raw = parsed as Record<string, unknown>;
  } catch {
    return { status: 'conflict', reason: 'life-state.json 读取失败' };
  }
  const pp = raw.pendingPayments;
  if (pp === undefined || pp === null) return { status: 'none' };
  if (typeof pp !== 'object' || Array.isArray(pp)) {
    return { status: 'conflict', reason: 'pendingPayments 格式损坏' };
  }
  const rec = (pp as Record<string, unknown>)[id];
  if (rec === undefined) return { status: 'none' };
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) {
    return { status: 'conflict', reason: '支付台账记录损坏' };
  }
  const o = rec as Record<string, unknown>;
  if (typeof o.id === 'string' && o.id && o.id !== id) {
    return { status: 'conflict', reason: '支付台账 ID 不一致' };
  }
  /* 来源校验：新 life-pending 渠道是 travel_basic；旧 life-spend 渠道入账记 kind=spend。 */
  if (o.kind !== 'travel_basic' && o.kind !== 'spend') {
    return { status: 'conflict', reason: `支付来源不是交通票（${typeof o.kind === 'string' ? o.kind : '缺失'}）` };
  }
  const ownPaid = o.ownPaid;
  const allowancePaid = o.allowancePaid;
  if (typeof ownPaid !== 'number' || !Number.isFinite(ownPaid) || ownPaid < 0
    || typeof allowancePaid !== 'number' || !Number.isFinite(allowancePaid) || allowancePaid < 0) {
    return { status: 'conflict', reason: '支付份额非法' };
  }
  const ownC = Math.round(ownPaid * 100);
  const allowC = Math.round(allowancePaid * 100);
  if (ownC + allowC <= 0) return { status: 'conflict', reason: '支付金额为零' };
  if (expectedAmount !== undefined) {
    if (typeof expectedAmount !== 'number' || !Number.isFinite(expectedAmount) || expectedAmount <= 0) {
      return { status: 'conflict', reason: '票面金额未知' };
    }
    if (ownC + allowC !== Math.round(expectedAmount * 100)) {
      return { status: 'conflict', reason: `支付金额 ${(ownC + allowC) / 100} 与票面 ${expectedAmount} 不一致` };
    }
  }
  return { status: 'paid', ownPaid: ownC / 100, allowancePaid: allowC / 100 };
}

/**
 * 交通购票/租车票走可回执的 `life-pending/` 渠道（Life 会写 receipts/<id>.json 分账终态）。
 * 稳定 ID 幂等：已有票文件、已有终态回执、或旧 life-spend 渠道已出现该 ID 时一律不再写。
 */
export function writeTransportBuyTicket(
  dataDir: string,
  id: string,
  amount: number,
  note: string,
  atIso: string,
): boolean {
  if (!Number.isFinite(amount) || amount <= 0) return false;
  if (existsSync(pendingTicketPath(dataDir, id))) return false;
  if (readTerminalReceipts(dataDir).some((l) => l.receipt.pendingId === id)) return false;
  const legacy = readLegacySpendStatus(dataDir, id);
  if (legacy.inLegacyFile || legacy.settled) return false;
  // 单 41 退修：长期 pendingPayments 已有同 ID 同来源同金额的支付记录（或证据冲突）时绝不重投。
  if (readLifePendingPaymentEvidence(dataDir, id, amount).status !== 'none') return false;
  writePendingTicket(dataDir, {
    id,
    at: atIso,
    source: 'journey',
    kind: 'travel_basic',
    amount: Math.round(amount),
    note: String(note || '').slice(0, 60),
  });
  return true;
}

/** 归档/清理已消费回执文件：先 persist 成功后再调用。 */
export function archiveConsumedReceipt(dataDir: string, filePath: string, source: 'receipts' | 'failed'): void {
  try {
    if (source === 'receipts') {
      const dir = join(dataDir, LIFE_PENDING_DIR, LIFE_PENDING_RECEIPTS_DIR);
      const done = join(dir, LIFE_PENDING_DONE_DIR);
      mkdirSync(done, { recursive: true });
      const base = filePath.split(/[\\/]/).pop() ?? `receipt-${Date.now()}.json`;
      const target = join(done, base);
      try { if (existsSync(target)) unlinkSync(target); } catch { /* ignore */ }
      renameSync(filePath, target);
    } else {
      unlinkSync(filePath);
    }
  } catch {
    try { unlinkSync(filePath); } catch { /* ignore */ }
  }
}
