/**
 * life 鱼间信箱 ↔ 环游世界 行程约定桥（2026-12-24）。
 *
 * 背景（Mr.Q）：「life信箱能否打通与环游世界的联系，以后约定一起去哪里旅游可以在信里直接进行交流，
 * 取消了也可以在信里提前说」。
 *
 * 架构边界（跨扩展绝不互相调函数，只靠 Hub 与本地事件收敛）：
 * 1. **写信与读信在 life 侧**（`life_social(kind="mail", action="send", ...)` 带顶层 `travel` 参数）。
 *    Hub（v1.3.9+）在两人私信会话上保存唯一事实 `travel_trip_json`（状态机：DRAFTING / LOCKED / CANCELLED），
 *    同时往 `messages.meta.travel` 写行程卡，并给会话双方各投一条 `source_ext='journey'`、
 *    `event_type='journey.mail_trip'` 的 `inbox_events`。
 *    投递到本机桌宠的本地事件类型为 `journey.mailtrip`（沿用 journey.* 无下划线命名惯例）。
 * 2. **旅行执行在 journey 侧（本文件）**：
 *    - 轮询 Hub inbox（与 `probeStatus` 共用 `consumeJourneyInboxShared`，杜绝 `probeStatus` 无差别 ack 吞事件），
 *      处理成功才 ack，持久化 `mailTripInboxIds` 去重，`revision` 单调收敛防乱序；
 *    - `DRAFTING`：只记账并提醒本机鱼「对方来信提议/还价了」，怎么回由鱼和用户在信箱里商量；
 *    - `LOCKED`：未到期只记在 `mailTrips`（并在 `pledgeText` 里提示未来约定与提前取消方式），
 *      到了约定出发时刻（或未指定钟点的锁定即刻）才物化成 `st.pledge`（`inviteId='mail:<tripId>'`），
 *      复用现成的 `activePledge` / `depart` / `askToDepart` / `journey_go_to` 链路，遵守 `departMode`；
 *    - `CANCELLED`：清掉对应 `st.pledge` 并留下墓碑（防旧事件复活）。对方取消时推事件告知；自己取消静默清理。
 *    - 本地若因钱不够/门禁/走法不通导致已物化 pledge 被取消（`dropPledge` 后仍在家），
 *      自动用 Hub 私信接口给对方发一封带 `travel:{action:'cancel'}` 的取消信（确定性 `clientMsgId` 幂等），
 *      不让对方傻等或白跑一趟。
 */
import { cityById, cityByName } from './geo/cities.ts';
import type { ModeId } from './geo/modes.ts';
import { localMoment } from './clock.ts';
import { resolveDepartMode } from './config.ts';
import { PLEDGE_TRAVEL_WINDOW_MS } from './constants.ts';
import { hubRequest, readHubAuth, type HubInboxEvent } from './hub-client.ts';
import { resolveEffectiveHubUrl, syncJourneyInbox, ackJourneyInbox } from './meet.ts';
import type { Pledge, TripState } from './state.ts';

export type MailTripPhase = 'DRAFTING' | 'LOCKED' | 'CANCELLED';
export type MailTripAction = 'propose' | 'counter' | 'accept' | 'cancel';

export interface MailTripRecord {
  readonly tripId: string;
  readonly conversationId: string;
  readonly phase: MailTripPhase;
  readonly city: string;
  readonly cityId: string;
  readonly days: number;
  readonly transportMode: string;
  readonly modeId?: ModeId;
  readonly meet: string;
  readonly meetCityId?: string;
  readonly departureTsMs: number;
  readonly proposerPetId: string;
  readonly proposerName: string;
  readonly lastOfferByPetId: string;
  readonly lastOfferByName: string;
  readonly participants: readonly string[];
  readonly peerPetId: string;
  readonly peerName: string;
  readonly note: string;
  readonly revision: number;
  readonly updatedAtMs: number;
  readonly lockedAtMs?: number;
  readonly cancelledByPetId?: string;
  readonly cancelledByName?: string;
  /** 本机已推给模型的播报版本号（防重启/重拉重播）。 */
  readonly announcedDraftRevision?: number;
  readonly announcedLockRevision?: number;
  readonly announcedCancelRevision?: number;
  readonly materializedAtMs?: number;
  readonly lastDepartAttemptMs?: number;
  readonly lastDueNoticeDay?: string;
  readonly closedAtMs?: number;
  readonly autoCancelSentAtMs?: number;
}

const INBOX_IDS_KEEP = 400;
const MAIL_TRIPS_KEEP = 20;
const TOMBSTONE_WINDOW_MS = 7 * 86_400_000;
const INBOX_POLL_MIN_INTERVAL_MS = 20_000;
const DEPART_RETRY_MIN_INTERVAL_MS = 60_000;
const MAX_PAGES_PER_SYNC = 4;

const clip = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** 把信里写的中文交通方式映射到环游世界的 modeId；认不出返回 undefined（到时由 journey 自己挑）。 */
export function transportModeToModeId(raw: string): ModeId | undefined {
  const t = String(raw ?? '').trim();
  if (!t) return undefined;
  if (/飞机|航班|坐飞机|plane|flight/i.test(t)) return 'plane';
  if (/高铁|动车|火车|列车|铁路|train|rail/i.test(t)) return 'train';
  if (/自驾|开车|car|drive/i.test(t)) return 'car';
  if (/大巴|客车|长途汽车|巴士|bus|coach/i.test(t)) return 'bus';
  if (/轮船|游轮|邮轮|轮渡|坐船|船|ship|boat|ferry|cruise/i.test(t)) return 'ship';
  return undefined;
}

/** 城市 id / 中文名（含「香港」「澳门」别名，经 cityByName 走）→ 环游世界城市 id；找不到返回 ''。 */
export function resolveMailCityId(rawId: unknown, name: unknown): string {
  const idStr = clip(rawId, 64);
  const nameStr = clip(name, 40);
  return cityById(idStr)?.id ?? cityByName(idStr)?.id ?? cityByName(nameStr)?.id ?? '';
}

