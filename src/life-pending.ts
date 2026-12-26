/**
 * 二期 DLC 单 37：统一 `life-pending/` 渠道（Journey 侧契约）。
 *
 * Journey 只写 `{dataDir}/life-pending/<pendingId>.json`（ticket），
 * 只读 `{dataDir}/life-pending/receipts/*.json`（Life 写出的可重读终态回执）
 * 与旧版 `{dataDir}/life-pending/failed/*.json`（回退兼容）。
 * `life-state.json` / `life-public.json` 始终只由 Life 写。
 */
import {
  existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync,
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
  source?: string;
  amount?: number;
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
            ...(typeof raw?.source === 'string' && raw.source.trim() ? { source: raw.source.trim() } : {}),
            ...(Number.isFinite(Number(raw?.amount)) ? { amount: Number(raw.amount) } : {}),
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
  const term = readLifePaymentTerminal(dataDir, id);
  if (term.status === 'terminal') {
    return { inLegacyFile, settled: 'rejected', reason: reason_for_terminal(term.terminalStatus, term.reason) };
  }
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

function resolveLifeOrigin(
  kindRaw: unknown,
  sourceRaw: unknown,
): { ok: true; channel: 'legacy' | 'journey'; kind: string; source?: string } | { ok: false; reason: string } {
  const kind = typeof kindRaw === 'string' ? kindRaw.trim() : '';
  const source = typeof sourceRaw === 'string' ? sourceRaw.trim() : '';
  let sourceChannel: 'legacy' | 'journey' | null = null;
  if (source) {
    if (source === 'legacy_spend' || source === 'life-spend') sourceChannel = 'legacy';
    else if (source === 'journey' || source === 'life-pending') sourceChannel = 'journey';
    else return { ok: false, reason: `来源渠道不明（${source}）` };
  }
  if (!kind) return { ok: false, reason: source ? `支付缺少可靠 kind（来源 ${source}）` : '支付来源与 kind 均缺失' };
  if (kind === 'refund' || kind === 'travel_refund' || kind === 'invalid') return { ok: false, reason: '记录不是扣款' };
  let kindChannel: 'legacy' | 'journey';
  if (kind === 'spend') kindChannel = 'legacy';
  else if (kind === 'travel_basic' || kind === 'travel_souvenir_small' || kind === 'travel_shopping') kindChannel = 'journey';
  else return { ok: false, reason: `支付 kind 不明（${kind}）` };
  if (sourceChannel && sourceChannel !== kindChannel) return { ok: false, reason: `来源 ${source} 与 kind ${kind} 不一致` };
  return { ok: true, channel: sourceChannel ?? kindChannel, kind, ...(source ? { source } : {}) };
}

function loadLifeState(dataDir: string):
  | { exists: false }
  | { exists: true; ok: true; raw: Record<string, unknown> }
  | { exists: true; ok: false; reason: string } {
  const file = join(dataDir, 'life-state.json');
  if (!existsSync(file)) return { exists: false };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { exists: true, ok: false, reason: 'life-state.json 格式损坏' };
    }
    return { exists: true, ok: true, raw: parsed as Record<string, unknown> };
  } catch {
    return { exists: true, ok: false, reason: 'life-state.json 读取失败' };
  }
}

export type LifePaymentTerminalStatus = 'refunded' | 'cancelled' | 'rejected';
export type LifePaymentTerminalEvidence =
  | { status: 'none' }
  | {
      status: 'terminal';
      terminalStatus: LifePaymentTerminalStatus;
      ownPaid: number;
      allowancePaid: number;
      ownRefunded: number;
      allowanceRefunded: number;
      reason?: string;
    }
  | { status: 'conflict'; reason: string };

let journeyLedgerLinesCache: { file: string; mtimeMs: number; size: number; lines: string[] } | null = null;

function readLifeLedgerLines(dataDir: string): string[] | null {
  const file = join(dataDir, 'life-ledger.jsonl');
  try {
    const st = statSync(file);
    if (journeyLedgerLinesCache && journeyLedgerLinesCache.file === file
      && journeyLedgerLinesCache.mtimeMs === st.mtimeMs && journeyLedgerLinesCache.size === st.size) {
      return journeyLedgerLinesCache.lines;
    }
    const raw = readFileSync(file, 'utf8');
    const lines = raw.split(/\r?\n/);
    journeyLedgerLinesCache = { file, mtimeMs: st.mtimeMs, size: st.size, lines };
    return lines;
  } catch {
    return null;
  }
}

