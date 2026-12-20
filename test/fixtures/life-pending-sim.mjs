/**
 * 单 37 测试夹具：按「单 36 v4 + 单 37」契约模拟 Life 侧 `life-pending` 结算器。
 *
 * 关键契约（供 Journey side 测试真实文件/重启/崩溃注入）：
 * - 终态记录 pendingReceiptRecords 与原支付台账/钱包变更在同一次 store.save() 原子落盘；
 * - 先 save 成功，再写可重读回执 receipts/<pendingId>.json，最后归档原票；
 * - 启动/重扫遇到 pendingReceiptRecords 已有终态 pendingId：严禁重算/重扣，只幂等补写回执再归档；
 * - processedChargeKeys / processedRefundKeys 持久判重且不受 spendApplied 120 条裁切影响；
 * - pendingReceiptRecords 中尚未写出回执的记录永不被 120 条裁切清理。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SIM_FILE = 'life-state-sim.json';
const PENDING_DIR = 'life-pending';
const RECEIPTS_DIR = 'receipts';
const DONE_DIR = 'done';

function atomicWrite(file, data) {
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 6)}`;
  writeFileSync(tmp, data, 'utf8');
  renameSync(tmp, file);
}

export function simStatePath(dir) { return join(dir, SIM_FILE); }

export function initSimState(dir, { ownCash = 5000, allowanceCash = 5000 } = {}) {
  mkdirSync(dir, { recursive: true });
  const state = {
    version: 1,
    updatedAt: new Date().toISOString(),
    money: { ownCash, allowanceCash, spent: 0 },
    processedChargeKeys: [],
    processedRefundKeys: [],
    spendApplied: [],
    pendingPayments: {},
    pendingReceiptRecords: {},
  };
  atomicWrite(simStatePath(dir), JSON.stringify(state, null, 2));
  return state;
}

export function loadSimState(dir) {
  return JSON.parse(readFileSync(simStatePath(dir), 'utf8'));
}

export function saveSimState(dir, state) {
  state.updatedAt = new Date().toISOString();
  atomicWrite(simStatePath(dir), JSON.stringify(state, null, 2));
}

function splitAmount(amount, keys) {
  const out = {};
  if (!keys.length) return out;
  const base = Math.floor(amount / keys.length);
  let rem = amount - base * keys.length;
  for (const k of keys) {
    out[k] = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem -= 1;
  }
  return out;
}

function receiptPath(dir, id) { return join(dir, PENDING_DIR, RECEIPTS_DIR, `${id}.json`); }

export function writeReceiptFile(dir, rec) {
  const file = receiptPath(dir, rec.pendingId);
  mkdirSync(join(dir, PENDING_DIR, RECEIPTS_DIR), { recursive: true });
  atomicWrite(file, JSON.stringify(rec, null, 2));
  return file;
}

function archiveTicket(dir, file) {
  try {
    const done = join(dir, PENDING_DIR, DONE_DIR);
    mkdirSync(done, { recursive: true });
    renameSync(join(dir, PENDING_DIR, file), join(done, file));
  } catch { /* ignore */ }
}

function clipSpendApplied(state) {
  state.spendApplied = state.spendApplied.slice(-120);
  // 未写出回执/未交付的 pendingReceiptRecords 永久保留，不受 120 条裁切。
  // 已归档的也只在数量很大时裁剪且保留最近 500 条，便于测试核验。
  const ids = Object.keys(state.pendingReceiptRecords);
  if (ids.length > 1000) {
    for (const id of ids.slice(0, ids.length - 1000)) {
      if (state.pendingReceiptRecords[id]?.archived === true) delete state.pendingReceiptRecords[id];
    }
  }
}

function findTicketFile(dir, id) {
  const p = join(dir, PENDING_DIR, `${id}.json`);
  return existsSync(p) ? `${id}.json` : null;
}

