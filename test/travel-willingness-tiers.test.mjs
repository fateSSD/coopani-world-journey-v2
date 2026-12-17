/**
 * 缺钱旅游意愿分档（单 25，2026-12-17）
 *
 * 守的是策划单《journey-travel-willingness-tiers.md》判据：
 *   - 意愿分档独立于「谁掏钱」：默认 payFromLife=false, budget=0，只要 life 广播可读就按 travelAllowance 分档；
 *   - stay(<1000) / near(1000–2999) / short(3000–5999) / long(6000–11999) / far(>=12000) 的规则；
 *   - 判定点：depart / askToDepart / announceDepart / moveOn / goTo / invite / accept / rebook；
 *   - 返程 / returning / toward home 豁免；无 life、moneyEnabled=false、无预算保持旧行为；
 *   - 模型可见（nowSummary/purseTravelLine 报档位与门槛）与回执给 left/need/档位/下限/差额。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS, journeyConfigGroups } = await import('../src/config.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { distanceKm } = await import('../src/geo/distance.ts');

const NOW = new Date('2026-12-17T04:00:00Z'); // 兰州当地 12:00

const quietLogger = { trace() {}, debug() {}, info() {}, warn() {}, error() {} };

function makeHost(events) {
  return {
    log: quietLogger,
    pushEvent: async (e) => {
      events.push(e);
      return { ...e, cursor: events.length, blobs: [] };
    },
    pushDeferred() {},
    pushCandidate: async () => null,
    broadcastState() {},
    drainPendingEvents: async () => [],
    store: {},
  };
}

const INVITE_ID = 'a1b2c3d4e5f60718';
let lastInvite = null;

function installFetchMock() {
  const orig = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const u = String(input instanceof URL ? input : (input?.url ?? input));
    if (u.includes('/accept')) {
      return {
        ok: true, status: 200,
        json: async () => ({
          ok: true,
          with: lastInvite?.pet ?? '小满',
          to: lastInvite?.to ?? 'xi\u2019an',
          days: lastInvite?.days ?? 2,
          meet: lastInvite?.meet ?? lastInvite?.to,
          pace: 1,
          petId: 'p-1',
        }),
      };
    }
    if (u.includes('/invite') && (!init || init.method !== 'POST')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, list: lastInvite ? [lastInvite] : [], pool: 0 }) };
    }
    if (u.includes('open-meteo')) {
      return { ok: true, status: 200, json: async () => ({ daily: { time: [], weather_code: [] } }) };
    }
    if (u.includes('amap')) {
      return { ok: true, status: 200, json: async () => ({ status: '1', pois: [], forecasts: [], lives: [] }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, status: '0', message: 'stub', list: [], pool: 0 }) };
  };
  return () => { globalThis.fetch = orig; };
}

function freshDir() {
  return mkdtempSync(join(tmpdir(), 'jr-will-'));
}

function writeLife(dir, allowance, opts = {}) {
  const updatedAt = opts.updatedAt === undefined
    ? NOW.toISOString()
    : (opts.updatedAt instanceof Date ? opts.updatedAt.toISOString() : String(opts.updatedAt));
  const pub = {
    schema: 2,
    schemaVersion: 2,
    updatedAt,
    asleepUntil: '',
    ledger: { cash: allowance, ownCash: allowance, allowanceCash: 0, travelAllowance: allowance, currency: 'CNY' },
    vitals: { food: 60, energy: 70, clean: 60, fun: 60, social: 60, fitness: 20 },
    activity: opts.activityMin > 0
      ? {
          id: 'feast',
          kind: 'act',
          label: opts.label ?? '吃顿好的',
          until: new Date(NOW.getTime() + opts.activityMin * 60_000).toISOString(),
          occupiesPlace: true,
        }
      : null,
  };
  if (opts.omitUpdatedAt) delete pub.updatedAt;
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify(pub), 'utf8');
}

function makeWorld({ dir, allowance = null, cfg = {}, state = {}, withLifeState = true } = {}) {
  const dataDir = dir ?? freshDir();
  if (withLifeState) writeFileSync(join(dataDir, 'life-state.json'), JSON.stringify({ version: 1 }));
  if (allowance !== null) writeLife(dataDir, allowance);
  const events = [];
  const w = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      homeCity: '兰州',
      meetUrl: 'https://meet.test',
      restDays: 0,
      ...cfg,
    },
    dataDir,
    botName: '大肥鱼',
    now: () => NOW,
  });
  w.host = makeHost(events);
  w.bootedAt = NOW.getTime() - 10 * 60_000;
  w.st = {
    ...w.st,
    phase: 'home',
    hereId: 'lanzhou',
    restingUntil: null,
    restUntil: null,
    spent: 0,
    earned: 0,
    returning: false,
    ...state,
  };
  return { w, events, dir: dataDir };
}

const goToHandler = (w) => w.tools().find((t) => t.name === 'journey_go_to').handler;

function seedInvite({ to = 'xian', days = 2, fromCity = 'xian', meet, mode } = {}) {
  lastInvite = {
    id: INVITE_ID,
    pet: '小满',
    to,
    days,
    note: '',
    fromCity,
    ...(meet ? { meetCity: meet } : {}),
    ...(mode ? { mode } : {}),
    pace: 1,
  };
}

/* ---------------- 配置默认与模型可见 ---------------- */

