/**
 * 环游世界 —— 工具与动态发生声明表（TOOL_DECLS / JOURNEY_DESCRIBE）。
 *
 * 从 world.ts 拆出，由 world.ts 重导出；describe.json 由本文件唯一生成。
 */
import { PROMPT_EDITOR_TOOL_DECLS } from './prompt-editor.ts';

export const TOOL_DECLS = [
  {
    name: 'journey_now',
    description:
      'Current travel state (background, not text to hand back; answer what was asked instead of reading the fields out).',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    tags: ['read', 'snapshot'] as const,
    summary: { zh: '现在在哪、第几天、此刻日程与住宿。', en: 'Where you are right now and what this hour is for.' },
  },
  {
    name: 'journey_diary_write',
    description:
      'Write one first-person daily travel diary entry (not as a report of the day, not a checklist; include companions).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        body: { type: 'string', description: 'First-person short paragraphs without title.' },
        dateKey: { type: 'string', description: 'Local YYYY-MM-DD (defaults to today).' },
      },
      required: ['body'],
    },
    tags: ['write'] as const,
    summary: { zh: '写某一天的旅行日记，存成文件。', en: 'Writes the diary entry for a day of the trip.' },
  },
  {
    name: 'journey_diary_read',
    description:
      'Read diary entries by dateKey (one day), month (YYYY-MM list), or recent days.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        dateKey: { type: 'string', description: 'YYYY-MM-DD.' },
        month: { type: 'string', description: 'YYYY-MM.' },
        days: { type: 'integer', minimum: 1, maximum: 60, description: 'Recent days (default 7, max 60).' },
      },
    },
    tags: ['read'] as const,
    summary: { zh: '读日记：某一天全文、某个月目录、或最近几天。', en: 'Reads the diary: one day, a month list, or recent entries.' },
  },
  {
    name: 'journey_stats',
    description:
      'Trip totals, or write HTML monthly/yearly travel report (scope: summary/monthly/yearly).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        scope: {
          type: 'string',
          enum: ['summary', 'monthly', 'yearly'],
          description: 'summary (default) / monthly / yearly.',
        },
        period: {
          type: 'string',
          description: 'Optional YYYY-MM or YYYY (defaults to current).',
        },
      },
    },
    tags: ['read', 'snapshot'] as const,
    summary: { zh: '查询出行累计统计，或生成 HTML 旅行月报/年报。', en: 'Trip totals, or HTML monthly/yearly travel report.' },
  },
  {
    name: 'journey_draw_to',
    description:
      'Add a real city to your wish list when genuinely drawn there (raises next pick weight).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        city: { type: 'string', description: 'City name.' },
        why: { type: 'string', description: 'Short reason (<=50 chars).' },
      },
      required: ['city'],
    },
    tags: ['write'] as const,
    summary: { zh: '记下因某首歌或念头想去的地方。', en: 'Adds a place to your wish list.' },
  },
  {
    name: 'journey_return_home',
    description:
      'Return to the departure city. Under default returnHomeMode="ask", omitting mode returns a prompt asking the user to choose travel (real en-route trip) or instant (arrive home immediately). Pass mode="travel"|"instant" and reason="done"|"called" once chosen.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        mode: {
          type: 'string',
          enum: ['travel', 'instant'],
          description: 'travel = real en-route journey home; instant = immediate flight home.',
        },
        reason: {
          type: 'string',
          enum: ['done', 'called'],
          description: 'done = decided to go home (default); called = explicitly called home by the user.',
        },
      },
    },
    tags: ['write'] as const,
    summary: { zh: '返程回出发城市（可选真实在途 travel 或立刻飞回 instant；默认先问用户选哪种）。', en: 'Returns to the departure city (travel en-route or instant; asks user by default).' },
  },
  {
    name: 'journey_photo',
    description:
      'Take a travel photo now and show it in chat (never tell the user to press a UI button). For trips (traveling/staying); when at home and Simulated Fish Life is active, use life_photo instead (gated by imageEnabled). Pass prompt or describe/focus; view="sky" looks up (Stars only show when clear/night).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        view: {
          type: 'string',
          enum: ['ground', 'sky'],
          description: 'ground (default) or sky.',
        },
        subject: {
          type: 'string',
          enum: ['ground', 'sky', 'food', 'street', 'festival', 'detail'],
          description: 'Scene subject (default ground).',
        },
        describe: {
          type: 'string',
          description: 'Short frame content (<=120 Chinese chars, or about 340 ASCII chars by integer codepoint weight: 20 per non-ASCII / 7 per ASCII, whole words kept, per journey.imageLang).',
        },
        focus: {
          type: 'string',
          description: 'Framing/angle hint (<=40 Chinese chars, or about 110 ASCII chars by integer codepoint weight: 20 per non-ASCII / 7 per ASCII, whole words kept).',
        },
        prompt: {
          type: 'string',
          description: 'Full prompt (<=360 Chinese chars, or about 1000 ASCII chars by integer codepoint weight: 20 per non-ASCII / 7 per ASCII, whole words kept, per journey.imageLang). You may name the shooting location and frame content here to override the default real-itinerary location; otherwise it follows real daylight/weather/temperature clothing.',
        },
        title: {
          type: 'string',
          description: 'Concise photo title (<=30 chars).',
        },
        outfit: {
          type: 'string',
          description: 'Optional outfit or piece combination for this shot (syncs with Life outfit).',
        },
      },
    },
    tags: ['write'] as const,
    summary: { zh: '现在拍一张照片发出来（支持自写完整画面 prompt，路上拍窗外，看天则抬头）。', en: 'Takes a photo right now (supports full authored prompt, road view, or overhead sky).' },
  },
  {
    name: 'journey_invite',
    description:
      'Post travel invite (max 3/day; blocked: transit/return/work/pledge, home rest/sick, to home, fund/tier cap).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        to: { type: 'string', description: 'Destination city.' },
        days: { type: 'integer', minimum: 1, maximum: 14, description: 'Days together (1-14, default 2).' },
        meet: { type: 'string', description: 'Meetup city. Staying blank=here; home blank/dest=direct (not home).' },
        note: { type: 'string', description: 'Short invite line (<=60 chars).' },
      },
      required: ['to'],
    },
    tags: ['write'] as const,
    summary: { zh: '向全服发起同行邀约：去哪、几天、碰头城（停留留空=当前城；在家留空或填终点=直达，禁填自家）。在途/返程/打工/已有约/去自家及在家病休不可发。', en: 'Post a server-wide travel invite. Staying blank meet=current city; home blank/dest=direct (not home). Blocked in transit/return/work/pledge, to home, or home rest/sick.' },
  },
  {
    name: 'journey_accept',
    description:
      'List open travel invites (omit id) or accept one (pass id; max 1/day; refuses when travel-fund willingness tier/balance is below the trip and writes no pledge).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Invite id; omit to list.' },
      },
    },
    tags: ['write'] as const,
    summary: { zh: '查看全服的同行邀约，或接下一条并按约定出发。', en: 'Lists invitations server-wide, or accepts one.' },
  },
  {
    name: 'journey_go_to',
    description:
      'Depart now or schedule tomorrow morning (when="tomorrow") for a named city (rebooks promised city; queues as wish if travelling; refuses below travel-fund willingness tier/floor and receipts left/need/gap).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        city: { type: 'string', description: 'City name.' },
        mode: {
          type: 'string',
          description: 'Optional transport mode (高铁/飞机/自驾/房车/跨城包车/轮船/步行等; omit for auto).',
        },
        when: {
          type: 'string',
          enum: ['now', 'tomorrow'],
          description: 'When to depart: now (default) or tomorrow.',
        },
      },
      required: ['city'],
    },
    tags: ['write'] as const,
    summary: { zh: '指明目的地与方式，立即出发或预约明早动身（同目的地可改签）。', en: 'Departs now or schedules tomorrow morning for a city (rebooks if destination matches).' },
  },
  {
    name: 'journey_pet',
    description:
      'List travel companions (no args), inspect one (name), or save a personal note (name+impression).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', description: 'Companion name; omit to list.' },
        impression: { type: 'string', description: 'Short impression (<=40 chars).' },
      },
    },
    tags: ['write'] as const,
    summary: { zh: '查看同行过的伙伴列表与次数，或记下一句印象。', en: 'Your memory of travel companions.' },
  },
  {
    name: 'journey_taste',
    description:
      'List tastes (no args) or record liked/disliked (like:false) place, food, or scenery.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: { type: 'string', enum: ['place', 'food', 'scenery'], description: 'Taste kind.' },
        name: { type: 'string', description: 'Place, dish, or view.' },
        note: { type: 'string', description: 'Short reason (<=30 chars).' },
        like: { type: 'boolean', description: 'true=like (default), false=avoid.' },
      },
    },
    tags: ['write'] as const,
    summary: { zh: '记录喜欢或不喜欢的地方、食物、景色与理由。', en: 'Personal tastes across places, food and scenery.' },
  },
  {
    name: 'journey_lodging',
    description:
      'Check tonight\'s room (no args) or switch hotels (change:true) with a concrete reason.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        change: {
          type: 'boolean',
          description: 'true to switch room.',
        },
        want: {
          type: 'string',
          enum: ['cheaper', 'nicer', 'any'],
          description: 'Tier preference.',
        },
        reason: {
          type: 'string',
          description: 'Reason (1 short sentence).',
        },
      },
    },
    tags: ['write'] as const,
    summary: { zh: '查看今晚住宿详情，或按需要更换酒店。', en: "Tonight's lodging, or move to another room." },
  },
  {
    name: 'journey_rent_car',
    description:
      'Rent a car in current city (daily purse rate; fails if busy/already rented/low funds).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        days: {
          type: 'number',
          description: 'Rental days (1-7, default 3).',
        },
        ev: {
          type: 'boolean',
          description: 'true for EV.',
        },
        tier: {
          type: 'string',
          enum: ['economy', 'comfort', 'luxury', 'camper'],
          description: 'Car tier (default comfort).',
        },
      },
    },
    tags: ['write'] as const,
    summary: { zh: '在当前停留城市租车代步。', en: 'Rent a car to get around this city.' },
  },
  {
    name: 'journey_rest',
    description:
      'Cancel remaining sightseeing spots today and rest at lodging. While traveling by bus, car, or motorcycle, take a 60-minute nap at a service area.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        reason: {
          type: 'string',
          description: 'Short reason.',
        },
      },
    },
    tags: ['write'] as const,
    summary: {
      zh: '取消今天剩余外出安排，留在住处休息；长途大巴/自驾/摩托车途中可在服务区小憩一会（60 分钟）。',
      en: 'Stop sightseeing for today and rest; nap 60 min at a service area while traveling by bus/car/motorcycle.',
    },
  },
  {
    name: 'journey_plan_change',
    description:
      'Swap an upcoming scheduled spot today for another real spot in this city (use journey_set_slot to schedule a new spot).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        spot: {
          type: 'string',
          description: 'Target spot in city.',
        },
        instead: {
          type: 'string',
          description: 'Stop to replace (omit for next).',
        },
      },
      required: ['spot'],
    },
    tags: ['write'] as const,
    summary: { zh: '把今天尚未前往的景点换成同城另一处。', en: 'Swaps an upcoming stop today for another place here.' },
  },
  {
    name: 'journey_hotel_night',
    description:
      'Pick tonight\'s activity from verified lodging amenities or city night tours (evening only).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        what: {
          type: 'string',
          enum: ['pool', 'onsen', 'gym', 'spa', 'bar', 'around', 'bath', 'room', 'night-cruise', 'rowboat', 'tram'],
          description: 'Night activity code.',
        },
      },
      required: ['what'],
    },
    tags: ['write'] as const,
    summary: { zh: '根据住宿真实设施与所在城市特色决定今晚的活动（含夜游船/乌篷船/叮叮车）。', en: 'Picks tonight from verified hotel amenities or local city night tours.' },
  },
  {
    name: 'journey_spot_ride',
    description:
      'Choose transport/mode inside current scenic spot (rejects unavailable modes).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        how: {
          type: 'string',
          enum: ['cableway', 'shuttle', 'sedan', 'slide', 'bike', 'guide', 'walk', 'camel', 'balloon', 'cabrio-cableway', 'mountain-train'],
          description: 'Mode inside spot.',
        },
        spot: {
          type: 'string',
          description: 'Spot name if needed.',
        },
      },
      required: ['how'],
    },
    tags: ['write'] as const,
    summary: { zh: '在景区内选择交通/游览方式（索道/敞篷缆车/齿轨小火车/热气球/观光车/步行等）。', en: 'Pick transport or walking inside the scenic spot.' },
  },
  {
    name: 'journey_set_slot',
    description:
      'Edit one today slot: legacy time+what edits meal/routine/commute; or pass spot with period (morning/afternoon) or time (HH:MM) to schedule a sightseeing spot (journey_plan_change swaps an existing spot).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        time: {
          type: 'string',
          description: 'Clock HH:MM or slot label.',
        },
        what: {
          type: 'string',
          description: 'New line (legacy), or optional activity text with spot+period.',
        },
        spot: {
          type: 'string',
          description: 'Formal spot name in city (or open candidate), e.g. 牛车水.',
        },
        period: {
          type: 'string',
          enum: ['morning', 'afternoon'],
          description: 'Half-day for spot scheduling.',
        },
        until: {
          type: 'string',
          description: 'Optional end clock HH:MM.',
        },
      },
      required: [],
    },
    tags: ['write'] as const,
    summary: {
      zh: '改今天某段餐食/作息/出行安排；或按景点排入上午/下午（spot + period/time）。',
      en: 'Edit one non-spot slot today, or schedule a sightseeing spot (spot + period/time).',
    },
  },
  {
    name: 'journey_eat',
    description:
      'Go eat a dish right now: updates meal slot, looks up a real restaurant, and restores satiety on the life side.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        dish: {
          type: 'string',
          description: 'Dish or cuisine name.',
        },
        time: {
          type: 'string',
          description: 'Meal or hour (omit for current).',
        },
      },
      required: ['dish'],
    },
    tags: ['write'] as const,
    summary: { zh: '特意去吃某样菜，更新日程并查询真实店名。', en: 'Go eat a specific dish with a real venue lookup.' },
  },
  {
    name: 'journey_signpost',
    description:
      'Leave one concise local tip in current city for later travellers (1/city/day).',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: {
          type: 'string',
          description: 'Short tip (<=40 chars, no links).',
        },
        city: {
          type: 'string',
          description: 'Optional city name.',
        },
      },
      required: ['text'],
    },
    tags: ['write'] as const,
    summary: { zh: '在当前城市留下一句给后来人的路标提示。', en: 'Leave one short tip in this city for later travellers.' },
  },
  {
    name: 'journey_stay',
    description:
      'Cancel tomorrow\'s planned departure and stay one more day here.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        reason: {
          type: 'string',
          description: 'Short reason.',
        },
      },
      required: ['reason'],
    },
    tags: ['write'] as const,
    summary: { zh: '取消明天出发计划，在当前城市多待一天。', en: 'Stay one more day instead of leaving tomorrow.' },
  },
  {
    name: 'journey_give_up',
    description:
      'Cancel the pending meet-up promise and stay where you are.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        reason: {
          type: 'string',
          description: 'Short reason.',
        },
      },
    },
    tags: ['write'] as const,
    summary: { zh: '取消苦等的碰面约定，留在原地停止等待。', en: 'Stop waiting and cancel the pending meet-up.' },
  },
  ...PROMPT_EDITOR_TOOL_DECLS,
] as const;