/** 应用一张 travel_basic / travel_refund 票，返回终态记录；不写回执。 */
function applyTicket(state, ticket, nowMs) {
  const id = ticket.id;
  const kind = ticket.kind === 'travel_refund' ? 'travel_refund' : 'travel_basic';
  const base = {
    pendingId: id,
    kind,
    stayKey: ticket.stayKey,
    changeVersion: ticket.changeVersion,
    ...(ticket.compKey ? { compKey: ticket.compKey } : {}),
    ...(ticket.refundKey ? { refundKey: ticket.refundKey } : {}),
    ...(Array.isArray(ticket.nightDateKeys) ? { nightDateKeys: [...ticket.nightDateKeys] } : {}),
    ...(ticket.rollbackRoomTypeId ? { rollbackRoomTypeId: ticket.rollbackRoomTypeId } : {}),
    settledAtMs: nowMs,
  };

  if (kind === 'travel_basic') {
    const bizKey = ticket.compKey || id;
    const amount = Math.round(Number(ticket.amount) || 0);
    // 持久判重：compKey（或票 id）已在 processedChargeKeys → 不再扣钱。
    if (state.processedChargeKeys.includes(bizKey) || state.spendApplied.includes(id)) {
      return { ...base, status: 'applied', ownPaid: 0, allowancePaid: 0, nightShares: {} };
    }
    const availOwn = Math.max(0, Math.round(state.money.ownCash));
    const availAll = Math.max(0, Math.round(state.money.allowanceCash));
    const pay = Math.min(amount, availOwn + availAll);
    if (!(pay > 0) && amount > 0) {
      return { ...base, status: 'rejected', reason: 'INSUFFICIENT_FUNDS' };
    }
    const ownPaid = Math.min(pay, availOwn);
    const allowancePaid = pay - ownPaid;
    state.money.ownCash = availOwn - ownPaid;
    state.money.allowanceCash = availAll - allowancePaid;
    state.money.spent = (state.money.spent || 0) + pay;
    const keys = Array.isArray(ticket.nightDateKeys) && ticket.nightDateKeys.length ? ticket.nightDateKeys : [null];
    const ownShares = splitAmount(ownPaid, keys);
    const allowShares = splitAmount(allowancePaid, keys);
    const nightShares = {};
    for (const k of keys) {
      if (k == null) continue;
      nightShares[k] = { ownPaid: ownShares[k], allowancePaid: allowShares[k] };
    }
    // 原支付台账（保留逐夜逐账户份额，不因 spendApplied 裁切丢失未结退差引用）。
    state.pendingPayments[id] = {
      scope: 'basic_living',
      ownPaid,
      allowancePaid,
      ownRefunded: 0,
      allowanceRefunded: 0,
      totalRefunded: 0,
      refundKeys: [],
      ...(Object.keys(nightShares).length ? { nightShares } : {}),
      ...(ticket.compKey ? { compKey: ticket.compKey } : {}),
      atMs: nowMs,
    };
    state.processedChargeKeys.push(bizKey);
    if (state.processedChargeKeys.length > 2000) state.processedChargeKeys = state.processedChargeKeys.slice(-2000);
    state.spendApplied.push(id);
    clipSpendApplied(state);
    return {
      ...base,
      status: 'applied',
      ownPaid,
      allowancePaid,
      ...(Object.keys(nightShares).length ? { nightShares } : {}),
    };
  }

  // travel_refund
  const bizKey = ticket.refundKey || id;
  const amount = Math.round(Number(ticket.amount) || 0);
  if (state.processedRefundKeys.includes(bizKey) || state.spendApplied.includes(id)) {
    return { ...base, status: 'applied', ownBack: 0, allowBack: 0, nightShares: {} };
  }
  if (!(amount > 0)) return { ...base, status: 'rejected', reason: 'INVALID_REFUND_AMOUNT' };
  const refs = Array.isArray(ticket.paymentRefs) ? ticket.paymentRefs : [];
  if (refs.length) {
    // 严格校验本地支付 ID 与重复 (pendingId, dateKey)
    const seen = new Set();
    for (const r of refs) {
      if (!r || typeof r.pendingId !== 'string' || !r.pendingId) {
        return { ...base, status: 'rejected', reason: 'MISSING_LOCAL_PAYMENT_ID' };
      }
      const k = `${r.pendingId}|${r.dateKey ?? ''}`;
      if (seen.has(k)) return { ...base, status: 'rejected', reason: 'DUPLICATE_PAYMENT_REF' };
      seen.add(k);
      const rec = state.pendingPayments[r.pendingId];
      if (!rec) return { ...base, status: 'rejected', reason: 'UNKNOWN_PAYMENT_REF' };
      if (r.dateKey && rec.nightShares && rec.nightShares[r.dateKey]) {
        const ns = rec.nightShares[r.dateKey];
        const ownAvail = Math.max(0, (ns.ownPaid || 0) - (ns.ownRefunded || 0));
        const allAvail = Math.max(0, (ns.allowancePaid || 0) - (ns.allowanceRefunded || 0));
        if (!(ownAvail + allAvail > 0)) return { ...base, status: 'rejected', reason: 'NO_REFUNDABLE_BALANCE' };
      } else {
        const ownAvail = Math.max(0, (rec.ownPaid || 0) - (rec.ownRefunded || 0));
        const allAvail = Math.max(0, (rec.allowancePaid || 0) - (rec.allowanceRefunded || 0));
        if (!(ownAvail + allAvail > 0)) return { ...base, status: 'rejected', reason: 'NO_REFUNDABLE_BALANCE' };
      }
    }
  } else {
    return { ...base, status: 'rejected', reason: 'MISSING_PAYMENT_REFS' };
  }
  let rem = amount;
  let ownBack = 0;
  let allowBack = 0;
  const nightBack = {};
  for (const r of refs) {
    if (rem <= 0) break;
    const rec = state.pendingPayments[r.pendingId];
    const ns = r.dateKey && rec.nightShares ? rec.nightShares[r.dateKey] : null;
    const ownAvail = ns
      ? Math.max(0, (ns.ownPaid || 0) - (ns.ownRefunded || 0))
      : Math.max(0, (rec.ownPaid || 0) - (rec.ownRefunded || 0));
    const allAvail = ns
      ? Math.max(0, (ns.allowancePaid || 0) - (ns.allowanceRefunded || 0))
      : Math.max(0, (rec.allowancePaid || 0) - (rec.allowanceRefunded || 0));
    const refAvail = ownAvail + allAvail;
    if (!(refAvail > 0)) continue;
    const take = Math.min(rem, refAvail);
    // 按该 ref 账户份额比例拆分，整数确定性（余数给 own）
    const ownTake = Math.min(ownAvail, Math.max(0, refAvail === 0 ? 0 : Math.round((take * ownAvail) / refAvail)));
    const allTake = Math.min(allAvail, take - ownTake);
    const finalOwn = ownTake;
    const finalAll = allTake + (take - ownTake - allTake);
    ownBack += finalOwn;
    allowBack += finalAll;
    rec.ownRefunded = (rec.ownRefunded || 0) + finalOwn;
    rec.allowanceRefunded = (rec.allowanceRefunded || 0) + finalAll;
    rec.totalRefunded = (rec.totalRefunded || 0) + take;
    if (!Array.isArray(rec.refundKeys)) rec.refundKeys = [];
    rec.refundKeys.push(bizKey);
    if (ns) {
      ns.ownRefunded = (ns.ownRefunded || 0) + finalOwn;
      ns.allowanceRefunded = (ns.allowanceRefunded || 0) + finalAll;
      const nrec = nightBack[r.dateKey] || { ownRefunded: 0, allowanceRefunded: 0 };
      nrec.ownRefunded += finalOwn;
      nrec.allowanceRefunded += finalAll;
      nightBack[r.dateKey] = nrec;
    }
    rem -= take;
  }
  if (rem > 0) {
    // 理论上已在上方校验拦截；保险回滚（本测试里不触发）。
    return { ...base, status: 'rejected', reason: 'REFUND_EXCEEDS_AVAILABLE' };
  }
  state.money.ownCash = Math.round(state.money.ownCash) + ownBack;
  state.money.allowanceCash = Math.round(state.money.allowanceCash) + allowBack;
  state.money.spent = Math.max(0, (state.money.spent || 0) - amount);
  state.processedRefundKeys.push(bizKey);
  if (state.processedRefundKeys.length > 2000) state.processedRefundKeys = state.processedRefundKeys.slice(-2000);
  state.spendApplied.push(id);
  clipSpendApplied(state);
  return {
    ...base,
    status: 'applied',
    ownBack,
    allowBack,
    ...(Object.keys(nightBack).length ? { nightShares: nightBack } : { nightShares: {} }),
  };
}

