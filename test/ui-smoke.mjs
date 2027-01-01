/**
 * 前端产物冒烟测试。
 *
 * 面板跑在浏览器里，Node 这边没法「看」。但**白屏是最差的失败方式**：
 * 用户在页面上看到的是一片空白，日志里什么都没有。
 *
 * 所以这里用一套最小 DOM 桩把 `dist/webui.js` 真的跑一遍：造节点、调 invoke、走渲染。
 * 桩只实现用到的那几个方法 —— 它不验证样式，只验证**不崩、不空、文案在**。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

/* ---------------- 最小 DOM 桩 ---------------- */

class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.className = '';
    this.textContent = '';
    this.dataset = {};
    /** 注册过的事件回调。原来这里是纯空桩，2026-11-01 要验「点了复制什么」才改成记录。 */
    this.handlers = {};
    this.style = {};
    this.hidden = false;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (n == null) continue;
      if (typeof n === 'string') this.children.push(new FakeNode('#text'));
      else this.children.push(n);
    }
  }
  appendChild(n) { this.append(n); return n; }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  setAttribute(k, v) { this[k] = v; }
  addEventListener(type, fn) {
    // 桩仍然不会自己触发；测试手动调 `node.handlers.click[0]()` 来验副作用。
    (this.handlers[type] || (this.handlers[type] = [])).push(fn);
  }
  get text() {
    if (this.children.length === 0) return this.textContent;
    return this.children.map((c) => c.text ?? '').join('');
  }
  /** 深搜第一个满足条件的节点。 */
  find(pred) {
    if (pred(this)) return this;
    for (const c of this.children) {
      const hit = c.find?.(pred);
      if (hit) return hit;
    }
    return null;
  }
  all(pred, out = []) {
    if (pred(this)) out.push(this);
    for (const c of this.children) c.all?.(pred, out);
    return out;
  }
}

function installDom() {
  const prev = globalThis.document;
  /*
   * `navigator` 在 Node 22 里是只读 getter，直接赋值会抛
   * （"Cannot set property navigator of #<Object> which has only a getter"）。
   * 所以改属性描述符，restore 时按原描述符放回去。
   */
  const prevNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  /*
   * 剪贴板桩。复制是这个功能唯一真实的副作用，得能看见它复制了什么 ——
   * 否则「点了有反应」和「点了个 air」在测试里长得一模一样。
   */
  globalThis.__copied = '';
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: { clipboard: { writeText: (v) => { globalThis.__copied = String(v); return Promise.resolve(); } } },
  });
  globalThis.document = {
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (s) => {
      const n = new FakeNode('#text');
      n.textContent = String(s);
      return n;
    },
  };
  return () => {
    globalThis.document = prev;
    if (prevNavDesc) Object.defineProperty(globalThis, 'navigator', prevNavDesc);
    else delete globalThis.navigator;
    globalThis.__copied = '';
  };
}

/* ---------------- 假的 snapshot ---------------- */

const snapshot = {
  dateKey: '2026-10-31',
  clock: '19:50',
  tzLabel: 'UTC+8',
  clockDriftMs: 0,
  weatherOutOfRange: false,
  mode: 'traveling',
  place: { id: 'lanzhou', name: '兰州', region: '甘肃', tz: 'Asia/Shanghai', lat: 36.06, lon: 103.83 },
  feeling: '干，跟家里一个味道，一下就习惯了。',
  weather: '',
  leg: {
    from: '兰州', to: '天水', mode: '火车', km: 238, hours: 2.8,
    progress: 51, left: '1 小时 23 分', eta: '21:13',
  },
  lodging: null,
  sunrise: null,
  timeline: [{ at: '21:13', what: '到天水', kind: 'arrive', past: false }],
  trip: { days: 1, visited: 0, spent: 0, budget: 2000, moneyOn: false },
  diary: { dir: '/tmp/diary', days: 0, problem: null },
  photos: [],
  home: '兰州',
  speed: 1,
  guideSeen: false,
  version: '0.5.2',
  // 默认不发反馈栏 —— 没配邮箱就等于没有这一栏，测试基线也照这个来
  feedbackEmail: '',
};

function makeCtx(root, invoke) {
  return {
    pageId: 'world:journey',
    panelId: 'now',
    language: 'zh',
    root,
    signal: { aborted: false, addEventListener() {} },
    invoke,
    invokeBinary: async () => new Blob(),
    pickPath: async () => null,
    setConfig: async () => '',
    interval: () => ({ dispose() {} }),
    timeout: () => ({ dispose() {} }),
    frame: () => ({ dispose() {} }),
    own: (d) => d,
    memo: { get: (_k, f) => f, set() {} },
    guardLeave: () => ({ dispose() {} }),
    scope: {},
    mountSlot: async () => ({ dispose() {} }),
    ui: {},
    refresh: async () => {},
  };
}

test('前端产物：能加载，且导出两个面板', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    assert.ok(bundle && typeof bundle === 'object', '没有 default 导出');
    assert.ok(bundle.panels, '没有 panels');
    assert.equal(typeof bundle.panels.now?.mount, 'function', '缺「她此刻」面板');
    assert.equal(typeof bundle.panels.album?.mount, 'function', '缺「照片」面板');
    assert.equal(typeof bundle.panels.prompts?.mount, 'function', '缺「生图提示词」面板');
  } finally { restore(); }
});

test('前端产物：生图提示词面板正常渲染且注明原作者 frost77r', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async (method) => {
      if (method === 'overview') {
        return {
          state: {
            author: 'frost77r',
            activeBackend: { protocol: 'openai', preset: 'doubao', effectiveModel: 'doubao-seedream-5-0-260128', api: 'https://ark.cn-beijing.volces.com/api/v3' },
            autoSwitchByModel: true,
            matchedProfile: { profileId: 'doubao', name: '豆包写实', inSync: true },
            fields: { imageStyle: 'film photography', imageCast: '', imageStyleCast: '' },
            effectiveStyleNote: '当前 imageCast 为空',
            draft: { exists: false },
          },
          profiles: [
            {
              profileId: 'doubao',
              name: '豆包写实',
              matchDescription: '模型=doubao-seedream-5-0-260128',
              autoMatchEnabled: true,
              isBestMatch: true,
              inSyncWithActive: true,
              updatedAt: '2026-11-27T10:00:00Z',
              fieldsSummary: { imageStyle: 'film photography', imageCast: '（空）', imageStyleCast: '（空）' },
            },
          ],
        };
      }
      if (method === 'historyList') return { total: 0, snapshots: [] };
      return {};
    });
    ctx.panelId = 'prompts';
    await bundle.panels.prompts.mount(ctx);
    const rendered = root.text;
    assert.match(rendered, /frost77r/, '必须注明原作者 frost77r');
    assert.match(rendered, /doubao-seedream-5-0-260128/);
    assert.match(rendered, /豆包写实/);
  } finally { restore(); }
});

test('前端产物：第一次打开会渲染引导，且城市和时刻都在', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    let dismissed = false;
    const ctx = makeCtx(root, async (method) => {
      if (method === 'dismissGuide') { dismissed = true; return { ...snapshot, guideSeen: true }; }
      return snapshot;
    });
    await bundle.panels.now.mount(ctx);

    const text = root.text;
    assert.match(text, /兰州/, '城市名没渲染出来');
    assert.match(text, /19:50/, '当地时刻没渲染出来');
    assert.match(text, /天水/, '目的地没渲染出来');
    assert.match(text, /第一次来/, '新手引导没出现');
    assert.match(text, /21:13/, '时间轴没渲染出来');
    // 引导必须能被点掉（桩里不触发事件，只验按钮在）
    assert.ok(root.find((n) => n.tagName === 'BUTTON'), '引导没有「知道了」按钮');
    assert.equal(dismissed, false);
  } finally { restore(); }
});

test('前端产物：看过引导之后不再出现', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({ ...snapshot, guideSeen: true }));
    await bundle.panels.now.mount(ctx);
    const guide = root.find((n) => String(n.className).includes('jr-guide'));
    assert.ok(guide, '没找到引导节点');
    assert.equal(guide.hidden, true, '看过引导还显示着');
    assert.equal(root.text.includes('第一次来'), false, '看过引导文案还在');
  } finally { restore(); }
});

test('前端产物：相册空态说得清下一步', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({ photos: [] }));
    ctx.panelId = 'album';
    await bundle.panels.album.mount(ctx);
    assert.match(root.text, /还没有照片/, '相册空态没文案');
  } finally { restore(); }
});

test('前端产物：有照片时图片指向宿主的 blob 接口', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({
      photos: [{ handle: 'log:abc123.png', title: '黄昏的麦积山', city: '天水', dateKey: '2026-10-31' }],
    }));
    ctx.panelId = 'album';
    await bundle.panels.album.mount(ctx);
    const img = root.find((n) => n.tagName === 'IMG');
    assert.ok(img, '照片没渲染成 img');
    assert.equal(img.src, '/api/blob?handle=log%3Aabc123.png', `图片地址不对：${img.src}`);
  } finally { restore(); }
});

/* ---------------- 她在家：开关 + 出发按钮 ---------------- */

const homeSnap = {
  ...snapshot,
  mode: 'home',
  leg: null,
  lodging: null,
  sunrise: null,
  timeline: [{ at: '08:00', what: '早饭', kind: 'breakfast', past: false }],
  askBeforeDepart: true,
  departMode: 'ask_user',
  departModeLabel: '出发前先问我',
  departModeOptions: [
    { value: 'pet_decide', label: '由鱼自主决定' },
    { value: 'ask_user', label: '出发前先问我' },
    { value: 'auto', label: '按天自动发车（旧模式）' },
  ],
  canDepart: true,
  restUntil: null,
  homeChanged: false,
  tripHome: '兰州',
};

test('前端产物：她在家且发车模式为「出发前先问我」，会出现中文三档选择器和出发按钮', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => homeSnap);
    await bundle.panels.now.mount(ctx);

    const sel = root.find((n) => n.tagName === 'SELECT');
    assert.ok(sel, '没有发车模式选择器');
    const opts = sel.all((n) => n.tagName === 'OPTION');
    assert.deepEqual(opts.map((o) => o.textContent), ['由鱼自主决定', '出发前先问我', '按天自动发车（旧模式）']);
    assert.equal(opts.find((o) => o.value === 'ask_user')?.selected, true, '选择器未跟随配置');
    assert.ok(root.find((n) => n.tagName === 'SUMMARY' && n.textContent === '?'), '缺「?」说明');

    const go = root.find((n) => n.tagName === 'BUTTON' && n.textContent.includes('让她出发'));
    assert.ok(go, '没有出发按钮');
    assert.equal(go.disabled, false, '在家又不休息，按钮不该锁');
  } finally { restore(); }
});

test('前端产物：发车模式为「由鱼自主决定」时不放出发按钮（她自己定）', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({
      ...homeSnap,
      askBeforeDepart: false,
      departMode: 'pet_decide',
      departModeLabel: '由鱼自主决定',
    }));
    await bundle.panels.now.mount(ctx);
    assert.ok(root.find((n) => n.tagName === 'SELECT'), '发车模式选择器应该在');
    const go = root.find((n) => n.tagName === 'BUTTON' && n.textContent.includes('让她出发'));
    assert.equal(go, null, '由鱼自主决定时还给了出发按钮');
    assert.match(root.text, /她自己定/, '没说清现在由她自己决定');
  } finally { restore(); }
});

