import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';

import {
  parseHubMailTrip,
  mergeIncomingMailTrip,
  transportModeToModeId,
  formatMailTripsPromptLine,
  mailTripInviteId,
} from '../src/mail-trip.ts';
import { JourneyWorld } from '../src/world.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';

const FIXED_NOW = new Date('2026-11-24T06:31:00Z'); // 北京时间 14:31（白天窗口 7–21 内）

function makeTrip(over = {}) {
  return {
    schemaVersion: 1,
    tripId: 'mtp-test-1',
    phase: 'DRAFTING',
    city: '杭州',
    cityId: '杭州',
    days: 3,
    transportMode: '高铁',
    meet: '',
    departureTsMs: 0,
    proposerPetId: 'pet_a',
    proposerName: '阿甲',
    lastOfferByPetId: 'pet_a',
    lastOfferByName: '阿甲',
    counterRounds: 0,
    maxCounterRounds: 6,
    participants: ['pet_a', 'pet_b'],
    note: '',
    revision: 1,
    updatedAtMs: FIXED_NOW.getTime(),
    ...over,
  };
}

function inboxEvent(id, recipientPetId, payload, acked = false) {
  return { id, recipientPetId, eventType: 'journey.mail_trip', refId: payload.trip.tripId, payload, acked, createdAt: FIXED_NOW.toISOString() };
}

/** 极简内存 Hub：忠实复刻 Hub inbox 的「只返回 acked_at IS NULL 且 id > after_id」语义。 */
async function startMockHub() {
  const events = [];
  const ackCalls = [];
  const cancelLetters = [];
  let nextId = 1;

  function pushMailTripEvent(recipients, trip, senderPetId, senderName, action, conversationId = 'conv-1') {
    const ids = [];
    for (const petId of recipients) {
      const ev = {
        id: nextId++,
        recipientPetId: petId,
        sourceExt: 'journey',
        eventType: 'journey.mail_trip',
        refId: trip.tripId,
        payload: {
          schemaVersion: 1,
          conversationId,
          messageId: 100 + nextId,
          senderPetId,
          senderName,
          action,
          summary: `${senderName} ${action} ${trip.city}`,
          trip: structuredClone(trip),
        },
        acked: false,
        createdAt: FIXED_NOW.toISOString(),
      };
      events.push(ev);
      ids.push(ev.id);
    }
    return ids;
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const petId = token.replace(/^tok-/, '');
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      const json = (o, code = 200) => { res.statusCode = code; res.end(JSON.stringify(o)); };

      if (url.pathname === '/v1/inbox/sync' && req.method === 'GET') {
        const after = Number(url.searchParams.get('after_id') || 0);
        const limit = Number(url.searchParams.get('limit') || 50);
        const list = events
          .filter((e) => e.recipientPetId === petId && !e.acked && e.id > after)
          .sort((a, b) => a.id - b.id)
          .slice(0, limit)
          .map(({ recipientPetId, acked, ...rest }) => rest);
        return json({ ok: true, data: { events: list, nextAfterId: list.length ? list[list.length - 1].id : after } });
      }
      if (url.pathname === '/v1/inbox/ack' && req.method === 'POST') {
        const ids = JSON.parse(raw || '{}').eventIds || [];
        let n = 0;
        for (const e of events) {
          if (e.recipientPetId === petId && ids.includes(e.id) && !e.acked) { e.acked = true; n += 1; }
        }
        ackCalls.push({ petId, ids });
        return json({ ok: true, data: { ackedCount: n } });
      }
      if (url.pathname === '/v1/journey/status' && req.method === 'GET') {
        return json({ ok: true, data: { pool: 0, list: [], mineTaken: 0 } });
      }
      const m = /^\/v1\/social\/conversations\/([^/]+)\/messages$/.exec(url.pathname);
      if (m && req.method === 'POST') {
        const body = JSON.parse(raw || '{}');
        cancelLetters.push({ conversationId: decodeURIComponent(m[1]), petId, body });
        // 模拟 Hub 服务端真实落库：cancel 成功后给双方各投一条 CANCELLED 快照事件
        const cur = makeTrip({
          tripId: body.travel?.tripId || 'mtp-test-1',
          phase: 'CANCELLED',
          city: '杭州',
          revision: Number(body.travel?.rev || 4),
          updatedAtMs: FIXED_NOW.getTime() + 5000,
          cancelledByPetId: petId,
          note: body.travel?.note || '',
        });
        pushMailTripEvent(['pet_a', 'pet_b'], cur, petId, petId === 'pet_a' ? '阿甲' : '阿乙', 'cancel', decodeURIComponent(m[1]));
        return json({ ok: true, data: { id: 999 } });
      }
      return json({ ok: true, data: {} });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    events,
    ackCalls,
    cancelLetters,
    pushMailTripEvent,
    close: () => new Promise((r) => server.close(r)),
  };
}