/**
 * 处理 life-pending 根目录下所有票。
 * opts.crashAfterSaveForId?: string  —— 当某票 state 已 save、回执尚未写出时调用 opts.onCrash()（可 process.exit(1)）
 * opts.nowMs?: number
 */
export function processPendingTickets(dir, opts = {}) {
  const pendingDir = join(dir, PENDING_DIR);
  let files = [];
  try { files = readdirSync(pendingDir).filter((n) => n.endsWith('.json')).sort(); } catch { return { processed: 0, recovered: 0 }; }
  let processed = 0;
  let recovered = 0;
  const nowMs = opts.nowMs ?? Date.now();
  for (const file of files) {
    const full = join(pendingDir, file);
    let ticket;
    try { ticket = JSON.parse(readFileSync(full, 'utf8')); } catch { continue; }
    const id = String(ticket.id || file.replace(/\.json$/, ''));
    const state = loadSimState(dir);
    state.pendingReceiptRecords = state.pendingReceiptRecords || {};

    // 1) 已有终态记录：严禁重新计算/二次扣款，只幂等补写回执再归档原票。
    const existing = state.pendingReceiptRecords[id];
    if (existing) {
      const rec = { ...existing, pendingId: id, archived: true };
      if (opts.crashAfterSaveForId === id) {
        // 注：此时 state 已包含该终态记录（上次保存），直接模拟写出回执前中断。
        opts.onCrash?.();
        continue;
      }
      // 先把 archived 标记与幂等写回执分开：写回执成功后置 archived=true 并保存
      writeReceiptFile(dir, { ...existing, pendingId: id });
      state.pendingReceiptRecords[id] = { ...existing, archived: true };
      clipSpendApplied(state);
      saveSimState(dir, state);
      archiveTicket(dir, file);
      recovered += 1;
      processed += 1;
      continue;
    }

    // 2) 新票：内存中原子结算 → 同一状态对象写入 pendingReceiptRecords → save → 写回执 → 归档。
    const rec = applyTicket(state, ticket, nowMs);
    const stored = { ...rec, pendingId: id, archived: false };
    state.pendingReceiptRecords[id] = stored;
    clipSpendApplied(state);
    saveSimState(dir, state); // 同次存盘：钱包/台账/终态记录一起落盘

    if (opts.crashAfterSaveForId === id) {
      opts.onCrash?.(); // 真实崩溃注入：save 成功、回执尚未写出
      continue;
    }
    writeReceiptFile(dir, stored);
    state.pendingReceiptRecords[id] = { ...stored, archived: true };
    saveSimState(dir, state);
    archiveTicket(dir, file);
    processed += 1;
  }
  return { processed, recovered };
}

/** 直接写入一张票并走结算（用于测试制造 >120 条其他交易或回执）。 */
export function submitTicket(dir, ticket, opts = {}) {
  mkdirSync(join(dir, PENDING_DIR), { recursive: true });
  atomicWrite(join(dir, PENDING_DIR, `${ticket.id}.json`), JSON.stringify(ticket, null, 2));
  return processPendingTickets(dir, opts);
}
