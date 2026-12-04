/**
 * 房车租赁跨扩展文件桥（鱼鱼出行 × 大肥鱼环游世界 v2）全链路回归测试。
 *
 * 覆盖 docs/RV_RENTAL_BRIDGE.md §12 全部验收项：
 * 1. ready.json 缺失/过期零延迟回退内置
 * 2. 有驾照 + 支持城市完成 quote → book → settle → life-spend → diary → return 全流程
 * 3. 无驾照前置拦截 + NO_LICENSE 不回退内置
 * 4. 不支持城市（CITY_UNAVAILABLE）平滑回退内置
 * 5. 预算不足（BUDGET_TOO_LOW）拒绝且不扣款
 * 6. 同 ID 幂等 book 与重复 ride-pending 结算不重复扣费
 * 7. 超时与 STALE_REQUEST 回退内置、清理请求文件并记日志
 * 8. 跨城房车自驾成交跳过内置 600 租金与 1.5x 溢价，换乘非自驾前自动发 return 清车
 * 9. 240x 倍速下真实时钟与世界时钟严格分离
 * 10. rvRentalSource='builtin' 强制走内置
 * 11. 同一天同时有房车租赁与普通打车，日记分别渲染互不串号
 * 12. StateStore 持久化重启保留 rentalId / rentalSource / kind='rental'
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  RV_READY_FILE, RV_REQUESTS_DIR, RV_RESPONSES_DIR, RV_SCHEMA,
  readRvReady, requestRvQuote, requestRvBook, requestRvReturn, writeAtomicJson,
} from '../src/rv-bridge.ts';
import { BRIDGE_SCHEMA, PENDING_DIR, rideParagraph, settle } from '../src/bridge.ts';
import { JOURNEY_DEFAULTS } from '../src/config.ts';
import { StateStore } from '../src/state.ts';
import { JourneyWorld } from '../src/world.ts';
import { cityById } from '../src/geo/cities.ts';
import { modeById } from '../src/geo/modes.ts';

const FAST_TIMING = {
  attemptTimeoutMs: 60,
  bookExpiresMs: 90,
  bookGraceMs: 25,
  returnTimeoutMs: 60,
  pollIntervalMs: 10,
};

function makeTmpDir() {
  return mkdtempSync(join(tmpdir(), 'jr-rv-'));
}

function writeReady(dir, over = {}) {
  const now = Date.now();
  writeAtomicJson(join(dir, RV_READY_FILE), {
    schema: RV_SCHEMA,
    provider: 'coopani-world-fish-ride',
    version: '1.3.1',
    rvRental: true,
    updatedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 120_000).toISOString(),
    ...over,
  });
}

/**
 * 启动一个轻量级 mock 鱼鱼出行应答器，监听 `rv-rental/requests/*.json` 并原子写 `responses/<id>.json`。
 */
function startMockFishRide(dir, handler) {
  const reqDir = join(dir, RV_REQUESTS_DIR);
  const respDir = join(dir, RV_RESPONSES_DIR);
  mkdirSync(reqDir, { recursive: true });
  mkdirSync(respDir, { recursive: true });
  const handled = new Set();
  const seen = [];
  const timer = setInterval(() => {
    let files;
    try {
      files = readdirSync(reqDir);
    } catch {
      return;
    }
    for (const f of files) {
      if (!f.endsWith('.json') || handled.has(f)) continue;
      const full = join(reqDir, f);
      let req;
      try {
        req = JSON.parse(readFileSync(full, 'utf8'));
      } catch {
        continue;
      }
      handled.add(f);
      seen.push(req);
      const resp = handler(req);
      if (resp) {
        writeAtomicJson(join(respDir, `${req.id}.json`), resp);
      }
    }
  }, 8);
  return {
    seen,
    stop: () => clearInterval(timer),
  };
}

function makeWorld(dir, cfgOver = {}, worldNowIso = '2026-12-05T09:00:00.000Z', logs = []) {
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '北京', moneyEnabled: true, budget: 8000, ...cfgOver },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => new Date(worldNowIso),
    rvBridgeTiming: FAST_TIMING,
  });
  w.log = {
    info: (m) => logs.push({ level: 'info', m }),
    warn: (m) => logs.push({ level: 'warn', m }),
    error: (m) => logs.push({ level: 'error', m }),
    debug: () => {},
  };
  return w;
}

