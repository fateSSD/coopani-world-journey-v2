/**
 * 改今天任意一格（2026-11-10，用户「清风乱域」的补丁）。
 *
 * ## 补丁原话
 *
 * 「我让我的 DSH 鱼改了一下。我自己用的是可以改作息改吃什么和景点。」
 *
 * `journey_plan_change` 只管景点。可「中午别吃面了」「别七点起了」这些话
 * 同样落不了地 —— 一个毛病：说出口的事在世界里没有对应的动作。
 *
 * ## 这条测试守六件事
 *
 * 1. **说类型词也认得** —— 用户说「午饭」，它不该逼模型去猜 12:30 还是 12:00；
 * 2. **钟点不精确也认** —— 表上排 18:30，用户说「19:00 吃晚饭」不该撞墙；
 * 3. **不说回头话** —— 已经过去的格子不动；
 * 4. **找不着要给替代** —— 只报错不给剩余时刻，她只能干瞪眼；
 *    **表上真没有、而那个时刻还没到，就新增一格**（2026-11-13）——
 *    日程从 07:00 起排，凌晨那几小时原本无格可改；
 * 5. **住处那格不许自由文本** —— 晚上能干什么由这家店真有的设施定，
 *    另有一条 `journey_hotel_night` 管着，从这儿改会说出这家店没有的东西；
 * 6. **老状态文件照读** —— 没有 `kind` 的补丁仍然只改活动格，行为一个字不变。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const { JourneyWorld } = await import('../src/world.ts');
const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
const { photoTitle } = await import('../src/photo.ts');
const { photoMethods } = await import('../src/world-photo.ts');

/** 成都当地 11:00 —— 早饭过去了，午饭还没到。 */
const NOON = new Date('2026-11-09T03:00:00Z');
/** 成都当地 23:30 —— 今天该吃的都吃完了。 */
const LATE = new Date('2026-11-09T15:30:00Z');

function world(t = NOON) {
  return new JourneyWorld({
    cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', spotSchedulingMode: 'auto' },
    dataDir: mkdtempSync(join(tmpdir(), 'jr-setslot-')),
    botName: '大肥鱼',
    now: () => t,
  });
}

/** 安排成「已经在成都待着」，并排好今天的表。 */
async function settled(t = NOON) {
  const w = world(t);
  w.st = {
    ...w.st,
    phase: 'staying',
    hereId: 'chengdu',
    currentCityId: 'chengdu',
    arrivedAt: '2026-11-08T02:00:00Z',
    days: 3,
    tripStartedAt: '2026-11-01T02:00:00Z',
  };
  await w.rebuildPlan(t, 'full', 0);
  return w;
}

/** 小数小时 → `21:30`。跟工具回执同一个格式 —— 回执给什么，就得能读回什么。 */
const clock = (h) => {
  const whole = Math.floor(h);
  return `${String(whole).padStart(2, '0')}:${String(Math.round((h - whole) * 60)).padStart(2, '0')}`;
};

const beats = (w) => w.plan?.beats ?? [];
const ofKind = (w, k) => beats(w).filter((b) => b.kind === k);

test('说「午饭」就改午饭 —— 不用让模型猜 12:30 还是 12:00', async () => {
  const w = await settled();
  const lunch = ofKind(w, 'lunch')[0];
  assert.ok(lunch, '构造有问题：今天没有午饭格');

  const r = w.setSlot('午饭', '午饭，老火锅，鸳鸯锅');
  assert.equal(r.isError, undefined, `改失败：${r.text}`);
  assert.equal(ofKind(w, 'lunch')[0].what, '午饭，老火锅，鸳鸯锅');
});

test('钟点不精确也认：19:00 对得上 18:30 / 19:30 那顿晚饭', async () => {
  const w = await settled();
  const dinner = ofKind(w, 'dinner')[0];
  assert.ok(dinner, '构造有问题：今天没有晚饭格');

  const r = w.setSlot('19:00', '晚饭，火锅');
  assert.equal(r.isError, undefined, `就近匹配没兜住：${r.text}`);
  assert.equal(ofKind(w, 'dinner')[0].what, '晚饭，火锅');
});

