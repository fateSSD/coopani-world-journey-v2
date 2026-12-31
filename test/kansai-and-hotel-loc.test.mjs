/**
 * Item 290 专项回归：
 *   1. 关西三城补齐（大阪/京都/第 268 城奈良）：268 城、日本 11 城、京都无民航无港口、
 *      大阪 metropolis 与樱花句守卫、SPOT_LOOK/SPOT_META 100% 覆盖、三餐无违禁早餐、奈良实采真店无跨城；
 *   2. 昆明及全部 12 座 P0 城住宿治本：0 命中远郊/机场/高铁/错城污染词，昆明含五华核心真店且四档齐全；
 *   3. 18 座国内主城坐标校准校验；
 *   4. 高德回退升级 place/around（5km → 8km → place/text）+ <=10km 真实坐标超距过滤 + 不误杀市中心老站 + CACHE_VERSION === 4；
 *   5. 单 37 老存档旧远郊店安全自愈：零双扣、零丢账、零误退差、不干扰在途换房，且 journey_lodging 可切至新版核心池。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { CITIES, cityById, cityByName, VISTA, spotLook, spotMetaOf } = await import('../src/geo/cities.ts');
const { factsFor } = await import('../src/geo/hotel-facts.ts');
const { CACHE_VERSION, HotelDirectory, pickHotel, contradictsTier, parseAmapLocation } = await import('../src/geo/hotels.ts');
const { pickPerTier } = await import('../tools/fetch-hotel-facts.mjs');
const { pilgrimsOf } = await import('../src/geo/pilgrim.ts');
const { playSpots } = await import('../src/geo/city-play.ts');
const { canTravel, usableModesFor } = await import('../src/plan/journey.ts');
const { planDay, pickFood } = await import('../src/plan/dayplan.ts');
const { rollLodging, roomTypeForTier } = await import('../src/plan/lodging.ts');
const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { initSimState } = await import('./fixtures/life-pending-sim.mjs');

const NOT_BREAKFAST = /宴|火锅|水席|啤酒|葡萄酒|威士忌|伏特加|清酒|烧酒|白酒|烤鸭|烤全羊|烤肉|烧鹅|烧腊|叉烧|刺身|生蚝|牛排|steak|猪肘|拼盘|青口锅|干锅|焖锅|地锅|石锅|汤锅|三下锅|一品锅|浑锅|大盘鸡|锅包肉/i;
const BAN_VISTA = ['很美', '令人惊叹', '别具风情', '充满异国情调', '值得一去', '如画'];

const P0_POLLUTION = {
  kunming: /呈贡|昆明南站|高铁南站|实力心城|七彩云南第壹城|吴家营/i,
  changsha: /黄花机场|黄花国际|干杉|临空|黄兴镇|长沙机场/i,
  yueyang: /汨罗|湘阴|新墙|荣家湾/i,
  krumlov: /摩拉瓦|布尔诺|Moravsk|Brno/i,
  istanbul: /Arnavutk|阿尔纳武特|Esenyurt|Beylikd|Basaksehir|Başakşehir|新机场/i,
  guanajuato: /克雷塔罗|Quer[eé]taro|圣米格尔|San Miguel|塞拉亚|Celaya/i,
  fuzhou: /闽侯|冻品|蔬菜批发|仓山南郊|建新镇/i,
  haikou: /长流|澄迈|西海岸|新海港|盈滨/i,
  dali: /下关|大理高铁站|大理站|经开区/i,
  jinan: /龙奥|奥体|全运村/i,
  luoyang: /洛龙|龙门高铁站|龙门站/i,
  aomen: /珠海|拱北|横琴|广东|Zhuhai|Gongbei|Guangdong/i,
};

/* ------------------------------------------------------------------ */
/* 1. 昆明与 12 座 P0 城住宿治本                                         */
/* ------------------------------------------------------------------ */

test('昆明 factsFor 含五华核心真店、四档全可命中、0 命中呈贡/昆明南站污染词', () => {
  const km = factsFor('kunming');
  assert.ok(km.length >= 8, `昆明实采酒店过少：${km.length}`);
  const re = P0_POLLUTION.kunming;
  for (const h of km) {
    assert.doesNotMatch(`${h.name} ${h.address}`, re, `昆明仍含远郊污染：${h.name} | ${h.address}`);
  }
  assert.ok(
    km.some((h) => /五华|翠湖|南屏|正义|光华|洪化桥|人民中路|圆通/.test(`${h.name} ${h.address}`)),
    '昆明未命中五华核心城区酒店',
  );
  for (const tier of ['dingy', 'budget', 'view', 'luxury']) {
    const picked = pickHotel(km, tier, () => 0.1);
    assert.ok(picked, `昆明 ${tier} 档挑不出核心酒店`);
    assert.doesNotMatch(`${picked.name} ${picked.address}`, re);
  }
});

