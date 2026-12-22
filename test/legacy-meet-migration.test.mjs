import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  PUBLIC_HUB_URL,
  isLegacyPublicMeetUrl,
  resolveEffectiveHubUrl,
  reportFootprint,
} from '../src/meet.ts';
import { JOURNEY_DEFAULTS, journeyConfigGroups } from '../src/config.ts';
import { JourneyWorld } from '../src/world.ts';
import { StateStore, initialState } from '../src/state.ts';

const worker = (await import('../cloud/sight-cf/src/worker.js')).default;

function mkDir() {
  return mkdtempSync(join(tmpdir(), 'journey-legacy-mig-'));
}

function makeSilentHost() {
  return {
    log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    push: () => {},
    emit: () => {},
  };
}

function makeD1WithSpy() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('cloud/sight-cf/schema.sql', 'utf8'));
  const preparedSqls = [];
  const api = {
    prepare(sql) {
      preparedSqls.push(sql);
      const stmt = db.prepare(sql);
      const bind = (...args) => ({
        run: async () => {
          const r = stmt.run(...args);
          return { success: true, meta: { changes: Number(r.changes ?? 0) } };
        },
        all: async () => ({ results: stmt.all(...args) }),
        first: async () => stmt.get(...args) ?? null,
      });
      return {
        bind,
        run: () => bind().run(),
        all: () => bind().all(),
        first: () => bind().first(),
      };
    },
    exec: (sql) => db.exec(sql),
    query: (sql, ...args) => db.prepare(sql).all(...args),
    preparedSqls,
  };
  return api;
}

test('isLegacyPublicMeetUrl 精确识别公共老服并严防误伤 Hub 与私有域名', () => {
  const positives = [
    'https://cooppetsjourney.top',
    'http://cooppetsjourney.top/',
    'https://www.cooppetsjourney.top/sight',
    'HTTPS://WWW.COOPPETSJOURNEY.TOP/SIGHT/',
    'cooppetsjourney.top',
    'cooppetsjourney.top/sight/status',
    'https://cooppetsjourney.top:443/',
  ];
  for (const raw of positives) {
    assert.equal(isLegacyPublicMeetUrl(raw), true, `应命中公共老服：${raw}`);
  }

  const negatives = [
    'https://hub.cooppetsjourney.top',
    'https://evilcooppetsjourney.top',
    'https://cooppetsjourney.top.evil.com',
    'https://my-private-meet.example.com',
    'http://localhost:8787',
    'https://cooppetsjourney.top:8443',
    'https://cooppetsjourney.top/custom',
    'ftp://cooppetsjourney.top',
    '',
    '   ',
    null,
    undefined,
  ];
  for (const raw of negatives) {
    assert.equal(isLegacyPublicMeetUrl(raw), false, `不得误判为公共老服：${String(raw)}`);
  }
});

test('resolveEffectiveHubUrl 分流矩阵：公共老服迁流、私有域名保护、显式 hubUrl 优先、双空离线', () => {
  assert.equal(
    resolveEffectiveHubUrl({ hubUrl: '', meetUrl: 'https://cooppetsjourney.top' }),
    PUBLIC_HUB_URL,
  );
  assert.equal(
    resolveEffectiveHubUrl({ hubUrl: '', meetUrl: 'https://www.cooppetsjourney.top/sight,https://private.example' }),
    PUBLIC_HUB_URL,
  );
  assert.equal(
    resolveEffectiveHubUrl({ hubUrl: '', meetUrl: 'https://my-private-meet.example.com' }),
    '',
  );
  assert.equal(
    resolveEffectiveHubUrl({ hubUrl: '', meetUrl: 'https://my-private-meet.example.com,https://cooppetsjourney.top' }),
    '',
  );
  assert.equal(
    resolveEffectiveHubUrl({ hubUrl: 'https://custom-hub.example.com', meetUrl: 'https://cooppetsjourney.top' }),
    'https://custom-hub.example.com',
  );
  assert.equal(resolveEffectiveHubUrl({ hubUrl: '', meetUrl: '' }), '');
});