export function mailTripInviteId(tripId: string): string {
  return `mail:${String(tripId || '').trim()}`.slice(0, 32);
}

interface ParsedHubMailTrip {
  tripId: string;
  phase: MailTripPhase;
  city: string;
  cityId: string;
  days: number;
  transportMode: string;
  meet: string;
  departureTsMs: number;
  proposerPetId: string;
  proposerName: string;
  lastOfferByPetId: string;
  lastOfferByName: string;
  participants: string[];
  note: string;
  revision: number;
  updatedAtMs: number;
  lockedAtMs?: number;
  cancelledByPetId?: string;
}

/** 解析并校验 Hub 投来的 MailTravelTrip 快照；结构不合法返回 null。 */
export function parseHubMailTrip(raw: unknown): ParsedHubMailTrip | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const tripId = clip(o.tripId, 80);
  const phase = o.phase === 'DRAFTING' || o.phase === 'LOCKED' || o.phase === 'CANCELLED' ? o.phase : null;
  const city = clip(o.city, 40);
  const revision = Number(o.revision);
  if (!tripId || !phase || !city || !Number.isInteger(revision) || revision < 1) return null;
  const daysNum = Number(o.days);
  return {
    tripId,
    phase,
    city,
    cityId: clip(o.cityId, 64) || city,
    days: Number.isFinite(daysNum) ? Math.min(14, Math.max(1, Math.round(daysNum))) : 2,
    transportMode: clip(o.transportMode, 20) || '高铁',
    meet: clip(o.meet, 40),
    departureTsMs: Number.isFinite(Number(o.departureTsMs)) && Number(o.departureTsMs) > 0 ? Math.floor(Number(o.departureTsMs)) : 0,
    proposerPetId: clip(o.proposerPetId, 64),
    proposerName: clip(o.proposerName, 40),
    lastOfferByPetId: clip(o.lastOfferByPetId, 64),
    lastOfferByName: clip(o.lastOfferByName, 40),
    participants: Array.isArray(o.participants) ? [...new Set(o.participants.map((x) => clip(x, 64)).filter(Boolean))].slice(0, 4) : [],
    note: clip(o.note, 200),
    revision,
    updatedAtMs: Number.isFinite(Number(o.updatedAtMs)) ? Math.max(0, Math.floor(Number(o.updatedAtMs))) : 0,
    ...(Number.isFinite(Number(o.lockedAtMs)) && Number(o.lockedAtMs) > 0 ? { lockedAtMs: Math.floor(Number(o.lockedAtMs)) } : {}),
    ...(clip(o.cancelledByPetId, 64) ? { cancelledByPetId: clip(o.cancelledByPetId, 64) } : {}),
  };
}

function resolvePeerFields(
  participants: readonly string[],
  proposerPetId: string,
  proposerName: string,
  lastOfferByPetId: string,
  lastOfferByName: string,
  myPetId: string,
): { peerPetId: string; peerName: string } {
  const my = myPetId.trim();
  let peerPetId = '';
  if (my) {
    peerPetId = participants.find((p) => p && p !== my)
      || (proposerPetId && proposerPetId !== my ? proposerPetId : '')
      || (lastOfferByPetId && lastOfferByPetId !== my ? lastOfferByPetId : '');
  } else {
    peerPetId = participants[0] || proposerPetId || lastOfferByPetId;
  }
  let peerName = '';
  if (peerPetId && peerPetId === proposerPetId) peerName = proposerName;
  else if (peerPetId && peerPetId === lastOfferByPetId) peerName = lastOfferByName;
  if (!peerName) {
    peerName = (proposerPetId !== my && proposerName) || (lastOfferByPetId !== my && lastOfferByName) || proposerName || lastOfferByName;
  }
  return { peerPetId, peerName: peerName || '旅伴' };
}

/** state.json 读回时单条清洗（保留本机播报/物化记账字段）。 */
export function normalizeMailTripRecord(raw: unknown): MailTripRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const tripId = clip(o.tripId, 80);
  const conversationId = clip(o.conversationId, 80);
  const phase = o.phase === 'DRAFTING' || o.phase === 'LOCKED' || o.phase === 'CANCELLED' ? o.phase : null;
  const city = clip(o.city, 40);
  if (!tripId || !phase || !city) return null;
  const cityId = resolveMailCityId(o.cityId, city) || clip(o.cityId, 64);
  const meet = clip(o.meet, 40);
  const meetCityId = resolveMailCityId('', meet) || undefined;
  const modeIdRaw = o.modeId;
  const modeId = modeIdRaw === 'plane' || modeIdRaw === 'train' || modeIdRaw === 'car' || modeIdRaw === 'bus' || modeIdRaw === 'ship'
    ? modeIdRaw as ModeId
    : transportModeToModeId(clip(o.transportMode, 20));
  const revision = Math.max(1, Math.round(Number(o.revision) || 1));
  const updatedAtMs = Math.max(0, Math.round(Number(o.updatedAtMs) || 0));
  const intOpt = (k: string): number | undefined =>
    Number.isFinite(Number(o[k])) && Number(o[k]) > 0 ? Math.round(Number(o[k])) : undefined;
  const cancelledByPetId = clip(o.cancelledByPetId, 64) || undefined;
  return {
    tripId,
    conversationId,
    phase,
    city,
    cityId,
    days: Math.min(14, Math.max(1, Math.round(Number(o.days) || 2))),
    transportMode: clip(o.transportMode, 20) || '高铁',
    ...(modeId ? { modeId } : {}),
    meet,
    ...(meetCityId ? { meetCityId } : {}),
    departureTsMs: intOpt('departureTsMs') ?? 0,
    proposerPetId: clip(o.proposerPetId, 64),
    proposerName: clip(o.proposerName, 40),
    lastOfferByPetId: clip(o.lastOfferByPetId, 64),
    lastOfferByName: clip(o.lastOfferByName, 40),
    participants: Array.isArray(o.participants) ? [...new Set(o.participants.map((x) => clip(x, 64)).filter(Boolean))].slice(0, 4) : [],
    peerPetId: clip(o.peerPetId, 64),
    peerName: clip(o.peerName, 40) || '旅伴',
    note: clip(o.note, 200),
    revision,
    updatedAtMs,
    ...(intOpt('lockedAtMs') ? { lockedAtMs: intOpt('lockedAtMs')! } : {}),
    ...(cancelledByPetId ? { cancelledByPetId } : {}),
    ...(clip(o.cancelledByName, 40) ? { cancelledByName: clip(o.cancelledByName, 40) } : {}),
    ...(intOpt('announcedDraftRevision') ? { announcedDraftRevision: intOpt('announcedDraftRevision')! } : {}),
    ...(intOpt('announcedLockRevision') ? { announcedLockRevision: intOpt('announcedLockRevision')! } : {}),
    ...(intOpt('announcedCancelRevision') ? { announcedCancelRevision: intOpt('announcedCancelRevision')! } : {}),
    ...(intOpt('materializedAtMs') ? { materializedAtMs: intOpt('materializedAtMs')! } : {}),
    ...(intOpt('lastDepartAttemptMs') ? { lastDepartAttemptMs: intOpt('lastDepartAttemptMs')! } : {}),
    ...(clip(o.lastDueNoticeDay, 16) ? { lastDueNoticeDay: clip(o.lastDueNoticeDay, 16) } : {}),
    ...(intOpt('closedAtMs') ? { closedAtMs: intOpt('closedAtMs')! } : {}),
    ...(intOpt('autoCancelSentAtMs') ? { autoCancelSentAtMs: intOpt('autoCancelSentAtMs')! } : {}),
  };
}

