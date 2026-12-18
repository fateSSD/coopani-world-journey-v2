/**
 * 第九批单 31：北欧四国 10 城入库 + 高纬度光照 / 酒店窗景 / 闭馆日通用机制。
 *
 * 判据 1（Journey 专项）：
 *  - CITIES.length === 266，北欧 10 城零重复 ID、PRICE_IDX 均在 3.8–5.0；
 *    tromso 拦截直达铁路，kiruna / rovaniemi 禁用港口客轮；
 *  - 6/21 23:00 斯德哥尔摩/赫尔辛基户外命中 white_night_twilight；
 *    12/20 11:00 基律纳/罗瓦涅米命中 polar_blue_hour；
 *    12/20 22:00 晴天基律纳/特罗姆瑟/罗瓦涅米户外命中 aurora_eligible，
 *    纯室内景点（冰酒店 / Arktikum）严格不含极光/室外雨雪词；
 *  - 周一（isoWeekday=1）全部周一闭馆点位返回 closed 且排表自动落到同城开放点位；
 *  - 10 城酒店 view/luxury 档生图注入对应 windowViewHint，其他档位/非酒店不误注入；
 *  - 归途/常住主城不硬编码兰州（读 home）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const {
  CITIES, cityById, spotLook, SPOT_META, spotIndoorOf, spotMetaOf, resolveSpotAvailability, VISTA,
} = await import('../src/geo/cities.ts');
const { resolveHighLatitudeLighting, HIGH_LATITUDE_LIGHTING_HINTS } = await import('../src/geo/sky.ts');
const {
  photoPrompt, CITY_WINDOW_OVERRIDES, cityWindowViewHint, isLodgingSpotName,
} = await import('../src/photo.ts');
const { buildPhotoFacts, CITY_WINDOW_OVERRIDES: FACTS_WINDOW_OVERRIDES } = await import('../src/photo-facts.ts');
const { CITY_WINDOW_OVERRIDES: WORLD_WINDOW_OVERRIDES } = await import('../src/world-photo.ts');
const { planDay, resolveSpotAvailability: dayplanResolveSpotAvailability } = await import('../src/plan/dayplan.ts');
const { rollLodging } = await import('../src/plan/lodging.ts');
const { usableModesFor, canTravel } = await import('../src/plan/journey.ts');
const { playSpots } = await import('../src/geo/city-play.ts');
const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { initialState } = await import('../src/state.ts');

const NORDIC = [
  { id: 'copenhagen', name: '哥本哈根', country: 'DK', lat: 55.68, lon: 12.57, tz: 'Europe/Copenhagen', air: true, rail: true, port: true, archetype: 'historic', climate: 'temperate', priceIdx: 4.8 },
  { id: 'aarhus', name: '奥胡斯', country: 'DK', lat: 56.16, lon: 10.2, tz: 'Europe/Copenhagen', air: true, rail: true, port: true, archetype: 'coastal', climate: 'temperate', priceIdx: 4.0 },
  { id: 'stockholm', name: '斯德哥尔摩', country: 'SE', lat: 59.33, lon: 18.07, tz: 'Europe/Stockholm', air: true, rail: true, port: true, archetype: 'coastal', climate: 'cold', priceIdx: 4.2 },
  { id: 'gothenburg', name: '哥德堡', country: 'SE', lat: 57.71, lon: 11.97, tz: 'Europe/Stockholm', air: true, rail: true, port: true, archetype: 'coastal', climate: 'temperate', priceIdx: 3.8 },
  { id: 'kiruna', name: '基律纳', country: 'SE', lat: 67.86, lon: 20.23, tz: 'Europe/Stockholm', air: true, rail: true, port: false, archetype: 'mountain', climate: 'cold', priceIdx: 4.3 },
  { id: 'oslo', name: '奥斯陆', country: 'NO', lat: 59.91, lon: 10.75, tz: 'Europe/Oslo', air: true, rail: true, port: true, archetype: 'coastal', climate: 'cold', priceIdx: 4.7 },
  { id: 'bergen', name: '卑尔根', country: 'NO', lat: 60.39, lon: 5.32, tz: 'Europe/Oslo', air: true, rail: true, port: true, archetype: 'coastal', climate: 'temperate', priceIdx: 4.3 },
  { id: 'tromso', name: '特罗姆瑟', country: 'NO', lat: 69.65, lon: 18.96, tz: 'Europe/Oslo', air: true, rail: false, port: true, archetype: 'coastal', climate: 'cold', priceIdx: 5.0 },
  { id: 'helsinki', name: '赫尔辛基', country: 'FI', lat: 60.17, lon: 24.94, tz: 'Europe/Helsinki', air: true, rail: true, port: true, archetype: 'coastal', climate: 'cold', priceIdx: 4.1 },
  { id: 'rovaniemi', name: '罗瓦涅米', country: 'FI', lat: 66.5, lon: 25.73, tz: 'Europe/Helsinki', air: true, rail: true, port: false, archetype: 'mountain', climate: 'cold', priceIdx: 4.4 },
];

const MONDAY = '2026-12-21'; // 周一
const LODGING = rollLodging(() => 0.2);

test('判据 1a：CITIES 266 城 / 北欧 10 城零重复 ID / 字段与价格梯度 3.8–5.0', () => {
  assert.equal(CITIES.length, 266, `城市总数该是 266，实际 ${CITIES.length}`);
  const ids = new Set();
  for (const c of CITIES) {
    assert.ok(!ids.has(c.id), `CITIES 出现重复 id：${c.id}`);
    ids.add(c.id);
  }
  const nordicIds = new Set(NORDIC.map((x) => x.id));
  assert.equal(nordicIds.size, 10, '北欧 10 城 id 自身有重复');

  for (const want of NORDIC) {
    const c = cityById(want.id);
    assert.ok(c, `找不到 ${want.id}`);
    assert.equal(c.name, want.name);
    assert.equal(c.country, want.country);
    assert.equal(c.lat, want.lat);
    assert.equal(c.lon, want.lon);
    assert.equal(c.tz, want.tz);
    assert.equal(c.air, want.air, `${want.id} air`);
    assert.equal(c.rail, want.rail, `${want.id} rail`);
    assert.equal(c.port, want.port, `${want.id} port`);
    assert.equal(c.archetype, want.archetype, `${want.id} archetype`);
    assert.equal(c.climate, want.climate, `${want.id} climate`);
    assert.equal(c.priceIdx, want.priceIdx, `${want.id} priceIdx`);
    assert.ok(c.priceIdx >= 3.8 && c.priceIdx <= 5.0, `${want.id} PRICE_IDX ${c.priceIdx} 不在 3.8–5.0`);
    assert.ok(c.spots.length >= 5, `${want.id} 景点少于 5`);
    assert.ok(c.foods.length >= 4, `${want.id} 餐饮池太少`);
    assert.ok(c.shows.length >= 1, `${want.id} 缺演出`);
    assert.ok(c.festivals.length >= 1, `${want.id} 缺节庆`);
    assert.ok(c.night, `${want.id} 缺夜间去处`);
    assert.ok(c.lore, `${want.id} 缺 lore`);
    assert.ok(VISTA[c.id], `${want.id} 缺 VISTA`);
    for (const spot of c.spots) {
      assert.ok(spotLook(c.id, spot), `${want.id} 景点缺 SPOT_LOOK：${spot}`);
      assert.ok(spotMetaOf(c.id, spot), `${want.id} 景点缺 SPOT_META：${spot}`);
    }
    const plays = playSpots(c.id);
    assert.equal(plays.length, 2, `${want.id} city-play 应有 2 条`);
    for (const p of plays) assert.ok(p.n?.trim() && p.d?.trim(), `${want.id} city-play 有空字段`);
  }
});

test('判据 1b：交通路由 —— tromso 拦截铁路，kiruna / rovaniemi 禁港口客轮', () => {
  const oslo = cityById('oslo');
  const tromso = cityById('tromso');
  const modesToTromso = usableModesFor(oslo, tromso);
  assert.equal(tromso.rail, false);
  assert.ok(modesToTromso.every((m) => m.needs !== 'rail'), 'tromso 仍能直达铁路');
  assert.ok(modesToTromso.some((m) => m.needs === 'air'), 'tromso 应保留航空');
  assert.ok(modesToTromso.some((m) => m.needs === 'port'), 'tromso 应保留峡湾客轮');
  assert.equal(canTravel(oslo, tromso), true);

  const stockholm = cityById('stockholm');
  const kiruna = cityById('kiruna');
  const modesToKiruna = usableModesFor(stockholm, kiruna);
  assert.equal(kiruna.port, false);
  assert.ok(modesToKiruna.every((m) => m.needs !== 'port'), 'kiruna 仍能港口客轮');
  assert.ok(modesToKiruna.some((m) => m.needs === 'rail'), 'kiruna 应保留极地铁路');
  assert.ok(modesToKiruna.some((m) => m.needs === 'air'), 'kiruna 应保留航空');
  assert.equal(canTravel(stockholm, kiruna), true);

  const helsinki = cityById('helsinki');
  const rovaniemi = cityById('rovaniemi');
  const modesToRovaniemi = usableModesFor(helsinki, rovaniemi);
  assert.equal(rovaniemi.port, false);
  assert.ok(modesToRovaniemi.every((m) => m.needs !== 'port'), 'rovaniemi 仍能港口客轮');
  assert.ok(modesToRovaniemi.some((m) => m.needs === 'rail'), 'rovaniemi 应保留极地铁路');
  assert.ok(modesToRovaniemi.some((m) => m.needs === 'air'), 'rovaniemi 应保留航空');
  assert.equal(canTravel(helsinki, rovaniemi), true);

  // 同为 rail:true 的北欧跨城（哥本哈根→斯德哥尔摩）仍可走陆路铁路。
  const copenhagen = cityById('copenhagen');
  assert.ok(usableModesFor(copenhagen, stockholm).some((m) => m.needs === 'rail'), '哥本哈根→斯德哥尔摩应可铁路');
});

test('判据 2：高纬度通用光照纯函数 —— 白夜 / 极地蓝调 / 极光标签', () => {
  const wn = resolveHighLatitudeLighting(59.33, 6, 'night');
  assert.deepEqual(wn.labels, ['white_night_twilight']);
  assert.ok(wn.lightingSetting.includes(HIGH_LATITUDE_LIGHTING_HINTS.whiteNightTwilight));
  assert.equal(resolveHighLatitudeLighting(60.17, 7, 'night').whiteNightTwilight, true);
  assert.equal(resolveHighLatitudeLighting(59.33, 6, 'afternoon').whiteNightTwilight, false);

  const bh = resolveHighLatitudeLighting(67.86, 12, 'morning');
  assert.deepEqual(bh.labels, ['polar_blue_hour']);
  assert.ok(bh.lightingSetting.includes(HIGH_LATITUDE_LIGHTING_HINTS.polarBlueHour));
  assert.equal(resolveHighLatitudeLighting(66.5, 1, 'afternoon').polarBlueHour, true);
  assert.equal(resolveHighLatitudeLighting(66.5, 12, 'night').polarBlueHour, false);

  const aur = resolveHighLatitudeLighting(69.65, 12, 'night', 'clear');
  assert.deepEqual(aur.labels, ['aurora_eligible']);
  assert.ok(aur.lightingSetting.includes(HIGH_LATITUDE_LIGHTING_HINTS.aurora));
  assert.equal(resolveHighLatitudeLighting(69.65, 12, 'night', 'cloudy').auroraEligible, false);
  assert.equal(resolveHighLatitudeLighting(69.65, 7, 'night', 'clear').auroraEligible, false);
  assert.equal(resolveHighLatitudeLighting(60, 12, 'night', 'clear').auroraEligible, false);
});

test('判据 2：生图注入 —— 6/21 23:00 斯德哥尔摩/赫尔辛基白夜暮光', () => {
  for (const id of ['stockholm', 'helsinki']) {
    const c = cityById(id);
    const t = photoPrompt({
      city: c.name, cityId: c.id, spot: c.spots[0], hour: 23, month: 6, day: 21, weather: '晴',
    });
    assert.ok(t.includes(HIGH_LATITUDE_LIGHTING_HINTS.whiteNightTwilight), `${id} 缺白夜暮光短语：${t}`);
    assert.doesNotMatch(t, /手机夜拍|没有别处的光/, `${id} 白夜被压成纯黑：${t}`);
  }
});

test('判据 2：生图注入 —— 12/20 11:00 基律纳/罗瓦涅米极地蓝调', () => {
  for (const id of ['kiruna', 'rovaniemi']) {
    const c = cityById(id);
    const outdoor = c.spots.find((s) => spotIndoorOf(c.id, s) === false) ?? c.spots[0];
    const t = photoPrompt({
      city: c.name, cityId: c.id, spot: outdoor, hour: 11, month: 12, day: 20, weather: '晴',
    });
    assert.ok(t.includes(HIGH_LATITUDE_LIGHTING_HINTS.polarBlueHour), `${id} 缺极地蓝调短语：${t}`);
  }
});

test('判据 2：生图注入 —— 12/20 22:00 晴天极光，纯室内景点严禁极光/室外雨雪词', () => {
  for (const id of ['kiruna', 'tromso', 'rovaniemi']) {
    const c = cityById(id);
    const outdoor = c.spots.find((s) => spotIndoorOf(c.id, s) === false) ?? c.spots[0];
    const t = photoPrompt({
      city: c.name, cityId: c.id, spot: outdoor, hour: 22, month: 12, day: 20, weather: '晴',
    });
    assert.ok(t.includes(HIGH_LATITUDE_LIGHTING_HINTS.aurora), `${id} 户外晴夜缺极光短语：${t}`);
    const facts = buildPhotoFacts({
      city: c, hour: 22, month: 12, day: 20, spot: outdoor, weatherText: '晴', subject: 'ground',
    });
    assert.ok(facts.highLatitudeLabels.includes('aurora_eligible'), `${id} facts 缺 aurora_eligible`);
    assert.ok(facts.lightingSetting.includes(HIGH_LATITUDE_LIGHTING_HINTS.aurora));
  }

  const indoorCases = [
    ['kiruna', '尤卡斯耶尔维冰酒店艺术廊（ICEHOTEL）'],
    ['rovaniemi', '北极圈科学中心与博物馆（Arktikum）'],
  ];
  for (const [id, spot] of indoorCases) {
    const c = cityById(id);
    assert.equal(spotIndoorOf(id, spot), true, `${id} ${spot} 应为纯室内`);
    for (const weather of ['晴', '小雪']) {
      const t = photoPrompt({
        city: c.name, cityId: c.id, spot, hour: 22, month: 12, day: 20, weather,
      });
      assert.doesNotMatch(t, /northern lights|aurora|snow|rain/i, `${id} 室内出现了极光/室外雨雪词：${t}`);
      assert.doesNotMatch(t, /极光|雨|雪/, `${id} 室内出现中文极光/雨雪词：${t}`);
      assert.doesNotMatch(t, /星星看得清|头顶是黑的/, `${id} 室内写出了室外夜空：${t}`);
      const facts = buildPhotoFacts({
        city: c, hour: 22, month: 12, day: 20, spot, weatherText: weather, subject: 'ground',
      });
      assert.equal(facts.lightingSetting, '', `${id} 室内 facts 不该有 lightingSetting`);
      assert.equal(facts.windowViewHint, '');
    }
  }
});

test('判据 3：闭馆日过滤 —— 周一全部闭馆点位返回 closed，排表落到同城开放点位', () => {
  assert.equal(dayplanResolveSpotAvailability, resolveSpotAvailability, 'dayplan 应复用同一纯函数');
  const closedMonday = [];
  for (const [cityId, spots] of Object.entries(SPOT_META)) {
    for (const [name, meta] of Object.entries(spots)) {
      if (meta.closedWeekdays?.includes(1)) closedMonday.push([cityId, name]);
    }
  }
  assert.ok(closedMonday.length >= 12, `周一闭馆点位太少：${closedMonday.length}`);
  const requiredNames = [
    '新嘉士伯雕塑馆',
    'ARoS 奥胡斯艺术博物馆（彩虹全景步道）',
    '莫斯戈博物馆（Moesgaard）',
    '诺贝尔奖博物馆',
    '鱼教堂海鲜市集（Feskekôrka）',
    '哥德堡艺术博物馆',
    'KODE 卑尔根艺术博物馆群',
    '阿黛浓 / 奇亚斯玛艺术博物馆',
    '北极圈科学中心与博物馆（Arktikum）',
    '科伦迪文化之家（Korundi）',
    '皮尔凯森林科学中心（Pilke）',
  ];
  for (const n of requiredNames) {
    assert.ok(closedMonday.some(([, name]) => name === n), `周一闭馆清单缺：${n}`);
  }
  for (const [cityId, name] of closedMonday) {
    const closed = resolveSpotAvailability(name, 1);
    assert.equal(closed.status, 'closed', `${cityId} ${name} 周一应 closed`);
    assert.match(closed.reason, /闭馆/);
    assert.equal(resolveSpotAvailability(name, 2).status, 'open', `${name} 周二应 open`);
    assert.equal(resolveSpotAvailability({ name, closedWeekdays: [1] }, 1).status, 'closed');
    // 非周一闭馆（如黑钻石周日 [7]）在周一仍开放。
  }
  const sundayClosed = resolveSpotAvailability('黑钻石皇家图书馆与海滨步道', 7);
  assert.equal(sundayClosed.status, 'closed');
  assert.equal(resolveSpotAvailability('黑钻石皇家图书馆与海滨步道', 1).status, 'open');

  // 排表：周一（含 dayIndex 0/1/2）所有 activity 点位都必须是当天开放的。
  for (const want of NORDIC) {
    const c = cityById(want.id);
    const hasMondayClosed = c.spots.some((s) => resolveSpotAvailability(s, 1).status === 'closed');
    if (!hasMondayClosed) continue;
    for (const dayIndex of [0, 1, 2]) {
      const plan = planDay({ city: c, dateKey: MONDAY, shape: 'full', lodging: LODGING, dayIndex });
      const spots = plan.beats.filter((b) => b.kind === 'activity' && b.spot).map((b) => b.spot);
      assert.ok(spots.length > 0, `${c.id} 周一没有排出任何景点`);
      for (const s of spots) {
        assert.equal(
          resolveSpotAvailability(s, 1).status, 'open',
          `${c.id} 周一（dayIndex=${dayIndex}）排到了闭馆点位：${s}`,
        );
        // dayIndex 0/1 还在城市景点池内；dayIndex 2 起可能按既有规则退回通用随逛句。
        if (dayIndex < 2) assert.ok(c.spots.includes(s), `${c.id} 周一降级点位不在同城景点池：${s}`);
      }
    }
  }

  // 首点周一闭馆的城市（奥胡斯 ARoS）应自动落到同城开放点。
  const aarhus = cityById('aarhus');
  const aarhusMon = planDay({ city: aarhus, dateKey: MONDAY, shape: 'full', lodging: LODGING, dayIndex: 0 });
  const aarhusSpots = aarhusMon.beats.filter((b) => b.kind === 'activity' && b.spot).map((b) => b.spot);
  assert.ok(aarhusSpots.length > 0);
  assert.ok(!aarhusSpots.includes('ARoS 奥胡斯艺术博物馆（彩虹全景步道）'));
  assert.ok(aarhusSpots.every((s) => aarhus.spots.includes(s)));
});

test('判据 4：10 城酒店 view/luxury 档注入 windowViewHint，其他档位/非酒店不误注入', () => {
  assert.equal(CITY_WINDOW_OVERRIDES, FACTS_WINDOW_OVERRIDES, 'photo-facts 应复用同一张窗景覆写表');
  assert.equal(CITY_WINDOW_OVERRIDES, WORLD_WINDOW_OVERRIDES, 'world-photo 应复用同一张窗景覆写表');
  for (const want of NORDIC) {
    const c = cityById(want.id);
    const ov = CITY_WINDOW_OVERRIDES[want.id];
    assert.ok(ov?.view && ov?.luxury, `${want.id} 缺 view/luxury 窗景覆写`);
    assert.ok(isLodgingSpotName('五星级酒店房间'));
    assert.equal(isLodgingSpotName('尤卡斯耶尔维冰酒店艺术廊（ICEHOTEL）'), false, '冰酒店不是住处');

    const viewPrompt = photoPrompt({
      city: c.name, cityId: c.id, spot: '老城景观房', lodgingTier: 'view', hour: 15, month: 6, day: 10, weather: '晴',
    });
    assert.ok(viewPrompt.includes(ov.view), `${want.id} view 档缺窗景 hint：${viewPrompt}`);
    assert.ok(viewPrompt.includes('室内视角'), `${want.id} view 档没强锁室内视角`);
    assert.equal(cityWindowViewHint(c.id, 'view', '老城景观房'), ov.view);

    const luxuryPrompt = photoPrompt({
      city: c.name, cityId: c.id, spot: '五星级酒店房间', lodgingTier: 'luxury', hour: 22, month: 12, day: 20, weather: '晴',
    });
    assert.ok(luxuryPrompt.includes(ov.luxury), `${want.id} luxury 档缺窗景 hint：${luxuryPrompt}`);
    assert.ok(luxuryPrompt.includes('室内视角'), `${want.id} luxury 档没强锁室内视角`);

    // 其他档位（budget / dingy）不注入。
    for (const tier of ['budget', 'dingy']) {
      const p = photoPrompt({
        city: c.name, cityId: c.id, spot: '快捷连锁房间', lodgingTier: tier, hour: 15, month: 6, day: 10,
      });
      assert.ok(!p.includes(ov.view) && !p.includes(ov.luxury), `${want.id} ${tier} 档误注入窗景`);
    }
    // 非酒店景点即使带 lodgingTier 也不注入。
    const nonHotel = photoPrompt({
      city: c.name, cityId: c.id, spot: c.spots[0], lodgingTier: 'luxury', hour: 15, month: 6, day: 10,
    });
    assert.ok(!nonHotel.includes(ov.view) && !nonHotel.includes(ov.luxury), `${want.id} 非酒店景点误注入窗景`);
    assert.equal(cityWindowViewHint(c.id, 'luxury', c.spots[0]), '');

    // facts 同步暴露 windowViewHint。
    const facts = buildPhotoFacts({
      city: c, hour: 22, month: 12, day: 20, spot: '五星级酒店房间', lodgingTier: 'luxury',
      weatherText: '晴', subject: 'ground',
    });
    assert.equal(facts.windowViewHint, ov.luxury);
    if (c.lat >= 65) {
      assert.ok(facts.lightingSetting.includes(HIGH_LATITUDE_LIGHTING_HINTS.aurora), `${want.id} 酒店窗景应允许极光`);
    } else {
      assert.ok(!facts.lightingSetting.includes(HIGH_LATITUDE_LIGHTING_HINTS.aurora), `${want.id} 不该出现极光`);
    }
  }
});

test('判据 5：归途/常住主城读实时 home，不硬编码兰州', () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-nordic-home-'));
  try {
    const world = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '成都' },
      dataDir: dir,
      botName: '大肥鱼',
    });
    const resolved = world.resolveHome();
    assert.equal(resolved.city.id, 'chengdu', 'homeCity=成都 应解析到成都，而不是硬编码兰州');
    assert.notEqual(resolved.city.id, 'lanzhou');

    world.st = { ...initialState('chengdu'), phase: 'staying', homeId: 'chengdu', tripHomeId: null };
    assert.equal(world.activeReturnHome().id, 'chengdu', '归途应读取实时 home（成都）');

    // 旅行中搬家：本趟归途冻结在出发时的家，不因常住地变化而改。
    world.st = { ...world.st, homeId: 'stockholm', tripHomeId: 'chengdu' };
    assert.equal(world.activeReturnHome().id, 'chengdu');
    world.cfg.homeCity = '斯德哥尔摩';
    world.st = { ...world.st, tripHomeId: null };
    assert.equal(world.activeReturnHome().id, 'stockholm', '无冻结时应读实时 home（斯德哥尔摩）');

    const world2 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '斯德哥尔摩' },
      dataDir: dir,
      botName: '大肥鱼',
    });
    assert.equal(world2.resolveHome().city.id, 'stockholm', '新入库城市应可作为 home');
    assert.equal(world2.resolveHome().problem, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('数据同步：foreign-enrich 含 10 城且 city-play / pets 已同步到 266', () => {
  const root = new URL('..', import.meta.url);
  const enrich = JSON.parse(readFileSync(new URL('../data-research/foreign-enrich.json', import.meta.url), 'utf8'));
  const ids = new Set(enrich.cities.map((c) => c.id));
  for (const want of NORDIC) assert.ok(ids.has(want.id), `foreign-enrich 缺 ${want.id}`);
  const html = readFileSync(new URL('../site/pets.html', import.meta.url), 'utf8');
  const table = JSON.parse(/var CITY = (\{.*?\});/.exec(html)[1]);
  assert.equal(Object.keys(table).length, 266);
  for (const want of NORDIC) assert.equal(table[want.id], want.name);
  assert.ok(root);
});