test('全部 12 座 P0 城 0 命中对应污染词且无远郊周边锁死（around[0].km <= 3）', () => {
  const rawDb = JSON.parse(readFileSync(new URL('../data/hotel-facts.json', import.meta.url), 'utf8')).cities;
  for (const [id, re] of Object.entries(P0_POLLUTION)) {
    const facts = factsFor(id);
    const regionName = String(rawDb[id]?.regionName ?? '');
    assert.doesNotMatch(regionName, re, `${id} regionName 仍含错城污染：${regionName}`);
    for (const h of facts) {
      assert.doesNotMatch(`${h.name} ${h.address}`, re, `${id} 仍含污染店：${h.name} | ${h.address}`);
      if (h.around?.length) {
        assert.ok(h.around[0].km <= 3, `${id} ${h.name} 周边过远（${h.around[0].km} km）会误锁夜间出门`);
      }
    }
    if (facts.length) {
      for (const tier of ['dingy', 'budget', 'view', 'luxury']) {
        assert.ok(pickHotel(facts, tier, () => 0.1), `${id} ${tier} 档挑不出合规核心店`);
      }
    }
  }
});

/* ------------------------------------------------------------------ */
/* 2. 18 城坐标校准校验                                                  */
/* ------------------------------------------------------------------ */

test('国内 18 城坐标已校准回传统老城/核心游览区', () => {
  const want = {
    daochengyading: [28.463, 100.299],
    tianjin: [39.1256, 117.2010],
    haikou: [20.0440, 110.3418],
    dali: [25.6948, 100.1627],
    wuyishan: [27.6480, 118.0060],
    guiyang: [26.5825, 106.7135],
    zhoushan: [30.0160, 122.1068],
    quanzhou: [24.9139, 118.5858],
    yantai: [37.5430, 121.3910],
    chengdu: [30.6574, 104.0658],
    wuxi: [31.5747, 120.3017],
    xian: [34.2594, 108.9470],
    jinan: [36.6615, 117.0209],
    huhehaote: [40.8183, 111.6604],
    changchun: [43.8868, 125.3245],
    haerbin: [45.7732, 126.6197],
    hefei: [31.8639, 117.2808],
    luoyang: [34.6820, 112.4567],
  };
  for (const [id, [lat, lon]] of Object.entries(want)) {
    const c = cityById(id);
    assert.ok(c, `找不到 ${id}`);
    assert.equal(c.lat, lat, `${id} lat 未校准`);
    assert.equal(c.lon, lon, `${id} lon 未校准`);
  }
});

/* ------------------------------------------------------------------ */
/* 3. CACHE_VERSION === 4 与高德 place/around + 超距过滤（不误杀老站）     */
/* ------------------------------------------------------------------ */