test('不说回头话：23:30 的时候改午饭，拒', async () => {
  const w = await settled(LATE);
  const r = w.setSlot('午饭', '午饭，火锅');
  assert.equal(r.isError, true, '都半夜了还能改今天的午饭');
  assert.match(r.text, /过去/, r.text);
});

test('找不着格子要给替代：列出今天剩下的', async () => {
  const w = await settled();
  const r = w.setSlot('3:00', '凌晨三点起来看星星');
  assert.equal(r.isError, true, '凌晨 3 点居然有格子可改');
  assert.match(r.text, /今天剩下的/, `没给替代：${r.text}`);
});

/*
 * 新增一格（2026-11-13，mrlin97 在 Discussion #586 报的）。
 *
 * 原话：「`journey_set_slot` 只能改**已经存在的**格子」——他当地 01:06 想安排
 * 凌晨那一段，表上最早一格是 07:00 起床，`time="1:30"` 只能回「附近没有可改的格子」。
 * 日程表本身没排凌晨，这条路从一开始就是死的。
 *
 * 守两件事：① 未来且表上空的时刻能落成新的一格；
 * ② **重算之后还在** —— 贴一次就丢，等于「改了骗你」。
 */
test('表上空的时段能新增一格，重排之后还在', async () => {
  const w = await settled();
  assert.equal(ofKind(w, 'beat').length, 0, '构造有问题：今天本来就有 beat 格');

  // 成都当地 11:00；11:30 与最近的两格（09:30 / 12:30）都差一小时以上。
  const r = w.setSlot('11:30', '在城墙根下坐一会儿');
  assert.equal(r.isError, undefined, `新增失败：${r.text}`);

  const added = ofKind(w, 'beat').filter((b) => b.at === 11.5);
  assert.equal(added.length, 1, `新增的格没进日程：${JSON.stringify(ofKind(w, 'beat'))}`);
  assert.match(added[0].what, /城墙根下/, added[0].what);

  await w.rebuildPlan(NOON, 'full', 0);
  assert.equal(ofKind(w, 'beat').filter((b) => b.at === 11.5).length, 1, '重排之后新增的格丢了');
});

test('住处那格不许从这儿改 —— 晚上能干什么由这家店真有的设施定', async () => {
  const w = await settled();
  const hotel = ofKind(w, 'hotel')[0];
  assert.ok(hotel, '构造有问题：今天没有住处格');

  const r = w.setSlot(clock(hotel.at), '在泳池游了二十分钟');
  assert.equal(r.isError, true, '住处的格子被自由文本改了');
  assert.match(r.text, /journey_hotel_night/, r.text);
});

test('景点那格也不许从这儿改 —— 不然「坐公交去X」和「在家躺着」会同时挂在那儿', async () => {
  const w = await settled();
  const act = ofKind(w, 'activity').find((b) => b.at > 11);
  assert.ok(act, '构造有问题：11 点后没有活动格');

  const r = w.setSlot(clock(act.at), '下午，在家躺着');
  assert.equal(r.isError, true, '景点格被自由文本改了');
  assert.match(r.text, /journey_plan_change/, r.text);
  /* 关键：通勤那格还在说去哪儿 —— 两行对不上，所以这条路从一开始就不该通。 */
  assert.equal(ofKind(w, 'activity').find((b) => b.at === act.at).what, act.what, '原内容被动了');
});

test('改完重算还在 —— 不然她等于骗人', async () => {
  const w = await settled();
  await w.setSlot('午饭', '午饭，老火锅，鸳鸯锅');
  assert.equal(ofKind(w, 'lunch')[0].what, '午饭，老火锅，鸳鸯锅', '第一次就没改上');

  /* 刷新面板、钱紧、换酒店都会走这条重算。 */
  await w.rebuildPlan(NOON, 'full', 0);
  assert.equal(ofKind(w, 'lunch')[0].what, '午饭，老火锅，鸳鸯锅', '重算之后改动没了');
});

