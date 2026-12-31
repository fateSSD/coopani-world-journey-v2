/**
 * 更新播报（2026-12-22）：升级后说变了什么、线上有新版提前打个招呼。
 *
 * 守四条：
 * 1. 只有真的说出口（宿主调了 `render()` 并通过复核）才算播报过 —— 挂进队列不算；
 * 2. 全新安装不播、同版重启不播、降级不播；存量老用户第一次只说当前这一版；
 * 3. 文案有硬上限（离线 600 字、云端 450 字），最多 3 个版本；
 * 4. 两个扩展共用一个 10 分钟冷却锁，谁也不抢谁的话。
 */
const { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { parseChangelog, UpdateNotice, PEER_COOLDOWN_MS } = await import('../src/update-notice.ts');
const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { PKG_VERSION } = await import('../src/constants.ts');
const { StateStore, initialState } = await import('../src/state.ts');
const assert = (await import('node:assert/strict')).default;
const { test } = await import('node:test');

const PKG = 'coopani-world-journey';
const NOTICE = (d) => join(d, `version-notice-${PKG}.json`);
const LOCK = (d) => join(d, 'version-notice-cooldown.json');
const MIN = 60_000;
const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const cps = (s) => Array.from(s).length;
const quiet = { info() {}, warn() {}, error() {}, trace() {}, debug() {} };

const CHANGELOG = `# 更新日志

## [Unreleased]

- 还没发的改动

## 2.23.0 — 2026-12-22（第十一批：发车模式）

- **新增：中文三档发车模式**（单 41，\`src/config.ts\`、\`src/ui.ts\`）：由鱼自主决定 / 出发前先问我 / 自动。
- **修：早茶成功键与失败重试**（单 41）：早茶推送失败不占成功键。
- **兼容/校验**：\`ENV_PROMPT.md\` 与 2.22.0 逐字节一致；新增 test。
- describe.json 事件表同步。

## 2.22.1 - 2026-12-21

### 新增与优化

- 修：返程问答持久化。
- 修：统一稳定 ID。

### 兼容与预算

- ENV_PROMPT.md 零字节改动

## 2.22.0 — 2026-12-20（摘要）

- **新增：第 267 城赛里木湖**（\`src/geo/cities.ts\`）：补齐 12 张表。
- 新增：自有资金出游硬门槛：四态判定与严格时间戳守卫。

## 2.21.0 — 2026-12-18（摘要）

- 新增：something older。
`;

function make(d, opts = {}) {
  const changelogPath = opts.changelogPath ?? join(d, 'CHANGELOG.md');
  if (opts.changelog !== false && !existsSync(changelogPath)) writeFileSync(changelogPath, CHANGELOG, 'utf8');
  return new UpdateNotice({ dataDir: d, pkg: PKG, displayName: '大肥鱼环游世界', current: opts.current ?? '2.23.0', changelogPath });
}
const plan = (n, hasExistingSave, nowMs = NOW) => n.planInstalled({ enabled: true, hasExistingSave, nowMs });
const deliver = (n, draft, nowMs = NOW, isAllowed = () => true) => n.tryCommitRender(draft, { isAllowed, nowMs });
const state = (d) => JSON.parse(readFileSync(NOTICE(d), 'utf8'));

/* ---------------- 解析 CHANGELOG ---------------- */

test('两种标题写法都认；跳过 Unreleased、「兼容与预算」小节和纯工程尾注', () => {
  const secs = parseChangelog(CHANGELOG);
  assert.deepEqual(secs.map((s) => s.version), ['2.23.0', '2.22.1', '2.22.0', '2.21.0']);
  assert.equal(secs[0].headingNote.includes('发车模式'), true, '括号里的摘要没留下来');
  assert.deepEqual(secs[0].items, [
    '新增：中文三档发车模式：由鱼自主决定 / 出发前先问我 / 自动。',
    '修：早茶成功键与失败重试：早茶推送失败不占成功键。',
  ], '工程尾注（兼容校验、文件名）不该说给人听');
  assert.deepEqual(secs[1].items, ['修：返程问答持久化。', '修：统一稳定 ID。'], '「兼容与预算」小节的条目漏进来了');
});

test('只读 CHANGELOG 前 64 KiB：截断处不劈汉字，前面的版本完整', () => {
  const d = mkdtempSync(join(tmpdir(), 'un-head-'));
  /* 每个版本节约 300 字节，写 400 个，远超 64 KiB；每条里都带会被劈开的汉字。 */
  const body = Array.from({ length: 400 }, (_, i) => `## 1.${Math.floor(i / 100)}.${i % 100} — 2026-01-01\n\n- 新增：第${i}项改动，的内容再长一点再长一点再长一点再长一点。\n`).join('\n');
  writeFileSync(join(d, 'CHANGELOG.md'), `# 更新日志\n\n${body}`, 'utf8');
  const n = make(d, { current: '1.3.99' });
  const draft = n.planInstalled({ enabled: true, hasExistingSave: true, nowMs: NOW });
  assert.ok(draft && draft.text.includes('v1.3.99'), '64 KiB 里的版本没读到');
  assert.equal(draft.text.includes('\uFFFD'), false, '截断处出现了乱码');
  assert.match(draft.text, /第399项改动/, '最新一版应紧挨标题、完整可读');
  rmSync(d, { recursive: true, force: true });
});

test('真实 CHANGELOG.md 能解析出当前版本，且不含「兼容」条目', () => {
  const secs = parseChangelog(readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8'));
  assert.equal(secs[0]?.version, PKG_VERSION);
  assert.ok(secs[0].items.length > 0 && secs[0].items.length <= 4);
  assert.equal(secs[0].items.some((i) => /^兼容|^校验/.test(i)), false);
});

/* ---------------- 四态 ---------------- */

test('全新首装：不播，只把当前版本记成起点', () => {
  const d = mkdtempSync(join(tmpdir(), 'un-fresh-'));
  const n = make(d);
  assert.equal(plan(n, false), null);
  assert.equal(state(d).lastAnnouncedVersion, '2.23.0');
  /* 之后同版重启：安静。 */
  assert.equal(plan(n, true), null);
  rmSync(d, { recursive: true, force: true });
});

test('存量老用户第一次（有存档、没播报记录）：只说当前这一版，不倒历史', () => {
  const d = mkdtempSync(join(tmpdir(), 'un-old-'));
  const draft = plan(make(d), true);
  assert.equal(draft.kind, 'installed');
  assert.match(draft.text, /\[扩展已更新 · 大肥鱼环游世界 v2\.23\.0\]/);
  assert.match(draft.text, /v2\.23\.0：/);
  assert.equal(draft.text.includes('v2.22.'), false, '把老版本的历史倒出来了');
  assert.equal(existsSync(NOTICE(d)), false, '挂单阶段不该落盘');
});

test('降级：安静改写基线；关着开关：什么都不写', () => {
  const d = mkdtempSync(join(tmpdir(), 'un-down-'));
  writeFileSync(NOTICE(d), JSON.stringify({ lastAnnouncedVersion: '2.24.0', announcedAt: '', notifiedLatest: '2.25.0', notifiedAt: 'x' }), 'utf8');
  const n = make(d);
  assert.equal(n.planInstalled({ enabled: false, hasExistingSave: true, nowMs: NOW }), null);
  assert.equal(state(d).lastAnnouncedVersion, '2.24.0', '关着开关期间不许吞掉升级态');
  assert.equal(plan(n, true), null);
  assert.deepEqual(state(d), { lastAnnouncedVersion: '2.23.0', announcedAt: new Date(NOW).toISOString(), notifiedLatest: '2.25.0', notifiedAt: 'x' });
});

test('跨 5 个版本升级：只说最近 3 版并注明；文案不超过 600 字；更新日志缺失时诚实兜底', () => {
  const d = mkdtempSync(join(tmpdir(), 'un-cross-'));
  writeFileSync(join(d, 'CHANGELOG.md'), Array.from({ length: 6 }, (_, i) => `## 2.${18 + i}.0 — 2026-12-01\n\n- ${'新增：这一版的变化写得比较长，'.repeat(8)}${i}\n`).join('\n'), 'utf8');
  writeFileSync(NOTICE(d), JSON.stringify({ lastAnnouncedVersion: '2.18.0', announcedAt: '', notifiedLatest: '', notifiedAt: '' }), 'utf8');
  const draft = plan(make(d), true);
  assert.equal(draft.targetVersion, '2.23.0');
  assert.match(draft.text, /跨了 5 个版本，以上为最近 3 版重点/);
  assert.match(draft.text, /v2\.23\.0：/);
  assert.equal(draft.text.includes('v2.20.0：'), false, '第 4 新的版本不该出现');
  assert.ok(cps(draft.text) <= 600, `文案 ${cps(draft.text)} 字，超过 600`);
  assert.match(draft.text.slice(-14), /也不必逐条背诵）。$/, '截断把尾注吃掉了');

  const bare = mkdtempSync(join(tmpdir(), 'un-bare-'));
  const fallback = plan(make(bare, { changelog: false }), true);
  assert.match(fallback.text, /更新日志暂未收录具体条目，请勿编造内容/);
  rmSync(d, { recursive: true, force: true });
  rmSync(bare, { recursive: true, force: true });
});

/* ---------------- 真投递才落盘 ---------------- */

test('挂单不落盘；render 通过才落盘；同一单第二次 render 不再重复', () => {
  const d = mkdtempSync(join(tmpdir(), 'un-commit-'));
  writeFileSync(NOTICE(d), JSON.stringify({ lastAnnouncedVersion: '2.22.0', announcedAt: '', notifiedLatest: '', notifiedAt: '' }), 'utf8');
  const n = make(d);
  const draft = plan(n, true);
  assert.equal(state(d).lastAnnouncedVersion, '2.22.0', '还没说出口就落盘了');
  /* 没投成（睡着 / 关着开关）：不落盘。 */
  assert.equal(deliver(n, draft, NOW, () => false), null);
  assert.equal(state(d).lastAnnouncedVersion, '2.22.0');
  /* 模拟「挂了单但一直没投」之后重启：草稿还在。 */
  assert.equal(plan(make(d), true)?.kind, 'installed');
  assert.equal(deliver(n, draft), draft.text);
  assert.equal(state(d).lastAnnouncedVersion, '2.23.0');
  assert.equal(deliver(n, draft), null, '同一版播了两遍');
  assert.equal(JSON.parse(readFileSync(LOCK(d), 'utf8')).pkg, PKG);
  assert.equal(existsSync(`${NOTICE(d)}.tmp`), false, '临时文件没清掉');
  rmSync(d, { recursive: true, force: true });
});

test('云端预告：有亮点说亮点，没有就只说有新版；同一版只提醒一次，且真投递才落盘', () => {
  const d = mkdtempSync(join(tmpdir(), 'un-avail-'));
  const n = make(d);
  const v = { current: '2.23.0', latest: '2.24.0', checkedAt: '', outdated: true, publishedAt: '', highlights: ['日程与七日攒钱预测'], source: 'hub', marketReady: true };
  const draft = n.planAvailable(v, { enabled: true });
  assert.equal(draft.kind, 'available');
  assert.match(draft.text, /v2\.23\.0 → v2\.24\.0/);
  assert.match(draft.text, /日程与七日攒钱预测/);
  assert.ok(cps(draft.text) <= 450);
  assert.equal(existsSync(NOTICE(d)), false, '挂单阶段不该落盘');
  assert.equal(deliver(n, draft), draft.text);
  assert.equal(state(d).notifiedLatest, '2.24.0');
  assert.equal(n.planAvailable(v, { enabled: true }), null, '同一个新版又提醒了一次');

  const bare = n.planAvailable({ ...v, latest: '2.25.0', highlights: [], source: 'npm', marketReady: false }, { enabled: true });
  assert.match(bare.text, /发现了新版本 v2\.25\.0/);
  assert.match(bare.text, /24 小时安全缓冲/);
  assert.equal(n.planAvailable({ ...v, latest: '2.25.0' }, { enabled: false }), null);
  assert.equal(n.planAvailable({ ...v, latest: '2.23.0' }, { enabled: true }), null, '不比当前新的版本不该提醒');
  rmSync(d, { recursive: true, force: true });
});

test('防抢麦：另一个扩展 10 分钟内播报过，这边让一让且不落盘；过期后正常投递', () => {
  const d = mkdtempSync(join(tmpdir(), 'un-lock-'));
  writeFileSync(LOCK(d), JSON.stringify({ pkg: 'coopani-world-life', at: NOW - PEER_COOLDOWN_MS + MIN }), 'utf8');
  writeFileSync(NOTICE(d), JSON.stringify({ lastAnnouncedVersion: '2.22.0', announcedAt: '', notifiedLatest: '', notifiedAt: '' }), 'utf8');
  const n = make(d);
  const draft = plan(n, true);
  assert.equal(n.peerCooling(NOW), true);
  assert.equal(deliver(n, draft, NOW), null);
  assert.equal(state(d).lastAnnouncedVersion, '2.22.0', '被冷却拦下却落盘了');
  assert.equal(deliver(n, draft, NOW - MIN), null);
  assert.equal(deliver(n, draft, NOW + MIN), draft.text);
  /* 自己刚播报过，不算被别人挡住。 */
  assert.equal(n.peerCooling(NOW + MIN), false);
  assert.equal(JSON.parse(readFileSync(LOCK(d), 'utf8')).pkg, PKG);
  rmSync(d, { recursive: true, force: true });
});

/* ---------------- 接进 JourneyWorld ---------------- */

/** 会收搭车单的宿主；`render(i)` 模拟宿主在真实对话轮里来取文案。 */
function deferredHost(variant = 'named') {
  const queue = [];
  const direct = [];
  const pushDeferred = variant === 'rest'
    ? (...args) => { queue.push(args[0]); }
    : (spec) => { queue.push(spec); };
  return {
    queue, direct,
    log: quiet,
    pushEvent: async (e) => { direct.push(e); return { ...e, blobs: [] }; },
    pushDeferred,
    store: {},
    drainPendingEvents: async () => [],
  };
}

async function startWorld(d, host, extra = {}) {
  const world = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', hubUrl: '', sightUrl: '', ...extra },
    dataDir: d,
    botName: '大肥鱼',
    now: () => new Date(NOW),
  });
  await world.start(host);
  return world;
}
function existingSave(d) {
  new StateStore(d).save({ ...initialState('lanzhou') });
}
const updates = (host) => host.queue.filter((s) => s.type === 'journey.update');