test('前端产物：还在歇着的时候按钮锁住并说明歇到哪天', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({ ...homeSnap, canDepart: false, restUntil: '11-03' }));
    await bundle.panels.now.mount(ctx);
    const go = root.find((n) => n.tagName === 'BUTTON' && n.textContent.includes('让她出发'));
    assert.ok(go, '休息中也该显示按钮（灰着，让人知道这里是出口）');
    assert.equal(go.disabled, true, '休息中按钮没锁');
    assert.match(root.text, /11-03/, '没说清歇到哪天');
  } finally { restore(); }
});

test('前端产物：装了听歌联动时，面板上能看到她正在放什么', async () => {
  // 联动坏掉时一点动静都没有（读不到就当没在听歌），所以必须在界面上留一行，
  // 让用户能自己确认这条线通不通。
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({
      ...homeSnap,
      music: { title: '爱错', artist: '王力宏' },
    }));
    await bundle.panels.now.mount(ctx);
    assert.match(root.text, /在放/, '面板没有「在放」这一行');
    assert.match(root.text, /爱错/, '没显示歌名');
  } finally { restore(); }
});

test('前端产物：没在听歌时不该出现「在放」', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({ ...homeSnap, music: null }));
    await bundle.panels.now.mount(ctx);
    /*
     * **不能拿整页 text 判断**（2026-11-18 修）。
     *
     * 帮助文案里有「四盏灯分别是：…听歌（**在放**什么）」—— 那句是给用户解释四盏灯的，
     * 跟有没有在放歌毫无关系。整页 `includes('在放')` 会把它当成音乐芯片，
     * 这条断言从某次改了帮助文案起就一直是红的（不是产品 bug，是断言太宽）。
     *
     * 芯片的结构是两个 span：`jr-fact-k` 放 label、`jr-fact-v` 放值。按结构找才准。
     */
    const musicChip = root.find((n) => n.className === 'jr-fact-k' && n.textContent === '在放');
    /* find() 找不到时返回 null，这里用真值判断，不赌它的返回约定。 */
    assert.ok(!musicChip, '没听歌还画了「在放」这一格');
  } finally { restore(); }
});

/* ---------------- 倍速：她的钟离你多远 ---------------- */

test('前端产物：开了倍速要说清差多少，并给同步按钮', async () => {
  // 只写「24× 速度」等于让用户自己心算 —— 他要的是「差多少」。
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const drift = (2 * 24 + 3) * 3_600_000;   // 快 2 天 3 小时
    const ctx = makeCtx(root, async () => ({ ...homeSnap, clockDriftMs: drift }));
    await bundle.panels.now.mount(ctx);
    assert.match(root.text, /比你快 2 天 3 小时/, `差值没写出来：${root.text}`);
    assert.ok(root.find((n) => String(n.className).includes('jr-sync')), '没有同步按钮');
  } finally { restore(); }
});

test('前端产物：差不到一分钟，不给按钮也不提漂移', async () => {
  // 按下去什么都不会变，那叫骗人。
  // 2026-11-02 改：这一行现在默认显示时区，「和你的时间一致」只在没有时区可显示时兜底。
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({ ...homeSnap, clockDriftMs: 30_000 }));
    await bundle.panels.now.mount(ctx);
    assert.equal(
      root.find((n) => String(n.className).includes('jr-sync')), null,
      '只差半分钟还给同步按钮',
    );
    assert.doesNotMatch(root.text, /比你(快|慢)/, '差半分钟就别提跑偏了');
  } finally { restore(); }
});

test('前端产物：钟落后一天以上时说的是「慢」，不是负数', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({ ...homeSnap, clockDriftMs: -30 * 3_600_000 }));
    await bundle.panels.now.mount(ctx);
    assert.match(root.text, /比你慢 1 天 6 小时/, `落后没写对：${root.text}`);
  } finally { restore(); }
});

test('前端产物：天气超窗时写明原因，不留一栏空白', async () => {
  // 空白分不清是没网还是超窗，而这两件事的处置完全相反。
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({ ...homeSnap, weather: '', weatherOutOfRange: true }));
    await bundle.panels.now.mount(ctx);
    assert.match(root.text, /超出预报窗口/, '超窗了却什么都没说');
  } finally { restore(); }
});

/* ---------------- 反馈栏 ---------------- */

test('前端产物：反馈按钮复制的是整封信，外链只能是 https', async () => {
  /*
   * ## 为什么不能是 mailto
   *
   * 第一版就是两条 `mailto:` 链接，看着对，点下去**什么都不会发生** ——
   * 宿主的 `setWindowOpenHandler` 只对 `http(s):` 调 `shell.openExternal`，
   * 其余一律 `deny`（`resources/app/app/main.cjs`）。炉石那个扩展早踩过这个坑。
   *
   * 所以这条测试盯两件事：**按钮复制出去的内容对不对**，以及**页面上没有 mailto**。
   */
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({
      ...snapshot, guideSeen: true, feedbackEmail: 'hi@example.com', version: '0.9.9',
    }));
    await bundle.panels.now.mount(ctx);

    assert.ok(root.find((n) => String(n.className).split(' ').includes('jr-fb')), '配了邮箱却没有反馈栏');

    // 页面上所有 <a> 必须是 https —— 宿主的兜底规则只放行它
    const links = root.all((n) => n.tagName === 'A');
    assert.ok(links.length >= 1, '没有能点出去的链接');
    for (const a of links) {
      assert.ok(String(a.href).startsWith('https://'), `外链必须走 https，实际：${a.href}`);
    }

    const btns = root.all((n) => n.tagName === 'BUTTON' && String(n.className).includes('jr-fb-btn'));
    assert.equal(btns.length, 2, `该有两个按钮（报 bug / 加地点），实际 ${btns.length}`);

    // 点第一个，看复制出去的是不是一整封信
    globalThis.__copied = '';
    btns[0].handlers.click[0]();
    await new Promise((r) => setTimeout(r, 0));
    const letter = globalThis.__copied;
    assert.match(letter, /收件人：hi@example\.com/, '信里没有收件人');
    assert.match(letter, /主题：.*报个 bug/, '主题没跟着按钮走');
    assert.match(letter, /0\.9\.9/, '信里没带版本号 —— 第一轮就得回头问她装的哪版');
    assert.match(letter, /兰州/, '信里没带她当时在哪儿');

    // 第二个按钮换主题，并说清要填什么
    globalThis.__copied = '';
    btns[1].handlers.click[0]();
    await new Promise((r) => setTimeout(r, 0));
    assert.match(globalThis.__copied, /想加个地点/, '第二个按钮没换主题');
    assert.match(globalThis.__copied, /城市 \+ 地方名/, '加地点那封没写清楚要填什么');

    // 地址必须明文露出来：连 mailto 都不放行，用户手里总得有能复制的字符串
    assert.match(root.text, /hi@example\.com/, '地址没露出来，按钮之外就没辙了');
    // 群号跟邮箱并列，同样得是明文 —— 群里问一句比写一封 issue 快
    assert.match(root.text, /284525159/, '反馈栏没带 QQ 群号');
  } finally { restore(); }
});

test('前端产物：没配反馈邮箱时，那一栏整个不出现', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({ ...snapshot, guideSeen: true }));
    await bundle.panels.now.mount(ctx);
    // className 要整词比对：`jr-fb-slot` 这个空插槽也含 `jr-fb`，模糊匹配会把它当成反馈栏
    assert.equal(root.find((n) => String(n.className).split(' ').includes('jr-fb')), null,
      '没配邮箱还留着一栏 —— 点了什么都不会发生，比没有更糟');
    assert.equal(root.all((n) => n.tagName === 'A').length, 0, '没配邮箱却渲染出了邮件链接');
  } finally { restore(); }
});

test('前端产物：时钟下面显示当地时区，平时不给同步按钮', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    // 2026-11-02 Mr.Q 原话：「这个同步是不是没什么意义？换成当地的时区怎么样」
    const ctx = makeCtx(root, async () => ({ ...snapshot, guideSeen: true, tzLabel: 'UTC+9', clockDriftMs: 0 }));
    await bundle.panels.now.mount(ctx);

    assert.match(root.text, /UTC\+9/, '时区没显示出来 —— 那这一行又只剩「比你快」了');
    assert.equal(root.find((n) => String(n.className).split(' ').includes('jr-sync')), null,
      '时间没跑偏却给同步按钮，按下去什么都不会变');
  } finally { restore(); }
});

test('前端产物：她的日子跑偏一天以上，才补一句漂移并放出同步按钮', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const drift = (1 * 24 + 21) * 3_600_000;
    const ctx = makeCtx(root, async () => ({ ...snapshot, guideSeen: true, tzLabel: 'UTC+9', clockDriftMs: drift }));
    await bundle.panels.now.mount(ctx);

    assert.match(root.text, /UTC\+9/, '时区要一直在，别被漂移那句挤掉');
    assert.match(root.text, /比你快 1 天 21 小时/, '跑偏一天以上必须说清楚差多少');
    assert.ok(root.find((n) => String(n.className).split(' ').includes('jr-sync')), '这时候才该有按钮');
  } finally { restore(); }
});

test('前端产物：天气 chip 不带前导空行，也不留「天气：」前缀', async () => {
  /*
   * 2026-11-02 跑真实快照发现的：`weatherLine()` 是给事件正文用的，
   * 开头故意带一个换行当段落分隔；面板把同一坨塞进小 chip 里，
   * 原来直接 `replace(/^天气：/)` —— 开头是 `\n`，这个锚点永远匹配不到，
   * chip 里就多一个空行加一句「天气：多云…」。
   */
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({
      ...snapshot, guideSeen: true, weather: '\n天气：多云，夜里 2℃，冷。',
    }));
    await bundle.panels.now.mount(ctx);

    assert.match(root.text, /多云，夜里 2℃/, '天气本体没了');
    assert.doesNotMatch(root.text, /天气：/, '「天气：」这个前缀没摘掉，chip 里会多一层空行');
  } finally { restore(); }
});

test('前端产物：倍速不是 1 的时候，给一个「恢复正常」', async () => {
  /*
   * 2026-11-03 Mr.Q：「如果用户调倍速把宠物的时间调得过快了，得加一个把宠物时间
   * 调整回来的按钮」。
   *
   * 设置页能改，但那要先想起来自己改过、再翻到那个设置项。
   * 而且改了倍速之后「她那边比你快 20 天」会一直挂在界面上，看着像坏了。
   */
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;

    const fast = new FakeNode('div');
    const ctxFast = makeCtx(fast, async () => ({ ...snapshot, guideSeen: true, speed: 24 }));
    await bundle.panels.now.mount(ctxFast);
    const back = fast.find((n) => String(n.className).includes('jr-recall') && n.text === '恢复正常');
    assert.ok(back, '倍速 24 却没有「恢复正常」的入口');

    // 速度正常的时候不该出现 —— 那会儿按下去什么都不会变
    const slow = new FakeNode('div');
    const ctxSlow = makeCtx(slow, async () => ({ ...snapshot, guideSeen: true, speed: 1 }));
    await bundle.panels.now.mount(ctxSlow);
    const none = slow.find((n) => String(n.className).includes('jr-recall') && n.text === '恢复正常');
    assert.equal(none, null, '速度本来就是 1×，还给一个「恢复正常」');
  } finally { restore(); }
});