function fakeHost(dir) {
  const pushed = [];
  return {
    pushed,
    host: {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => { pushed.push(e); return { ...e, cursor: pushed.length, blobs: [] }; },
      pushDeferred() {},
      store: {},
      drainPendingEvents: async () => [],
      modelFacts: { accepts: () => true },
      // 故意放一个 persist 用不到的目录兜底
      dataDir: dir,
    },
  };
}

function makeJourney(hub, subDir, myPetId, myName, cfgOver = {}, clockRef = { nowMs: FIXED_NOW.getTime() }) {
  const dataDir = mkdtempSync(join(tmpdir(), `j-mt-${subDir}-`));
  writeFileSync(join(dataDir, 'coopanion-hub-auth.json'), JSON.stringify({
    schema: 1, hubUrl: hub.base, petId: myPetId, token: `tok-${myPetId}`, displayName: myName, updatedAt: FIXED_NOW.toISOString(),
  }), 'utf8');
  const cfg = {
    ...JOURNEY_DEFAULTS(),
    enabled: true,
    homeCity: '兰州',
    hubUrl: hub.base,
    departMode: 'auto',
    ...cfgOver,
  };
  const w = new JourneyWorld({ cfg, dataDir, botName: myName, now: () => new Date(clockRef.nowMs) });
  const { host, pushed } = fakeHost(dataDir);
  w.host = host;
  w.bootedAt = clockRef.nowMs - 20 * 60_000;
  w.st = { ...w.st, phase: 'home', homeId: 'lanzhou', hereId: 'lanzhou' };
  w.meetOptionsAsync = async () => ({ url: hub.base, mode: 'hub', token: `tok-${myPetId}`, petId: myPetId, uid: myPetId, pet: myName });
  w.syncHubJourneyProfile = async () => {};
  return { w, dataDir, pushed, clockRef };
}

test('纯状态合并：revision 单调收敛、拒绝自审乱序复活、香港澳门简称与交通方式映射正确', () => {
  assert.equal(transportModeToModeId('高铁'), 'train');
  assert.equal(transportModeToModeId('飞机'), 'plane');
  assert.equal(transportModeToModeId('自驾'), 'car');
  assert.equal(transportModeToModeId('轮船'), 'ship');

  const t1 = parseHubMailTrip(makeTrip({ city: '香港', cityId: '香港', transportMode: '飞机' }));
  const r1 = mergeIncomingMailTrip(undefined, t1, { conversationId: 'c1', senderPetId: 'pet_a', senderName: '阿甲', myPetId: 'pet_b' });
  assert.equal(r1.cityId, 'xianggang');
  assert.equal(r1.modeId, 'plane');
  assert.equal(r1.peerPetId, 'pet_a');
  assert.equal(r1.peerName, '阿甲');

  // 重复同 revision 同 updatedAtMs → 不合并（null）
  assert.equal(mergeIncomingMailTrip(r1, t1, { conversationId: 'c1', senderPetId: 'pet_a', senderName: '阿甲', myPetId: 'pet_b' }), null);
  // 乱序低 revision → 不合并
  assert.equal(mergeIncomingMailTrip(r1, { ...t1, phase: 'CANCELLED', revision: 0 }, { conversationId: 'c1', senderPetId: 'pet_b', senderName: '阿乙', myPetId: 'pet_b' }), null);

  // 取消后墓碑存在，同 tripId 更高 revision 的 LOCKED 也不能复活
  const c = mergeIncomingMailTrip(r1, { ...t1, phase: 'CANCELLED', revision: 3, updatedAtMs: FIXED_NOW.getTime() + 100, cancelledByPetId: 'pet_a' }, { conversationId: 'c1', senderPetId: 'pet_a', senderName: '阿甲', myPetId: 'pet_b' });
  assert.equal(c.phase, 'CANCELLED');
  assert.equal(c.cancelledByName, '阿甲');
  assert.equal(mergeIncomingMailTrip(c, { ...t1, phase: 'LOCKED', revision: 4, updatedAtMs: FIXED_NOW.getTime() + 200 }, { conversationId: 'c1', senderPetId: 'pet_b', senderName: '阿乙', myPetId: 'pet_b' }), null);
});

