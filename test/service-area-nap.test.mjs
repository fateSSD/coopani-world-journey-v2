/**
 * 单 26 Journey 侧：长途在途（服务区）调 `journey_rest` 小憩一会。
 *
 * 判据（策划单 `journey-life-service-area-nap.md`）：
 *  - traveling + leg 为 bus / car / motorcycle，life 空闲醒着 → 不 isError，
 *    life-spend 出现 1 张 `{ amount: 0, act: 'nap', note: '服务区小憩' }`（无 vitalsDelta）；
 *    同一 leg 再调不新增；回执说明已小憩一会（60 分钟）。
 *  - life 正忙（activity 读条，含 chat/rest 等非占用活动）或在睡 → isError，
 *    说明在忙/在睡与剩余 N 分钟，不发票。
 *  - walk / bike / scooter 等 → isError，不发票。
 *  - 既有 staying 的 restNow 断言由 `rest.test.mjs` 继续守住。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');

const NOW = new Date('2026-11-09T05:00:00Z'); // 重庆/兰州当地 13:00

function tickets(dir) {
  const d = join(dir, 'life-spend');
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .filter((n) => n.endsWith('.json'))
    .map((n) => JSON.parse(readFileSync(join(d, n), 'utf8')));
}

function makeWorld({ modeId = 'bus', legId = 'leg-1', schedule, withLife = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'jr-road-nap-'));
  if (withLife) writeFileSync(join(dir, 'life-state.json'), '{}', 'utf8');
  if (schedule !== undefined) {
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify(schedule), 'utf8');
  }
  const w = new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州' },
    dataDir: dir,
    botName: '大肥鱼',
    now: () => NOW,
  });
  const leg = {
    id: legId,
    fromId: 'lanzhou',
    toId: 'xian',
    modeId,
    km: 620,
    durationWorldHours: 12,
    departedAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
    arriveAt: new Date(NOW.getTime() + 5 * 3_600_000).toISOString(),
    speed: 1,
    viaIds: [],
    createdAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
  };
  w.st = { ...w.st, phase: 'traveling', hereId: 'lanzhou', homeId: 'lanzhou', leg };
  return { w, dir };
}

function idleSchedule(extra = {}) {
  return { schema: 2, updatedAt: NOW.toISOString(), ...extra };
}

for (const modeId of ['bus', 'car', 'motorcycle']) {
  test(`traveling + ${modeId} + life 空闲醒着：递 1 张 nap 票、无 vitalsDelta、同 leg 不重复`, async () => {
    const { w, dir } = makeWorld({
      modeId,
      schedule: idleSchedule({ vitals: { energy: 55, food: 70, clean: 60 } }),
    });
    try {
      const r = await w.restNow('服务区歇会');
      assert.equal(r.isError, undefined, `不该被拒：${r.text}`);
      assert.match(r.text, /小憩/, `回执要说明小憩：${r.text}`);
      assert.match(r.text, /60 分钟/, `回执要说明 60 分钟：${r.text}`);

      const all = tickets(dir);
      assert.equal(all.length, 1, `应只递 1 张票：${JSON.stringify(all)}`);
      const t = all[0];
      assert.equal(t.amount, 0, 'nap 票不扣钱');
      assert.equal(t.act, 'nap', 'act 应为 nap');
      assert.equal(t.note, '服务区小憩');
      assert.equal('vitalsDelta' in t, false, 'nap 票不得携带 vitalsDelta');
      assert.equal('moodlet' in t, false, 'nap 票不携带 moodlet');
      assert.equal(w.st.phase, 'traveling', '不该改动行程阶段');

      // 同一 leg 再调：不新增票据
      const r2 = await w.restNow('再歇会');
      assert.equal(tickets(dir).length, 1, `同一 leg 不得重复发票：${JSON.stringify(tickets(dir))}`);
      assert.match(r2.text, /已经.*歇/, `重复调用应说明已歇过：${r2.text}`);

      // 换一段 leg：可以再发一张
      w.st = { ...w.st, leg: { ...w.st.leg, id: `${modeId}-leg-2` } };
      const r3 = await w.restNow('下一站服务区');
      assert.equal(r3.isError, undefined, `新 leg 不该被拒：${r3.text}`);
      assert.equal(tickets(dir).length, 2, '不同 leg 各自可小憩一次');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('traveling + bus + life 正忙（吃饭/聊天读条）：isError 说明剩余分钟且 0 票', async () => {
  for (const act of [
    { id: 'eat', label: '吃饭', occupiesPlace: true },
    { id: 'chat', label: '聊天', occupiesPlace: false },
    { id: 'rest', label: '歇会儿', occupiesPlace: false },
  ]) {
    const until = new Date(NOW.getTime() + 20 * 60_000).toISOString();
    const { w, dir } = makeWorld({
      schedule: idleSchedule({ activity: { ...act, until } }),
    });
    try {
      const r = await w.restNow('服务区歇会');
      assert.equal(r.isError, true, `${act.id} 读条中应拒绝：${r.text}`);
      assert.match(r.text, /忙/, `拒绝文案应说明在忙：${r.text}`);
      assert.match(r.text, new RegExp(act.label), `拒绝文案应带活动名：${r.text}`);
      assert.match(r.text, /20 分钟/, `拒绝文案应带剩余分钟：${r.text}`);
      assert.equal(tickets(dir).length, 0, `${act.id} 读条中不得发票`);
      assert.equal((w.st.lifeEffectLedger?.sentKeys ?? []).length, 0, '被拒不得占去重键');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('traveling + car + life 正在睡：isError 说明剩余分钟且 0 票', async () => {
  const asleepUntil = new Date(NOW.getTime() + 45 * 60_000).toISOString();
  const { w, dir } = makeWorld({
    modeId: 'car',
    schedule: idleSchedule({ asleepUntil, vitals: { energy: 40 } }),
  });
  try {
    const r = await w.restNow('服务区歇会');
    assert.equal(r.isError, true, `睡眠中应拒绝：${r.text}`);
    assert.match(r.text, /睡/, `拒绝文案应说明在睡：${r.text}`);
    assert.match(r.text, /45 分钟/, `拒绝文案应带剩余分钟：${r.text}`);
    assert.equal(tickets(dir).length, 0, '在睡不得发票');
    assert.equal((w.st.lifeEffectLedger?.sentKeys ?? []).length, 0, '被拒不得占去重键');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('traveling + walk/bike/scooter/train：isError 且 0 票', async () => {
  for (const modeId of ['walk', 'bike', 'scooter', 'train', 'plane', 'ship']) {
    const { w, dir } = makeWorld({ modeId, schedule: idleSchedule({}) });
    try {
      const r = await w.restNow('服务区歇会');
      assert.equal(r.isError, true, `${modeId} 应拒绝：${r.text}`);
      assert.match(r.text, /路上|不在城里/, `拒绝文案应说明路上歇不了：${r.text}`);
      assert.equal(tickets(dir).length, 0, `${modeId} 不得发票`);
      assert.equal((w.st.lifeEffectLedger?.sentKeys ?? []).length, 0, `${modeId} 被拒不得占去重键`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('未装 life（无 life-state.json）：不报错也不建 life-spend 目录、不占去重键', async () => {
  const { w, dir } = makeWorld({ withLife: false, schedule: idleSchedule({}) });
  try {
    const r = await w.restNow('服务区歇会');
    assert.equal(r.isError, undefined, `没装 life 仍可叙事休息：${r.text}`);
    assert.match(r.text, /模拟鱼生/, `应如实说明没装 life：${r.text}`);
    assert.equal(existsSync(join(dir, 'life-spend')), false, '不得建 life-spend 目录');
    assert.equal((w.st.lifeEffectLedger?.sentKeys ?? []).length, 0, '没递出去不该占去重键');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