test('前端产物：指到同步盘之后，面板上要看得见那个路径', async () => {
  /*
   * 2026-11-03 Mr.Q：「多设备同步还是不知道怎么设置」。
   *
   * 除了设置项没讲清，还有一个更基础的原因：**填完之后界面上没有任何证据**。
   * 填了、没生效、和根本没填，看起来一模一样 —— 用户没法判断自己有没有做对。
   */
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;

    const synced = new FakeNode('div');
    const ctx1 = makeCtx(synced, async () => ({
      ...snapshot, guideSeen: true,
      diary: { shared: true, dir: 'C://Users//me//OneDrive//Coopani//journey', days: 12, problem: null },
    }));
    await bundle.panels.now.mount(ctx1);
    assert.ok(synced.text.includes('OneDrive'), '指到同步盘了，面板上却看不到路径');

    // 没填同步目录（只在本机）就不显示 —— 那是默认状态，说一句反而占地方
    const local = new FakeNode('div');
    const ctx2 = makeCtx(local, async () => ({
      ...snapshot, guideSeen: true,
      diary: { shared: false, dir: 'D://data//journey', days: 3, problem: null },
    }));
    await bundle.panels.now.mount(ctx2);
    assert.ok(!local.text.includes('D://data//journey'), '没指同步盘却把本机目录写出来了');
  } finally { restore(); }
});

test('前端产物：城市名旁边直接显示天气胶囊（无前缀、有则显示）', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async () => ({
      ...homeSnap, guideSeen: true, weather: '\n天气：多云，9~16℃',
    }));
    await bundle.panels.now.mount(ctx);
    const badge = root.find((n) => n.className === 'jr-city-weather');
    assert.ok(badge && !badge.hidden, '城市名旁边应显示天气胶囊');
    assert.equal(badge.textContent, '多云，9~16℃', '胶囊去掉天气：前缀且无空行');
  } finally { restore(); }
});

test('前端产物：碰面服务器没连上与同城没人要分开显示', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const offRoot = new FakeNode('div');
    const ctxOff = makeCtx(offRoot, async () => ({
      ...snapshot, guideSeen: true,
      social: { online: false, nearby: 0, invites: 0, pool: 0, pledge: null },
    }));
    await bundle.panels.now.mount(ctxOff);
    assert.ok(offRoot.text.includes('碰面服务器没连上'), '断连时面板应显示碰面服务器没连上');
    assert.ok(!offRoot.text.includes('这段时间没别人'), '断连时不该误显示成没人');

    const emptyRoot = new FakeNode('div');
    const ctxEmpty = makeCtx(emptyRoot, async () => ({
      ...snapshot, guideSeen: true,
      social: { online: true, nearby: 0, invites: 0, pool: 0, pledge: null },
    }));
    await bundle.panels.now.mount(ctxEmpty);
    assert.ok(emptyRoot.text.includes('这段时间没别人'), '连上了但真没人时显示这段时间没别人');

    /*
     * 第三档：这一带没人，但今天有人来过（2026-11-20）。
     *
     * 服务端一直回着 `here`，客户端原来一个字段都没接，于是「今天来过 3 只、
     * 只是这会儿不在」和「这城今天一只都没有」显示成同一句话。
     */
    const wasRoot = new FakeNode('div');
    const ctxWas = makeCtx(wasRoot, async () => ({
      ...snapshot, guideSeen: true,
      social: { online: true, nearby: 0, here: 3, invites: 0, pool: 0, pledge: null },
    }));
    await bundle.panels.now.mount(ctxWas);
    assert.ok(wasRoot.text.includes('今天来过 3 只'), `有人来过时不该说没人：${wasRoot.text.slice(0, 200)}`);
    assert.ok(!wasRoot.text.includes('这段时间没别人'), '有人来过却显示「这段时间没别人」');

    /* 优先级：此刻真有人时先说此刻，不拿「今天来过」顶替。 */
    const bothRoot = new FakeNode('div');
    const ctxBoth = makeCtx(bothRoot, async () => ({
      ...snapshot, guideSeen: true,
      social: { online: true, nearby: 2, here: 5, invites: 0, pool: 0, pledge: null },
    }));
    await bundle.panels.now.mount(ctxBoth);
    assert.ok(bothRoot.text.includes('2 个也在这一带'), '此刻有人时应当说这一带有人');
    assert.ok(!bothRoot.text.includes('今天来过'), 'nearby > 0 时不该退到「今天来过」那一档');

    /* 旧服务端不回 `here`：字段缺失要落回原来那句，不能空着或报错。 */
    const oldRoot = new FakeNode('div');
    const ctxOld = makeCtx(oldRoot, async () => ({
      ...snapshot, guideSeen: true,
      social: { online: true, nearby: 0, invites: 0, pool: 0, pledge: null },
    }));
    await bundle.panels.now.mount(ctxOld);
    assert.ok(oldRoot.text.includes('这段时间没别人'), '没有 here 字段时应当落回原来的文案');
  } finally { restore(); }
});

/* ---------------- 相册：同一天拍多张要不要都留着（2026-11-20） ---------------- */

test('前端产物：相册页有「同一天拍的都留着」开关，状态以后端为准', async () => {
  /*
   * 读者报的：一天内拍的照片会覆盖旧的。后端加了 `imageKeepAll`，
   * 前端必须有一个能摸到的开关 —— 装在设置页里等于没提供，
   * 人是在相册页发现「早上那张没了」的。
   */
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const sent = [];
    const root = new FakeNode('div');
    const ctx = makeCtx(root, async (method, args) => {
      sent.push({ method, args });
      if (method === 'list') return { photos: [], keepAll: true };
      return {};
    });
    ctx.panelId = 'album';
    await bundle.panels.album.mount(ctx);

    const box = root.find((n) => n.tagName === 'INPUT' && n.type === 'checkbox');
    assert.ok(box, '相册页没有这个开关');
    assert.equal(box.checked, true, '后端开着，前端没勾上');

    /* 点它 → 走的必须是数组参数（宿主网关硬校验），键名也得对。 */
    box.checked = false;
    await box.handlers.change[0]();
    const save = sent.find((c) => c.method === 'saveImageSettings');
    assert.ok(save, '改了开关却没有保存');
    assert.ok(Array.isArray(save.args), '宿主要求 args 是数组');
    assert.deepEqual(save.args[0], { imageKeepAll: false });
  } finally { restore(); }
});

/* ---------------- 相册：点图看大图（2026-11-21） ---------------- */

test('前端产物：点缩略图放大，× 关掉，箭头翻下一张', async () => {
  /*
   * 读者来信：「在这个界面做一个一键放大……有时候复制原图路径后打开是一堆桌面的截屏」。
   * 原来相册只有 168px 的缩略图，想看原图只能去媒体目录里翻，而那个目录混着别的截图。
   */
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const root = new FakeNode('div');
    const photos = [
      { handle: 'log:a.png', title: '黄昏的麦积山', city: '天水', dateKey: '2026-10-31', file: 'a.png' },
      { handle: 'log:b.png', title: '清晨的甘海子', city: '九寨沟', dateKey: '2026-11-01', file: 'b.png' },
    ];
    const ctx = makeCtx(root, async (method) => (method === 'list' ? { photos } : {}));
    ctx.panelId = 'album';
    await bundle.panels.album.mount(ctx);

    const box = root.find((n) => n.className === 'jr-lb');
    assert.ok(box, '没有放大层');
    assert.equal(box.hidden, true, '一进来就弹着一张图');

    const thumbs = root.all((n) => n.tagName === 'IMG' && n.className !== 'jr-lb-img');
    assert.equal(thumbs.length, 2, `缩略图数量不对：${thumbs.length}`);
    thumbs[0].handlers.click[0]();
    assert.equal(box.hidden, false, '点了没打开');
    const big = root.find((n) => n.className === 'jr-lb-img');
    assert.equal(big.src, '/api/blob?handle=log%3Aa.png', `放大层装错了图：${big.src}`);
    assert.match(root.find((n) => n.className === 'jr-lb-bar').text, /1 \/ 2/, '没有「第几张」');

    /* 翻下一张，不用退出去重点 */
    root.find((n) => n.className.includes('jr-lb-next')).handlers.click[0]();
    assert.equal(big.src, '/api/blob?handle=log%3Ab.png', '箭头没翻页');

    root.find((n) => n.className === 'jr-lb-x').handlers.click[0]();
    assert.equal(box.hidden, true, '× 关不掉');
    assert.equal(big.src, '', '关了还攥着那张原图，内存会涨');
  } finally { restore(); }
});

/* ---------------- 邀约页（2026-11-25） ---------------- */

/** 邀约页要的三份数据：plan / board / post。抽出来给两个用例共用。 */
function inviteInvoke(sent) {
  return async (method, args) => {
    sent.push({ method, args });
    if (method === 'plan') {
      return {
        here: { id: 'chengdu', name: '成都' },
        meet: null,
        dest: { id: 'lasa', name: '拉萨' },
        nameProblem: '',
        meetProblem: '',
        meetReady: true,
        legs: [{ label: '成都 → 拉萨', km: 2000, modes: ['火车', '飞机'] }],
        ok: true,
        reason: '',
      };
    }
    if (method === 'board') {
      return {
        ready: true,
        reason: '',
        here: { id: 'chengdu', name: '成都' },
        pool: 641,
        mineTaken: 2,
        list: [{
          id: 'a1b2c3d4e5f6a7b8', pet: '小雪', from: 'haerbin', fromName: '哈尔滨', to: 'lasa', toName: '拉萨',
          days: 3, note: '一起去看布达拉宫', meetName: '西安', taken: false, mode: '火车', near: false,
          ageText: '2 小时前',
        }],
        canPost: '',
      };
    }
    if (method === 'post') return { ok: true, text: '发出去了：成都 → 拉萨，在那儿一起待 2 天。' };
    return {};
  };
}

test('前端产物：邀约页有填表三格、把可用交通方式列出来、公告栏看得见别人发的约', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const sent = [];
    const root = new FakeNode('div');
    const ctx = makeCtx(root, inviteInvoke(sent));
    ctx.panelId = 'invite';
    await bundle.panels.invite.mount(ctx);
    /* mount 里那两件事是 fire-and-forget，等一轮微任务再看渲染结果。 */
    await new Promise((r) => setTimeout(r, 0));

    const inputs = root.all((n) => n.tagName === 'INPUT');
    assert.ok(inputs.length >= 3, `目的地 / 在哪汇合 / 一句话该有三个输入框，实际 ${inputs.length}`);

    /* 方式按钮来自 plan —— 写死的下拉做不到「牛津没有机场就不给飞机」。 */
    const chips = root.all((n) => String(n.className).includes('jr-inv-chip'));
    const names = chips.map((c) => c.textContent);
    assert.ok(names.includes('飞机'), `没列出可用交通方式：${names.join('/')}`);
    assert.ok(names.includes('火车'), `没列出可用交通方式：${names.join('/')}`);
    /* 天数那组也在，同样走 chips；别把「其实没渲染」当成通过。 */
    assert.ok(names.some((n) => /^2天$/.test(n)), `天数 chips 没渲染：${names.join('/')}`);

    /* 两段路的实况 */
    assert.match(root.text, /成都 → 拉萨/);
    assert.match(root.text, /2000/);

    /* 公告栏 */
    assert.match(root.text, /小雪/, '公告栏没显示别人发的约');
    assert.match(root.text, /一起去看布达拉宫/);
    assert.match(root.text, /641/, '没显示公共池条数');
    assert.match(root.text, /西安/, '碰头城没显示');
    /* 对方挑的走法（2026-11-25 起是协议字段，不再是正文前缀）——公告栏上要看得见。 */
    assert.match(root.text, /怎么去 火车/, '对方怎么去没显示');
    /* 出发城：全服可见之后，不写这一格就不知道要先往哪儿去。 */
    assert.match(root.text, /从 哈尔滨 出发/, '出发城没显示');
    /* 多久之前：24 小时就过期，「刚发的」和「23 小时前的」分量完全不同。 */
    assert.match(root.text, /2 小时前/, '发布时间没显示');

    /* 宿主网关硬校验数组参数 —— plan 那两个值必须原样传过去。 */
    const plan = sent.find((s) => s.method === 'plan');
    assert.ok(plan, '没调 plan');
    assert.ok(Array.isArray(plan.args), 'plan 的参数必须是数组');
    assert.equal(plan.args.length, 2);
  } finally { restore(); }
});