const LIFE_LEDGER_PAYMENT_SOURCES = new Set(['journey', 'life-pending', 'legacy_spend', 'life-spend']);

/** 单 41 退修：账本历史行的来源须与支付来源同口径；缺 source 的旧行兼容，显式非字符串/未知来源拒绝。 */
function lifeLedgerPaymentSourceOk(raw: unknown): boolean {
  if (raw === undefined) return true;
  if (typeof raw !== 'string') return false;
  const s = raw.trim();
  if (!s) return true;
  return LIFE_LEDGER_PAYMENT_SOURCES.has(s);
}

/** 支出行的 id 只能是 spend-<支付ID> 或 pending-out-<支付ID>；返回其指向的支付 ID。 */
function lifeChargeRowSuffix(rowId: string): string | null {
  if (rowId.startsWith('spend-')) return rowId.slice('spend-'.length);
  if (rowId.startsWith('pending-out-')) return rowId.slice('pending-out-'.length);
  return null;
}

function readLifeLedgerPaymentHistory(
  dataDir: string,
  id: string,
  expectedAmount?: number,
): { status: 'none' } | { status: 'refunded'; ownPaid: number; allowancePaid: number; ownRefunded: number; allowanceRefunded: number } | { status: 'conflict'; reason: string } {
  if (!id) return { status: 'none' };
  const lines = readLifeLedgerLines(dataDir);
  if (!lines) return { status: 'none' };
  const cents = (v: unknown): number | null => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return null;
    const c = Math.round(v * 100);
    return Number.isSafeInteger(c) ? c : null;
  };
  const charges: { own: number; allow: number; amount: number }[] = [];
  const refunds: { own: number; allow: number }[] = [];
  let conflictReason: string | null = null;
  const markConflict = (reason: string): void => { if (!conflictReason) conflictReason = reason; };
  const refundIds = new Set<string>();
  const refundPendingIds = new Set<string>();
  for (const line of lines) {
    if (!line || !line.includes(id)) continue;
    let row: Record<string, unknown>;
    try {
      const parsed = JSON.parse(line);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      row = parsed as Record<string, unknown>;
    } catch {
      markConflict('相关账本行损坏或金额不自洽');
      continue;
    }
    const rowIdRaw = row.id;
    const rowIdBad = rowIdRaw !== undefined && typeof rowIdRaw !== 'string';
    const rowId = typeof rowIdRaw === 'string' ? rowIdRaw.trim() : '';
    const pendingIdRaw = row.pendingId;
    const pendingIdBad = pendingIdRaw !== undefined && typeof pendingIdRaw !== 'string';
    const pendingId = typeof pendingIdRaw === 'string' ? pendingIdRaw.trim() : '';
    const refPendingId = typeof row.refPendingId === 'string' ? row.refPendingId.trim() : '';
    const chargeSuffix = rowId ? lifeChargeRowSuffix(rowId) : null;
    const chargeRelated = row.kind === 'expense' && (pendingId === id || chargeSuffix === id);
    if (chargeRelated) {
      if (rowIdBad || !rowId || chargeSuffix !== id) {
        markConflict('支出行 ID 与支付 ID 不一致');
        continue;
      }
      if (pendingIdBad || (pendingId && pendingId !== id)) {
        markConflict('支出行 pendingId 与支付 ID 不一致');
        continue;
      }
      if (!lifeLedgerPaymentSourceOk(row.source)) {
        markConflict('支出行来源非法');
        continue;
      }
      const ownDelta = cents(row.ownDelta);
      const allowDelta = cents(row.allowanceDelta);
      const amount = cents(row.amount);
      if (ownDelta === null || allowDelta === null || amount === null
        || ownDelta > 0 || allowDelta > 0 || !(amount > 0) || -ownDelta + -allowDelta !== amount) {
        markConflict('相关账本行损坏或金额不自洽');
        continue;
      }
      charges.push({ own: -ownDelta, allow: -allowDelta, amount });
      continue;
    }
    if (row.kind === 'income' && refPendingId === id) {
      if (rowIdBad || !rowId) {
        markConflict('退款行缺少唯一标识');
        continue;
      }
      if (pendingIdBad) {
        markConflict('退款行 pendingId 非法');
        continue;
      }
      /* 单 41：已知 pending-refund-<req.id> 格式必须与显式 pendingId 严格自洽；旧格式行保持兼容。 */
      if (rowId.startsWith('pending-refund-')) {
        const suffix = rowId.slice('pending-refund-'.length);
        if (!suffix || !pendingId || rowId !== `pending-refund-${pendingId}`) {
          markConflict('退款行 ID 与 pendingId 绑定不一致');
          continue;
        }
      }
      if (!lifeLedgerPaymentSourceOk(row.source)) {
        markConflict('退款行来源非法');
        continue;
      }
      const ownDelta = cents(row.ownDelta);
      const allowDelta = cents(row.allowanceDelta);
      const amount = cents(row.amount);
      if (ownDelta === null || allowDelta === null || amount === null
        || ownDelta < 0 || allowDelta < 0 || !(amount > 0) || ownDelta + allowDelta !== amount) {
        markConflict('相关账本行损坏或金额不自洽');
        continue;
      }
      if (refundIds.has(rowId)) {
        markConflict('同一退款标识重复出现');
        continue;
      }
      if (pendingId && refundPendingIds.has(pendingId)) {
        markConflict('同一退款 pendingId 重复出现');
        continue;
      }
      refundIds.add(rowId);
      if (pendingId) refundPendingIds.add(pendingId);
      refunds.push({ own: ownDelta, allow: allowDelta });
    }
  }
  if (conflictReason) return { status: 'conflict', reason: conflictReason };
  if (!charges.length && !refunds.length) return { status: 'none' };
  if (!charges.length) return { status: 'conflict', reason: '只有退款入账记录，缺少原支付支出记录' };
  if (charges.length > 1) return { status: 'conflict', reason: '同一支付存在多条原支出记录' };
  const charge = charges[0];
  let ownRefC = 0;
  let allowRefC = 0;
  for (const r of refunds) { ownRefC += r.own; allowRefC += r.allow; }
  if (ownRefC > charge.own || allowRefC > charge.allow) return { status: 'conflict', reason: '历史退款超过原支付分账' };
  if (ownRefC !== charge.own || allowRefC !== charge.allow || (ownRefC + allowRefC) <= 0) {
    return { status: 'conflict', reason: '历史退款未按原分账逐账户退足' };
  }
  const ownPaid = charge.own / 100;
  const allowancePaid = charge.allow / 100;
  if (expectedAmount !== undefined) {
    if (typeof expectedAmount !== 'number' || !Number.isFinite(expectedAmount) || expectedAmount <= 0) {
      return { status: 'conflict', reason: '票面金额未知' };
    }
    if (Math.abs(Math.round((ownPaid + allowancePaid) * 100) / 100 - Math.round(expectedAmount * 100) / 100) > 0.005) {
      return { status: 'conflict', reason: `账本历史金额 ${ownPaid + allowancePaid} 与票面 ${expectedAmount} 不一致` };
    }
  }
  return { status: 'refunded', ownPaid, allowancePaid, ownRefunded: ownPaid, allowanceRefunded: allowancePaid };
}