test('inbox 消费：两台独立 Journey 各自拉取收敛、处理后才 ack、重启重拉不重播事件', async () => {
  const hub = await startMockHub();
  const a = makeJourney(hub, 'a', 'pet_a', '阿甲');
  const b = makeJourney(hub, 'b', 'pet_b', '阿乙');
  try {
    // B 离线：先给对方发提议（A 自己发的回执也进 A 的 inbox）
    const trip = makeTrip();
    hub.pushMailTripEvent(['pet_a', 'pet_b'], trip, 'pet_a', '阿甲', 'propose');

    await a.w.consumeJourneyInboxShared(new Date(FIXED_NOW));
    await b.w.consumeJourneyInboxShared(new Date(FIXED_NOW));

    assert.equal(a.w.st.mailTrips[trip.tripId].phase, 'DRAFTING');
    assert.equal(b.w.st.mailTrips[trip.tripId].phase, 'DRAFTING');
    assert.equal(b.w.st.pledge, null, 'DRAFTING 阶段绝不物化 pledge');
    // A 收到的是自己发出的方案（lastOfferBy == pet_a）→ 不给 A 推「对方提议」回声
    assert.equal(a.pushed.filter((e) => e.type === 'journey.mailtrip').length, 0, 'A 自己发出的提议不应给自己推回声');
    const bDraftEvents = b.pushed.filter((e) => e.type === 'journey.mailtrip');
    assert.equal(bDraftEvents.length, 1, 'B 应收到一次对方提议提醒');
    assert.match(bDraftEvents[0].text, /life_social/);
    assert.match(bDraftEvents[0].text, new RegExp(trip.tripId));
    // 所有投递到两边的事件都已被 ack
    assert.ok(hub.events.filter((e) => e.recipientPetId === 'pet_b').every((e) => e.acked), 'B 的事件处理完必须 ack');

    // 模拟 B 进程重启：真实 state.json 经新实例 StateStore.load 读回（走完整 normalize），inbox 已 ack → 不重播
    assert.equal(b.w.persist(), true, 'B 状态落盘成功');
    const bReload = makeJourney(hub, 'b-reload', 'pet_b', '阿乙');
    try {
      writeFileSync(join(bReload.dataDir, 'journey-state.json'), readFileSync(join(b.dataDir, 'journey-state.json'), 'utf8'), 'utf8');
      const loaded = bReload.w.store.load('lanzhou');
      assert.equal(loaded.problem, null, loaded.problem || '');
      bReload.w.st = loaded.state;
      await bReload.w.consumeJourneyInboxShared(new Date(FIXED_NOW));
      assert.equal(bReload.pushed.length, 0, '重启后不应重播已处理过的提议事件');
      assert.ok(bReload.w.st.mailTrips[trip.tripId], 'mailTrips 经 state.json + normalize 持久化读回');
      assert.deepEqual(bReload.w.st.mailTripInboxIds, b.w.st.mailTripInboxIds, '已处理 inbox id 持久化读回');
    } finally {
      rmSync(bReload.dataDir, { recursive: true, force: true });
    }
  } finally {
    rmSync(a.dataDir, { recursive: true, force: true });
    rmSync(b.dataDir, { recursive: true, force: true });
    await hub.close();
  }
});