test('前端产物：邀约页按发布 —— 五个参数走数组，成功后就地回执并刷新公告栏', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const sent = [];
    const root = new FakeNode('div');
    const ctx = makeCtx(root, inviteInvoke(sent));
    ctx.panelId = 'invite';
    await bundle.panels.invite.mount(ctx);
    await new Promise((r) => setTimeout(r, 0));

    const go = root.find((n) => String(n.className).includes('jr-inv-go'));
    assert.ok(go, '没有发布按钮');
    const boardsBefore = sent.filter((s) => s.method === 'board').length;

    go.handlers.click[0]();
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));

    const post = sent.find((s) => s.method === 'post');
    assert.ok(post, '点了发布却没发请求');
    assert.ok(Array.isArray(post.args), 'post 的参数必须是数组（宿主网关硬校验）');
    assert.equal(post.args.length, 5, `目的地/汇合/天数/一句话/怎么去 五格，实际 ${post.args.length}`);

    assert.match(root.text, /发出去了/, '回执没显示出来');
    const boardsAfter = sent.filter((s) => s.method === 'board').length;
    assert.ok(boardsAfter > boardsBefore, '发完之后应刷新公告栏');
  } finally { restore(); }
});

test('前端产物：Hub 鉴权报错单独渲染在 jr-alert，不混入 jr-facts 信息卡', async () => {
  const restore = installDom();
  try {
    const bundle = (await import(`../dist/webui.js?alerttest=${Date.now()}`)).default;
    const errRoot = new FakeNode('div');
    const ctxErr = makeCtx(errRoot, async () => ({
      ...snapshot,
      guideSeen: true,
      social: {
        online: false,
        nearby: 0,
        invites: 0,
        pool: 0,
        urlIssue: '',
        urlNote: '',
        hubMode: true,
        authError: '老服 uid（78797e52…）已被 Hub 认领，且本机缺少 coopanion-hub-auth.json',
        pledge: null,
      },
    }));
    await bundle.panels.now.mount(ctxErr);

    const alertBox = errRoot.find((n) => String(n.className).includes('jr-alert'));
    const factsBox = errRoot.find((n) => String(n.className).includes('jr-facts'));
    assert.ok(alertBox, '应存在独立的 .jr-alert 报错区');
    assert.equal(alertBox.hidden, false, '有报错时 .jr-alert 不应隐藏');
    assert.match(alertBox.text, /联机报错/);
    assert.match(alertBox.text, /78797e52/);

    assert.ok(factsBox, '应存在 .jr-facts 信息卡区');
    assert.ok(!factsBox.text.includes('78797e52'), '长报错文本不该混入 .jr-facts 信息格');
    assert.match(factsBox.text, /身份异常（见上方提示）/);
    assert.match(factsBox.text, /Hub 总服没连上/);

    // 正常连上后，独立报错区应保持隐藏
    const okRoot = new FakeNode('div');
    const ctxOk = makeCtx(okRoot, async () => ({
      ...snapshot,
      guideSeen: true,
      social: {
        online: true,
        nearby: 0,
        invites: 0,
        pool: 1,
        urlIssue: '',
        urlNote: '',
        hubMode: true,
        hubPetId: 'pet_0mwy7e0m9fb6',
        pledge: null,
      },
    }));
    await bundle.panels.now.mount(ctxOk);
    const okAlert = okRoot.find((n) => String(n.className).includes('jr-alert'));
    assert.ok(okAlert);
    assert.equal(okAlert.hidden, true, '无报错时 .jr-alert 必须隐藏');

    // Hub 首次连接完成前应显示「Hub 总服连接中…」，不出现自相矛盾的「没连上 + 没别人」
    const connRoot = new FakeNode('div');
    const ctxConn = makeCtx(connRoot, async () => ({
      ...snapshot,
      guideSeen: true,
      social: {
        online: true,
        nearby: 0,
        invites: 0,
        pool: 0,
        urlIssue: '',
        urlNote: '',
        hubMode: true,
        hubPetId: '',
        authError: '',
        pledge: null,
      },
    }));
    await bundle.panels.now.mount(ctxConn);
    assert.match(connRoot.text, /Hub 总服连接中…/);
    assert.ok(!connRoot.text.includes('这段时间没别人'), '首次连接中不应误报这段时间没别人');

    // 非法 hubUrl 时，jr-alert 必须渲染总服错误文案而非碰面错误文案
    const badUrlRoot = new FakeNode('div');
    const ctxBadUrl = makeCtx(badUrlRoot, async () => ({
      ...snapshot,
      guideSeen: true,
      social: {
        online: false,
        nearby: 0,
        invites: 0,
        pool: 0,
        urlIssue: '地址只认 http 和 https',
        urlNote: '',
        hubMode: true,
        hubPetId: '',
        authError: '',
        pledge: null,
      },
    }));
    await bundle.panels.now.mount(ctxBadUrl);
    const badAlert = badUrlRoot.find((n) => String(n.className).includes('jr-alert'));
    assert.ok(badAlert && badAlert.hidden === false);
    assert.match(badAlert.text, /总服：总服地址读不成/);
    assert.ok(!badAlert.text.includes('碰面地址读不成'));
  } finally { restore(); }
});

test('前端产物：双开关提示 —— 仅开「旅行花她的钱」未开「记花销」显示提醒；全开显示已生效', async () => {
  const restore = installDom();
  try {
    const bundle = (await import('../dist/webui.js')).default;
    const blockedRoot = new FakeNode('div');
    const ctxBlocked = makeCtx(blockedRoot, async () => ({
      ...snapshot,
      guideSeen: true,
      trip: { ...snapshot.trip, moneyOn: false, payFromLife: true, hasLife: true, spent: 0 },
    }));
    await bundle.panels.now.mount(ctxBlocked);
    assert.match(blockedRoot.text, /需在设置里同时打开「记花销」和「旅行花她的钱」/);

    const activeRoot = new FakeNode('div');
    const ctxActive = makeCtx(activeRoot, async () => ({
      ...snapshot,
      guideSeen: true,
      trip: { ...snapshot.trip, moneyOn: true, payFromLife: true, hasLife: true, spent: 0 },
    }));
    await bundle.panels.now.mount(ctxActive);
    assert.match(activeRoot.text, /花她自己的钱（已生效）/);
  } finally { restore(); }
});

test('前端产物：未配置总服时 meetBox 展示完整 https 地址并可点击「一键填入总服」', async () => {
  const restore = installDom();
  try {
    const bundle = (await import(`../dist/webui.js?fillbtn=${Date.now()}`)).default;
    const root = new FakeNode('div');
    const setConfigCalls = [];
    const ctx = makeCtx(root, async () => ({
      ...snapshot,
      guideSeen: true,
      hubConfigured: false,
      hubRecommendedUrl: 'https://hub.cooppetsjourney.top',
      social: null,
    }));
    ctx.setConfig = async (grp, vals) => { setConfigCalls.push({ grp, vals }); return ''; };
    await bundle.panels.now.mount(ctx);

    const urlSpan = root.find((n) => String(n.className).split(' ').includes('jr-meet-url'));
    assert.ok(urlSpan && urlSpan.text === 'https://hub.cooppetsjourney.top', '应展示完整 https 总服地址');

    const copyBtn = root.all((n) => n.tagName === 'BUTTON' && n.textContent === '复制地址')[0];
    assert.ok(copyBtn, '应有复制地址按钮');
    globalThis.__copied = '';
    copyBtn.handlers.click[0]();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(globalThis.__copied, 'https://hub.cooppetsjourney.top');

    const fillBtn = root.all((n) => n.tagName === 'BUTTON' && n.textContent === '一键填入总服')[0];
    assert.ok(fillBtn, '应有一键填入总服按钮');
    fillBtn.handlers.click[0]();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(setConfigCalls.length, 1);
    assert.equal(setConfigCalls[0].grp, 'journey.life');
    assert.equal(setConfigCalls[0].vals['worlds.journey.hubUrl'], 'https://hub.cooppetsjourney.top');
  } finally { restore(); }
});