/** 给市场卡片和诊断看的全量清单。`events` 必须与源码里 push 的类型一一对应。 */
export const JOURNEY_DESCRIBE = {
  tools: TOOL_DECLS.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters,
    tags: [...t.tags],
    summary: t.summary,
  })),
  events: [
    {
      type: 'journey.ask',
      description: { zh: '询问是否出门或接下邀约，等待用户确认。面板会显示确认卡片。', en: 'You are asking to set off (or to take an invitation) and waiting for a yes. The panel shows a card with two buttons.' },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.departing',
      description: {
        zh: '打算明天出发：下一站去哪、距离多远（预告，不想走可通过 journey_stay 留步）。',
        en: 'You plan to leave tomorrow: next stop and distance. A heads-up, not a departure yet.',
      },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.stay',
      description: { zh: '取消了明天的出发，决定在当地再待一天并附原因。', en: 'You cancelled that departure and stay one more day, with your reason.' },
      trigger: 'debounce' as const,
    },
    {
      type: 'journey.depart',
      description: { zh: '正式动身：目的地、交通工具、耗时与沿途区域。', en: 'You set off: destination, mode, duration, and the region you pass through.' },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.ride',
      description: {
        zh: '打车扩展传入的车费入账或拒收通知；超过三条合并汇报。',
        en: 'A fare handed over by a third-party ride extension: charged, odd but charged, or rejected. Batched when over three.',
      },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.arrive',
      description: { zh: '到站提醒：当地时刻、途中时长与今晚住处。', en: 'You arrived: local time, how long the leg took, where you stay tonight.' },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.day',
      description: { zh: '在目的地的第 N 天清晨，附当地日出日落时间。', en: 'A new local day at the destination, with sunrise and sunset.' },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.beat',
      description: { zh: '当地日常作息节点：起床、三餐、外出、回住处、夜里。', en: 'A local beat: waking, meals, going out, back to the hotel, the evening.' },
      trigger: 'debounce' as const,
      tags: ['snapshot'] as const,
    },
    {
      type: 'journey.plan',
      description: { zh: '因作息冲突或照顾身体，当日取消了某段原定景点安排。', en: 'A planned spot outing was dropped due to a schedule conflict or urgent self-care.' },
      trigger: 'debounce' as const,
    },
    {
      type: 'journey.photo',
      description: { zh: '路上拍的空镜风景或题材照片（无本人出镜），附件随行。', en: 'A scenery photo you took on the road. Scenery only, never yourself. Attached directly.' },
      trigger: 'debounce' as const,
    },
    {
      type: 'journey.mishap',
      description: { zh: '小意外（如坐过站）：到达顺延，可自行处理。', en: 'A small mishap: you missed your stop. Arrival is pushed back; no action needed.' },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.car',
      description: { zh: '在城里租车或租期到期还车通知。', en: 'You rented a car to get around the city, or the rental ran out and went back.' },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.road',
      description: {
        zh: '途中见闻碎片（仅长于 4 小时行程触发）：服务区、过站、夜车灯光。',
        en: 'A stretch on the road: service area, station passing by, headlights at night (omitted under four hours).',
      },
      trigger: 'debounce' as const,
      tags: ['snapshot'] as const,
    },
    {
      type: 'journey.trouble',
      description: {
        zh: '极小概率遇险（千分之一内）：丢证件、高反等需用户帮助介入。',
        en: 'A rare trouble (under one in a thousand): lost papers, altitude sickness, wrong road. You cannot handle it alone and need the person to step in.',
      },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.invite',
      description: {
        zh: '与同城伙伴约好去向与天数，或约定未能成行。',
        en: 'You agreed with someone nearby to go somewhere for a few days, or that plan fell through.',
      },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.part',
      description: {
        zh: '跟同伴散伙：同行天数期满，道别后各走各的。',
        en: 'You and your travel companion part ways: the agreed days are up.',
      },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.pledge',
      description: {
        zh: '同行约定状态变化：改道作废、未到达失约或仅改交通而继续生效。',
        en: 'A promise changed: redirected and dropped, lapsed elsewhere, or kept when destination stayed the same.',
      },
      trigger: 'debounce' as const,
    },
    {
      type: 'journey.mailtrip',
      description: {
        zh: '鱼间信箱里的旅行约定（life 来信带 travel 行程卡）：收到对方提议/还价、约定锁定或提前取消时推送；到约定时间会按出门模式推进。',
        en: 'Travel plan agreed over fish mail (life letter with a travel card): peer proposed/countered, trip locked, or cancelled in advance; drives departure on schedule.',
      },
      trigger: 'debounce' as const,
    },
    {
      type: 'journey.rebook',
      description: {
        zh: '途中同目的地改签了交通方式：全额退旧购新并重算到达时刻。',
        en: 'You rebooked a leg already underway: same destination, different mode (full refund + new ticket).',
      },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.work',
      description: {
        zh: '预算见底时当地打工或完工通知（仅开启记账预算时出现）。',
        en: 'Money ran low and you took a short job nearby, or finished it (only when budget tracking is on).',
      },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.home',
      description: { zh: '返程到家：说明正常结束、到上限、没钱还是对方叫回。', en: 'You are home, saying whether the trip ended naturally, hit limit, ran out of funds, or was called back.' },
      trigger: 'flush' as const,
    },
    {
      type: 'journey.handoff',
      description: { zh: '长对话压缩交接时同步附带的当前位置或途中进度快照。', en: 'Current city or travel leg progress snapshot piggybacked after context handoff.' },
      trigger: 'piggyback' as const,
      tags: ['snapshot'] as const,
    },
    {
      type: 'journey.update',
      description: { zh: '扩展更新后的更新内容播报，或线上出现新版本时的温和预告（每版最多一次）。', en: 'Post-update changelog highlights, or a gentle heads-up that a newer version is available (once per version).' },
      trigger: 'piggyback' as const,
      tags: ['snapshot'] as const,
    },
  ],
};