test('hubUrl="" + meetUrl 命中公共老服：自动走 Hub 且绝不双写 CF，UI/状态口径一致', async () => {
  const dir = mkDir();
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ method, url });
    if (url === `${PUBLIC_HUB_URL}/v1/core/pets/register`) {
      return new Response(JSON.stringify({
        ok: true,
        data: { petId: 'pet_migrated', displayName: '大肥鱼', legacyUid: null, token: 'tok_migrated' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.startsWith(`${PUBLIC_HUB_URL}/v1/`)) {
      const data = url.includes('/presence?') ? { list: [], pool: 1, here: 1 }
        : url.includes('/invites') ? { list: [] }
        : {};
      return new Response(JSON.stringify({ ok: true, data }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.includes('open-meteo.com') || url.includes('registry.npmjs.org')) {
      return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`不应请求非公共 Hub 地址：${method} ${url}`);
  };

  let world;
  try {
    const store = new StateStore(dir);
    const st = initialState('lanzhou');
    st.phase = 'staying';
    st.hereId = 'lanzhou';
    st.arrivedAt = new Date().toISOString();
    store.save(st);

    const cfg = { ...JOURNEY_DEFAULTS(), enabled: true, hubUrl: '', meetUrl: 'https://cooppetsjourney.top', homeCity: 'lanzhou' };
    world = new JourneyWorld({ cfg, dataDir: dir, botName: '大肥鱼' });
    await world.start(makeSilentHost());
    assert.equal(world.isHubMode(), true);
    assert.equal(world.meetUsable(), true);

    const meet = await world.meetOptionsAsync();
    assert.ok(meet);
    assert.equal(meet.mode, 'hub');
    assert.equal(meet.url, PUBLIC_HUB_URL);
    assert.equal(meet.petId, 'pet_migrated');

    await world.reportHere();
    const fpOk = await reportFootprint(meet, 'xian');
    assert.equal(fpOk, true);

    const snap = world.uiSnapshot();
    assert.equal(snap.hubConfigured, true);
    assert.equal(snap.social?.hubMode, true);
    assert.equal(snap.social?.hubPetId, 'pet_migrated');
    assert.equal(snap.social?.urlIssue, '');
    assert.ok(world.worldLamps().some((l) => l.label === '总服'), '状态灯应识别 Hub 总服模式');

    assert.ok(calls.some((c) => c.url === `${PUBLIC_HUB_URL}/v1/core/pets/register`));
    assert.ok(calls.some((c) => c.url === `${PUBLIC_HUB_URL}/v1/journey/presence`));
    assert.ok(calls.some((c) => c.url === `${PUBLIC_HUB_URL}/v1/journey/footprints`));
    assert.equal(
      calls.some((c) => c.url.includes('://cooppetsjourney.top')),
      false,
      `迁移后严禁双写老服 CF，实际调用：${JSON.stringify(calls)}`,
    );

    // 确认热清空 meetUrl 后能够切回离线态
    cfg.meetUrl = '';
    assert.equal(world.isHubMode(), false);
    assert.equal(world.meetUsable(), false);
    assert.equal(await world.meetOptionsAsync(), null);
  } finally {
    await world?.stop?.();
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hubUrl="" + 私有/自建 meetUrl：保持走自建老服，不被公共 Hub 劫持', async () => {
  const dir = mkDir();
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ method, url });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  let world;
  try {
    const store = new StateStore(dir);
    const st = initialState('lanzhou');
    st.phase = 'staying';
    st.hereId = 'lanzhou';
    store.save(st);

    const cfg = {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      hubUrl: '',
      meetUrl: 'https://my-private-meet.example.com',
      homeCity: 'lanzhou',
    };
    world = new JourneyWorld({ cfg, dataDir: dir, botName: '大肥鱼' });
    await world.start(makeSilentHost());
    assert.equal(world.isHubMode(), false);
    assert.equal(world.meetUsable(), true);

    const meet = await world.meetOptionsAsync();
    assert.ok(meet);
    assert.equal(meet.mode, undefined);
    assert.equal(meet.url, 'https://my-private-meet.example.com');

    await world.reportHere();
    assert.ok(calls.some((c) => c.url === 'https://my-private-meet.example.com/sight'));
    assert.equal(calls.some((c) => c.url.includes('hub.cooppetsjourney.top')), false);

    const snap = world.uiSnapshot();
    assert.equal(snap.hubConfigured, false);
    assert.equal(snap.social?.hubMode, undefined);
  } finally {
    await world?.stop?.();
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('显式自定义 hubUrl + 公共老服 meetUrl：严格尊重用户自定义 hubUrl', async () => {
  const dir = mkDir();
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    calls.push({ method: (init?.method ?? 'GET').toUpperCase(), url });
    if (url === 'https://custom-hub.example.com/v1/core/pets/register') {
      return new Response(JSON.stringify({
        ok: true,
        data: { petId: 'pet_custom', displayName: '大肥鱼', legacyUid: null, token: 'tok_custom' },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ ok: true, data: {} }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const cfg = {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      hubUrl: 'https://custom-hub.example.com',
      meetUrl: 'https://cooppetsjourney.top',
      homeCity: 'lanzhou',
    };
    const world = new JourneyWorld({ cfg, dataDir: dir, botName: '大肥鱼' });
    const meet = await world.meetOptionsAsync();
    assert.ok(meet);
    assert.equal(meet.mode, 'hub');
    assert.equal(meet.url, 'https://custom-hub.example.com');
    assert.equal(calls.some((c) => c.url.includes('cooppetsjourney.top')), false);
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('hubUrl="" + meetUrl=""：保持纯离线不强行连网', async () => {
  const dir = mkDir();
  const origFetch = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    throw new Error('离线模式不得发起网络请求');
  };

  try {
    const cfg = { ...JOURNEY_DEFAULTS(), enabled: true, hubUrl: '', meetUrl: '', homeCity: 'lanzhou' };
    const world = new JourneyWorld({ cfg, dataDir: dir, botName: '大肥鱼' });
    assert.equal(world.isHubMode(), false);
    assert.equal(world.meetUsable(), false);
    assert.equal(await world.meetOptionsAsync(), null);
    await world.reportHere();
    assert.equal(world.uiSnapshot().social, null);
    assert.equal(world.uiSnapshot().hubConfigured, false);
    assert.equal(fetchCount, 0);
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('config.ts 收紧 meetUrl 文案：指向公共 Hub 且不含 markdown 星号', () => {
  const groups = journeyConfigGroups();
  const field = groups.flatMap((g) => Object.entries(g.schema.properties ?? {}))
    .find(([k]) => k === 'worlds.journey.meetUrl')?.[1];
  assert.ok(field, '应保留 worlds.journey.meetUrl 配置项');
  assert.match(field.description, /https:\/\/hub\.cooppetsjourney\.top/);
  assert.doesNotMatch(field.description, /老服公共地址：https:\/\/cooppetsjourney\.top/);
  assert.doesNotMatch(field.description, /\*\*/);
});

test('sight-cf POST /sight/footprints 返回 200 deprecated 且零 D1 写，GET 与其他路由不受影响', async () => {
  const db = makeD1WithSpy();
  const env = { DB: db };
  const uid = 'a'.repeat(24);

  // 预置一条历史足迹，确认 GET 只读查询与导出不受影响
  db.exec(`INSERT INTO footprints (uid, city, first_at, last_at, visits) VALUES ('${uid}', 'xian', '2026-11-20T00:00:00.000Z', '2026-11-25T00:00:00.000Z', 3)`);
  db.preparedSqls.length = 0;

  // POST 停写：即使没有触碰 D1 也直接回 200 { ok: true, deprecated: true }
  const postRes = await worker.fetch(new Request('https://sight.test/sight/footprints', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' },
    body: JSON.stringify({ uid, city: 'chengdu' }),
  }), env);
  assert.equal(postRes.status, 200);
  assert.deepEqual(await postRes.json(), { ok: true, deprecated: true });
  assert.equal(db.preparedSqls.length, 0, `POST /sight/footprints 不得执行任何 D1 语句，实际：${JSON.stringify(db.preparedSqls)}`);

  const countRow = db.query('SELECT COUNT(*) AS n FROM footprints');
  assert.equal(Number(countRow[0].n), 1, 'D1 footprints 行数不得增加');

  // GET 历史只读查询仍完整可用
  const getRes = await worker.fetch(new Request(`https://sight.test/sight/footprints?uid=${uid}`), env);
  assert.equal(getRes.status, 200);
  const getBody = await getRes.json();
  assert.equal(getBody.ok, true);
  assert.equal(getBody.total, 1);
  assert.deepEqual(getBody.places, [{
    city: 'xian',
    first: '2026-11-20T00:00:00.000Z',
    last: '2026-11-25T00:00:00.000Z',
    visits: 3,
  }]);

  // 其他活跃路由（presence POST/GET）与 landingPage 均正常
  const today = new Date().toISOString().slice(0, 10);
  const presPost = await worker.fetch(new Request('https://sight.test/sight', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4' },
    body: JSON.stringify({ uid, pet: '小银鱼', city: 'xian', date: today, slot: 'morning', doing: '逛城墙' }),
  }), env);
  assert.equal(presPost.status, 200);

  const landingRes = await worker.fetch(new Request('https://sight.test/'), env);
  assert.equal(landingRes.status, 200);
  const html = await landingRes.text();
  assert.match(html, /<code id="addr">https:\/\/hub\.cooppetsjourney\.top<\/code>/);
  assert.match(html, /阿里云 Hub/);
});