test('前端产物：生图与提示词面板合并导航默认进「提示词规则」，切「后端与参数」与 settings 别名均可用', async () => {
  const restore = installDom();
  try {
    const bundle = (await import(`../dist/webui.js?merged=${Date.now()}`)).default;
    const imgSettingsSnap = {
      protocol: 'openai',
      preset: 'openai',
      presets: [{ id: 'openai', label: 'OpenAI', api: 'https://api.openai.com/v1', defaultModel: 'gpt-image-1', sizes: ['1024x1024'] }],
      api: 'https://api.openai.com/v1',
      model: 'gpt-image-1',
      size: '1024x1024',
      hasKey: true,
      workflow: '',
      promptNode: '6',
      negative: '',
      negativeNode: '',
      minimal: false,
      style: 'watercolor',
      cast: '',
      styleCast: '',
      castChance: 0.35,
      useRefs: false,
      refs: '',
      keepAll: true,
      watermark: false,
      timeoutSec: 60,
      photoDir: '',
      promptSource: 'builtin',
      promptSourceOptions: ['builtin', 'center'],
      sources: [{ id: 'builtin', label: '内置（默认）' }, { id: 'center', label: '外部提示词中心' }],
      defaultWorkflow: '{}',
      defaultPromptNode: '6',
    };
    const promptsOverview = {
      state: {
        author: 'frost77r',
        activeBackend: { protocol: 'openai', preset: 'openai', effectiveModel: 'gpt-image-1', api: 'https://api.openai.com/v1', displayLabel: 'OpenAI · gpt-image-1', signature: 'sig1' },
        autoSwitchByModel: false,
        matchedProfile: null,
        fields: { imageStyle: 'watercolor', imageCast: '', imageStyleCast: '' },
        effectiveStyleNote: '',
        draft: { exists: false },
      },
      profiles: [],
      history: [],
      modules: { revision: 'm1', activeSource: 'default', document: { version: 1, modules: [] }, compiledPreview: 'ok' },
      promptSource: 'builtin',
    };
    const invokeMock = async (method, args) => {
      if (method === 'imagePromptCapabilities') return { mode: 'builtin', status: 'builtin', statusText: '内置默认' };
      if (method === 'imageSettings') return imgSettingsSnap;
      if (method === 'overview') return promptsOverview;
      if (method === 'imagePromptPreview') return { ok: true, source: 'builtin', revision: null, negativeAction: 'unsupported', positive: 'preview ok' };
      if (method === 'imagePromptExportLegacy') return { version: 1, style: 'watercolor' };
      return {};
    };

    const root = new FakeNode('div');
    const ctx = makeCtx(root, invokeMock);
    ctx.panelId = 'prompts';
    await bundle.panels.prompts.mount(ctx);
    await new Promise((r) => setTimeout(r, 15));

    const segBtns = root.all((n) => String(n.className).includes('jr-set-seg-btn'));
    const rulesBtn = segBtns.find((b) => b.textContent === '提示词规则');
    const backendBtn = segBtns.find((b) => b.textContent === '后端与参数');
    assert.ok(rulesBtn && backendBtn, '缺少顶部「提示词规则 / 后端与参数」分段按钮');
    assert.ok(String(rulesBtn.className).includes('on'), '默认应激活「提示词规则」');

    const prevBtn = root.all((n) => n.tagName === 'BUTTON' && n.textContent === '试预览中心发布包')[0];
    assert.ok(prevBtn, 'builtin 下规则页应提供试预览中心发布包按钮');
    prevBtn.handlers.click[0]();
    await new Promise((r) => setTimeout(r, 10));
    assert.match(root.text, /中心只读预览已生成/);

    backendBtn.handlers.click[0]();
    await new Promise((r) => setTimeout(r, 15));
    assert.ok(String(backendBtn.className).includes('on'), '点击后应切换到「后端与参数」');
    const saveBtn = root.all((n) => n.tagName === 'BUTTON' && n.textContent.includes('保存'))[0];
    assert.ok(saveBtn, '后端与参数页应渲染保存按钮');

    // panels.settings 兼容别名应直达「后端与参数」
    const aliasRoot = new FakeNode('div');
    const aliasCtx = makeCtx(aliasRoot, invokeMock);
    aliasCtx.panelId = 'settings';
    await bundle.panels.settings.mount(aliasCtx);
    await new Promise((r) => setTimeout(r, 15));
    const aliasBackendBtn = aliasRoot.all((n) => String(n.className).includes('jr-set-seg-btn')).find((b) => b.textContent === '后端与参数');
    assert.ok(aliasBackendBtn && String(aliasBackendBtn.className).includes('on'), 'settings 别名应直接打开「后端与参数」');

    // center 模式下规则页锁定本地写入按钮并提供只读预览中心规则按钮
    const centerRoot = new FakeNode('div');
    await bundle.panels.prompts.mount(makeCtx(centerRoot, async (method) => {
      if (method === 'imagePromptCapabilities') return { mode: 'center', status: 'current', activeRevision: 'rel_1', statusText: '外部中心已接管' };
      if (method === 'overview') return { ...promptsOverview, promptSource: 'center' };
      return {};
    }));
    await new Promise((r) => setTimeout(r, 15));
    assert.match(centerRoot.text, /外部提示词中心|已关闭/);
    assert.ok(centerRoot.all((n) => n.tagName === 'BUTTON' && n.textContent === '只读预览中心规则')[0], 'center 模式下应展示只读预览中心规则按钮');

    // 相册页不再内联 photoDir 编辑框，展示 promptMeta/generations 与双轨重拍按钮
    const albumRoot = new FakeNode('div');
    const albumCtx = makeCtx(albumRoot, async () => ({
      ...snapshot,
      guideSeen: true,
      dir: '/tmp/diary/photos',
      extra: '/tmp/extra-photos',
      photos: [{
        handle: 'log:meta.png',
        title: '黄河铁桥',
        city: '兰州',
        dateKey: '2026-12-05',
        prompt: 'bridge at dusk',
        promptMeta: { version: 1, mode: 'center', source: 'center', revision: 'rel_1', positive: 'bridge at dusk' },
        generations: [{ at: '2026-12-05 18:00', promptMeta: { revision: 'rel_1' } }],
      }],
    }));
    albumCtx.panelId = 'album';
    await bundle.panels.album.mount(albumCtx);
    assert.match(albumRoot.text, /额外备份目录：\/tmp\/extra-photos/);
    assert.match(albumRoot.text, /历史重拍 1 代/);
    const regenRecBtn = albumRoot.all((n) => n.tagName === 'BUTTON' && n.textContent === '按这段重拍')[0];
    const regenCurBtn = albumRoot.all((n) => n.tagName === 'BUTTON' && n.textContent === '按现在的规则重拍')[0];
    assert.ok(regenRecBtn && regenCurBtn, '相册卡片应同时保留 recorded 与 current 两个重拍按钮');
  } finally { restore(); }
});

test('前端产物：邀约页单挂载刷新（A阻塞→B阻塞→解除、在家西安→兰州双向）、回执保留与跨 board/plan 乱序丢弃', async () => {
  const restore = installDom();
  try {
    const bundle = (await import(`../dist/webui.js?inv358=${Date.now()}`)).default;
    const deferreds = [];
    const defer = () => {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      return { promise, resolve };
    };
    let nextBoard = {
      ready: true, reason: '', here: { id: 'xian', name: '西安' },
      pool: 5, mineTaken: 0, list: [], canPost: 'A阻塞', atHome: true,
    };
    let nextPlan = {
      here: { id: 'xian', name: '西安' }, meet: null, dest: { id: 'xian', name: '西安' },
      nameProblem: '', meetProblem: '', meetReady: true, legs: [], ok: false, reason: '就在西安', atHome: true,
    };
    let manualQueue = false;
    const invoke = (method, args) => {
      if (manualQueue) {
        const d = defer();
        deferreds.push({ method, args, d });
        return d.promise;
      }
      if (method === 'board') return Promise.resolve({ ...nextBoard });
      if (method === 'plan') return Promise.resolve({ ...nextPlan });
      if (method === 'post') return Promise.resolve({ ok: true, text: '发布成功回执保留' });
      return Promise.resolve({});
    };

    const root = new FakeNode('div');
    const ctx = makeCtx(root, invoke);
    ctx.panelId = 'invite';
    await bundle.panels.invite.mount(ctx);
    const flush = async () => {
      await new Promise((r) => setTimeout(r, 0));
      await new Promise((r) => setTimeout(r, 0));
    };
    await flush();

    const refreshBtn = root.find((n) => n.dataset && n.dataset.action === 'refresh-invite');
    const go = root.find((n) => String(n.className).includes('jr-inv-go'));
    const status = root.find((n) => String(n.className).includes('jr-inv-status'));
    const inputs = root.all((n) => n.tagName === 'INPUT');
    const meetInput = inputs[1];
    assert.ok(refreshBtn && go && status && meetInput, '邀约页缺少刷新按钮/发布按钮/状态栏/碰头框');

    // A 阻塞 + home 占位
    assert.equal(go.disabled, true);
    assert.equal(status.textContent, 'A阻塞');
    assert.equal(status.dataset.tone, 'bad');
    assert.match(meetInput.placeholder, /目的地碰头/);

    // B 阻塞
    nextBoard = { ...nextBoard, canPost: 'B阻塞' };
    refreshBtn.handlers.click[0]();
    await flush();
    assert.equal(status.textContent, 'B阻塞');
    assert.equal(status.dataset.tone, 'bad');
    assert.equal(go.disabled, true);

    // 解除阻塞 + 仍在家西安（atHome 恒 true、canPost 恒空），目的地西安仍禁发
    nextBoard = { ...nextBoard, canPost: '' };
    refreshBtn.handlers.click[0]();
    await flush();
    assert.equal(status.textContent, '');
    assert.equal(status.dataset.tone, '');
    assert.equal(go.disabled, true, '西安→西安仍应禁发');

    // 搬家兰州（atHome 恒 true、canPost 恒空）→ 手动刷新正向解锁
    nextBoard = { ...nextBoard, here: { id: 'lanzhou', name: '兰州' }, canPost: '', atHome: true };
    nextPlan = {
      here: { id: 'lanzhou', name: '兰州' }, meet: null, dest: { id: 'xian', name: '西安' },
      nameProblem: '', meetProblem: '', meetReady: true, legs: [{ label: '兰州 → 西安', km: 506, modes: ['火车'] }],
      ok: true, reason: '', atHome: true,
    };
    refreshBtn.handlers.click[0]();
    await flush();
    assert.equal(go.disabled, false, '搬家兰州后同页刷新应解锁');

    // 反向搬回西安 → 手动刷新锁定
    nextBoard = { ...nextBoard, here: { id: 'xian', name: '西安' }, canPost: '', atHome: true };
    nextPlan = { ...nextPlan, here: { id: 'xian', name: '西安' }, ok: false, reason: '就在西安', atHome: true };
    refreshBtn.handlers.click[0]();
    await flush();
    assert.equal(go.disabled, true, '反向搬回西安应重新锁定');

    // 解锁后发布成功 → loadBoard 不得误清成功回执
    nextBoard = { ...nextBoard, here: { id: 'lanzhou', name: '兰州' }, canPost: '', atHome: true };
    nextPlan = { ...nextPlan, here: { id: 'lanzhou', name: '兰州' }, ok: true, reason: '', atHome: true };
    refreshBtn.handlers.click[0]();
    await flush();
    go.handlers.click[0]();
    await flush();
    assert.equal(status.textContent, '发布成功回执保留');
    assert.equal(status.dataset.tone, 'ok');

    // 跨 board/plan 乱序返回丢弃
    manualQueue = true;
    refreshBtn.handlers.click[0](); // round 1
    const r1Board = deferreds.find((x) => x.method === 'board');
    const r1Plan = deferreds.find((x) => x.method === 'plan');
    deferreds.length = 0;
    refreshBtn.handlers.click[0](); // round 2
    const r2Board = deferreds.find((x) => x.method === 'board');
    const r2Plan = deferreds.find((x) => x.method === 'plan');

    // 新轮先到（staying + 放行）
    r2Board.d.resolve({ ready: true, reason: '', here: { id: 'chengdu', name: '成都' }, pool: 1, mineTaken: 0, list: [], canPost: '', atHome: false });
    r2Plan.d.resolve({ here: { id: 'chengdu', name: '成都' }, meet: null, dest: { id: 'lasa', name: '拉萨' }, nameProblem: '', meetProblem: '', meetReady: true, legs: [], ok: true, reason: '', atHome: false });
    await flush();
    assert.equal(go.disabled, false);
    assert.match(meetInput.placeholder, /脚下这座城/);

    // 旧轮晚到（home + 阻塞）必须被丢弃
    r1Board.d.resolve({ ready: true, reason: '', here: { id: 'lanzhou', name: '兰州' }, pool: 1, mineTaken: 0, list: [], canPost: '过期阻塞', atHome: true });
    r1Plan.d.resolve({ here: { id: 'lanzhou', name: '兰州' }, meet: null, dest: { id: 'lanzhou', name: '兰州' }, nameProblem: '', meetProblem: '', meetReady: true, legs: [], ok: false, reason: '过期', atHome: true });
    await flush();
    assert.equal(go.disabled, false, '过期 plan 不得改写按钮状态');
    assert.match(meetInput.placeholder, /脚下这座城/, '过期 board/plan 不得改写占位符');
    assert.notEqual(status.textContent, '过期阻塞', '过期 board 不得改写状态栏');

    // 英文占位切换核验
    const enRoot = new FakeNode('div');
    const enCtx = makeCtx(enRoot, async (method) => (
      method === 'board'
        ? { ready: true, reason: '', here: { id: 'lanzhou', name: '兰州' }, pool: 0, mineTaken: 0, list: [], canPost: '', atHome: true }
        : { here: { id: 'lanzhou', name: '兰州' }, meet: null, dest: null, nameProblem: '', meetProblem: '', meetReady: true, legs: [], ok: false, reason: '', atHome: true }
    ));
    enCtx.language = 'en';
    enCtx.panelId = 'invite';
    await bundle.panels.invite.mount(enCtx);
    await flush();
    const enMeet = enRoot.all((n) => n.tagName === 'INPUT')[1];
    assert.match(enMeet.placeholder, /meet at destination/i);

    // now 面板 answerAsk 透传完整 meta
    const calls = [];
    const nowRoot = new FakeNode('div');
    const nowCtx = makeCtx(nowRoot, async (method, args) => {
      calls.push({ method, args });
      return {
        ...snapshot,
        guideSeen: true,
        ask: {
          askId: 'ask-ui-1', kind: 'depart', cityId: 'xian', pledgeInviteId: 'abcd1234abcd1234',
          city: '西安', days: null, withPet: null, note: null, line: '确认去西安？',
        },
      };
    });
    nowCtx.panelId = 'now';
    await bundle.panels.now.mount(nowCtx);
    await flush();
    const yesBtn = nowRoot.all((n) => n.tagName === 'BUTTON' && n.textContent.includes('好'))[0];
    assert.ok(yesBtn);
    yesBtn.handlers.click[0]();
    await flush();
    const ans = calls.find((c) => c.method === 'answerAsk');
    assert.ok(ans);
    assert.deepEqual(ans.args, [true, { askId: 'ask-ui-1', kind: 'depart', cityId: 'xian', pledgeInviteId: 'abcd1234abcd1234' }]);
  } finally { restore(); }
});

