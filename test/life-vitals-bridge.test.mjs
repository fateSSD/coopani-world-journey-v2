import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { pickMode } = await import('../src/plan/journey.ts');
const { planDay } = await import('../src/plan/dayplan.ts');
const { rollLodging } = await import('../src/plan/lodging.ts');
const { cityById } = await import('../src/geo/cities.ts');
const { purseMethods } = await import('../src/world-purse.ts');
const { planMethods } = await import('../src/world-plan.ts');
const { socialMethods } = await import('../src/world-social.ts');
const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');

test('低精力（effective < 25）时 pickMode 自动避开步行与自行车', () => {
  const from = cityById('suzhou');
  const to = cityById('shanghai');
  for (let i = 0; i < 40; i++) {
    const m = pickMode(from, to, 85, () => (i + 0.5) / 40, false, false, undefined, false, 18);
    assert.ok(m && m.id !== 'walk' && m.id !== 'bike', `不应选到 ${m?.id}`);
  }
});

test('高体质时 dayplan 跳过「脚有点酸」与「走不动」抱怨', () => {
  const city = cityById('chengdu');
  for (let dayIdx = 0; dayIdx < 10; dayIdx++) {
    const plan = planDay({
      city,
      dateKey: `2026-11-${String(10 + dayIdx).padStart(2, '0')}`,
      shape: 'full',
      dayIdx,
      lodging: rollLodging(() => 0.2),
      highFitness: true,
    });
    for (const b of plan.beats) {
      assert.ok(!/脚有点酸|走不动/.test(b.what), `高体质不应出现脚酸文案：${b.what}`);
    }
  }
});

