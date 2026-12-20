/**
 * journey 2.21.1 洗浴读条 / 兜底景点五维 / 拍照反哺回归。
 * 对应只读根因报告第五节 journey 项 5-9。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { planMethods } = await import('../src/world-plan.ts');
const { purseMethods, readLifeScheduleFromDir } = await import('../src/world-purse.ts');
const { cityById } = await import('../src/geo/cities.ts');

const NOW = new Date('2026-12-03T13:00:00Z'); // 温州当地 21:00
const DATE_KEY = '2026-12-03';

function tickets(dir) {
  const d = join(dir, 'life-spend');
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((n) => n.endsWith('.json'))
    .map((n) => JSON.parse(readFileSync(join(d, n), 'utf8')));
}

function ledger() {
  return { sentKeys: [], bathDoneDays: [], scheduledMeals: [] };
}

function hotelStub(dir, { withLife = true, schedule } = {}) {
  const city = cityById('wenzhou') ?? cityById('jiayuguan');
  if (withLife) writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
  if (schedule) writeFileSync(join(dir, 'life-public.json'), JSON.stringify(schedule), 'utf8');
  return {
    city,
    opts: { dataDir: dir },
    cfg: { moneyEnabled: true, budget: 0 },
    st: { hereId: city.id, phase: 'staying', lastBeatKey: null, lifeEffectLedger: ledger() },
    plan: { lodging: { tier: 'budget', name: '如家酒店', amen: [], around: [], kind: '快捷连锁酒店' }, weather: null, beats: [] },
    worldNow: () => NOW,
    realNow: () => NOW,
    cityOrNull: () => city,
    purseLeft: () => 500,
    healLodgingFacts: (lod) => ({ healed: false, lod }),
    addSpent() {},
    persist() {},
    pushBeat() {},
    cleanupSpendTickets() {},
    queueLifeSpend: purseMethods.queueLifeSpend,
    queueLifeEffect: purseMethods.queueLifeEffect,
    readLifeSchedule: () => readLifeScheduleFromDir(dir, NOW.getTime()),
    hotelNight: planMethods.hotelNight,
  };
}

function beatStub(dir, city, beats, { cfg = {}, push, schedule } = {}) {
  if (schedule) writeFileSync(join(dir, 'life-public.json'), JSON.stringify(schedule), 'utf8');
  return {
    opts: { dataDir: dir },
    cfg: { moneyEnabled: true, budget: 0, ...cfg },
    st: {
      hereId: city.id, phase: 'staying', lastBeatKey: null, rest: null, pledge: null,
      lifeEffectLedger: ledger(),
    },
    plan: { lodging: { tier: 'budget' }, weather: null, beats },
    realNow: () => NOW,
    persist() {},
    push: push ?? (async () => {}),
    purseRich: () => false,
    maybePhoto: async () => {},
    recordSpotVisit() {},
    cleanupSpendTickets() {},
    queueLifeSpend: purseMethods.queueLifeSpend,
    queueLifeEffect: purseMethods.queueLifeEffect,
    readLifeSchedule: schedule ? () => readLifeScheduleFromDir(dir, NOW.getTime()) : undefined,
    advanceBeats: planMethods.advanceBeats,
  };
}

function idleSchedule(extra = {}) {
  return { schema: 2, updatedAt: NOW.toISOString(), ...extra };
}

test('5. hotelNight(bath) 装 life 且空闲：wash 票无 vitalsDelta、进行态回执、标 bathDoneDays、同晚不重发', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-bath-wash-'));
  try {
    const stub = hotelStub(dir, { schedule: idleSchedule() });
    const res = await stub.hotelNight('bath');
    assert.equal(res.isError, undefined, `不该被拒：${res.text}`);
    assert.match(res.text, /30 分钟/, `回执要说明进行态：${res.text}`);
    const all = tickets(dir);
    assert.equal(all.length, 1, `应只递 1 张票：${JSON.stringify(all)}`);
    assert.equal(all[0].amount, 0);
    assert.equal(all[0].act, 'wash');
    assert.equal('vitalsDelta' in all[0], false, 'wash 票不得叠 vitalsDelta');
    assert.ok(stub.st.lifeEffectLedger.bathDoneDays.includes(`${DATE_KEY}|${stub.city.id}`), '应标记 bathDoneDays');
    const res2 = await stub.hotelNight('bath');
    assert.equal(tickets(dir).length, 1, '同晚再调不重复发票');
    assert.match(res2.text, /已经泡过一次/, `重复回执：${res2.text}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('6. hotelNight(bath) life 正忙/正睡：isError 报剩余分钟、不发票、不标 bathDoneDays', async () => {
  const until = new Date(NOW.getTime() + 20 * 60_000).toISOString();
  for (const schedule of [
    idleSchedule({ activity: { id: 'eat', label: '吃饭', kind: 'act', until } }),
    idleSchedule({ asleepUntil: until }),
  ]) {
    const dir = mkdtempSync(join(tmpdir(), 'jr-bath-busy-'));
    try {
      const stub = hotelStub(dir, { schedule });
      const res = await stub.hotelNight('bath');
      assert.equal(res.isError, true, `忙/睡中应被拒：${res.text}`);
      assert.match(res.text, /20 分钟/, `应报剩余分钟：${res.text}`);
      assert.equal(tickets(dir).length, 0, '被拒不得发票');
      assert.equal(stub.st.lifeEffectLedger.bathDoneDays.length, 0, '被拒不得标 bathDoneDays');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('7. advanceBeats 跨 fallback 兜底景点：不推 journey.beat，但写 fun26/social10 且幂等', async () => {
  const city = cityById('jiayuguan');
  const dir = mkdtempSync(join(tmpdir(), 'jr-fallback-spot-'));
  try {
    writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
    const beat = { at: 11, kind: 'activity', what: '黄龙景区', spot: '黄龙', until: 13, fallback: true };
    const pushed = [];
    const stub = beatStub(dir, city, [beat], { push: async (ev) => pushed.push(ev) });
    await stub.advanceBeats(NOW, city, 11.5, DATE_KEY);
    assert.equal(pushed.length, 0, `兜底景点不该推 journey.beat：${JSON.stringify(pushed)}`);
    const spot = tickets(dir).find((t) => t.note === '逛景点');
    assert.ok(spot, `应有景点反哺：${JSON.stringify(tickets(dir))}`);
    assert.equal(spot.vitalsDelta.fun, 26);
    assert.equal(spot.vitalsDelta.social, 10);
    await stub.advanceBeats(NOW, city, 11.5, DATE_KEY);
    assert.equal(tickets(dir).filter((t) => t.note === '逛景点').length, 1, '二次巡检不重发');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('8. free 单拍 fun26 / auto 双拍合计 fun28；withUser 按同行档结算社交', async () => {
  const city = cityById('jiayuguan');
  const cases = [
    { name: 'free', cfg: {}, beats: [{ at: 10, kind: 'activity', what: '逛古城', spot: '古城', until: 12 }], fun: 26, social: 10 },
    {
      name: 'auto', cfg: {}, beats: [
        { at: 10, kind: 'activity', what: '逛古城', spot: '古城', until: 12 },
        { at: 11, kind: 'activity', what: '古城中段', spot: '古城' },
      ], fun: 28, social: 12,
    },
    { name: 'withUser', cfg: { withUser: true }, beats: [{ at: 10, kind: 'activity', what: '逛古城', spot: '古城', until: 12 }], fun: 26, social: 20 },
  ];
  for (const c of cases) {
    const dir = mkdtempSync(join(tmpdir(), 'jr-fun-social-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
      const stub = beatStub(dir, city, c.beats, { cfg: c.cfg });
      await stub.advanceBeats(NOW, city, 12.5, DATE_KEY);
      const spots = tickets(dir).filter((t) => t.note === '逛景点');
      assert.equal(spots.reduce((n, t) => n + t.vitalsDelta.fun, 0), c.fun, `${c.name} fun 口径`);
      assert.equal(spots.reduce((n, t) => n + t.vitalsDelta.social, 0), c.social, `${c.name} social 口径`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('9. takePhotoForUser 成功出图同日最多 2 次 fun6/social4，第 3 次不重复', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-photo-fun-'));
  try {
    writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
    const w = new JourneyWorld({
      cfg: {
        ...JOURNEY_DEFAULTS(), enabled: true, imageProtocol: 'openai',
        imageApi: 'https://api.example.com/v1', imageModel: 'flux', imageKey: 'sk-test',
      },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => new Date('2026-12-03T04:00:00Z'),
    });
    w.st = { ...w.st, phase: 'staying', hereId: 'chengdu', stayDateKey: DATE_KEY, stayStartedAt: '2026-12-03T00:00:00Z' };
    w.maybePhoto = async () => ({ ok: true, title: ' Chengdu' });
    for (let i = 0; i < 3; i++) await w.takePhotoForUser('ground', 'ground', '', '');
    const photo = tickets(dir).filter((t) => t.note === '旅途拍照');
    assert.equal(photo.length, 2, `同日最多 2 次：${JSON.stringify(photo)}`);
    for (const t of photo) {
      assert.equal(t.vitalsDelta.fun, 6);
      assert.equal(t.vitalsDelta.social, 4);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('补：自动 bath 格在线实时发 wash 读条票，离线补记保留 vitalsDelta', async () => {
  const city = cityById('jiayuguan');
  for (const [localNow, act] of [[21.0, 'wash'], [22.0, undefined]]) {
    const dir = mkdtempSync(join(tmpdir(), 'jr-auto-bath-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
      const beat = { kind: 'hotel', at: 20.75, what: '冲了个热水澡', hotelAction: 'bath', hotelLabel: '冲个澡' };
      const stub = beatStub(dir, city, [beat]);
      await stub.advanceBeats(NOW, city, localNow, DATE_KEY);
      const bath = tickets(dir).find((t) => t.note === '酒店冲热水澡');
      assert.ok(bath, `应有洗浴票：${JSON.stringify(tickets(dir))}`);
      assert.equal(bath.act, act, `实时=${localNow - beat.at <= 0.5} 的 act 口径`);
      if (act === 'wash') assert.equal('vitalsDelta' in bath, false, '实时 wash 票不叠 vitalsDelta');
      else assert.equal(bath.vitalsDelta.clean, 50, '离线补记保留 vitalsDelta');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('补2：life 正做非占场所活动 chat/rest 时自动 bath 回落 vitalsDelta，不发必被拒的 wash 票', async () => {
  const city = cityById('jiayuguan');
  const until = new Date(NOW.getTime() + 20 * 60_000).toISOString();
  for (const id of ['chat', 'rest']) {
    const dir = mkdtempSync(join(tmpdir(), 'jr-bath-nonocc-'));
    try {
      writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
      const beat = { kind: 'hotel', at: 20.75, what: '冲了个热水澡', hotelAction: 'bath', hotelLabel: '冲个澡' };
      const stub = beatStub(dir, city, [beat], {
        schedule: idleSchedule({
          activity: { id, label: id === 'chat' ? '聊天' : '歇会儿', kind: 'act', occupiesPlace: false, until },
        }),
      });
      await stub.advanceBeats(NOW, city, 21.0, DATE_KEY);
      const bath = tickets(dir).find((t) => t.note === '酒店冲热水澡');
      assert.ok(bath, `应有洗浴票：${JSON.stringify(tickets(dir))}`);
      assert.equal(bath.act, undefined, `${id} 读条中不得发必被拒的 wash 票`);
      assert.equal(bath.vitalsDelta.clean, 50, `${id} 读条中应回落 vitalsDelta`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('补3：两条无 spot 的无关 activity 不互为中段，带 until 的单景点按 fun26 结算', async () => {
  const city = cityById('jiayuguan');
  const dir = mkdtempSync(join(tmpdir(), 'jr-nospot-spots-'));
  try {
    writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
    const beats = [
      { at: 10, kind: 'activity', what: '城墙上走了一圈' },
      { at: 14, kind: 'activity', what: '下午逛江边', until: 17 },
    ];
    const stub = beatStub(dir, city, beats);
    await stub.advanceBeats(NOW, city, 17.5, DATE_KEY);
    const spots = tickets(dir).filter((t) => t.note === '逛景点');
    assert.equal(spots.length, 2, `两条都不该丢：${JSON.stringify(spots)}`);
    const late = spots.find((t) => t.vitalsDelta.fun === 26);
    assert.ok(late, `带 until 的单景点不该腰斩为 14/6：${JSON.stringify(spots)}`);
    assert.equal(late.vitalsDelta.social, 10);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