test('前端产物：F7 跨 board/plan 双顺序乱序自愈（B1 延迟 vs P2 成都）+ 发布互斥锁 + B4 英文往返与拒绝按钮', async () => {
  const restore = installDom();
  try {
    const bundle = (await import(`../dist/webui.js?invf7=${Date.now()}`)).default;
    const defer = () => {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      return { promise, resolve };
    };
    const flush = async () => {
      for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    };

    // 两种语言 × 两种到达顺序：'p2-first' 与 'b1-first'
    for (const lang of ['zh', 'en']) {
      for (const order of ['p2-first', 'b1-first']) {
        const queue = [];
        let stateHome = true;
        let stateHere = { id: 'lanzhou', name: '兰州' };
        let stateBlock = '';
        let manual = false;

        const root = new FakeNode('div');
        const ctx = makeCtx(root, (method, args) => {
          if (manual) {
            const d = defer();
            queue.push({ method, args, d });
            return d.promise;
          }
          if (method === 'board') {
            return Promise.resolve({
              ready: true, reason: '', here: stateHere, pool: 2, mineTaken: 0, list: [],
              canPost: stateBlock, atHome: stateHome,
            });
          }
          if (method === 'plan') {
            const destName = String(args?.[0] ?? '').trim();
            const ok = destName === '成都' && stateHome && !stateBlock;
            return Promise.resolve({
              here: stateHere, meet: null,
              dest: destName ? { id: 'chengdu', name: destName } : null,
              nameProblem: '', meetProblem: '', meetReady: true,
              legs: ok ? [{ label: '兰州 → 成都', km: 608, modes: ['火车'] }] : [],
              ok, reason: ok ? '' : '当前不可发', atHome: stateHome,
            });
          }
          return Promise.resolve({ ok: true, text: 'ok' });
        });
        ctx.language = lang;
        ctx.panelId = 'invite';
        await bundle.panels.invite.mount(ctx);
        await flush();

        const refreshBtn = root.find((n) => n.dataset && n.dataset.action === 'refresh-invite');
        const go = root.find((n) => String(n.className).includes('jr-inv-go'));
        const status = root.find((n) => String(n.className).includes('jr-inv-status'));
        const inputs = root.all((n) => n.tagName === 'INPUT');
        const toInput = inputs[0];
        const meetInput = inputs[1];
        const planBox = root.find((n) => String(n.className).includes('jr-inv-plan'));

        // 途中触发刷新，B1 挂起
        manual = true;
        refreshBtn.handlers.click[0]();
        const b1 = queue.find((q) => q.method === 'board');
        const p1 = queue.find((q) => q.method === 'plan');
        queue.length = 0;

        // 回到兰州并输入成都，产生 P2（自动模式下若后续重拉 B2，应回最新兰州）
        stateHome = true;
        stateHere = { id: 'lanzhou', name: '兰州' };
        stateBlock = '';
        toInput.value = '成都';
        manual = false;
        const p2Wait = defer();
        const origInvoke = ctx.invoke;
        let holdP2 = true;
        ctx.invoke = (method, args) => {
          if (method === 'plan' && holdP2 && String(args?.[0] ?? '') === '成都') {
            holdP2 = false;
            return p2Wait.promise;
          }
          return origInvoke(method, args);
        };
        let firedPlan = false;
        ctx.timeout = (fn) => { if (!firedPlan) { firedPlan = true; fn(); } return { dispose() {} }; };
        toInput.handlers.input[0]();

        const p2Payload = {
          here: { id: 'lanzhou', name: '兰州' }, meet: null, dest: { id: 'chengdu', name: '成都' },
          nameProblem: '', meetProblem: '', meetReady: true,
          legs: [{ label: '兰州 → 成都', km: 608, modes: ['火车'] }],
          ok: true, reason: '', atHome: true,
        };
        const b1Payload = {
          ready: true, reason: '', here: { id: 'xian', name: '西安' },
          pool: 2, mineTaken: 0, list: [], canPost: '她在路上', atHome: false,
        };
        p1.d.resolve({
          here: { id: 'xian', name: '西安' }, meet: null, dest: null,
          nameProblem: '', meetProblem: '', meetReady: true, legs: [], ok: false, reason: '在路上', atHome: false,
        });

        if (order === 'p2-first') {
          p2Wait.resolve(p2Payload);
          await flush();
          b1.d.resolve(b1Payload);
          await flush();
        } else {
          b1.d.resolve(b1Payload);
          await flush();
          p2Wait.resolve(p2Payload);
          await flush();
        }

        const label = `${lang}/${order}`;
        assert.equal(go.disabled, false, `${label}: 无需再点刷新按钮必须恢复可点`);
        assert.match(planBox.text, /兰州 → 成都/, `${label}: 路线必须显示兰州 → 成都`);
        if (lang === 'en') assert.match(meetInput.placeholder, /meet at destination/i, `${label}: 必须显示英文在家碰头占位符`);
        else assert.match(meetInput.placeholder, /目的地碰头/, `${label}: 必须显示中文在家碰头占位符`);
        assert.equal(status.textContent, '', `${label}: 过期阻塞状态必须清空`);
        assert.equal(status.dataset.tone || '', '', `${label}: tone 必须为空`);
      }
    }

    // 发布互斥锁 + 真实触发 350ms 去抖回调 + 失败回执保留
    const postGate = defer();
    let postCount = 0;
    let planCountDuringLock = 0;
    let debounceFn = null;
    let debounceMs = 0;
    let lockPhase = false;
    const lockRoot = new FakeNode('div');
    const lockCtx = makeCtx(lockRoot, (method) => {
      if (method === 'board') {
        return Promise.resolve({ ready: true, reason: '', here: { id: 'lanzhou', name: '兰州' }, pool: 1, mineTaken: 0, list: [], canPost: '', atHome: true });
      }
      if (method === 'plan') {
        if (lockPhase) planCountDuringLock++;
        return Promise.resolve({
          here: { id: 'lanzhou', name: '兰州' }, meet: null, dest: { id: 'chengdu', name: '成都' },
          nameProblem: '', meetProblem: '', meetReady: true,
          legs: [{ label: '兰州 → 成都', km: 608, modes: ['火车'] }], ok: true, reason: '', atHome: true,
        });
      }
      if (method === 'post') {
        postCount++;
        return postGate.promise;
      }
      return Promise.resolve({});
    });
    lockCtx.timeout = (fn, ms) => { debounceFn = fn; debounceMs = ms; return { dispose() {} }; };
    lockCtx.panelId = 'invite';
    await bundle.panels.invite.mount(lockCtx);
    await flush();

    const lockGo = lockRoot.find((n) => String(n.className).includes('jr-inv-go'));
    const lockRefresh = lockRoot.find((n) => n.dataset && n.dataset.action === 'refresh-invite');
    const lockTo = lockRoot.all((n) => n.tagName === 'INPUT')[0];
    const lockStatus = lockRoot.find((n) => String(n.className).includes('jr-inv-status'));
    const origLabel = lockGo.textContent;

    lockGo.handlers.click[0]();
    await flush();
    assert.equal(lockGo.disabled, true, '首发未回期间必须禁用');
    lockPhase = true;
    lockTo.value = '西安';
    lockTo.handlers.input[0]();
    assert.equal(typeof debounceFn, 'function', '输入必须注册去抖回调');
    assert.equal(debounceMs, 350, '去抖间隔必须为 350ms');
    debounceFn();
    await flush();
    assert.equal(planCountDuringLock, 1, '单独执行 350ms 去抖回调必须把锁内 plan 计数从 0 增至 1');
    lockRefresh.handlers.click[0]();
    lockGo.handlers.click[0]();
    await flush();
    assert.ok(planCountDuringLock >= 2, '叠加手动刷新后锁内 plan 计数应继续递增');
    assert.equal(lockGo.disabled, true, '在途去抖与刷新不得提前解锁');
    assert.equal(postCount, 1, '互斥锁期间仅允许一次 POST');

    postGate.resolve({ ok: false, text: '服务端临时失败' });
    await flush();
    assert.equal(lockGo.disabled, false, '回包后解除互斥锁');
    assert.equal(lockGo.textContent, origLabel, '回包后恢复按钮原文字');
    assert.equal(lockStatus.textContent, '服务端临时失败', '失败回执必须保留');
    assert.equal(lockStatus.dataset.tone, 'bad');

    // 英文占位往返切换（home → staying → home）
    let enAtHome = true;
    const enRoot = new FakeNode('div');
    const enCtx = makeCtx(enRoot, async (method) => (
      method === 'board'
        ? { ready: true, reason: '', here: { id: enAtHome ? 'lanzhou' : 'xian', name: enAtHome ? '兰州' : '西安' }, pool: 0, mineTaken: 0, list: [], canPost: '', atHome: enAtHome }
        : { here: { id: enAtHome ? 'lanzhou' : 'xian', name: enAtHome ? '兰州' : '西安' }, meet: null, dest: null, nameProblem: '', meetProblem: '', meetReady: true, legs: [], ok: false, reason: '', atHome: enAtHome }
    ));
    enCtx.language = 'en';
    enCtx.panelId = 'invite';
    await bundle.panels.invite.mount(enCtx);
    await flush();
    const enMeet = enRoot.all((n) => n.tagName === 'INPUT')[1];
    const enRefresh = enRoot.find((n) => n.dataset && n.dataset.action === 'refresh-invite');
    assert.match(enMeet.placeholder, /meet at destination/i);
    enAtHome = false;
    enRefresh.handlers.click[0]();
    await flush();
    assert.doesNotMatch(enMeet.placeholder, /meet at destination/i);
    enAtHome = true;
    enRefresh.handlers.click[0]();
    await flush();
    assert.match(enMeet.placeholder, /meet at destination/i);

    // now 面板拒绝按钮与 pledgeInviteId: null 透传
    const rejCalls = [];
    const rejRoot = new FakeNode('div');
    const rejCtx = makeCtx(rejRoot, async (method, args) => {
      rejCalls.push({ method, args });
      return {
        ...snapshot,
        guideSeen: true,
        ask: {
          askId: 'ask-rej-1', kind: 'depart', cityId: 'xian', pledgeInviteId: null,
          city: '西安', days: null, withPet: null, note: null, line: '确认去西安？',
        },
      };
    });
    rejCtx.panelId = 'now';
    await bundle.panels.now.mount(rejCtx);
    await flush();
    const noBtn = rejRoot.all((n) => n.tagName === 'BUTTON' && n.textContent.includes('不好'))[0];
    assert.ok(noBtn, '缺少拒绝按钮');
    noBtn.handlers.click[0]();
    await flush();
    const rejAns = rejCalls.find((c) => c.method === 'answerAsk');
    assert.ok(rejAns);
    assert.deepEqual(rejAns.args, [false, { askId: 'ask-rej-1', kind: 'depart', cityId: 'xian', pledgeInviteId: null }]);
  } finally { restore(); }
});