test('老状态文件照读：没有 kind 的补丁仍然只改活动格', async () => {
  const w = await settled();
  const act = ofKind(w, 'activity').find((b) => b.at > 11);
  assert.ok(act, '构造有问题：11 点后没有活动格');

  /* 1.0.9 之前写进去的补丁就是这个形状 —— 没有 kind 字段。 */
  w.st = {
    ...w.st,
    planPatches: [{
      dateKey: w.plan.dateKey,
      cityId: 'chengdu',
      at: act.at,
      what: '下午，在家躺着',
      spot: '',
    }],
  };
  w.plan = w.applyPlanPatches(w.plan, 'chengdu', w.plan.dateKey);

  assert.equal(ofKind(w, 'activity').find((b) => b.at === act.at)?.what, '下午，在家躺着', '老补丁没生效');
  /* 关键：不能顺带改到同一时刻的别的格 —— 这就是 kind 缺省当 activity 的原因。 */
  const sameAt = beats(w).filter((b) => b.at === act.at && b.kind !== 'activity');
  for (const b of sameAt) assert.ok(!b.what.includes('在家躺着'), `${b.kind} 那格被误伤了`);
});

test('在路上：没有日程可改', async () => {
  const w = world();
  w.st = { ...w.st, phase: 'traveling' };
  const r = w.setSlot('午饭', '午饭，火锅');
  assert.equal(r.isError, true);
  assert.match(r.text, /不在城里/, r.text);
});

/*
 * 2026-11-10 长跑抓到的：`commute` 的 at 是「活动时刻 - 路上分钟/60」，
 * 「走着去」这类 `ride.min` 可以是 0 —— 于是它和活动格**同一时刻**。
 * 按钟点找格从数组头开始找，先撞上通勤格，把「走着去武侯祠」改成了用户那句话，
 * 景点那格一动没动，两行还自相矛盾。
 */
test('通勤格和活动格撞在同一时刻时，不许拿通勤格开刀', async () => {
  const w = await settled();
  const act = ofKind(w, 'activity').find((b) => b.at > 11);
  assert.ok(act, '构造有问题：11 点后没有活动格');

  // 把活动格插在通勤格前面 —— 复刻「同 at」那个现场
  const fakeCommute = { at: act.at, kind: 'commute', what: '走着去某处' };
  w.plan = {
    ...w.plan,
    beats: [fakeCommute, ...beats(w)].sort((a, b) => a.at - b.at),
  };

  const r = w.setSlot(clock(act.at), '下午，在家躺着');
  assert.equal(r.isError, true, '同一时刻撞了两格却照改不误');
  assert.match(r.text, /journey_plan_change/, r.text);
  const after = beats(w).find((b) => b.kind === 'commute' && b.at === act.at);
  assert.equal(after?.what, '走着去某处', '通勤格被改成了用户那句话');
});

test('补丁只留今天 —— 昨天的补丁不会再被读到，留着只是撑大存档', async () => {
  const w = await settled();
  const today = w.plan.dateKey;

  w.st = {
    ...w.st,
    planPatches: [
      { dateKey: '2026-11-01', cityId: 'chengdu', at: 12.5, what: '昨天，火锅', spot: '', kind: 'lunch' },
      { dateKey: '2026-11-05', cityId: 'chengdu', at: 7.5, what: '前天，包子', spot: '', kind: 'breakfast' },
    ],
  };

  await w.setSlot('午饭', '午饭，老火锅');
  const left = w.st.planPatches.map((x) => x.dateKey);
  assert.ok(left.every((d) => d === today), `旧日期的补丁没清掉：${left.join(',')}`);
  assert.equal(left.length, 1, `今天的补丁应该只有一条，实际 ${left.length} 条`);
});

/* ---------------- 2026-11-17：Donahue 第二批反馈（日程编辑） ---------------- */

