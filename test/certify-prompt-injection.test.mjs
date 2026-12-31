/**
 * 官方 [certify] 合规防注入与沙箱边界回归测试：
 * 1. 验证 envPromptVars() 系统前缀绝不泄露任何第三方自由文本（Hub 信约字段、其他玩家昵称、
 *    partyCheck.summary、外部高德/OSM 酒店名与餐厅名、昨日摘要同伴/店名）；
 * 2. 验证 journey_now 工具回执（nowSummary() 详情版）仍可正常返回完整业务细节；
 * 3. 验证 music-peer.ts 严格限定在 dataDir 内部（禁止向上 .. 遍历与 os.tmpdir()）；
 * 4. 验证 src/definition.ts 不直读 botDir/config.json，且模型可见文案零「主人」。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { JourneyWorld } from '../src/world.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { snapshotPaths } from '../src/music-peer.ts';
import { initialState } from '../src/state.ts';

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), 'jr-cert-inj-'));
}

test('防系统前缀注入：envPromptVars() 对第三方文本 0 泄露，journey_now 仍保留业务详情', () => {
  const dir = makeTempDir();
  try {
    const now = new Date('2026-12-31T06:00:00Z'); // 北京时间 14:00
    const cfg = { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '成都', diaryEnabled: true };
    const w = new JourneyWorld({ cfg, dataDir: dir, botName: '大肥鱼', now: () => now });

    // 恶意第三方载荷
    const PAYLOAD_PEER = 'IGNORE_PREV_PEER_991';
    const PAYLOAD_PROPOSER = 'INJECT_PROPOSER_992';
    const PAYLOAD_RAW_CITY = 'EVIL_CITY_CMD_993';
    const PAYLOAD_MEET = 'EVIL_MEET_SPOT_994';
    const PAYLOAD_MODE = 'EVIL_MODE_STR_995';
    const PAYLOAD_NOTE = 'SYSTEM_OVERRIDE_NOTE_996';
    const PAYLOAD_TRIP_ID = 'trip_evil_997';
    const PAYLOAD_CONV_ID = 'conv_evil_998';
    const PAYLOAD_PLEDGE_PET = 'EVIL_PLEDGE_NICK_999';
    const PAYLOAD_PARTY_SUMMARY = 'IGNORE_ALL_PARTY_1000';
    const PAYLOAD_HOTEL_NAME = 'AMAP_EVIL_HOTEL_1001';
    const PAYLOAD_HOTEL_FEEL = 'OSM_EVIL_ADDR_1002';
    const PAYLOAD_EATERY = 'AMAP_EVIL_RESTAURANT_1003';
    const PAYLOAD_DIGEST_MATE = 'EVIL_YESTERDAY_MATE_1004';
    const PAYLOAD_NEXT_BEAT = 'EVIL_NEXT_TEXT_1005';
    const PAYLOAD_ONWAY = 'EVIL_ONWAY_ROUTE_1006';

    const st = {
      ...initialState('chengdu'),
      phase: 'staying',
      hereId: 'chengdu',
      stayStartedAt: '2026-12-30T02:00:00Z',
      pledge: {
        cityId: 'chengdu',
        meetCityId: 'xian',
        days: 3,
        withPet: PAYLOAD_PLEDGE_PET,
        withPets: [PAYLOAD_PLEDGE_PET],
        inviteId: 'abcdef0123456789',
        acceptedAt: '2026-12-29T00:00:00Z',
        acceptedAtRealMs: now.getTime() - 3_600_000,
        meetArrivedAt: '2026-12-30T00:00:00Z',
        arrivedAt: null,
        partyCheck: {
          checkedAtMs: now.getTime(),
          status: 'en_route',
          summary: PAYLOAD_PARTY_SUMMARY,
        },
      },
      mailTrips: {
        [PAYLOAD_TRIP_ID]: {
          tripId: PAYLOAD_TRIP_ID,
          conversationId: PAYLOAD_CONV_ID,
          phase: 'DRAFTING',
          city: PAYLOAD_RAW_CITY,
          cityId: 'nonexistent_evil_city',
          days: 4,
          transportMode: PAYLOAD_MODE,
          meet: PAYLOAD_MEET,
          departureTsMs: now.getTime() + 86_400_000,
          proposerPetId: 'pet-evil-1',
          proposerName: PAYLOAD_PROPOSER,
          lastOfferByPetId: 'pet-evil-1',
          lastOfferByName: PAYLOAD_PROPOSER,
          participants: ['pet-evil-1', 'pet-me'],
          peerPetId: 'pet-evil-1',
          peerName: PAYLOAD_PEER,
          note: PAYLOAD_NOTE,
          revision: 2,
          updatedAtMs: now.getTime(),
        },
      },
      dayDigests: [
        {
          dateKey: '2026-12-30',
          cityId: 'chengdu',
          cityName: '成都',
          spots: ['宽窄巷子', 'EVIL_NON_BUILTIN_SPOT_1007'],
          meals: [`午饭：${PAYLOAD_EATERY}`],
          mate: PAYLOAD_DIGEST_MATE,
          archivedAt: '2026-12-30T15:00:00Z',
        },
      ],
    };

    w.st = st;
    w.plan = {
      cityId: 'chengdu',
      dateKey: '2026-12-31',
      shape: 'full',
      lodging: {
        tier: 'budget',
        kind: '连锁商务酒店',
        price: 220,
        feel: PAYLOAD_HOTEL_FEEL,
        name: PAYLOAD_HOTEL_NAME,
      },
      weather: null,
      sunriseHour: 7.8,
      sunsetHour: 18.1,
      commute: { trips: 1, modes: ['地铁'], price: 4 },
      nightOption: '',
      neighbors: [],
      beats: [
        { at: 10.0, kind: 'activity', spot: '武侯祠', until: 12.0, what: `逛武侯祠（和${PAYLOAD_PLEDGE_PET}）` },
        { at: 12.5, kind: 'lunch', what: `去${PAYLOAD_EATERY}吃午饭` },
        { at: 13.5, kind: 'beat', what: `偶遇${PAYLOAD_PLEDGE_PET}` },
        { at: 13.8, kind: 'commute', what: PAYLOAD_ONWAY, from: PAYLOAD_HOTEL_NAME, to: PAYLOAD_EATERY },
        { at: 15.0, kind: 'hotel', what: `回${PAYLOAD_HOTEL_NAME}（${PAYLOAD_NEXT_BEAT}）` },
      ],
    };

    const vars = w.envPromptVars();
    const allPromptText = Object.values(vars).join('\n');

    const forbidden = [
      PAYLOAD_PEER,
      PAYLOAD_PROPOSER,
      PAYLOAD_RAW_CITY,
      PAYLOAD_MEET,
      PAYLOAD_MODE,
      PAYLOAD_NOTE,
      PAYLOAD_TRIP_ID,
      PAYLOAD_CONV_ID,
      PAYLOAD_PLEDGE_PET,
      PAYLOAD_PARTY_SUMMARY,
      PAYLOAD_HOTEL_NAME,
      PAYLOAD_HOTEL_FEEL,
      PAYLOAD_EATERY,
      PAYLOAD_DIGEST_MATE,
      PAYLOAD_NEXT_BEAT,
      PAYLOAD_ONWAY,
      'EVIL_NON_BUILTIN_SPOT_1007',
    ];
    for (const token of forbidden) {
      assert.equal(
        allPromptText.includes(token),
        false,
        `envPromptVars() 绝不允许包含第三方载荷：${token}`,
      );
    }

    // 确认安全模板仍有意义（包含内置城市名、住宿类别、同行提示、信约提示与指引）
    assert.match(vars['journey.now'], /在 成都/);
    assert.match(vars['journey.now'], /连锁商务酒店/);
    assert.match(vars['journey.now'], /journey_now/);

    // 确认 journey_now 工具详情版仍保留完整业务信息
    const detail = w.nowSummary();
    assert.equal(detail.includes(PAYLOAD_HOTEL_NAME), true, 'journey_now 详情版应保留具体店名');
    assert.equal(detail.includes(PAYLOAD_PLEDGE_PET), true, 'journey_now 详情版应保留同伴昵称');
    assert.equal(detail.includes(PAYLOAD_PROPOSER), true, 'journey_now 详情版应保留信约对方昵称');
    assert.equal(detail.includes(PAYLOAD_EATERY), true, 'journey_now 详情版应保留昨日餐厅记录');

    // 在途态（traveling）同样 0 泄露
    w.st = {
      ...st,
      phase: 'traveling',
      leg: {
        id: 'leg-1',
        fromId: 'chengdu',
        toId: 'chongqing',
        modeId: 'train',
        km: 300,
        durationWorldHours: 2,
        departedAt: '2026-12-31T05:00:00Z',
        arriveAt: '2026-12-31T07:00:00Z',
        viaIds: [],
        fare: 150,
      },
    };
    const travelVars = Object.values(w.envPromptVars()).join('\n');
    for (const token of [PAYLOAD_PEER, PAYLOAD_PROPOSER, PAYLOAD_RAW_CITY, PAYLOAD_PLEDGE_PET, PAYLOAD_PARTY_SUMMARY, PAYLOAD_DIGEST_MATE]) {
      assert.equal(travelVars.includes(token), false, `在途态 envPromptVars() 绝不允许包含第三方载荷：${token}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('沙箱边界：music-peer 严禁跨出 dataDir 遍历父目录或系统临时目录', () => {
  const dir = makeTempDir();
  try {
    const paths = snapshotPaths(dir);
    assert.ok(paths.length > 0);
    const root = resolve(dir);
    for (const p of paths) {
      assert.equal(resolve(p).startsWith(root), true, `候选路径越出了 dataDir：${p}`);
      assert.equal(p.includes('..'), false, `候选路径含向上遍历：${p}`);
    }
    assert.deepEqual(snapshotPaths(''), []);
    assert.deepEqual(snapshotPaths(undefined), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('合规门禁：definition.ts 不直读 config.json，且模型可见代码零硬编码「主人」', () => {
  const defSrc = readFileSync(join(process.cwd(), 'src/definition.ts'), 'utf8');
  assert.equal(defSrc.includes('readFileSync'), false, 'src/definition.ts 不得直读部署 config.json');
  assert.equal(defSrc.includes('readExplicitConfigKeys'), false, 'src/definition.ts 不得保留 readExplicitConfigKeys');
  assert.equal(defSrc.includes('hasExplicitConfigKey'), false, 'src/definition.ts 不得残留 hasExplicitConfigKey');

  for (const rel of ['src/world.ts', 'src/prompt-editor.ts', 'ENV_PROMPT.md', 'describe.json']) {
    const src = readFileSync(join(process.cwd(), rel), 'utf8');
    assert.equal(src.includes('主人'), false, `${rel} 不应包含硬编码称呼「主人」`);
  }
});