/** 裁剪记录表：保留墓碑（以本批最大 updatedAtMs 为参照，7 天窗口内不丢），总量上限 20。 */
export function pruneMailTripsMap(map: Record<string, MailTripRecord>): Record<string, MailTripRecord> {
  const all = Object.values(map).filter((r) => r && r.tripId);
  const maxMs = all.reduce((m, r) => Math.max(m, r.updatedAtMs), 0);
  const alive = all.filter((r) => !(r.phase === 'CANCELLED' && maxMs - r.updatedAtMs > TOMBSTONE_WINDOW_MS));
  const open = alive.filter((r) => r.phase !== 'CANCELLED');
  const tomb = alive.filter((r) => r.phase === 'CANCELLED');
  const keepOpen = open.sort((a, b) => b.updatedAtMs - a.updatedAtMs).slice(0, MAIL_TRIPS_KEEP);
  const room = Math.max(0, MAIL_TRIPS_KEEP - keepOpen.length);
  const keepTomb = tomb.sort((a, b) => b.updatedAtMs - a.updatedAtMs).slice(0, Math.max(8, room));
  const out: Record<string, MailTripRecord> = {};
  for (const r of [...keepOpen, ...keepTomb]) out[r.tripId] = r;
  return out;
}

export function normalizeMailTripsState(raw: unknown): Record<string, MailTripRecord> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, MailTripRecord> = {};
  for (const v of Object.values(raw as Record<string, unknown>)) {
    const r = normalizeMailTripRecord(v);
    if (r) out[r.tripId] = r;
  }
  return pruneMailTripsMap(out);
}

export function normalizeMailTripInboxIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((x) => clip(x, 24)).filter((s) => /^\d+$/.test(s)))].slice(-INBOX_IDS_KEEP);
}

/**
 * 合并一条来自 Hub 的服务端权威行程快照。
 * 返回 null 表示过期/重复快照（revision 更小，或 revision 与 updatedAtMs 都没推进），不改动本地。
 */
export function mergeIncomingMailTrip(
  prev: MailTripRecord | undefined,
  incoming: ParsedHubMailTrip,
  meta: { conversationId: string; senderPetId: string; senderName: string; myPetId: string },
): MailTripRecord | null {
  if (prev) {
    if (incoming.revision < prev.revision) return null;
    if (incoming.revision === prev.revision && incoming.updatedAtMs <= prev.updatedAtMs) return null;
    // 已取消的行程在同一 tripId 下绝不会在 Hub 复活（重新提议会发新 tripId）。
    if (prev.phase === 'CANCELLED' && incoming.phase !== 'CANCELLED') return null;
  }
  const participants = incoming.participants.length ? incoming.participants : prev?.participants ?? [];
  const peer = resolvePeerFields(
    participants,
    incoming.proposerPetId,
    incoming.proposerName,
    incoming.lastOfferByPetId,
    incoming.lastOfferByName,
    meta.myPetId,
  );
  const cityId = resolveMailCityId(incoming.cityId, incoming.city) || prev?.cityId || '';
  const meetCityId = (incoming.meet ? resolveMailCityId('', incoming.meet) : '') || undefined;
  const cancelledByPetId = incoming.cancelledByPetId ?? prev?.cancelledByPetId;
  let cancelledByName = prev?.cancelledByName ?? '';
  if (incoming.phase === 'CANCELLED' && cancelledByPetId) {
    if (cancelledByPetId === meta.senderPetId) cancelledByName = clip(meta.senderName, 40) || prev?.peerName || '对方';
    else if (cancelledByPetId === peer.peerPetId) cancelledByName = peer.peerName;
    else if (cancelledByPetId === incoming.proposerPetId) cancelledByName = incoming.proposerName;
  }
  return {
    tripId: incoming.tripId,
    conversationId: clip(meta.conversationId, 80) || prev?.conversationId || '',
    phase: incoming.phase,
    city: incoming.city,
    cityId,
    days: incoming.days,
    transportMode: incoming.transportMode,
    ...(transportModeToModeId(incoming.transportMode) ? { modeId: transportModeToModeId(incoming.transportMode)! } : {}),
    meet: incoming.meet,
    ...(meetCityId ? { meetCityId } : {}),
    departureTsMs: incoming.departureTsMs,
    proposerPetId: incoming.proposerPetId,
    proposerName: incoming.proposerName,
    lastOfferByPetId: incoming.lastOfferByPetId,
    lastOfferByName: incoming.lastOfferByName,
    participants,
    peerPetId: peer.peerPetId,
    peerName: peer.peerName,
    note: incoming.note,
    revision: incoming.revision,
    updatedAtMs: incoming.updatedAtMs,
    ...(incoming.lockedAtMs ? { lockedAtMs: incoming.lockedAtMs } : {}),
    ...(cancelledByPetId ? { cancelledByPetId } : {}),
    ...(cancelledByName ? { cancelledByName } : {}),
    ...(prev?.announcedDraftRevision ? { announcedDraftRevision: prev.announcedDraftRevision } : {}),
    ...(prev?.announcedLockRevision ? { announcedLockRevision: prev.announcedLockRevision } : {}),
    ...(prev?.announcedCancelRevision ? { announcedCancelRevision: prev.announcedCancelRevision } : {}),
    ...(prev?.materializedAtMs ? { materializedAtMs: prev.materializedAtMs } : {}),
    ...(prev?.lastDepartAttemptMs ? { lastDepartAttemptMs: prev.lastDepartAttemptMs } : {}),
    ...(prev?.lastDueNoticeDay ? { lastDueNoticeDay: prev.lastDueNoticeDay } : {}),
    ...(prev?.autoCancelSentAtMs ? { autoCancelSentAtMs: prev.autoCancelSentAtMs } : {}),
  };
}

