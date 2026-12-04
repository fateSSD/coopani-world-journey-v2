/**
 * 房车租赁跨扩展文件桥 —— 「鱼鱼出行（coopani-world-fish-ride）」×「大肥鱼环游世界（coopani-world-journey）」。
 *
 * 契约全文见 `docs/RV_RENTAL_BRIDGE.md`（v2）。
 *
 * ## 三条文件所有权铁律
 *
 * 1. 本模块只写/删 `<dataDir>/rv-rental/requests/*.json`；永不写、不改、不删 `responses/` 与 `ready.json`。
 * 2. 所有写入一律原子化（先写 `.tmp.<pid>` 再 `rename`）。
 * 3. 双时钟分离：`createdAt` / `requestExpiresAt` / `ready.json` 心跳用**真实时钟**；
 *    `pickupAt` / `returnAt` / `returnedAt` 用**世界时钟**（适配 4x / 24x / 240x 倍速）。
 */
import {
  existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

export const RV_SCHEMA = 1;
export const RV_DIR = 'rv-rental';
export const RV_REQUESTS_DIR = 'rv-rental/requests';
export const RV_RESPONSES_DIR = 'rv-rental/responses';
export const RV_READY_FILE = 'rv-rental/ready.json';

/** `ready.json` 心跳最大有效期（真实时钟，2 分钟）。 */
export const RV_READY_TTL_MS = 120_000;
/** `quote` 单次等待超时（真实时钟，4 秒；最多试两次 = 8 秒）。 */
export const RV_ATTEMPT_TIMEOUT_MS = 4_000;
/** `book` 请求有效期（真实时钟，7.5 秒）；对方超时必拒回 `STALE_REQUEST`。 */
export const RV_BOOK_EXPIRES_MS = 7_500;
/** `book` 额外宽限期（真实时钟，0.5 秒）；总等待 8 秒后才回退，封死 7.9s 双扣竞态。 */
export const RV_BOOK_GRACE_MS = 500;
/** `return` 最长等待时间（真实时钟，4 秒）。 */
export const RV_RETURN_TIMEOUT_MS = 4_000;
/** 轮询响应间隔（真实时钟，100ms）。 */
export const RV_POLL_INTERVAL_MS = 100;
/** 遗留请求文件清理阈值（真实时钟 mtime，10 分钟）。 */
export const RV_STALE_REQUEST_CLEANUP_MS = 10 * 60_000;

/**
 * 环游世界内置城市表中已核对的 23 座默认支持房车租赁的城市（全小写 cityId）。
 * 注：草案 v1 中的「墨尔本」暂不在环游世界城市表内，可通过 `ready.json` 的 `cities` 动态协商扩展。
 */
export const RV_SUPPORTED_CITY_IDS: readonly string[] = [
  // 中国（9）
  'beijing', 'shanghai', 'guangzhou', 'shenzhen', 'chengdu',
  'hangzhou', 'xian', 'kunming', 'wulumuqi',
  // 美国（4）
  'losangeles', 'sanfrancisco', 'lasvegas', 'newyork',
  // 其他（10）
  'vancouver', 'toronto', 'sydney', 'auckland',
  'london', 'paris', 'rome', 'tokyo', 'osaka', 'seoul',
];

const RV_SUPPORTED_CITY_SET = new Set(RV_SUPPORTED_CITY_IDS);

export type RvRequestAction = 'quote' | 'book' | 'return';

export type RvErrorCode =
  | 'NO_LICENSE'
  | 'CITY_UNAVAILABLE'
  | 'NO_STOCK'
  | 'BUDGET_TOO_LOW'
  | 'INVALID_TIME'
  | 'QUOTE_EXPIRED'
  | 'ALREADY_BOOKED'
  | 'NOT_FOUND'
  | 'STALE_REQUEST'
  | 'INTERNAL'
  | 'UNAVAILABLE'
  | 'TIMEOUT'
  | 'BAD_RESPONSE';

export interface RvReadyResult {
  readonly ready: boolean;
  readonly cities?: readonly string[];
  readonly provider?: string;
  readonly version?: string;
  readonly reason?: string;
}

export interface RvQuoteRequest {
  readonly schema: 1;
  readonly id: string;
  readonly action: 'quote';
  readonly createdAt: string;
  readonly requestExpiresAt: string;
  readonly cityId: string;
  readonly cityName: string;
  readonly returnCityId: string;
  readonly returnCityName: string;
  readonly pickupAt: string;
  readonly returnAt: string;
  readonly days: number;
  readonly licenseOk: boolean;
  readonly budget: number;
  readonly note: string;
}

export interface RvBookRequest {
  readonly schema: 1;
  readonly id: string;
  readonly action: 'book';
  readonly quoteId?: string;
  readonly createdAt: string;
  readonly requestExpiresAt: string;
  readonly cityId: string;
  readonly cityName: string;
  readonly returnCityId: string;
  readonly returnCityName: string;
  readonly pickupAt: string;
  readonly returnAt: string;
  readonly days: number;
  readonly licenseOk: boolean;
  readonly budget: number;
  readonly note: string;
}

export interface RvReturnRequest {
  readonly schema: 1;
  readonly id: string;
  readonly action: 'return';
  readonly rentalId: string;
  readonly createdAt: string;
  readonly requestExpiresAt: string;
  readonly cityId: string;
  readonly cityName: string;
  readonly returnCityId: string;
  readonly returnCityName: string;
  readonly returnedAt: string;
  readonly note: string;
}

export interface RvQuoteData {
  readonly quoteId: string;
  readonly vehicle: string;
  readonly vehicleId: string;
  readonly dailyRate: number;
  readonly days: number;
  readonly total: number;
  readonly currency: string;
  readonly deposit: number;
  readonly pickupAt: string;
  readonly returnAt: string;
  readonly cancellableUntil?: string;
}

export interface RvBookData {
  readonly rentalId: string;
  readonly quoteId?: string;
  readonly vehicle: string;
  readonly vehicleId: string;
  readonly plate: string;
  readonly dailyRate: number;
  readonly days: number;
  readonly total: number;
  readonly currency: string;
  readonly status: 'active';
  readonly pickupAt: string;
  readonly returnAt: string;
}

export interface RvReturnData {
  readonly rentalId: string;
  readonly status: 'returned';
  readonly total: number;
  readonly refund: number;
  readonly settledAt: string;
}

export interface RvBridgeTimingOpts {
  readonly realNow?: () => number;
  readonly attemptTimeoutMs?: number;
  readonly bookExpiresMs?: number;
  readonly bookGraceMs?: number;
  readonly returnTimeoutMs?: number;
  readonly pollIntervalMs?: number;
}

export type RvQuoteResult =
  | { readonly ok: true; readonly data: RvQuoteData }
  | {
    readonly ok: false;
    readonly code: RvErrorCode;
    readonly message: string;
    readonly fallback: boolean;
    readonly timedOut?: boolean;
  };

export type RvBookResult =
  | { readonly ok: true; readonly data: RvBookData }
  | {
    readonly ok: false;
    readonly code: RvErrorCode;
    readonly message: string;
    readonly fallback: boolean;
    readonly timedOut?: boolean;
  };

export type RvReturnResult =
  | { readonly ok: true; readonly data: RvReturnData }
  | {
    readonly ok: false;
    readonly code: RvErrorCode;
    readonly message: string;
    readonly timedOut?: boolean;
  };

/** 原子写 JSON：先写临时文件，再 rename 覆盖。 */
export function writeAtomicJson(filePath: string, payload: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 6)}`;
  writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
  renameSync(tmp, filePath);
}

/** 读取鱼鱼出行房车服务在场声明 `rv-rental/ready.json`。 */
export function readRvReady(dataDir: string, realNowMs = Date.now()): RvReadyResult {
  const path = join(dataDir, RV_READY_FILE);
  if (!existsSync(path)) {
    return { ready: false, reason: 'missing' };
  }
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ready: false, reason: 'invalid' };
    }
    if (Number(raw.schema) !== RV_SCHEMA) {
      return { ready: false, reason: 'schema' };
    }
    if (raw.rvRental !== true) {
      return { ready: false, reason: 'disabled' };
    }
    const expMs = typeof raw.expiresAt === 'string' ? Date.parse(raw.expiresAt) : NaN;
    const updMs = typeof raw.updatedAt === 'string' ? Date.parse(raw.updatedAt) : NaN;
    const fresh = Number.isFinite(expMs)
      ? expMs > realNowMs
      : Number.isFinite(updMs)
        ? (realNowMs - updMs) <= RV_READY_TTL_MS && (updMs - realNowMs) <= RV_READY_TTL_MS
        : false;
    if (!fresh) {
      return { ready: false, reason: 'expired' };
    }
    const cities = Array.isArray(raw.cities)
      ? raw.cities
        .filter((c): c is string => typeof c === 'string' && c.trim() !== '')
        .map((c) => c.trim().toLowerCase())
      : undefined;
    return {
      ready: true,
      ...(cities && cities.length > 0 ? { cities } : {}),
      ...(typeof raw.provider === 'string' ? { provider: raw.provider } : {}),
      ...(typeof raw.version === 'string' ? { version: raw.version } : {}),
    };
  } catch {
    return { ready: false, reason: 'unreadable' };
  }
}

/** 判该城市是否支持鱼鱼出行房车租赁。 */
export function isRvCitySupported(cityId: string, readyCities?: readonly string[]): boolean {
  const id = cityId.trim().toLowerCase();
  if (!id) return false;
  if (readyCities && readyCities.length > 0) {
    return readyCities.includes(id);
  }
  return RV_SUPPORTED_CITY_SET.has(id);
}

/** 清理本侧遗留在 `rv-rental/requests/` 超过 10 分钟（真实 mtime）的旧请求文件。 */
export function pruneStaleRvRequests(dataDir: string, realNowMs = Date.now()): void {
  const dir = join(dataDir, RV_REQUESTS_DIR);
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const full = join(dir, name);
    try {
      const st = statSync(full);
      if (realNowMs - st.mtimeMs > RV_STALE_REQUEST_CLEANUP_MS) {
        rmSync(full, { force: true });
      }
    } catch {
      // 已被清掉或无权限，静默忽略
    }
  }
}

function makeRequestId(prefix: string, realNowMs: number): string {
  const stamp = realNowMs.toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `rv-${prefix}-${stamp}-${rand}`.slice(0, 64);
}

function safeUnlink(filePath: string): void {
  try {
    rmSync(filePath, { force: true });
  } catch {
    // 忽略清理异常
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readResponseRaw(dataDir: string, reqId: string): Record<string, unknown> | null {
  const respPath = join(dataDir, RV_RESPONSES_DIR, `${reqId}.json`);
  if (!existsSync(respPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(respPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    // 读到半截写盘或损坏时返回 null 等待下一拍
    return null;
  }
}

function parseErrorCode(raw: unknown): { code: RvErrorCode; message: string } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const o = raw as Record<string, unknown>;
    const code = typeof o.code === 'string' && o.code.trim() ? o.code.trim().toUpperCase() : 'INTERNAL';
    const message = typeof o.message === 'string' && o.message.trim() ? o.message.trim() : `鱼鱼出行返回错误（${code}）`;
    return { code: code as RvErrorCode, message };
  }
  return { code: 'BAD_RESPONSE', message: '鱼鱼出行响应格式异常' };
}

function shouldFallback(code: RvErrorCode): boolean {
  return code !== 'NO_LICENSE' && code !== 'BUDGET_TOO_LOW';
}

export interface RvQuoteParams {
  readonly cityId: string;
  readonly cityName: string;
  readonly returnCityId?: string;
  readonly returnCityName?: string;
  readonly pickupAt: string;
  readonly returnAt: string;
  readonly days: number;
  readonly licenseOk: boolean;
  readonly budget: number;
  readonly note?: string;
}

/** 向鱼鱼出行请求房车报价（等待 4 秒，超时自动重试 1 次，最多 8 秒）。 */
export async function requestRvQuote(
  dataDir: string,
  params: RvQuoteParams,
  opts: RvBridgeTimingOpts = {},
): Promise<RvQuoteResult> {
  const nowFn = opts.realNow ?? (() => Date.now());
  const attemptMs = opts.attemptTimeoutMs ?? RV_ATTEMPT_TIMEOUT_MS;
  const pollMs = Math.max(5, opts.pollIntervalMs ?? RV_POLL_INTERVAL_MS);

  if (!params.licenseOk) {
    return { ok: false, code: 'NO_LICENSE', message: '还没有驾照，不能租房车。', fallback: false };
  }
  const ready = readRvReady(dataDir, nowFn());
  if (!ready.ready) {
    return { ok: false, code: 'UNAVAILABLE', message: `鱼鱼出行房车服务未就绪（${ready.reason ?? 'unknown'}）`, fallback: true };
  }
  const cityId = params.cityId.trim().toLowerCase();
  if (!isRvCitySupported(cityId, ready.cities)) {
    return { ok: false, code: 'CITY_UNAVAILABLE', message: `${params.cityName}暂不提供鱼鱼出行房车租赁`, fallback: true };
  }

  pruneStaleRvRequests(dataDir, nowFn());

  const returnCityId = (params.returnCityId ?? cityId).trim().toLowerCase();
  const returnCityName = params.returnCityName ?? params.cityName;
  const days = Math.min(7, Math.max(1, Math.round(params.days)));

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const startMs = nowFn();
    const id = makeRequestId('q', startMs);
    const reqPath = join(dataDir, RV_REQUESTS_DIR, `${id}.json`);
    const req: RvQuoteRequest = {
      schema: RV_SCHEMA,
      id,
      action: 'quote',
      createdAt: new Date(startMs).toISOString(),
      requestExpiresAt: new Date(startMs + attemptMs).toISOString(),
      cityId,
      cityName: params.cityName,
      returnCityId,
      returnCityName,
      pickupAt: params.pickupAt,
      returnAt: params.returnAt,
      days,
      licenseOk: true,
      budget: Math.max(0, Math.round(params.budget)),
      note: params.note ?? '',
    };

    try {
      writeAtomicJson(reqPath, req);
      const deadline = startMs + attemptMs;
      while (nowFn() <= deadline) {
        const resp = readResponseRaw(dataDir, id);
        if (resp && Number(resp.schema) === RV_SCHEMA && resp.id === id && resp.action === 'quote') {
          if (resp.ok === true && resp.data && typeof resp.data === 'object') {
            const d = resp.data as Record<string, unknown>;
            const total = Math.round(Number(d.total));
            const dailyRate = Math.round(Number(d.dailyRate));
            const rDays = Math.round(Number(d.days) || days);
            if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(dailyRate) || dailyRate <= 0) {
              return { ok: false, code: 'BAD_RESPONSE', message: '鱼鱼出行报价金额无效', fallback: true };
            }
            return {
              ok: true,
              data: {
                quoteId: typeof d.quoteId === 'string' && d.quoteId.trim() ? d.quoteId.trim() : id,
                vehicle: typeof d.vehicle === 'string' && d.vehicle.trim() ? d.vehicle.trim() : '房车',
                vehicleId: typeof d.vehicleId === 'string' && d.vehicleId.trim() ? d.vehicleId.trim() : 'rv-camper',
                dailyRate,
                days: Math.min(7, Math.max(1, rDays)),
                total,
                currency: typeof d.currency === 'string' && d.currency.trim() ? d.currency.trim() : 'CNY',
                deposit: Math.max(0, Math.round(Number(d.deposit) || 0)),
                pickupAt: typeof d.pickupAt === 'string' && d.pickupAt ? d.pickupAt : params.pickupAt,
                returnAt: typeof d.returnAt === 'string' && d.returnAt ? d.returnAt : params.returnAt,
                ...(typeof d.cancellableUntil === 'string' ? { cancellableUntil: d.cancellableUntil } : {}),
              },
            };
          }
          const err = parseErrorCode(resp.error);
          return { ok: false, code: err.code, message: err.message, fallback: shouldFallback(err.code) };
        }
        await sleep(pollMs);
      }
    } catch (e) {
      return {
        ok: false,
        code: 'INTERNAL',
        message: `写房车报价请求失败：${e instanceof Error ? e.message : String(e)}`,
        fallback: true,
      };
    } finally {
      safeUnlink(reqPath);
    }
  }

  return {
    ok: false,
    code: 'TIMEOUT',
    message: '鱼鱼出行房车租赁超时，已回退到环游世界内置租车',
    fallback: true,
    timedOut: true,
  };
}

export interface RvBookParams extends RvQuoteParams {
  readonly quoteId?: string;
  /** 可选固定请求 ID，供测试验证同 ID 幂等。 */
  readonly requestId?: string;
}

/**
 * 向鱼鱼出行下单租房车（强幂等防双扣）：
 * - 单一稳定 `id` + 真实时钟 `requestExpiresAt`（默认 7.5s）；
 * - 轮询等到 `requestExpiresAt + 0.5s`（总 8s）无响应才回退，确保对方已过截止时刻必拒回 `STALE_REQUEST`。
 */
export async function requestRvBook(
  dataDir: string,
  params: RvBookParams,
  opts: RvBridgeTimingOpts = {},
): Promise<RvBookResult> {
  const nowFn = opts.realNow ?? (() => Date.now());
  const attemptMs = opts.attemptTimeoutMs ?? RV_ATTEMPT_TIMEOUT_MS;
  const expiresMs = opts.bookExpiresMs ?? RV_BOOK_EXPIRES_MS;
  const graceMs = opts.bookGraceMs ?? RV_BOOK_GRACE_MS;
  const pollMs = Math.max(5, opts.pollIntervalMs ?? RV_POLL_INTERVAL_MS);

  if (!params.licenseOk) {
    return { ok: false, code: 'NO_LICENSE', message: '还没有驾照，不能租房车。', fallback: false };
  }
  const ready = readRvReady(dataDir, nowFn());
  if (!ready.ready) {
    return { ok: false, code: 'UNAVAILABLE', message: `鱼鱼出行房车服务未就绪（${ready.reason ?? 'unknown'}）`, fallback: true };
  }
  const cityId = params.cityId.trim().toLowerCase();
  if (!isRvCitySupported(cityId, ready.cities)) {
    return { ok: false, code: 'CITY_UNAVAILABLE', message: `${params.cityName}暂不提供鱼鱼出行房车租赁`, fallback: true };
  }

  const startMs = nowFn();
  const id = (params.requestId?.trim() || makeRequestId('b', startMs)).slice(0, 64);
  const reqPath = join(dataDir, RV_REQUESTS_DIR, `${id}.json`);
  const expiresAtMs = startMs + expiresMs;
  const waitDeadlineMs = expiresAtMs + graceMs;
  const returnCityId = (params.returnCityId ?? cityId).trim().toLowerCase();
  const returnCityName = params.returnCityName ?? params.cityName;
  const days = Math.min(7, Math.max(1, Math.round(params.days)));

  const req: RvBookRequest = {
    schema: RV_SCHEMA,
    id,
    action: 'book',
    ...(params.quoteId ? { quoteId: params.quoteId } : {}),
    createdAt: new Date(startMs).toISOString(),
    requestExpiresAt: new Date(expiresAtMs).toISOString(),
    cityId,
    cityName: params.cityName,
    returnCityId,
    returnCityName,
    pickupAt: params.pickupAt,
    returnAt: params.returnAt,
    days,
    licenseOk: true,
    budget: Math.max(0, Math.round(params.budget)),
    note: params.note ?? '',
  };

  let recheckedHalfway = false;
  try {
    writeAtomicJson(reqPath, req);
    while (nowFn() <= waitDeadlineMs) {
      const resp = readResponseRaw(dataDir, id);
      if (resp && Number(resp.schema) === RV_SCHEMA && resp.id === id && resp.action === 'book') {
        if (resp.ok === true && resp.data && typeof resp.data === 'object') {
          const d = resp.data as Record<string, unknown>;
          const rentalId = typeof d.rentalId === 'string' ? d.rentalId.trim() : '';
          const total = Math.round(Number(d.total));
          const dailyRate = Math.round(Number(d.dailyRate));
          const rDays = Math.round(Number(d.days) || days);
          if (!rentalId || !Number.isFinite(total) || total <= 0 || !Number.isFinite(dailyRate) || dailyRate <= 0) {
            return { ok: false, code: 'BAD_RESPONSE', message: '鱼鱼出行下单响应缺少 rentalId 或金额无效', fallback: true };
          }
          return {
            ok: true,
            data: {
              rentalId,
              ...(typeof d.quoteId === 'string' && d.quoteId.trim() ? { quoteId: d.quoteId.trim() } : {}),
              vehicle: typeof d.vehicle === 'string' && d.vehicle.trim() ? d.vehicle.trim() : '房车',
              vehicleId: typeof d.vehicleId === 'string' && d.vehicleId.trim() ? d.vehicleId.trim() : 'rv-camper',
              plate: typeof d.plate === 'string' ? d.plate.trim() : '',
              dailyRate,
              days: Math.min(7, Math.max(1, rDays)),
              total,
              currency: typeof d.currency === 'string' && d.currency.trim() ? d.currency.trim() : 'CNY',
              status: 'active',
              pickupAt: typeof d.pickupAt === 'string' && d.pickupAt ? d.pickupAt : params.pickupAt,
              returnAt: typeof d.returnAt === 'string' && d.returnAt ? d.returnAt : params.returnAt,
            },
          };
        }
        const err = parseErrorCode(resp.error);
        return { ok: false, code: err.code, message: err.message, fallback: shouldFallback(err.code) };
      }

      // 中途若请求文件意外丢失且仍在有效期内，用同一 ID + 同一 requestExpiresAt 补写一次（严格幂等）
      const curMs = nowFn();
      if (!recheckedHalfway && curMs >= startMs + attemptMs && curMs < expiresAtMs) {
        recheckedHalfway = true;
        if (!existsSync(reqPath)) {
          writeAtomicJson(reqPath, req);
        }
      }
      await sleep(pollMs);
    }
  } catch (e) {
    return {
      ok: false,
      code: 'INTERNAL',
      message: `写房车下单请求失败：${e instanceof Error ? e.message : String(e)}`,
      fallback: true,
    };
  } finally {
    safeUnlink(reqPath);
  }

  return {
    ok: false,
    code: 'TIMEOUT',
    message: '鱼鱼出行房车租赁超时，已回退到环游世界内置租车',
    fallback: true,
    timedOut: true,
  };
}

export interface RvReturnParams {
  readonly rentalId: string;
  readonly cityId: string;
  readonly cityName: string;
  readonly returnCityId?: string;
  readonly returnCityName?: string;
  readonly returnedAt: string;
  readonly note?: string;
}

/** 通知鱼鱼出行归还房车（最多等 4 秒；无论成功与否，环游世界都会清空 `st.car`）。 */
export async function requestRvReturn(
  dataDir: string,
  params: RvReturnParams,
  opts: RvBridgeTimingOpts = {},
): Promise<RvReturnResult> {
  const nowFn = opts.realNow ?? (() => Date.now());
  const timeoutMs = opts.returnTimeoutMs ?? RV_RETURN_TIMEOUT_MS;
  const pollMs = Math.max(5, opts.pollIntervalMs ?? RV_POLL_INTERVAL_MS);

  const rentalId = params.rentalId.trim();
  if (!rentalId) {
    return { ok: false, code: 'NOT_FOUND', message: '缺少 rentalId，无需发送还车请求' };
  }
  const ready = readRvReady(dataDir, nowFn());
  if (!ready.ready) {
    return { ok: false, code: 'UNAVAILABLE', message: `鱼鱼出行房车服务未就绪（${ready.reason ?? 'unknown'}）` };
  }

  const startMs = nowFn();
  const id = makeRequestId('r', startMs);
  const reqPath = join(dataDir, RV_REQUESTS_DIR, `${id}.json`);
  const cityId = params.cityId.trim().toLowerCase();
  const returnCityId = (params.returnCityId ?? cityId).trim().toLowerCase();
  const returnCityName = params.returnCityName ?? params.cityName;

  const req: RvReturnRequest = {
    schema: RV_SCHEMA,
    id,
    action: 'return',
    rentalId,
    createdAt: new Date(startMs).toISOString(),
    requestExpiresAt: new Date(startMs + timeoutMs).toISOString(),
    cityId,
    cityName: params.cityName,
    returnCityId,
    returnCityName,
    returnedAt: params.returnedAt,
    note: params.note ?? '',
  };

  try {
    writeAtomicJson(reqPath, req);
    const deadline = startMs + timeoutMs;
    while (nowFn() <= deadline) {
      const resp = readResponseRaw(dataDir, id);
      if (resp && Number(resp.schema) === RV_SCHEMA && resp.id === id && resp.action === 'return') {
        if (resp.ok === true && resp.data && typeof resp.data === 'object') {
          const d = resp.data as Record<string, unknown>;
          return {
            ok: true,
            data: {
              rentalId: typeof d.rentalId === 'string' && d.rentalId.trim() ? d.rentalId.trim() : rentalId,
              status: 'returned',
              total: Math.max(0, Math.round(Number(d.total) || 0)),
              refund: Math.max(0, Math.round(Number(d.refund) || 0)),
              settledAt: typeof d.settledAt === 'string' && d.settledAt ? d.settledAt : new Date(nowFn()).toISOString(),
            },
          };
        }
        const err = parseErrorCode(resp.error);
        return { ok: false, code: err.code, message: err.message };
      }
      await sleep(pollMs);
    }
  } catch (e) {
    return {
      ok: false,
      code: 'INTERNAL',
      message: `写房车还车请求失败：${e instanceof Error ? e.message : String(e)}`,
    };
  } finally {
    safeUnlink(reqPath);
  }

  return {
    ok: false,
    code: 'TIMEOUT',
    message: '鱼鱼出行还车确认超时，环游世界已本地清车',
    timedOut: true,
  };
}
