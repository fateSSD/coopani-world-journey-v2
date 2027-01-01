/**
 * 出发前先把「生活层做完了没有」和「钱够不够」两件事问清楚（2026-12-11 Mr.Q 报障）。
 *
 * 原话两条：
 *  · 「life 里还在吃饭，journey 一出发 life 这边还在吃饭……接到 journey 旅行命令后
 *    至少把 life 这边的活干完啊」
 *  · 「肥鱼出去旅游都不看自己有多少钱嘛。。。」
 *
 * ## 病根
 *
 * ① 自动出发那条路在 tick 里挡了 `lifeBusyUntilMs()`，可**他点名走的是 `manual` 那条**
 *    —— 一条挡都没有，于是人饭吃到一半就上车；
 * ② `manual` 路上只有 `affordMode` 判「这张票买不买得起」，**整趟要吃要住的钱没人算**，
 *    也不报给他。
 *
 * ## 这条测试守四件事
 *
 * 1. 生活层还在吃饭 → 不动身，记进 `pendingDepart`，回执说清在等什么、还差几分钟；
 * 2. 到点 → 巡检自己把这一趟补上（他不用再说第二遍）；
 * 3. 钱差得远（连一半都凑不上）→ 不走，把差额与三条路摆出来；
 * 4. 钱够 → 照走，但回执里必须把账摊开（约需多少 / 手上多少 / 走完还剩多少）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');

const NOW = new Date('2026-12-11T10:00:00+08:00');

/** 所有网络请求都当「没配」处理：天气、酒店、POI 一律空响应，走内置兜底。 */
function stubFetch() {
  const real = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input instanceof URL ? input : input?.url ?? input);
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (url.includes('restapi.amap.com')) {
      return json({ status: '1', pois: [], forecasts: [], lives: [] });
    }
    return json({ ok: true, status: '0', message: 'stub' });
  };
  return () => { globalThis.fetch = real; };
}

/** 写一份「模拟鱼生」广播快照。`activityMin` 给了就代表她正在做一件要占场所的事。 */
function writeLife(dir, now, { activityMin = 0, label = '吃顿好的', allowance = 5000 } = {}) {
  const pub = {
    schema: 2,
    schemaVersion: 2,
    updatedAt: now.toISOString(),
    asleepUntil: '',
    ledger: { cash: allowance, ownCash: allowance, allowanceCash: allowance, travelAllowance: allowance, currency: 'CNY' },
    vitals: { food: 60, energy: 70, clean: 60, fun: 60, social: 60, fitness: 20 },
    activity: activityMin > 0
      ? {
          id: 'feast',
          kind: 'act',
          label,
          until: new Date(now.getTime() + activityMin * 60_000).toISOString(),
          occupiesPlace: true,
        }
      : null,
  };
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify(pub), 'utf8');
}

function makeWorld(dir) {
  const w = new JourneyWorld({
    cfg: {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      homeCity: '兰州',
      moneyEnabled: true,
      budget: 0,
      payFromLife: true,
    },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => NOW,
  });
  w.st = { ...w.st, phase: 'home', hereId: 'lanzhou', restingUntil: null };
  /*
   * `tick()` 第一行就是 `if (!this.host) return` —— 不挂宿主，巡检一步都不走。
   * 桩只需要能接住事件与日志，别的一概不做事。
   */
  w.host = {
    pushEvent: async (e) => ({ ...e, cursor: 1 }),
    pushDeferred: () => {},
    pushCandidate: async () => null,
    broadcastState: () => {},
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
  };
  return w;
}

const goTo = (w) => w.tools().find((t) => t.name === 'journey_go_to').handler;

function freshDir() {
  return mkdtempSync(join(tmpdir(), 'jr-depart-'));
}

