/**
 * 单 38 Journey 侧专项：styleTags 只读解析与坏数据防御、空/缺失严格等价、
 * 目的地/景点/餐食软权重、忌口硬优先与全剔空回退、生图 fallback 软参考与显式覆盖。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { JourneyWorld } from '../src/world.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { StateStore, initialState } from '../src/state.ts';
import { purseMethods, readLifeStyleTags as readFromPurse } from '../src/world-purse.ts';
import { readLifeStyleTags as readFromPhoto } from '../src/world-photo.ts';
import { readLifeStyleTags, normalizeStyleTags, tagsOfAxis } from '../src/style-tags.ts';
import { pickDestination } from '../src/plan/journey.ts';
import { planDay, pickFood, spotText, buildOpenSpotPool } from '../src/plan/dayplan.ts';
import { cityById } from '../src/geo/cities.ts';
import { seededRandom } from '../src/helpers.ts';
import { defaultDocument, compileModules } from '../src/prompt-module-runtime.ts';

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

const LODGING = { tier: 'mid', kind: '客栈', price: 180, feel: '木头门' };

function tempDir(prefix = 'jr-dlc2-38-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

function writeLifePublic(dir, payload) {
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify(payload), 'utf8');
}

function planDigest(plan) {
  const slim = { dateKey: plan.dateKey, cityId: plan.cityId, beats: plan.beats, extras: plan.extras, commute: plan.commute };
  return createHash('sha256').update(JSON.stringify(slim)).digest('hex');
}

function countDestinations(styleTags, pattern, from = cityById('lanzhou')) {
  let n = 0;
  for (let i = 0; i < 800; i += 1) {
    const r = pickDestination({
      from,
      home: from,
      lastKm: 600,
      styleTags,
      rnd: seededRandom(`dlc2-38-dist-${i}`),
    });
    if (r && pattern.test(r.city.tags.join(' '))) n += 1;
  }
  return n;
}

test('判据2-1：readLifeStyleTags 坏数据/缺失/非数组/坏标签零抛错并白名单截断 <=4', () => {
  const dir = tempDir();
  try {
    // 文件缺失
    assert.deepEqual(readLifeStyleTags(join(dir, 'not-exist-dir')), []);
    assert.deepEqual(purseMethods.readLifeStyleTags.call({ opts: { dataDir: dir } }), []);
    assert.equal(readFromPurse, readLifeStyleTags);
    assert.equal(readFromPhoto, readLifeStyleTags);

    // 损坏 JSON
    writeFileSync(join(dir, 'life-public.json'), '{broken', 'utf8');
    assert.deepEqual(readLifeStyleTags(dir), []);

    // 缺字段 / 非数组
    writeLifePublic(dir, { schema: 2 });
    assert.deepEqual(readLifeStyleTags(dir), []);
    writeLifePublic(dir, { styleTags: 'moto_sleek' });
    assert.deepEqual(readLifeStyleTags(dir), []);
    writeLifePublic(dir, { styleTags: { a: 1 } });
    assert.deepEqual(readLifeStyleTags(dir), []);

    // 全坏标签
    writeLifePublic(dir, { styleTags: [123, 'bad_tag', null] });
    assert.deepEqual(readLifeStyleTags(dir), []);
    assert.deepEqual(purseMethods.readLifeStyleTags.call({ opts: { dataDir: dir } }), []);

    // 合法空数组
    writeLifePublic(dir, { styleTags: [] });
    assert.deepEqual(readLifeStyleTags(dir), []);

    // 混合坏标签只保留合法白名单并去重、截断到 4
    writeLifePublic(dir, {
      styleTags: [
        'moto_sleek', 'bad_tag', 123, null, 'moto_sleek',
        'heritage', 'nature', 'street_food', 'slow_chill', 'spicy_savory',
      ],
    });
    assert.deepEqual(readLifeStyleTags(dir), ['moto_sleek', 'heritage', 'nature', 'street_food']);
    assert.deepEqual(normalizeStyleTags([123, 'bad_tag', null]), []);
    assert.deepEqual(tagsOfAxis(['moto_sleek', 'heritage', 'bad_tag'], 'travel'), ['heritage']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('判据2-2：目的地软权重命中 travel 标签可观测，空/缺失/坏标签同随机种子逐项等于改前基线', () => {
  // 改前（f7aade7）同种子基线
  const d1 = pickDestination({
    from: cityById('lanzhou'), visited: ['beijing'], wishes: ['nanning'], heading: 120, lastKm: 600,
    home: cityById('lanzhou'), rnd: seededRandom('dlc2-38-dest-1'),
  });
  assert.deepEqual({ id: d1?.city.id, km: d1?.km, band: d1?.band }, { id: 'tianshui', km: 238, band: '周边' });

  for (const tags of [undefined, [], ['bad_tag', 123, null]]) {
    const d = pickDestination({
      from: cityById('lanzhou'), visited: ['beijing'], wishes: ['nanning'], heading: 120, lastKm: 600,
      home: cityById('lanzhou'), rnd: seededRandom('dlc2-38-dest-1'), styleTags: tags,
    });
    assert.deepEqual({ id: d?.city.id, km: d?.km, band: d?.band }, { id: 'tianshui', km: 238, band: '周边' });
  }
  const d2 = pickDestination({
    from: cityById('shanghai'), visited: ['hangzhou', 'nanjing'], home: cityById('lanzhou'),
    heading: 200, lastKm: 300, rnd: seededRandom('dlc2-38-dest-2'), styleTags: [],
  });
  assert.deepEqual({ id: d2?.city.id, km: d2?.km, band: d2?.band }, { id: 'ningbo', km: 152, band: '周边' });

  const heritageRe = /古城|古都|老城|古迹|古建|历史|博物馆|石窟|壁画|寺庙|寺院|教堂|城堡|要塞|城墙|宫殿|王宫|故宫|皇家|园林|遗址|故居|古镇|世界遗产/;
  const foodRe = /美食|小吃|夜市|市集|早茶|火锅|烧烤|面食|米粉|米线|海鲜|菜|吃|市场|茶馆|咖啡|啤酒|茶/;
  const baseHer = countDestinations(undefined, heritageRe);
  const styledHer = countDestinations(['heritage'], heritageRe);
  assert.ok(styledHer > baseHer, `heritage 加权应可观测: ${baseHer} -> ${styledHer}`);
  const baseFood = countDestinations(undefined, foodRe);
  const styledFood = countDestinations(['street_food'], foodRe);
  assert.ok(styledFood > baseFood, `street_food 加权应可观测: ${baseFood} -> ${styledFood}`);
});

test('判据2-2：景点候选池/spotText 命中 travel 标签软权重，空/坏标签输出与改前逐项一致', () => {
  const chengdu = cityById('chengdu');
  const sanya = cityById('sanya');

  // 改前基线
  assert.deepEqual(
    [spotText(chengdu, 0, 0), spotText(chengdu, 1, 0), spotText(chengdu, 2, 0)],
    ['武侯祠', '宽窄巷子', '青城山'],
  );
  for (const tags of [undefined, [], ['bad_tag', 123, null]]) {
    assert.deepEqual(
      [spotText(chengdu, 0, 0, tags), spotText(chengdu, 1, 0, tags), spotText(chengdu, 2, 0, tags)],
      ['武侯祠', '宽窄巷子', '青城山'],
    );
  }

  const basePool = buildOpenSpotPool(chengdu, '2026-12-05', {}).map((x) => x.spot);
  assert.deepEqual(basePool, ['武侯祠', '宽窄巷子', '青城山', '锦里', '大熊猫繁育研究基地', '玉林西路（小酒馆）', '杜甫草堂', '文殊院']);
  for (const tags of [undefined, [], ['bad_tag', 123, null]]) {
    assert.deepEqual(buildOpenSpotPool(chengdu, '2026-12-05', { styleTags: tags }).map((x) => x.spot), basePool);
  }

  const heritagePool = buildOpenSpotPool(chengdu, '2026-12-05', { styleTags: ['heritage'] }).map((x) => x.spot);
  const naturePool = buildOpenSpotPool(chengdu, '2026-12-05', { styleTags: ['nature'] }).map((x) => x.spot);
  const foodPool = buildOpenSpotPool(chengdu, '2026-12-05', { styleTags: ['street_food'] }).map((x) => x.spot);
  assert.notDeepEqual(heritagePool, basePool);
  assert.equal(heritagePool[0], '武侯祠');
  assert.equal(naturePool[0], '青城山');
  assert.equal(foodPool[0], '宽窄巷子');

  // spotText 风格化输出可观测（sanya 混合景点）
  const noisy = [...new Set(
    Array.from({ length: 20 }, (_, i) => spotText(sanya, i, 0)),
  )];
  const styledNature = Array.from({ length: 20 }, (_, i) => spotText(sanya, i, 0, ['nature']));
  assert.notDeepEqual(styledNature, Array.from({ length: 20 }, (_, i) => spotText(sanya, i, 0)));
  assert.ok(styledNature.some((s) => /湾|岛|海|山|洞天|沙滩|旅游区/.test(s)));
  assert.ok(noisy.length > 0);
});

test('判据2-2：planDay 空/缺失/坏标签同随机种子整日输出与改前基线 hash 一致，有标签时景点软权重生效', () => {
  const chengdu = cityById('chengdu');
  const lanzhou = cityById('lanzhou');
  const baselineLz = '122b1042eef2d93e1101625db367bfa5a62991b77a3eb433ebebd0e92f13ac1f';
  const baselineCd = '554603f964205fd2d01b1b284d5d91fa51acff79815b57b3bddffdc510cd3840';

  for (const tags of [undefined, [], ['bad_tag', 123, null]]) {
    const plz = planDay({
      city: lanzhou, dateKey: '2026-12-05', shape: 'full', lodging: LODGING, dayIndex: 0,
      rnd: seededRandom('dlc2-38-plan-lz'), weather: null, styleTags: tags,
    });
    assert.equal(planDigest(plz), baselineLz);
    const pcd = planDay({
      city: chengdu, dateKey: '2026-12-05', shape: 'full', lodging: LODGING, dayIndex: 0,
      rnd: seededRandom('dlc2-38-plan-cd'), weather: null, styleTags: tags,
    });
    assert.equal(planDigest(pcd), baselineCd);
  }

  const styled = planDay({
    city: chengdu, dateKey: '2026-12-05', shape: 'full', lodging: LODGING, dayIndex: 0,
    rnd: seededRandom('dlc2-38-plan-cd'), weather: null, styleTags: ['street_food'],
  });
  assert.notEqual(planDigest(styled), baselineCd);
  const spots = styled.beats.filter((b) => b.kind === 'activity' && b.spot).map((b) => b.spot);
  assert.ok(spots.some((s) => /巷|街|市场|酒馆|锦里|宽窄/.test(s)), `有标签应偏向街巷美食类: ${spots}`);
});

test('判据2-2：pickFood 空/缺失/坏标签同种子与改前逐项一致', () => {
  const chengdu = cityById('chengdu');
  const baseline = {
    '2026-12-01': '钟水饺',
    '2026-12-02': '酸辣粉',
    '2026-12-03': '豆花饭',
    '2026-12-04': '回锅肉',
  };
  for (const [date, expected] of Object.entries(baseline)) {
    assert.equal(pickFood(chengdu, 1, date, { dislike: ['火锅', '麻婆豆腐'] }), expected);
    for (const tags of [undefined, [], ['bad_tag', 123, null]]) {
      assert.equal(pickFood(chengdu, 1, date, { dislike: ['火锅', '麻婆豆腐'] }, tags), expected);
    }
    assert.equal(
      pickFood(chengdu, 1, date, { dislike: ['火锅', '麻婆豆腐'], styleTags: [] }),
      expected,
    );
  }
});

test('判据2-2：taste 软权重可观测（命中标签的菜更常被选中）', () => {
  const chengdu = cityById('chengdu');
  const sha = cityById('shanghai');
  const tianshui = cityById('tianshui');
  const sweetRe = /甜|糖|蜜|奶|糕|汤圆|豆花|果|冰/;
  const noodleRe = /面|粉|米线|饺|包|饼|馍|饭|粥|土豆|年糕/;
  const spicyRe = /辣|麻|椒|红油|火锅|串|烤|卤|酱|酸|水煮|干煸|回锅|宫保|香辣|麻辣|蒜|姜|葱|醋|孜然|咖喱|沙爹|冬阴功|泡菜|煎|熏|腊|腌/;
  const count = (city, tags, re) => {
    let n = 0;
    for (let i = 0; i < 150; i += 1) {
      const dk = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
      if (re.test(pickFood(city, 1, dk, undefined, tags))) n += 1;
    }
    return n;
  };
  const baseSweet = count(chengdu, [], sweetRe);
  const styledSweet = count(chengdu, ['light_sweet'], sweetRe);
  assert.ok(styledSweet > baseSweet, `light_sweet 加权应可观测: ${baseSweet} -> ${styledSweet}`);

  const baseNoodle = count(sha, [], noodleRe);
  const styledNoodle = count(sha, ['noodle_carb'], noodleRe);
  assert.ok(styledNoodle > baseNoodle, `noodle_carb 加权应可观测: ${baseNoodle} -> ${styledNoodle}`);

  const baseSpicy = count(tianshui, [], spicyRe);
  const styledSpicy = count(tianshui, ['spicy_savory'], spicyRe);
  assert.ok(styledSpicy > baseSpicy, `spicy_savory 加权应可观测: ${baseSpicy} -> ${styledSpicy}`);
});

test('判据2-2：忌口硬优先，spicy_savory 绝不能把用户拉黑的辣菜排回来', () => {
  const chengdu = cityById('chengdu');
  const disliked = ['麻婆豆腐', '担担面', '钟水饺', '水煮鱼', '回锅肉', '口水鸡', '酸辣粉'];
  let violations = 0;
  for (let i = 0; i < 90; i += 1) {
    const dk = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
    for (const meal of [0, 1, 2]) {
      const dish = pickFood(chengdu, meal, dk, { dislike: disliked }, ['spicy_savory']);
      if (disliked.includes(dish)) violations += 1;
    }
  }
  assert.equal(violations, 0);

  // 只拉黑一道辣菜时，也绝不被 spicy_savory 加权带回来
  for (let i = 0; i < 90; i += 1) {
    const dk = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
    for (const meal of [0, 1, 2]) {
      const dish = pickFood(chengdu, meal, dk, { dislike: ['麻婆豆腐'] }, ['spicy_savory']);
      assert.notEqual(dish, '麻婆豆腐');
    }
  }
});

test('判据2-2：忌口把候选全部剔空触发回退 merged 时不抛错且行为符合预期', () => {
  const west = ['牛排配薯条', '意面', '三明治', '烤鸡', '汉堡', '沙拉', '烤土豆', '炖牛肉', '披萨', '汤配面包'];
  const fakeCity = {
    id: 'dlc2-38-no-such-city',
    name: '测试城',
    region: 'nowhere',
    country: 'CN',
    foods: [],
    tags: [],
    slots: [],
    spots: [],
  };
  assert.doesNotThrow(() => {
    for (const meal of [0, 1, 2]) {
      for (const tags of [undefined, [], ['spicy_savory'], ['light_sweet', 'bad_tag']]) {
        const dish = pickFood(fakeCity, meal, '2026-12-05', { dislike: west }, tags);
        assert.equal(typeof dish, 'string');
        assert.ok(dish.length > 0);
        if (meal !== 0) {
          assert.ok(west.includes(dish), `午/晚饭回退 merged 后应落在原表中: ${dish}`);
        }
      }
    }
  });
});

async function fakeHost() {
  return {
    log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
    pushEvent: async (e) => ({
      ...e,
      cursor: 1,
      blobs: Array.isArray(e?.blobs) ? e.blobs.map((_, i) => ({ handle: `log:dlc238-${i}.png`, mime: 'image/png' })) : [],
    }),
    reportUsage() {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

test('判据2-2：生图 fallback 温和参考 outfit 标签；显式/手动/活跃穿搭与 direction 永远覆盖；空值逐字不变', async () => {
  const dir = tempDir();
  const realFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('images/generations')) {
      requests.push(JSON.parse(String(init.body || '{}')));
      return new Response(JSON.stringify({ data: [{ b64_json: PNG_BYTES.toString('base64') }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  };

  try {
    const now = new Date('2026-12-05T06:00:00.000Z');
    writeLifePublic(dir, { schema: 2, updatedAt: now.toISOString(), activity: null, styleTags: [] });
    new StateStore(dir).save({
      ...initialState('lanzhou'),
      phase: 'staying',
      hereId: 'luoyang',
      tripStartedAt: '2026-12-01T00:00:00.000Z',
      stayStartedAt: '2026-12-04T09:00:00.000Z',
      plan: {
        cityId: 'luoyang',
        dateKey: '2026-12-05',
        slots: [{ at: '09:00', end: '17:00', kind: 'stroll', what: '在龙门石窟慢慢逛', spot: '龙门石窟' }],
        lodging: { tier: 'mid', name: '河洛小栈', price: 180 },
      },
    });
    const cfg = {
      ...JOURNEY_DEFAULTS(),
      enabled: true,
      imageEnabled: true,
      imageProtocol: 'openai',
      imagePreset: 'doubao',
      imageModel: 'doubao-seedream-5-0-260128',
      imageKey: 'test-key-123',
      imageUseRefs: false,
      imageCast: '蓝发少女',
      weatherMode: 'builtin',
    };
    const world = new JourneyWorld({
      cfg, dataDir: dir, botName: '大肥鱼', now: () => now, persist: (p) => Object.assign(cfg, p),
    });
    const host = await fakeHost();
    await world.start(host);
    const luoyang = world.cityOrNull('luoyang');

    // 1) styleTags [] 与缺失字段：resolvePhotoOutfit fallback 逐字等于改前
    const emptyOutfit = world.resolvePhotoOutfit({ dateKey: '2026-12-05', clothingHint: '偏冷 6℃', castHint: '蓝发少女' });
    assert.deepEqual(emptyOutfit, { hint: '', promptText: '偏冷 6℃', source: 'fallback' });

    requests.length = 0;
    const resEmpty = await world.maybePhoto(luoyang, 14, '2026-12-05', '龙门石窟', null, true, false, '');
    assert.equal(resEmpty.ok, true, String(resEmpty.reason ?? ''));
    const promptEmpty = String(requests[0]?.prompt ?? '');
    assert.equal(
      createHash('sha256').update(promptEmpty).digest('hex'),
      '62981d74592db3d27f02aac1f431da4acdcbe057992b1722159a82a7ae90a1cd',
    );
    assert.doesNotMatch(promptEmpty, /风格软参考|机车感|和风|森系|学院风/);

    writeLifePublic(dir, { schema: 2, updatedAt: now.toISOString(), activity: null });
    const missingOutfit = world.resolvePhotoOutfit({ dateKey: '2026-12-05', clothingHint: '偏冷 6℃', castHint: '蓝发少女' });
    assert.deepEqual(missingOutfit, { hint: '', promptText: '偏冷 6℃', source: 'fallback' });
    requests.length = 0;
    await world.maybePhoto(luoyang, 14, '2026-12-05', '龙门石窟', null, true, false, '');
    assert.equal(String(requests[0]?.prompt ?? ''), promptEmpty);

    // 2) 坏标签同样忽略：与空值完全一致
    writeLifePublic(dir, { schema: 2, updatedAt: now.toISOString(), activity: null, styleTags: [123, 'bad_tag', null] });
    assert.deepEqual(world.readLifeStyleTags(), []);
    assert.deepEqual(
      world.resolvePhotoOutfit({ dateKey: '2026-12-05', clothingHint: '偏冷 6℃', castHint: '蓝发少女' }),
      { hint: '', promptText: '偏冷 6℃', source: 'fallback' },
    );

    // 3) fallback + outfit 标签：温和软参考进入最终生图提示词
    writeLifePublic(dir, { schema: 2, updatedAt: now.toISOString(), activity: null, styleTags: ['moto_sleek', 'bad_tag'] });
    const styledOutfit = world.resolvePhotoOutfit({ dateKey: '2026-12-05', clothingHint: '偏冷 6℃', castHint: '蓝发少女' });
    assert.equal(styledOutfit.source, 'fallback');
    assert.equal(styledOutfit.styleTag, 'moto_sleek');
    assert.match(styledOutfit.promptText, /^偏冷 6℃；风格软参考：/);
    assert.match(styledOutfit.promptText, /机车感/);

    requests.length = 0;
    const resStyled = await world.maybePhoto(luoyang, 14, '2026-12-05', '龙门石窟', null, true, false, '');
    assert.equal(resStyled.ok, true, String(resStyled.reason ?? ''));
    const promptStyled = String(requests[0]?.prompt ?? '');
    assert.notEqual(promptStyled, promptEmpty);
    assert.match(promptStyled, /风格软参考：偏利落的机车感线条/);

    // 4) 显式 explicitOutfit 永远覆盖 styleTags
    const explicitOutfit = world.resolvePhotoOutfit({
      explicitOutfit: '藏蓝风衣配贝雷帽', dateKey: '2026-12-05', clothingHint: '偏冷 6℃', castHint: '蓝发少女',
    });
    assert.equal(explicitOutfit.source, 'explicit');
    assert.equal(explicitOutfit.promptText, '藏蓝风衣配贝雷帽');
    assert.equal(explicitOutfit.styleTag, undefined);
    assert.doesNotMatch(explicitOutfit.promptText, /风格软参考|机车感/);

    requests.length = 0;
    const resExplicit = await world.maybePhoto(
      luoyang, 14, '2026-12-05', '龙门石窟', null, true, false, '', 'ground', 'ground', '', '', undefined, undefined, '', undefined, '', '藏蓝风衣配贝雷帽',
    );
    assert.equal(resExplicit.ok, true, String(resExplicit.reason ?? ''));
    const promptExplicit = String(requests[0]?.prompt ?? '');
    assert.match(promptExplicit, /藏蓝风衣配贝雷帽/);
    assert.doesNotMatch(promptExplicit, /风格软参考|机车感/);

    // 5) 显式 direction 永远覆盖 styleTags（清掉上一步显式穿搭持久化出的 currentOutfit，回到 fallback）
    world.st = { ...world.st, currentOutfit: null };
    const directionOutfit = world.resolvePhotoOutfit({
      dateKey: '2026-12-05', clothingHint: '偏冷 6℃', castHint: '蓝发少女', direction: '穿红色长裙站在崖壁前',
    });
    assert.deepEqual(directionOutfit, { hint: '', promptText: '偏冷 6℃', source: 'fallback' });

    requests.length = 0;
    const resDirected = await world.maybePhoto(
      luoyang, 14, '2026-12-05', '龙门石窟', null, true, false, '', 'ground', 'ground', '镜头拉远，穿红色长裙站在崖壁前',
    );
    assert.equal(resDirected.ok, true, String(resDirected.reason ?? ''));
    const promptDirected = String(requests[0]?.prompt ?? '');
    assert.doesNotMatch(promptDirected, /风格软参考|机车感/);
    assert.match(promptDirected, /穿红色长裙站在崖壁前/);

    // 6) 手动穿搭（st.currentOutfit）/ 活跃 life 穿搭（activity.outfitHint）也覆盖 styleTags
    world.st = {
      ...world.st,
      currentOutfit: { hint: '米白针织衫', text: '米白针织衫', dateKey: '2026-12-05', updatedAt: now.toISOString() },
    };
    const manual = world.resolvePhotoOutfit({ dateKey: '2026-12-05', clothingHint: '偏冷 6℃', castHint: '蓝发少女' });
    assert.equal(manual.source, 'manual');
    assert.equal(manual.hint, '米白针织衫');
    assert.equal(manual.styleTag, undefined);

    world.st = { ...world.st, currentOutfit: null };
    writeLifePublic(dir, {
      schema: 2,
      updatedAt: now.toISOString(),
      activity: { id: 'walk', label: '散步', outfitHint: '卡其风衣', until: new Date(now.getTime() + 3600_000).toISOString() },
      styleTags: ['moto_sleek'],
    });
    const activeLife = world.resolvePhotoOutfit({ dateKey: '2026-12-05', clothingHint: '偏冷 6℃', castHint: '蓝发少女' });
    assert.equal(activeLife.source, 'life');
    assert.equal(activeLife.hint, '卡其风衣');
    assert.equal(activeLife.styleTag, undefined);

    // 7) 模块运行时：fallback 的软参考文案进入 {{outfit}} 场景变量，空值无软参考
    const doc = { ...defaultDocument(), enabled: true };
    const scene = {
      city: '洛阳', place: '龙门石窟', weather: '晴', season: '冬', activity: '看石窟', mood: '松弛',
      date: '2026-12-05', time: '14:00 (下午)', subject: 'ground', outfit: styledOutfit.promptText,
    };
    const modStyled = compileModules(doc, scene, { cast: true, seed: 's1' });
    assert.match(modStyled.prompt, /风格软参考：偏利落的机车感线条/);
    const modEmpty = compileModules(doc, { ...scene, outfit: emptyOutfit.promptText }, { cast: true, seed: 's1' });
    assert.doesNotMatch(modEmpty.prompt, /风格软参考|机车感/);
    assert.match(modEmpty.prompt, /Dress the character according to "偏冷 6℃"/);

    await world.stop?.();
  } finally {
    globalThis.fetch = realFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