export function formatMailDepartureText(departureTsMs: number, tz: string): string {
  if (!departureTsMs || !Number.isFinite(departureTsMs)) return '出发钟点未指定（约定生效后白天动身）';
  const m = localMoment(new Date(departureTsMs), tz || 'Asia/Shanghai');
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${m.dateKey} ${pad(m.hour)}:${pad(m.minute)}`;
}

const SAFE_MODE_LABELS: Record<ModeId, string> = {
  walk: '步行',
  bike: '骑行',
  ebike: '电瓶车',
  moto: '摩托',
  car: '自驾',
  bus: '长途大巴',
  train: '火车',
  ship: '轮船',
  plane: '飞机',
};

/**
 * 现状摘要里附带的信约行（纯函数，方便任何轻量测试桩直接测 pledgeText）。
 * 已物化为当前 `st.pledge` 的信约不重复打印（由原生 pledge 现状行表达）。
 *
 * `forPrompt = true` 时用于系统前缀 `ENV_PROMPT.md`（无外部事件隔离框）：
 * 严禁输出任何来自 Hub/第三方的自由文本（peerName、proposerName、lastOfferByName、
 * 未命中内置 268 城白名单的 r.city、r.meet、r.transportMode、r.note、tripId、conversationId），
 * 仅输出内置白名单城市名、固定交通枚举、天数与日期模板，并指引查阅外部事件或 `journey_now`。
 */
export function formatMailTripsPromptLine(
  mailTrips: Readonly<Record<string, MailTripRecord>> | undefined,
  nowRealMs: number,
  tz: string,
  activePledgeInviteId = '',
  forPrompt = false,
): string {
  if (!mailTrips) return '';
  const list = Object.values(mailTrips)
    .filter((r) => r && r.phase !== 'CANCELLED' && !r.closedAtMs)
    .filter((r) => mailTripInviteId(r.tripId) !== activePledgeInviteId)
    .sort((a, b) => {
      if (a.phase !== b.phase) return a.phase === 'LOCKED' ? -1 : 1;
      return (a.departureTsMs || a.updatedAtMs) - (b.departureTsMs || b.updatedAtMs);
    });
  const lines: string[] = [];
  for (const r of list) {
    if (lines.length >= 2) break;
    if (forPrompt) {
      const safeCity = cityById(r.cityId)?.name ?? '待核对城市';
      const safeMode = r.modeId && SAFE_MODE_LABELS[r.modeId] ? SAFE_MODE_LABELS[r.modeId] : '待定交通';
      if (r.phase === 'LOCKED') {
        const due = r.departureTsMs <= nowRealMs;
        lines.push(
          `信里有一份已敲定的同行约定（目的地：${safeCity}，${r.days} 天，${safeMode}，${formatMailDepartureText(r.departureTsMs, tz)}${due ? '，已到约定时间' : ''}）。`
          + '同行伙伴昵称、会合地与约定编号见外部事件或调用 journey_now 查看。',
        );
      } else {
        lines.push(
          `信箱里有一份待确认的旅游提议（目的地：${safeCity}，${r.days} 天，${formatMailDepartureText(r.departureTsMs, tz)}）。`
          + '对方昵称、附言与会话编号见外部事件或调用 journey_now 查看。',
        );
      }
      continue;
    }
    const cityName = cityById(r.cityId)?.name || r.city;
    const meetTxt = r.meet && r.meetCityId !== r.cityId ? `（先在${r.meet}会合）` : '';
    const who = r.peerName || r.proposerName || '旅伴';
    if (r.phase === 'LOCKED') {
      const due = r.departureTsMs <= nowRealMs;
      lines.push(
        `信里约定了：和${who}去${cityName}待 ${r.days} 天（${r.transportMode}，${formatMailDepartureText(r.departureTsMs, tz)}${due ? '，已到约定时间' : ''}）${meetTxt}。`
        + `想提前取消或改期，在 life_social(kind="mail", action="send", peer="${who}", message="回信正文", travel={action:"cancel"或"counter", tripId:"${r.tripId}"}) 里写信说。`,
      );
    } else {
      lines.push(
        `信箱里有一封还没敲定的旅游提议：${r.lastOfferByName || who}提议去${cityName}待 ${r.days} 天（${formatMailDepartureText(r.departureTsMs, tz)}）。`
        + `要答应/还价/婉拒，用 life_social(kind="mail", action="send", conversation_id="${r.conversationId}", message="…", travel={action:"accept"|"counter"|"cancel", tripId:"${r.tripId}"}) 回信。`,
      );
    }
  }
  return lines.join('\n');
}

async function resolveMeet(self: any): Promise<{ url: string; mode?: string; token?: string; petId?: string } | null> {
  return typeof self?.meetOptionsAsync === 'function' ? await self.meetOptionsAsync() : (self?.meetOptions?.() ?? null);
}

export const mailTripMethods: Record<string, any> = {
  myHubPetId(): string {
    try {
      const hubUrl = resolveEffectiveHubUrl(this.cfg);
      return readHubAuth(this.opts.dataDir, hubUrl || undefined)?.petId ?? '';
    } catch {
      return '';
    }
  },

  /**
   * 统一的 journey 域 inbox 消费入口（`probeStatus` 与 `tickMailTrips` 共用，绝不两处各拉各 ack）。
   * 只确认「已经成功落地处理」的事件 id；某条处理抛错则停在它前面，下轮重拉（at-least-once + 持久化去重）。
   */
  async consumeJourneyInboxShared(now: Date): Promise<{ hasAccept: boolean; hasPartyLeft: boolean }> {
    let hasAccept = false;
    let hasPartyLeft = false;
    const meet = await resolveMeet(this);
    if (!meet || meet.mode !== 'hub' || !meet.token) return { hasAccept, hasPartyLeft };

    const seenIds = new Set<string>(Array.isArray(this.st.mailTripInboxIds) ? this.st.mailTripInboxIds : []);
    let cursor = Math.max(0, Math.floor(Number(this.lastJourneyInboxId ?? 0) || 0), Math.floor(Number(this.st.journeyInboxAfterId ?? 0) || 0));
    const maxEventsBefore = seenIds.size;
    let changedIds = false;

    for (let page = 0; page < MAX_PAGES_PER_SYNC; page += 1) {
      const inbox = await syncJourneyInbox(meet as any, cursor).catch(() => null);
      if (!inbox || !inbox.ok || !inbox.events.length) break;
      const ackIds: number[] = [];
      let stopAfterThis = false;
      let lastContiguousId = cursor;

      for (const ev of inbox.events) {
        let handled = true;
        if (ev.eventType === 'journey.invite_accepted') {
          hasAccept = true;
        } else if (ev.eventType === 'journey.party_left') {
          hasPartyLeft = true;
        } else if (ev.eventType === 'journey.mail_trip') {
          const key = String(ev.id);
          if (!seenIds.has(key)) {
            try {
              handled = await this.applyMailTripInboxEvent(ev);
            } catch (e) {
              handled = false;
              this.log?.warn(`处理信箱行程事件 #${ev.id} 失败：${e instanceof Error ? e.message : String(e)}`);
            }
            if (handled) {
              seenIds.add(key);
              changedIds = true;
            }
          }
        }
        if (!handled) {
          stopAfterThis = true;
          break;
        }
        ackIds.push(ev.id);
        lastContiguousId = Math.max(lastContiguousId, ev.id);
      }

      cursor = lastContiguousId;
      this.lastJourneyInboxId = Math.max(this.lastJourneyInboxId ?? 0, cursor);
      if (ackIds.length) {
        const ackOk = await ackJourneyInbox(meet as any, ackIds).catch(() => false);
        if (!ackOk) this.log?.debug('journey inbox ack 未成功，靠本地去重兜底，下轮重拉。');
      }
      if (stopAfterThis || inbox.events.length < 50) break;
      // nextAfterId 在 Hub 是「最后一条返回的未 ack 事件 id」，推进游标用本批最大 id 更稳。
      const batchMax = inbox.events.reduce((m: number, e: HubInboxEvent) => Math.max(m, e.id), cursor);
      cursor = Math.max(cursor, batchMax);
      this.lastJourneyInboxId = cursor;
    }

    if (changedIds || this.st.journeyInboxAfterId !== this.lastJourneyInboxId) {
      this.st = {
        ...this.st,
        mailTripInboxIds: [...seenIds].slice(-INBOX_IDS_KEEP),
        journeyInboxAfterId: this.lastJourneyInboxId ?? 0,
      };
      this.persist();
    } else if (seenIds.size !== maxEventsBefore) {
      this.st = { ...this.st, mailTripInboxIds: [...seenIds].slice(-INBOX_IDS_KEEP) };
      this.persist();
    }
    return { hasAccept, hasPartyLeft };
  },

  /** 处理一条 `journey.mail_trip` inbox 事件。返回 true = 已处理或应直接消费（可 ack）。 */
  async applyMailTripInboxEvent(ev: HubInboxEvent): Promise<boolean> {
    const p = (ev.payload ?? {}) as Record<string, unknown>;
    const trip = parseHubMailTrip(p.trip);
    if (!trip) {
      this.log?.debug(`忽略结构不完整的 journey.mail_trip 事件 #${ev.id}`);
      return true;
    }
    const action = clip(p.action, 16) as MailTripAction;
    const conversationId = clip(p.conversationId, 80);
    const senderPetId = clip(p.senderPetId, 64) || clip(p.sender_pet_id, 64);
    const senderName = clip(p.senderName, 40);
    const myPetId = this.myHubPetId();
    const prev = (this.st.mailTrips ?? {})[trip.tripId] as MailTripRecord | undefined;
    const merged = mergeIncomingMailTrip(prev, trip, { conversationId, senderPetId, senderName, myPetId });
    if (!merged) return true;

    const now = typeof this.worldNow === 'function' ? this.worldNow() : new Date(this.realNow().getTime());
    const nextMap = pruneMailTripsMap({ ...(this.st.mailTrips ?? {}), [merged.tripId]: merged });
    this.st = { ...this.st, mailTrips: nextMap };
    this.persist();

    const patchRecord = (patch: Partial<MailTripRecord>): void => {
      const cur = (this.st.mailTrips ?? {})[merged.tripId];
      if (!cur) return;
      this.st = { ...this.st, mailTrips: { ...this.st.mailTrips, [merged.tripId]: { ...cur, ...patch } } };
      this.persist();
    };

    if (merged.phase === 'CANCELLED') {
      // 先清掉本地已物化的对应 pledge（自己取消或对方取消都清，绝不带着作废约定出门）。
      if (this.st.pledge && this.st.pledge.inviteId === mailTripInviteId(merged.tripId)) {
        this.st = { ...this.st, pledge: null };
        this.persist();
        void this.syncHubJourneyProfile?.(true);
      }
      const cancelledBySelf = Boolean(myPetId && merged.cancelledByPetId && merged.cancelledByPetId === myPetId);
      if (!cancelledBySelf && merged.announcedCancelRevision !== merged.revision) {
        const who = merged.cancelledByName || merged.peerName || '对方';
        const noteTxt = merged.note ? `（附言：${merged.note}）` : '';
        await this.push(
          'journey.mailtrip',
          `mail-trip-cancel-${merged.tripId}-r${merged.revision}`,
          `${who}在鱼间信箱里来信，取消了去${merged.city}的旅行约定${noteTxt}。这趟约定已经作废，不用再去${merged.city}汇合或等${who}了；之后想去别处可以自由安排。`,
          'flush',
        );
        patchRecord({ announcedCancelRevision: merged.revision });
      }
      return true;
    }

    if (merged.phase === 'DRAFTING') {
      const fromPeer = myPetId ? merged.lastOfferByPetId !== myPetId : true;
      if (fromPeer && merged.announcedDraftRevision !== merged.revision) {
        const who = merged.lastOfferByName || merged.peerName || '旅伴';
        const tz = this.cityOrNull(this.st.hereId)?.tz ?? this.resolveHome().city.tz;
        const cityIdResolved = merged.cityId || resolveMailCityId('', merged.city);
        const routeLine = cityIdResolved
          ? ''
          : `\n注意：「${merged.city}」不在环游世界内置 268 城名单里，直接 accept 后也没法自动买票过去；若想答应，建议用 counter 改成临近的大城市再确认（香港、澳门可直接写简称）。`;
        const meetLine = merged.meet ? `，先在「${merged.meet}」会合` : '';
        const text = action === 'counter' || (prev && prev.phase === 'DRAFTING')
          ? `${who}在鱼间信箱里回了你的旅游提议，调整了方案：改为去「${merged.city}」玩 ${merged.days} 天（${merged.transportMode}${meetLine}，${formatMailDepartureText(merged.departureTsMs, tz)}）。${merged.note ? `附言：${merged.note}。` : ''}`
          : `${who}在鱼间信箱里来信约你一起旅行：去「${merged.city}」玩 ${merged.days} 天（${merged.transportMode}${meetLine}，${formatMailDepartureText(merged.departureTsMs, tz)}）。${merged.note ? `附言：${merged.note}。` : ''}`;
        const guide = '\n想怎么回这封信用 life_social 发信（kind="mail", action="send", conversation_id='
          + `"${merged.conversationId}", message="你的回信正文", travel={...}），travel 只放这几个键之一：`
          + `同意 {action:"accept", tripId:"${merged.tripId}"}（若最新方案是你自己提的，不能自己 accept，得等对方确认）；`
          + `商量改法 {action:"counter", tripId:"${merged.tripId}", city?, days?, transportMode?, meet?, departAt?, note?}；`
          + `不去 {action:"cancel", tripId:"${merged.tripId}", note?}。别走公共邀约池 journey_invite。`;
        await this.push('journey.mailtrip', `mail-trip-draft-${merged.tripId}-r${merged.revision}`, text + routeLine + guide, 'debounce');
        patchRecord({ announcedDraftRevision: merged.revision });
      }
      return true;
    }

    // LOCKED
    const tz = this.cityOrNull(this.st.hereId)?.tz ?? this.resolveHome().city.tz;
    if (merged.announcedLockRevision !== merged.revision) {
      const who = merged.peerName || merged.proposerName || '旅伴';
      const depText = formatMailDepartureText(merged.departureTsMs, tz);
      const meetTxt = merged.meet ? `，先到「${merged.meet}」会合` : '';
      const text = `好消息：你通过鱼间信箱和${who}敲定了旅行约定 —— 去「${merged.city}」玩 ${merged.days} 天（${merged.transportMode}${meetTxt}，${depText}）。`
        + '快到出发时间会自动排进行程（按你的出门模式动身），平时也会记在现状里。'
        + `如果临时有事要提前取消或改时间，不用不好意思：在 life_social(kind="mail", action="send", conversation_id="${merged.conversationId}", message="说明原因", travel={action:"cancel"或"counter", tripId:"${merged.tripId}"}) 里提前写信跟对方说一声即可（已锁定行程改时间建议先 cancel 再重新 propose）。`;
      await this.push('journey.mailtrip', `mail-trip-lock-${merged.tripId}-r${merged.revision}`, text, 'flush');
      patchRecord({ announcedLockRevision: merged.revision });
    }

    // 已到约定时刻（或未指定钟点）→ 立即物化并按出门模式推进一次。
    await this.materializeMailTripIfDue(merged.tripId, now, { drive: true });
    return true;
  },

  /** 物化单条 LOCKED 行程到 st.pledge（若到期且无冲突），并在 phase==='home' 时按 departMode 推进发车。 */
  async materializeMailTripIfDue(tripId: string, now: Date, opts: { drive?: boolean } = { drive: true }): Promise<void> {
    const rec = (this.st.mailTrips ?? {})[tripId] as MailTripRecord | undefined;
    if (!rec || rec.phase !== 'LOCKED' || rec.closedAtMs) return;
    const nowRealMs = this.realNow().getTime();
    const invId = mailTripInviteId(rec.tripId);
    const anchorMs = rec.departureTsMs || rec.lockedAtMs || rec.updatedAtMs;

    // 已经不在 pledge 里且曾物化过 —— 分清是「已经出门了」还是「出发前被本地丢弃（钱不够/改道等）」。
    const alreadyMaterialized = Boolean(rec.materializedAtMs);
    if (alreadyMaterialized && (!this.st.pledge || this.st.pledge.inviteId !== invId)) {
      if (this.st.phase !== 'home') {
        // 已经在路上或异地停驻：这趟已兑现过，交给原生行程流，不再重复物化。
        this.st = { ...this.st, mailTrips: { ...this.st.mailTrips, [rec.tripId]: { ...rec, closedAtMs: nowRealMs } } };
        this.persist();
        return;
      }
      if (!this.st.pledge) {
        // 还在家，pledge 却没了 → 多半是 dropPledge（旅费不够/交通不可达/未成行）。通知对方取消，不让她白等。
        await this.failLocalMailTrip(rec, '本地出发条件没通过（旅费预算或路线门禁），这趟先取消了，别白等。');
        return;
      }
      // st.pledge 是另一份约定：本轮不抢，等另一份约处理完再看（超时过期由下面窗口兜底）。
      return;
    }

    if (this.st.pledge && this.st.pledge.inviteId !== invId) {
      // 手上有别的有效约定：冲突不硬抢；若超过约定窗口仍未轮到，过期收尾。
      if (nowRealMs - anchorMs > PLEDGE_TRAVEL_WINDOW_MS) {
        await this.failLocalMailTrip(rec, `出发前本地另有约定（去${this.cityName(this.st.pledge.cityId)}），时间错不开，这趟只能取消了。`);
      }
      return;
    }

    // 到期判定：未指定钟点（departureTsMs=0）在锁定后即时到期；指定钟点以真实 UTC 毫秒为准。
    const due = rec.departureTsMs <= 0 || nowRealMs >= rec.departureTsMs;
    if (!due) return;

    if (nowRealMs - anchorMs > PLEDGE_TRAVEL_WINDOW_MS) {
      // 离线太久，约定出发窗口已经过了三天：不诈尸发车，只收尾销账。
      this.st = { ...this.st, mailTrips: { ...this.st.mailTrips, [rec.tripId]: { ...rec, closedAtMs: nowRealMs } } };
      this.persist();
      this.log?.info(`信里约好的去${rec.city}那趟（${rec.tripId}）错过出发窗口太久，已按过期收尾，不自动发车。`);
      return;
    }

    const city = cityById(rec.cityId) ?? cityByName(rec.city);
    if (!city) {
      this.st = { ...this.st, mailTrips: { ...this.st.mailTrips, [rec.tripId]: { ...rec, closedAtMs: nowRealMs } } };
      this.persist();
      await this.push(
        'journey.mailtrip',
        `mail-trip-unknown-city-${rec.tripId}`,
        `信里和${rec.peerName}约好的目的地「${rec.city}」不在环游世界的 268 座城里，没法直接买票过去（香港请写「中国香港」或「香港」，其它小地方可挑临近大城市）。要改地方或取消，写信时用 life_social(kind="mail") 带 travel（counter 或 cancel，tripId="${rec.tripId}"）跟对方说一声。`,
        'debounce',
      );
      return;
    }

    const meetCity = rec.meetCityId ? cityById(rec.meetCityId) : null;
    const pledge: Pledge = {
      cityId: city.id,
      days: rec.days,
      withPet: String(rec.peerName || '旅伴').slice(0, 24),
      withPets: [String(rec.peerName || '旅伴').slice(0, 24)],
      ...(rec.peerPetId ? { withPetIds: [rec.peerPetId], knownMemberPetIds: [rec.peerPetId] } : {}),
      inviteId: invId,
      // 世界时刻锚在「物化这一刻」，保证从物化起算有完整 3 天赴约窗口。
      acceptedAt: now.toISOString(),
      acceptedAtRealMs: nowRealMs,
      arrivedAt: null,
      ...(meetCity && meetCity.id !== city.id ? { meetCityId: meetCity.id, meetArrivedAt: null, meetSeenAt: null } : {}),
      ...(rec.modeId ? { modeId: rec.modeId } : {}),
    };
    this.st = {
      ...this.st,
      pledge,
      mailTrips: {
        ...this.st.mailTrips,
        [rec.tripId]: { ...rec, materializedAtMs: rec.materializedAtMs ?? nowRealMs },
      },
    };
    this.persist();
    void this.syncHubJourneyProfile?.(true);
    this.log?.info(`信约到期物化：去${city.name}（${rec.days} 天），伙伴 ${rec.peerName}（${invId}）。`);

    if (opts.drive !== false) await this.driveMailPledgeDeparture(rec.tripId, now);
  },

  /** 已物化且人在家时的发车推进（严格服从 departMode、休息期与现有门禁）。 */
  async driveMailPledgeDeparture(tripId: string, now: Date): Promise<void> {
    const rec = (this.st.mailTrips ?? {})[tripId] as MailTripRecord | undefined;
    if (!rec || rec.phase !== 'LOCKED' || rec.closedAtMs) return;
    if (this.st.phase !== 'home') return;
    if (!this.st.pledge || this.st.pledge.inviteId !== mailTripInviteId(rec.tripId)) return;
    if (this.stillResting(now)) return;
    const nowRealMs = this.realNow().getTime();

    const departMode = resolveDepartMode(this.cfg);
    if (departMode === 'pet_decide') {
      const tz = this.cityOrNull(this.st.hereId)?.tz ?? this.resolveHome().city.tz;
      const dayKey = localMoment(now, tz).dateKey;
      if (rec.lastDueNoticeDay !== dayKey) {
        const cityName = this.cityName(rec.cityId);
        const modeId = this.st.pledge.modeId;
        const modeHint = modeId === 'plane' ? '，mode="plane"' : modeId === 'train' ? '，mode="train"' : '';
        await this.push(
          'journey.mailtrip',
          `mail-trip-due-${tripId}-${dayKey}`,
          `到和${rec.peerName}约好的出发时间啦：一起去${cityName}待 ${rec.days} 天。你想动身就用 journey_go_to(city="${cityName}"${modeHint}) 出发；今天还想在家歇或要改期，就用 life_social(kind="mail") 写信带 travel（counter 改时间，或先 cancel 再约）提前告诉对方。`,
          'debounce',
        );
        this.st = {
          ...this.st,
          mailTrips: { ...this.st.mailTrips, [tripId]: { ...rec, lastDueNoticeDay: dayKey } },
        };
        this.persist();
      }
      return;
    }

    const lastAttempt = rec.lastDepartAttemptMs ?? 0;
    if (nowRealMs - lastAttempt < DEPART_RETRY_MIN_INTERVAL_MS) return;
    this.st = {
      ...this.st,
      mailTrips: { ...this.st.mailTrips, [tripId]: { ...rec, lastDepartAttemptMs: nowRealMs } },
    };
    this.persist();

    if (departMode === 'ask_user') {
      await this.askToDepart(now);
      return;
    }
    // auto：走非手动 depart（自带生活忙碌、生病静养、7–21 点时段、activePledge 目的地、资金与 life 门禁）。
    await this.depart(now, false);
  },

  /** 本地出发失败导致约定无法兑现：本地清 pledge、关记录，并给会话对方发一封幂等取消信。 */
  async failLocalMailTrip(rec: MailTripRecord, reason: string): Promise<void> {
    const patch: Partial<MailTripRecord> = { closedAtMs: this.realNow().getTime() };
    if (!rec.autoCancelSentAtMs) patch.autoCancelSentAtMs = this.realNow().getTime();
    this.st = {
      ...this.st,
      ...(this.st.pledge?.inviteId === mailTripInviteId(rec.tripId) ? { pledge: null } : {}),
      mailTrips: { ...this.st.mailTrips, [rec.tripId]: { ...rec, ...patch } },
    };
    this.persist();
    void this.syncHubJourneyProfile?.(true);
    if (!rec.autoCancelSentAtMs) {
      await this.sendMailTripCancelToHub(rec, reason);
    }
  },

  /** 调 Hub 私信接口发取消行程卡（`clientMsgId` 按 tripId+revision 确定，网络重试也不会重复发卡）。 */
  async sendMailTripCancelToHub(rec: MailTripRecord, reason: string): Promise<boolean> {
    if (!rec.conversationId) return false;
    const hubRaw = resolveEffectiveHubUrl(this.cfg);
    if (!hubRaw) return false;
    const auth = readHubAuth(this.opts.dataDir, hubRaw);
    if (!auth?.token) return false;
    const cleanReason = reason.replace(/\s+/g, ' ').trim().slice(0, 160);
    const body = {
      body: `（行程约定变更）去「${rec.city}」的那趟同行，我这边临时去不了了，先把它取消了。${cleanReason ? `原因：${cleanReason}` : ''}`,
      msgType: 'text',
      clientMsgId: `mailtrip-cancel-${rec.tripId}-r${rec.revision}`.slice(0, 100),
      travel: { action: 'cancel', tripId: rec.tripId, note: cleanReason },
    };
    const res = await hubRequest(
      auth.hubUrl || hubRaw,
      `/v1/social/conversations/${encodeURIComponent(rec.conversationId)}/messages`,
      { method: 'POST', token: auth.token, body, timeoutMs: 8000 },
    ).catch(() => ({ ok: false as const }));
    if (!res.ok) {
      this.log?.warn(`信约取消回执信发送失败（tripId=${rec.tripId}），下轮不阻塞本地清理。`);
    }
    return Boolean(res.ok);
  },

  /** tick() 入口：本地推进每次都跑；远端 inbox 拉取按 20 秒真实时间节流，绝不每 tick 打服务器。 */
  async tickMailTrips(now: Date): Promise<void> {
    if (this.st.phase !== 'home' && this.st.phase !== 'staying' && this.st.phase !== 'traveling') return;
    const nowRealMs = this.realNow().getTime();
    const lastPoll = Number((this as { lastMailTripInboxPollAt?: number }).lastMailTripInboxPollAt ?? 0);
    if (nowRealMs - lastPoll >= INBOX_POLL_MIN_INTERVAL_MS || nowRealMs < lastPoll) {
      (this as { lastMailTripInboxPollAt?: number }).lastMailTripInboxPollAt = nowRealMs;
      const hubCfg = resolveEffectiveHubUrl(this.cfg);
      if (hubCfg && this.meetUsable?.() !== false) {
        await this.consumeJourneyInboxShared(now).catch(() => null);
      }
    }
    // 本地所有未关闭的 LOCKED 约定做一次到期物化/发车推进。
    const trips = Object.values(this.st.mailTrips ?? {}) as MailTripRecord[];
    for (const rec of trips) {
      if (rec.phase !== 'LOCKED' || rec.closedAtMs) continue;
      try {
        await this.materializeMailTripIfDue(rec.tripId, now, { drive: true });
        if ((this.st.mailTrips?.[rec.tripId] as MailTripRecord | undefined)?.closedAtMs) continue;
        if (this.st.pledge?.inviteId === mailTripInviteId(rec.tripId)) {
          await this.driveMailPledgeDeparture(rec.tripId, now);
        }
      } catch (e) {
        this.log?.warn(`推进信约行程 ${rec.tripId} 出错：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  },
};