test('CACHE_VERSION === 4；高德回退优先 place/around(5000→8000→text)，硬过滤 >10km 但保留市中心老站', async () => {
  assert.equal(CACHE_VERSION, 4);

  const origFetch = globalThis.fetch;
  const dir = mkdtempSync(join(tmpdir(), 'jr-amap-v4-'));
  try {
    // 场景 A：5km 命中不足（仅 2 家）→ 自动扩 8km；硬过滤 >10km 远郊店，同时保留 1.8km 市中心老站（哈尔滨站）
    const calls = [];
    const haerbin = cityById('haerbin'); // 45.7732, 126.6197
    globalThis.fetch = async (url) => {
      const s = String(url);
      calls.push(s);
      if (s.includes('radius=5000')) {
        return new Response(JSON.stringify({
          status: '1',
          pois: [
            // 距中央大街 ~1.6 km 的市中心老站酒店：绝不可被关键词误杀
            { name: '如家酒店(哈尔滨站中央大街店)', address: '霁虹街10号', location: '126.6310,45.7615', type: '住宿服务;宾馆酒店;经济型连锁酒店' },
            // 距中央大街 ~22 km 的远郊酒店：必须按真实坐标硬过滤
            { name: '哈尔滨太平国际机场大酒店', address: '迎宾一路', location: '126.2500,45.6230', type: '住宿服务;宾馆酒店;四星级宾馆' },
          ],
        }), { status: 200 });
      }
      if (s.includes('radius=8000')) {
        return new Response(JSON.stringify({
          status: '1',
          pois: [
            { name: '哈尔滨马迭尔宾馆', address: '中央大街89号', location: '126.6205,45.7735', type: '住宿服务;宾馆酒店;四星级宾馆' },
          ],
        }), { status: 200 });
      }
      throw new Error(`unexpected fetch: ${s}`);
    };

    const hd = new HotelDirectory('fake-key', join(dir, 'poi-cache.json'));
    const list = await hd.hotels(haerbin);
    assert.ok(list && list.length === 2, `期望返回 2 家合规店，实际 ${JSON.stringify(list)}`);
    assert.ok(calls[0].includes('/v3/place/around'), '首次必须调 place/around');
    assert.ok(calls[0].includes(`location=${haerbin.lon}%2C${haerbin.lat}`) || calls[0].includes(`location=${haerbin.lon},${haerbin.lat}`));
    assert.ok(calls[0].includes('radius=5000') && calls[0].includes('sortrule=weight'));
    assert.ok(calls[1].includes('/v3/place/around') && calls[1].includes('radius=8000'));
    assert.ok(list.some((x) => x.name === '如家酒店(哈尔滨站中央大街店)'), '误杀了市中心老站（哈尔滨站）');
    assert.ok(list.some((x) => x.name === '哈尔滨马迭尔宾馆'));
    assert.ok(!list.some((x) => x.name.includes('机场')), '未过滤 >10km 远郊店');

    // 场景 B：place/around 两次全空才回落 place/text，且同样过滤 >10km 远郊店
    const calls2 = [];
    const wuyishan = cityById('wuyishan'); // 27.6480, 118.0060
    globalThis.fetch = async (url) => {
      const s = String(url);
      calls2.push(s);
      if (s.includes('/v3/place/around')) {
        return new Response(JSON.stringify({ status: '1', pois: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({
        status: '1',
        pois: [
          { name: '武夷山三姑度假区悦华酒店', address: '大王峰南路', location: '118.0080,27.6500', type: '住宿服务;宾馆酒店;五星级宾馆' },
          { name: '超远下辖镇宾馆', address: '星村镇外', location: '117.7000,27.8000', type: '住宿服务;宾馆酒店;宾馆酒店' },
        ],
      }), { status: 200 });
    };

    const list2 = await hd.hotels(wuyishan);
    assert.equal(calls2.length, 3);
    assert.ok(calls2[0].includes('/v3/place/around') && calls2[0].includes('radius=5000'));
    assert.ok(calls2[1].includes('/v3/place/around') && calls2[1].includes('radius=8000'));
    assert.ok(calls2[2].includes('/v3/place/text'));
    assert.deepEqual(list2?.map((x) => x.name), ['武夷山三姑度假区悦华酒店']);

    // 场景 C：旧版本 v=3 缓存必须被作废重查
    writeFileSync(join(dir, 'poi-cache-old.json'), JSON.stringify({
      wuyishan: { v: 3, at: Date.now(), items: [{ name: '旧v3缓存店', address: '', cost: null, rating: '' }] },
    }), 'utf8');
    const hdOld = new HotelDirectory('fake-key', join(dir, 'poi-cache-old.json'));
    const reloaded = await hdOld.hotels(wuyishan);
    assert.deepEqual(reloaded?.map((x) => x.name), ['武夷山三姑度假区悦华酒店'], 'v=3 旧缓存未被自动作废');
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* 4. 单 37 老存档旧远郊店自愈（零双扣、零丢账、零误退差）                 */
/* ------------------------------------------------------------------ */

test('单 37 老存档自愈：旧昆明南站店无感换挂五华核心店，已付账本/价格/档位零损且零扣费零退差；在途换房不干扰', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-heal37-'));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    initSimState(dir, { ownCash: 5000, allowanceCash: 5000 });
    const NOW = new Date('2026-12-31T02:00:00.000Z');
    const events = [];
    const host = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => { events.push(e); return { ...e, blobs: [] }; },
      pushDeferred() {},
      store: {},
      drainPendingEvents: async () => [],
    };
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true, payFromLife: true, budget: 50000, amapKey: '', sightUrl: '', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => NOW,
    });
    await w.start(host);

    const stayStartedAt = '2026-12-29T10:00:00.000Z';
    const stayKey = `kunming|${stayStartedAt}`;
    const rt = roomTypeForTier('budget').id;
    const oldSuburbanName = '宜尚酒店(昆明高铁南站春融街地铁站店)';
    w.st = {
      ...w.st,
      phase: 'staying',
      hereId: 'kunming',
      tripId: 'trip-km-heal',
      tripStartedAt: '2026-12-28T02:00:00.000Z',
      tripVisited: ['kunming'],
      stayStartedAt,
      stayDateKey: '2026-12-31',
      spent: 360,
      lodging: {
        cityId: 'kunming',
        stayKey,
        tripId: 'trip-km-heal',
        changeVersion: 2,
        stayNights: {
          '2026-12-30': {
            roomTypeId: rt, price: 180, confirmedPaidAmount: 180,
            confirmedPendingIds: ['p-km-1'], refundedAmount: 0, pendingDelta: null, consumed: true,
          },
          '2026-12-31': {
            roomTypeId: rt, price: 180, confirmedPaidAmount: 180,
            confirmedPendingIds: ['p-km-2'], refundedAmount: 0, pendingDelta: null, consumed: false,
          },
        },
        pendingLodgingChange: null,
        value: {
          tier: 'budget',
          roomTypeId: rt,
          priceQuality: 'unverified',
          kind: '快捷连锁酒店',
          price: 180,
          name: oldSuburbanName,
          address: '春融街实力心城商业街8-1栋',
          feel: '这一带偏，晚上出门没什么可逛的。',
          around: [{ n: 'Dounan Flower Market', km: 6.9 }],
        },
      },
    };
    w.persist();

    const pendingDir = join(dir, 'life-pending');
    const pendingBefore = existsSync(pendingDir) ? readdirSync(pendingDir).filter((n) => n.endsWith('.json')) : [];

    // 触发 rebuildPlan 自愈
    await w.rebuildPlan(NOW, 'full', 0);

    const newNames = new Set(factsFor('kunming').map((h) => h.name));
    assert.ok(newNames.has(w.plan.lodging.name), `未换挂新版五华核心店，当前：${w.plan.lodging.name}`);
    assert.notEqual(w.plan.lodging.name, oldSuburbanName);
    assert.doesNotMatch(`${w.plan.lodging.name} ${w.plan.lodging.address ?? ''}`, P0_POLLUTION.kunming);
    // 单 37 账本零损校验
    assert.equal(w.plan.lodging.price, 180, '自愈不得改变已付单价');
    assert.equal(w.plan.lodging.tier, 'budget', '自愈不得改变档位');
    assert.equal(w.st.spent, 360, '自愈不得重复扣费');
    assert.equal(w.st.lodging.changeVersion, 2, '自愈不得篡改 changeVersion');
    assert.equal(w.st.lodging.stayNights['2026-12-30'].confirmedPaidAmount, 180);
    assert.equal(w.st.lodging.stayNights['2026-12-31'].confirmedPaidAmount, 180);
    assert.equal(w.st.lodging.stayNights['2026-12-31'].refundedAmount, 0);
    const pendingAfter = existsSync(pendingDir) ? readdirSync(pendingDir).filter((n) => n.endsWith('.json')) : [];
    assert.deepEqual(pendingAfter, pendingBefore, '自愈不得生成扣费或退差票据');

    // 在途 pendingLodgingChange 存在时：绝不篡改旧店名，不干扰单 37 回执机
    w.st = {
      ...w.st,
      lodging: {
        ...w.st.lodging,
        pendingLodgingChange: {
          pendingId: 'lc-in-flight',
          targetVersion: 3,
          createdAtMs: NOW.getTime(),
          kind: 'upgrade',
          deltaAmount: 120,
          targetNightKeys: ['2026-12-31'],
          rollback: { value: w.st.lodging.value, stayNights: w.st.lodging.stayNights, changeVersion: 2 },
        },
        value: { ...w.st.lodging.value, name: oldSuburbanName },
      },
    };
    await w.rebuildPlan(NOW, 'full', 0);
    assert.equal(w.st.lodging.value.name, oldSuburbanName, '在途换房期间不得自愈改动 st.lodging');
    assert.equal(w.st.lodging.pendingLodgingChange?.pendingId, 'lc-in-flight');

    // 清空在途态，验证 journey_lodging 换房从新版五华核心池重选（即使处于旧 dingy 档）
    w.st = {
      ...w.st,
      lodging: {
        ...w.st.lodging,
        pendingLodgingChange: null,
        value: {
          tier: 'dingy',
          roomTypeId: roomTypeForTier('dingy').id,
          priceQuality: 'unverified',
          kind: '街边小旅馆',
          price: 90,
          name: '盛富招待所(昆明南站店)',
          address: '呈贡区吴家营452号',
          feel: '房间不大',
        },
        stayNights: {
          '2026-12-31': {
            roomTypeId: roomTypeForTier('dingy').id, price: 90, confirmedPaidAmount: 0,
            confirmedPendingIds: [], refundedAmount: 0, pendingDelta: null, consumed: false,
          },
        },
      },
    };
    w.plan = { ...w.plan, lodging: w.st.lodging.value };
    const chg = await w.changeLodging('cheaper', '不想住昆明南站');
    assert.ok(!chg.isError, `换房报错：${chg.text}`);
    assert.ok(newNames.has(w.plan.lodging.name), `换房未落入新版五华核心池：${w.plan.lodging.name}`);
    assert.doesNotMatch(w.plan.lodging.name, P0_POLLUTION.kunming);
    w.stop?.();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* 5. 关西三城与奈良专项回归                                             */
/* ------------------------------------------------------------------ */

test('关西三城（大阪/京都/奈良）：268 城、日本 11 城、全表补齐、路由与酒店守卫', async () => {
  assert.equal(CITIES.length, 268);
  const jp = CITIES.filter((c) => c.country === 'JP');
  assert.equal(jp.length, 11);

  const osaka = cityById('osaka');
  const kyoto = cityById('kyoto');
  const nara = cityById('nara');
  assert.ok(osaka && kyoto && nara);
  assert.equal(cityByName('奈良')?.id, 'nara');
  assert.equal(cityByName('奈良市')?.id, 'nara');

  // 大阪修正与补齐
  assert.equal(osaka.archetype, 'metropolis', '大阪 archetype 必须为 metropolis');
  assert.ok(osaka.festivals.length >= 2, '大阪节庆应补至 >=2 条');
  assert.ok(osaka.foods.length >= 4, '大阪美食应补至 >=4 道');
  assert.ok(VISTA.osaka.includes('樱花'), '严禁删除 VISTA.osaka 樱花句');

  // 京都红线与补齐
  assert.equal(kyoto.air, false, '京都必须保持 air: false');
  assert.equal(kyoto.port, false, '京都必须保持 port: false');
  assert.ok(kyoto.foods.length >= 4, '京都美食应补至 >=4 道');

  // 奈良全项校验
  assert.equal(nara.lat, 34.6851);
  assert.equal(nara.lon, 135.8048);
  assert.equal(nara.air, false);
  assert.equal(nara.port, false);
  assert.equal(nara.rail, true);
  assert.equal(nara.priceIdx, 2.9);
  assert.deepEqual(nara.terrain, { sea: false, mountain: false, lake: false });
  assert.equal(nara.archetype, 'historic');
  assert.equal(nara.climate, 'humid-mild');
  assert.ok(nara.spots.length >= 7 && nara.spots.length <= 8);
  assert.ok(nara.foods.length >= 4);
  assert.ok(nara.festivals.length >= 2);
  assert.ok(nara.shows.length >= 1);
  assert.ok(nara.night && nara.lore);

  // 三城共同质量红线：SPOT_LOOK/SPOT_META 100% 覆盖、无互为子串、无违禁早餐、VISTA 合格
  for (const c of [osaka, kyoto, nara]) {
    for (let i = 0; i < c.spots.length; i++) {
      assert.ok(spotLook(c.id, c.spots[i]), `${c.id} 缺 SPOT_LOOK：${c.spots[i]}`);
      assert.ok(spotMetaOf(c.id, c.spots[i]), `${c.id} 缺 SPOT_META：${c.spots[i]}`);
      for (let j = i + 1; j < c.spots.length; j++) {
        assert.equal(
          c.spots[i].includes(c.spots[j]) || c.spots[j].includes(c.spots[i]),
          false,
          `${c.id} 景点互为子串：${c.spots[i]} / ${c.spots[j]}`,
        );
      }
    }
    for (const d of ['2027-03-09', '2027-03-10', '2027-03-11']) {
      assert.doesNotMatch(pickFood(c, 0, d), NOT_BREAKFAST, `${c.id} 早饭违禁：${pickFood(c, 0, d)}`);
    }
    for (const p of pilgrimsOf(c.id)) {
      assert.ok(c.spots.includes(p.spot), `${c.id} 巡礼点 ${p.spot} 不在 SPOTS 中`);
    }
    assert.equal(playSpots(c.id).length, 2, `${c.id} city-play 应为 2 条`);
  }

  const vn = VISTA.nara;
  const vLen = [...vn].length;
  assert.ok(vLen >= 20 && vLen <= 45, `VISTA.nara 长度越界：${vLen}`);
  for (const b of BAN_VISTA) assert.equal(vn.includes(b), false, `VISTA.nara 含评价词：${b}`);
  for (const s of nara.spots) assert.equal(vn.includes(s), false, `VISTA.nara 含景点名：${s}`);

  // 路由校验：大阪↔奈良、京都↔奈良铁路直通；上海不直飞奈良（无机场）
  assert.equal(canTravel(osaka, nara), true);
  assert.equal(canTravel(kyoto, nara), true);
  assert.ok(usableModesFor(osaka, nara).some((m) => m.needs === 'rail'));
  assert.ok(usableModesFor(cityById('shanghai'), nara).every((m) => m.needs !== 'air'));

  // 奈良实采酒店无大阪/京都跨城
  const naraHotels = factsFor('nara');
  assert.ok(naraHotels.length >= 6, `奈良实采酒店数量不足：${naraHotels.length}`);
  for (const h of naraHotels) {
    assert.doesNotMatch(`${h.name} ${h.address}`, /大阪|京都|Osaka|Kyoto/i, `奈良酒店跨城：${h.name} | ${h.address}`);
    if (h.around?.length) assert.ok(h.around[0].km <= 3, `奈良 ${h.name} 周边距离过远：${h.around[0].km}km`);
  }

  // 奈良多日日程完整无异常
  const day = planDay({ city: nara, dateKey: '2027-03-09', shape: 'full', dayIndex: 0, lodging: rollLodging(() => 0.2, false, nara.priceIdx, false, true) });
  for (const k of ['breakfast', 'lunch', 'dinner']) {
    assert.ok(day.beats.some((b) => b.kind === k), `奈良日程缺 ${k}`);
  }

  // pets 两页双向 268 城同步
  const html = readFileSync(new URL('../site/pets.html', import.meta.url), 'utf8');
  const table = JSON.parse(/var CITY = (\{.*?\});/.exec(html)[1]);
  assert.equal(Object.keys(table).length, 268);
  assert.equal(table.nara, '奈良');
  const { default: cloudHtml } = await import('../cloud/sight-cf/src/pets-page.js');
  assert.equal(cloudHtml, html, 'cloud pets-page.js 与 site/pets.html 未 1:1 同步');
  assert.ok(cloudHtml.includes('"nara":"奈良"'));
});

/* ------------------------------------------------------------------ */
/* 6. R1 盲审定点返修专项回归（3 P1 + 3 P2）                              */
/* ------------------------------------------------------------------ */

test('R1 [J-P1-1] healStaleLodging 新店无设施/周边时必须重算干净 feel，不残留「这一带偏」及旧设施词', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-r1-p11-'));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    initSimState(dir, { ownCash: 5000, allowanceCash: 5000 });
    const NOW = new Date('2026-12-31T02:00:00.000Z');
    const host = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => ({ ...e, blobs: [] }),
      pushDeferred() {},
      store: {},
      drainPendingEvents: async () => [],
    };
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true, payFromLife: true, budget: 50000, amapKey: '', sightUrl: '', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => NOW,
    });
    await w.start(host);

    const stayStartedAt = '2026-12-29T10:00:00.000Z';
    const stayKey = `kunming|${stayStartedAt}`;
    const rt = roomTypeForTier('budget').id;
    w.st = {
      ...w.st,
      phase: 'staying',
      hereId: 'kunming',
      tripId: 'trip-r1-p11',
      tripStartedAt: '2026-12-28T02:00:00.000Z',
      tripVisited: ['kunming'],
      stayStartedAt,
      stayDateKey: '2026-12-31',
      spent: 180,
      lodging: {
        cityId: 'kunming',
        stayKey,
        tripId: 'trip-r1-p11',
        changeVersion: 0,
        stayNights: {
          '2026-12-31': {
            roomTypeId: rt, price: 180, confirmedPaidAmount: 180,
            confirmedPendingIds: ['p-r1-1'], refundedAmount: 0, pendingDelta: null, consumed: false,
          },
        },
        pendingLodgingChange: null,
        value: {
          tier: 'budget',
          roomTypeId: rt,
          priceQuality: 'unverified',
          kind: '快捷连锁酒店',
          price: 180,
          name: '宜尚酒店(昆明高铁南站春融街地铁站店)',
          address: '春融街实力心城商业街8-1栋',
          feel: '房间大。楼下有泳池和健身房，还有桑拿水疗。这一带偏，晚上出门没什么可逛的。',
          amen: ['pool', 'gym', 'spa'],
          around: [{ n: 'Dounan Flower Market', km: 6.9 }],
        },
      },
    };
    w.persist();

    await w.rebuildPlan(NOW, 'full', 0);

    // 昆明 budget 档 3 家均无 amen/around，自愈后 feel 必须已净化为中性房间内描述
    assert.notEqual(w.plan.lodging.name, '宜尚酒店(昆明高铁南站春融街地铁站店)');
    assert.doesNotMatch(w.plan.lodging.feel, /这一带偏|没什么可逛/, `自愈后残留旧远郊文案：${w.plan.lodging.feel}`);
    assert.doesNotMatch(w.plan.lodging.feel, /泳池|健身房|桑拿|水疗/, `自愈后残留旧店设施词：${w.plan.lodging.feel}`);
    assert.equal(w.st.lodging.value.feel, w.plan.lodging.feel);
    assert.equal(w.st.lodging.value.amen, undefined);
    assert.equal(w.st.lodging.value.around, undefined);
    w.stop?.();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R1 [J-P1-2] rebuildPlan 透传 pendingConsumeDateKeys / leaveRefundAttempts，且在途态严格阻断自愈', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-r1-p12-'));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    initSimState(dir, { ownCash: 5000, allowanceCash: 5000 });
    const NOW = new Date('2026-12-31T02:00:00.000Z');
    const host = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => ({ ...e, blobs: [] }),
      pushDeferred() {},
      store: {},
      drainPendingEvents: async () => [],
    };
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true, payFromLife: true, budget: 50000, amapKey: '', sightUrl: '', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => NOW,
    });
    await w.start(host);

    const stayStartedAt = '2026-12-29T10:00:00.000Z';
    const stayKey = `kunming|${stayStartedAt}`;
    const rt = roomTypeForTier('budget').id;
    const oldName = '宜尚酒店(昆明高铁南站春融街地铁站店)';

    // 场景 A：pendingConsumeDateKeys 非空 → 严禁自愈改动旧店，且写回时（如 override）完整透传字段
    w.st = {
      ...w.st,
      phase: 'staying',
      hereId: 'kunming',
      stayStartedAt,
      stayDateKey: '2026-12-31',
      lodging: {
        cityId: 'kunming',
        stayKey,
        changeVersion: 1,
        stayNights: {},
        pendingLodgingChange: null,
        pendingConsumeDateKeys: ['2026-12-30'],
        leaveRefundAttempts: 2,
        value: { tier: 'budget', roomTypeId: rt, priceQuality: 'unverified', kind: '快捷连锁酒店', price: 180, name: oldName, feel: '房间干净' },
      },
    };
    await w.rebuildPlan(NOW, 'full', 0);
    assert.equal(w.st.lodging.value.name, oldName, 'pendingConsumeDateKeys 非空时必须阻断自愈');
    assert.deepEqual([...(w.st.lodging.pendingConsumeDateKeys ?? [])], ['2026-12-30']);
    assert.equal(w.st.lodging.leaveRefundAttempts, 2);

    // 场景 B：needsLeaveRefund === true → 严禁自愈
    w.st = {
      ...w.st,
      lodging: {
        ...w.st.lodging,
        pendingConsumeDateKeys: [],
        needsLeaveRefund: true,
        leaveRefundAttempts: 1,
        value: { ...w.st.lodging.value, name: oldName },
      },
    };
    await w.rebuildPlan(NOW, 'full', 0);
    assert.equal(w.st.lodging.value.name, oldName, 'needsLeaveRefund === true 时必须阻断自愈');
    assert.equal(w.st.lodging.needsLeaveRefund, true);
    assert.equal(w.st.lodging.leaveRefundAttempts, 1);

    // 场景 C：触发 rebuildPlan 写回（override 或自愈）时，pendingConsumeDateKeys 与 leaveRefundAttempts 完整保留不丢失
    w.st = {
      ...w.st,
      lodging: {
        ...w.st.lodging,
        pendingConsumeDateKeys: ['2026-12-29'],
        needsLeaveRefund: false,
        leaveRefundAttempts: 2,
      },
    };
    await w.rebuildPlan(NOW, 'full', 0, undefined, { ...w.st.lodging.value, name: '对月楼酒店' });
    assert.deepEqual([...(w.st.lodging.pendingConsumeDateKeys ?? [])], ['2026-12-29'], 'rebuildPlan 写回丢了 pendingConsumeDateKeys');
    assert.equal(w.st.lodging.leaveRefundAttempts, 2, 'rebuildPlan 写回丢了 leaveRefundAttempts');

    // 场景 D：静态非在途自愈时，leaveRefundAttempts 同样完整透传
    w.st = {
      ...w.st,
      lodging: {
        ...w.st.lodging,
        pendingConsumeDateKeys: undefined,
        needsLeaveRefund: false,
        leaveRefundAttempts: 3,
        value: { ...w.st.lodging.value, name: oldName },
      },
    };
    await w.rebuildPlan(NOW, 'full', 0);
    assert.notEqual(w.st.lodging.value.name, oldName, '非在途态应正常自愈');
    assert.equal(w.st.lodging.leaveRefundAttempts, 3, '自愈写回丢了 leaveRefundAttempts');
    w.stop?.();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R1 [J-P1-3 & J-P2-3] 大理已剔除 52515803 机翻名且 4 档齐全；克鲁姆洛夫 luxury 可用 >=2 家；fetch 脚本判空严谨', () => {
  const rawDb = JSON.parse(readFileSync(new URL('../data/hotel-facts.json', import.meta.url), 'utf8')).cities;

  // 大理：52515803 与「开房俱乐部」绝不出现，4 档全命中
  assert.equal(rawDb.dali.hotels.some((h) => String(h.id) === '52515803'), false, '大理仍含 52515803');
  assert.equal(rawDb.dali.pool.some((h) => String(h.id) === '52515803'), false, '大理 pool 仍含 52515803');
  const daliFacts = factsFor('dali');
  assert.equal(daliFacts.length, 12);
  for (const h of daliFacts) {
    assert.doesNotMatch(h.name, /开房俱乐部/, `大理仍含劣质机翻名：${h.name}`);
  }
  for (const tier of ['dingy', 'budget', 'view', 'luxury']) {
    const p = pickHotel(daliFacts, tier, () => 0.1);
    assert.ok(p, `大理 ${tier} 档不可用`);
    assert.doesNotMatch(p.name, /开房俱乐部/);
  }

  // 克鲁姆洛夫：luxury 档不触发 contradictsTier 的可用酒店 >=2 家，4 档全命中
  const krFacts = factsFor('krumlov');
  assert.equal(krFacts.length, 12);
  const krLuxUsable = krFacts.filter((h) => h.tier === 'luxury' && !contradictsTier(h.name, 'luxury') && (h.cost ?? 0) >= 300);
  assert.ok(krLuxUsable.length >= 2, `克鲁姆洛夫 luxury 可用酒店不足 2 家：${JSON.stringify(krLuxUsable.map((x) => x.name))}`);
  for (const h of krLuxUsable) {
    assert.doesNotMatch(h.name, /公寓|卢瓦尔省/, `克鲁姆洛夫 luxury 含冲突或错译名：${h.name}`);
  }
  for (const tier of ['dingy', 'budget', 'view', 'luxury']) {
    assert.ok(pickHotel(krFacts, tier, () => 0.1), `克鲁姆洛夫 ${tier} 档不可用`);
  }

  // fetch-hotel-facts.mjs pickPerTier 对 distance_km === null 不误判为 0 km（近距酒店优先于 null）
  const picked = pickPerTier([
    { hotel_id: 'a', hotel_name_cn: '无距酒店', min_price: 200, distance_km: null },
    { hotel_id: 'b', hotel_name_cn: '核心近店', min_price: 200, distance_km: 0.4 },
    { hotel_id: 'c', hotel_name_cn: '次近酒店', min_price: 200, distance_km: 0.8 },
    { hotel_id: 'd', hotel_name_cn: '较近酒店', min_price: 200, distance_km: 1.2 },
  ], 5.5);
  assert.equal(picked[0]?.hotel_id, 'b', 'distance_km: null 被误判为 0 km 排到了近距店前面');
  assert.equal(picked.some((x) => x.hotel_id === 'a'), false, '前 3 名应由已知近距酒店占满，而非 distance_km: null');
});