test('配置默认：willingnessEnabled=true，五档阈值 1000/3000/6000/12000（0=关分档）', () => {
  const d = JOURNEY_DEFAULTS();
  assert.equal(d.willingnessEnabled, true);
  assert.equal(d.willStayFloor, 1000);
  assert.equal(d.willShort, 3000);
  assert.equal(d.willLong, 6000);
  assert.equal(d.willFar, 12000);

  const life = journeyConfigGroups().find((g) => g.id === 'journey.life');
  for (const key of [
    'worlds.journey.willingnessEnabled', 'worlds.journey.willStayFloor',
    'worlds.journey.willShort', 'worlds.journey.willLong', 'worlds.journey.willFar',
  ]) {
    assert.ok(life?.schema?.properties?.[key], `缺少配置项 ${key}`);
  }
  // 0 = 关分档
  assert.equal(makeWorld({ allowance: 999, cfg: { willStayFloor: 0 } }).w.travelWillingLeft(), null);
});

test('模型可见：nowSummary / purseTravelLine 报当前档位与门槛（payFromLife=false 也成立）', () => {
  const { w } = makeWorld({ allowance: 2657, state: { spent: 207 } });
  const line = w.purseTravelLine();
  assert.match(line, /由他出钱（不扣你的钱包）/);
  assert.match(line, /2657/);
  assert.match(line, /near 周边档/);
  assert.match(line, /1000/);
  assert.match(line, /3000/);
  assert.match(w.nowSummary(), /near 周边档/);

  const stay = makeWorld({ allowance: 999 }).w;
  assert.match(stay.nowSummary(), /stay 宅家档/);
  assert.match(stay.nowSummary(), /低于 1000/);
});

test('无 life / moneyEnabled=false / 无预算：不新增拦截，旧行为不变', async () => {
  // 没装 life、默认配置 budget=0：travelWillingLeft=null，purseTravelLine 为空，go_to 照走
  {
    const d = freshDir();
    const { w } = makeWorld({ dir: d, allowance: null, withLifeState: false });
    assert.equal(w.travelWillingLeft(), null);
    assert.equal(w.purseTravelLine(), '');
    w.pickNextLeg = () => ({ city: cityById('xian'), km: 502 });
    await w.depart(NOW);
    assert.equal(w.st.phase, 'traveling');
  }
  // moneyEnabled=false 即使 life 广播 999 也不拦
  {
    const { w } = makeWorld({ allowance: 999, cfg: { moneyEnabled: false } });
    assert.equal(w.travelWillingLeft(), null);
    const r = await goToHandler(w)({ city: '西安' });
    assert.notEqual(r.isError, true, `moneyEnabled=false 不该被拦：${r.text}`);
    assert.equal(w.st.phase, 'traveling');
  }
  // 旧夹具（无 updatedAt）兼容；带 updatedAt 超过 30 分钟视为未知回退 budget
  {
    const d = freshDir();
    writeFileSync(join(d, 'life-state.json'), '{}');
    writeLife(d, 999, { omitUpdatedAt: true });
    const { w } = makeWorld({ dir: d, allowance: null, withLifeState: false });
    assert.equal(w.lifeAllowance(), 999, '无 updatedAt 的旧夹具应兼容');
    assert.equal(w.travelWillingTier(w.travelWillingLeft()), 'stay');
  }
  {
    const stale = new Date(NOW.getTime() - 2 * 3600_000);
    const { w } = makeWorld({ allowance: 999, cfg: { budget: 3000 } });
    writeLife(w.opts.dataDir, 999, { updatedAt: stale });
    assert.equal(w.lifeAllowance(), null, '过期广播应按未知处理');
    assert.equal(w.travelWillingLeft(), 3000, '过期后回退 budget');
    assert.equal(w.travelWillingTier(3000), 'short');
  }
});