test('前端产物：R3 G6 (P1) 同态搬家西安↔兰州点一次刷新双顺序×双语全过 + 有效路线单改 canPost + 失败回执跨阻塞保留', async () => {
  const restore = installDom();
  try {
    const bundle = (await import(`../dist/webui.js?invg6=${Date.now()}`)).default;
    const defer = () => {
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      return { promise, resolve };
    };
    const flush = async () => {
      for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
    };

    // T6：16 组（双协议 sight/hub × 双语 zh/en × 双顺序 plan-first/board-first × 双向 西安↔兰州）接入真实 JourneyWorld.webUi()
    const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { JourneyWorld } = await import('../src/world.ts');
    const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
    const { StateStore, initialState } = await import('../src/state.ts');
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes('/v1/journey/invites') || u.includes('/status')) {
        return new Response(JSON.stringify({ ok: true, data: { pool: 1, mineTaken: 0, list: [] } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: true, pool: 1, mineTaken: 0, list: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    try {
      for (const proto of ['sight', 'hub']) {
        for (const lang of ['zh', 'en']) {
          for (const order of ['plan-first', 'board-first']) {
            for (const dirName of ['xian-to-lanzhou', 'lanzhou-to-xian']) {
              const dir = mkdtempSync(join(tmpdir(), `jr-ui-g6-${proto}-${lang}-`));
              const startCity = dirName === 'xian-to-lanzhou' ? '西安' : '兰州';
              const nextCity = dirName === 'xian-to-lanzhou' ? '兰州' : '西安';
              const startId = startCity === '兰州' ? 'lanzhou' : 'xian';
              if (proto === 'hub') {
                writeFileSync(join(dir, 'coopanion-hub-auth.json'), JSON.stringify({
                  schema: 1, hubUrl: 'https://hub.test', petId: 'pet_ui_1', token: 'tok_ui_1', displayName: '大肥鱼', updatedAt: '2026-12-20T02:00:00Z',
                }), 'utf8');
              } else {
                writeFileSync(join(dir, 'journey-meet-uid.txt'), '0123456789abcdef01234567\n', 'utf8');
              }
              new StateStore(dir).save({
                ...initialState(startId), phase: 'home', hereId: startId, homeId: startId, tripHomeId: startId, restingUntil: null, homeAt: null,
              });
              const world = new JourneyWorld({
                cfg: {
                  ...JOURNEY_DEFAULTS(), enabled: true, homeCity: startCity,
                  ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }),
                  moneyEnabled: false,
                },
                dataDir: dir, botName: '大肥鱼', now: () => new Date('2026-12-20T02:00:00Z'),
              });
              try {
                await world.start({
                  log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
                  pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
                  pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
                });
                let queueMode = false;
                const q = [];
                const root = new FakeNode('div');
                const ctx = makeCtx(root, async (method, args) => {
                  const res = await world.webUi().invoke('invite', method, args ?? []);
                  if (!queueMode) return res;
                  const d = defer();
                  q.push({ method, d, payload: res });
                  return d.promise;
                });
                ctx.language = lang;
                ctx.panelId = 'invite';
                await bundle.panels.invite.mount(ctx);
                await flush();

                const inputs = root.all((n) => n.tagName === 'INPUT');
                const toInput = inputs[0];
                const meetInput = inputs[1];
                const refreshBtn = root.find((n) => n.dataset && n.dataset.action === 'refresh-invite');
                const go = root.find((n) => String(n.className).includes('jr-inv-go'));
                const status = root.find((n) => String(n.className).includes('jr-inv-status'));
                const planBox = root.find((n) => String(n.className).includes('jr-inv-plan'));

                toInput.value = '西安';
                refreshBtn.handlers.click[0]();
                await flush();
                const prevSnap = {
                  disabled: go.disabled,
                  plan: planBox.text,
                  status: status.textContent,
                  tone: status.dataset.tone || '',
                  placeholder: meetInput.placeholder,
                };
                world.cfg.homeCity = nextCity;
                queueMode = true;
                refreshBtn.handlers.click[0]();
                await flush();
                const bItem = q.find((x) => x.method === 'board');
                const pItem = q.find((x) => x.method === 'plan');
                assert.ok(bItem && pItem);
                const label = `${proto}/${lang}/${order}/${dirName}`;
                const assertUnchanged = () => {
                  assert.deepEqual({
                    disabled: go.disabled,
                    plan: planBox.text,
                    status: status.textContent,
                    tone: status.dataset.tone || '',
                    placeholder: meetInput.placeholder,
                  }, prevSnap, `${label}: 首包到达时必须保持整组原画面`);
                };
                if (order === 'plan-first') {
                  pItem.d.resolve(pItem.payload);
                  await flush();
                  assertUnchanged();
                  bItem.d.resolve(bItem.payload);
                } else {
                  bItem.d.resolve(bItem.payload);
                  await flush();
                  assertUnchanged();
                  pItem.d.resolve(pItem.payload);
                }
                await flush();

                if (nextCity === '兰州') {
                  assert.equal(go.disabled, false, `${label}: 搬家兰州点一次刷新必须立刻解锁`);
                  assert.match(planBox.text, /兰州 → 西安/, `${label}: 路线须为兰州 → 西安`);
                } else {
                  assert.equal(go.disabled, true, `${label}: 搬回西安点一次刷新必须立刻锁定`);
                  assert.match(planBox.text, /西安 → 西安/, `${label}: 反向须显示西安 → 西安同城拦截`);
                  assert.doesNotMatch(planBox.text, /兰州 → 西安/, `${label}: 不得残留旧路线`);
                }
                assert.equal(status.textContent, '', `${label}: 状态栏应为空`);
                assert.equal(status.dataset.tone || '', '', `${label}: tone 应为空`);
                if (lang === 'en') assert.match(meetInput.placeholder, /meet at destination/i);
                else assert.match(meetInput.placeholder, /目的地碰头/);
                world.stop();
              } finally { rmSync(dir, { recursive: true, force: true }); }
            }
          }
        }
      }
    } finally { globalThis.fetch = origFetch; }

    // T6: 起始有效路线下单独改 canPost（锁定 → 换理由 → 解除），以及失败回执跨阻塞/解除保留
    let curBlock = '';
    const t6Root = new FakeNode('div');
    const t6Ctx = makeCtx(t6Root, (method) => {
      if (method === 'board') {
        return Promise.resolve({ ready: true, reason: '', here: { id: 'lanzhou', name: '兰州' }, pool: 1, mineTaken: 0, list: [], canPost: curBlock, atHome: true });
      }
      if (method === 'plan') {
        return Promise.resolve({
          here: { id: 'lanzhou', name: '兰州' }, meet: null, dest: { id: 'chengdu', name: '成都' },
          nameProblem: '', meetProblem: '', meetReady: true,
          legs: [{ label: '兰州 → 成都', km: 608, modes: ['火车'] }], ok: true, reason: '', atHome: true,
        });
      }
      if (method === 'post') return Promise.resolve({ ok: false, text: '发布失败须保留' });
      return Promise.resolve({});
    });
    t6Ctx.panelId = 'invite';
    await bundle.panels.invite.mount(t6Ctx);
    await flush();
    const go = t6Root.find((n) => String(n.className).includes('jr-inv-go'));
    const status = t6Root.find((n) => String(n.className).includes('jr-inv-status'));
    const refreshBtn = t6Root.find((n) => n.dataset && n.dataset.action === 'refresh-invite');
    assert.equal(go.disabled, false);

    curBlock = '在路上';
    refreshBtn.handlers.click[0]();
    await flush();
    assert.equal(go.disabled, true);
    assert.equal(status.textContent, '在路上');
    assert.equal(status.dataset.tone, 'bad');

    curBlock = '打短工中';
    refreshBtn.handlers.click[0]();
    await flush();
    assert.equal(go.disabled, true);
    assert.equal(status.textContent, '打短工中');

    curBlock = '';
    refreshBtn.handlers.click[0]();
    await flush();
    assert.equal(go.disabled, false);
    assert.equal(status.textContent, '');
    assert.equal(status.dataset.tone, '');

    go.handlers.click[0]();
    await flush();
    assert.equal(status.textContent, '发布失败须保留');
    assert.equal(status.dataset.tone, 'bad');

    curBlock = '又在路上';
    refreshBtn.handlers.click[0]();
    await flush();
    assert.equal(go.disabled, true);
    assert.equal(status.textContent, '发布失败须保留', '后续阻塞刷新不得覆盖失败回执');

    curBlock = '';
    refreshBtn.handlers.click[0]();
    await flush();
    assert.equal(go.disabled, false);
    assert.equal(status.textContent, '发布失败须保留', '后续解除刷新不得清掉失败回执');
  } finally { restore(); }
});

test('前端产物：R5-K4 / H8 真实双协议 JourneyWorld.webUi() 与真实 Life 病休 —— 单改/双改 350ms 定时器取消跳过、慢回/快回、唯一 POST、提交锁与旧回执保留', async () => {
  const restore = installDom();
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { JourneyWorld } = await import('../src/world.ts');
  const { JOURNEY_DEFAULTS } = await import('../src/config.ts');
  const { StateStore, initialState } = await import('../src/state.ts');
  const origFetch = globalThis.fetch;
  try {
    const bundle = (await import(`../dist/webui.js?invk4=${Date.now()}`)).default;
    const defer = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };
    const flush = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); };
    const writeLife = (dir, nowMs, sick) => writeFileSync(join(dir, 'life-public.json'), JSON.stringify({
      updatedAt: new Date(nowMs).toISOString(),
      ...(sick ? { sickUntil: new Date(nowMs + 30 * 60_000).toISOString(), sickReason: '感冒发烧' } : {}),
    }), 'utf8');

    for (const proto of ['sight', 'hub']) {
      for (const lang of ['zh', 'en']) {
        for (const startSick of [false, true]) {
          for (const editCount of [1, 2]) {
            const dir = mkdtempSync(join(tmpdir(), `jr-ui-k4-${proto}-${lang}-${editCount}-`));
            const nowMs = Date.parse('2026-12-20T02:00:00Z');
            if (proto === 'hub') {
              writeFileSync(join(dir, 'coopanion-hub-auth.json'), JSON.stringify({
                schema: 1, hubUrl: 'https://hub.test', petId: 'pet_k4', token: 'tok_k4', displayName: '大肥鱼', updatedAt: '2026-12-20T02:00:00Z',
              }), 'utf8');
            } else {
              writeFileSync(join(dir, 'journey-meet-uid.txt'), '0123456789abcdef01234567\n', 'utf8');
            }
            new StateStore(dir).save({
              ...initialState('lanzhou'), phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', restingUntil: null, homeAt: null,
            });
            writeLife(dir, nowMs, startSick);
            globalThis.fetch = async (url) => {
              const u = String(url);
              if (u.includes('/status') || u.includes('/v1/journey/invites')) {
                return new Response(JSON.stringify(proto === 'hub' ? { ok: true, data: { pool: 2, mineTaken: 0, list: [] } } : { ok: true, pool: 2, mineTaken: 0, list: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
              }
              return new Response(JSON.stringify({ ok: true, pool: 1, mineTaken: 0, list: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
            };
            const world = new JourneyWorld({
              cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...(proto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }), moneyEnabled: false },
              dataDir: dir, botName: '大肥鱼', now: () => new Date(nowMs),
            });
            try {
              await world.start({
                log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} },
                pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }),
                pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false },
              });
              const timers = [];
              let holdB1 = null;
              let holdB2 = null;
              let holdB3 = null;
              let b1Entered = null;
              let b2Entered = null;
              let b3Entered = null;
              let boardCallIdx = 0;
              let planCallIdx = 0;
              const root = new FakeNode('div');
              const ctx = makeCtx(root, async (method, args) => {
                if (method === 'plan') planCallIdx++;
                const res = await world.webUi().invoke('invite', method, args ?? []);
                if (method === 'board') {
                  boardCallIdx++;
                  if (boardCallIdx === 2 && holdB1) {
                    const d = holdB1; holdB1 = null;
                    if (b1Entered) b1Entered.resolve();
                    await d.promise;
                  } else if (boardCallIdx === 3 && holdB2) {
                    const d = holdB2; holdB2 = null;
                    if (b2Entered) b2Entered.resolve();
                    await d.promise;
                  } else if (boardCallIdx === 4 && holdB3) {
                    const d = holdB3; holdB3 = null;
                    if (b3Entered) b3Entered.resolve();
                    await d.promise;
                  }
                }
                return res;
              });
              ctx.language = lang;
              ctx.panelId = 'invite';
              ctx.timeout = (fn, ms) => {
                const entry = { fn, ms, disposed: false };
                timers.push(entry);
                return { dispose() { entry.disposed = true; } };
              };
              await bundle.panels.invite.mount(ctx);
              await flush();

              const toInput = root.all((n) => n.tagName === 'INPUT')[0];
              const refreshBtn = root.find((n) => n.dataset && n.dataset.action === 'refresh-invite');
              const go = root.find((n) => String(n.className).includes('jr-inv-go'));
              const status = root.find((n) => String(n.className).includes('jr-inv-status'));
              const planBox = root.find((n) => String(n.className).includes('jr-inv-plan'));
              const mountSnap = {
                disabled: go.disabled,
                statusText: status.textContent,
                statusTone: status.dataset.tone || '',
                planText: planBox.text,
              };

              // 触发手动刷新（挂起 B1），P1 先回；校验首包未到次包前画面不变
              const b1Wait = defer();
              b1Entered = defer();
              holdB1 = b1Wait;
              refreshBtn.handlers.click[0]();
              await b1Entered.promise;
              await flush();
              assert.equal(go.disabled, mountSnap.disabled, '首包 P1 已回次包 B1 未到前按钮不得半更新');
              assert.equal(status.textContent, mountSnap.statusText);
              assert.equal(status.dataset.tone || '', mountSnap.statusTone);
              assert.equal(planBox.text, mountSnap.planText);

              writeLife(dir, nowMs, !startSick);
              toInput.value = '成都';
              toInput.handlers.input[0]();
              assert.equal(timers[0].ms, 350, '去抖间隔必须为 350ms');

              const label = `${proto}/${lang}/${startSick ? 'heal' : 'sicken'}/edits=${editCount}`;
              if (editCount === 1) {
                // 补拉 B2 慢于旧 350ms 定时器：先放 B1 触发补拉配对（验证 dispose 或强触旧回调均不取消 B2/P2）
                const b2Wait = defer();
                b2Entered = defer();
                holdB2 = b2Wait;
                b1Wait.resolve();
                await b2Entered.promise;
                for (const t of [...timers]) t.fn();
                await flush();
                assert.equal(boardCallIdx, 3, `${label}: 强触 T1 不得重拉 board`);
                assert.equal(planCallIdx, 3, `${label}: 强触 T1 须被跳过，不得淘汰同版 P2`);
                b2Wait.resolve();
                await flush();
                assert.equal(boardCallIdx, 3);
                assert.equal(planCallIdx, 3);
                // 快回后再次强触旧回调，仍须保持最新输入与真实 Life 门禁一致
                for (const t of [...timers]) t.fn();
                await flush();
              } else {
                // R6/K4：editCount=2 主分支 —— B2 先于 T2 返回触发 (B3, P3)，再挂起 B3 使其晚于 T2 返回
                const b2Wait = defer();
                b2Entered = defer();
                holdB2 = b2Wait;
                b1Wait.resolve();
                await b2Entered.promise;
                toInput.value = '重庆';
                toInput.handlers.input[0]();
                assert.equal(timers.length, 2);
                const b3Wait = defer();
                b3Entered = defer();
                holdB3 = b3Wait;
                b2Wait.resolve();
                await b3Entered.promise;
                await flush();
                // 首包 P3 已回次包 B3 未到前画面保持挂载原态，不得半提交成都或重庆
                assert.equal(go.disabled, mountSnap.disabled, `${label}: B3 未到前按钮不得半更新`);
                assert.equal(status.textContent, mountSnap.statusText);
                assert.equal(planBox.text, mountSnap.planText);
                // 强触 T1/T2（宿主忽略 dispose）不得取消同版 B3/P3
                for (const t of [...timers]) t.fn();
                await flush();
                assert.equal(boardCallIdx, 4, `${label}: 强触 T2 不得重拉 board`);
                assert.equal(planCallIdx, 4, `${label}: 强触 T2 须被跳过，不得淘汰同版 P3`);
                b3Wait.resolve();
                await flush();
                assert.equal(boardCallIdx, 4);
                assert.equal(planCallIdx, 4);
                // 快回后再次强触旧回调，仍须保持最新输入与真实 Life 门禁一致
                for (const t of [...timers]) t.fn();
                await flush();
              }

              const expectedDest = editCount === 2 ? '重庆' : '成都';
              assert.match(planBox.text, new RegExp(`兰州 → ${expectedDest}`), `${label}: 须保留最新输入 ${expectedDest}`);
              const nowSick = !startSick;
              if (nowSick) {
                assert.equal(go.disabled, true, `${label}: 真实 Life 病休必须锁定`);
                assert.match(status.textContent, /病/, `${label}: 须显示真实病休提示`);
                assert.equal(status.dataset.tone, 'bad');
              } else {
                assert.equal(go.disabled, false, `${label}: 真实 Life 病愈必须解锁`);
                assert.equal(status.textContent, '', `${label}: 须清掉旧病休`);
                assert.equal(status.dataset.tone || '', '');
              }
              world.stop();
            } finally { rmSync(dir, { recursive: true, force: true }); }
          }
        }
      }
    }

    // 真实双协议（sight & hub）JourneyWorld.webUi() 有效输入下验证 posting 锁与预存失败回执跨打断刷新保留
    for (const lkProto of ['sight', 'hub']) {
      const lkDir = mkdtempSync(join(tmpdir(), `jr-ui-k4-lock-${lkProto}-`));
      const nowMs = Date.parse('2026-12-20T02:00:00Z');
      let postHits = 0;
      const postGate = defer();
      if (lkProto === 'hub') {
        writeFileSync(join(lkDir, 'coopanion-hub-auth.json'), JSON.stringify({
          schema: 1, hubUrl: 'https://hub.test', petId: 'pet_lk', token: 'tok_lk', displayName: '大肥鱼', updatedAt: '2026-12-20T02:00:00Z',
        }), 'utf8');
      } else {
        writeFileSync(join(lkDir, 'journey-meet-uid.txt'), '0123456789abcdef01234567\n', 'utf8');
      }
      new StateStore(lkDir).save({ ...initialState('lanzhou'), phase: 'home', hereId: 'lanzhou', homeId: 'lanzhou', tripHomeId: 'lanzhou', restingUntil: null, homeAt: null });
      writeLife(lkDir, nowMs, false);
      globalThis.fetch = async (url, init) => {
        const u = String(url);
        if (init?.method === 'POST' && (u.includes('/invite') || u.includes('/v1/journey/invites'))) {
          postHits++;
          await postGate.promise;
          return new Response(JSON.stringify(lkProto === 'hub' ? { ok: false, error: { code: 'ERR', message: '远端暂拒' } } : { ok: false, error: '远端暂拒' }), { status: 500, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify(lkProto === 'hub' ? { ok: true, data: { pool: 1, mineTaken: 0, list: [] } } : { ok: true, pool: 1, mineTaken: 0, list: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      };
      const lkWorld = new JourneyWorld({ cfg: { ...JOURNEY_DEFAULTS(), enabled: true, homeCity: '兰州', ...(lkProto === 'hub' ? { hubUrl: 'https://hub.test' } : { meetUrl: 'https://sight.test' }), moneyEnabled: false }, dataDir: lkDir, botName: '大肥鱼', now: () => new Date(nowMs) });
      try {
        await lkWorld.start({ log: { trace() {}, debug() {}, info() {}, warn() {}, error() {} }, pushEvent: async (e) => ({ ...e, cursor: 1, blobs: [] }), pushDeferred() {}, store: {}, drainPendingEvents: async () => [], modelFacts: { accepts: () => false } });
        let lkTimer = null;
        const lkRoot = new FakeNode('div');
        const lkCtx = makeCtx(lkRoot, (method, args) => lkWorld.webUi().invoke('invite', method, args ?? []));
        lkCtx.panelId = 'invite';
        lkCtx.timeout = (fn) => { lkTimer = fn; return { dispose() {} }; };
        await bundle.panels.invite.mount(lkCtx);
        await flush();
        const lkTo = lkRoot.all((n) => n.tagName === 'INPUT')[0];
        const lkRefresh = lkRoot.find((n) => n.dataset && n.dataset.action === 'refresh-invite');
        const lkGo = lkRoot.find((n) => String(n.className).includes('jr-inv-go'));
        const lkStatus = lkRoot.find((n) => String(n.className).includes('jr-inv-status'));
        lkTo.value = '成都';
        lkRefresh.handlers.click[0]();
        await flush();
        assert.equal(lkGo.disabled, false, `${lkProto}: 有效成都输入须可提交`);
        const lkIdleLabel = lkGo.textContent;
        lkGo.handlers.click[0]();
        await flush();
        assert.equal(lkGo.disabled, true);
        assert.notEqual(lkGo.textContent, lkIdleLabel, `${lkProto}: 提交期间按钮文案须切换为发布中`);
        lkRefresh.handlers.click[0]();
        lkTo.value = '重庆';
        lkTo.handlers.input[0]();
        if (lkTimer) lkTimer();
        lkGo.handlers.click[0]();
        await flush();
        assert.equal(lkGo.disabled, true, `${lkProto}: 打断刷新不得解除在途 posting 锁`);
        assert.equal(postHits, 1, `${lkProto}: 唯一 POST`);
        postGate.resolve();
        await flush();
        assert.equal(lkGo.textContent, lkIdleLabel, `${lkProto}: 提交结束后按钮文案须恢复`);
        const savedErr = lkStatus.textContent;
        assert.ok(savedErr, `${lkProto}: 须写入失败回执`);
        writeLife(lkDir, nowMs, true);
        lkRefresh.handlers.click[0]();
        await flush();
        assert.equal(lkStatus.textContent, savedErr, `${lkProto}: 预存失败回执跨病休刷新不得被冲掉`);
        assert.equal(lkGo.disabled, true);
        lkWorld.stop();
      } finally { rmSync(lkDir, { recursive: true, force: true }); }
    }
  } finally { globalThis.fetch = origFetch; restore(); }
});