test('R1 [J-P2-1] changeLodging(cheaper) 在旧店最低档且新池无同档真店时不抹名、不递增 changeVersion', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-r1-p21-'));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('offline'); };
  try {
    initSimState(dir, { ownCash: 5000, allowanceCash: 5000 });
    const NOW = new Date('2026-12-31T02:00:00.000Z');
    const host = {
      log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
      pushEvent: async (e) => ({ ...e, blobs: [] }),
      pushDeferred() {},
      store: {},
      drainPendingEvents: async () => [],
    };
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', moneyEnabled: true, payFromLife: true, budget: 50000, amapKey: '', sightUrl: '', hubUrl: '' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => NOW,
    });
    await w.start(host);

    // 孝感 dingy 档在现有库中 pickHotel === null（证实前提成立）
    assert.equal(pickHotel(factsFor('xiaogan'), 'dingy', () => 0.1), null, '测试前提：xiaogan dingy 档应无可用店');

    const stayStartedAt = '2026-12-29T10:00:00.000Z';
    const stayKey = `xiaogan|${stayStartedAt}`;
    const rt = roomTypeForTier('dingy').id;
    const oldVal = {
      tier: 'dingy',
      roomTypeId: rt,
      priceQuality: 'unverified',
      kind: '街边小旅馆',
      price: 60,
      name: '孝感旧远郊招待所',
      feel: '走廊安静',
    };
    w.st = {
      ...w.st,
      phase: 'staying',
      hereId: 'xiaogan',
      stayStartedAt,
      stayDateKey: '2026-12-31',
      lodging: {
        cityId: 'xiaogan',
        stayKey,
        changeVersion: 4,
        stayNights: {
          '2026-12-31': {
            roomTypeId: rt, price: 60, confirmedPaidAmount: 0,
            confirmedPendingIds: [], refundedAmount: 0, pendingDelta: null, consumed: false,
          },
        },
        pendingLodgingChange: null,
        value: oldVal,
      },
    };
    w.plan = {
      cityId: 'xiaogan',
      dateKey: '2026-12-31',
      sunriseHour: 7.2,
      sunsetHour: 17.5,
      lodging: oldVal,
      beats: [{ at: 22, kind: 'hotel', what: '回街边小旅馆' }],
    };

    const res = await w.changeLodging('cheaper', '想换更便宜的');
    assert.match(res.text, /最便宜/);
    assert.equal(w.st.lodging.changeVersion, 4, '空转递增了 changeVersion');
    assert.equal(w.st.lodging.value.name, '孝感旧远郊招待所', '不得抹掉原店名');
    assert.equal(w.plan.lodging.name, '孝感旧远郊招待所');
    w.stop?.();
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R1 [J-P2-2] parseAmapLocation 拒绝空串坐标；place/text 兜底硬拦截无坐标远郊店', async () => {
  // 空串与畸形坐标一律返回 null，禁止 Number("") === 0 误解析
  assert.equal(parseAmapLocation(''), null);
  assert.equal(parseAmapLocation(','), null);
  assert.equal(parseAmapLocation('126.62,'), null);
  assert.equal(parseAmapLocation(',45.77'), null);
  assert.equal(parseAmapLocation(' , '), null);
  assert.equal(parseAmapLocation([]), null);
  assert.equal(parseAmapLocation(null), null);
  assert.deepEqual(parseAmapLocation('121.6147,38.9140'), { lat: 38.914, lon: 121.6147 });

  const origFetch = globalThis.fetch;
  const dir = mkdtempSync(join(tmpdir(), 'jr-r1-p22-'));
  try {
    const dalian = cityById('dalian');
    globalThis.fetch = async (url) => {
      const s = String(url);
      if (s.includes('/v3/place/around')) {
        return new Response(JSON.stringify({ status: '1', pois: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({
        status: '1',
        pois: [
          { name: '瓦房店无坐标远郊店', address: '瓦房店', location: [], type: '住宿服务;宾馆酒店;宾馆酒店' },
          { name: '普兰店空串坐标远郊店', address: '普兰店', location: ',', type: '住宿服务;宾馆酒店;宾馆酒店' },
          { name: '庄河缺坐标远郊店', address: '庄河', type: '住宿服务;宾馆酒店;宾馆酒店' },
          { name: '大连站青泥洼桥核心酒店', address: '中山区', location: `${dalian.lon},${dalian.lat}`, type: '住宿服务;宾馆酒店;四星级宾馆' },
        ],
      }), { status: 200 });
    };

    const hd = new HotelDirectory('fake-key', join(dir, 'poi-cache.json'));
    const list = await hd.hotels(dalian);
    assert.deepEqual(list?.map((x) => x.name), ['大连站青泥洼桥核心酒店'], 'place/text 未拦截无坐标远郊店');
  } finally {
    globalThis.fetch = origFetch;
    rmSync(dir, { recursive: true, force: true });
  }
});