test('updatedAt 非法（NaN）：lifeAllowance 按未知回退 budget，不采信广播', () => {
  const { w } = makeWorld({ allowance: 999, cfg: { budget: 3000 } });
  writeLife(w.opts.dataDir, 999, { updatedAt: 'not-a-date' });
  assert.equal(w.lifeAllowance(), null, '非法 updatedAt 必须按未知处理');
  assert.equal(w.travelWillingLeft(), 3000, '回退 budget');
  assert.equal(w.travelWillingTier(3000), 'short');
});

/* ---------------- stay 档（<1000） ---------------- */

test('stay=999（默认 payFromLife=false,budget=0）：自动 depart 不离家', async () => {
  const { w, events } = makeWorld({ allowance: 999 });
  w.pickNextLeg = () => ({ city: cityById('xian'), km: 502 });
  await w.depart(NOW);
  assert.equal(w.st.phase, 'home');
  assert.equal(w.st.hereId, 'lanzhou');
  assert.equal(events.some((e) => e.type === 'journey.depart'), false);
});

test('stay=999：journey_go_to 拒且文案含 1000/先攒/档位/差额，phase 不变', async () => {
  const { w } = makeWorld({ allowance: 999 });
  const r = await goToHandler(w)({ city: '成都' });
  assert.equal(r.isError, true);
  assert.match(r.text, /1000/);
  assert.match(r.text, /先攒|先.*攒/);
  assert.match(r.text, /stay/);
  assert.match(r.text, /近一点的城/);
  assert.match(r.text, /这趟账：/);
  assert.match(r.text, /差 \d+ 元|还差 \d+ 元/);
  assert.equal(w.st.phase, 'home');
});

test('traveling 且 returning=true：返程豁免（allowance=999 仍可动身回家）', async () => {
  const { w } = makeWorld({
    allowance: 999,
    state: { phase: 'staying', hereId: 'xian', returning: true, returnReason: 'broke' },
  });
  const home = w.activeReturnHome();
  await w.moveOn(NOW, cityById('xian'), { toward: home });
  assert.equal(w.st.phase, 'traveling', '返程被意愿分档卡住（应豁免）');
  assert.notEqual(w.st.leg?.toId, 'xian');
  const r = await w.tools().find((t) => t.name === 'journey_return_home').handler({ mode: 'travel' });
  assert.notEqual(r.isError, true, `journey_return_home 不受限：${r.text}`);
});