test('低精力放宽景区代步门槛（余钱 200 时低精力放行、正常精力拦住）', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-vitals-'));
  try {
    const now = Date.parse('2026-11-18T08:00:00Z');
    const makePurse = () => ({
      opts: { dataDir: dir },
      cfg: { moneyEnabled: true, budget: 0 },
      st: { spent: 0, earned: 0 },
      realNow: () => new Date(now),
      lifeAllowance: () => 200,
      purseLeft: purseMethods.purseLeft,
      readLifeVitals: purseMethods.readLifeVitals,
      effectiveLifeEnergy: purseMethods.effectiveLifeEnergy,
      spotSpendOk: purseMethods.spotSpendOk,
    });
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      updatedAt: new Date(now - 60_000).toISOString(),
      vitals: { energy: 80, fitness: 30 },
    }));
    assert.equal(makePurse().spotSpendOk(), false);

    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      updatedAt: new Date(now - 60_000).toISOString(),
      vitals: { energy: 20, fitness: 20 },
    }));
    assert.equal(makePurse().spotSpendOk(), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('queueLifeEffect 可在请客模式（amount=0）写五维与心情条子到 life-spend', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-effect-'));
  try {
    writeFileSync(join(dir, 'life-state.json'), '{}');
    const now = Date.parse('2026-11-18T08:00:00Z');
    const ctx = {
      opts: { dataDir: dir },
      realNow: () => new Date(now),
      log: null,
      cleanupSpendTickets: () => {},
      queueLifeSpend: purseMethods.queueLifeSpend,
      queueLifeEffect: purseMethods.queueLifeEffect,
    };
    ctx.queueLifeEffect('大巴过夜', {
      vitalsDelta: { energy: -18 },
      moodlet: { text: '大巴硬坐了一宿，腰背发僵', kind: 'bad', hours: 5 },
    });
    const files = readdirSync(join(dir, 'life-spend')).filter((n) => n.endsWith('.json'));
    assert.equal(files.length, 1);
    const ticket = JSON.parse(readFileSync(join(dir, 'life-spend', files[0]), 'utf8'));
    assert.equal(ticket.amount, 0);
    assert.equal(ticket.vitalsDelta.energy, -18);
    assert.equal(ticket.moodlet.kind, 'bad');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function readSpendTickets(dir) {
  const spendDir = join(dir, 'life-spend');
  if (!existsSync(spendDir)) return [];
  return readdirSync(spendDir)
    .filter((n) => n.endsWith('.json'))
    .map((n) => JSON.parse(readFileSync(join(spendDir, n), 'utf8')));
}

function makePlanStub(dir, city, beat, pledge = null) {
  const now = Date.parse('2026-11-20T08:00:00Z');
  return {
    opts: { dataDir: dir },
    cfg: { moneyEnabled: true, budget: 0 },
    st: { hereId: city.id, phase: 'staying', lastBeatKey: null, rest: null, pledge },
    plan: { lodging: { tier: 'view' }, weather: null, beats: [beat] },
    host: null,
    pendingBeats: new Map(),
    realNow: () => new Date(now),
    persist() {},
    push: async () => {},
    purseRich: () => false,
    maybePhoto: async () => {},
    cleanupSpendTickets() {},
    queueLifeSpend: purseMethods.queueLifeSpend,
    queueLifeEffect: purseMethods.queueLifeEffect,
    advanceBeats: planMethods.advanceBeats,
  };
}

test('advanceBeats 在独行普通/互动景点及有旅伴（pledge）时均按真实口径反哺社交', async () => {
  const city = cityById('jiayuguan');
  const nowDate = new Date('2026-11-20T08:00:00Z');

  // 1. 独行普通景点（无中段）-> fun +14, social +6
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-beat-solo-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}');
      const stub = makePlanStub(dir, city, { kind: 'activity', at: 10, what: '城墙上走了一圈，看风吹沙子' });
      await stub.advanceBeats(nowDate, city, 10.5, '2026-11-20');
      const tickets = readSpendTickets(dir);
      assert.equal(tickets.length, 1);
      assert.equal(tickets[0].vitalsDelta.fun, 14);
      assert.equal(tickets[0].vitalsDelta.social, 6);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 2. 独行互动/讲解景点 -> social +8
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-beat-talk-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}');
      const stub = makePlanStub(dir, city, { kind: 'activity', at: 15, what: '在悬壁长城门口请了个讲解，一路听下来' });
      await stub.advanceBeats(nowDate, city, 15.2, '2026-11-20');
      const tickets = readSpendTickets(dir);
      assert.equal(tickets.length, 1);
      assert.equal(tickets[0].vitalsDelta.social, 8);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 3. 已到站同城旅伴（st.pledge.arrivedAt 非空且同城）-> social +16（回归修掉不存在字段 st.mate）
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-beat-mate-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}');
      const pledge = { cityId: city.id, days: 3, withPet: '大肥鱼', inviteId: 'abcdef0123456789', acceptedAt: nowDate.toISOString(), arrivedAt: nowDate.toISOString() };
      const stub = makePlanStub(dir, city, { kind: 'activity', at: 15, what: '一起上城楼逛' }, pledge);
      await stub.advanceBeats(nowDate, city, 15.2, '2026-11-20');
      const tickets = readSpendTickets(dir);
      assert.equal(tickets.length, 1);
      assert.equal(tickets[0].vitalsDelta.social, 16);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 4. 早饭与正餐在独行与有旅伴时分别反哺小额社交
  for (const [kind, hasMate, expected] of [
    ['breakfast', false, 2],
    ['breakfast', true, 5],
    ['lunch', false, 2],
    ['lunch', true, 8],
  ]) {
    const dir = mkdtempSync(join(tmpdir(), 'jr-beat-meal-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}');
      const pledge = hasMate
        ? { cityId: city.id, days: 2, withPet: '小满', inviteId: 'abcdef0123456789', acceptedAt: nowDate.toISOString(), arrivedAt: nowDate.toISOString() }
        : null;
      const stub = makePlanStub(dir, city, { kind, at: 12, what: '吃一顿当地特色' }, pledge);
      await stub.advanceBeats(nowDate, city, 12.5, '2026-11-20');
      const tickets = readSpendTickets(dir);
      assert.equal(tickets.length, 1);
      assert.equal(tickets[0].vitalsDelta.social, expected, `${kind} hasMate=${hasMate}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('socialMethods（留路标/发邀约/接邀约/被接认领）在装有 life 时发社交反哺，未装时不建目录', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const method = (init && init.method) || 'GET';
    if (u.includes('/signposts') && method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (u.includes('/invite') && method === 'POST') {
      return { ok: true, status: 200, json: async () => ({ ok: true, id: '1234567890abcdef' }) };
    }
    if (u.includes('/invite') && u.includes('mine=1')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          list: [{ id: 'fedcba9876543210', pet: '小汐', to: 'chengdu', days: 3, note: '', pace: 1 }],
        }),
      };
    }
    if (u.includes('/invite') && method === 'GET') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          list: [{ id: 'abcdef0123456789', pet: '小满', to: 'chengdu', days: 2, note: '去成都', pace: 1 }],
        }),
      };
    }
    if (u.includes('/accept') && method === 'POST') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, with: '小满', to: 'chengdu', days: 2, note: '去成都', pace: 1 }),
      };
    }
    return { ok: false, status: 404, json: async () => ({ ok: false }) };
  };

  const makeSocialStub = (dir) => {
    const nowDate = new Date('2026-11-20T08:00:00Z');
    const here = cityById('jiayuguan');
    const home = cityById('lanzhou');
    return {
      opts: { dataDir: dir, botName: '大肥鱼' },
      cfg: { meetUrl: 'https://x.test', askBeforeDepart: false },
      st: {
        phase: 'staying',
        hereId: here.id,
        returning: false,
        work: null,
        pledge: null,
        claimedInvites: [],
        pets: {},
      },
      log: { info() {}, warn() {} },
      partyLog: { add() {} },
      realNow: () => nowDate,
      worldNow: () => nowDate,
      meetOptions: () => ({ url: 'https://x.test', uid: '0123456789abcdef01234567', pet: '大肥鱼' }),
      cityOrNull: (id) => cityById(id) ?? null,
      cityName: (id) => cityById(id)?.name ?? id,
      resolveHome: () => ({ city: home }),
      speedNow: () => 1,
      isTight: () => false,
      noFly: () => false,
      affordMode: () => undefined,
      /*
       * 这个桩不测钱（`isTight` 恒 false、`affordMode` 恒放行），所以「整趟撑不撑得住」
       * 也按放行处理 —— 2026-11-21 加的那条判据在这里不该起作用。
       * 要测钱不够就别接约，在 `pledge-purse.test.mjs`，那边用的是真 World。
       */
      pledgeAffordable: () => ({ ok: true, need: 0, left: null, fare: 0, bed: 0, meals: 0, days: 1 }),
      rememberPet() {},
      persist() {},
      push: async () => {},
      reopenTodayDecision: () => 'later',
      activePledge: socialMethods.activePledge,
      nameOf: socialMethods.nameOf,
      whoOfPledge: socialMethods.whoOfPledge,
      cleanupSpendTickets() {},
      queueLifeSpend: purseMethods.queueLifeSpend,
      queueLifeEffect: purseMethods.queueLifeEffect,
      signpost: socialMethods.signpost,
      inviteSomeone: socialMethods.inviteSomeone,
      takeInvite: socialMethods.takeInvite,
      claimTakenInvite: socialMethods.claimTakenInvite,
    };
  };

  try {
    // 1. 装有 life 时四条社交行为均写入对应 social 反哺条子
    const dir = mkdtempSync(join(tmpdir(), 'jr-soc-life-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}');
      const stub = makeSocialStub(dir);
      await stub.signpost('城墙北门风大，带件风衣', '嘉峪关');
      await stub.inviteSomeone('成都', 2, '一起吃串串');
      await stub.takeInvite('abcdef0123456789');
      stub.st.pledge = null;
      await stub.claimTakenInvite(stub.meetOptions(), new Date('2026-11-20T08:00:00Z'));

      const tickets = readSpendTickets(dir);
      const socials = tickets.map((t) => t.vitalsDelta?.social).sort((a, b) => a - b);
      assert.deepEqual(socials, [4, 5, 12, 12], `预期写出 [4,5,12,12]，实际：${JSON.stringify(socials)}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // 2. 未装 life（无 life-state.json）时绝不创建 life-spend 目录
    const dirNoLife = mkdtempSync(join(tmpdir(), 'jr-soc-nolife-'));
    try {
      const stub = makeSocialStub(dirNoLife);
      await stub.signpost('顺路留句话', '嘉峪关');
      await stub.inviteSomeone('成都', 2, '走一趟');
      await stub.takeInvite('abcdef0123456789');
      stub.st.pledge = null;
      await stub.claimTakenInvite(stub.meetOptions(), new Date('2026-11-20T08:00:00Z'));

      assert.equal(existsSync(join(dirNoLife, 'life-spend')), false, '未装 life 时不应创建 life-spend 目录');
    } finally {
      rmSync(dirNoLife, { recursive: true, force: true });
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('arrive 抵达约定目的地与旅伴碰头时写入社交 +20、娱乐 +10 与正面 moodlet', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-arrive-mate-'));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  const nowISO = '2026-11-20T08:00:00Z';
  const nowDate = new Date(nowISO);
  const leg = {
    id: 'leg-mate-1',
    fromId: 'lanzhou',
    toId: 'chengdu',
    modeId: 'train',
    grade: 'second',
    km: 800,
    fare: 200,
    startedAt: '2026-11-19T12:00:00Z',
    arrivesAt: nowISO,
    durationHours: 20,
  };
  writeFileSync(join(dir, 'life-state.json'), '{}');
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    phase: 'traveling',
    hereId: 'lanzhou',
    leg,
    pledge: {
      cityId: 'chengdu',
      days: 3,
      withPet: '小满',
      inviteId: 'abcdef0123456789',
      acceptedAt: '2026-11-19T10:00:00Z',
      arrivedAt: null,
    },
  });
  const world = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => nowDate,
  });
  try {
    await world.start({
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => ({ ...e, blobs: [] }),
      pushDeferred() {},
      store: {},
      drainPendingEvents: async () => [],
    });
    await world.arrive(nowDate, leg);
    const tickets = readSpendTickets(dir);
    const meetTicket = tickets.find((t) => t.note === '和旅伴碰头');
    assert.ok(meetTicket, `应产生「和旅伴碰头」条子，实际条子：${JSON.stringify(tickets)}`);
    assert.equal(meetTicket.amount, 0);
    assert.equal(meetTicket.vitalsDelta.social, 20);
    assert.equal(meetTicket.vitalsDelta.fun, 10);
    assert.equal(meetTicket.moodlet?.kind, 'good');
  } finally {
    await world.stop?.();
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('酒店夜间自动节拍（冲热水澡/泡澡/健身房/纯回酒店）、跨多节拍进 sleep 点及手动 hotelNight 均按真实口径反哺', async () => {
  const { hotelNightLifeEffect } = await import('../src/plan/leisure.ts');
  const city = cityById('wenzhou') ?? cityById('jiayuguan');
  const nowDate = new Date('2026-12-03T13:00:00Z');

  // 1. 经济型酒店自动冲热水澡（带 hotelAction 与纯历史文案两种形式）-> clean +50 + 热水澡好心情
  for (const beat of [
    { kind: 'hotel', at: 20.75, what: '舒舒服服冲了个热水澡，躺下没多久就泛起困意', hotelAction: 'bath', hotelLabel: '冲个澡' },
    { kind: 'hotel', at: 20.75, what: '舒舒服服冲了个热水澡，躺下没多久就泛起困意' },
  ]) {
    const dir = mkdtempSync(join(tmpdir(), 'jr-hotel-bath-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}');
      const stub = {
        ...makePlanStub(dir, city, beat),
        plan: { lodging: { tier: 'budget' }, weather: null, beats: [beat] },
      };
      await stub.advanceBeats(nowDate, city, 22.0, '2026-12-03');
      const tickets = readSpendTickets(dir);
      assert.equal(tickets.length, 1);
      assert.equal(tickets[0].note, '酒店冲热水澡');
      assert.equal(tickets[0].vitalsDelta.clean, 50);
      assert.match(tickets[0].moodlet?.text ?? '', /热水澡/);
      assert.equal(tickets[0].moodlet?.kind, 'good');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 2. 高档泡澡 -> clean +55, energy +6；健身房 -> clean -8, energy -8, fun +10, fitness +2；纯回酒店 -> clean +10
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-hotel-kinds-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}');
      const stub = {
        ...makePlanStub(dir, city, { kind: 'hotel', at: 20.75, what: '放了一缸热水慢慢泡澡，窗留了条小缝，透进一点清凉夜风' }),
        st: { hereId: city.id, phase: 'staying', lastBeatKey: '2026-12-03|dinner|18.5', rest: null, pledge: null },
        plan: {
          lodging: { tier: 'luxury' },
          weather: null,
          beats: [
            { kind: 'hotel', at: 20.0, what: '回酒店放好东西。' },
            { kind: 'hotel', at: 20.75, what: '放了一缸热水慢慢泡澡，窗留了条小缝，透进一点清凉夜风', hotelAction: 'bath', hotelLabel: '泡澡' },
          ],
        },
      };
      await stub.advanceBeats(nowDate, city, 22.0, '2026-12-03');
      const tickets = readSpendTickets(dir);
      assert.equal(tickets.length, 2);
      const backTicket = tickets.find((t) => t.note === '回酒店落脚歇息');
      const bathTicket = tickets.find((t) => t.note === '酒店泡澡');
      assert.equal(backTicket?.vitalsDelta?.clean, 18);
      assert.equal(bathTicket?.vitalsDelta?.clean, 55);
      assert.equal(bathTicket?.vitalsDelta?.energy, 6);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-hotel-gym-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}');
      const gymBeat = { kind: 'hotel', at: 20.75, what: '去健身房慢跑了三公里', hotelAction: 'gym', hotelLabel: '健身房' };
      const stub = {
        ...makePlanStub(dir, city, gymBeat),
        plan: { lodging: { tier: 'view' }, weather: null, beats: [gymBeat] },
      };
      await stub.advanceBeats(nowDate, city, 21.0, '2026-12-03');
      const tickets = readSpendTickets(dir);
      assert.equal(tickets.length, 1);
      assert.equal(tickets[0].vitalsDelta.clean, -8);
      assert.equal(tickets[0].vitalsDelta.energy, -8);
      assert.equal(tickets[0].vitalsDelta.fun, 10);
      assert.equal(tickets[0].fitnessDelta, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 3. 跨多节点进入 sleep 点：虽不推唤醒事件，但 dinner 与 hotel(bath) 反哺均不得丢失
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-beat-sleep-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}');
      const stub = {
        ...makePlanStub(dir, city, { kind: 'sleep', at: 22.5, what: '睡了' }),
        st: { hereId: city.id, phase: 'staying', lastBeatKey: '2026-12-03|activity|14.5', rest: null, pledge: null },
        plan: {
          lodging: { tier: 'budget' },
          weather: null,
          beats: [
            { kind: 'activity', at: 14.5, what: '下午逛江心屿' },
            { kind: 'dinner', at: 18.5, what: '吃碗温州鱼丸汤' },
            { kind: 'hotel', at: 20.75, what: '舒舒服服冲了个热水澡，躺下没多久就泛起困意', hotelAction: 'bath', hotelLabel: '冲个澡' },
            { kind: 'sleep', at: 22.5, what: '睡了' },
          ],
        },
      };
      await stub.advanceBeats(nowDate, city, 23.0, '2026-12-03');
      const tickets = readSpendTickets(dir);
      assert.equal(tickets.length, 3, `跨过 activity+dinner+bath 进入 sleep 应补发 3 张条子，实际 ${JSON.stringify(tickets)}`);
      assert.ok(tickets.some((t) => t.note === '旅途正餐' && t.vitalsDelta.food === 30));
      assert.ok(tickets.some((t) => t.note === '酒店冲热水澡' && t.vitalsDelta.clean === 50));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // 4. 手动 hotelNight 工具与统一映射函数口径一致
  {
    const dir = mkdtempSync(join(tmpdir(), 'jr-hotel-manual-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}');
      const eff = hotelNightLifeEffect('bath', '冲个澡', 'budget');
      assert.equal(eff.vitalsDelta.clean, 50);
      assert.equal(eff.moodlet?.kind, 'good');
      const stub = {
        opts: { dataDir: dir },
        cfg: { moneyEnabled: true, budget: 0 },
        st: { hereId: city.id, phase: 'staying', lastBeatKey: null },
        plan: { lodging: { tier: 'budget', name: '如家酒店', amen: [], around: [], kind: '快捷连锁酒店' }, weather: null, beats: [] },
        worldNow: () => new Date('2026-12-03T13:00:00Z'),
        realNow: () => nowDate,
        cityOrNull: () => city,
        purseLeft: () => 500,
        healLodgingFacts: (lod) => ({ healed: false, lod }),
        addSpent() {},
        persist() {},
        pushBeat() {},
        cleanupSpendTickets() {},
        queueLifeSpend: purseMethods.queueLifeSpend,
        queueLifeEffect: purseMethods.queueLifeEffect,
        hotelNight: planMethods.hotelNight,
      };
      const res = await stub.hotelNight('bath');
      assert.equal(Boolean(res.isError), false);
      const tickets = readSpendTickets(dir);
      assert.equal(tickets.length, 1);
      assert.equal(tickets[0].act, 'wash');
      assert.equal(tickets[0].amount, 0);
      assert.match(res.text, /30 分钟/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
