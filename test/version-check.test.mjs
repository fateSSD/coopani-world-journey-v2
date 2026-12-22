/**
 * 「她是哪一版、最新是哪一版」（2026-11-08 Mr.Q）。
 *
 * 用户报障时第一句话永远是「我这是不是最新版」—— 面板上原来一个版本号都没有。
 * 这里守四条：
 *
 * 1. 比大小要看得懂 `1.0.10 > 1.0.9`（字符串比会翻车）；
 * 2. 查不到就**不许**说「已是最新」；
 * 3. 断网/超时不许抛，也不许把已有的结果冲掉；
 * 4. 别天天打 npm —— 六小时内只问一次。
 */
const { mkdtempSync, rmSync, readFileSync, writeFileSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const { join } = await import('node:path');
const { compareVersion, VersionCheck } = await import('../src/version-check.ts');
const assert = (await import('node:assert/strict')).default;
const { test } = await import('node:test');

const dir = () => mkdtempSync(join(tmpdir(), 'vc-'));

test('比大小：1.0.10 比 1.0.9 新，预发布后缀不影响', () => {
  assert.equal(compareVersion('1.0.10', '1.0.9'), 1);
  assert.equal(compareVersion('1.0.9', '1.0.10'), -1);
  assert.equal(compareVersion('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersion('v1.2.0', '1.1.9'), 1);
  assert.equal(compareVersion('1.0.0-beta.2', '1.0.0'), 0);
  assert.equal(compareVersion('0.9.13', '1.0.0'), -1);
});

test('问到更新的版本就说过时；问到同版就不过时', async () => {
  const d = dir();
  const fake = async () => new Response(JSON.stringify({ latest: '9.9.9' }), { status: 200 });
  const v = new VersionCheck({ dataDir: d, current: '1.0.0', fetchImpl: fake });
  assert.equal(v.state().outdated, false, '还没查之前不许说它过时');
  const after = await v.refresh();
  assert.equal(after.latest, '9.9.9');
  assert.equal(after.outdated, true);
  rmSync(d, { recursive: true, force: true });
});

test('查不到（断网/超时/5xx）就闭嘴：不抛错、不说「最新」、也不说「过时」', async () => {
  const d = dir();
  const boom = async () => { throw new Error('offline'); };
  const v = new VersionCheck({ dataDir: d, current: '1.0.0', fetchImpl: boom });
  const s = await v.refresh();
  assert.equal(s.latest, '', '查不到时 latest 必须是空串');
  assert.equal(s.outdated, false, '查不到时不许断言过时');

  const bad = async () => new Response('nope', { status: 500 });
  const v2 = new VersionCheck({ dataDir: dir(), current: '1.0.0', fetchImpl: bad });
  const s2 = await v2.refresh();
  assert.equal(s2.outdated, false);
  rmSync(d, { recursive: true, force: true });
});

test('六小时内只问一次 —— 开十次面板不该打十次 npm', async () => {
  const d = dir();
  let calls = 0;
  const fake = async () => { calls += 1; return new Response(JSON.stringify({ latest: '1.0.1' }), { status: 200 }); };
  const v = new VersionCheck({ dataDir: d, current: '1.0.0', fetchImpl: fake });
  await v.refresh();
  await v.refresh();
  await v.refresh();
  assert.equal(calls, 1, `问了 ${calls} 次`);
  const forced = await v.refresh(true);
  assert.equal(calls, 2, 'force 应该真的再问一次');
  assert.equal(forced.latest, '1.0.1');
  rmSync(d, { recursive: true, force: true });
});

test('结果落盘：重启之后不重查，但状态还在', async () => {
  const d = dir();
  const fake = async () => new Response(JSON.stringify({ latest: '1.0.5' }), { status: 200 });
  const a = new VersionCheck({ dataDir: d, current: '1.0.0', fetchImpl: fake });
  await a.refresh();

  let calls = 0;
  const spy = async () => { calls += 1; return new Response('{}', { status: 200 }); };
  const b = new VersionCheck({ dataDir: d, current: '1.0.0', fetchImpl: spy });
  assert.equal(b.state().latest, '1.0.5', '缓存没读到');
  assert.equal(b.state().outdated, true);
  await b.refresh();
  assert.equal(calls, 0, '缓存还新，不该再问一次');
  rmSync(d, { recursive: true, force: true });
});

test('版本号是 unknown 时根本不去问', async () => {
  let calls = 0;
  const spy = async () => { calls += 1; return new Response('{}', { status: 200 }); };
  const v = new VersionCheck({ dataDir: dir(), current: 'unknown', fetchImpl: spy });
  await v.refresh();
  assert.equal(calls, 0);
});

/* ---------------- 2026-11-08：启动那次必须真的去查 ---------------- */

test('启动检查：缓存刚查过才跳过，隔一会儿就必须重查', async () => {
  /*
   * 这是真的踩到的 bug：Mr.Q 的机器上是 1.0.2，市场已经 1.0.3，面板一声不响。
   *
   * 根因是启动时调的是 `refresh()`，它按 TTL 跳过 —— 而他下午刚查过（那时
   * latest 就是 1.0.2），六小时 TTL 让他一直看到旧结论。
   *
   * **「已是最新」这个判断是会过期的**，跟「有新版」不一样。
   */
  const dir = mkdtempSync(join(tmpdir(), 'ver-'));
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    return { ok: true, json: async () => ({ latest: '9.9.9' }) };
  };

  /* 第一次：缓存是空的，必须查。 */
  const a = new VersionCheck({ dataDir: dir, current: '1.0.0', fetchImpl });
  await a.startupRefresh();
  assert.equal(calls, 1, '缓存空的时候居然没去查');
  assert.equal(a.state().latest, '9.9.9');

  /* 第二次：刚查过（同一个进程内），不该再打一次。 */
  await a.startupRefresh();
  assert.equal(calls, 1, '十五分钟内又查了一遍');

  /* 第三次：换一个实例，模拟「过了一阵子重启」—— 缓存里的时间很旧，必须重查。 */
  const raw = JSON.parse(readFileSync(join(dir, 'version-check-coopani-world-journey.json'), 'utf8'));
  raw.checkedAt = new Date(Date.now() - 2 * 3_600_000).toISOString();
  writeFileSync(join(dir, 'version-check-coopani-world-journey.json'), JSON.stringify(raw), 'utf8');

  const b = new VersionCheck({ dataDir: dir, current: '1.0.0', fetchImpl });
  await b.startupRefresh();
  assert.equal(calls, 2, '隔了两小时重启，启动检查被缓存挡住了');
});

test('启动检查：缓存里的版本已经过时，也必须重查（这正是不提醒的场景）', async () => {
  /*
   * 用户的真实处境：下午查到 latest=1.0.2（他装的也是 1.0.2，所以「已是最新」），
   * 晚上我发了 1.0.3。如果启动时按 TTL 跳过，他永远看不到提示。
   */
  const dir = mkdtempSync(join(tmpdir(), 'ver2-'));
  /* 造一份「半小时前查过、结论是 1.0.2」的缓存。 */
  writeFileSync(join(dir, 'version-check-coopani-world-journey.json'), JSON.stringify({
    latest: '1.0.2',
    checkedAt: new Date(Date.now() - 30 * 60_000).toISOString(),
  }), 'utf8');

  let calls = 0;
  const v = new VersionCheck({
    dataDir: dir,
    current: '1.0.2',
    fetchImpl: async () => {
      calls += 1;
      return { ok: true, json: async () => ({ latest: '1.0.3' }) };
    },
  });
  assert.equal(v.state().outdated, false, '还没查就已经说「过时」了');
  await v.startupRefresh();
  assert.equal(calls, 1, '半小时前的缓存挡住了启动检查');
  assert.equal(v.state().outdated, true, '查到 1.0.3 却没标成过时');
});

test('面板：版本徽章挂在标题上，不在页脚', () => {
  /*
   * Mr.Q：「放到标题上去，这里太不明显了」。
   * 页脚那行 11px 灰字，混在「日记 3 天 · 花销 1200」中间，等于没显示。
   */
  const js = readFileSync(new URL('../dist/webui.js', import.meta.url), 'utf8');
  /* 徽章要 append 到 eyebrow（标题那一行）。 */
  assert.match(js, /eyebrow\.append\(ver\)/, '版本徽章没挂在标题行');
  /* 页脚不许再画一次 —— 两处都显示，用户会以为版本对不上。 */
  assert.doesNotMatch(js, /foot\.append\(el\(\s*'p',\s*s\.versionOutdated/, '页脚还在画版本行');
  assert.match(js, /ver\.dataset\.new/, '没有给徽章打「有新版」的标记，样式挂不上');
});

/* ---------------- 2026-11-17：两个包共用 data 目录，缓存不许撞 ---------------- */

test('两个包共用 dataDir，缓存文件是两份', async () => {
  /*
   * Mr.Q 抓到的现场：模拟鱼生的面板角标显示「v0.16.5 → v1.12.3」——
   * 右边那个 1.12.3 是**环游世界**的版本号，而 life 从来没有 1.12.x。
   *
   * `data` 目录是所有扩展共用的，两边各自实现了一份版本检查、缓存都写死成
   * `version-check.json`，谁最后查谁覆盖。不只是显示错版本 ——
   * 「要不要更新」的判断整个失真，一个包会提示用户升级到另一个包的版本。
   */
  const { readdirSync, existsSync } = await import('node:fs');
  const d = mkdtempSync(join(tmpdir(), 'vc-share-'));
  const fake = async () => new Response(JSON.stringify({ latest: '1.0.0' }), { status: 200 });

  const journey = new VersionCheck({ dataDir: d, current: '1.0.0', pkg: 'coopani-world-journey', fetchImpl: fake });
  const life = new VersionCheck({ dataDir: d, current: '1.0.0', pkg: 'coopani-world-life', fetchImpl: fake });
  await journey.refresh(true);
  await life.refresh(true);

  const files = readdirSync(d).filter((f) => f.startsWith('version-check'));
  assert.equal(files.length, 2, `两个包写了同一份缓存（只有 ${files.length} 个：${files.join(', ')}）`);
  assert.equal(existsSync(join(d, 'version-check.json')), false, '还在写老的共用文件名');
  rmSync(d, { recursive: true, force: true });
});

test('两个包的缓存互不覆盖', async () => {
  const d = mkdtempSync(join(tmpdir(), 'vc-share2-'));
  const journey = new VersionCheck({
    dataDir: d, current: '1.0.0', pkg: 'coopani-world-journey',
    fetchImpl: async () => ({ ok: true, json: async () => ({ latest: '9.9.9' }) }),
  });
  await journey.refresh(true);

  const life = new VersionCheck({
    dataDir: d, current: '1.0.0', pkg: 'coopani-world-life',
    fetchImpl: async () => ({ ok: true, json: async () => ({ latest: '1.0.0' }) }),
  });
  await life.refresh(true);

  assert.equal(journey.state().latest, '9.9.9', 'journey 的缓存被 life 覆盖了');
  assert.equal(life.state().latest, '1.0.0');

  /* 重启后（新实例）两边读回来还是各自的。 */
  const j2 = new VersionCheck({ dataDir: d, current: '1.0.0', pkg: 'coopani-world-journey' });
  const l2 = new VersionCheck({ dataDir: d, current: '1.0.0', pkg: 'coopani-world-life' });
  assert.equal(j2.state().latest, '9.9.9');
  assert.equal(l2.state().latest, '1.0.0');
  rmSync(d, { recursive: true, force: true });
});

/* ---------------- 2026-12-22：Hub 清单优先（带亮点），问不到再回退 npm ---------------- */

const HUB = 'https://hub.example/v1/releases';
const PKG = 'coopani-world-journey';
const manifest = (extra = {}) => ({ ok: true, data: { packages: { [PKG]: { latest: '2.23.0', publishedAt: '2026-12-20T00:00:00.000Z', highlights: ['发车模式中文三档', '新增赛里木湖'], ...extra } } } });
const okHub = (body = manifest(), etag = '"rel-abc"') => new Response(JSON.stringify(body), { status: 200, headers: { etag } });
const npm = (latest) => new Response(JSON.stringify({ latest }), { status: 200 });
/** 按 URL 分流的 fetch：Hub 一个答复，npm 一个答复；`calls` 记下实际打了哪些地址。 */
function routed(hub, npmAnswer, calls = []) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return String(url).startsWith(HUB) ? hub(init) : npmAnswer();
  };
}
const parse = (file) => JSON.parse(readFileSync(file, 'utf8'));
const CACHE = (d) => join(d, `version-check-${PKG}.json`);

test('Hub 命中：带上亮点和发布时间；第二次带 If-None-Match，304 时亮点不丢', async () => {
  const d = dir();
  const calls = [];
  let hub = () => okHub();
  const v = new VersionCheck({ dataDir: d, current: '2.22.0', releasesUrl: HUB, fetchImpl: routed(() => hub(), () => npm('1.0.0'), calls) });
  const s = await v.refresh(true);
  assert.deepEqual([s.latest, s.source, s.publishedAt, s.marketReady], ['2.23.0', 'hub', '2026-12-20T00:00:00.000Z', true]);
  assert.deepEqual([...s.highlights], ['发车模式中文三档', '新增赛里木湖']);
  assert.equal(calls.length, 1, 'Hub 命中就不该再去问 npm');
  assert.equal(parse(CACHE(d)).etag, '"rel-abc"');

  hub = () => new Response(null, { status: 304 });
  const again = await v.refresh(true);
  assert.equal(calls[1].init.headers['If-None-Match'], '"rel-abc"', '没把上次的 ETag 带回去');
  assert.equal(again.latest, '2.23.0');
  assert.deepEqual([...again.highlights], ['发车模式中文三档', '新增赛里木湖'], '304 把亮点冲掉了');
  assert.equal(again.source, 'hub');
  rmSync(d, { recursive: true, force: true });
});

test('Hub 500 / 超时 / 清单里没有这个包：安静回退 npm，旧版的亮点不留给新版', async () => {
  for (const hub of [
    () => new Response('bad', { status: 500 }),
    () => { throw new Error('timeout'); },
    () => okHub({ ok: true, data: { packages: { 'coopani-world-life': { latest: '9.0.0' } } } }),
    () => okHub({ ok: true, data: { packages: { [PKG]: { latest: '   ' } } } }),
  ]) {
    const d = dir();
    /* 先让 Hub 成功一次，磁盘上留下 2.23.0 的亮点。 */
    let first = true;
    const v = new VersionCheck({
      dataDir: d, current: '2.22.0', releasesUrl: HUB,
      fetchImpl: async (url) => {
        if (String(url).startsWith(HUB)) return first ? (first = false, okHub()) : hub();
        return npm('2.24.0');
      },
    });
    await v.refresh(true);
    assert.equal(v.state().highlights.length, 2, '准备阶段：Hub 应当先成功一次');
    const s = await v.refresh(true);
    assert.deepEqual([s.latest, s.source, s.highlights, s.publishedAt], ['2.24.0', 'npm', [], '']);
    assert.equal(s.outdated, true);
  }
});

test('Hub 和 npm 都问不到：保留上一次的结论，不抛错', async () => {
  const d = dir();
  let up = true;
  const v = new VersionCheck({
    dataDir: d, current: '2.22.0', releasesUrl: HUB,
    fetchImpl: async () => { if (up) return okHub(); throw new Error('offline'); },
  });
  await v.refresh(true);
  up = false;
  const s = await v.refresh(true);
  assert.deepEqual([s.latest, s.source, s.highlights.length], ['2.23.0', 'hub', 2]);
  rmSync(d, { recursive: true, force: true });
});

test('24 小时市场缓冲：刚发布不满一天算没准备好；满了、或不知道发布时间，就算准备好', async () => {
  const ago = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
  for (const [publishedAt, ready] of [[ago(2), false], [ago(25), true], ['', true], ['not-a-date', true]]) {
    const v = new VersionCheck({ dataDir: dir(), current: '2.22.0', releasesUrl: HUB, fetchImpl: routed(() => okHub(manifest({ publishedAt })), () => npm('1.0.0')) });
    assert.equal((await v.refresh(true)).marketReady, ready, `publishedAt=${publishedAt}`);
  }
});

test('亮点最多留 3 条，超长或不是字符串的丢掉；旧缓存文件缺新字段也能读', async () => {
  const d = dir();
  const v = new VersionCheck({ dataDir: d, current: '2.22.0', releasesUrl: HUB, fetchImpl: routed(() => okHub(manifest({ highlights: ['一', 42, '二', '三', '四', 'x'.repeat(81)] })), () => npm('1.0.0')) });
  assert.deepEqual([...(await v.refresh(true)).highlights], ['一', '二', '三']);

  writeFileSync(CACHE(d), JSON.stringify({ latest: '2.20.0', checkedAt: new Date().toISOString() }), 'utf8');
  const old = new VersionCheck({ dataDir: d, current: '2.22.0', releasesUrl: HUB, fetchImpl: routed(() => okHub(), () => npm('1.0.0')) });
  assert.deepEqual([old.state().latest, old.state().source, old.state().highlights, old.state().marketReady], ['2.20.0', '', [], true]);
  rmSync(d, { recursive: true, force: true });
});

/* ---------------- 2026-12-22：JourneyWorld 给 VersionCheck 的 releasesUrl 按配置解析 ---------------- */

const PUBLIC = 'https://hub.cooppetsjourney.top/v1/releases';
const NPM = 'https://registry.npmjs.org/-/package/coopani-world-journey/dist-tags';

/** 只构造、不 start()：VersionCheck 在构造时就抓住了当前的 globalThis.fetch。 */
async function releasesCalls(cfg) {
  const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
  const { JourneyWorld } = await import('../src/world.ts');
  const d = dir();
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return String(url).endsWith('/v1/releases') ? okHub() : npm('1.0.0');
  };
  try {
    const world = new JourneyWorld({ cfg: { ...JOURNEY_DEFAULTS(), ...cfg }, dataDir: d, botName: '大肥鱼' });
    const s = await world.versionCheck.refresh(true);
    return { calls, state: s };
  } finally {
    globalThis.fetch = origFetch;
    rmSync(d, { recursive: true, force: true });
  }
}

test('默认安装（hubUrl 和 meetUrl 都空）：更新清单问公共 Hub，只读、不带身份', async () => {
  const { calls, state } = await releasesCalls({});
  assert.deepEqual(calls.map((c) => c.url), [PUBLIC], '默认用户应当只问公共 Hub，不该再问 npm');
  assert.equal(calls[0].init.method, undefined, '清单只是一个 GET');
  assert.equal(calls[0].init.body, undefined, '不许带请求体');
  assert.equal(calls[0].init.headers, undefined, '第一次请求不带任何身份头');
  assert.deepEqual([state.latest, state.source, state.highlights.length], ['2.23.0', 'hub', 2]);
});

test('公共老服 meetUrl + 空 hubUrl：照旧迁流到公共 Hub 问清单', async () => {
  const { calls, state } = await releasesCalls({ meetUrl: 'https://cooppetsjourney.top' });
  assert.deepEqual(calls.map((c) => c.url), [PUBLIC]);
  assert.equal(state.source, 'hub');
});

test('私有/自建 meetUrl + 空 hubUrl：不碰公共 Hub，只问 npm', async () => {
  const { calls, state } = await releasesCalls({ meetUrl: 'https://my-private-meet.example.com' });
  assert.deepEqual(calls.map((c) => c.url), [NPM], '自建碰面服用户不该联系公共 Hub');
  assert.equal(calls.some((c) => c.url.includes('hub.cooppetsjourney.top')), false);
  assert.equal(state.source, 'npm');
});

test('显式 hubUrl：清单问用户自己配的 Hub', async () => {
  const { calls, state } = await releasesCalls({ hubUrl: 'https://custom-hub.example.com', meetUrl: 'https://cooppetsjourney.top' });
  assert.deepEqual(calls.map((c) => c.url), ['https://custom-hub.example.com/v1/releases']);
  assert.equal(state.source, 'hub');
});