test('stay=999：staying 下 moveOn 不挑新站', async () => {
  const { w, events } = makeWorld({
    allowance: 999,
    state: { phase: 'staying', hereId: 'lanzhou', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
  });
  await w.moveOn(NOW, cityById('lanzhou'));
  assert.equal(w.st.phase, 'staying');
  assert.equal(w.st.hereId, 'lanzhou');
  assert.equal(events.some((e) => e.type === 'journey.depart'), false);
});

test('stay=999：inviteSomeone 拒发；takeInvite 拒接且不写 pledge', async () => {
  const restore = installFetchMock();
  try {
    {
      const { w, events } = makeWorld({
        allowance: 999,
        state: { phase: 'staying', hereId: 'lanzhou', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
      });
      const r = await w.inviteSomeone('西安', 2, '');
      assert.equal(r.isError, true, `stay 档不该发约：${r.text}`);
      assert.match(r.text, /1000/);
      assert.match(r.text, /stay/);
      assert.match(r.text, /手上 999 元/);
      assert.match(r.text, /下限 1000 元/);
      assert.equal(events.some((e) => e.type === 'journey.invite'), false);
    }
    {
      seedInvite({ to: 'xian', days: 2, fromCity: 'xian' });
      const { w, events } = makeWorld({
        allowance: 999,
        state: { phase: 'staying', hereId: 'xian', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
      });
      const r = await w.takeInvite(INVITE_ID, true);
      assert.equal(r.isError, true, `stay 档不该接约：${r.text}`);
      assert.match(r.text, /1000/);
      assert.match(r.text, /stay/);
      assert.match(r.text, /手上 999 元/);
      assert.match(r.text, /约需 \d+ 元/);
      assert.equal(w.st.pledge ?? null, null, '拒绝时不得写 pledge');
      assert.equal(events.some((e) => e.type === 'journey.depart'), false);
    }
  } finally { restore(); }
});

test('R1 busy + short=5000 去超标成都(611km)：isError 且不写 pendingDepart、不推事件', async () => {
  const { w, events } = makeWorld({ allowance: 5000 });
  writeLife(w.opts.dataDir, 5000, { activityMin: 30 });
  const r = await goToHandler(w)({ city: '成都' });
  assert.equal(r.isError, true, `忙时也不能先写假承诺：${r.text}`);
  assert.match(r.text, /short/);
  assert.match(r.text, /600km|超了/);
  assert.match(r.text, /这趟账：/);
  assert.equal(w.st.phase, 'home');
  assert.equal(w.st.pendingDepart ?? null, null, '被拒命令不得留下 pendingDepart');
  assert.equal(events.length, 0, `被拒命令不得推任何事件：${JSON.stringify(events)}`);
});

test('R1 stay=999 持约定去别处被拒：约定原样保留、无 journey.pledge 事件', async () => {
  const acceptedAt = new Date(NOW.getTime() - 3600_000).toISOString();
  const pledge = {
    cityId: 'tianshui', days: 2, withPet: '小满',
    inviteId: INVITE_ID, acceptedAt, arrivedAt: null,
  };
  const { w, events } = makeWorld({
    allowance: 999,
    state: {
      phase: 'staying', hereId: 'xian',
      tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17',
      pledge,
    },
  });
  const r = await goToHandler(w)({ city: '成都' });
  assert.equal(r.isError, true, `stay 档被点名也应拒：${r.text}`);
  assert.match(r.text, /stay/);
  assert.match(r.text, /1000/);
  assert.deepEqual(w.st.pledge, pledge, '被拒命令不得推掉既有约定');
  assert.equal(events.some((e) => e.type === 'journey.pledge'), false);
  assert.equal(w.st.hereId, 'xian');
});

test('near=1500：规则生效（≤200km/≤2天(=STAY_DAYS_MIN)/need≤min(300,left-1000)，不发/不接跨城约）', () => {
  const { w } = makeWorld({ allowance: 1500 });
  const lz = cityById('lanzhou');
  const ts = cityById('tianshui');
  // 150km、1 天、need ≤ cap=min(300,500)=300 → 允许
  const ok = w.travelWillingCheck({
    legs: [{ km: 150, crossBorder: false, from: lz, to: ts }],
    days: 1, to: ts, kind: 'go_to',
  });
  assert.equal(ok.tier, 'near');
  assert.equal(ok.ok, true, ok.reason);
  assert.ok(ok.need <= 300 && ok.cap === 300);
  // 2 天（真实入口 STAY_DAYS_MIN）同口径可走（按最少停留基线算额外开销，仍留够 1000）
  const twoDays = w.travelWillingCheck({
    legs: [{ km: 150, crossBorder: false, from: lz, to: ts }],
    days: 2, to: ts, kind: 'go_to',
  });
  assert.equal(twoDays.ok, true, twoDays.reason);
  assert.equal(twoDays.tier, 'near');
  // 超 200km
  const far = w.travelWillingCheck({
    legs: [{ km: 238, crossBorder: false, from: lz, to: ts }],
    days: 1, to: ts, kind: 'go_to',
  });
  assert.equal(far.ok, false);
  assert.equal(far.code, 'KM');
  assert.match(far.reason, /near/);
  assert.match(far.reason, /1500/);
  assert.match(far.reason, /差 \d+ 元/);
  // 超 2 天
  const longStay = w.travelWillingCheck({
    legs: [{ km: 150, crossBorder: false, from: lz, to: ts }],
    days: 3, to: ts, kind: 'go_to',
  });
  assert.equal(longStay.ok, false);
  assert.equal(longStay.code, 'DAYS');
  assert.match(longStay.reason, /≤2 天/);
  // near 也不坐飞机 / 不跨境（N1）
  const plane = w.travelWillingCheck({
    legs: [{ km: 150, crossBorder: false, from: lz, to: ts }],
    days: 1, to: ts, kind: 'go_to', modeId: 'plane',
  });
  assert.equal(plane.ok, false);
  assert.equal(plane.code, 'NO_FLY');
  const cross = w.travelWillingCheck({
    legs: [{ km: 150, crossBorder: true, from: lz, to: ts }],
    days: 1, to: ts, kind: 'go_to',
  });
  assert.equal(cross.ok, false);
  assert.equal(cross.code, 'CROSS_BORDER');
  // 单趟上限：left=1100 → cap=min(300,100)=100 < need
  const tight = makeWorld({ allowance: 1100 }).w;
  const capFail = tight.travelWillingCheck({
    legs: [{ km: 150, crossBorder: false, from: lz, to: ts }],
    days: 1, to: ts, kind: 'go_to',
  });
  assert.equal(capFail.ok, false);
  assert.equal(capFail.code, 'NEED');
  assert.equal(capFail.cap, 100);
  assert.match(capFail.reason, /差 \d+ 元/);
  // 跨城约：near 一律不发/不接
  const inv = w.travelWillingCheck({
    legs: [{ km: 150, crossBorder: false, from: lz, to: ts }],
    days: 1, to: ts, kind: 'invite',
  });
  assert.equal(inv.ok, false);
  assert.equal(inv.code, 'NEAR_INVITE');
  assert.match(inv.reason, /不发\/不接跨城约/);
  const acc = w.travelWillingCheck({
    legs: [{ km: 150, crossBorder: false, from: lz, to: ts }],
    days: 1, to: ts, kind: 'accept',
  });
  assert.equal(acc.ok, false);
  assert.equal(acc.code, 'NEAR_INVITE');
});

test('R3 near 端到端：near(1500/2657) journey_go_to 西宁(194km) 出发成功，>200km 被拒', async () => {
  for (const allowance of [1500, 2657]) {
    const { w } = makeWorld({ allowance });
    const r = await goToHandler(w)({ city: '西宁' });
    assert.notEqual(r.isError, true, `near ${allowance} 应能去 194km 的西宁：${r.text}`);
    assert.equal(w.st.phase, 'traveling');
    assert.equal(w.st.leg?.toId, 'xining');
    assert.match(r.text, /这趟账：/);
  }
  for (const city of ['天水', '西安']) {
    const { w } = makeWorld({ allowance: 1500 });
    const r = await goToHandler(w)({ city });
    assert.equal(r.isError, true, `near 1500 不该去 >200km 的${city}：${r.text}`);
    assert.match(r.text, /near/);
    assert.match(r.text, /200km/);
    assert.equal(w.st.phase, 'home');
  }
});

test('R3 near：自动 depart 与 staying 下 go_to 也能走通 ≤200km 邻城', async () => {
  {
    const { w } = makeWorld({ allowance: 1500 });
    w.pickNextLeg = () => ({ city: cityById('xining'), km: 194 });
    await w.depart(NOW);
    assert.equal(w.st.phase, 'traveling', 'near 档自动出发应能走 ≤200km');
    assert.equal(w.st.leg?.toId, 'xining');
  }
  {
    const { w } = makeWorld({
      allowance: 1500,
      state: { phase: 'staying', hereId: 'lanzhou', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
    });
    const r = await goToHandler(w)({ city: '西宁' });
    assert.notEqual(r.isError, true, `near 档 staying 去西宁应能走：${r.text}`);
    assert.equal(w.st.phase, 'traveling');
    assert.equal(w.st.leg?.toId, 'xining');
  }
});

test('R3 near 真实等待/补发链路：忙时先 pendingDepart，到点巡检补发 ≤200km 城', async () => {
  const { w } = makeWorld({ allowance: 1500 });
  writeLife(w.opts.dataDir, 1500, { activityMin: 30 });
  const r = await goToHandler(w)({ city: '西宁' });
  assert.notEqual(r.isError, true, `near 忙时也应通过档位判定并排上：${r.text}`);
  assert.equal(w.st.phase, 'home');
  assert.equal(w.st.pendingDepart?.toId, 'xining', `这一趟要排上：${JSON.stringify(w.st.pendingDepart)}`);

  const later = new Date(NOW.getTime() + 31 * 60_000);
  writeLife(w.opts.dataDir, 1500, { updatedAt: later, activityMin: 0 });
  const realNow = w.realNow.bind(w);
  const worldNow = w.worldNow.bind(w);
  w.realNow = () => later;
  w.worldNow = () => later;
  try {
    await w.tick();
  } finally {
    w.realNow = realNow;
    w.worldNow = worldNow;
  }
  assert.equal(w.st.phase, 'traveling', `到点应补发，实际 ${w.st.phase}`);
  assert.equal(w.st.leg?.toId, 'xining');
  assert.equal(w.st.pendingDepart ?? null, null);
});

test('R3 near：真实 invite/accept 仍拒发拒接不写 pledge', async () => {
  const restore = installFetchMock();
  try {
    {
      const { w, events } = makeWorld({
        allowance: 1500,
        state: { phase: 'staying', hereId: 'lanzhou', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
      });
      const r = await w.inviteSomeone('西安', 2, '');
      assert.equal(r.isError, true, `near 不该发跨城约：${r.text}`);
      assert.match(r.text, /NEAR_INVITE|不发\/不接跨城约/);
      assert.equal(events.some((e) => e.type === 'journey.invite'), false);
    }
    {
      seedInvite({ to: 'xian', days: 2, fromCity: 'xian' });
      const { w } = makeWorld({
        allowance: 1500,
        state: { phase: 'staying', hereId: 'xian', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
      });
      const r = await w.takeInvite(INVITE_ID, true);
      assert.equal(r.isError, true, `near 不该接跨城约：${r.text}`);
      assert.match(r.text, /不发\/不接跨城约/);
      assert.equal(w.st.pledge ?? null, null);
    }
  } finally { restore(); }
});

/* ---------------- short 档（3000–5999） ---------------- */

test('short=3000：≤600km/≤3 天短途可出发（回执含这趟账）；北京/三亚被拒并说明档位与差额', async () => {
  {
    const { w } = makeWorld({ allowance: 3000 });
    const r = await goToHandler(w)({ city: '西安' });
    assert.notEqual(r.isError, true, `3000 元应能去 ≤600km 的西安：${r.text}`);
    assert.match(r.text, /这趟账：/);
    assert.match(r.text, /手上 3000 元/);
    assert.equal(w.st.phase, 'traveling');
  }
  for (const city of ['北京', '三亚']) {
    const { w } = makeWorld({ allowance: 3000 });
    const r = await goToHandler(w)({ city });
    assert.equal(r.isError, true, `3000 元 short 档不该去${city}：${r.text}`);
    assert.match(r.text, /short/);
    assert.match(r.text, /差 \d+ 元/);
    assert.match(r.text, /下限 3000 元/);
    assert.match(r.text, /近一点的城/);
    assert.equal(w.st.phase, 'home');
  }
});

test('short=3000：≤3 天、≤600km 的短途约可接；超天数/超距离发约被拒', async () => {
  const restore = installFetchMock();
  try {
    {
      seedInvite({ to: 'tianshui', days: 2, fromCity: 'xian' });
      const { w } = makeWorld({
        allowance: 3000,
        state: { phase: 'staying', hereId: 'xian', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
      });
      const r = await w.takeInvite(INVITE_ID, true);
      assert.notEqual(r.isError, true, `short 档应能接 2 天短途约：${r.text}`);
      assert.ok(w.st.pledge, '接了约却没写 pledge');
      assert.equal(w.st.pledge.cityId, 'tianshui');
    }
    {
      // 发约 >600km（西安→北京 910km）
      const { w } = makeWorld({
        allowance: 3000,
        state: { phase: 'staying', hereId: 'xian', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
      });
      const r = await w.inviteSomeone('北京', 2, '');
      assert.equal(r.isError, true, `short 档不该发 >600km 的约：${r.text}`);
      assert.match(r.text, /short/);
      assert.match(r.text, /差 \d+ 元/);
      assert.match(r.text, /手上 3000 元/);
    }
    {
      // 发约 >3 天（西安→天水 4 天）
      const { w } = makeWorld({
        allowance: 3000,
        state: { phase: 'staying', hereId: 'xian', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
      });
      const r = await w.inviteSomeone('天水', 4, '');
      assert.equal(r.isError, true, `short 档不该发 >3 天的约：${r.text}`);
      assert.match(r.text, /short/);
      assert.match(r.text, /差 \d+ 元/);
    }
    {
      // short 档不坐飞机：收一条方向更远的约用飞机也一样被挡（这里用 4 天验证）
      seedInvite({ to: 'tianshui', days: 4, fromCity: 'xian' });
      const { w } = makeWorld({
        allowance: 3000,
        state: { phase: 'staying', hereId: 'xian', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
      });
      const r = await w.takeInvite(INVITE_ID, true);
      assert.equal(r.isError, true);
      assert.match(r.text, /short/);
      assert.match(r.text, /差 \d+ 元/);
      assert.equal(w.st.pledge ?? null, null);
    }
  } finally { restore(); }
});

test('R2 short=3000 + 约定记飞机：depart 复检按约定走法判 NO_FLY 并 dropPledge、推可读事件', async () => {
  const restore = installFetchMock();
  try {
    const acceptedAt = new Date(NOW.getTime() - 3600_000).toISOString();
    const pledge = {
      cityId: 'xian', days: 3, modeId: 'plane', withPet: '小满',
      inviteId: INVITE_ID, acceptedAt, arrivedAt: null,
    };
    const { w, events } = makeWorld({
      allowance: 3000,
      state: { phase: 'home', hereId: 'lanzhou', pledge },
    });
    assert.equal(w.travelWillingTier(3000), 'short');
    await w.depart(NOW);
    assert.equal(w.st.phase, 'home', 'short 档不能按飞机出发');
    assert.equal(w.st.pledge ?? null, null, '跌档不坐飞机应作废约定');
    const ev = events.find((e) => e.type === 'journey.invite');
    assert.ok(ev, `应推出可读事件：${JSON.stringify(events)}`);
    assert.match(ev.text, /不坐飞机|旅费不够|只能算了/);
  } finally { restore(); }
});

test('N2 short=3000：带飞机走法的邀约/接约被拒（invite/accept 传 modeId）', async () => {
  const restore = installFetchMock();
  try {
    {
      const { w, events } = makeWorld({
        allowance: 3000,
        state: { phase: 'staying', hereId: 'xian', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
      });
      const r = await w.inviteSomeone('天水', 2, '', undefined, '飞机');
      assert.equal(r.isError, true, `short 档不该发飞机约：${r.text}`);
      assert.match(r.text, /不坐飞机/);
      assert.match(r.text, /short/);
      assert.equal(events.some((e) => e.type === 'journey.invite'), false);
    }
    {
      seedInvite({ to: 'tianshui', days: 2, fromCity: 'xian', mode: 'plane' });
      const { w } = makeWorld({
        allowance: 3000,
        state: { phase: 'staying', hereId: 'xian', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
      });
      const r = await w.takeInvite(INVITE_ID, true);
      assert.equal(r.isError, true, `short 档不该接飞机约：${r.text}`);
      assert.match(r.text, /不坐飞机/);
      assert.equal(w.st.pledge ?? null, null);
    }
  } finally { restore(); }
});

/* ---------------- long 档（6000–11999） ---------------- */

test('long=6000：允许 ≤7 天 ≤2500km 且 need≤left*0.5，跨境仍拒', () => {
  const { w } = makeWorld({ allowance: 6000 });
  const lz = cityById('lanzhou');
  const ts = cityById('tianshui');
  const ok = w.travelWillingCheck({
    legs: [{ km: 2400, crossBorder: false }],
    days: 7, to: ts, kind: 'go_to',
  });
  assert.equal(ok.tier, 'long');
  assert.equal(ok.ok, true, ok.reason);
  assert.equal(ok.cap, 3000);
  assert.ok(ok.need <= 3000, `need ${ok.need} 应 ≤ left*0.5=3000`);

  const kmFail = w.travelWillingCheck({
    legs: [{ km: 2600, crossBorder: false }],
    days: 2, to: ts, kind: 'go_to',
  });
  assert.equal(kmFail.ok, false);
  assert.equal(kmFail.code, 'KM');
  assert.match(kmFail.reason, /差 \d+ 元/);

  const dayFail = w.travelWillingCheck({
    legs: [{ km: 500, crossBorder: false }],
    days: 8, to: ts, kind: 'go_to',
  });
  assert.equal(dayFail.ok, false);
  assert.equal(dayFail.code, 'DAYS');
  assert.match(dayFail.reason, /long/);
  assert.match(dayFail.reason, /差 \d+ 元/);

  // 跨境仍拒（long 档不放开跨境）
  const tokyo = cityById('tokyo');
  const cross = w.travelWillingCheck({
    legs: [{ km: 2000, crossBorder: true, from: lz, to: tokyo }],
    days: 3, to: tokyo, kind: 'go_to',
  });
  assert.equal(cross.ok, false);
  assert.equal(cross.code, 'CROSS_BORDER');
  assert.match(cross.reason, /long/);
  assert.match(cross.reason, /差 \d+ 元/);

  // need 上限：单趟开销超过 left*0.5 被拒（高价目的地 + 多段票凑够 need）
  const ny = cityById('newyork');
  const pricey = w.travelWillingCheck({
    legs: [{ km: 2400 }, { km: 2400 }, { km: 2400 }, { km: 2400 }],
    days: 7, to: ny, kind: 'go_to',
  });
  assert.equal(pricey.code, 'NEED');
  assert.equal(pricey.ok, false);
  assert.match(pricey.reason, /差 \d+ 元/);
});

/* ---------------- far 档（≥12000） ---------------- */

test('far=12000：放开跨境/远洋/飞机，仍受既有 purseStage/noFly/affordMode 约束', () => {
  const { w } = makeWorld({ allowance: 12000 });
  const lz = cityById('lanzhou');
  const tokyo = cityById('tokyo');
  const cross = w.travelWillingCheck({
    legs: [
      { km: 2300, crossBorder: true, from: lz, to: tokyo },
      { km: 2300, crossBorder: true, from: tokyo, to: lz },
    ],
    days: 3, to: tokyo, kind: 'go_to', modeId: 'plane',
  });
  assert.equal(cross.tier, 'far');
  assert.equal(cross.ok, true, cross.reason);
  assert.equal(cross.cap, 12000);
  assert.equal(w.travelWillingNoFly(), false, 'far 档放开飞机');

  // 既有约束仍生效：高开销超过余钱 → NEED 拒
  const ny = cityById('newyork');
  const tooMuch = w.travelWillingCheck({
    legs: [
      { km: 11000, crossBorder: true, from: lz, to: ny },
      { km: 11000, crossBorder: true, from: ny, to: lz },
    ],
    days: 7, to: ny, kind: 'go_to', modeId: 'plane',
  });
  assert.equal(tooMuch.ok, false);
  assert.equal(tooMuch.code, 'NEED');
  assert.match(tooMuch.reason, /far/);
});

/* ---------------- announce / ask / rebook ---------------- */

test('announceDepart / askToDepart：不宣布/不询问超出当前档位的目的地', async () => {
  {
    const { w, events } = makeWorld({
      allowance: 3000,
      state: { phase: 'staying', hereId: 'lanzhou', tripStartedAt: '2026-12-15T00:00:00Z', stayDateKey: '2026-12-17' },
    });
    w.pickNextLeg = () => ({ city: cityById('beijing'), km: 1181 });
    await w.announceDepart(NOW, cityById('lanzhou'));
    assert.equal(w.st.announceDepartOn ?? null, null, 'short 档不该宣布去 1181km 的北京');
    assert.equal(events.some((e) => e.type === 'journey.departing'), false);
  }
  {
    const { w, events } = makeWorld({ allowance: 3000 });
    w.pickNextLeg = () => ({ city: cityById('beijing'), km: 1181 });
    await w.askToDepart(NOW);
    assert.equal(w.st.ask ?? null, null, 'short 档不该询问去 1181km 的北京');
    assert.equal(events.some((e) => e.type === 'journey.ask'), false);
  }
});

test('rebook：stay 档不接新段；short 档不买飞机票', async () => {
  const legBase = {
    id: 'leg-1',
    fromId: 'lanzhou',
    toId: 'xian',
    modeId: 'train',
    km: 502,
    seatId: 'second-class',
    seat: '二等座',
    seatMult: 1,
    durationWorldHours: 4,
    departedAt: '2026-12-17T02:00:00.000Z',
    arriveAt: '2026-12-17T06:00:00.000Z',
    speed: 1,
    viaIds: [],
    createdAt: '2026-12-17T02:00:00.000Z',
    fare: 100,
  };
  {
    const { w } = makeWorld({
      allowance: 999,
      state: { phase: 'traveling', hereId: 'lanzhou', leg: legBase },
    });
    const r = await w.rebookLeg(NOW, cityById('xian'), '飞机');
    assert.equal(r.isError, true, `stay 档不该接改签新段：${r.text}`);
    assert.match(r.text, /stay/);
    assert.match(r.text, /1000/);
  }
  {
    const { w } = makeWorld({
      allowance: 3000,
      state: { phase: 'traveling', hereId: 'lanzhou', leg: legBase },
    });
    const r = await w.rebookLeg(NOW, cityById('xian'), '飞机');
    assert.equal(r.isError, true, `short 档不该买飞机票：${r.text}`);
    assert.match(r.text, /不坐飞机/);
    assert.match(r.text, /short/);
  }
});