test('未来出发约定：LOCKED 先记账与 prompt 提示、不提前发车；提前 cancel 后清账并告知', async () => {
  const hub = await startMockHub();
  const a = makeJourney(hub, 'fa', 'pet_a', '阿甲');
  const b = makeJourney(hub, 'fb', 'pet_b', '阿乙');
  try {
    const futureDep = FIXED_NOW.getTime() + 2 * 86_400_000; // 两天后出发（>48h）
    const locked = makeTrip({
      phase: 'LOCKED', city: '杭州', days: 3, revision: 2, lockedAtMs: FIXED_NOW.getTime(),
      updatedAtMs: FIXED_NOW.getTime(), departureTsMs: futureDep, lastOfferByPetId: 'pet_b', lastOfferByName: '阿乙',
    });
    hub.pushMailTripEvent(['pet_a', 'pet_b'], locked, 'pet_b', '阿乙', 'accept');
    await a.w.consumeJourneyInboxShared(new Date(FIXED_NOW));
    await b.w.consumeJourneyInboxShared(new Date(FIXED_NOW));

    assert.equal(a.w.st.pledge, null, '未到期不能提前写 st.pledge（否则 3 天窗口会提前过期/误发车）');
    assert.equal(a.w.st.phase, 'home');
    const promptLine = a.w.pledgeText(new Date(FIXED_NOW));
    assert.match(promptLine, /杭州/);
    assert.match(promptLine, /life_social/);
    assert.match(promptLine, /cancel/);

    // B 提前来信取消（B 自己发出的 cancel，在 B 本地静默清理，在 A 处推取消提醒）
    const cancelled = makeTrip({
      ...locked, phase: 'CANCELLED', revision: 3, updatedAtMs: FIXED_NOW.getTime() + 60_000,
      cancelledByPetId: 'pet_b', note: '家里临时有事',
    });
    hub.pushMailTripEvent(['pet_a', 'pet_b'], cancelled, 'pet_b', '阿乙', 'cancel');
    await a.w.consumeJourneyInboxShared(new Date(FIXED_NOW));
    await b.w.consumeJourneyInboxShared(new Date(FIXED_NOW));

    assert.equal(a.w.st.mailTrips[locked.tripId].phase, 'CANCELLED');
    assert.equal(b.w.st.mailTrips[locked.tripId].phase, 'CANCELLED');
    const aCancelEvents = a.pushed.filter((e) => e.type === 'journey.mailtrip' && /取消了去杭州/.test(e.text || ''));
    assert.equal(aCancelEvents.length, 1, '对方取消必须通知本机鱼');
    const bSelfCancel = b.pushed.filter((e) => e.type === 'journey.mailtrip' && /取消了去杭州/.test(e.text || ''));
    assert.equal(bSelfCancel.length, 0, '自己主动取消不给自己推取消坏消息');
    assert.equal(a.w.pledgeText(new Date(FIXED_NOW)), '', '取消后 prompt 不再挂这条约定');
  } finally {
    rmSync(a.dataDir, { recursive: true, force: true });
    rmSync(b.dataDir, { recursive: true, force: true });
    await hub.close();
  }
});

test('到期 auto 模式：信约 LOCKED 物化为 pledge 并真实发车前往约定城市，而不是随机目的地', async () => {
  const hub = await startMockHub();
  const a = makeJourney(hub, 'da', 'pet_a', '阿甲');
  const b = makeJourney(hub, 'db', 'pet_b', '阿乙');
  try {
    const locked = makeTrip({
      phase: 'LOCKED', city: '杭州', days: 3, revision: 2, lockedAtMs: FIXED_NOW.getTime(),
      updatedAtMs: FIXED_NOW.getTime(), departureTsMs: FIXED_NOW.getTime() - 1000, // 已到出发时间
      lastOfferByPetId: 'pet_b', lastOfferByName: '阿乙',
    });
    hub.pushMailTripEvent(['pet_b'], locked, 'pet_b', '阿乙', 'accept');
    await b.w.consumeJourneyInboxShared(new Date(FIXED_NOW));

    assert.equal(b.w.st.pledge?.inviteId, mailTripInviteId(locked.tripId));
    assert.equal(b.w.st.pledge?.cityId, 'hangzhou');
    assert.equal(b.w.st.pledge?.days, 3);
    assert.equal(b.w.st.phase, 'traveling', 'auto 模式且白天应真实发出车/票');
    assert.equal(b.w.st.leg?.toId, 'hangzhou');
    assert.equal(b.w.st.mailTrips[locked.tripId].closedAtMs !== undefined || b.w.st.pledge?.inviteId === mailTripInviteId(locked.tripId), true);
  } finally {
    rmSync(a.dataDir, { recursive: true, force: true });
    rmSync(b.dataDir, { recursive: true, force: true });
    await hub.close();
  }
});

test('pet_decide 模式：到点物化进 pledge 但不私自发车，提醒可用 journey_go_to 出发', async () => {
  const hub = await startMockHub();
  const b = makeJourney(hub, 'pb', 'pet_b', '阿乙', { departMode: 'pet_decide' });
  try {
    const locked = makeTrip({
      phase: 'LOCKED', city: '杭州', departureTsMs: FIXED_NOW.getTime() - 1000, revision: 2,
      lockedAtMs: FIXED_NOW.getTime(), updatedAtMs: FIXED_NOW.getTime(),
    });
    hub.pushMailTripEvent(['pet_b'], locked, 'pet_a', '阿甲', 'accept');
    await b.w.consumeJourneyInboxShared(new Date(FIXED_NOW));
    assert.equal(b.w.st.phase, 'home', 'pet_decide 绝不私自买票发车');
    assert.equal(b.w.st.pledge?.cityId, 'hangzhou');
    const texts = b.pushed.map((e) => e.text || '').join('\n');
    assert.match(texts, /journey_go_to/);
  } finally {
    rmSync(b.dataDir, { recursive: true, force: true });
    await hub.close();
  }
});