test('全新空目录启动：哪怕 start() 写出了 state.json，也算首装，不挂单', async () => {
  const d = mkdtempSync(join(tmpdir(), 'un-world-fresh-'));
  const host = deferredHost();
  const world = await startWorld(d, host);
  assert.equal(existsSync(join(d, 'journey-state.json')), true, '前提：start() 已经写出 journey-state.json');
  assert.equal(updates(host).length, 0, '全新安装不该播报');
  assert.equal(state(d).lastAnnouncedVersion, PKG_VERSION);
  await world.stop();
  rmSync(d, { recursive: true, force: true });
});

test('有存档 / 只有日记的老用户启动：只报当前版，搭车投递、不附「我们在一块儿」', async () => {
  for (const kind of ['state', 'diary']) {
    const d = mkdtempSync(join(tmpdir(), `un-world-old-${kind}-`));
    const memoryDir = join(d, 'sync');
    if (kind === 'state') existingSave(d);
    else {
      const { mkdirSync } = await import('node:fs');
      mkdirSync(memoryDir);
      writeFileSync(join(memoryDir, '2026-12.md'), '---\ndate: 2026-12-20\ncity: 兰州\ncityId: lanzhou\n---\n今天在兰州吃了牛肉面。\n', 'utf8');
    }
    const host = deferredHost();
    const world = await startWorld(d, host, { withUser: true, memoryDir });
    const queued = updates(host);
    assert.equal(queued.length, 1, `${kind}：应当正好挂一单，实际 ${queued.length}`);
    assert.equal(host.direct.length, 0, '不该绕过搭车队列直接推');
    assert.deepEqual([queued[0].trigger ?? null, queued[0].tags], [null, ['snapshot']]);
    const text = queued[0].render().text;
    assert.match(text, new RegExp(`\\[扩展已更新 · 大肥鱼环游世界 v${PKG_VERSION.replace(/\\./g, '\\.')}\\]`));
    assert.equal(text.includes('我们在一块儿'), false, '更新播报附上了同行备注');
    assert.ok(cps(text) <= 600);
    assert.equal(state(d).lastAnnouncedVersion, PKG_VERSION);
    assert.equal(queued[0].render(), null, '同一单不该再吐一次文案');
    await world.stop();
    rmSync(d, { recursive: true, force: true });
  }
});