test('life 还在吃饭：不走，记进 pendingDepart，回执说清在等什么', async () => {
  const dir = freshDir();
  const restore = stubFetch();
  const w = makeWorld(dir);
  try {
    writeLife(dir, NOW, { activityMin: 30 });
    await assert.rejects(w.panelInvoke('now', 'depart', []), /当前正忙，请稍后再试。本次未出发/);
    assert.equal(w.st.pendingDepart, null);
    // 单 25：默认 5000 元属 short 档（≤600km），用西安（约 502km）验证忙时排 pending；
    // 兰州→成都 611km 会被档位拒绝（见 travel-willingness-tiers.test.mjs R1 用例）。
    const r = await goTo(w)({ city: '西安' });
    assert.equal(r.isError, undefined, `不该报错：${r.text}`);
    assert.match(r.text, /正在「吃顿好的」/, `得说清她在忙什么：${r.text}`);
    assert.match(r.text, /还有约 30 分钟/, `得报还要多久：${r.text}`);
    assert.equal(w.st.phase, 'home', '人不能走');
    assert.equal(w.st.pendingDepart?.toId, 'xian', `这一趟要排上：${JSON.stringify(w.st.pendingDepart)}`);
  } finally {
    restore();
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('到点之后：巡检自己把等的那一趟补发出去', async () => {
  const dir = freshDir();
  const restore = stubFetch();
  const w = makeWorld(dir);
  try {
    writeLife(dir, NOW, { activityMin: 30 });
    // 单 25 起 5000 元属 short 档（≤600km），改用 ≤600km 的西安验证等待/补发链路；
    // 成都直线约 611km 超出 short 档上限，见 travel-willingness-tiers.test.mjs。
    await goTo(w)({ city: '西安' });
    assert.equal(w.st.phase, 'home');

    // 时间走 31 分钟：饭吃完，pending 也到点。
    // life 那边的广播也要跟着刷新 —— 快照超过 30 分钟不更新就当没有生活层（`readLifeScheduleFromDir` 的判据）。
    const later = new Date(NOW.getTime() + 31 * 60_000);
    writeLife(dir, later, { activityMin: 0, allowance: 5000 });
    const w2 = new WorldAt(w, later, dir);
    await w2.tick();
    assert.equal(w.st.phase, 'traveling', `该补发这一趟了，实际 ${w.st.phase}`);
    assert.equal(w.st.leg?.toId, 'xian');
    assert.equal(w.st.pendingDepart, null, '补发完要清掉，不能一直挂着');
  } finally {
    restore();
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('钱差得远：不走，把差额和三条路摆出来', async () => {
  const dir = freshDir();
  const restore = stubFetch();
  const w = makeWorld(dir);
  try {
    writeLife(dir, NOW, { allowance: 200 });
    const r = await goTo(w)({ city: '哈尔滨' });
    assert.equal(r.isError, true, `这么点钱不该放行：${r.text}`);
    assert.match(r.text, /差 \d+ 元/, `要报差额：${r.text}`);
    assert.match(r.text, /近一点的城/, `要给替代方案：${r.text}`);
    assert.equal(w.st.phase, 'home');
  } finally {
    restore();
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('钱够：照走，回执把这一趟的账摊开', async () => {
  const dir = freshDir();
  const restore = stubFetch();
  const w = makeWorld(dir);
  try {
    writeLife(dir, NOW, { allowance: 5000 });
    // 单 25：5000 元属 short 档（≤600km），用西安（约 502km）验证钱够照走与「这趟账：」摊开。
    const r = await goTo(w)({ city: '西安' });
    assert.equal(r.isError, undefined, `该走：${r.text}`);
    assert.equal(w.st.phase, 'traveling');
    assert.match(r.text, /这趟账：/, `得把账摊开：${r.text}`);
    assert.match(r.text, /手上 5000 元/, `得说手上多少：${r.text}`);
    assert.match(r.text, /走完大约还剩/, `得说走完还剩多少：${r.text}`);
  } finally {
    restore();
    await w.stop?.();
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * 把世界时间推到 `later` 再跑一次巡检。
 *
 * `tick()` 是私有方法，测试只要它在运行时能调 —— TS 的 `private` 不拦 JS。
 * 时间必须真的推过去（不能只改 pending）：`lifeBusyUntilMs()` 也按同一个钟算。
 */
class WorldAt {
  constructor(w, later, dir) {
    this.w = w;
    this.dir = dir;
    this.later = later;
  }

  async tick() {
    const w = this.w;
    const realNow = w.realNow.bind(w);
    w.realNow = () => this.later;
    w.worldNow = () => this.later;
    try {
      await w.tick();
    } finally {
      w.realNow = realNow;
    }
  }
}