test('1. ready.json 缺失或过期：零延迟回退内置，不写请求文件', async () => {
  const dir = makeTmpDir();
  try {
    assert.equal(readRvReady(dir).ready, false);
    const t0 = Date.now();
    const w = makeWorld(dir);
    w.st = { ...w.st, phase: 'staying', hereId: 'losangeles', car: null };
    const r = await w.rentCar(3, false, 'camper');
    const elapsed = Date.now() - t0;
    assert.equal(r.isError, undefined, r.text);
    assert.ok(elapsed < 400, `未就绪应零延迟回退，实际耗时 ${elapsed}ms`);
    assert.equal(w.st.car?.camper, true);
    assert.equal(w.st.car?.rentalSource, 'builtin');
    assert.equal(w.st.spent, 680 * 3);

    // 过期心跳同样零延迟判定不可用
    writeReady(dir, {
      updatedAt: new Date(Date.now() - 300_000).toISOString(),
      expiresAt: new Date(Date.now() - 10_000).toISOString(),
    });
    assert.equal(readRvReady(dir).ready, false);
    assert.equal(readRvReady(dir).reason, 'expired');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2. 完整链路：quote → book → 不重复扣内置 → ride-pending 入账同步 life-spend → 独立日记 → return 清车', async () => {
  const dir = makeTmpDir();
  writeReady(dir);
  // 模拟安装模拟鱼生，验证 payFromLife=true 时同步递 life-spend 条子
  writeFileSync(join(dir, 'life-state.json'), JSON.stringify({ cash: 10000 }), 'utf8');
  writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
    schema: 2,
    updatedAt: new Date().toISOString(),
    certs: ['驾照'],
  }), 'utf8');

  const mock = startMockFishRide(dir, (req) => {
    if (req.action === 'quote') {
      return {
        schema: 1,
        id: req.id,
        action: 'quote',
        ok: true,
        data: {
          quoteId: 'rv-quote-la-001',
          vehicle: '房车',
          vehicleId: 'rv-camper',
          dailyRate: 680,
          days: req.days,
          total: 680 * req.days,
          currency: 'CNY',
          deposit: 1000,
          pickupAt: req.pickupAt,
          returnAt: req.returnAt,
        },
      };
    }
    if (req.action === 'book') {
      // 鱼鱼出行按 v2 契约写入唯一一笔 ride-pending（kind: 'rental'）
      writeAtomicJson(join(dir, PENDING_DIR, 'rv-rental-la-001.json'), {
        schema: BRIDGE_SCHEMA,
        id: 'rv-rental-la-001',
        at: req.pickupAt,
        cityId: req.cityId,
        fare: 680 * req.days,
        kind: 'rental',
        note: `在${req.cityName}通过鱼鱼出行租了一辆房车，租期 ${req.days} 天，租金 ${680 * req.days} 元。`,
      });
      return {
        schema: 1,
        id: req.id,
        action: 'book',
        ok: true,
        data: {
          rentalId: 'rv-rental-la-001',
          quoteId: req.quoteId,
          vehicle: '房车',
          vehicleId: 'rv-camper',
          plate: 'CA·RV-3821',
          dailyRate: 680,
          days: req.days,
          total: 680 * req.days,
          currency: 'CNY',
          status: 'active',
          pickupAt: req.pickupAt,
          returnAt: req.returnAt,
        },
      };
    }
    if (req.action === 'return') {
      return {
        schema: 1,
        id: req.id,
        action: 'return',
        ok: true,
        data: {
          rentalId: req.rentalId,
          status: 'returned',
          total: 2040,
          refund: 0,
          settledAt: new Date().toISOString(),
        },
      };
    }
    return null;
  });

  try {
    const w = makeWorld(dir, { payFromLife: true, budget: 0 });
    w.st = { ...w.st, phase: 'staying', hereId: 'losangeles', tripStartedAt: '2026-12-01T00:00:00.000Z', car: null };

    const res = await w.rentCar(3, false, 'camper');
    assert.equal(res.isError, undefined, res.text);
    assert.equal(w.st.car?.camper, true);
    assert.equal(w.st.car?.tier, 'camper');
    assert.equal(w.st.car?.rentalSource, 'fish-ride');
    assert.equal(w.st.car?.rentalId, 'rv-rental-la-001');
    assert.equal(w.st.car?.plate, 'CA·RV-3821');
    assert.equal(w.st.spent, 0, '环游世界成交后严禁调用内置 addSpent 重复扣款');

    // 请求文件读完后应由环游世界自行清理
    assert.equal(readdirSync(join(dir, RV_REQUESTS_DIR)).length, 0);

    // 结算 ride-pending：只入账一次 2040，并同步给 life-spend 递条子
    w.settleRides();
    assert.equal(w.st.spent, 2040, '旅行账应只记一次 2040');
    // 再次调用 settleRides 幂等不重复扣
    w.settleRides();
    assert.equal(w.st.spent, 2040, '重复结算严禁二次扣款');

    const spendDir = join(dir, 'life-spend');
    assert.ok(existsSync(spendDir), '开启 payFromLife 时应同步向 life-spend 递条子');
    const tickets = readdirSync(spendDir).filter((f) => f.endsWith('.json'));
    assert.equal(tickets.length, 1, 'life-spend 条子只应生成 1 张');
    const ticket = JSON.parse(readFileSync(join(spendDir, tickets[0]), 'utf8'));
    assert.equal(ticket.amount, 2040);

    // 日记渲染：独立特殊事件段，不混入「今天叫了 N 次车」
    const dateKey = w.st.rideApplied[0].dateKey;
    const para = rideParagraph(w.st.rideApplied, dateKey);
    assert.match(para, /\*\*特殊事件\*\*：在洛杉矶通过鱼鱼出行租了一辆房车，租期 3 天，租金 2040 元。/);
    assert.doesNotMatch(para, /今天叫了/);

    // 回家触发还车请求并清空 st.car
    await w.goHome(new Date('2026-12-08T09:00:00.000Z'), cityById('losangeles'), 'called');
    assert.equal(w.st.car, null, '还车后环游世界必须清掉 st.car');
    const retReq = mock.seen.find((x) => x.action === 'return');
    assert.ok(retReq, '应发出 return 请求');
    assert.equal(retReq.rentalId, 'rv-rental-la-001');
    assert.equal(retReq.returnCityId, 'losangeles');
  } finally {
    mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('3. 无驾照拦截：前置拦截 + 远端 NO_LICENSE 绝不回退内置', async () => {
  const dir = makeTmpDir();
  writeReady(dir);
  const mock = startMockFishRide(dir, (req) => ({
    schema: 1,
    id: req.id,
    action: req.action,
    ok: false,
    error: { code: 'NO_LICENSE', message: '这条鱼还没有驾照，不能租房车。' },
  }));
  try {
    // 情形 A：环游世界前置拦截（hasLicense=false）
    const w1 = makeWorld(dir, { hasLicense: false });
    w1.st = { ...w1.st, phase: 'staying', hereId: 'losangeles', car: null };
    const r1 = await w1.rentCar(3, false, 'camper');
    assert.equal(r1.isError, true);
    assert.equal(w1.st.car, null);
    assert.equal(w1.st.spent, 0);
    assert.equal(mock.seen.length, 0, '无驾照时不应发请求给鱼鱼出行');

    // 情形 B：即使环游世界以为有驾照，鱼鱼出行二次校验回 NO_LICENSE，也必须拒绝、绝不回退内置
    const w2 = makeWorld(dir, { hasLicense: true });
    w2.st = { ...w2.st, phase: 'staying', hereId: 'losangeles', car: null };
    const r2 = await w2.rentCar(3, false, 'camper');
    assert.equal(r2.isError, true);
    assert.match(r2.text, /没有驾照/);
    assert.equal(w2.st.car, null);
    assert.equal(w2.st.spent, 0);
  } finally {
    mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('4. 不支持房车的城市与预算不足：分别回退内置与拒绝下单', async () => {
  const dir = makeTmpDir();
  writeReady(dir);
  const mock = startMockFishRide(dir, (req) => ({
    schema: 1,
    id: req.id,
    action: req.action,
    ok: false,
    error: { code: 'BUDGET_TOO_LOW', message: '预算不够租房车。' },
  }));
  try {
    // 兰州不在 23 城支持名单 → 立即回退内置
    const w1 = makeWorld(dir, { budget: 5000 });
    w1.st = { ...w1.st, phase: 'staying', hereId: 'lanzhou', car: null };
    const r1 = await w1.rentCar(2, false, 'camper');
    assert.equal(r1.isError, undefined, r1.text);
    assert.equal(w1.st.car?.rentalSource, 'builtin');
    assert.equal(w1.st.spent, 680 * 2);

    // 洛杉矶预算不足 → 返回 BUDGET_TOO_LOW，拒绝且不扣款
    const w2 = makeWorld(dir, { budget: 500 });
    w2.st = { ...w2.st, phase: 'staying', hereId: 'losangeles', car: null };
    const r2 = await w2.rentCar(3, false, 'camper');
    assert.equal(r2.isError, true);
    assert.match(r2.text, /预算/);
    assert.equal(w2.st.car, null);
    assert.equal(w2.st.spent, 0);
  } finally {
    mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('5. 超时与 STALE_REQUEST：回退内置、打日志且无遗留请求文件', async () => {
  const dir = makeTmpDir();
  writeReady(dir);
  const logs = [];
  try {
    // 无任何应答器 → quote 两次超时后回退内置
    const w = makeWorld(dir, { budget: 5000 }, '2026-12-05T09:00:00.000Z', logs);
    w.st = { ...w.st, phase: 'staying', hereId: 'chengdu', car: null };
    const r = await w.rentCar(2, false, 'camper');
    assert.equal(r.isError, undefined, r.text);
    assert.equal(w.st.car?.camper, true);
    assert.equal(w.st.car?.rentalSource, 'builtin');
    assert.equal(w.st.spent, 680 * 2);
    assert.ok(logs.some((x) => x.m.includes('鱼鱼出行房车租赁超时，已回退到环游世界内置租车')));
    assert.equal(readdirSync(join(dir, RV_REQUESTS_DIR)).length, 0, '超时后必须清理自己发出的请求文件');

    // 显式 STALE_REQUEST 也安全回退内置
    const mock = startMockFishRide(dir, (req) => {
      if (req.action === 'quote') {
        return {
          schema: 1, id: req.id, action: 'quote', ok: true,
          data: { quoteId: 'q1', vehicle: '房车', vehicleId: 'rv-camper', dailyRate: 680, days: 2, total: 1360, currency: 'CNY', deposit: 1000, pickupAt: req.pickupAt, returnAt: req.returnAt },
        };
      }
      return { schema: 1, id: req.id, action: 'book', ok: false, error: { code: 'STALE_REQUEST', message: '请求已过期' } };
    });
    try {
      const w2 = makeWorld(dir, { budget: 5000 }, '2026-12-05T09:00:00.000Z', logs);
      w2.st = { ...w2.st, phase: 'staying', hereId: 'chengdu', car: null };
      const r2 = await w2.rentCar(2, false, 'camper');
      assert.equal(r2.isError, undefined, r2.text);
      assert.equal(w2.st.car?.rentalSource, 'builtin');
      assert.equal(w2.st.spent, 680 * 2);
    } finally {
      mock.stop();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('6. 同 ID 幂等 book 与 240x 倍速双时钟分离', async () => {
  const dir = makeTmpDir();
  writeReady(dir);
  let bookCreates = 0;
  const bookedById = new Map();
  const mock = startMockFishRide(dir, (req) => {
    // 校验真实时钟 requestExpiresAt 必须在当前真实时间附近，绝不混入未来世界时钟
    const expDiff = Math.abs(Date.parse(req.requestExpiresAt) - Date.now());
    assert.ok(expDiff < 10_000, `requestExpiresAt 应为真实时钟，当前偏差 ${expDiff}ms`);
    if (req.action === 'book') {
      if (!bookedById.has(req.id)) {
        bookCreates += 1;
        bookedById.set(req.id, `rv-idem-${bookCreates}`);
      }
      return {
        schema: 1,
        id: req.id,
        action: 'book',
        ok: true,
        data: {
          rentalId: bookedById.get(req.id),
          vehicle: '房车',
          vehicleId: 'rv-camper',
          plate: '京·RV-1001',
          dailyRate: 650,
          days: req.days,
          total: 650 * req.days,
          currency: 'CNY',
          status: 'active',
          pickupAt: req.pickupAt,
          returnAt: req.returnAt,
        },
      };
    }
    return null;
  });

  try {
    // 世界时钟远在 2030 年（模拟 240x 倍速跑了多年），请求超时依然用真实时钟
    const pickupAt = '2030-06-01T09:00:00.000Z';
    const returnAt = '2030-06-04T09:00:00.000Z';
    const b1 = await requestRvBook(dir, {
      requestId: 'rv-fixed-id-001',
      cityId: 'beijing',
      cityName: '北京',
      returnCityId: 'xian',
      returnCityName: '西安',
      pickupAt,
      returnAt,
      days: 3,
      licenseOk: true,
      budget: 5000,
    }, FAST_TIMING);
    const b2 = await requestRvBook(dir, {
      requestId: 'rv-fixed-id-001',
      cityId: 'beijing',
      cityName: '北京',
      returnCityId: 'xian',
      returnCityName: '西安',
      pickupAt,
      returnAt,
      days: 3,
      licenseOk: true,
      budget: 5000,
    }, FAST_TIMING);
    assert.equal(b1.ok, true);
    assert.equal(b2.ok, true);
    assert.equal(b1.data.rentalId, b2.data.rentalId);
    assert.equal(bookCreates, 1, '同一 ID 重复下单只允许建 1 笔租赁');
  } finally {
    mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('7. 跨城房车自驾：跳过内置 600 与 1.5x 溢价；换乘非自驾前自动发 return 清车', async () => {
  const dirExt = makeTmpDir();
  const dirBuilt = makeTmpDir();
  writeReady(dirExt);

  const mock = startMockFishRide(dirExt, (req) => {
    if (req.action === 'quote') {
      return {
        schema: 1, id: req.id, action: 'quote', ok: true,
        data: { quoteId: 'q-road', vehicle: '房车', vehicleId: 'rv-camper', dailyRate: 700, days: req.days, total: 700 * req.days, currency: 'CNY', deposit: 1000, pickupAt: req.pickupAt, returnAt: req.returnAt },
      };
    }
    if (req.action === 'book') {
      return {
        schema: 1, id: req.id, action: 'book', ok: true,
        data: { rentalId: 'rv-road-01', quoteId: req.quoteId, vehicle: '房车', vehicleId: 'rv-camper', plate: 'CA·RV-99', dailyRate: 700, days: req.days, total: 700 * req.days, currency: 'CNY', status: 'active', pickupAt: req.pickupAt, returnAt: req.returnAt },
      };
    }
    if (req.action === 'return') {
      return {
        schema: 1, id: req.id, action: 'return', ok: true,
        data: { rentalId: req.rentalId, status: 'returned', total: 3500, refund: 0, settledAt: new Date().toISOString() },
      };
    }
    return null;
  });

  try {
    const now = new Date('2026-12-05T09:00:00.000Z');
    const la = cityById('losangeles');
    const sf = cityById('sanfrancisco');
    const ny = cityById('newyork');
    const carMode = modeById('car');
    const planeMode = modeById('plane');

    const wExt = makeWorld(dirExt, { homeCity: '北京', budget: 15000 });
    wExt.st = { ...wExt.st, phase: 'staying', hereId: 'losangeles', car: null };
    await wExt.moveOn(now, la, { to: sf, mode: carMode, modeWord: '房车自驾' });

    const wBuilt = makeWorld(dirBuilt, { homeCity: '北京', budget: 15000, rvRentalSource: 'builtin' });
    wBuilt.st = { ...wBuilt.st, phase: 'staying', hereId: 'losangeles', car: null };
    await wBuilt.moveOn(now, la, { to: sf, mode: carMode, modeWord: '房车自驾' });

    assert.equal(wExt.st.car?.rentalSource, 'fish-ride');
    assert.equal(wExt.st.car?.rentalId, 'rv-road-01');
    assert.equal(wExt.st.car?.pickupCityId, 'losangeles');
    assert.equal(wExt.st.car?.returnCityId, 'sanfrancisco');

    // 外接房车既跳过固定 600，也不收 1.5x 房车路费溢价（只收 1.0x 基础油路费）
    assert.ok(
      wBuilt.st.spent - wExt.st.spent >= 600,
      `外接房车应比内置少扣至少 600 租金（内置 ${wBuilt.st.spent}，外接 ${wExt.st.spent}）`,
    );
    assert.equal(wExt.st.leg?.seatMult, 1, '外接房车跨城腿应按 1.0x 基础油路费结算');

    // 到站后改乘飞机离开旧金山 → 自动先发 return 并清掉 st.car
    wExt.st = { ...wExt.st, phase: 'staying', hereId: 'sanfrancisco', leg: null };
    await wExt.moveOn(new Date('2026-12-07T09:00:00.000Z'), sf, { to: ny, mode: planeMode });
    assert.equal(wExt.st.car, null, '换乘非自驾离开前应归还并清空房车');
    const retReq = mock.seen.find((x) => x.action === 'return');
    assert.ok(retReq, '换乘非自驾前必须发送 return 请求');
    assert.equal(retReq.rentalId, 'rv-road-01');
    assert.equal(retReq.returnCityId, 'sanfrancisco');
  } finally {
    mock.stop();
    rmSync(dirExt, { recursive: true, force: true });
    rmSync(dirBuilt, { recursive: true, force: true });
  }
});

test('8. 配置 rvRentalSource=builtin 强制绕过鱼鱼出行 + 日记混排不串号 + StateStore 持久化', async () => {
  const dir = makeTmpDir();
  writeReady(dir);
  const mock = startMockFishRide(dir, () => {
    throw new Error('rvRentalSource=builtin 时不应收到任何请求');
  });
  try {
    const w = makeWorld(dir, { rvRentalSource: 'builtin', budget: 5000 });
    w.st = { ...w.st, phase: 'staying', hereId: 'shanghai', car: null };
    const r = await w.rentCar(2, false, 'camper');
    assert.equal(r.isError, undefined, r.text);
    assert.equal(w.st.car?.rentalSource, 'builtin');
    assert.equal(mock.seen.length, 0);

    // 混排日记：同一天一笔房车租赁 + 一笔普通打车
    const AT = '2026-12-05T09:00:00.000Z';
    const settled = settle({
      pending: [
        {
          id: 'rv-1', path: 'x/rv-1.json', mtimeMs: Date.now(), broken: false,
          value: { schema: 1, id: 'rv-1', at: AT, cityId: 'shanghai', fare: 2040, kind: 'rental', note: '在上海通过鱼鱼出行租了一辆房车，租期 3 天，租金 2040 元。' },
        },
        {
          id: 'taxi-1', path: 'x/taxi-1.json', mtimeMs: Date.now(), broken: false,
          value: { schema: 1, id: 'taxi-1', at: AT, cityId: 'shanghai', fare: 38, kind: 'normal', note: '从外滩打车去静安寺，6.2 公里。' },
        },
      ],
      applied: [],
      spent: 0,
      moneyEnabled: true,
      budget: 50000,
      tripStartedAt: '2026-12-01T00:00:00.000Z',
      worldNow: Date.parse(AT) + 60_000,
      realNow: Date.now(),
      cityExists: (id) => id === 'shanghai',
      tzOf: () => 'Asia/Shanghai',
    });
    assert.equal(settled.spent, 2078);
    const para = rideParagraph(settled.applied, '2026-12-05');
    assert.match(para, /\*\*特殊事件\*\*：在上海通过鱼鱼出行租了一辆房车，租期 3 天，租金 2040 元。/);
    assert.match(para, /（今天叫了 1 次车：从外滩打车去静安寺，6\.2 公里。车费 38 块。）/);

    // StateStore 落盘与重载保留全部新增字段
    const store = new StateStore(dir);
    w.st = {
      ...w.st,
      car: {
        fuel: 'oil', days: 3, km: 42, tier: 'camper', camper: true,
        rentalId: 'rv-persist-9', rentalSource: 'fish-ride', plate: '沪·RV-888',
        dailyRate: 680, rentalTotal: 2040, pickupCityId: 'shanghai', returnCityId: 'hangzhou',
      },
      rideApplied: settled.applied,
    };
    store.save(w.st);
    const loaded = store.load('beijing').state;
    assert.equal(loaded.car?.tier, 'camper');
    assert.equal(loaded.car?.rentalId, 'rv-persist-9');
    assert.equal(loaded.car?.rentalSource, 'fish-ride');
    assert.equal(loaded.car?.plate, '沪·RV-888');
    assert.equal(loaded.car?.pickupCityId, 'shanghai');
    assert.equal(loaded.car?.returnCityId, 'hangzhou');
    assert.equal(loaded.rideApplied.find((x) => x.id === 'rv-1')?.kind, 'rental');
  } finally {
    mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