/** 单 41：读取 Life 持久已退/撤销终态台账（pendingPaymentTerminals），并校验来源/分账/金额；缺台账时查账本历史证据。 */
export function readLifePaymentTerminal(
  dataDir: string,
  id: string,
  expectedAmount?: number,
): LifePaymentTerminalEvidence {
  if (!id) return { status: 'none' };
  const st = loadLifeState(dataDir);
  let map: unknown;
  if (st.exists) {
    if (!st.ok) return { status: 'conflict', reason: st.reason };
    map = st.raw.pendingPaymentTerminals;
  }
  if (map !== undefined && map !== null && (typeof map !== 'object' || Array.isArray(map))) {
    return { status: 'conflict', reason: 'pendingPaymentTerminals 格式损坏' };
  }
  const rec = map && typeof map === 'object' && !Array.isArray(map)
    ? (map as Record<string, unknown>)[id]
    : undefined;
  if (rec !== undefined) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return { status: 'conflict', reason: '支付终态记录损坏' };
    const o = rec as Record<string, unknown>;
    if (typeof o.id !== 'string' || o.id !== id) return { status: 'conflict', reason: '支付终态 ID 不一致' };
    const origin = resolveLifeOrigin(o.kind, o.source);
    if (!origin.ok) return { status: 'conflict', reason: `支付终态来源非法（${origin.reason}）` };
    if (o.status !== 'refunded' && o.status !== 'cancelled' && o.status !== 'rejected') {
      return { status: 'conflict', reason: `支付终态状态非法（${String(o.status)}）` };
    }
    const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null);
    const ownPaid = num(o.ownPaid);
    const allowancePaid = num(o.allowancePaid);
    if (ownPaid === null || allowancePaid === null) return { status: 'conflict', reason: '支付终态原分账非法' };
    const paidTotal = Math.round((ownPaid + allowancePaid) * 100) / 100;
    if (!(paidTotal > 0)) return { status: 'conflict', reason: '支付终态原实付为零' };
    const ownRefunded = num(o.ownRefunded);
    const allowanceRefunded = num(o.allowanceRefunded);
    if (ownRefunded === null || allowanceRefunded === null
      || ownRefunded > Math.round(ownPaid * 100) / 100 + 0.005
      || allowanceRefunded > Math.round(allowancePaid * 100) / 100 + 0.005) {
      return { status: 'conflict', reason: '支付终态已退分账非法' };
    }
    if (o.status === 'refunded'
      && (Math.round(ownRefunded * 100) !== Math.round(ownPaid * 100)
        || Math.round(allowanceRefunded * 100) !== Math.round(allowancePaid * 100))) {
      return { status: 'conflict', reason: '支付终态已退分账未逐账户退足' };
    }
    if (o.amount !== undefined) {
      const amt = num(o.amount);
      if (amt === null || Math.abs(amt - paidTotal) > 0.005) return { status: 'conflict', reason: '支付终态金额与分账不一致' };
    }
    if (expectedAmount !== undefined) {
      if (typeof expectedAmount !== 'number' || !Number.isFinite(expectedAmount) || expectedAmount <= 0) {
        return { status: 'conflict', reason: '票面金额未知' };
      }
      if (Math.abs(paidTotal - Math.round(expectedAmount * 100) / 100) > 0.005) {
        return { status: 'conflict', reason: `终态金额 ${paidTotal} 与票面 ${expectedAmount} 不一致` };
      }
    }
    return {
      status: 'terminal',
      terminalStatus: o.status,
      ownPaid,
      allowancePaid,
      ownRefunded,
      allowanceRefunded,
      reason: typeof o.reason === 'string' && o.reason ? o.reason : undefined,
    };
  }
  if (st.exists && st.ok) {
    const pp = st.raw.pendingPayments;
    if (pp !== undefined && pp !== null) {
      if (typeof pp !== 'object' || Array.isArray(pp)) return { status: 'conflict', reason: 'pendingPayments 格式损坏' };
      const pRec = (pp as Record<string, unknown>)[id];
      if (pRec !== undefined) {
        const checked = validateStoredPaymentRecord(pRec, id, expectedAmount);
        if (!checked.ok) {
          const hasIdentityFields = Boolean(pRec && typeof pRec === 'object' && !Array.isArray(pRec)
            && ('id' in (pRec as Record<string, unknown>)
              || 'kind' in (pRec as Record<string, unknown>)
              || 'source' in (pRec as Record<string, unknown>)));
          /* 兼容只有份额的无身份旧夹具：交给回执/证据链路判定；带身份字段却冲突则暂停。 */
          if (hasIdentityFields) return { status: 'conflict', reason: `支付台账记录冲突（${checked.reason}）` };
          return { status: 'none' };
        }
        if (Math.round(checked.ownRefunded * 100) === Math.round(checked.ownPaid * 100)
          && Math.round(checked.allowanceRefunded * 100) === Math.round(checked.allowancePaid * 100)) {
          return {
            status: 'terminal',
            terminalStatus: 'refunded',
            ownPaid: checked.ownPaid,
            allowancePaid: checked.allowancePaid,
            ownRefunded: checked.ownRefunded,
            allowanceRefunded: checked.allowanceRefunded,
          };
        }
        /* 活跃/部分退款的原支付以 pendingPayments 为准，不用账本历史覆盖。 */
        return { status: 'none' };
      }
    }
  }
  const hist = readLifeLedgerPaymentHistory(dataDir, id, expectedAmount);
  if (hist.status === 'conflict') return { status: 'conflict', reason: hist.reason };
  if (hist.status === 'refunded') {
    return {
      status: 'terminal',
      terminalStatus: 'refunded',
      ownPaid: hist.ownPaid,
      allowancePaid: hist.allowancePaid,
      ownRefunded: hist.ownRefunded,
      allowanceRefunded: hist.allowanceRefunded,
    };
  }
  return { status: 'none' };
}