test('在途重挂：睡着时 render 返回 null 不落盘，醒来后 tick 自动补挂；冷却没过期不堆空单', async () => {
  const d = mkdtempSync(join(tmpdir(), 'un-world-rearm-'));
  existingSave(d);
  const host = deferredHost();
  const world = await startWorld(d, host);
  try {
    assert.equal(updates(host).length, 1);
    /* 挂单之后、宿主来取文案之前，她睡着了。 */
    writeFileSync(join(d, 'life-public.json'), JSON.stringify({ asleepUntil: new Date(NOW + 8 * 3_600_000).toISOString() }), 'utf8');
    assert.equal(updates(host)[0].render(), null, '睡着时不该投');
    assert.equal(existsSync(NOTICE(d)), false);
    /* 睡着 + 冷却没过期：tick 不往宿主队列里堆新单。 */
    await world.tick();
    await world.tick();
    assert.equal(updates(host).length, 1, '条件没放开就重复挂单了');
    /* 醒了，但另一个扩展 1 分钟前刚播报过：仍然等。 */
    writeFileSync(join(d, 'life-public.json'), JSON.stringify({ asleepUntil: new Date(NOW - MIN).toISOString() }), 'utf8');
    writeFileSync(LOCK(d), JSON.stringify({ pkg: 'coopani-world-life', at: NOW - MIN }), 'utf8');
    await world.tick();
    assert.equal(updates(host).length, 1);
    /* 冷却也过了：补挂，这次投递成功并落盘。 */
    writeFileSync(LOCK(d), JSON.stringify({ pkg: 'coopani-world-life', at: NOW - PEER_COOLDOWN_MS - 1 }), 'utf8');
    await world.tick();
    assert.equal(updates(host).length, 2, '醒来后没有自动补挂');
    const text = updates(host)[1].render().text;
    assert.match(text, /扩展已更新/);
    assert.equal(state(d).lastAnnouncedVersion, PKG_VERSION);
    assert.equal(updates(host).length, 2, '已经播过的还继续挂单');
  } finally {
    await world.stop();
    rmSync(d, { recursive: true, force: true });
  }
});