test('已物化约定本地出发前丢约（钱不够/门禁等）：自动通过 Hub 给对方发幂等取消信并收敛双方', async () => {
  const hub = await startMockHub();
  const a = makeJourney(hub, 'ca', 'pet_a', '阿甲');
  const b = makeJourney(hub, 'cb', 'pet_b', '阿乙');
  try {
    const dep = FIXED_NOW.getTime() + 86_400_000; // 1 天后出发，先走不到物化
    // 直接把 B 的物化时间设为已到期，再让它物化时立刻模拟本地丢约
    const locked = makeTrip({
      phase: 'LOCKED', city: '杭州', departureTsMs: FIXED_NOW.getTime() - 1000, revision: 2,
      lockedAtMs: FIXED_NOW.getTime(), updatedAtMs: FIXED_NOW.getTime(),
    });
    hub.pushMailTripEvent(['pet_a', 'pet_b'], locked, 'pet_a', '阿甲', 'accept');
    // 让 B 物化时 depart 因资金不足把 pledge drop 掉：覆盖 depart 模拟 dropPledge 语义
    b.w.depart = async () => {
      b.w.st = { ...b.w.st, pledge: null };
      b.w.persist();
    };
    await b.w.consumeJourneyInboxShared(new Date(FIXED_NOW));
    // 下一 tick 推进时检测到「已物化、仍在家、pledge 没了」→ failLocalMailTrip → 发取消信
    await b.w.tickMailTrips(new Date(FIXED_NOW.getTime() + 70_000));

    assert.equal(hub.cancelLetters.length, 1, 'B 本地丢约必须给对方发一封取消信');
    assert.equal(hub.cancelLetters[0].body.travel.action, 'cancel');
    assert.equal(hub.cancelLetters[0].body.travel.tripId, locked.tripId);
    assert.ok(b.w.st.mailTrips[locked.tripId].closedAtMs, '本地记录已关闭，不会反复重发');

    // 再推进一轮：幂等，不重复发信
    await b.w.tickMailTrips(new Date(FIXED_NOW.getTime() + 200_000));
    assert.equal(hub.cancelLetters.length, 1, '同一 tripId+revision 不会重复发取消信');

    // A 轮询到取消事件 → 得知约定取消（且 A 的取消来自 B 而非 A 自己 → A 收到告知）
    await a.w.consumeJourneyInboxShared(new Date(FIXED_NOW));
    assert.equal(a.w.st.mailTrips[locked.tripId].phase, 'CANCELLED');
    assert.ok(a.pushed.some((e) => e.type === 'journey.mailtrip' && /取消了去杭州/.test(e.text || '')), 'A 收到了对方取消的明确告知');
  } finally {
    rmSync(a.dataDir, { recursive: true, force: true });
    rmSync(b.dataDir, { recursive: true, force: true });
    await hub.close();
  }
});

test('probeStatus 不再无差别 ack 吞掉 journey.mail_trip（共享消费器回归）', async () => {
  const hub = await startMockHub();
  const b = makeJourney(hub, 'probe', 'pet_b', '阿乙');
  try {
    const locked = makeTrip({ phase: 'LOCKED', departureTsMs: FIXED_NOW.getTime() + 86_400_000, revision: 2 });
    hub.pushMailTripEvent(['pet_b'], locked, 'pet_a', '阿甲', 'accept');
    b.w.poolProbe = null;
    b.w.lastJourneyInboxId = 0;
    await b.w.probeStatus(new Date(FIXED_NOW));
    assert.equal(b.w.st.mailTrips[locked.tripId]?.phase, 'LOCKED', 'probeStatus 拉过 inbox 后信约必须已经入账，而不是被盲 ack 丢掉');
    assert.ok(hub.events.filter((e) => e.recipientPetId === 'pet_b').every((e) => e.acked), '处理完的旅程事件正常 ack');
  } finally {
    rmSync(b.dataDir, { recursive: true, force: true });
    await hub.close();
  }
});