export type LifePendingPaymentEvidence =
  | { status: 'none' }
  | { status: 'paid'; ownPaid: number; allowancePaid: number }
  | {
      status: 'refunded' | 'cancelled' | 'rejected';
      ownPaid: number;
      allowancePaid: number;
      ownRefunded: number;
      allowanceRefunded: number;
      reason?: string;
    }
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
  const st = loadLifeState(dataDir);
  if (!st.exists) return { status: 'none' };
  if (!st.ok) return { status: 'conflict', reason: st.reason };
  const raw = st.raw;
  const pp = raw.pendingPayments;
  const term = readLifePaymentTerminal(dataDir, id, expectedAmount);
  if (term.status === 'conflict') return { status: 'conflict', reason: term.reason };
  if (term.status === 'terminal') {
    if (pp !== undefined && pp !== null) {
      if (typeof pp !== 'object' || Array.isArray(pp)) return { status: 'conflict', reason: 'pendingPayments 格式损坏' };
      const recT = (pp as Record<string, unknown>)[id];
      if (recT !== undefined) {
        const recTerm = validateStoredPaymentRecord(recT, id, expectedAmount);
        if (!recTerm.ok) return { status: 'conflict', reason: `已退终态与支付台账冲突（${recTerm.reason}）` };
        if (Math.abs(recTerm.ownPaid - term.ownPaid) > 0.005 || Math.abs(recTerm.allowancePaid - term.allowancePaid) > 0.005) {
          return { status: 'conflict', reason: '已退终态与支付台账分账不一致' };
        }
      }
    }
    return {
      status: term.terminalStatus,
      ownPaid: term.ownPaid,
      allowancePaid: term.allowancePaid,
      ownRefunded: term.ownRefunded,
      allowanceRefunded: term.allowanceRefunded,
      ...(term.reason ? { reason: term.reason } : {}),
    };
  }
  if (pp === undefined || pp === null) return { status: 'none' };
  if (typeof pp !== 'object' || Array.isArray(pp)) {
    return { status: 'conflict', reason: 'pendingPayments 格式损坏' };
  }
  const rec = (pp as Record<string, unknown>)[id];
  if (rec === undefined) return { status: 'none' };
  const checked = validateStoredPaymentRecord(rec, id, expectedAmount);
  if (!checked.ok) return { status: 'conflict', reason: checked.reason };
  if (Math.round(checked.ownRefunded * 100) === Math.round(checked.ownPaid * 100)
    && Math.round(checked.allowanceRefunded * 100) === Math.round(checked.allowancePaid * 100)) {
    return {
      status: 'refunded',
      ownPaid: checked.ownPaid,
      allowancePaid: checked.allowancePaid,
      ownRefunded: checked.ownRefunded,
      allowanceRefunded: checked.allowanceRefunded,
    };
  }
  return { status: 'paid', ownPaid: checked.ownPaid, allowancePaid: checked.allowancePaid };
}