test('差半小时不算命中：说 6:30 就真的加一格 6:30，不许悄悄改成 07:00', async () => {
  /*
   * 复现原话：表上是「07:00 起床 / 07:30 早饭 / 09:15 去拙政园」，
   * 用户要的是「六点半出门」。旧容差 0.5h 把 6:30 算进 07:00 那一格，
   * 于是她改了起床格，用户看到「七点起床、内容里又写六点半」——「前后重复」。
   *
   * 现在的行为：一刻钟容差兜不住半小时，走 `add`，**真的多出一格 6:30**。
   */
  const w = await settled();
  /* 表上 14:30「下午」，说 15:00 —— 差半小时，不该被算成同一格。 */
  const afternoon = beats(w).find((b) => Math.abs(b.at - 14.5) < 0.02);
  assert.ok(afternoon, `构造有问题：没有 14:30 那格（${beats(w).map((b) => clock(b.at)).join(',')}）`);
  const before = afternoon.what;

  const r = w.setSlot('15:00', '去趟邮局，寄明信片');
  assert.equal(r.isError, undefined, `15:00 应该能加一格：${r.text}`);
  const added = beats(w).find((b) => Math.abs(b.at - 15) < 0.02);
  assert.ok(added, `表上没有 15:00 那格：${beats(w).map((b) => clock(b.at)).join(',')}`);
  assert.equal(added.what, '去趟邮局，寄明信片');
  assert.equal(beats(w).find((b) => Math.abs(b.at - 14.5) < 0.02)?.what, before, '14:30 那格被动了');
});

test('同点撞上通勤格和景点格时，非出行语义不改通勤格，明确出行语义放行改写通勤方式', async () => {
  const w = await settled();
  /* 挑一个还没到点的景点格 —— 已经过去的不让改（「说出去的话不改口」）。 */
  const nowH = new Date('2026-11-09T03:00:00Z').getUTCHours() + 8;
  const act = ofKind(w, 'activity').find((b) => b.at > nowH);
  assert.ok(act, `构造有问题：今天没有还没到的景点格（${beats(w).map((b) => clock(b.at)).join(',')}）`);
  /* 造一格和景点同一时刻的通勤（「走着去」的分钟数可以是 0，见 findSlotBeat 的注释）。 */
  w.plan = {
    ...w.plan,
    beats: [{ at: act.at, kind: 'commute', what: '扫了辆电瓶车去那儿' }, ...beats(w)]
      .sort((a, b) => a.at - b.at),
  };

  // 非出行语义仍拒绝并报两处工具
  const rReject = w.setSlot(clock(act.at), '家里歇着');
  assert.equal(rReject.isError, true);
  assert.match(rReject.text, /journey_spot_ride/);
  assert.match(rReject.text, /扫了辆电瓶车/);

  // 明确改出行方式（如包车极氪009）放行并持久到 planPatches
  const rOk = w.setSlot(clock(act.at), '坐包车极氪009去那儿');
  assert.equal(rOk.isError, undefined, rOk.text);
  assert.equal(beats(w).find((b) => b.kind === 'commute' && b.at === act.at)?.what, '坐包车极氪009去那儿');
});

test('同一格改第二遍，回执要说清是替换', async () => {
  const w = await settled();
  /* 用午饭 —— 早饭在 11:00 已经过去了，改不了（「说出去的话不改口」）。 */
  const br = ofKind(w, 'lunch')[0];
  assert.ok(br, '构造有问题：今天没有午饭格');

  /* 用短内容 —— 回执里的引用会被 `slotBrief` 截短，拿长句断会误判成「没说」。 */
  await w.setSlot(clock(br.at), '豆浆');
  const second = w.setSlot(clock(br.at), '稀饭');
  assert.equal(second.isError, undefined, second.text);
  assert.match(second.text, /替换/, `覆盖了却说成新增：${second.text}`);
  assert.match(second.text, /豆浆/, '没说替换掉的是哪一版');
});