test('热关闭开关：render 返回 null 且不落盘；「已更新」没说出口之前不挂「有新版」', async () => {
  const d = mkdtempSync(join(tmpdir(), 'un-world-off-'));
  existingSave(d);
  const host = deferredHost('rest');
  const world = await startWorld(d, host);
  try {
    const pending = updates(host)[0];
    world.cfg.updateNoticeEnabled = false;
    assert.equal(pending.render(), null);
    assert.equal(existsSync(NOTICE(d)), false, '关着开关也把这一单记成播过了');
    /* (...args) 形式的 pushDeferred 也走搭车队列，不掉到 pushEvent。 */
    assert.equal(host.direct.length, 0);
    world.cfg.updateNoticeEnabled = true;
    const avail = { current: PKG_VERSION, latest: '99.0.0', checkedAt: '', outdated: true, publishedAt: '', highlights: ['x'], source: 'hub', marketReady: true };
    world.scheduleAvailableUpdateNotice(avail);
    assert.equal(updates(host).length, 1, '「已更新」还没说出口就先挂了「有新版」');
    assert.match(pending.render().text, /扩展已更新/);
    world.scheduleAvailableUpdateNotice(avail);
    assert.equal(updates(host).length, 2);
    assert.match(updates(host)[1].render().text, /扩展有新版/);
    assert.equal(state(d).notifiedLatest, '99.0.0');
  } finally {
    await world.stop();
    rmSync(d, { recursive: true, force: true });
  }
});

test('宿主没有 pushDeferred：不挂单，也不直接推 pushEvent', async () => {
  const d = mkdtempSync(join(tmpdir(), 'un-world-oldhost-'));
  existingSave(d);
  const direct = [];
  const host = { log: quiet, pushEvent: async (e) => { direct.push(e); return { ...e, blobs: [] }; }, store: {}, drainPendingEvents: async () => [] };
  const world = await startWorld(d, host);
  assert.equal(direct.filter((e) => e.type === 'journey.update').length, 0);
  assert.equal(existsSync(NOTICE(d)), false);
  await world.stop();
  rmSync(d, { recursive: true, force: true });
});