function reason_for_terminal(status: LifePaymentTerminalStatus, reason?: string): string {
  const base = status === 'refunded' ? 'LIFE_TERMINAL_REFUNDED' : status === 'cancelled' ? 'LIFE_TERMINAL_CANCELLED' : 'LIFE_TERMINAL_REJECTED';
  return reason ? `${base}:${reason}` : base;
}

function validateStoredPaymentRecord(
  rec: unknown,
  expectedId: string,
  expectedAmount?: number,
):
  | { ok: true; ownPaid: number; allowancePaid: number; ownRefunded: number; allowanceRefunded: number }
  | { ok: false; reason: string } {
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return { ok: false, reason: '支付台账记录损坏' };
  const o = rec as Record<string, unknown>;
  if (typeof o.id !== 'string' || o.id !== expectedId) {
    return { ok: false, reason: `支付台账 ID 不一致（${typeof o.id === 'string' ? o.id : '缺失'} / ${expectedId}）` };
  }
  const origin = resolveLifeOrigin(o.kind, o.source);
  if (!origin.ok) return { ok: false, reason: `支付来源非法（${origin.reason}）` };
  if (o.kind !== 'travel_basic' && o.kind !== 'spend') {
    return { ok: false, reason: `支付来源不是交通票（${String(o.kind)}）` };
  }
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null);
  const ownPaid = num(o.ownPaid);
  const allowancePaid = num(o.allowancePaid);
  if (ownPaid === null || allowancePaid === null) return { ok: false, reason: '支付份额非法' };
  const paidTotal = Math.round((ownPaid + allowancePaid) * 100) / 100;
  if (!(paidTotal > 0)) return { ok: false, reason: '支付金额为零' };
  if (expectedAmount !== undefined) {
    if (typeof expectedAmount !== 'number' || !Number.isFinite(expectedAmount) || expectedAmount <= 0) {
      return { ok: false, reason: '票面金额未知' };
    }
    if (Math.abs(paidTotal - Math.round(expectedAmount * 100) / 100) > 0.005) {
      return { ok: false, reason: `支付金额 ${paidTotal} 与票面 ${expectedAmount} 不一致` };
    }
  }
  const ownRefunded = o.ownRefunded === undefined ? 0 : num(o.ownRefunded);
  const allowanceRefunded = o.allowanceRefunded === undefined ? 0 : num(o.allowanceRefunded);
  if (ownRefunded === null || allowanceRefunded === null
    || ownRefunded > ownPaid + 0.005 || allowanceRefunded > allowancePaid + 0.005) {
    return { ok: false, reason: '已退支付份额非法' };
  }
  return { ok: true, ownPaid, allowancePaid, ownRefunded, allowanceRefunded };
}

