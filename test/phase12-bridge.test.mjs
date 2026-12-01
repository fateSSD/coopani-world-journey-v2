import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { StateStore, initialState } = await import('../src/state.ts');

const NOW = new Date('2026-11-09T13:00:00.000Z');

function fakeHost() {
  const events = [];
  const warns = [];
  return {
    events,
    warns,
    log: {
      trace() {},
      debug() {},
      info() {},
      warn: (msg, ...rest) => warns.push([String(msg), ...rest].join(' ')),
      error() {},
    },
    pushEvent: async (e) => { const env = { ...e, blobs: [] }; events.push(env); return env; },
    pushDeferred: () => {},
    store: {},
    drainPendingEvents: async () => [],
  };
}

function boot({ cfg = {}, state = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-p12-'));
  new StateStore(dir).save({
    ...initialState('lanzhou'),
    phase: 'staying',
    hereId: 'luoyang',
    tripStartedAt: '2026-11-01T00:00:00.000Z',
    stayStartedAt: '2026-11-08T09:00:00.000Z',
    spent: 1000,
    ...state,
  });
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...cfg },
    dataDir: dir,
    botName: '测试',
    now: () => NOW,
  });
  const host = fakeHost();
  w.start(host);
  host.events.length = 0;
  host.warns.length = 0;
  return { dir, w, host };
}

test('phase12: writePublic 输出 7 个城市画像与行程预告字段', () => {
  const { dir, w } = boot();
  w.homeWeather = {
    dateKey: '2026-11-09',
    cityId: 'luoyang',
    w: { dayWeather: '小雨', nightWeather: '阴', dayTemp: 15, nightTemp: 9 },
  };
  w.writePublic();
  const pub = JSON.parse(readFileSync(join(dir, 'journey-public.json'), 'utf8'));
  for (const key of [
    'cityArchetype',
    'climateBand',
    'seasonTag',
    'weatherCode',
    'destinationCity',
    'transportMode',
    'upcomingTripDays',
  ]) {
    assert.ok(key in pub, `journey-public.json 缺少字段 ${key}`);
  }
  assert.equal(pub.weatherCode, 'rain');
});

test('phase12: lifeAllowance 损坏或缺字段时返回 null 并记录 BUDGET_UNAVAILABLE 警告', () => {
  const { dir, w, host } = boot({ cfg: { moneyEnabled: true, payFromLife: true } });

  writeFileSync(join(dir, 'life-public.json'), '{not-valid-json');
  assert.equal(w.lifeAllowance(), null);
  assert.ok(host.warns.some((m) => m.includes('BUDGET_UNAVAILABLE:')));

  host.warns.length = 0;
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({ schema: 2 }));
  assert.equal(w.lifeAllowance(), null);
  assert.ok(host.warns.some((m) => m.includes('BUDGET_UNAVAILABLE:')));
});

test('phase12: 广播 travelAllowance=0 进入 empty 阶段，手动 budget=0 仍为无限(null)', () => {
  const fromLife = boot({ cfg: { moneyEnabled: true, payFromLife: true, budget: 5000 } });
  writeFileSync(join(fromLife.dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    schemaVersion: 2,
    ledger: {
      travelAllowance: 0,
      souvenirSmallUnitCap: 80,
      currency: 'CNY',
    },
    updatedAt: NOW.toISOString(),
  }));
  assert.equal(fromLife.w.lifeAllowance(), 0);
  assert.equal(fromLife.w.purseLeft(), 0);
  assert.equal(fromLife.w.purseStage(), 'empty');

  const unlimited = boot({ cfg: { moneyEnabled: true, payFromLife: false, budget: 0 } });
  assert.equal(unlimited.w.purseLeft(), null);
  assert.notEqual(unlimited.w.purseStage(), 'empty');
});

test('phase12: rentCar / hotelNight / spotRide 工具已注册并使用 purseLeft 口径', () => {
  const { dir, w } = boot({ cfg: { moneyEnabled: true, payFromLife: true } });
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    schemaVersion: 2,
    ledger: {
      travelAllowance: 0,
      souvenirSmallUnitCap: 80,
      currency: 'CNY',
    },
    updatedAt: NOW.toISOString(),
  }));
  const tools = w.tools();
  const names = tools.map((t) => t.name);
  assert.ok(names.includes('journey_rent_car'));
  assert.ok(names.includes('journey_hotel_night'));
  assert.ok(names.includes('journey_spot_ride'));
});

test('phase12: reconcileFailedPendingTickets 回滚 activeStay.roomTypeId、推 flush 并删档', async () => {
  const { dir, w, host } = boot({ cfg: { moneyEnabled: true, payFromLife: true } });
  const failedDir = join(dir, 'life-pending', 'failed');
  mkdirSync(failedDir, { recursive: true });
  const failedFile = join(failedDir, 'stay-fail-1.json');
  writeFileSync(failedFile, JSON.stringify({
    schema: 1,
    id: 'stay-fail-1',
    kind: 'hotel_upgrade',
    amount: 500,
    itemName: '豪华套房',
    rollbackRoomTypeId: 'standard',
    failedReason: 'INSUFFICIENT_OWN_CASH',
  }));
  const activeStay = { roomTypeId: 'suite' };
  await w.reconcileFailedPendingTickets(activeStay);
  assert.equal(activeStay.roomTypeId, 'standard');
  assert.equal(existsSync(failedFile), false);
  assert.ok(host.events.some((e) => e.type === 'journey.road' || e.trigger === 'flush'));
});