test('内容里带的钟点和格子对不上，要提醒', async () => {
  const w = await settled();
  const br = ofKind(w, 'lunch')[0];
  const r = w.setSlot(clock(br.at), '六点半起来收拾');
  assert.equal(r.isError, undefined, r.text);
  assert.match(r.text, /格子在/, `钟点冲突没提醒：${r.text}`);
});

test('「19:00 吃晚饭」仍然改到晚饭那格 —— 她说的那件事比分钟重要', async () => {
  /*
   * 容差收窄之后不能把这条一起弄丢：人不会精确记住晚饭排的是 18:30。
   * 判据靠 `what` 里的类型词（`parseSlotKind`），不靠分钟差。
   */
  const w = await settled();
  const dinner = ofKind(w, 'dinner')[0];
  assert.ok(dinner, '构造有问题：今天没有晚饭格');
  const r = w.setSlot('19:00', '晚饭，火锅');
  assert.equal(r.isError, undefined, r.text);
  assert.equal(ofKind(w, 'dinner')[0].what, '晚饭，火锅');
  assert.ok(!beats(w).some((b) => Math.abs(b.at - 19) < 0.02), '同时又加了一格 19:00，等于两顿晚饭');
});

test('日程改动同步地点与通勤格，生图支持 coo 自拟 title 并消除酒店房间的街/午饭与海上错题', async () => {
  const w = await settled();
  // 1) 修改午饭传本城真景点 spot 命中 matchSpot 同步 whereNowAt；传不存在地名拦截并不落假 spot
  const lunch = ofKind(w, 'lunch')[0];
  assert.ok(lunch);
  const realSpot = w.cityOrNull(w.st.hereId)?.slots?.[0];
  assert.ok(realSpot);
  const res = w.setSlot('午饭', `午饭，去${realSpot}附近吃碗面`, realSpot);
  assert.equal(res.isError, undefined, res.text);
  const afterLunchPos = photoMethods.whereNowAt.call(w, lunch.at + 0.1);
  assert.equal(afterLunchPos.kind, 'spot');
  assert.equal(afterLunchPos.spot, realSpot);

  const fakeSpotRes = w.setSlot('午饭', '午饭，出去转转吃碗面', '火星不存在景点餐厅');
  assert.equal(fakeSpotRes.isError, undefined, fakeSpotRes.text);
  assert.match(fakeSpotRes.text, /已按城里某处记/);
  assert.equal(beats(w).find((b) => b.kind === 'lunch')?.spot, '');
  const afterFakePos = photoMethods.whereNowAt.call(w, lunch.at + 0.1);
  assert.equal(afterFakePos.kind, 'spot');
  assert.equal(afterFakePos.spot || '', '');

  // 2) 未传 spot 的外出/午饭格也不得再回退到 07:30 wake 的酒店房间
  const r2 = w.setSlot('晚饭', '晚饭，去夜市吃点热的');
  assert.equal(r2.isError, undefined, r2.text);
  const eveningPos = photoMethods.whereNowAt.call(w, ofKind(w, 'dinner')[0].at + 0.1);
  assert.equal(eveningPos.kind, 'spot');

  // 3) photoTitle 复用 spotProfile 识别各类房型：绝不产出「酒店房间/大床房/海景阳台房的街」与白昼「…的午饭」
  assert.equal(photoTitle('新加坡', '酒店房间', 14, 'ground', 'street'), '新加坡的街');
  assert.equal(photoTitle('新加坡', '酒店房间', 12, 'ground', 'food'), '新加坡的午饭');
  assert.equal(photoTitle('三亚', '海景阳台房', 14, 'ground', 'street'), '三亚的街');
  assert.equal(photoTitle('厦门', '大床房', 12, 'ground', 'food'), '厦门的午饭');
  assert.equal(photoTitle('新加坡', '竹脚中心', 12, 'ground', 'food'), '竹脚中心的午饭');

  // 4) 共享素材库读取服饰单品自由拼搭（slot）
  const libRoot = join(w.opts.dataDir, 'image-library');
  mkdirSync(join(libRoot, 'outfits', 'o-top'), { recursive: true });
  mkdirSync(join(libRoot, 'outfits', 'o-bot'), { recursive: true });
  mkdirSync(join(libRoot, 'outfits', 'o-scarf'), { recursive: true });
  writeFileSync(join(libRoot, 'outfits', 'o-top', 'entry.json'), JSON.stringify({
    id: 'o-top', slot: 'top', name: '米白针织衫', appearance: '软糯米白绞花针织衫', images: [],
  }));
  writeFileSync(join(libRoot, 'outfits', 'o-bot', 'entry.json'), JSON.stringify({
    id: 'o-bot', slot: 'bottom', name: '格纹半裙', appearance: '咖色苏格兰格纹半裙', images: [],
  }));
  writeFileSync(join(libRoot, 'outfits', 'o-scarf', 'entry.json'), JSON.stringify({
    id: 'o-scarf', slot: 'scarf', name: '红围巾', appearance: '软绵绵红色羊毛围巾', images: [],
  }));
  const hint = photoMethods.readLifeLibraryHint.call(w, 'ground', true, '', '米白针织衫配格纹半裙和红围巾', '');
  assert.match(hint, /软糯米白绞花针织衫/);
  assert.match(hint, /咖色苏格兰格纹半裙/);
  assert.match(hint, /软绵绵红色羊毛围巾/);

  // 4b) readLifeLibraryHint 读取 life-public.json outfitHint 部分命中时保留未入库单品（乐福鞋、珍珠耳钉）
  writeFileSync(join(w.opts.dataDir, 'life-public.json'), JSON.stringify({
    schema: 2,
    libraryDir: libRoot,
    activity: { outfitHint: '米白针织衫、格纹半裙、乐福鞋、珍珠耳钉' },
  }));
  const partialHint = photoMethods.readLifeLibraryHint.call(w, 'ground', true, '', '', '');
  assert.match(partialHint, /软糯米白绞花针织衫/);
  assert.match(partialHint, /咖色苏格兰格纹半裙/);
  assert.match(partialHint, /乐福鞋/);
  assert.match(partialHint, /珍珠耳钉/);

  // 5) journey_photo 声明了 title 参数且 maybePhoto 采用 authoredTitle；海上邮轮与路上街景不报陆城街景
  const tPhoto = w.tools().find((x) => x.name === 'journey_photo');
  assert.ok(tPhoto?.parameters?.properties?.title, 'journey_photo schema 需包含 title');
  const stubDir = mkdtempSync(join(tmpdir(), 'jr-title-'));
  try {
    const w3 = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', imageApi: 'http://127.0.0.1:9/v1', imageModel: 'test' },
      dataDir: stubDir,
      botName: '大肥鱼',
      now: () => NOON,
    });
    w3.cfg.imageKey = 'test-key';
    w3.photoBook = { generation: () => 0, add() {}, update() { return true; }, list() { return []; } };
    const origShoot = globalThis.fetch;
    let posted = false;
    globalThis.fetch = async () => {
      posted = true;
      return new Response(JSON.stringify({ data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    };
    try {
      const city = w3.cityOrNull('xiamen');
      w3.st = { ...w3.st, phase: 'traveling', hereId: 'xiamen', leg: { fromId: 'xiamen', toId: 'zhoushan', departAt: NOON.getTime(), arriveAt: NOON.getTime() + 3600_000, modeId: 'cruise' } };
      await w3.start?.({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => ({ ...e, blobs: [{ handle: 'log:1.png' }] }) });
      const resCustom = await photoMethods.maybePhoto.call(w3, city, 12, '2026-12-02', '', null, true, true, '邮轮', 'ground', 'street', '', '', undefined, undefined, '', undefined, '甲板海风吹拂');
      assert.equal(posted, true);
      assert.equal(resCustom.title, '甲板海风吹拂');
      const resSea = await photoMethods.maybePhoto.call(w3, city, 12, '2026-12-02', '', null, true, true, '邮轮', 'ground', 'street', '', '', undefined, undefined, '');
      assert.equal(resSea.title, '厦门一带的海上');
    } finally {
      globalThis.fetch = origShoot;
      await w3.stop?.();
    }
  } finally {
    rmSync(stubDir, { recursive: true, force: true });
  }
});

test('休息期当天未到钟点时，restUntil 与 journey_go_to 拒绝文案均展示 MM-DD HH:mm', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jr-rest-hhmm-'));
  const homeAt = '2026-11-29T10:47:52+08:00';
  const checkNow = new Date('2026-12-02T09:58:00+08:00');
  try {
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', restDays: 3 },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => checkNow,
    });
    await w.start?.({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => ({ ...e, blobs: [] }) });
    w.st = { ...w.st, phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', homeAt };
    const snap = await w.panelInvoke('now', 'snapshot', []);
    assert.equal(snap.restUntil, '12-02 10:47');
    const goRes = await w.goTo('宜昌');
    assert.equal(goRes.isError, true);
    assert.match(goRes.text, /12-02 10:47 才再动/);
    await w.stop?.();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('2.15.3 回归：内河游轮取名「江上」+ 和服/加绒卫衣不误配运动服套装 + setSlot spot 示例可命中', async () => {
  // 1) 和服、加绒卫衣不误配运动服套装，且保留「米白针织衫配格纹半裙和红围巾」正常拆分
  const dir = mkdtempSync(join(tmpdir(), 'jr-2153-'));
  try {
    const w = new JourneyWorld({
      cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', imageApi: 'http://127.0.0.1:9/v1', imageModel: 'test' },
      dataDir: dir,
      botName: '大肥鱼',
      now: () => NOON,
    });
    w.cfg.imageKey = 'test-key';
    w.photoBook = { generation: () => 0, add() {}, update() { return true; }, list() { return []; } };

    const libRoot = join(dir, 'life-library');
    mkdirSync(join(libRoot, 'outfits', 'o-sport'), { recursive: true });
    writeFileSync(join(libRoot, 'outfits', 'o-sport', 'entry.json'), JSON.stringify({
      id: 'o-sport', slot: 'set', name: '运动服套装', appearance: '深蓝运动服套装', images: [],
    }));
    writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      schema: 2,
      libraryDir: libRoot,
      activity: { outfitHint: '和服、加绒卫衣、百搭白T' },
    }));
    const hint = photoMethods.readLifeLibraryHint.call(w, 'ground', true, '', '', '');
    assert.doesNotMatch(hint, /运动服套装/);
    assert.match(hint, /和服/);
    assert.match(hint, /加绒卫衣/);
    assert.match(hint, /百搭白T/);

    // 2) 重庆内河游轮 → 「重庆一带的江上」
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({
      data: [{ b64_json: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    try {
      const cq = w.cityOrNull('chongqing');
      w.st = { ...w.st, phase: 'traveling', hereId: 'chongqing', leg: { fromId: 'chongqing', toId: 'yichang', departAt: NOON.getTime(), arriveAt: NOON.getTime() + 3600_000, modeId: 'ship' } };
      await w.start?.({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => ({ ...e, blobs: [{ handle: 'log:1.png' }] }) });
      const resRiver = await photoMethods.maybePhoto.call(w, cq, 12, '2026-12-03', '', null, true, true, '内河游轮', 'ground', 'street', '', '', undefined, undefined, '');
      assert.equal(resRiver.title, '重庆一带的江上');
    } finally {
      globalThis.fetch = origFetch;
      await w.stop?.();
    }

    // 3) journey_set_slot schema spot 示例在新加坡真实在表且可命中
    const tSlot = w.tools().find((t) => t.name === 'journey_set_slot');
    assert.match(String(tSlot?.parameters?.properties?.spot?.description), /牛车水/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