/** 校验 Life 写出的终态回执与预期票（ID/kind/source/金额/分账）完全一致。 */
export function validateLifeTerminalReceipt(
  rc: TerminalReceiptRecord,
  expected: { id: string; kind: 'travel_basic' | 'travel_refund'; amount?: number },
): { ok: true } | { ok: false; reason: string } {
  if (!rc || typeof rc !== 'object') return { ok: false, reason: '终态回执损坏' };
  if (rc.pendingId !== expected.id) return { ok: false, reason: `回执 ID 不一致（${String(rc.pendingId)} / ${expected.id}）` };
  if (rc.status !== 'applied' && rc.status !== 'rejected') return { ok: false, reason: `回执状态非法（${String(rc.status)}）` };
  if (typeof rc.kind !== 'string' || rc.kind !== expected.kind) {
    return { ok: false, reason: `回执 kind 不一致（${String(rc.kind)} / ${expected.kind}）` };
  }
  const src = typeof rc.source === 'string' ? rc.source.trim() : '';
  if (expected.kind === 'travel_basic') {
    if (src) {
      const origin = resolveLifeOrigin(rc.kind, src);
      if (!origin.ok || origin.channel !== 'journey') return { ok: false, reason: `回执来源非法（${src}）` };
    }
  } else if (src && src !== 'journey' && src !== 'life-pending') {
    return { ok: false, reason: `回执来源非法（${src}）` };
  }
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null);
  const expectedAmt = expected.amount !== undefined && Number.isFinite(expected.amount) ? Math.round(expected.amount * 100) / 100 : undefined;
  if (rc.amount !== undefined) {
    const recAmt = num(rc.amount);
    if (recAmt === null) return { ok: false, reason: '回执金额非法' };
    if (expectedAmt !== undefined && Math.abs(recAmt - expectedAmt) > 0.005) {
      return { ok: false, reason: `回执金额 ${recAmt} 与票面 ${expectedAmt} 不一致` };
    }
  }
  if (expected.kind === 'travel_basic') {
    const hasShares = rc.ownPaid !== undefined || rc.allowancePaid !== undefined;
    if (rc.status === 'applied' && !hasShares) return { ok: false, reason: '回执缺少分账' };
    if (hasShares) {
      const own = num(rc.ownPaid ?? 0);
      const allow = num(rc.allowancePaid ?? 0);
      if (own === null || allow === null) return { ok: false, reason: '回执分账非法' };
      if (rc.status === 'applied') {
        const sum = Math.round((own + allow) * 100) / 100;
        if (expectedAmt !== undefined && Math.abs(sum - expectedAmt) > 0.005) {
          return { ok: false, reason: `回执分账 ${sum} 与票面 ${expectedAmt} 不一致` };
        }
      }
    }
  } else {
    const hasBack = rc.ownBack !== undefined || rc.allowBack !== undefined;
    if (rc.status === 'applied' && !hasBack) return { ok: false, reason: '退款回执缺少分账' };
    if (hasBack) {
      const own = num(rc.ownBack ?? 0);
      const allow = num(rc.allowBack ?? 0);
      if (own === null || allow === null) return { ok: false, reason: '退款回执分账非法' };
      if (rc.status === 'applied') {
        const sum = Math.round((own + allow) * 100) / 100;
        if (expectedAmt !== undefined && Math.abs(sum - expectedAmt) > 0.005) {
          return { ok: false, reason: `退款回执分账 ${sum} 与票面 ${expectedAmt} 不一致` };
        }
      }
    }
  }
  return { ok: true };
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
