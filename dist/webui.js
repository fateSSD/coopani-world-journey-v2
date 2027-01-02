/*
 * 「此刻概览」和「照片」两个页签。
 *
 * 原生 ES module，不打包：宿主按 URL import 这个文件，浏览器直接跑。
 * 契约只有一条 —— default 导出 { panels: { <panelId>: { mount(ctx) } } }。
 *
 * 不引任何框架：这里要画的东西不到三百行，为它引一个运行时，
 * 换来的是迟早要处理的一次版本冲突。
 */

const TEXT = {
  zh: {
    eyebrow: '此刻概览',
    planTitle: '我们一起定的行程',
    planEmpty: '还没有一起商量好的行程，先写一段留作备选。',
    planCityPh: '城市名（要真实存在）',
    planDaysPh: '待几天',
    planSpotPh: '想做什么（选填）',
    planAdd: '加一段',
    planDel: '删',
    planNeedCity: '先写个城市名。',
    tooLong: (name, n) => `${name}最多 ${n} 个 UTF-16 码元，请缩短后再提交。`,
    damaged: '〔字符损坏〕',
    actionFailed: '操作失败',
    returnChoose: '请选择回到{city}的方式，选择前不会返程或结算。',
    returnTravel: '逐站返回',
    returnInstant: '立即回家',
    returnCancel: '取消',
    returnAskTitle: '先选择回家方式，再开始返程。',
    returnInstantTitle: '立即回家并结算本次行程。',
    departQueued: '已有前往{city}的出发安排，正在等待。',
    planAdded: '记下了 —— 什么时候去由桌宠自主决定。',
    planFail: '没加上。',
    planDays: (n) => `${n} 天`,
    planCount: (n) => `${n} 段`,
    statusHome: '在家',
    statusRest: '在家歇着',
    statusTraveling: '在路上',
    statusStaying: '在目的地',
    statusUnknown: '状态不明',
    next: '接下来',
    summaryTitle: '旅途摘要',
    tlCount: (n) => `${n} 项安排`,
    tlDone: (n) => `已过 ${n}`,
    tlCurrent: '下一步',
    weather: '天气',
    feel: '体感',
    lodging: '今晚',
    sunrise: '日出',
    nextNone: '今天的点都过完了，该睡了。',
    nextNoneHome: '今天暂无日程安排。想出门时随时商量，或加一段共同计划。',
    nextNoneTravel: '此刻在途中，暂无更多日程节点。',
    legLeft: '还有',
    legEta: '到站当地',
    legKm: '公里',
    rideTitle: '正在打车',
    rideCharterTitle: '正在包车',
    rideFare: '车费',
    ridePickup: '约 {n} 分钟后到',
    rideDropoff: '还有 {n}',
    commuteTitle: '城内出行',
    commuteLeft: '还有 {n} 分钟',
    commuteTotal: '全程约 {n} 分钟',
    commuteEta: '预计 {t} 到',
    tripDays: '第 {n} 天',
    visited: '去过 {n} 个地方',
    spent: '花销 {n}',
    spentTreat: '你请客 {n}（不扣桌宠钱包）',
    spentSelf: '动用自有旅费 · 已花 {n}',
    spentSelfZero: '动用自有旅费（已生效）',
    payBlockedWarn: '「动用自有旅费」已开，但「记花销」未开 —— 需在设置里同时打开这两项，桌宠才会按手头余额决定是否出发并从钱包扣费。',
    budgetLeft: '预算还剩 {n}',
    diary: '日记 {n} 天',
    working: '打工',
    workLeft: '还差 {n} 天',
    workLastDay: '今天收工',
    diaryBroken: '日记目录写不进去',
    diarySynced: '日记与旅行记忆存在这儿（两台电脑填同一个）',
    speed: '{n}× 速度',
    clockSame: '和你的时间一致',
    clockAheadM: '比你快 {m} 分钟',
    clockAheadH: '比你快 {h} 小时',
    clockAheadDay: '比你快 {d} 天',
    clockAheadD: '比你快 {d} 天 {h} 小时',
    clockBehindM: '比你慢 {m} 分钟',
    clockBehindH: '比你慢 {h} 小时',
    clockBehindDay: '比你慢 {d} 天',
    clockBehindD: '比你慢 {d} 天 {h} 小时',
    sync: '同步',
    syncing: '同步中…',
    syncTitle: '把旅途日期拉回到此刻。倍速不变，过一阵还会再拉开。',
    returnHome: '踏上归途',
    returnToNewHome: '直接回新家（{city}）',
    returnToNewHomeTitle: '跳过旧出发地，直接按当前回家方式返回新家。',
    returningToNewHome: '正在回新家…',
    homeConflictTitle: '出发地覆盖提醒',
    homeConflictBody: '当前旅行家「出发地」固定填了「{cfg}」，已覆盖模拟鱼生常住城「{life}」；清空出发地即可自动跟随鱼生搬家。',
    followLifeHomeBtn: '改为跟随模拟鱼生（{city}）',
    followLifeHomeDoing: '切换中…',
    followLifeHomeDone: '已清空固定出发地并改为跟随模拟鱼生。',
    followLifeHomeFail: '切换失败',
    homeConflictDismiss: '知道了',
    returnModeLabel: '回家方式',
    returnModeAsk: '回家：先问我',
    returnModeTravel: '回家：真实在途',
    returnModeInstant: '回家：立刻飞回',
    resetSpeed: '恢复正常',
    resetSpeedTitle: '把倍速调回 1×，顺便把旅途日期拉回此刻。',
    returning: '正在回来',
    returnTitle: '结束这一趟往回走。一站一站走回来，路上照写日记，不是瞬间到家。',
    weatherOut: '旅途日期超出预报窗口',
    homeAt: '家 · {n}',
    homeFrom: '从 {n} 出发',
    tripFrom: '这一趟从',
    musicOn: '在放',
    wishList: '想去',
    wishNone: '还没记下',
    verSelf: 'v{v}',
    verNew: '新版 {n} · 去 npm 更新',
    verHint: '本机 {v}，市场上是 {n}。在市场里更新这个扩展就好。',
    /*
     * 联机那一行（2026-11-05）。没有服务器时整行不出现；
     * 有服务器、但同城没人时**也要显示**「暂时没别人」——
     * 不然用户填完地址什么变化都没有，会以为没生效。
     */
    nearby: '同城',
    pool: '池子',
    poolN: '今天一共 {n} 只',
    meetTitle: '碰面：和别人的鱼一起走一段',
    meetLead: '填一个公共地址，到站时会看一眼这一带还有谁；想找人一起走，在对话里说一声就行。',
    meetHint: '下面这个是我这边一直开着的，填进设置里的「Hub 总服地址」就能用（老服兼容地址也继续支持）：',
    meetCopy: '复制地址',
    meetFill: '一键填入总服',
    meetFilling: '写入中…',
    meetFilled: '已填入 ✓',
    meetFillErr: '当前宿主不支持一键写入，请先点「复制地址」后去设置页粘贴',
    nearbyNone: '这段时间没别人',
    nearbyWas: '今天来过 {n} 只，这会儿没碰上',
    nearbyOffline: '碰面服务器没连上',
    nearbyBroken: '碰面地址读不成（{why}），去设置里改一下',
    meetNote: '碰面',
    hubLabel: '总服',
    hubValue: 'Hub v1 共享身份（{id}）',
    hubConnecting: 'Hub 总服连接中…',
    hubOffline: 'Hub 总服没连上',
    hubBroken: '总服地址读不成（{why}），去设置里改一下',
    alertTitle: '联机报错',
    hubAuthBad: '身份异常（见上方提示）',
    nearbyN: '{n} 个也在这一带',
    invites: '找伴',
    invitesN: '{n} 个在找伴',
    pledge: '约好',
    pledgeHere: '{who} · 还剩 {n} 天',
    pledgeAway: '{who} · 说好去 {city}',
    partyStatus: '同行动态',
    homeTitle: '出发安排',
    departModeLabel: '发车模式',
    departModeHintPet: '休整期满只温和提醒，出发时机由桌宠自主决定，绝不私自买票发车。',
    departModeHintAsk: '离家、异地换城和返程都会先在这里等你确认。',
    departModeHintAuto: '到点按原来的自动逻辑出发。',
    departModeHelpMark: '?',
    departModeHelpHint: '出行说明',
    departModeHelpAria: '出行说明：三种发车模式有什么区别',
    departModeHelpSep: '：',
    departModeHelpTitle: '三种发车模式有什么区别？',
    departModeHelpPet: '休整期满只温和提醒，由鱼自己调用工具决定，绝不私自买票发车。',
    departModeHelpAsk: '离家与异地换城/返程都先在你面板确认再走。',
    departModeHelpAuto: '沿用原来的自动发车逻辑。',
    askToggle: '出门等我点头',
    departBtn: '现在出发',
    departSelf: '出发时机由桌宠自主决定。',
    departWait: '当前在家等待 —— 按一下就上路。',
    // 休息期里按钮照样能按 —— 按一下就是「不等了，现在就走吧」。
    departRest: '还在歇息（原说到 {n}）。按了就现在出发。',
    departBusy: '这会儿动不了（没找到能去的地方）。',
    departErr: '没走成',
    askTitle: '等待确认',
    askGo: '好',
    askNo: '不好',
    askHint: '不会擅自出发。答「好」才算数。',
    announceTitle: '已定好明天动身',
    announceTo: '下一站：{city}',
    announceMode: '乘 {mode}',
    announceOn: '计划出发日期：{on}',
    guideTitle: '第一次来，先把这三件事说清',
    guide1Title: '在另一个时区过日子',
    guide1Body: '上面那个钟是**目的地那边**的时间。按当地时间吃饭、睡觉、出门 —— 你这边几点不影响那边。',
    guide2Title: '下一站自主挑选',
    guide2Body: '给一两天时间，桌宠会自己决定去哪、坐什么去、待几天。你不用安排，也不用催。',
    guide3Title: '你能做的三件事',
    guide3Body: '问问现在在哪（会自己去查）、商量想去的地方、翻翻写过的日记。剩下的交给时间。',
    guideDismiss: '知道了',
    guideReplay: '再看一次引导',
    albumTitle: '旅途照片',
    albumEmpty: '还没有照片。配好生图接口之后，出门逛会顺手拍一张。',
    albumHint: '一天一张，拍的是风景，不含人物本身。',
    /*
     * 同一天拍多张要不要全留着（2026-11-20，读者报的）。
     *
     * 原来补拍是「同城同日只留一条」，旧那张虽然还在磁盘上，相册里却看不到了。
     * 开关放在相册页第一屏 —— 人是在这里发现「我早上拍的没了」的，
     * 让他再翻进设置去找，等于没提供。
     */
    albumKeepAll: '同一天拍的都留着',
    albumKeepAllHint: '关着：同一天同一座城只留最新那张（旧图还在磁盘上，只是相册里看不到）。开着：补一张就多一张，谁也不挤谁。',
    albumKeepAllFail: '这个开关没存上：',
    /*
     * 点开看大图（2026-11-21，读者来信：「在这个界面做一个一键放大……有时候复制原图
     * 路径后打开是一堆桌面的截屏」）。
     *
     * 原来相册这一页只能看 168px 的缩略图，想看原图只有两条路：点开「提示词」看文字，
     * 或者去媒体目录里翻 —— 而那个目录是宿主的媒体库，混着别的截图。
     */
    albumZoomHint: '点一下看大图',
    albumZoomClose: '关闭',
    albumPrev: '上一张',
    albumNext: '下一张',
    albumZoomCount: '张',
    photoDirNote: '这个目录是宿主的媒体库，里面还混着别的图。只想看这一张，直接点照片放大。',
    albumIntro: '这些是路上拍的。每张下面留着生成它用的那段提示词 —— 不满意就展开改，改完点那个按钮重拍这一张。重拍出来的是新图，旧的那份还留在磁盘上（月报可能正引用着它）。',
    albumPrompt: '提示词',
    albumPromptEmpty: '这张拍得早，没留下提示词。',
    albumRegen: '按这段重拍',
    albumRegenBusy: '在拍…',
    albumRegenHint: '用上面这段提示词重新生成，替换这一张',
    albumRegenNoPrompt: '没有提示词，换不了 —— 拿掉它，等下次再拍一张',
    albumDrop: '从相册里拿掉（原图不删）',
    albumDropped: '拿掉了',
    /* 二次确认（2026-11-12，Mr.Q：「我害怕误点到图片删除」）。 */
    albumDropArm: '确定删？',
    albumDropArmHint: '再点一次就从相册里拿掉（原图不删）；不点会自己退回去',
    photoKeep: '右上角的 × 只把照片从相册里拿掉，不删原图 —— 同一张可能已经被月报引用了，删字节会把那边一起弄坏。要彻底删，去上面这个目录。',
    diaryTitle: '日记',
    matesTitle: '路上遇见的人',
    matesHint: '记忆中的同行伙伴。走过几趟、上次哪天、当时记下的印象 —— 这些都留在记忆里，换台设备也还在。',
    matesTimes: '走过',
    matesTimesUnit: '次',
    matesLast: '上次',
    matesWarmth: '熟络度',
    matesEmpty: '还没跟谁一起走过。同城碰上、约着走一段，都会记在这儿。',
    matesNoImpression: '还没写。',
    partiesTitle: '一起走过的那几趟',
    partiesEmpty: '还没有。约着走完一段，这里就会出现。',
    partiesNotReady: '碰面服务器没配，这几趟的卡取不到。',
    profileUrlBad: '「碰面服务器」那一栏读不成网址：{}。去设置里改一下，那一栏改好就直接生效，不用重启。',
    profileUrlFixed: '地址已自动整理：{}。',
    cardTheirs: '对方留的',
    cardMine: '你留的',
    cardNote: '一句话',
    cardNoteHint: '想留给对方的话，一句就够',
    cardContact: '你的号',
    cardContactHint: '微信号、QQ 都行；不填也能留那句话',
    cardLeave: '留一张',
    cardLeaveBusy: '在留…',
    cardSaved: '留好了。',
    card30: '卡留 30 天，之后自动清掉。',
    profileTitle: '你的名片',
    profileHint: '一段自我介绍。只有跟你一起走过的鱼看得见 —— 陌生人拿不到。可以写花语乡、星邮、客厅的 id，别写链接（链接会被丢掉）。',
    profileEmpty: '还没写。留空再点「存下来」就是撤回。',
    profileSave: '存下来',
    profileSaveBusy: '在存…',
    profileSaved: '存好了。',
    profileOthers: '一起走过的人写的',
    profileOthersEmpty: '还没有人写。',
    profile30: '名片留 30 天，不续就自己收回去。',
    diaryHint: '每天写的那几段。左边选一天，右边读。',
    diaryEmpty: '还没有日记。出门之后每天会写一段。',
    diaryFail: '读不出日记。看下面那个目录是不是还在。',
    diaryOn: '旅行日记：已开启',
    diaryOff: '旅行日记：已关闭',
    photoDir: '原图在这',
    copyPath: '复制路径',
    copied: '已复制',
    dirExtra: '另外再存一份到',
    dirEdit: '改路径',
    dirSave: '保存',
    dirCancel: '取消',
    dirPlaceholder: '留空＝不另存，只放在上面那个目录',
    dirTip: '只对之后拍的照片生效，已经存下的不会自己搬过去。清空就是不再另存。',
    shoot: '现在补一张',
    shooting: '在拍了…',
    photoSlow: '还没出来。十几秒后刷新一下看看 —— 没拍成的话，原因会写在下面。',
    shootSkip: '没拍成：',
    err: '读不出来。Core 可能刚重启，过一会儿再刷新。',
    needRestart: '扩展已经更新了，但后台还在跑旧版本 —— 完全退出 Coopani 再打开就好了。',
    albumRegenFresh: '按现在的规则重拍',
    albumRegenFreshHint: '框里留空 = 按现在的规则重新生成一张；写点什么就用你写的这段。',
    albumPromptNote: '框里是这张当初用的提示词。想按现在的规则重新生成，把它清空再点。',
    /* ---- 反馈 ---- */
    helpTitle: '扩展名旁边那四盏灯怎么看？',
    helpOn: '绿',
    helpOnDesc: '上一次是好的，正常。',
    helpOff: '灰',
    helpOffDesc: '没启用，不是坏了 —— 比如没装听歌扩展。不用管。',
    helpErr: '红',
    helpErrDesc: '配好了但用不了，要去处理。原因和怎么办，鼠标停在灯上能看到。',
    helpWhich: '四盏灯分别是：天气（查得到天气吗）、日记（写得进去吗）、照片（拍得出来吗）、听歌（在放什么）。',
    fbLead: '有 bug，或者想新增一个目的地？',
    fbBug: '报个 bug',
    fbPlace: '想加个地点',
    fbCopy: '复制地址',
    fbOpen: '打开网页邮箱',
    fbCopied: '地址已复制',
    fbWhy: '按钮会把整封信复制下来 —— 收件人、主题、正文都在，粘到邮件里发出去就行。',
    fbWhere: '想加的地点写成「城市 + 地方名 + 一句为什么」就够了。',
    fbGroupLead: 'QQ 群：',
    fbGroupTip: '复制群号',

    /* ---- 邀约页 ---- */
    inviteTitle: '邀约',
    inviteHint: '发一条找伴的邀请：去哪、在哪汇合、待几天。发出去只挂 24 小时，全服的鱼都看得见 —— 谁的鱼正好也想往那个方向，就可能来应。',
    inviteTo: '去哪',
    inviteToHint: '城市名，例如 拉萨',
    inviteMeet: '在哪汇合',
    inviteMeetHint: '留空 = 当前所在城市；填别的城就是先见面再一起走',
    inviteMeetHintHome: '留空 = 直接在目的地碰头；填别的城就是先去那儿会合再一起走',
    inviteRefresh: '刷新',
    inviteDays: '待几天',
    inviteHow: '怎么去',
    inviteHowHint: '只列这条路上真有的方式。选中的会一起发出去，对方看得见打算怎么走；票各买各的',
    inviteNote: '一句话',
    inviteNoteHint: '留空也行',
    invitePost: '发布邀约',
    invitePosting: '发布中…',
    invitePlanTitle: '这一趟怎么走',
    invitePlanIdle: '填个目的地，这边把两段路算出来。',
    inviteSpotAt: '「{v}」是{n}的一个地方',
    inviteNoModes: '没有能走的方式',
    inviteKm: '公里',
    inviteBoardTitle: '现在挂着的邀约',
    inviteBoardHint: '全服都看得见，最新的在前，最多六条。接不接由桌宠自主判断 —— 这一页只作展示',
    inviteBoardEmpty: '这会儿全服没有能接的邀约。自己走就行，这很正常。',
    invitePool: '公共池 {n} 条鱼',
    inviteMine: '发出去被接过 {n} 次',
    inviteTaken: '已经接过',
    inviteMeetAt: '在 {n} 碰头',
    inviteDaysUnit: '天',
    inviteVia: '怎么去',
    inviteFrom: '从 {n} 出发',
    inviteNear: '就在这座城',
    inviteGoSee: '去聊天里商量接约',
    scheduleTitle: '作息与三餐时间',
    scheduleHint: '每天几点起床、睡觉，三顿饭什么时候吃。支持 8.5 或 08:30 写法；保存后立即生效，顺序倒挂会自动顺延。',
    scheduleWake: '起床',
    scheduleSleep: '睡觉',
    scheduleBreakfast: '早饭',
    scheduleLunch: '午饭',
    scheduleDinner: '晚饭',
    scheduleSave: '保存作息',
    scheduleSaving: '保存中…',
    scheduleSaved: '已保存并生效',
    scheduleFail: '没保存上：',
    schedSummary: (w, sl, m) => `${w} 起 · ${sl} 睡 · ${m}`,
    schedModeShortFree: '自主排布',
    schedModeShortAuto: '自动排满',
    schedDirty: '未保存草稿',
    drawerOpen: '展开',
    drawerClose: '收起',
    meetSummaryTitle: '碰面 · 总服地址',
    meetStatusOff: '未连接 · 可选',
    spotSchedulingMode: '景点排布模式',
    spotModeFree: '由鱼自行排布（默认）',
    spotModeAuto: '自动排满',
  },
  en: {
    eyebrow: 'Right now',
    planTitle: 'The trip you planned together',
    planEmpty: 'No shared plan yet. Add one anytime.',
    planCityPh: 'City name (must be a real one)',
    planDaysPh: 'Days',
    planSpotPh: 'What to do (optional)',
    planAdd: 'Add',
    planDel: 'Remove',
    planNeedCity: 'Type a city name first.',
    tooLong: (name, n) => `Shorten ${name} to at most ${n} UTF-16 code units and try again.`,
    damaged: '[damaged text]',
    actionFailed: 'Action failed',
    returnChoose: 'Choose how to return to {city}. The trip stays open until you choose.',
    returnTravel: 'Return by stages',
    returnInstant: 'Go home now',
    returnCancel: 'Cancel',
    returnAskTitle: 'Choose how to go home before starting the return trip.',
    returnInstantTitle: 'Go home instantly and settle this trip.',
    departQueued: 'Departure for {city} is already queued.',
    planAdded: 'Saved — departure timing is up to your companion.',
    planFail: 'Could not add it.',
    planDays: (n) => `${n} day(s)`,
    planCount: (n) => `${n} planned`,
    statusHome: 'Home',
    statusRest: 'Resting at home',
    statusTraveling: 'On the road',
    statusStaying: 'At the destination',
    statusUnknown: 'Unknown',
    next: 'Next',
    summaryTitle: 'Trip notes',
    tlCount: (n) => `${n} items`,
    tlDone: (n) => `${n} done`,
    tlCurrent: 'Up next',
    weather: 'Weather',
    feel: 'Feels',
    lodging: 'Tonight',
    sunrise: 'Sunrise',
    nextNone: 'Nothing left today. Resting for the night.',
    nextNoneHome: 'No scheduled stops today. Add a shared plan or talk it over whenever ready.',
    nextNoneTravel: 'On the road with no further stops today.',
    legLeft: 'left',
    legEta: 'arrival local',
    legKm: 'km',
    rideTitle: 'On a ride',
    rideCharterTitle: 'On a charter',
    rideFare: 'fare',
    ridePickup: 'pickup in {n} min',
    rideDropoff: '{n} min to go',
    commuteTitle: 'In-city transit',
    commuteLeft: '{n} min left',
    commuteTotal: '~{n} min trip',
    commuteEta: 'ETA {t}',
    tripDays: 'Day {n}',
    visited: '{n} places visited',
    spent: 'spent {n}',
    spentTreat: 'on you {n}',
    spentSelf: 'own wallet · spent {n}',
    spentSelfZero: 'own wallet (active)',
    payBlockedWarn: 'Pay-from-life is on, but Track Spending is off — turn on both so your companion checks available balance before departing.',
    budgetLeft: '{n} of budget left',
    diary: '{n} diary days',
    working: 'Working',
    workLeft: '{n}d to go',
    workLastDay: 'last day',
    diaryBroken: 'Diary folder is not writable',
    diarySynced: 'Diary and travel memory live here (same path on both machines)',
    speed: '{n}× speed',
    clockSame: 'in step with you',
    clockAheadM: '{m}m ahead of you',
    clockAheadH: '{h}h ahead of you',
    clockAheadDay: '{d}d ahead of you',
    clockAheadD: '{d}d {h}h ahead of you',
    clockBehindM: '{m}m behind you',
    clockBehindH: '{h}h behind you',
    clockBehindDay: '{d}d behind you',
    clockBehindD: '{d}d {h}h behind you',
    sync: 'Sync',
    syncing: 'Syncing…',
    syncTitle: 'Pull the trip day back to right now. The speed stays the same, so it will drift again.',
    returnHome: 'Head home',
    returnToNewHome: 'Return to new home ({city})',
    returnToNewHomeTitle: 'Skip the old trip origin and return directly to the current home city.',
    returningToNewHome: 'Returning to new home…',
    homeConflictTitle: 'Home city override',
    homeConflictBody: 'Journey home city is pinned to "{cfg}", overriding Simulated Fish Life town "{life}". Clear it to follow automatically.',
    followLifeHomeBtn: 'Follow Fish Life ({city})',
    followLifeHomeDoing: 'Switching…',
    followLifeHomeDone: 'Pinned home city cleared; now following Simulated Fish Life.',
    followLifeHomeFail: 'Failed to switch',
    homeConflictDismiss: 'Got it',
    returnModeLabel: 'Return mode',
    returnModeAsk: 'Return: ask me',
    returnModeTravel: 'Return: travel',
    returnModeInstant: 'Return: instant',
    resetSpeed: 'Reset speed',
    resetSpeedTitle: 'Reset speed back to 1× and sync the trip clock with yours.',
    returning: 'Heading home',
    returnTitle: 'End this trip and head back leg by leg, writing diary entries along the way.',
    weatherOut: 'trip date is past the forecast window',
    homeAt: 'home {n}',
    homeFrom: 'from {n}',
    tripFrom: 'this trip from',
    musicOn: 'Playing',
    wishList: 'Want to go',
    wishNone: 'none yet',
    verSelf: 'v{v}',
    verNew: 'v{n} available · update on npm',
    verHint: 'You are on {v}; the market has {n}. Update the extension there.',
    nearby: 'Around',
    pool: 'Pool',
    poolN: '{n} pets today',
    meetTitle: 'Meet up: travel a stretch with someone else\'s pet',
    meetLead: 'Add a public server to see who is around on arrival; to travel together, just mention it in chat.',
    meetHint: 'This one is always on — paste it into the "Hub URL" setting (legacy meet URL also supported):',
    meetCopy: 'Copy address',
    meetFill: 'Fill hub URL',
    meetFilling: 'Saving…',
    meetFilled: 'Saved ✓',
    meetFillErr: 'One-click fill unsupported here — copy and paste in Settings',
    nearbyNone: 'nobody else right now',
    nearbyWas: '{n} passed through today, none around now',
    nearbyOffline: 'meet server unreachable',
    nearbyBroken: 'meet address unreadable ({why}) — fix it in settings',
    meetNote: 'meet',
    hubLabel: 'Hub',
    hubValue: 'Hub v1 shared identity ({id})',
    hubConnecting: 'Connecting to Hub…',
    hubOffline: 'Hub server unreachable',
    hubBroken: 'Hub address unreadable ({why}) — fix it in settings',
    alertTitle: 'Connection error',
    hubAuthBad: 'Auth issue (see alert above)',
    nearbyN: '{n} others nearby',
    invites: 'Company',
    invitesN: '{n} looking for company',
    pledge: 'Agreed',
    pledgeHere: '{who} · {n}d left',
    pledgeAway: '{who} · off to {city}',
    partyStatus: 'Party',
    homeTitle: 'Departure',
    departModeLabel: 'Depart mode',
    departModeHintPet: 'On rest end it only nudges and decides autonomously — never buys a ticket unasked.',
    departModeHintAsk: 'Going out, changing city away from home and heading home all wait for your confirmation here.',
    departModeHintAuto: 'Departs on the original automatic schedule.',
    departModeHelpMark: '?',
    departModeHelpHint: 'Mode guide',
    departModeHelpAria: 'Mode guide: difference between the three depart modes',
    departModeHelpSep: ': ',
    departModeHelpTitle: 'What is the difference between the three depart modes?',
    departModeHelpPet: 'Only nudges when rested and decides via its own tools, never buying a ticket unasked.',
    departModeHelpAsk: 'Going out, changing city away from home and returning all wait for your confirmation here.',
    departModeHelpAuto: 'Keeps the original automatic departure logic.',
    askToggle: 'Wait for my go',
    departBtn: 'Depart now',
    departSelf: 'Departure timing is up to your companion.',
    departWait: 'Waiting at home — one press to head out.',
    departRest: 'Still resting (until {n}). Press to depart now.',
    departBusy: 'Cannot head out right now.',
    departErr: 'Did not leave',
    askTitle: 'Waiting for confirmation',
    askGo: 'Go',
    askNo: 'Not now',
    askHint: 'Will not depart on its own. Only a yes counts.',
    announceTitle: 'Planned for tomorrow',
    announceTo: 'Next stop: {city}',
    announceMode: 'by {mode}',
    announceOn: 'Scheduled date: {on}',
    guideTitle: 'First time here — three things worth knowing',
    guide1Title: 'Lives in another time zone',
    guide1Body: 'That clock is **destination** time. Meals, sleep and outings follow local time — your hour stays separate.',
    guide2Title: 'Picks the next stop',
    guide2Body: 'Give it a day or two. Your companion decides where to go and how to get there. No planning needed.',
    guide3Title: 'Three things you can do',
    guide3Body: 'Ask where it is, suggest a place, or read the travel diary. The rest is just time.',
    guideDismiss: 'Got it',
    guideReplay: 'Show the guide again',
    albumTitle: 'Travel photos',
    albumEmpty: 'No photos yet. Once an image endpoint is configured, snapshots appear along the way.',
    albumHint: 'One a day, of the scenery — no portrait by default.',
    albumKeepAll: 'Keep every shot of the day',
    albumKeepAllHint: 'Off: one photo per day and per city — the older one stays on disk but leaves the album. On: each extra shot is added, nothing gets pushed out.',
    albumKeepAllFail: 'Could not save that switch: ',
    albumZoomHint: 'Click to enlarge',
    albumZoomClose: 'Close',
    albumPrev: 'Previous',
    albumNext: 'Next',
    albumZoomCount: 'of',
    photoDirNote: 'That folder is the host media library and holds other images too. To look at this one, just click the photo.',
    albumIntro: 'These are photos taken along the way. Each one keeps the prompt that produced it - edit it and hit "Reshoot with this" to replace that photo. The reshoot is a new image; the old file stays on disk, since a monthly report may still be using it.',
    albumPrompt: 'Prompt',
    albumPromptEmpty: 'Taken before prompts were kept.',
    albumRegen: 'Reshoot with this',
    albumRegenBusy: 'Shooting...',
    albumRegenHint: 'Regenerate with the prompt above and replace this photo',
    albumRegenNoPrompt: 'No prompt to reuse - remove it to allow a fresh shot next time',
    albumDrop: 'Remove from the album (the file stays)',
    albumDropped: 'Removed',
    albumDropArm: 'Sure?',
    albumDropArmHint: 'Click again to remove it from the album (the file stays); it reverts on its own',
    photoKeep: 'The × only takes a photo out of the album; the file stays. The same image may already be used in a monthly report, and deleting the bytes would break that page. To delete it for good, open the folder above.',
    diaryTitle: 'Diary',
    matesTitle: 'Travelled with',
    matesHint: 'Remembered travel companions. How many trips, when last, and the saved impression - synced across machines.',
    matesTimes: 'Walked',
    matesTimesUnit: 'time(s)',
    matesLast: 'Last',
    matesWarmth: 'Warmth',
    matesEmpty: 'No shared trips yet. Meeting someone in a city or agreeing to travel together lands here.',
    matesNoImpression: 'No impression written yet.',
    partiesTitle: 'Trips together',
    partiesEmpty: 'None yet. Finish a trip with someone and it shows up here.',
    partiesNotReady: 'No sight server configured, so the cards from these trips cannot be fetched.',
    profileUrlBad: 'The sight server field is not a usable address: {}. Fix it in settings; it applies right away, no restart needed.',
    profileUrlFixed: 'Address was tidied up: {}.',
    cardTheirs: 'Left by them',
    cardMine: 'Left by you',
    cardNote: 'A line',
    cardNoteHint: 'What you want them to know - one line is enough',
    cardContact: 'Your contact',
    cardContactHint: 'WeChat, QQ, anything; leave it blank and the line still goes',
    cardLeave: 'Leave a card',
    cardLeaveBusy: 'Leaving...',
    cardSaved: 'Saved.',
    card30: 'Cards last 30 days, then they are cleared.',
    profileTitle: 'Your card',
    profileHint: 'A short introduction. Only fish you have actually travelled with can see it - strangers cannot. WeChat, QQ, or ids from other extensions are all fine; links get dropped.',
    profileEmpty: 'Nothing yet. Save it empty to withdraw.',
    profileSave: 'Save',
    profileSaveBusy: 'Saving...',
    profileSaved: 'Saved.',
    profileOthers: 'Written by people you walked with',
    profileOthersEmpty: 'Nobody yet.',
    profile30: 'Profiles last 30 days, then they expire on their own.',
    diaryHint: 'Daily entries, picked by date on the left.',
    diaryEmpty: 'No entries yet — writing starts once out on the road.',
    diaryFail: 'Could not read the diary. Check the folder below.',
    diaryOn: 'Travel diary: On',
    diaryOff: 'Travel diary: Off',
    photoDir: 'Full-size files in',
    copyPath: 'Copy path',
    copied: 'Copied',
    dirExtra: 'Also keep a copy in',
    dirEdit: 'Change',
    dirSave: 'Save',
    dirCancel: 'Cancel',
    dirPlaceholder: 'Empty = no second copy, only the folder above',
    dirTip: 'Applies to photos taken from now on; existing files are not moved. Clear it to stop copying.',
    shoot: 'Take one now',
    shooting: 'Shooting…',
    photoSlow: 'Not back yet. Refresh in a few seconds; if it failed, the reason shows below.',
    shootSkip: 'Did not shoot: ',
    err: 'Could not read. Core may have just restarted — try again in a moment.',
    needRestart: 'The extension updated, but the background is still running the old build - quit Coopani completely and reopen it.',
    albumRegenFresh: 'Regenerate with current rules',
    albumRegenFreshHint: 'Leave the box empty to regenerate with the current rules; type anything to use your own wording.',
    albumPromptNote: 'This is the prompt this photo was made with. Clear the box and press the button to regenerate with the current rules.',
    /* ---- feedback ---- */
    helpTitle: 'What do the four dots next to the extension name mean?',
    helpOn: 'Green',
    helpOnDesc: 'last time worked. Normal.',
    helpOff: 'Grey',
    helpOffDesc: 'not enabled — that is not a fault. Nothing to do.',
    helpErr: 'Red',
    helpErrDesc: 'configured but not working. Hover the dot for the reason and the fix.',
    helpWhich: 'The four are: weather (can it fetch a forecast), journal (can it write), photos (can it take one), music (what is playing).',
    fbLead: 'A bug, or a destination you want to suggest?',
    fbBug: 'Report a bug',
    fbPlace: 'Suggest a place',
    fbCopy: 'Copy address',
    fbOpen: 'Open webmail',
    fbCopied: 'Address copied',
    fbWhy: 'The button copies a whole letter - recipient, subject, body - ready to paste into any mail app.',
    fbWhere: 'A place just needs city + name + one line on why.',
    fbGroupLead: 'QQ group: ',
    fbGroupTip: 'Copy number',

    /* ---- invite tab ---- */
    inviteTitle: 'Invites',
    inviteHint: 'Post an invite: where to, where to meet, how many days. It stays up 24 hours and pets anywhere on the server see it — whoever is heading that way may answer.',
    inviteTo: 'Where to',
    inviteToHint: 'A city name, e.g. Lhasa',
    inviteMeet: 'Where to meet',
    inviteMeetHint: 'Empty = current city; another city means meet first, then go together',
    inviteMeetHintHome: 'Empty = meet at destination; another city means meet there first, then go together',
    inviteRefresh: 'Refresh',
    inviteDays: 'Days together',
    inviteHow: 'How to go',
    inviteHowHint: 'Only the ways that really exist on this route. What you pick goes out with the invite, showing the planned mode; tickets are each on their own',
    inviteNote: 'One line',
    inviteNoteHint: 'Optional',
    invitePost: 'Post invite',
    invitePosting: 'Posting…',
    invitePlanTitle: 'How this trip goes',
    invitePlanIdle: 'Pick a destination and this works out both legs.',
    inviteSpotAt: '{v} is a place in {n}',
    inviteNoModes: 'no way to travel',
    inviteKm: 'km',
    inviteBoardTitle: 'Invites up right now',
    inviteBoardHint: 'Visible server-wide, newest first, six at most. Accepting is up to the companion — this page is display only',
    inviteBoardEmpty: 'Nothing to join server-wide right now. Going alone is normal.',
    invitePool: '{n} pets in the pool',
    inviteMine: 'sent invites taken {n} times',
    inviteTaken: 'already joined',
    inviteMeetAt: 'meet at {n}',
    inviteDaysUnit: 'd',
    inviteVia: 'via',
    inviteFrom: 'from {n}',
    inviteNear: 'right here',
    inviteGoSee: 'Discuss accepting it in chat',
    scheduleTitle: 'Daily schedule & meals',
    scheduleHint: 'Daily wake, sleep and meal times. Accepts 8.5 or 08:30; saved changes apply immediately and inversions are auto-ordered.',
    scheduleWake: 'Wake',
    scheduleSleep: 'Sleep',
    scheduleBreakfast: 'Breakfast',
    scheduleLunch: 'Lunch',
    scheduleDinner: 'Dinner',
    scheduleSave: 'Save schedule',
    scheduleSaving: 'Saving…',
    scheduleSaved: 'Saved and applied',
    scheduleFail: 'Could not save: ',
    schedSummary: (w, sl, m) => `Wake ${w} · Sleep ${sl} · ${m}`,
    schedModeShortFree: 'Free spots',
    schedModeShortAuto: 'Auto-fill',
    schedDirty: 'Unsaved draft',
    drawerOpen: 'Expand',
    drawerClose: 'Collapse',
    meetSummaryTitle: 'Meet-up · Hub URL',
    meetStatusOff: 'Not connected · Optional',
    spotSchedulingMode: 'Sightseeing mode',
    spotModeFree: 'Companion picks spots (default)',
    spotModeAuto: 'Auto-fill',
  },
};

function text(lang) {
  return TEXT[String(lang || 'zh').startsWith('zh') ? 'zh' : 'en'];
}

/** `{n}` 占位。 */
function fmt(s, n) {
  return String(s).replace('{n}', String(n));
}

/** 版本那一行要两个占位符（自己的、最新的），`fmt` 只认一个。 */
function fmt2(s, v, n) {
  return String(s).replace('{v}', String(v)).replace('{n}', String(n));
}

/**
 * 复制到剪贴板。
 *
 * 面板跑在宿主的 webview 里，`navigator.clipboard` 不一定有权限 ——
 * 所以留一条 `execCommand` 的旧路。两条都失败就当没复制，不抛错：
 * 复制不上不该让整个相册白屏。
 */
function copyText(s) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(s);
    }
  } catch { /* 落到下面 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = s;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  } catch { /* 复制不了就算了 */ }
  return Promise.resolve();
}

/** 多占位（`{d}`、`{h}`、`{m}`）。`fmt` 只认一个，这里另开一个，别把那个改坏。 */
function fill(s, map) {
  return String(s).replace(/\{(\w+)\}/g, (m, k) => (k in map ? String(map[k]) : m));
}

/**
 * 「比你快 3 天 4 小时」。
 *
 * 三段分开写（分钟 / 小时 / 天+小时），是因为「比你快 0 小时」
 * 和「比你快 2 天 0 小时」这两种话一出来，用户会以为界面算错了。
 */
function driftText(T, ms) {
  const abs = Math.abs(Number(ms) || 0);
  if (abs < 60_000) return T.clockSame;
  const ahead = ms > 0;
  const mins = Math.round(abs / 60_000);
  const hours = Math.floor(abs / 3_600_000);
  const d = Math.floor(hours / 24);
  const h = hours % 24;
  if (mins < 60) return fill(ahead ? T.clockAheadM : T.clockBehindM, { m: mins });
  if (d === 0) return fill(ahead ? T.clockAheadH : T.clockBehindH, { h: hours });
  if (h === 0) return fill(ahead ? T.clockAheadDay : T.clockBehindDay, { d });
  return fill(ahead ? T.clockAheadD : T.clockBehindD, { d, h });
}

function el(tag, cls, txt) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (txt != null) node.textContent = String(txt);
  return node;
}

/**
 * 「设置」页的文案（2026-11-14）。
 *
 * 单独一张表，不并进上面那个 `TEXT`：`TEXT` 是「此刻概览」那张页的字典，
 * 六十多个键已经很长了，再塞二十个生图字段进去，找东西会更难。
 * 这一页只有一处用，就近放。
 */
const SET = {
  zh: {
    eyebrow: '生图设置',
    title: '旅途照片从哪儿出来',
    intro: '选一边，只填那一边要的。另一边的东西不会丢，只是这一页不显示。',
    cloud: '云端服务商',
    local: '本地 ComfyUI',
    cloudHint: '贴一把密钥就能用。豆包已把地址、模型、合规尺寸预设好，填个密钥就完事。',
    localHint: '要先开着 ComfyUI，并选一份「Save (API Format)」导出的 workflow。',
    preset: '服务商',
    presets: { doubao: '豆包 Seedream', qwen: '千问 Qwen-Image', gemini: 'Gemini 图像', openai: 'OpenAI', custom: '自定义' },
    presetHint: '下面三格留空就用这一档自带的值；手填的永远优先。',
    api: '服务地址',
    apiCloud: '填到 /v1 或 /api/v3 为止，别带后面的路径',
    apiQwen: '千问只填域名：百炼 https://dashscope.aliyuncs.com，Token Plan https://token-plan.maas.qianwenaiapi.com；后面的 /api/v1/… 由程序自己补',
    apiGemini: '填 Google 官方 https://generativelanguage.googleapis.com 或兼容 Gemini 原生协议的中转站根地址；/v1beta/models/…:generateContent 由程序自动补全',
    apiLocal: '默认 http://127.0.0.1:8188',
    model: '模型名',
    size: '出图尺寸',
    sizeHint: '「宽x高」。留空＝服务商默认。豆包低于 2560×1440 会被自动放大。',
    sizeHintQwen: '「宽x高」，总像素要在 512×512 – 2048×2048 之间。留空＝1024x1024。',
    sizeHintGemini: '「宽x高」或「16:9 / 3:4」，程序会自动映射为 Gemini 支持的 aspectRatio。留空＝1:1。',
    key: '密钥',
    keySaved: '已存好',
    keyInEnv: '已存好 · 在 .env 里',
    keyNone: '还没填',
    keyHint: '留空＝不改。填一次就会被收进 .env，下次回到这一页还是空 —— 那是搬走了，不是丢了。',
    workflow: '工作流 JSON',
    pick: '选文件',
    pickFail: '没选成',
    promptNode: '提示词节点 id',
    negative: '负向提示词',
    negativeNode: '负向节点 id',
    optional: '可留空',
    save: '保存',
    saving: '保存中…',
    saved: '已保存，下一张照片就用这个',
    unchanged: '没有改动',
    note: '现在连的是',
    needApi: '缺服务地址，云端出不了图',
    needWorkflow: '缺 workflow，本地出不了图',
    other: '两边共用',
    minimal: '极简提示词',
    minimalHint: '画出来老是同一座建筑时打开：只发「城市 + 景点 + 时间」，不再补城市风貌那一段。',
    style: '画面风格',
    styleHint: '留空＝真实旅行照片（胶片、自然光）。接二次元底模时写「anime style, cel shading」；写 none＝不指定，交给底模。',
    cast: '照片里出不出人',
    castHint: '留空＝画面里没有人，拍的是眼前的风景。想让角色出镜，写一段外貌描述，越具体越稳。',
    styleCast: '出镜那张用什么风格',
    styleCastHint: '留空＝跟上面那个一样。想让风景写实、自拍二次元，就这里填二次元那套前缀 —— 只有出镜的照片用它。',
    castChance: '出镜比例',
    castChanceHint: '0 到 1。1＝每张都有（默认）；填 0.3 就是三成出镜、七成纯风景。留空或填 1 行为不变。',
    useRefs: '用参考图（图鉴）',
    useRefsHint: '开了之后，图鉴里命中的角色/服饰/场景条目会带上它的参考图，一起发给云端 —— **图片会离开这台机器**，所以默认关。支持火山方舟 seedream、阿里云千问、OpenAI GPT 图像及 Gemini 原生后端；其余自定义中转自动跳过。',
    refs: '额外参考图（每行一个路径）',
    refsHint: '图鉴为主，这里只是补充 —— 没装模拟鱼生、或者想临时加两张时用。图片文件大小无限制；PNG 自动缩到长边 1600，JPEG/WebP 原样发。',
    watermark: '去掉「AI生成」水印',
    watermarkHint: '服务商出图后盖上去的那一条，提示词压不掉。auto＝云端裁底边、本地不动；off＝一律不裁；crop＝一律裁掉底部 8%。',
    watermarks: { auto: '自动', off: '不裁', crop: '都裁' },
    timeout: '出图最多等几秒',
    timeoutHint: '0＝默认（本地 180、云端 90）。超时只是还没画完，不是坏了。',
    photoDir: '照片额外存一份到',
    photoDirHint: '这是备份，不是搬家 —— 主份永远在日记目录的 media/ 下（月报里嵌的是那边）。只对之后拍的照片起作用。',
    promptSource: '提示词从哪儿来',
    promptSourceHint: '内置＝用这个扩展自己的提示词模块与设置。提示词中心＝读「生图提示词中心」发布的规则；选了之后本地那套写入口会关掉，但内容不会丢，切回来还在。',
    sources: { builtin: '内置', center: '提示词中心' },
    centerCurrent: '已接入 · 当前版本',
    centerCached: '已接入 · 上次验证的版本',
    centerBlocked: '选了提示词中心，但没找到可用的发布包',
    centerBuiltin: '没接中心，用扩展自己的提示词',
    pickDir: '选目录',
    more: '生图后端参数与提示词规则已统一收敛在本页「生图与提示词」—— 备份目录与接口配置在「后端与参数」子页修改，照片主份永远跟着日记目录走。',
    loadFail: '读不出当前设置：',
  },
  en: {
    eyebrow: 'Image settings',
    title: 'Where travel photos come from',
    intro: 'Pick one side and fill in that side only. Nothing on the other side is lost, it is just hidden here.',
    cloud: 'Cloud provider',
    local: 'Local ComfyUI',
    cloudHint: 'One API key is enough. Doubao already has its URL, model and compliant size preset.',
    localHint: 'ComfyUI must be running, and you need a workflow exported with “Save (API Format)”.',
    preset: 'Provider',
    presets: { doubao: 'Doubao Seedream', qwen: 'Qwen-Image', gemini: 'Gemini Image', openai: 'OpenAI', custom: 'Custom' },
    presetHint: 'Leave the three fields below empty to use this preset; anything you type wins.',
    api: 'Endpoint',
    apiCloud: 'Up to /v1 or /api/v3 — no path after that',
    apiQwen: 'Qwen wants the bare host: https://dashscope.aliyuncs.com, or https://token-plan.maas.qianwenaiapi.com for Token Plan. The /api/v1/… path is added for you.',
    apiGemini: 'Enter https://generativelanguage.googleapis.com or a Gemini-native relay base URL; /v1beta/models/…:generateContent is appended automatically.',
    apiLocal: 'Default http://127.0.0.1:8188',
    model: 'Model',
    size: 'Size',
    sizeHint: '“WxH”. Empty = provider default.',
    sizeHintQwen: '“WxH”, total pixels must be within 512×512 – 2048×2048. Empty = 1024x1024.',
    sizeHintGemini: '“WxH” or “16:9 / 3:4”, mapped automatically to Gemini aspectRatio. Empty = 1:1.',
    key: 'API key',
    keySaved: 'Saved',
    keyInEnv: 'Saved · in .env',
    keyNone: 'Not set',
    keyHint: 'Empty = leave it alone. Once saved it moves into .env and this box goes empty again.',
    workflow: 'Workflow JSON',
    pick: 'Choose file',
    pickFail: 'Nothing chosen',
    promptNode: 'Prompt node id',
    negative: 'Negative prompt',
    negativeNode: 'Negative node id',
    optional: 'optional',
    save: 'Save',
    saving: 'Saving…',
    saved: 'Saved — the next photo uses this',
    unchanged: 'Nothing changed',
    note: 'Currently hitting',
    needApi: 'No endpoint — cloud cannot shoot',
    needWorkflow: 'No workflow — local cannot shoot',
    other: 'Shared by both',
    minimal: 'Minimal prompt',
    minimalHint: 'Turn on when every photo looks like the same building: sends only city + spot + time.',
    style: 'Style',
    styleHint: 'Empty = real travel photo (film, natural light). For anime base models write “anime style, cel shading”; “none” = leave it to the model.',
    cast: 'Anyone in frame',
    castHint: 'Empty = empty scenery. To include a character, describe appearance — the more specific the steadier.',
    styleCast: 'Style with character in frame',
    styleCastHint: 'Empty = same as the style above. Set this to keep scenery photoreal while portraits are anime — only character shots use it.',
    castChance: 'Chance of character in frame',
    castChanceHint: '0 to 1. 1 = always (default); 0.3 = three in ten. Empty or 1 keeps the old behaviour.',
    useRefs: 'Use reference images (library)',
    useRefsHint: 'When on, reference images from matched library entries ride along with the request — the images leave this machine, so it is off by default. Supported on Volcengine Ark seedream, Alibaba Qwen-Image, OpenAI GPT Image, and Gemini backends; others skip automatically.',
    refs: 'Extra references (one path per line)',
    refsHint: 'The library is the main source; this is a supplement for people without the life extension. No limit on image file size; PNG is scaled to 1600px, JPEG/WebP are sent as-is.',
    watermark: 'Remove the “AI generated” mark',
    watermarkHint: 'added by the provider after generation; a prompt cannot remove it. auto = crop on cloud only; off = never; crop = always (bottom 8%).',
    watermarks: { auto: 'Auto', off: 'Never', crop: 'Always' },
    timeout: 'Timeout (seconds)',
    timeoutHint: '0 = default (180 local, 90 cloud). A timeout means “not finished yet”, not “broken”.',
    photoDir: 'Also copy photos to',
    photoDirHint: 'This is a backup, not a move — the primary copy always lives in the diary folder’s media/. Applies to new photos only.',
    promptSource: 'Where prompts come from',
    promptSourceHint: 'Built-in uses this extension’s own prompt modules and settings. Prompt center reads the rules published by the image prompt center; the local write entry points are then closed, but nothing is deleted — switch back and it is all still there.',
    sources: { builtin: 'Built-in', center: 'Prompt center' },
    centerCurrent: 'Connected · current release',
    centerCached: 'Connected · last verified release',
    centerBlocked: 'Prompt center selected, but no usable release found',
    centerBuiltin: 'Not connected; using the built-in prompts',
    pickDir: 'Choose folder',
    more: 'Backend settings and prompt rules are now unified under Image & Prompts — configure backup photo directory and API options in Backend & Params.',
    loadFail: 'Cannot read current settings: ',
  },
};


/**
 * 把后台的报错翻成人话（2026-11-11）。
 *
 * ## 为什么要有这一层
 *
 * 那天收到两封信：「名片保存不下来」「重拍没反应、右上角的删除也删不掉」。
 * 查下来根因是同一个 —— **扩展更新了，Core 还跑着旧版本**，后台回的是
 *
 *     这一页不认识这个动作：saveProfile
 *
 * 这句话对写代码的人是线索，对用户是噪音：他不知道该干什么，
 * 只能把现象原样报上来。而真正要做的事只有一件 —— 完全退出 Coopani 再打开。
 *
 * 所以这一条单独认出来，直接给出动作，不把它混在「读不出来」里。
 */
function displayText(T, text) {
  return String(text).replace(/[\uD800-\uDFFF\uFFFD]+/gu, T.damaged);
}

function why(T, e) {
  const m = String((e && e.message) || e || '');
  if (/不认识这个动作|unknown action|not a known/i.test(m)) return T.needRestart;
  return `${T.err}${m ? ` (${m})` : ''}`;
}

/** 行内 `**重点**` → 加粗。只认这一种标记，不做 markdown。 */
function rich(node, s) {
  const parts = String(s).split(/\*\*(.+?)\*\*/g);
  parts.forEach((part, i) => {
    if (!part) return;
    if (i % 2 === 1) node.append(el('strong', null, part));
    else node.append(document.createTextNode(part));
  });
  return node;
}

/**
 * 面板底部的反馈栏。
 *
 * ## 为什么不是 mailto
 *
 * 第一版是两条 `mailto:` 链接。**点下去什么都不会发生** —— 宿主的
 * `setWindowOpenHandler` 只对 `http(s):` 调 `shell.openExternal`，其余一律 `deny`
 * （`resources/app/app/main.cjs`）。炉石那个扩展早踩过这个坑，注释里写着
 * 「mailto 点下去是静默无事发生，比没有按钮更糟」，我没先去看。
 *
 * 所以现在：**点按钮 = 把整封信复制到剪贴板**，再配一个打开网页邮箱的按钮（那才是 https）。
 * 收件人、主题、正文一次全给，粘过去就行。
 *
 * 另外两条没变：
 * 1. 没配邮箱就整块不显示 —— 一个点了没反应的按钮比没有更糟。
 * 2. 地址必须明文露出来。宿主连 mailto 都不放行，用户手里总得有能复制的字符串。
 */
/**
 * 「灯怎么看」。
 *
 * 灯是宿主画在**扩展名旁边**的，不在这个面板里 —— 所以用户看到灰点、想知道
 * 是什么意思时，得有个地方能查。而 hint 只在鼠标悬停时出现，**没人知道要悬停**。
 *
 * 默认折叠：一次看懂就够了，天天摆着占地方。
 *
 * 三个圆点是**图例**，不是真实状态，所以颜色可以固定。
 */
function lampsHelp(T) {
  const box = el('details', 'jr-help');
  box.append(el('summary', null, T.helpTitle));

  const ul = el('ul');
  for (const [color, k, d] of [
    ['var(--jr-ok)', 'helpOn', 'helpOnDesc'],
    ['var(--jr-soft)', 'helpOff', 'helpOffDesc'],
    ['var(--jr-bad)', 'helpErr', 'helpErrDesc'],
  ]) {
    const li = el('li');
    const dot = el('span', 'jr-help-dot');
    dot.style.background = color;
    li.append(dot, el('b', null, T[k]), document.createTextNode('　' + T[d]));
    ul.append(li);
  }
  box.append(ul, el('p', 'jr-help-which', T.helpWhich));
  return box;
}

/** QQ 群号：面板底部常驻，点一下复制。 */
const QQ_GROUP = '284525159';

/**
 * 只带群号的一行。
 *
 * 放在反馈栏最下面，而不是塞进「报 bug」那排按钮里 —— 群不是另一个 issue 入口，
 * 是「问了有人答」的地方，跟邮箱并列才对。
 */
function qqGroupRow(T, ctx) {
  const row = el('div', 'jr-fb-addr');
  row.append(el('span', 'jr-fb-mail', `${T.fbGroupLead}${QQ_GROUP}`));
  const copy = el('button', 'jr-linkbtn', T.fbGroupTip);
  copy.type = 'button';
  copy.addEventListener('click', () => {
    copyText(QQ_GROUP).then(() => {
      copy.textContent = T.fbCopied;
      setTimeout(() => { copy.textContent = T.fbGroupTip; }, 2000);
    });
  }, { signal: ctx.signal });
  row.append(copy);
  return row;
}

function feedbackSection(T, s, ctx) {
  const mail = String(s.feedbackEmail || '').trim();
  /*
   * 没配邮箱整块不出现（老契约，`test/ui-smoke.mjs` 盯着这一条）。
   * 群号跟着一起藏 —— 这一栏是「有事找作者」，用户把它关了就是不想看。
   */
  if (!mail) return null;

  const isUrl = /^https?:\/\//i.test(mail);
  /** 一封反馈模板：标题 + 正文，粘到 Issue 或邮件里都直接可用。 */
  const compose = (kind) => {
    const isPlace = kind === 'place';
    const subject = `[大肥鱼环游世界 v${s.version}] ${isPlace ? T.fbPlace : T.fbBug}`;
    const body = [
      isPlace ? '想加的地点（城市 + 地方名 + 为什么）：' : '出了什么问题：',
      '',
      '',
      '——',
      `版本 ${s.version}｜当时在 ${s.place.name}｜${s.dateKey}`,
    ].join('\n');
    return isUrl ? `反馈地址：${mail}\n标题：${subject}\n\n${body}` : `收件人：${mail}\n主题：${subject}\n\n${body}`;
  };

  const box = el('section', 'jr-fb');
  box.append(el('p', 'jr-fb-lead', T.fbLead));

  const row = el('div', 'jr-fb-row');
  for (const [kind, label] of [['bug', T.fbBug], ['place', T.fbPlace]]) {
    const btn = el('button', 'jr-btn jr-fb-btn', label);
    btn.type = 'button';
    btn.addEventListener('click', () => {
      copyText(compose(kind)).then(() => {
        btn.textContent = T.fbCopied;
        setTimeout(() => { btn.textContent = label; }, 2000);
      });
    }, { signal: ctx.signal });
    row.append(btn);
  }
  box.append(row);

  box.append(el('p', 'jr-fb-why', T.fbWhy));

  const addr = el('div', 'jr-fb-addr');
  addr.append(el('span', 'jr-fb-mail', mail));
  const copy = el('button', 'jr-linkbtn', T.fbCopy);
  copy.type = 'button';
  copy.addEventListener('click', () => {
    copyText(mail).then(() => {
      copy.textContent = T.fbCopied;
      setTimeout(() => { copy.textContent = T.fbCopy; }, 2000);
    });
  }, { signal: ctx.signal });
  addr.append(copy);
  /*
   * 外链仅走 https，宿主交给系统浏览器打开；默认指向项目 GitHub Issues，
   * 若用户填了自定义 https 地址则直接打开该地址。
   */
  const open = el('a', 'jr-linkbtn', isUrl ? (String(ctx.language || 'zh').startsWith('zh') ? '打开反馈页' : 'Open Issues') : T.fbOpen);
  open.href = isUrl ? mail : 'https://github.com/fateSSD/coopani-world-journey-v2/issues';
  open.target = '_blank';
  open.rel = 'noreferrer';
  addr.append(open);
  box.append(addr);
  box.append(qqGroupRow(T, ctx));
  return box;
}

const STATUS_KEY = {
  home: 'statusHome',
  resting: 'statusRest',
  traveling: 'statusTraveling',
  staying: 'statusStaying',
};

async function mountBackendSettings(ctx, host, onUpdated) {
  const S = SET[String(ctx.language || 'zh').startsWith('zh') ? 'zh' : 'en'];
  const T = text(ctx.language);
  const isZh = String(ctx.language || 'zh').startsWith('zh');
  host.replaceChildren();

  const addCls = (node, cls) => {
    const cur = String(node.className || '').split(/\s+/).filter(Boolean);
    if (!cur.includes(cls)) cur.push(cls);
    node.className = cur.join(' ');
  };
  const toggleCls = (node, cls, force) => {
    const cur = String(node.className || '').split(/\s+/).filter(Boolean);
    const has = cur.includes(cls);
    const next = force === undefined ? !has : Boolean(force);
    if (next && !has) cur.push(cls);
    else if (!next && has) cur.splice(cur.indexOf(cls), 1);
    node.className = cur.join(' ');
    return next;
  };

  let data = null;
  let centerInfo = null;
  const draft = {
    protocol: 'openai',
    preset: 'custom',
    api: { openai: '', comfyui: '' },
    model: '',
    size: '',
    workflow: '',
    promptNode: '',
    negative: '',
    negativeNode: '',
    key: '',
    minimal: false,
    style: '',
    cast: '',
    styleCast: '',
    castChance: '',
    useRefs: false,
    refs: '',
    watermark: 'auto',
    timeoutSec: 0,
    photoDir: '',
    promptSource: 'builtin',
  };

  const seg = el('div', 'jr-set-seg');
  const bodyBox = el('div', 'jr-set-body');
  const otherBox = el('div', 'jr-set-other');
  const noteBox = el('p', 'jr-set-note');
  const status = el('span', 'jr-set-status');
  const saveBtn = el('button', 'jr-btn jr-btn-primary', S.save);
  saveBtn.type = 'button';
  saveBtn.disabled = true;
  const foot = el('div', 'jr-set-foot');

  host.append(el('p', 'jr-eyebrow', S.eyebrow));
  host.append(el('h1', 'jr-set-h1', S.title));
  host.append(el('p', 'jr-set-intro', S.intro));
  host.append(seg, bodyBox, otherBox, noteBox, foot);
  host.append(el('p', 'jr-set-more', S.more));
  foot.append(saveBtn, status);

  const presetNow = () => {
    const all = data && data.presets;
    return (all && all[draft.preset]) || null;
  };
  const field = (label, hint, value, oninput, placeholder) => {
    const row = el('div', 'jr-set-row');
    row.append(el('span', 'jr-set-k', label));
    const input = el('input', 'jr-set-v');
    input.type = 'text';
    input.spellcheck = false;
    input.value = value || '';
    if (placeholder) input.placeholder = placeholder;
    input.addEventListener('input', () => oninput(input.value), { signal: ctx.signal });
    row.append(input);
    if (hint) row.append(el('span', 'jr-set-hint', hint));
    return row;
  };
  const areaRow = (label, hint, value, oninput) => {
    const row = el('div', 'jr-set-row');
    row.append(el('span', 'jr-set-k', label));
    const area = el('textarea', 'jr-set-v');
    area.rows = 3;
    area.spellcheck = false;
    area.value = value || '';
    area.addEventListener('input', () => oninput(area.value), { signal: ctx.signal });
    row.append(area);
    if (hint) row.append(el('span', 'jr-set-hint', hint));
    return row;
  };
  const segBtn = (id, label) => {
    const b = el('button', 'jr-set-seg-btn', label);
    b.type = 'button';
    b.addEventListener('click', () => {
      draft.protocol = id;
      drawSeg();
      drawBody();
    }, { signal: ctx.signal });
    return b;
  };
  const cloudBtn = segBtn('openai', S.cloud);
  const localBtn = segBtn('comfyui', S.local);
  seg.append(cloudBtn, localBtn);
  const drawSeg = () => {
    toggleCls(cloudBtn, 'on', draft.protocol === 'openai');
    toggleCls(localBtn, 'on', draft.protocol === 'comfyui');
  };
  const normEndpoint = (v) => String(v == null ? '' : v).trim().toLowerCase().replace(/\/+$/, '');
  const QWEN_OFFICIAL_APIS = [
    'https://dashscope.aliyuncs.com',
    'https://token-plan.maas.qianwenaiapi.com',
    'https://dashscope-intl.aliyuncs.com',
    'https://token-plan.ap-southeast-1.maas.qianwenaiapi.com',
  ];
  const foreignPreset = (value, mine) => {
    const v = normEndpoint(value);
    if (!v) return null;
    const ownList = Array.isArray(mine) ? mine : (mine ? [mine] : []);
    if (ownList.some((m) => normEndpoint(m) === v)) return null;
    if (QWEN_OFFICIAL_APIS.some((u) => normEndpoint(u) === v)) return 'qwen';
    const all = (data && data.presets) || {};
    for (const key of Object.keys(all)) {
      const p = all[key];
      if (!p) continue;
      if (normEndpoint(p.api) === v || normEndpoint(p.model) === v) return key;
    }
    return null;
  };
  const presetRow = () => {
    const row = el('div', 'jr-set-row');
    row.append(el('span', 'jr-set-k', S.preset));
    const box = el('div', 'jr-set-chips');
    for (const id of ['doubao', 'qwen', 'gemini', 'openai', 'custom']) {
      const chip = el('button', 'jr-set-chip', S.presets[id]);
      chip.type = 'button';
      if (draft.preset === id) addCls(chip, 'on');
      chip.addEventListener('click', () => {
        if (draft.preset === id) return;
        draft.preset = id;
        const next = data && data.presets && data.presets[id];
        if (next) {
          draft.api.openai = '';
          draft.model = '';
        }
        drawBody();
      }, { signal: ctx.signal });
      box.append(chip);
    }
    row.append(box);
    row.append(el('span', 'jr-set-hint', S.presetHint));
    return row;
  };
  const keyRow = () => {
    const row = el('div', 'jr-set-row');
    row.append(el('span', 'jr-set-k', S.key));
    const box = el('div', 'jr-set-keybox');
    const input = el('input', 'jr-set-v');
    input.type = 'password';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.placeholder = data && data.hasKey
      ? (data.keyInEnv ? S.keyInEnv : S.keySaved)
      : S.keyNone;
    input.addEventListener('input', () => { draft.key = input.value; }, { signal: ctx.signal });
    box.append(input);
    row.append(box);
    row.append(el('span', 'jr-set-hint', S.keyHint));
    return row;
  };
  const workflowRow = () => {
    const row = el('div', 'jr-set-row');
    row.append(el('span', 'jr-set-k', S.workflow));
    const box = el('div', 'jr-set-keybox');
    const input = el('input', 'jr-set-v');
    input.type = 'text';
    input.spellcheck = false;
    input.value = draft.workflow || '';
    input.placeholder = 'pet-qwen.json';
    input.addEventListener('input', () => { draft.workflow = input.value; }, { signal: ctx.signal });
    const pick = el('button', 'jr-btn', S.pick);
    pick.type = 'button';
    pick.addEventListener('click', () => {
      ctx.pickPath({ kind: 'file', extensions: ['.json'] }).then((picked) => {
        if (!picked) return;
        draft.workflow = picked;
        input.value = picked;
      }).catch((e) => {
        status.textContent = `${S.pickFail}（${String((e && e.message) || e)}）`;
      });
    }, { signal: ctx.signal });
    box.append(input, pick);
    row.append(box);
    return row;
  };
  const drawBody = () => {
    bodyBox.replaceChildren();
    if (!data) return;
    const pv = presetNow();
    const cloud = draft.protocol === 'openai';
    bodyBox.append(el('p', 'jr-set-side', cloud ? S.cloudHint : S.localHint));
    if (cloud) {
      bodyBox.append(presetRow());
      const qwenNow = draft.preset === 'qwen';
      const geminiNow = draft.preset === 'gemini';
      bodyBox.append(field(
        S.api, qwenNow ? S.apiQwen : (geminiNow ? S.apiGemini : S.apiCloud), draft.api.openai,
        (v) => { draft.api.openai = v; }, (pv && pv.api) || '',
      ));
      bodyBox.append(field(
        S.model, '', draft.model,
        (v) => { draft.model = v; }, (pv && pv.model) || '',
      ));
      bodyBox.append(field(
        S.size, qwenNow ? S.sizeHintQwen : (geminiNow ? S.sizeHintGemini : S.sizeHint), draft.size,
        (v) => { draft.size = v; }, (pv && pv.size) || '',
      ));
      bodyBox.append(keyRow());
    } else {
      bodyBox.append(field(
        S.api, S.apiLocal, draft.api.comfyui,
        (v) => { draft.api.comfyui = v; }, 'http://127.0.0.1:8188',
      ));
      bodyBox.append(workflowRow());
      bodyBox.append(field(S.promptNode, S.optional, draft.promptNode, (v) => { draft.promptNode = v; }, '6'));
      if (draft.promptSource !== 'center') {
        bodyBox.append(field(S.negative, S.optional, draft.negative, (v) => { draft.negative = v; }, ''));
      }
      bodyBox.append(field(S.negativeNode, S.optional, draft.negativeNode, (v) => { draft.negativeNode = v; }, ''));
    }
  };
  const drawNote = () => {
    noteBox.replaceChildren();
    if (!data) return;
    noteBox.append(el('b', '', `${S.note} `));
    noteBox.append(el('span', '', data.note || '—'));
    if (data.sizeNote) {
      noteBox.append(el('br'));
      noteBox.append(el('span', 'jr-set-warn', data.sizeNote));
    }
  };
  const checkRow = (label, hint, checked, onchange) => {
    const row = el('div', 'jr-set-row');
    row.append(el('span', 'jr-set-k', label));
    const box = el('div', 'jr-set-keybox');
    const input = el('input', 'jr-set-check');
    input.type = 'checkbox';
    input.checked = Boolean(checked);
    input.addEventListener('change', () => onchange(input.checked), { signal: ctx.signal });
    box.append(input);
    row.append(box);
    row.append(el('span', 'jr-set-hint', hint));
    return row;
  };
  const chipRow = (label, hint, options, current, onpick) => {
    const row = el('div', 'jr-set-row');
    row.append(el('span', 'jr-set-k', label));
    const box = el('div', 'jr-set-chips');
    for (const opt of options) {
      const chip = el('button', 'jr-set-chip', opt.label);
      chip.type = 'button';
      if (current === opt.id) addCls(chip, 'on');
      chip.addEventListener('click', () => onpick(opt.id), { signal: ctx.signal });
      box.append(chip);
    }
    row.append(box);
    row.append(el('span', 'jr-set-hint', hint));
    return row;
  };
  const sourceHint = () => {
    if (draft.promptSource !== 'center') return S.centerBuiltin;
    const st = centerInfo && centerInfo.status;
    const rev = (centerInfo && (centerInfo.activeRevision || centerInfo.lastGoodRevision)) || '';
    if (st === 'current') return `${S.centerCurrent} ${rev}`.trim();
    if (st === 'cached') return `${S.centerCached} ${rev}`.trim();
    if (st === 'blocked') return S.centerBlocked;
    return S.promptSourceHint;
  };
  const drawOther = () => {
    otherBox.replaceChildren();
    if (!data) return;
    otherBox.append(el('h2', 'jr-set-h2', S.other));
    otherBox.append(chipRow(
      S.promptSource, sourceHint(),
      [{ id: 'builtin', label: S.sources.builtin }, { id: 'center', label: S.sources.center }],
      draft.promptSource,
      (id) => {
        draft.promptSource = id;
        drawBody();
        drawOther();
      },
    ));
    if (draft.promptSource === 'center') {
      otherBox.append(el('div', 'jpe-status-bar is-warn', isZh
        ? '当前选择「外部提示词中心」：内置画风 / 出镜角色 / 极简提示词 / ComfyUI 默认负向已在中心模式下休眠并隐藏，可在「提示词规则」子页只读预览或导出。'
        : 'External Prompt Center selected: built-in style, cast, minimal and ComfyUI default negative fields are dormant and hidden.'));
    } else {
      otherBox.append(checkRow(S.minimal, S.minimalHint, draft.minimal, (v) => { draft.minimal = v; }));
      otherBox.append(field(S.style, S.styleHint, draft.style, (v) => { draft.style = v; }, ''));
      otherBox.append(field(S.cast, S.castHint, draft.cast, (v) => { draft.cast = v; }, ''));
      otherBox.append(field(S.styleCast, S.styleCastHint, draft.styleCast, (v) => { draft.styleCast = v; }, ''));
    }
    otherBox.append(field(S.castChance, S.castChanceHint, draft.castChance, (v) => { draft.castChance = v; }, ''));
    otherBox.append(checkRow(S.useRefs, S.useRefsHint, draft.useRefs, (v) => { draft.useRefs = v; drawOther(); }));
    if (draft.useRefs) {
      otherBox.append(areaRow(S.refs, S.refsHint, draft.refs, (v) => { draft.refs = v; }));
    }
    otherBox.append(chipRow(
      S.watermark, S.watermarkHint,
      [
        { id: 'auto', label: S.watermarks.auto },
        { id: 'off', label: S.watermarks.off },
        { id: 'crop', label: S.watermarks.crop },
      ],
      draft.watermark,
      (id) => { draft.watermark = id; drawOther(); },
    ));
    otherBox.append(field(
      S.timeout, S.timeoutHint, String(draft.timeoutSec || ''),
      (v) => { draft.timeoutSec = Math.max(0, Math.round(Number(v) || 0)); }, '0',
    ));
    const dirRow = el('div', 'jr-set-row');
    dirRow.append(el('span', 'jr-set-k', S.photoDir));
    const dirBox = el('div', 'jr-set-keybox');
    const dirInput = el('input', 'jr-set-v');
    dirInput.type = 'text';
    dirInput.spellcheck = false;
    dirInput.value = draft.photoDir || '';
    dirInput.addEventListener('input', () => { draft.photoDir = dirInput.value; }, { signal: ctx.signal });
    const pickDir = el('button', 'jr-btn', S.pickDir);
    pickDir.type = 'button';
    pickDir.addEventListener('click', () => {
      ctx.pickPath({ kind: 'directory' }).then((picked) => {
        if (!picked) return;
        draft.photoDir = picked;
        dirInput.value = picked;
      }).catch((e) => {
        status.textContent = `${S.pickFail}（${String((e && e.message) || e)}）`;
      });
    }, { signal: ctx.signal });
    dirBox.append(dirInput, pickDir);
    dirRow.append(dirBox);
    dirRow.append(el('span', 'jr-set-hint', S.photoDirHint));
    otherBox.append(dirRow);
  };
  const applySnapshot = (snap) => {
    data = snap;
    saveBtn.disabled = false;
    draft.protocol = data.protocol === 'comfyui' ? 'comfyui' : 'openai';
    draft.preset = data.preset || 'custom';
    const looksLocal = /127\.0\.0\.1|localhost|:8188|192\.168\./i.test(data.api || '');
    draft.api = { openai: '', comfyui: '' };
    draft.api[looksLocal ? 'comfyui' : 'openai'] = data.api || '';
    draft.model = data.model || '';
    draft.size = data.size || '';
    const snapDefault = (data.presets && data.presets[draft.preset]) || null;
    if (snapDefault) {
      const ownApis = draft.preset === 'qwen' ? QWEN_OFFICIAL_APIS : snapDefault.api;
      if (foreignPreset(draft.api.openai, ownApis)) draft.api.openai = '';
      if (foreignPreset(draft.model, snapDefault.model)) draft.model = '';
    }
    draft.workflow = data.workflow || '';
    draft.promptNode = data.promptNode || '';
    draft.negative = data.negative || '';
    draft.negativeNode = data.negativeNode || '';
    draft.minimal = Boolean(data.minimal);
    draft.style = data.style || '';
    draft.cast = data.cast || '';
    draft.styleCast = data.styleCast || '';
    draft.castChance = typeof data.castChance === 'number' ? String(data.castChance) : '';
    draft.useRefs = Boolean(data.useRefs);
    draft.refs = data.refs || '';
    draft.watermark = data.watermark || 'auto';
    draft.timeoutSec = Number(data.timeoutSec) || 0;
    draft.photoDir = data.photoDir || '';
    draft.promptSource = data.promptSource === 'center' ? 'center' : 'builtin';
    drawSeg();
    drawBody();
    drawOther();
    drawNote();
  };
  const loadCenter = async () => {
    try {
      centerInfo = await ctx.invoke('imagePromptCapabilities', []);
    } catch {
      centerInfo = null;
    }
    drawOther();
    onUpdated?.(centerInfo);
  };
  try {
    applySnapshot(await ctx.invoke('imageSettings'));
    void loadCenter();
  } catch (e) {
    saveBtn.disabled = true;
    bodyBox.replaceChildren(el('p', 'jr-empty', `${S.loadFail}${why(T, e)}`));
  }
  saveBtn.addEventListener('click', () => {
    const cloud = draft.protocol === 'openai';
    const api = (draft.api[draft.protocol] || '').trim();
    const values = { imageProtocol: draft.protocol };
    if (cloud) {
      values.imagePreset = draft.preset;
      values.imageApi = api;
      values.imageModel = draft.model.trim();
      values.imageSize = draft.size.trim();
      if (draft.key.trim()) values.imageKey = draft.key.trim();
    } else {
      values.imageApi = api;
      values.imageWorkflow = draft.workflow.trim();
      values.imagePromptNode = draft.promptNode.trim();
      if (draft.promptSource !== 'center') {
        values.comfyNegative = draft.negative.trim();
      }
      values.comfyNegativeNode = draft.negativeNode.trim();
    }
    if (draft.promptSource !== 'center') {
      values.imageMinimal = draft.minimal;
      values.imageStyle = draft.style.trim();
      values.imageCast = draft.cast.trim();
      values.imageStyleCast = draft.styleCast.trim();
    }
    if (draft.castChance.trim() !== '') {
      const n = Number(draft.castChance);
      if (Number.isFinite(n)) values.imageCastChance = Math.min(1, Math.max(0, n));
    }
    values.imageUseRefs = draft.useRefs;
    values.imageRefs = draft.refs.trim();
    values.imageWatermark = draft.watermark;
    values.imageTimeoutSec = draft.timeoutSec;
    values.photoDir = draft.photoDir.trim();
    values.imagePromptSource = draft.promptSource;

    saveBtn.disabled = true;
    status.textContent = S.saving;
    ctx.invoke('saveImageSettings', [values]).then((fresh) => {
      status.textContent = S.saved;
      applySnapshot(fresh);
      void loadCenter();
    }).catch((e) => {
      saveBtn.disabled = false;
      status.textContent = why(T, e);
    });
  }, { signal: ctx.signal });
}

const panels = {
    now: {
      async mount(ctx) {
        const T = text(ctx.language);
        const app = el('div', 'jr-app jr-now');
        ctx.root.append(app);

        const head = el('header', 'jr-head');
        const left = el('div', 'jr-head-left');
        const eyebrow = el('p', 'jr-eyebrow', T.eyebrow);
        /*
         * 版本徽章挂在标题那一行（2026-11-08 第二次改）。
         *
         * 原来它在页脚，Mr.Q 的原话是「放到标题上去，这里太不明显了」——
         * 页脚那行 11px、灰色，混在「日记 3 天 · 花销 1200」中间，等于没有。
         * 而版本号恰恰是他每次报障前要确认的第一个数。
         *
         * 三档：
         * - 有新版 → **实心胶囊**（强调色底 + 白字），一眼能看见；
         * - 就是最新 → 跟在标题后面，灰色小字；
         * - 查不到 → 同样只写自己的版本，不写「已是最新」（没确认就别说）。
         */
        const ver = el('span', 'jr-ver-tag', '');
        eyebrow.append(ver);
        const cityRow = el('div', 'jr-city-row');
        const city = el('h1', 'jr-city', '—');
        const cityWeather = el('span', 'jr-city-weather', '');
        cityWeather.hidden = true;
        cityRow.append(city, cityWeather);
        const sub = el('p', 'jr-sub', '');
        left.append(eyebrow, cityRow, sub);
        const right = el('div', 'jr-head-right');
        const status = el('span', 'jr-pill', '');
        const clock = el('div', 'jr-clock', '--:--');
        // 旅途那边的钟和你的钟差多少。倍速一开就必然不一样，
        // 只写「24× 速度」等于让用户自己心算 —— 而他要的正是「差多少」。
        const gap = el('div', 'jr-gap', '');
        right.append(status, clock, gap);
        head.append(left, right);

        const homeBox = el('section', 'jr-home');
        const conflictBox = el('section', 'jr-conflict');
        conflictBox.setAttribute('role', 'status');
        conflictBox.hidden = true;
        let followNotice = '';
        let homeHelpOpen = false;
        let meetOpen = false;
        let meetUrlRendered = '';
        let lastScheduleSnap = null;
        let lastSpotMode = 'free';
        const schedDirtyKeys = new Set();
        const alertBox = el('section', 'jr-alert');
        alertBox.setAttribute('role', 'alert');
        alertBox.hidden = true;
        /*
         * 「等待确认」。
         *
         * 放在最上面 —— 这是**唯一一件需要你动手的事**，压在引导和状态下面的
         * 话，可能会在家等一整天而没人看见那张卡片。
         */
        const returnBox = el('section', 'jr-ask jr-return-choice');
        returnBox.hidden = true;
        const askBox = el('section', 'jr-ask');
        const homeNote = el('p', 'jr-warn', '');
        const guide = el('section', 'jr-guide');
        const legBox = el('section', 'jr-leg');
        /*
         * 别人叫的车。
         *
         * 位置在行程卡**上方**：城际那段是「这一趟怎么走」，市里这段是「此刻在哪」，
         * 后者更急。没叫车时整块不占位（`hidden`），不留一个空框。
         */
        const errBanner = el('section', 'jr-poll-err');
        errBanner.setAttribute('role', 'alert');
        errBanner.hidden = true;
        const announceBox = el('section', 'jr-ask jr-announce');
        announceBox.hidden = true;
        const rideBox = el('section', 'jr-ride');
        const commuteBox = el('section', 'jr-commute jr-ride');
        const factsCard = el('section', 'jr-summary');
        const factsHead = el('div', 'jr-sec-head');
        factsHead.append(el('h2', 'jr-next-title', T.summaryTitle));
        const facts = el('div', 'jr-facts');
        factsCard.append(factsHead, facts);
        const nextBox = el('section', 'jr-next');
        // 碰面：没配服务器时才出现的折叠引导块。配了就只剩摘要那排事实，不再解释功能。
        const meetBox = el('section', 'jr-meet');
        const foot = el('footer', 'jr-foot');
        // 反馈那一栏单独一个插槽：配了邮箱才有内容，没配就是空的，
        // 不留一个点了没反应的按钮在那儿。
        const fbSlot = el('div', 'jr-fb-slot');
        /* 灯说明放在最底下 —— 用户是「看到灰点、滚下来找答案」才需要它。 */
        const helpBox = lampsHelp(T);

        /*
         * 我们一起定的行程（2026-12-05）。
         *
         * 只写意向，不给「立刻送去」—— 那条判据在后端 panelInvoke 的注释里：
         * 没人在设置页点一下就能替桌宠决定去哪。城市名交给后端按城市表校验。
         */
        const planBox = el('section', 'jr-plan');
        const planHead = el('div', 'jr-sec-head');
        const planCount = el('span', 'jr-sec-meta', '');
        planHead.append(el('h2', 'jr-plan-title', T.planTitle), planCount);
        const planList = el('div', 'jr-plan-list');
        const planForm = el('div', 'jr-plan-form');
        const planCity = el('input', 'jr-plan-in jr-plan-city');
        planCity.type = 'text';
        planCity.placeholder = T.planCityPh;
        planCity.setAttribute('aria-label', T.planCityPh);
        const planDays = el('input', 'jr-plan-in jr-plan-num');
        planDays.type = 'number';
        planDays.min = '0';
        planDays.max = '90';
        planDays.placeholder = T.planDaysPh;
        planDays.setAttribute('aria-label', T.planDaysPh);
        const planSpot = el('input', 'jr-plan-in jr-plan-spot');
        planSpot.type = 'text';
        planSpot.placeholder = T.planSpotPh;
        planSpot.setAttribute('aria-label', T.planSpotPh);
        const planAdd = el('button', 'jr-plan-add', T.planAdd);
        planAdd.type = 'button';
        const planMsg = el('p', 'jr-plan-msg', '');
        planMsg.setAttribute('role', 'status');
        planForm.append(planCity, planDays, planSpot, planAdd);
        planBox.append(planHead, planList, planForm, planMsg);

        /* ---- 宽屏双栏核心区：主栏时间线在前，侧栏共同行程与旅途摘要在右 ---- */
        const coreGrid = el('div', 'jr-core');
        const coreMain = el('div', 'jr-core-main');
        const coreSide = el('div', 'jr-core-side');
        coreMain.append(nextBox);
        coreSide.append(planBox, factsCard);
        coreGrid.append(coreMain, coreSide);

        /* ---- 作息与三餐时间（单 30）：下移至核心双栏下方，默认收起为紧凑抽屉，不丢草稿/焦点/滚动 ---- */
        const schedDetails = el('details', 'jr-drawer jr-sched-drawer');
        const schedSummary = el('summary', 'jr-drawer-sum');
        const schedSumTitle = el('span', 'jr-drawer-title', T.scheduleTitle);
        const schedSumMeta = el('span', 'jr-drawer-meta');
        const schedSumText = el('span', 'jr-drawer-val', '');
        const schedDirtyTag = el('span', 'jr-drawer-dirty', T.schedDirty);
        schedDirtyTag.hidden = true;
        const schedChev = el('span', 'jr-drawer-chev', T.drawerOpen);
        schedSumMeta.append(schedDirtyTag, schedSumText, schedChev);
        schedSummary.append(schedSumTitle, schedSumMeta);
        schedDetails.addEventListener('toggle', () => {
          schedChev.textContent = schedDetails.open ? T.drawerClose : T.drawerOpen;
        }, { signal: ctx.signal });

        const schedBox = el('div', 'jr-schedule');
        const schedFields = [
          ['wakeHour', T.scheduleWake],
          ['sleepHour', T.scheduleSleep],
          ['breakfastHour', T.scheduleBreakfast],
          ['lunchHour', T.scheduleLunch],
          ['dinnerHour', T.scheduleDinner],
        ];
        const schedInputs = {};
        const schedGrid = el('div', 'jr-schedule-grid');
        const schedClock = (h) => {
          const norm = ((Number(h) % 24) + 24) % 24;
          const whole = Math.floor(norm);
          const mins = Math.round((norm - whole) * 60);
          const hh = mins === 60 ? (whole + 1) % 24 : whole;
          const mm = mins === 60 ? 0 : mins;
          return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        };
        const syncSchedSummary = () => {
          const wakeVal = lastScheduleSnap ? schedClock(lastScheduleSnap.wakeHour) : '07:00';
          const sleepVal = lastScheduleSnap ? schedClock(lastScheduleSnap.sleepHour) : '23:00';
          const modeShort = lastSpotMode === 'auto' ? T.schedModeShortAuto : T.schedModeShortFree;
          schedSumText.textContent = fill(T.schedSummary(wakeVal, sleepVal, modeShort), {});
          const dirty = schedDirtyKeys.size > 0;
          schedDirtyTag.hidden = !dirty;
          schedDetails.dataset.dirty = dirty ? '1' : '0';
        };
        for (const [key, label] of schedFields) {
          const item = el('label', 'jr-schedule-item');
          const inp = el('input', 'jr-schedule-in');
          inp.type = 'text';
          inp.inputMode = 'decimal';
          inp.name = key;
          inp.placeholder = '07:00';
          inp.addEventListener('input', () => {
            schedDirtyKeys.add(key);
            syncSchedSummary();
          }, { signal: ctx.signal });
          item.append(el('span', 'jr-schedule-label', label), inp);
          schedGrid.append(item);
          schedInputs[key] = inp;
        }
        /* 单 33：景点排布模式开关（free 由鱼自行排布 / auto 自动排满），随作息保存。 */
        const spotModeItem = el('label', 'jr-schedule-item');
        const spotModeSel = el('select', 'jr-schedule-in');
        spotModeSel.name = 'spotSchedulingMode';
        const spotModeFreeOpt = el('option', '', T.spotModeFree);
        spotModeFreeOpt.value = 'free';
        const spotModeAutoOpt = el('option', '', T.spotModeAuto);
        spotModeAutoOpt.value = 'auto';
        spotModeSel.append(spotModeFreeOpt, spotModeAutoOpt);
        spotModeSel.addEventListener('change', () => {
          schedDirtyKeys.add('spotSchedulingMode');
          syncSchedSummary();
        }, { signal: ctx.signal });
        spotModeItem.append(el('span', 'jr-schedule-label', T.spotSchedulingMode), spotModeSel);
        schedGrid.append(spotModeItem);
        const schedActions = el('div', 'jr-schedule-actions');
        const schedSave = el('button', 'jr-btn jr-btn-primary', T.scheduleSave);
        schedSave.type = 'button';
        const schedMsg = el('p', 'jr-schedule-msg', '');
        schedMsg.setAttribute('role', 'status');
        schedActions.append(schedSave, schedMsg);
        schedBox.append(
          el('p', 'jr-meet-lead', T.scheduleHint),
          schedGrid,
          schedActions,
        );
        schedDetails.append(schedSummary, schedBox);

        schedSave.addEventListener('click', () => {
          const patch = { spotSchedulingMode: spotModeSel.value === 'auto' ? 'auto' : 'free' };
          for (const [key] of schedFields) {
            const raw = String(schedInputs[key].value || '').trim();
            if (!raw) continue;
            const hm = /^(\d{1,2}):(\d{2})$/.exec(raw);
            if (hm) {
              const h = Number(hm[1]);
              const m = Number(hm[2]);
              if (!(h >= 0 && h <= 26 && m >= 0 && m < 60)) {
                schedMsg.dataset.tone = 'bad';
                schedMsg.textContent = `${T.scheduleFail}${raw}`;
                return;
              }
            } else if (!Number.isFinite(Number(raw))) {
              schedMsg.dataset.tone = 'bad';
              schedMsg.textContent = `${T.scheduleFail}${raw}`;
              return;
            }
            patch[key] = raw;
          }
          schedSave.disabled = true;
          schedSave.textContent = T.scheduleSaving;
          ctx.invoke('saveSchedule', [patch])
            .then((res) => {
              schedDirtyKeys.clear();
              schedMsg.dataset.tone = 'ok';
              schedMsg.textContent = (res && res.message) || T.scheduleSaved;
              return load();
            })
            .catch((e) => {
              schedMsg.dataset.tone = 'bad';
              schedMsg.textContent = `${T.scheduleFail}${why(T, e)}`;
            })
            .finally(() => { schedSave.disabled = false; schedSave.textContent = T.scheduleSave; });
        }, { signal: ctx.signal });

        planAdd.addEventListener('click', () => {
          const city = planCity.value.trim();
          if (!city) {
            planMsg.dataset.tone = 'bad';
            planMsg.textContent = T.planNeedCity;
            planCity.focus();
            return;
          }
          const spot = planSpot.value.trim();
          if (spot.length > 60) {
            planMsg.dataset.tone = 'bad';
            planMsg.textContent = T.tooLong(T === TEXT.zh ? '景点' : 'the sight', 60);
            planSpot.focus();
            return;
          }
          planAdd.disabled = true;
          ctx.invoke('ownerPlanAdd', [{ city, days: Number(planDays.value) || 0, spot }])
            .then((s) => {
              planMsg.dataset.tone = 'ok';
              planMsg.textContent = T.planAdded;
              planCity.value = '';
              planSpot.value = '';
              planDays.value = '';
              render(s);
            })
            .catch((e) => {
              planMsg.dataset.tone = 'bad';
              planMsg.textContent = (e && e.message) || T.planFail;
            })
            .finally(() => { planAdd.disabled = false; });
        }, { signal: ctx.signal });

        const toolsBand = el('div', 'jr-tools');
        toolsBand.append(schedDetails, meetBox);

        app.append(head, errBanner, conflictBox, alertBox, returnBox, askBox, announceBox, homeBox, rideBox, commuteBox, guide, legBox, coreGrid, toolsBand, helpBox, foot, fbSlot);

        const showError = (e) => {
          errBanner.replaceChildren(el('p', 'jr-alert-title', T.actionFailed),
            el('p', 'jr-alert-body', e?.message || why(T, e)));
          errBanner.hidden = false;
        };
        const bindMode = (select, key, current) => {
          select.addEventListener('change', async () => {
            if (typeof ctx.setConfig !== 'function') return;
            select.disabled = true;
            try {
              await ctx.setConfig('journey.pace', { [key]: select.value });
            } catch (e) {
              select.value = current;
              select.disabled = false;
              showError(e);
              return;
            }
            try { render(await ctx.invoke('snapshot')); }
            catch (e) { select.disabled = false; showError(e); }
          }, { signal: ctx.signal });
        };
        let revision = 0;
        const render = (s) => {
          ++revision;
          const prevActive = typeof document !== 'undefined' ? document.activeElement : null;
          const gapFocusTag = prevActive && gap.contains?.(prevActive) ? prevActive.className : '';
          const homeFocusTag = prevActive && homeBox.contains?.(prevActive) ? prevActive.tagName : '';
          const homeFocusCls = prevActive && homeBox.contains?.(prevActive) ? prevActive.className : '';
          errBanner.hidden = true;
          errBanner.replaceChildren();
          app.dataset.mode = s.mode;
          if (s.schedule) {
            lastScheduleSnap = s.schedule;
            for (const [key] of schedFields) {
              const inp = schedInputs[key];
              if (!schedDirtyKeys.has(key) && document.activeElement !== inp) inp.value = schedClock(s.schedule[key]);
            }
          }
          lastSpotMode = s.spotSchedulingMode === 'auto' ? 'auto' : 'free';
          if (!schedDirtyKeys.has('spotSchedulingMode') && document.activeElement !== spotModeSel) {
            spotModeSel.value = lastSpotMode;
          }
          syncSchedSummary();
          /*
           * 版本徽章。`dataset.new` 同时是样式开关和可测标记 ——
           * CSS 里 `[data-new="1"]` 换成实心胶囊。
           */
          const hasNew = Boolean(s.versionOutdated && s.latestVersion);
          ver.dataset.new = hasNew ? '1' : '0';
          /*
           * 常驻时前面加个「·」—— eyebrow 本身是「此刻概览」，
           * 直接接 `v1.0.2` 会读成「此刻概览版本」，加个分隔号才像附注。
           */
          ver.textContent = hasNew
            ? fmt2(T.verNew, s.version, s.latestVersion)
            : fmt2(T.verSelf, s.version, '');
          /* title 里也有占位符，要一起替换 —— 直接塞 `T.verHint` 出来是「本机 {v}」。 */
          ver.title = hasNew ? fmt2(T.verHint, s.version, s.latestVersion) : '';
          city.textContent = s.place.name;
          const weather = (s.weather || '').trim().replace(/^天气：/, '').trim();
          cityWeather.textContent = weather || (s.weatherOutOfRange ? T.weatherOut : '');
          cityWeather.hidden = !cityWeather.textContent;
          // 「兰州 · 家在石家庄」是对的，「兰州 · 从石家庄出发」读起来就是矛盾 ——
          // 前者说的是「现在人在哪儿 + 家在哪」，后者听起来像「从石家庄走过来」。
          sub.textContent = [s.place.region, fmt(T.homeAt, s.home), fmt(T.speed, s.speed)]
            .filter(Boolean).join(' · ');
          clock.textContent = s.clock;

          /* 共同行程：只读展示 + 删除；「加」在上面那张表单里。 */
          planList.replaceChildren();
          const plans = Array.isArray(s.ownerPlans) ? s.ownerPlans : [];
          planCount.textContent = plans.length ? T.planCount(plans.length) : '';
          if (!plans.length) {
            planList.append(el('p', 'jr-plan-empty', T.planEmpty));
          } else {
            for (const p of plans) {
              const row = el('div', 'jr-plan-row');
              const bits = [
                p.cityName,
                p.days > 0 ? T.planDays(p.days) : '',
                p.spot || '',
                p.note ? `「${p.note}」` : '',
              ].filter(Boolean);
              row.append(el('span', 'jr-plan-text', displayText(T, bits.join(' · '))));
              const del = el('button', 'jr-plan-del', T.planDel);
              del.type = 'button';
              del.addEventListener('click', () => {
                ctx.invoke('ownerPlanRemove', [{ id: p.id }])
                  .then(render)
                  .catch((e) => {
                    planMsg.dataset.tone = 'bad';
                    planMsg.textContent = (e && e.message) || T.planFail;
                  });
              });
              row.append(del);
              planList.append(row);
            }
          }

          /*
           * 目的地那边的时区 +（真的跑偏了才说的）偏离量。
           *
           * 2026-11-02 由 Mr.Q 改：原来这一行只写「比你快 1 天 21 小时」再挂个同步按钮，
           * 他说「这个同步是不是没什么意义」—— 他说的对，但不是同步没用，是**触发门槛太低**：
           * 差一分钟也给按钮，按下去什么都不会变；而「比你快 X」这种话离开了倍速的上下文
           * 读起来就像界面算错了。
           *
           * 现在：**时区常显**（稳定、扫一眼就知道那边几点），
           * 只有旅途日期和真实时间拉开到一天以上、或者天气已经超出预报窗口，才补一句漂移
           * 并给出「同步」。功能没删，只是不再天天杵在那儿。
           */
          /*
           * **同步按钮的门槛从「一天」降到「一分钟」（2026-11-11，Mr.Q）。**
           *
           * 原来只有偏离超过一天、或者天气超出预报窗口才给这个按钮。
           * 而用户最常遇到的是：把倍速调到 24x 跑了一会儿，旅途时间飞出去几小时，
           * 再调回 1x 也追不回来 —— **这几小时的偏差在界面上是隐形的**，
           * 按钮不出现，他根本不知道有这个功能。
           *
           * 24x 下每过 3 秒就偏 1 分钟，所以 60 秒这个门槛等于「调过倍速就会露出来」，
           * 正常 1x 跑着不会杵一个没用的按钮在那儿。
           */
          const drift = Number(s.clockDriftMs) || 0;
          const wayOff = Math.abs(drift) >= 86_400_000;
          const anyDrift = Math.abs(drift) >= 60_000;
          gap.replaceChildren();
          if (s.tzLabel) gap.append(el('span', 'jr-gap-text', s.tzLabel));
          if (wayOff) gap.append(el('span', 'jr-gap-drift', driftText(T, drift)));
          if (!gap.children.length) gap.append(el('span', 'jr-gap-text', driftText(T, drift)));
          if (anyDrift || wayOff || s.weatherOutOfRange) {
            const syncBtn = el('button', 'jr-sync', T.sync);
            syncBtn.type = 'button';
            syncBtn.title = T.syncTitle;
            syncBtn.addEventListener('click', () => {
              syncBtn.disabled = true;
              syncBtn.textContent = T.syncing;
              ctx.invoke('syncClock').then(render).catch((e) => {
                showError(e);
                syncBtn.disabled = false;
                syncBtn.textContent = T.sync;
              });
            }, { signal: ctx.signal });
            gap.append(syncBtn);
          }
          /*
           * 踏上归途。
           *
           * 面板上不给「去某地」的按钮 —— 那是替桌宠做决定；但「回来」不一样，
           * 这一趟本来就是你放出去的，有权收回来。
           * 已经在往回走的时候按钮留着但禁用，比直接消失好：
           * 消失会让人以为点了没生效。
           */
          /*
           * 倍速调快了之后，得有路回来。
           *
           * 2026-11-03 Mr.Q：「如果用户调倍速把宠物的时间调得过快了，得加一个把宠物时间
           * 调整回来的按钮」。设置页能改，但那要先想起来自己改过、再找到那个设置项。
           * 面板上直接给一个，两件事一起做：**倍速回 1×，日子拉回此刻**。
           */
          if (Number(s.speed) > 1) {
            const slowBtn = el('button', 'jr-recall', T.resetSpeed);
            slowBtn.type = 'button';
            slowBtn.title = T.resetSpeedTitle;
            slowBtn.addEventListener('click', () => {
              slowBtn.disabled = true;
              ctx.setConfig('journey.pace', { 'worlds.journey.speed': 1 })
                .then(() => ctx.invoke('syncClock'))
                .then(render)
                .catch((e) => { slowBtn.disabled = false; showError(e); });
            }, { signal: ctx.signal });
            gap.append(slowBtn);
          }
          if (s.mode !== 'home') {
            const modeSel = el('select', 'jr-recall');
            modeSel.title = T.returnModeLabel;
            const curMode = s.returnHomeMode === 'travel' || s.returnHomeMode === 'instant' ? s.returnHomeMode : 'ask';
            for (const [val, lbl] of [
              ['ask', T.returnModeAsk],
              ['travel', T.returnModeTravel],
              ['instant', T.returnModeInstant],
            ]) {
              const opt = document.createElement('option');
              opt.value = val;
              opt.textContent = lbl;
              if (val === curMode) opt.selected = true;
              modeSel.append(opt);
            }
            bindMode(modeSel, 'worlds.journey.returnHomeMode', curMode);
            modeSel.disabled = !!s.pendingReturnChoice;
            gap.append(modeSel);

            const backBtn = el('button', 'jr-recall', s.returning ? T.returning : T.returnHome);
            backBtn.type = 'button';
            backBtn.title = curMode === 'ask' ? T.returnAskTitle : curMode === 'instant' ? T.returnInstantTitle : T.returnTitle;
            backBtn.disabled = !!s.returning || !!s.pendingReturnChoice;
            backBtn.addEventListener('click', () => {
              backBtn.disabled = true;
              backBtn.textContent = T.returning;
              ctx.invoke('returnHome').then(render).catch((e) => {
                showError(e);
                backBtn.disabled = false;
                backBtn.textContent = T.returnHome;
              });
            }, { signal: ctx.signal });
            gap.append(backBtn);

            if (s.homeChanged && s.home) {
              const newHomeLabel = fill(T.returnToNewHome, { city: s.home });
              const toNewHomeBtn = el('button', 'jr-recall jr-recall-newhome', newHomeLabel);
              toNewHomeBtn.type = 'button';
              toNewHomeBtn.title = T.returnToNewHomeTitle;
              toNewHomeBtn.disabled = !!s.pendingReturnChoice;
              toNewHomeBtn.addEventListener('click', () => {
                toNewHomeBtn.disabled = true;
                toNewHomeBtn.textContent = T.returningToNewHome;
                const modeArg = modeSel.value === 'travel' || modeSel.value === 'instant' ? modeSel.value : undefined;
                ctx.invoke('returnToNewHome', modeArg ? [modeArg] : []).then(render).catch((e) => {
                  toNewHomeBtn.disabled = false;
                  toNewHomeBtn.textContent = newHomeLabel;
                  showError(e);
                });
              }, { signal: ctx.signal });
              gap.append(toNewHomeBtn);
            }
          }
          status.textContent = T[STATUS_KEY[s.mode] || 'statusUnknown'];
          status.dataset.mode = s.mode;

          /* ---- 出发地硬覆盖鱼生常住城警示条 ---- */
          conflictBox.replaceChildren();
          if (s.homeConflict && s.homeConflict.cfgHome && s.homeConflict.lifeHome) {
            followNotice = '';
            conflictBox.hidden = false;
            conflictBox.dataset.kind = 'warn';
            const row = el('div', 'jr-conflict-row');
            const textWrap = el('div', 'jr-conflict-text');
            textWrap.append(
              el('p', 'jr-conflict-title', T.homeConflictTitle),
              el('p', 'jr-conflict-body', fill(T.homeConflictBody, {
                cfg: s.homeConflict.cfgHome,
                life: s.homeConflict.lifeHome,
              })),
            );
            const btnLabel = fill(T.followLifeHomeBtn, { city: s.homeConflict.lifeHome });
            const followBtn = el('button', 'jr-conflict-btn', btnLabel);
            followBtn.type = 'button';
            followBtn.addEventListener('click', () => {
              followBtn.disabled = true;
              followBtn.textContent = T.followLifeHomeDoing;
              ctx.invoke('followLifeHome').then((res) => {
                followNotice = (res && typeof res.followLifeHomeNotice === 'string' && res.followLifeHomeNotice)
                  ? res.followLifeHomeNotice
                  : T.followLifeHomeDone;
                render(res);
              }).catch((e) => {
                followBtn.disabled = false;
                followBtn.textContent = btnLabel;
                errBanner.replaceChildren(
                  el('p', 'jr-alert-title', T.followLifeHomeFail),
                  el('p', 'jr-alert-body', (e && e.message) ? String(e.message) : why(T, e)),
                );
                errBanner.hidden = false;
              });
            }, { signal: ctx.signal });
            row.append(textWrap, followBtn);
            conflictBox.append(row);
          } else if (followNotice) {
            conflictBox.hidden = false;
            conflictBox.dataset.kind = 'done';
            const row = el('div', 'jr-conflict-row');
            const textWrap = el('div', 'jr-conflict-text');
            textWrap.append(el('p', 'jr-conflict-body', followNotice));
            const okBtn = el('button', 'jr-conflict-btn', T.homeConflictDismiss);
            okBtn.type = 'button';
            okBtn.addEventListener('click', () => {
              followNotice = '';
              conflictBox.hidden = true;
              conflictBox.replaceChildren();
            }, { signal: ctx.signal });
            row.append(textWrap, okBtn);
            conflictBox.append(row);
          } else {
            conflictBox.hidden = true;
            delete conflictBox.dataset.kind;
          }

          returnBox.replaceChildren();
          const choice = s.pendingReturnChoice;
          returnBox.hidden = !choice;
          if (choice) {
            returnBox.append(el('p', 'jr-ask-line', fill(T.returnChoose, { city: choice.home })));
            const row = el('div', 'jr-ask-row');
            for (const [value, label] of [['travel', T.returnTravel], ['instant', T.returnInstant], ['cancel', T.returnCancel]]) {
              const button = el('button', 'jr-btn', label);
              button.type = 'button';
              button.addEventListener('click', async () => {
                for (const b of row.children) b.disabled = true;
                try { render(await ctx.invoke('answerReturn', [choice.id, value])); }
                catch (e) {
                  for (const b of row.children) b.disabled = false;
                  showError(e);
                }
              }, { signal: ctx.signal });
              row.append(button);
            }
            returnBox.append(row);
          }

          /* ---- 等待确认 ---- */
          askBox.replaceChildren();
          askBox.hidden = !s.ask && !s.askError;
          if (s.ask) {
            // 原话直接贴出 —— 面板不该另写一套口径，那是另一张嘴。
            askBox.append(el('p', 'jr-ask-eyebrow', T.askTitle));
            askBox.append(el('p', 'jr-ask-line', displayText(T, s.ask.line)));
            const row = el('div', 'jr-ask-row');
            const yes = el('button', 'jr-btn jr-btn-primary', T.askGo);
            const no = el('button', 'jr-btn', T.askNo);
            yes.type = 'button';
            no.type = 'button';
            const meta = {
              askId: s.ask.askId,
              kind: s.ask.kind,
              cityId: s.ask.cityId,
              pledgeInviteId: s.ask.pledgeInviteId ?? null,
            };
            const answer = (ok) => {
              // 两个一起锁：连点两下会在服务端产生「又去又不去」的两次调用。
              yes.disabled = true;
              no.disabled = true;
              ctx.invoke('answerAsk', [ok, meta]).then(render).catch((e) => {
                showError(e);
                yes.disabled = false;
                no.disabled = false;
              });
            };
            yes.addEventListener('click', () => answer(true), { signal: ctx.signal });
            no.addEventListener('click', () => answer(false), { signal: ctx.signal });
            row.append(yes, no);
            askBox.append(row, el('p', 'jr-ask-hint', s.askError || T.askHint));
          } else if (s.askError) {
            askBox.append(el('p', 'jr-ask-hint', s.askError));
          }

          /* ---- 明天动身的预约 ---- */
          announceBox.replaceChildren();
          announceBox.hidden = !(s.announce && s.mode !== 'home');
          if (s.announce && s.mode !== 'home') {
            announceBox.append(el('p', 'jr-ask-eyebrow', T.announceTitle));
            const lineText = T.announceTo.replace('{city}', s.announce.city)
              + (s.announce.mode ? ` · ${T.announceMode.replace('{mode}', s.announce.mode)}` : '');
            announceBox.append(el('p', 'jr-ask-line', lineText));
            announceBox.append(el('p', 'jr-ask-hint', T.announceOn.replace('{on}', s.announce.on)));
          }

          /* ---- 引导 ---- */
          guide.replaceChildren();
          guide.hidden = !!s.guideSeen;
          if (!s.guideSeen) {
            const title = el('h2', 'jr-guide-title', T.guideTitle);
            const steps = el('div', 'jr-guide-grid');
            [
              [T.guide1Title, T.guide1Body],
              [T.guide2Title, T.guide2Body],
              [T.guide3Title, T.guide3Body],
            ].forEach(([h, b], i) => {
              const card = el('article', 'jr-guide-card');
              card.append(el('span', 'jr-guide-num', String(i + 1)));
              card.append(el('h3', null, h));
              card.append(rich(el('p', null, ''), b));
              steps.append(card);
            });
            const done = el('button', 'jr-btn jr-btn-primary', T.guideDismiss);
            done.type = 'button';
            done.addEventListener('click', () => {
              done.disabled = true;
              ctx.invoke('dismissGuide').then(render).catch((e) => { done.disabled = false; showError(e); });
            }, { signal: ctx.signal });
            guide.append(title, steps, done);
          }

          /* ---- 当前在家：开关 + 出发按钮 ---- */
          homeBox.replaceChildren();
          homeNote.textContent = s.pendingDepartCity ? fill(T.departQueued, { city: s.pendingDepartCity }) : '';
          homeBox.hidden = s.mode !== 'home';
          if (s.mode === 'home') {
            const fallbackModeOptions = [
              { value: 'pet_decide', label: '由鱼自主决定' },
              { value: 'ask_user', label: '出发前先问我' },
              { value: 'auto', label: '按天自动发车（旧模式）' },
            ];
            const modeOptions = Array.isArray(s.departModeOptions) && s.departModeOptions.length
              ? s.departModeOptions
              : fallbackModeOptions;
            const currentMode = s.departMode || 'pet_decide';
            const currentModeLabel = s.departModeLabel
              || modeOptions.find((o) => o.value === currentMode)?.label
              || '由鱼自主决定';
            const modeHint = currentMode === 'ask_user'
              ? T.departModeHintAsk
              : currentMode === 'auto'
                ? T.departModeHintAuto
                : T.departModeHintPet;
            homeBox.append(el('h2', 'jr-next-title', T.homeTitle));

            const modeRow = el('div', 'jr-home-actions');
            modeRow.append(el('span', 'jr-toggle-text', T.departModeLabel));
            const modeSel = el('select', 'jr-recall');
            modeSel.title = modeHint;
            modeSel.setAttribute('aria-label', `${T.departModeLabel}${T.departModeHelpSep}${currentModeLabel}`);
            for (const opt of modeOptions) {
              const o = document.createElement('option');
              o.value = String(opt.value);
              o.textContent = String(opt.label);
              if (opt.value === currentMode) o.selected = true;
              modeSel.append(o);
            }
            bindMode(modeSel, 'worlds.journey.departMode', currentMode);
            modeRow.append(modeSel);
            homeBox.append(modeRow);
            homeBox.append(el('p', 'jr-hint', modeHint));

            const modeHelp = el('details', 'jr-help jr-mode-help');
            modeHelp.open = homeHelpOpen;
            modeHelp.addEventListener('toggle', () => { homeHelpOpen = modeHelp.open; }, { signal: ctx.signal });
            const modeSum = el('summary', null, T.departModeHelpMark);
            modeSum.dataset.hint = T.departModeHelpHint;
            modeSum.setAttribute('aria-label', T.departModeHelpAria);
            modeSum.setAttribute('title', T.departModeHelpAria);
            modeHelp.append(modeSum);
            modeHelp.append(el('p', 'jr-help-which', T.departModeHelpTitle));
            const helpList = el('ul');
            for (const opt of modeOptions) {
              const helpBody = opt.value === 'pet_decide'
                ? T.departModeHelpPet
                : opt.value === 'ask_user'
                  ? T.departModeHelpAsk
                  : opt.value === 'auto'
                    ? T.departModeHelpAuto
                    : '';
              if (!helpBody) continue;
              const li = el('li');
              li.append(el('b', null, String(opt.label)), document.createTextNode(T.departModeHelpSep + helpBody));
              helpList.append(li);
            }
            if (helpList.children.length) modeHelp.append(helpList);
            homeBox.append(modeHelp);

            // 「出发前先问我」给手动发车按钮；另两档由鱼自己决定/按天自动。
            if (currentMode === 'ask_user') {
              const go = el('button', 'jr-btn jr-btn-primary', T.departBtn);
              go.type = 'button';
              go.disabled = !s.canDepart;
              go.addEventListener('click', () => {
                go.disabled = true;
                ctx.invoke('depart')
                  .then(render)
                  .catch((e) => { homeNote.textContent = `${T.departErr}${e && e.message ? `：${e.message}` : ''}${s.pendingDepartCity ? fill(T.departQueued, { city: s.pendingDepartCity }) : ''}`; })
                  .finally(() => { go.textContent = T.departBtn; go.disabled = !s.canDepart; });
              }, { signal: ctx.signal });
              const hint = el('p', 'jr-hint', '');
              hint.textContent = s.restUntil
                ? fmt(T.departRest, s.restUntil)
                : s.canDepart ? T.departWait : T.departBusy;
              const row = el('div', 'jr-home-actions');
              row.append(go, hint);
              homeBox.append(row);
            }
            homeBox.append(homeNote);
          }

          /* ---- 正在打车 ---- */
          /*
           * 不跑本地倒计时。`secondsToPickup` 是轮询拿到的那一刻的值，
           * 自己再起一个定时器递减，会和下一次轮询对不上 —— 进度条一抖一抖，
           * 而且面板切到后台时 setInterval 会被节流，回来就是错的数。
           */
          rideBox.replaceChildren();
          rideBox.hidden = !s.ride;
          if (s.ride) {
            const r = s.ride;
            const top = el('div', 'jr-leg-top');
            /*
             * 起点终点**可能是空的**：包车订单很多时候只报车型和车费，
             * 不写「从哪到哪」。空着就整行不画 —— 画出来是一条光秃秃的「→」。
             */
            if (r.from || r.to) top.append(el('span', 'jr-leg-route', `${r.from || ''} → ${r.to || ''}`));
            if (r.car || r.plate) top.append(el('span', 'jr-leg-mode', [r.car, r.plate].filter(Boolean).join(' · ')));
            const bar = el('div', 'jr-bar');
            const fill = el('div', 'jr-bar-fill');
            fill.style.width = `${Math.max(0, Math.min(100, r.progress || 0))}%`;
            bar.append(fill);
            const meta = el('div', 'jr-leg-meta');
            const mins = (sec) => Math.max(1, Math.round((sec || 0) / 60));
            /*
             * 包车一跑就是几小时（`secondsToDropoff` 可能一万多秒），
             * 直接印「还有 245 分钟」没人算得过来 —— 过了一小时就换成时+分。
             */
            const left = (sec) => {
              const m = mins(sec);
              if (m < 60) return `${m} 分钟`;
              const h = Math.floor(m / 60);
              const r2 = m % 60;
              return r2 ? `${h} 小时 ${r2} 分` : `${h} 小时`;
            };
            meta.append(el('span', null, r.status === 'in_trip'
              ? fmt(T.rideDropoff, left(r.secondsToDropoff))
              : fmt(T.ridePickup, mins(r.secondsToPickup))));
            meta.append(el('span', null, `${T.rideFare} ${r.fare}`));
            const title = el('div', 'jr-leg-top');
            /*
             * 包车和叫车分开写（2026-11-11，鱼鱼出行来信）。
             *
             * 只有 `service === 'charter'` 才算包车；缺字段、空串、没见过的值
             * 一律当叫车 —— 旧版文件不用迁移。
             */
            title.append(el('span', 'jr-leg-mode',
              // 城市名空着就不带那个「·」—— 末尾挂一个分隔号比不写更难看。
              r.cityName
                ? `${r.service === 'charter' ? T.rideCharterTitle : T.rideTitle} · ${r.cityName}`
                : `${r.service === 'charter' ? T.rideCharterTitle : T.rideTitle}`));
            rideBox.append(title, top, bar, meta);
          }

          /* ---- 城内通勤进度（走路 / 骑自行车 / 电瓶车 / 公交 / 地铁 / 打车 / 自驾 / 包车 / 渡船） ---- */
          commuteBox.replaceChildren();
          const showCommute = Boolean(s.onWay && !s.ride);
          commuteBox.hidden = !showCommute;
          if (showCommute) {
            const w = s.onWay;
            const pct = Math.max(0, Math.min(100, Math.round(Number(w.progress ?? 0))));
            const title = el('div', 'jr-leg-top');
            title.append(el('span', 'jr-leg-mode', w.mode ? `${T.commuteTitle} · ${w.mode}` : T.commuteTitle));
            if (w.departAt && w.arriveAt) {
              title.append(el('span', 'jr-leg-mode', `${w.departAt} → ${w.arriveAt}`));
            }
            const top = el('div', 'jr-leg-top');
            const routeText = (w.from && w.to) ? `${w.from} → ${w.to}` : (w.what || '');
            if (routeText) top.append(el('span', 'jr-leg-route', routeText));
            const bar = el('div', 'jr-bar');
            const barFill = el('div', 'jr-bar-fill');
            barFill.style.width = `${pct}%`;
            bar.append(barFill);
            const meta = el('div', 'jr-leg-meta');
            meta.append(el('span', null, `${pct}%`));
            const leftPart = fmt(T.commuteLeft, Math.max(1, Math.round(Number(w.leftMin || 1))));
            const totalPart = Number(w.totalMin) > 0 ? ` · ${fmt(T.commuteTotal, Math.round(Number(w.totalMin)))}` : '';
            meta.append(el('span', null, `${leftPart}${totalPart}`));
            if (w.arriveAt) meta.append(el('span', null, fill(T.commuteEta, { t: w.arriveAt })));
            commuteBox.append(title, top, bar, meta);
          }

          /* ---- 在路上 ---- */
          legBox.replaceChildren();
          legBox.hidden = !s.leg;
          if (s.leg) {
            const top = el('div', 'jr-leg-top');
            top.append(el('span', 'jr-leg-route', `${s.leg.from} → ${s.leg.to}`));
            let legLabel = s.leg.code || s.leg.mode || '';
            if (s.leg.seat && !legLabel.includes(s.leg.seat)) {
              legLabel = legLabel ? `${legLabel} · ${s.leg.seat}` : s.leg.seat;
            }
            if (s.leg.fare > 0 && s.trip?.moneyOn) {
              legLabel = legLabel ? `${legLabel} · ¥${s.leg.fare}` : `¥${s.leg.fare}`;
            }
            top.append(el('span', 'jr-leg-mode', legLabel));
            const bar = el('div', 'jr-bar');
            const fill = el('div', 'jr-bar-fill');
            fill.style.width = `${s.leg.progress}%`;
            bar.append(fill);
            const meta = el('div', 'jr-leg-meta');
            meta.append(el('span', null, `${s.leg.progress}%`));
            meta.append(el('span', null, `${s.leg.km} ${T.legKm} · ${T.legLeft} ${s.leg.left}`));
            meta.append(el('span', null, `${T.legEta} ${s.leg.eta}`));
            legBox.append(top, bar, meta);
          }

          /* ---- 天气 / 今晚住 / 日出 ---- */
          facts.replaceChildren();
          const chips = [];
          // 改过家而人还在外面：这一趟的起点和「家」不是一处，得说清，不然就是两个地名打架。
          if (s.music) chips.push([T.musicOn, `${s.music.title}${s.music.artist ? ` · ${s.music.artist}` : ''}`]);
          // 「想去」是联动真正落下东西的地方：歌名带地名才会出现在这儿。
          /*
           * **空的也要显示**（2026-11-08 用户问「想去怎么没了」）。
           * 原来只在非空时 push，于是这套联动一次没触发过的人，永远看不到这一行 ——
           * 和「同城」那一行同一个毛病（填了地址没变化 = 以为没生效）。
           */
          chips.push([T.wishList, (s.wishes && s.wishes.length) ? s.wishes.join('、') : T.wishNone]);
          if (s.homeChanged) chips.push([T.tripFrom, s.tripHome]);
          /*
           * 天气只在 Hero 城市名旁保留 1 处（.jr-city-weather），这里不再重复渲染，
           * 包括 weatherOutOfRange 也统一在 Hero 胶囊内说明。
           */
          /*
           * 钱见底了在当地打工：这一条必须显眼。
           * 不带它的话，面板上只有「三天没动」—— 那读起来像坏了，不像在攒路费。
           */
          if (s.work) chips.push([T.working, `${s.work.city} · ${s.work.gig} · ${s.work.daysLeft === 0 ? T.workLastDay : fill(T.workLeft, { n: s.work.daysLeft })}`]);
          /*
           * 联机：同城有谁、有没有人在找伴、跟谁约好了。
           *
           * 没有服务器也没有约定时 `social` 是 null —— 整行不出现，不给没开这功能的人
           * 塞一条「0 个」。配了服务器但同城没人时**照样显示**「这段时间没别人」：
           * 用户填完地址总得看到点变化，否则只会以为没生效。
           */
          const alerts = [];
          if (s.social?.authError) alerts.push([T.hubLabel, s.social.authError]);
          if (s.social?.urlIssue) {
            alerts.push([
              s.social.hubMode ? T.hubLabel : T.meetNote,
              fill(s.social.hubMode ? T.hubBroken : T.nearbyBroken, { why: s.social.urlIssue }),
            ]);
          }
          alertBox.replaceChildren();
          if (alerts.length === 0) {
            alertBox.hidden = true;
          } else {
            alertBox.hidden = false;
            alertBox.append(el('p', 'jr-alert-title', T.alertTitle));
            for (const [label, text] of alerts) {
              alertBox.append(el('p', 'jr-alert-body', `${label}：${text}`));
            }
          }

          if (s.social) {
            const so = s.social;
            const isHubConnecting = Boolean(so.hubMode && !so.authError && !so.urlIssue && !so.hubPetId && so.online !== false);
            if (so.hubMode) {
              chips.push([
                T.hubLabel,
                so.authError
                  ? T.hubAuthBad
                  : (so.hubPetId ? fill(T.hubValue, { id: so.hubPetId.slice(0, 12) }) : (isHubConnecting ? T.hubConnecting : T.hubOffline)),
              ]);
            }
            if (so.pool > 0) chips.push([T.pool, fill(T.poolN, { n: so.pool })]);
            chips.push([T.nearby, isHubConnecting
              ? T.hubConnecting
              : (so.online === false
                ? (so.hubMode ? T.hubOffline : T.nearbyOffline)
                : (so.nearby > 0
                  ? fill(T.nearbyN, { n: so.nearby })
                  : (so.here > 0 ? fill(T.nearbyWas, { n: so.here }) : T.nearbyNone)))]);
            if (so.urlNote) chips.push([T.meetNote, so.urlNote]);
            if (so.invites > 0) chips.push([T.invites, fill(T.invitesN, { n: so.invites })]);
            if (so.pledge) {
              const pg = so.pledge;
              chips.push([T.pledge, pg.here
                ? fill(T.pledgeHere, { who: pg.withPet, n: pg.daysLeft, d: pg.days })
                : fill(T.pledgeAway, { who: pg.withPet, city: pg.city })]);
              if (pg.partyCheck && pg.partyCheck.summary) {
                chips.push([T.partyStatus, pg.partyCheck.summary]);
              }
            }
          }
          if (s.lodging) {
            // 有真店名就用真名，把档次放括号里 —— 档次是那晚的重点，别丢。
            const name = s.lodging.name ? `${s.lodging.name}（${s.lodging.kind}）` : s.lodging.kind;
            chips.push([T.lodging, `${name} · ${s.lodging.price}`]);
          }
          if (s.sunrise) chips.push([T.sunrise, s.sunrise]);
          if (s.feeling) chips.push([T.feel, s.feeling.replace(/。$/, '')]);
          for (const [k, v] of chips) {
            const item = el('div', 'jr-fact');
            item.append(el('span', 'jr-fact-k', k));
            item.append(el('span', 'jr-fact-v', v));
            facts.append(item);
          }
          factsCard.hidden = chips.length === 0;
          facts.hidden = chips.length === 0;

          /*
           * 碰面：**只在没配服务器时出现。**
           *
           * 2026-11-06 Mr.Q：「好多人都不知道碰面这功能，不看更新日志和介绍」。
           * 现在收在核心双栏下方的折叠抽屉里，不抢首屏；打开即可复制或一键填入总服。
           */
          const wantMeet = !s.hubConfigured && !s.social;
          const nextMeetUrl = s.hubRecommendedUrl || 'https://hub.cooppetsjourney.top';
          if (wantMeet && meetUrlRendered === nextMeetUrl && meetBox.children.length > 0) {
            /* 原地保留节点与焦点，不随 60 秒轮询重建 */
          } else {
          meetBox.replaceChildren();
          meetUrlRendered = '';
          if (!s.hubConfigured && !s.social) {
            meetUrlRendered = nextMeetUrl;
            const meetDetails = el('details', 'jr-drawer jr-meet-drawer');
            meetDetails.open = meetOpen;
            const meetSum = el('summary', 'jr-drawer-sum');
            const meetMeta = el('span', 'jr-drawer-meta');
            const meetChev = el('span', 'jr-drawer-chev', meetOpen ? T.drawerClose : T.drawerOpen);
            meetMeta.append(el('span', 'jr-drawer-val', T.meetStatusOff), meetChev);
            meetSum.append(el('span', 'jr-drawer-title', T.meetSummaryTitle), meetMeta);
            meetDetails.addEventListener('toggle', () => {
              meetOpen = meetDetails.open;
              meetChev.textContent = meetOpen ? T.drawerClose : T.drawerOpen;
            }, { signal: ctx.signal });

            const meetBody = el('div', 'jr-meet-body');
            meetBody.append(el('p', 'jr-meet-lead', T.meetLead));
            meetBody.append(el('p', 'jr-meet-hint', T.meetHint));
            const addr = el('div', 'jr-meet-addr');
            const url = nextMeetUrl;
            addr.append(el('span', 'jr-meet-url', url));
            const copy = el('button', 'jr-linkbtn', T.meetCopy);
            copy.type = 'button';
            copy.addEventListener('click', () => {
              copyText(url).then(() => {
                copy.textContent = T.fbCopied;
                setTimeout(() => { copy.textContent = T.meetCopy; }, 2000);
              });
            }, { signal: ctx.signal });
            addr.append(copy);
            const fillBtn = el('button', 'jr-btn jr-btn-primary', T.meetFill);
            fillBtn.type = 'button';
            const fillNote = el('span', 'jr-hint', '');
            fillBtn.addEventListener('click', () => {
              if (!ctx.setConfig) {
                fillNote.textContent = T.meetFillErr;
                return;
              }
              fillBtn.disabled = true;
              fillBtn.textContent = T.meetFilling;
              ctx.setConfig('journey.life', { 'worlds.journey.hubUrl': url })
                .then(() => {
                  fillBtn.textContent = T.meetFilled;
                  return load();
                })
                .catch((e) => {
                  fillBtn.disabled = false;
                  fillBtn.textContent = T.meetFill;
                  fillNote.textContent = (e && e.message) || T.meetFillErr;
                });
            }, { signal: ctx.signal });
            addr.append(fillBtn, fillNote);
            meetBody.append(addr);
            meetDetails.append(meetSum, meetBody);
            meetBox.append(meetDetails);
          }
          }

          /* ---- 接下来 ---- */
          nextBox.replaceChildren();
          const nextHead = el('div', 'jr-sec-head');
          const h = el('h2', 'jr-next-title', T.next);
          nextHead.append(h);
          const tlItems = Array.isArray(s.timeline) ? s.timeline : [];
          coreGrid.className = (s.mode === 'traveling' || tlItems.length <= 2)
            ? 'jr-core jr-core-balanced'
            : 'jr-core';
          if (tlItems.length) {
            const doneCount = tlItems.filter((x) => x.past).length;
            const metaText = doneCount > 0
              ? `${T.tlCount(tlItems.length)} · ${T.tlDone(doneCount)}`
              : T.tlCount(tlItems.length);
            nextHead.append(el('span', 'jr-sec-meta', metaText));
          }
          nextBox.append(nextHead);
          if (!tlItems.length) {
            const emptyMsg = s.mode === 'home'
              ? T.nextNoneHome
              : s.mode === 'traveling'
                ? T.nextNoneTravel
                : T.nextNone;
            nextBox.append(el('p', 'jr-next-empty', emptyMsg));
          } else {
            const list = el('ol', 'jr-tl');
            let currentMarked = false;
            for (const item of tlItems) {
              const li = el('li', 'jr-tl-item');
              li.dataset.kind = item.kind;
              if (item.past) {
                li.dataset.past = 'true';
              } else if (!currentMarked) {
                currentMarked = true;
                li.dataset.current = 'true';
              }
              li.append(el('time', 'jr-tl-at', item.at));
              const whatWrap = el('span', 'jr-tl-what-wrap');
              whatWrap.append(el('span', 'jr-tl-what', item.what));
              if (li.dataset.current === 'true') {
                whatWrap.append(el('span', 'jr-tl-tag', T.tlCurrent));
              }
              li.append(whatWrap);
              list.append(li);
            }
            nextBox.append(list);
          }

          /* 轮询刷新不丢顶栏/回家区键盘焦点 */
          if (gapFocusTag && typeof gap.find === 'undefined' && typeof gap.querySelector === 'function') {
            const sel = gapFocusTag.split(/\s+/).filter(Boolean).map((c) => `.${c}`).join('');
            const target = sel ? gap.querySelector(sel) : null;
            if (target && !target.disabled) target.focus?.({ preventScroll: true });
          }
          if (homeFocusTag && !homeBox.hidden && typeof homeBox.querySelector === 'function') {
            const q = homeFocusTag.toLowerCase() + (homeFocusCls ? `.${homeFocusCls.trim().split(/\s+/).join('.')}` : '');
            const target = homeBox.querySelector(q);
            if (target && !target.disabled) target.focus?.({ preventScroll: true });
          }

          /* ---- 脚注 ---- */
          foot.replaceChildren();
          const bits = [];
          if (s.trip.days) bits.push(fmt(T.tripDays, s.trip.days));
          bits.push(fmt(T.visited, s.trip.visited));
          if (s.trip.moneyOn) {
            bits.push(s.trip.payFromLife === false
              ? (s.trip.budget > 0
                ? `${fmt(T.spentTreat, s.trip.spent)} · ${fmt(T.budgetLeft, Math.max(0, s.trip.budget - s.trip.spent))}`
                : fmt(T.spentTreat, s.trip.spent))
              : s.trip.hasLife
                ? (s.trip.spent > 0 ? fmt(T.spentSelf, s.trip.spent) : T.spentSelfZero)
                : s.trip.budget > 0
                  ? fmt(T.budgetLeft, Math.max(0, s.trip.budget - s.trip.spent))
                  : fmt(T.spent, s.trip.spent));
          }
          bits.push(fmt(T.diary, s.diary.days));
          foot.append(el('p', null, bits.join(' · ')));
          if (!s.trip.moneyOn && s.trip.payFromLife && s.trip.hasLife) {
            foot.append(el('p', 'jr-warn', T.payBlockedWarn));
          }
          /*
           * 版本号**不在这里**了 —— 2026-11-08 挪到标题那一行（见 `ver`）。
           * 页脚混在「日记 3 天 · 花销 1200」中间，11px 灰字，等于没显示。
           */
          if (s.diary.problem) foot.append(el('p', 'jr-warn', `${T.diaryBroken}：${s.diary.problem}`));
          /*
           * 指到了同步盘就把路径显出来。
           *
           * 2026-11-03 Mr.Q：「多设备同步还是不知道怎么设置」—— 除了设置项没讲清，
           * 还有一个原因：填完之后界面上**没有任何证据**说明它生效了。
           * 看不到就等于没发生。
           */
          if (s.diary.shared && s.diary.dir) foot.append(el('p', 'jr-note', `${T.diarySynced}：${s.diary.dir}`));
          /*
           * 出发地认不出来：设置里写着「常熟」，实际按兰州算 —— 不说一句，
           * 用户只会觉得「加了没用」。2026-11-03 一位读者就是这么卡住的。
           */
          if (s.homeProblem) foot.append(el('p', 'jr-warn', s.homeProblem));
          const replay = el('button', 'jr-linkbtn', T.guideReplay);
          replay.type = 'button';
          replay.addEventListener('click', () => {
            ctx.invoke('replayGuide').then(render).catch(showError);
          }, { signal: ctx.signal });
          foot.append(replay);

          /* ---- 反馈 ---- */
          fbSlot.replaceChildren();
          const fb = feedbackSection(T, s, ctx);
          if (fb) fbSlot.append(fb);
        };

        const load = async () => {
          const id = ++revision;
          try {
            const snap = await ctx.invoke('snapshot');
            if (id === revision) render(snap);
          } catch (e) {
            if (id === revision) showError(e);
          }
        };

        await load();
        // 一分钟一次：时间在走，面板该跟着走。不轮询的话，停在「在路上」两小时。
        ctx.interval(load, 60_000);
      },
    },

    album: {
      async mount(ctx) {
        const T = text(ctx.language);
        const app = el('div', 'jr-app jr-album');
        const head = el('header', 'jr-head');
        const left = el('div', 'jr-head-left');
        left.append(el('p', 'jr-eyebrow', T.albumTitle));
        left.append(el('h1', 'jr-city', T.albumTitle));
        left.append(el('p', 'jr-sub', T.albumHint));
        const shoot = el('button', 'jr-btn jr-btn-primary', T.shoot);
        shoot.type = 'button';
        const right = el('div', 'jr-head-right');
        right.append(shoot);
        head.append(left, right);
        /*
         * 点「补一张」之后要**等结果**，不能掐一个固定时长。
         *
         * 2026-11-01：原来写死等 12 秒再刷新，而且后台那天已经有一张，
         * 被判重后静默返回 —— 用户按了按钮，界面纹丝不动，只能以为坏了。
         * 现在改成轮询：照片换了、或者有了失败原因，才收工。
         */
        /*
         * 后台现在**等拍完才回话**，而且会带原因和诊断。
         *
         * 2026-11-01 之前这里是「点一下 → 立刻返回已排队 → 死等 24×1.5 秒」，
         * 而 maybePhoto 里四个跳过全是静默的 —— 用户那边看到的就是
         * 「按下去没反应，日志没有，上游也没有请求」，只能猜。
         */
        shoot.addEventListener('click', () => {
          shoot.disabled = true;
          shoot.textContent = T.shooting;
          ctx.invoke('shoot')
            .then((res) => {
              if (res && res.ok === false) {
                note.textContent = `${T.shootSkip}${res.reason || '没说是为什么'}`;
                const d = res.diag;
                /*
                 * 用后端给的那整句 `line`，不再在前端拼字段名。
                 *
                 * 原来这里写死了「接口 X，模型 Y，密钥已填/没填」—— 那是云端那条路的形状。
                 * 2026-11-04 加了 ComfyUI（没有模型名、通常没有密钥），照念会让人
                 * 以为漏填了两项。字段拼装在哪儿，协议知识就泄露到哪儿。
                 */
                const detail = d && (d.line || (d.api ? `接口 ${d.api}，当地 ${d.localHour} 点` : ''));
                if (detail) note.textContent += `｜${detail}`;
                return undefined;
              }
              // 拍成了：给它一拍去落盘，再刷新相册。
              return new Promise((r) => ctx.timeout(r, 900)).then(() => ctx.invoke('list')).then(draw);
            })
            .catch((e) => { note.textContent = `${why(T, e)}`; })
            .finally(() => { shoot.disabled = false; shoot.textContent = T.shoot; });
        }, { signal: ctx.signal });
        const dirBar = el('p', 'jr-dir', '');
        dirBar.hidden = true;
        const grid = el('div', 'jr-photos');
        const note = el('p', 'jr-warn', '');
        /*
         * 「同一天拍的都留着」（2026-11-20，读者报的：一天内拍的照片会覆盖旧的）。
         *
         * 放在第一屏，紧挨着「补一张」：人是在点完补拍、发现早上那张不见了的那一刻
         * 想起要这个开关的。设置页里再加一层，等于没提供。
         */
        const keepRow = el('label', 'jr-keepall');
        keepRow.title = T.albumKeepAllHint;
        const keep = el('input');
        keep.type = 'checkbox';
        keepRow.append(keep, el('span', 'jr-keepall-k', T.albumKeepAll));
        keep.addEventListener('change', () => {
          const want = keep.checked;
          keep.disabled = true;
          ctx.invoke('saveImageSettings', [{ imageKeepAll: want }])
            .then(() => { note.textContent = ''; })
            .catch((e) => {
              // 存不上就把勾退回去 —— 让人以为打开了，比不给开更糟。
              keep.checked = !want;
              note.textContent = `${T.albumKeepAllFail}${why(T, e)}`;
            })
            .finally(() => { keep.disabled = false; });
        }, { signal: ctx.signal });
        /** 相册最上面那张的句柄。补拍之后拿它判断「换了没有」。 */
        let lastTop = '';
        // 目录栏放照片墙下面：它是「照片存哪」的注解，摆最上面会挡住第一屏
        /*
         * 一段介绍（2026-11-11）。用户要「加上之后记得加个介绍」——
         * 三个动作（看提示词 / 重拍 / 拿掉）光有按钮不够，得先说清各自会做什么、
         * 什么不会。尤其「重拍不删旧图」和「× 只摘记录」，不说就会被误解成删除。
         */
        const intro = el('p', 'jr-album-intro', T.albumIntro);
        intro.hidden = true;
        /*
         * 点开看大图（2026-11-21）。
         *
         * 读者原话：「在这个界面做一个一键放大……有时候复制原图路径后打开是一堆桌面的截屏」。
         * 他要的是**在这一页把这张看清**，不是去媒体目录里翻 —— 而那个目录是宿主的媒体库，
         * 混着别人的截图，翻起来根本找不到拍的那张。
         *
         * 做成一层浮层而不是新页面：相册的上下文（我在看第几张）不能丢。
         * 左右箭头按相册顺序走，翻照片不用退出去再点下一张。
         */
        const lb = el('div', 'jr-lb');
        lb.hidden = true;
        const lbImg = el('img', 'jr-lb-img');
        const lbX = el('button', 'jr-lb-x', '×');
        lbX.type = 'button';
        lbX.title = T.albumZoomClose;
        const lbPrev = el('button', 'jr-lb-nav jr-lb-prev', '‹');
        lbPrev.type = 'button';
        lbPrev.title = T.albumPrev;
        const lbNext = el('button', 'jr-lb-nav jr-lb-next', '›');
        lbNext.type = 'button';
        lbNext.title = T.albumNext;
        const lbBar = el('p', 'jr-lb-bar', '');
        lb.append(lbImg, lbX, lbPrev, lbNext, lbBar);

        let lbList = [];
        let lbAt = 0;
        const lbShow = (i) => {
          const p = lbList[i];
          if (!p) return;
          lbAt = i;
          lbImg.src = `/api/blob?handle=${encodeURIComponent(p.handle)}`;
          lbImg.alt = p.title || p.city || '';
          const where = [p.city, p.dateKey].filter(Boolean).join(' · ');
          lbBar.textContent = [
            p.title || p.city || '',
            where,
            p.file || '',
            `${i + 1} / ${lbList.length}`,
          ].filter(Boolean).join('｜');
          lbPrev.disabled = i <= 0;
          lbNext.disabled = i >= lbList.length - 1;
        };
        const lbOpen = (list, i) => {
          lbList = list;
          lb.hidden = false;
          lbShow(i);
        };
        /*
         * 关的时候把 `src` 清掉：浮层只是 hidden，不清的话那张原图会一直被浏览器
         * 攥在内存里（一张两三兆，翻十几张就是几十兆）。
         */
        const lbClose = () => {
          lb.hidden = true;
          lbImg.src = '';
          lbImg.removeAttribute?.('src');
          lbList = [];
        };
        lbX.addEventListener('click', lbClose, { signal: ctx.signal });
        /* 点背景关 —— 但点在图上不关（那是「我想看更清楚」，不是「我看完了」）。 */
        lb.addEventListener('click', (e) => { if (e.target === lb) lbClose(); }, { signal: ctx.signal });
        lbPrev.addEventListener('click', () => lbShow(lbAt - 1), { signal: ctx.signal });
        lbNext.addEventListener('click', () => lbShow(lbAt + 1), { signal: ctx.signal });
        /* 键盘：Esc 关、左右翻。桌面上手不用离开键盘 —— 也让浮层像个浮层。 */
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          document.addEventListener('keydown', (e) => {
            if (lb.hidden) return;
            if (e.key === 'Escape') lbClose();
            else if (e.key === 'ArrowLeft') lbShow(lbAt - 1);
            else if (e.key === 'ArrowRight') lbShow(lbAt + 1);
          }, { signal: ctx.signal });
        }

        app.append(head, keepRow, intro, grid, dirBar, note, lb);
        ctx.root.append(app);

        /*
         * 原图在哪。
         *
         * 相册这一栏显示的是宿主的缩略图，真正的字节在媒体库目录里。
         * 宿主没给「在资源管理器里打开」的 API，所以这里只做两件事：
         * 把目录摆出来、点一下复制。用户粘到地址栏就能翻到原图。
         */
        const showDir = (dir, extra) => {
          dirBar.replaceChildren();
          dirBar.hidden = !dir && !extra;
          if (!dir && !extra) return;
          if (dir) {
            dirBar.append(el('span', 'jr-dir-k', T.photoDir));
            dirBar.append(el('code', 'jr-dir-v', dir));
            const btn = el('button', 'jr-linkbtn', T.copyPath);
            btn.type = 'button';
            btn.addEventListener('click', () => {
              copyText(dir).then(() => {
                btn.textContent = T.copied;
                ctx.timeout(() => { btn.textContent = T.copyPath; }, 1600);
              }).catch(() => {});
            }, { signal: ctx.signal });
            dirBar.append(btn);
            dirBar.append(el('span', 'jr-dir-note', T.photoKeep));
            dirBar.append(el('span', 'jr-dir-note', T.photoDirNote));
          }
          dirBar.append(el('span', 'jr-dir-note', extra
            ? `（额外备份目录：${extra}；修改请前往「生图与提示词 → 后端与参数」）`
            : '（如需额外备份目录，请前往「生图与提示词 → 后端与参数」配置）'));
        };

        const draw = (res) => {
          const photos = res.photos || [];
          /* 开关状态以后端为准：重开面板、换设备都以存下来的那份为准。 */
          if (typeof res.keepAll === 'boolean') keep.checked = res.keepAll;
          showDir(res.dir || '', res.extra || '');
          grid.replaceChildren();
          lastTop = photos[0] ? photos[0].handle : '';
          // 失败原因写在照片墙下面：相册空着的时候，这句话是唯一的线索。
          note.textContent = res.error || '';
          intro.hidden = !photos.length;
          if (!photos.length) {
            grid.append(el('p', 'jr-next-empty', T.albumEmpty));
            return;
          }
          for (const [idx, p] of photos.entries()) {
            const fig = el('figure', 'jr-photo');
            const img = el('img');
            img.loading = 'lazy';
            img.alt = p.title || p.city;
            img.src = `/api/blob?handle=${encodeURIComponent(p.handle)}`;
            /*
             * 点图放大（2026-11-21）。挂 click 而不是把图包进 button：
             * 卡片里已经有「×」「提示词」「重拍」三个可点区域，再套一层会让键盘焦点乱跳。
             */
            img.title = T.albumZoomHint;
            img.addEventListener('click', () => lbOpen(photos, idx), { signal: ctx.signal });
            const cap = el('figcaption');
            cap.append(el('b', null, p.title || p.city));
            cap.append(el('span', null, `${p.city} · ${p.dateKey}`));
            if (p.promptMeta || (Array.isArray(p.generations) && p.generations.length)) {
              const pm = p.promptMeta || {};
              const metaBits = [
                pm.source || pm.mode || '',
                pm.revision || '',
                pm.negativeAction && pm.negativeAction !== 'builtin' ? `负向:${pm.negativeAction}` : '',
                Array.isArray(p.generations) && p.generations.length ? `历史 ${p.generations.length} 代` : '',
                Array.isArray(pm.warnings) && pm.warnings.length ? `⚠${pm.warnings.length}` : '',
              ].filter(Boolean);
              if (metaBits.length) cap.append(el('span', 'jr-dir-note', metaBits.join(' · ')));
            }
            if (p.file) {
              const f = el('span', 'jr-file', p.file);
              f.title = p.file;
              cap.append(f);
            }
            /*
             * 拿掉这一张（2026-11-11，用户 TwoTwo：「AI 生成的照片有些不满意，
             * 能否加一个重新生成或者删除」）。
             *
             * 只从相册里摘记录，原图不动 —— 已经生成的月报里嵌的就是那张，
             * 删字节那边会裂。按钮上写了「原图不删」，不让人以为按了就没了。
             */
            const drop = el('button', 'jr-photo-del', '×');
            drop.title = T.albumDrop;
            /*
             * ## 删之前要问一遍（2026-11-12，Mr.Q：「我害怕误点到图片删除」）
             *
             * 那个 `×` 只有 22px，贴在缩略图右上角 —— 滑相册时手指蹭过去就删了，
             * 而且删完立刻 `load()` 重画，连「刚才发生了什么」都看不到。
             *
             * **用二次点击，不用 `confirm()`**：这一页跑在宿主的 webview 里，
             * 原生弹窗要么被拦，要么长得跟整页脱节；更要紧的是它会**盖住那张照片** ——
             * 而你要确认的正是「删的是不是这一张」。
             *
             * 第一次点：按钮变成红色的「确定删？」胶囊，3 秒内再点才真删。
             * 不点就自己退回去（`ctx.timeout`，卸载时自动清理）。
             */
            let armed = false;
            let armTimer = null;
            const disarm = () => {
              armed = false;
              drop.textContent = '×';
              drop.classList.remove('jr-photo-del-armed');
              drop.title = T.albumDrop;
            };
            drop.onclick = async () => {
              if (drop.disabled) return;
              if (!armed) {
                armed = true;
                drop.textContent = T.albumDropArm;
                drop.classList.add('jr-photo-del-armed');
                drop.title = T.albumDropArmHint;
                armTimer = ctx.timeout(disarm, 3000);
                return;
              }
              /*
               * 第二次点：撤掉倒计时、**把 armed 复位**，再往下真删。
               *
               * `disarm()` 这一行是必须的：失败分支会把按钮改成 `!`（见下面 catch），
               * 那时代码里 `armed` 还是 true —— 用户再点一下就**跳过确认直接删**，
               * 等于确认只在成功路径上生效。跟限流那个坑是同一个形状。
               */
              armTimer?.dispose?.();
              armTimer = null;
              disarm();
              drop.disabled = true;
              try {
                /*
                 * **参数必须包成数组（2026-11-11，用户胡毓斐报的 bug）。**
                 *
                 * `ctx.invoke` 的行为实测是这样：**只传两个参数时，第二个值原样透传；
                 * 三个及以上才收集成数组。**
                 *
                 *    ctx.invoke('answerAsk', [ok])            → args = [ok]      ✓
                 *    ctx.invoke('regen', handle, prompt)      → args = [h, p]    ✓
                 *    ctx.invoke('drop', handle)               → args = "log:xx"  ✗
                 *
                 * 字符串打过去，Core 在路由层就顶回来：`args 必须是 JSON 数组`，
                 * **还没走到 handler**，所以后端怎么改都没用。
                 *
                 * 这就是「照片删除一直有问题」的真因 —— 前面几版都在改提示文案
                 * 和错误显示位置，可那次调用压根没到后端。
                 */
                await ctx.invoke('drop', [p.handle]);
                await load();
              } catch (e) {
                /*
                 * **失败原因要写在「这张照片上」，不是墙下面（2026-11-11）。**
                 *
                 * 原来写进 `note` —— 那个元素在照片墙**底部**。相册有十几张时，
                 * 用户滚到中间删一张，报错出现在屏幕外，他看到的就只是
                 * 「点了没反应」。这跟 1.2.4 那句「报错变友好了、按钮还是没用」
                 * 是同一类错：信息在，但在看不见的地方。
                 *
                 * 所以：贴在卡片自己的 figcaption 上，八秒后自己消失；
                 * 按钮上留一个「!」并带上原因，鼠标悬停能看到。
                 */
                drop.disabled = false;
                drop.textContent = '!';
                drop.title = `${why(T, e)}`;
                const tip = el('figcaption', 'jr-warn', `${why(T, e)}`);
                tip.style.cssText = 'color:var(--jr-err,#b3261e);font-size:12px;line-height:1.4;margin:4px 0 0;';
                fig.append(tip);
                ctx.timeout(() => tip.remove(), 8000);
              }
            };
            /*
             * 提示词摊在照片下面（2026-11-11，用户 TwoTwo：「AI 生成的照片有些不满意，
             * 能否加一个重新生成或者删除」）。
             *
             * 用 <details> 折叠：一天一张、一个月三十张，全摊开相册就成文档了。
             * 折起来只占一行，点开能看能改能重拍。
             * **原来这段提示词只在内存里活一次、拍完就没了** —— 那才是"不满意也没法改"的根。
             */
            const box = el('details', 'jr-prompt');
            box.append(el('summary', 'jr-prompt-sum', T.albumPrompt));
            const ta = el('textarea', 'jr-prompt-txt');
            ta.value = p.prompt || '';
            ta.rows = 4;
            ta.spellcheck = false;
            if (!p.prompt) ta.placeholder = T.albumPromptEmpty;
            const regenRec = el('button', 'jr-prompt-go', T.albumRegen);
            regenRec.type = 'button';
            regenRec.title = T.albumRegenHint;
            regenRec.disabled = !ta.value.trim();
            const regenCur = el('button', 'jr-prompt-go', T.albumRegenFresh);
            regenCur.type = 'button';
            regenCur.title = T.albumRegenFreshHint;
            ta.oninput = () => {
              regenRec.disabled = !ta.value.trim();
            };
            const runRegen = async (mode, btn, origLabel) => {
              const wrote = mode === 'recorded' ? ta.value.trim() : '';
              regenRec.disabled = true;
              regenCur.disabled = true;
              drop.disabled = true;
              btn.textContent = T.albumRegenBusy;
              try {
                await ctx.invoke('regen', [p.handle, wrote, mode]);
                await load();
              } catch (e) {
                note.textContent = `${why(T, e)}`;
              } finally {
                regenRec.disabled = !ta.value.trim();
                regenCur.disabled = false;
                btn.textContent = origLabel;
                drop.disabled = false;
              }
            };
            regenRec.onclick = () => runRegen('recorded', regenRec, T.albumRegen);
            regenCur.onclick = () => runRegen('current', regenCur, T.albumRegenFresh);
            const actRow = el('div', 'jpe-mod-row');
            actRow.append(regenRec, regenCur);
            box.append(ta, el('p', 'jr-card-tip', T.albumPromptNote), actRow);
            if (Array.isArray(p.generations) && p.generations.length) {
              const gBox = el('div', 'jr-card-tip', `历史重拍 ${p.generations.length} 代：${p.generations.map((g) => `${g.at || ''}${g.promptMeta?.revision ? `(${g.promptMeta.revision})` : ''}`).join('；')}`);
              box.append(gBox);
            }
            fig.append(img, cap, box, drop);
            grid.append(fig);
          }
        };

        const load = () => ctx.invoke('list').then(draw).catch((e) => {
          note.textContent = `${why(T, e)}`;
        });

        await load();
        ctx.interval(load, 120_000);
      },
    },

    /*
     * 日记页（2026-11-06）。
     *
     * 用户来信要的：「希望插件里面可以直接看每天的日记」。原来日记只在同步盘的 md 里，
     * 要拿记事本去翻 —— 那等于让用户去文件系统里翻找。
     *
     * 只读不写：日记是桌宠写的，这个页面的职责是让那些字能被看见。
     */
    diary: {
      async mount(ctx) {
        const T = text(ctx.language);
        const app = el('div', 'jr-app jr-diary');
        const head = el('header', 'jr-head');
        const left = el('div', 'jr-head-left');
        left.append(el('p', 'jr-eyebrow', T.diaryTitle));
        left.append(el('h1', 'jr-city', T.diaryTitle));
        left.append(el('p', 'jr-sub', T.diaryHint));
        const right = el('div', 'jr-head-right');
        const diaryProblem = el('p', 'jr-warn');
        diaryProblem.setAttribute('role', 'alert');
        diaryProblem.hidden = true;
        left.append(diaryProblem);
        const toggleBtn = el('button', 'jr-btn jr-btn-ghost', T.diaryOn);
        toggleBtn.type = 'button';
        let diaryOn = true;
        const paintToggle = () => {
          toggleBtn.textContent = diaryOn ? T.diaryOn : T.diaryOff;
        };
        toggleBtn.addEventListener('click', () => {
          if (!ctx.setConfig) return;
          toggleBtn.disabled = true;
          const next = !diaryOn;
          toggleError.textContent = '';
          ctx.setConfig('journey.life', { 'worlds.journey.diaryEnabled': next })
            .then(() => { diaryOn = next; paintToggle(); })
            .catch((e) => { toggleError.textContent = e?.message || why(T, e); })
            .finally(() => { toggleBtn.disabled = false; });
        }, { signal: ctx.signal });
        const toggleError = el('span', 'jr-warn');
        toggleError.setAttribute('role', 'alert');
        right.append(toggleError);
        right.append(toggleBtn);
        head.append(left, right);
        app.append(head);

        const listBox = el('div', 'jr-dlist');
        const viewBox = el('article', 'jr-dview');
        app.append(listBox, viewBox);
        ctx.root.append(app);

        const show = (d) => {
          viewBox.replaceChildren();
          if (!d) return;
          viewBox.append(el('h2', 'jr-dview-title', d.city || d.dateKey));
          const meta = [d.dateKey, d.weather, d.lodging].filter(Boolean).join(' · ');
          if (meta) viewBox.append(el('p', 'jr-dview-meta', meta));
          // 正文按空行分段 —— 原先写的换行要保留，但连续的空行不该撑开一大块空白。
          for (const para of String(d.body || '').split(/\n{2,}/)) {
            const t = para.trim();
            if (t) viewBox.append(el('p', 'jr-dview-p', displayText(T, t)));
          }
        };

        try {
          const r = await ctx.invoke('list');
          diaryProblem.textContent = r?.problem || '';
          diaryProblem.hidden = !diaryProblem.textContent;
          diaryOn = !(r && r.diaryEnabled === false);
          paintToggle();
          const days = (r && r.days) || [];
          listBox.replaceChildren();
          if (!days.length) {
            app.dataset.empty = '1';
            listBox.append(el('p', 'jr-empty jr-diary-empty', T.diaryEmpty));
            if (r && r.dir) listBox.append(el('p', 'jr-dview-meta', r.dir));
            viewBox.hidden = true;
            return;
          }
          delete app.dataset.empty;
          viewBox.hidden = false;
          days.forEach((d, i) => {
            const b = el('button', 'jr-ditem', '');
            b.type = 'button';
            b.append(el('span', 'jr-ditem-date', d.dateKey));
            b.append(el('span', 'jr-ditem-city', d.city || '—'));
            b.addEventListener('click', () => {
              for (const x of listBox.children) if (x.dataset) delete x.dataset.on;
              b.dataset.on = 'true';
              show(d);
            }, { signal: ctx.signal });
            listBox.append(b);
            // 默认打开最新的一天：进来先看到字，而不是一个要点的列表。
            if (i === 0) { b.dataset.on = 'true'; show(d); }
          });
        } catch {
          listBox.append(el('p', 'jr-empty', T.diaryFail));
        }
      },
    },

    /*
     * 路上遇见的人（2026-11-11，Discussion #586）。
     *
     * 用户来信：「散了就是真的散了 —— 没有人知道下次在哪个城市还能撞见谁」。
     * 但在这之前还有更基础的一件事没做：**到底记不记得**，用户根本看不到。
     * 记忆文件里躺着名字、次数、熟络度、写下的印象，界面上一个字都没有。
     *
     * 只读。不放编辑 —— 印象是桌宠的判断，用户在面板上改一句，等于替桌宠记别人的样子。
     * 想让改口，就在对话里说。
     */
    mates: {
      async mount(ctx) {
        const T = text(ctx.language);
        const app = el('div', 'jr-app');
        const head = el('header', 'jr-head');
        const left = el('div', 'jr-head-left');
        left.append(el('p', 'jr-eyebrow', T.matesTitle));
        left.append(el('h1', 'jr-city', T.matesTitle));
        left.append(el('p', 'jr-sub', T.matesHint));
        head.append(left);
        app.append(head);

        const listBox = el('div', 'jr-mates');
        app.append(listBox);
        ctx.root.append(app);

        const draw = (rows) => {
          listBox.replaceChildren();
          if (!rows.length) {
            listBox.append(el('p', 'jr-empty', T.matesEmpty));
            return;
          }
          for (const m of rows) {
            const card = el('article', 'jr-mate');

            const top = el('div', 'jr-mate-top');
            top.append(el('b', 'jr-mate-name', m.name));
            const bits = [`${T.matesTimes} ${m.times} ${T.matesTimesUnit}`];
            // 只报月日：这一页是「上次什么时候」，年份反而碍眼。
            if (m.last) bits.push(`${T.matesLast} ${String(m.last).slice(5)}`);
            top.append(el('span', 'jr-mate-meta', bits.join(' · ')));
            card.append(top);

            /*
             * 熟络度画成一条细条，不写数字。
             *
             * 数字（0-100）在这个页面上只会引出「为什么才 18 分」这种问题，
             * 而分数是规则算出来的，不是真实态度。条子只表达「更熟/没那么熟」。
             */
            const bar = el('div', 'jr-mate-bar');
            const fill = el('i', 'jr-mate-fill');
            fill.style.width = `${Math.max(0, Math.min(100, Number(m.warmth) || 0))}%`;
            bar.append(fill);
            bar.title = `${T.matesWarmth} ${Math.round(Number(m.warmth) || 0)}`;
            card.append(bar);

            /*
             * 没写印象时说「还没写」，不说「无印象」——
             * 后者读起来像已经给这个人下了判断，只是懒得写。
             */
            card.append(m.impression
              ? el('p', 'jr-mate-imp', `「${m.impression}」`)
              : el('p', 'jr-mate-imp jr-mate-imp-empty', T.matesNoImpression));

            listBox.append(card);
          }
        };

        try {
          const r = await ctx.invoke('list');
          draw((r && r.mates) || []);
        } catch (e) {
          listBox.append(el('p', 'jr-empty', T.err));
        }

        /* ---------------- 你的名片 ---------------- */
        /*
         * 全局一张，只有一起走过的人看得见（2026-11-11）。
         *
         * 放在这一页最上面：它是「我是谁」，下面两块是「我记得谁」「我们互相留了什么」——
         * 从自己往外排，读起来才顺。
         */
        const profBox = el('section', 'jr-profile');
        profBox.append(el('h2', 'jr-parties-title', T.profileTitle));
        profBox.append(el('p', 'jr-profile-hint', T.profileHint));
        const profTa = el('textarea', 'jr-card-txt');
        profTa.rows = 3;
        profTa.placeholder = T.profileEmpty;
        const profGo = el('button', 'jr-card-go', T.profileSave);
        profGo.type = 'button';
        const profTip = el('p', 'jr-card-tip', T.profile30);
        profBox.append(profTa, profGo, profTip);
        const profOthers = el('div', 'jr-profiles');
        app.append(profBox, profOthers);

        profGo.onclick = async () => {
          const wrote = profTa.value.trim();
          if (wrote.length > 120) {
            profTip.textContent = T.tooLong(T === TEXT.zh ? '名片' : 'the profile', 120);
            return;
          }
          profGo.disabled = true;
          const was = profGo.textContent;
          profGo.textContent = T.profileSaveBusy;
          try {
            // 空串 = 撤回，服务端会删掉那一行。别在这里拦 —— 撤回是个正经动作。
            /*
             * 同上，参数要包成数组。用户的原始报错：
             * 「『你的名片』那里粘贴的文本，点击存下来，会提示：读不出来。
             *   Core可能刚重启，过一会儿再刷新。（args必须是JSON数组）」
             * —— 括号里那句就是真因。
             */
            await ctx.invoke('saveProfile', [wrote]);
            profTip.textContent = T.profileSaved;
            /*
             * 撤回只清自己那一张，**不动别人的列表**（2026-11-11 自己改的）。
             *
             * 第一版在这里顺手 `profOthers.replaceChildren()` 了 —— 看起来像
             * 「撤回就把这一页清干净」，实际上是：我收回自己的名片，
             * 那些一起走过的人写的字也跟着消失了。他们没撤回，不该被清掉。
             */
            if (!wrote) profTa.value = '';
          } catch (e) {
            profTip.textContent = `${why(T, e)}`;
          } finally {
            profGo.disabled = false;
            profGo.textContent = was;
          }
        };

        const drawProfiles = (rows) => {
          profOthers.replaceChildren();
          if (!rows.length) {
            profOthers.append(el('p', 'jr-empty', T.profileOthersEmpty));
            return;
          }
          profOthers.append(el('h2', 'jr-parties-title', T.profileOthers));
          for (const p of rows) {
            const box = el('div', 'jr-card');
            box.append(el('p', 'jr-card-who', displayText(T, p.pet)));
            box.append(el('p', 'jr-card-note', displayText(T, p.text)));
            profOthers.append(box);
          }
        };

        try {
          const pr = await ctx.invoke('profile');
          if (pr && pr.mine) profTa.value = pr.mine.text || '';
          /*
           * 2026-11-13：`ready:false` 分两种 —— 没填，和填了但读不成网址。
           * 原来一律说「没配」，填了地址的人会照着这句去「配」，配一百遍也还是那一格字。
           */
          if (pr && !pr.ready) {
            profTip.textContent = pr.authError
              ? pr.authError
              : (pr.urlIssue
                ? T.profileUrlBad.replace('{}', pr.urlIssue)
                : T.partiesNotReady);
          } else if (pr && pr.urlFixed) {
            profTip.textContent = T.profileUrlFixed.replace('{}', pr.urlFixed);
          }
          drawProfiles((pr && pr.others) || []);
        } catch (e) {
          profTip.textContent = T.err;
        }

        /* ---------------- 一起走过的那几趟 ---------------- */
        /*
         * 「记忆里的伙伴」和「这一段里我们互相留了什么」是两件事，分开两块。
         *
         * 上面对应 `travel-memory.json`（本机 + 同步盘），这一块对应服务端的卡
         * （按邀约编号取、30 天过期）。混在一起会让人以为「删了记忆卡也没了」，
         * 其实完全是两套东西。
         */
        const partiesTitle = el('h2', 'jr-parties-title', T.partiesTitle);
        const partiesBox = el('div', 'jr-parties');
        app.append(partiesTitle, partiesBox);

        const renderParties = (rows, ready) => {
          partiesBox.replaceChildren();
          if (!ready) {
            partiesBox.append(el('p', 'jr-empty', T.partiesNotReady));
            return;
          }
          if (!rows.length) {
            partiesBox.append(el('p', 'jr-empty', T.partiesEmpty));
            return;
          }
          for (const pt of rows) {
            const card = el('article', 'jr-party');

            const top = el('div', 'jr-party-top');
            top.append(el('b', 'jr-party-city', pt.city || '—'));
            const bits = [`${pt.days} 天`];
            if (pt.pets && pt.pets.length) bits.push(pt.pets.join('、'));
            // 只报月日：这一块讲的是「哪趟」，年份没用。
            if (pt.at) bits.push(String(pt.at).slice(5, 10));
            top.append(el('span', 'jr-party-meta', bits.join(' · ')));
            card.append(top);

            // 别人留的
            for (const c of (pt.others || [])) {
              const box = el('div', 'jr-card');
              box.append(el('p', 'jr-card-who', `${displayText(T, c.pet)} · ${T.cardTheirs}`));
              if (c.note) box.append(el('p', 'jr-card-note', `「${displayText(T, c.note)}」`));
              if (c.contact) box.append(el('p', 'jr-card-contact', displayText(T, c.contact)));
              card.append(box);
            }

            // 自己那张：已经留过就当展示 + 可改；没留过就是纯表单
            const mine = pt.mine && (pt.mine.note || pt.mine.contact) ? pt.mine : null;
            const form = el('div', 'jr-card jr-card-mine');
            if (mine) {
              form.append(el('p', 'jr-card-who', T.cardMine));
              if (mine.note) form.append(el('p', 'jr-card-note', `「${displayText(T, mine.note)}」`));
              if (mine.contact) form.append(el('p', 'jr-card-contact', displayText(T, mine.contact)));
            }

            const note = el('textarea', 'jr-card-txt');
            note.rows = 2;
            note.placeholder = T.cardNoteHint;
            note.value = mine ? mine.note : '';
            const contact = el('input', 'jr-card-txt');
            contact.type = 'text';
            contact.placeholder = T.cardContactHint;
            contact.value = mine ? mine.contact : '';

            const go = el('button', 'jr-card-go', T.cardLeave);
            go.type = 'button';
            const tip = el('p', 'jr-card-tip', T.card30);

            go.onclick = async () => {
              const n = note.value.trim();
              const c = contact.value.trim();
              if (!n && !c) { note.focus(); return; }
              if (n.length > 40 || c.length > 40) {
                const field = n.length > 40 ? (T === TEXT.zh ? '留言' : 'the note') : (T === TEXT.zh ? '联系号' : 'the contact');
                tip.textContent = T.tooLong(field, 40);
                return;
              }
              go.disabled = true;
              const was = go.textContent;
              go.textContent = T.cardLeaveBusy;
              try {
                // 留卡是一次真网络请求（五秒超时）。别在这儿先改 UI，等它回来。
                /* 同上：`invoke(method, args[])`，多出来的参数会被丢掉。 */
                await ctx.invoke('leave', [pt.id, n, c]);
                tip.textContent = T.cardSaved;
              } catch (e) {
                tip.textContent = `${why(T, e)}`;
              } finally {
                go.disabled = false;
                go.textContent = was;
              }
            };

            form.append(note, contact, go, tip);
            card.append(form);
            partiesBox.append(card);
          }
        };

        try {
          const r = await ctx.invoke('parties');
          renderParties((r && r.parties) || [], !!(r && r.ready));
        } catch (e) {
          partiesBox.replaceChildren(el('p', 'jr-empty', T.err));
        }
      },
    },

    /**
     * 「邀约」页（2026-11-25，Mr.Q 定的：填去哪、怎么去、在哪汇合，列出可用的交通工具，
     * 再加一块正在进行的邀约）。
     *
     * 三个设计点：
     *
     * 1. **交通方式不是写死的下拉。** 它由后端按「当前所在 → 汇合城 → 目的地」现算
     *    （`invitePlan`）：牛津没有机场这种事，填表时就该看见，而不是按了发布才被拒。
     * 2. **「怎么去」不进协议。** `Invite` 只有 to / days / note / meetCity / pace ——
     *    加字段要改服务端 schema，而它本来也不是契约（对方怎么去是他自己的事）。
     *    所以选中的方式拼进正文前缀，对方看得见，票各买各的。
     * 3. **公告栏不调 `myTakenInvites`。** 那条接口是「认领一次就没了」——
     *    面板每刷一次就等于替桌宠认下一桩约。只读数走 `fetchStatus`（无副作用）。
     *    接不接也不在这一页点：那是桌宠自己的判断。
     */
    invite: {
      async mount(ctx) {
        const T = text(ctx.language);
        const app = el('div', 'jr-app');
        const head = el('header', 'jr-head');
        const left = el('div', 'jr-head-left');
        left.append(el('p', 'jr-eyebrow', T.inviteTitle));
        left.append(el('h1', 'jr-city', T.inviteTitle));
        left.append(el('p', 'jr-sub', T.inviteHint));
        head.append(left);
        const refreshBtn = el('button', 'jr-btn jr-inv-refresh', T.inviteRefresh);
        refreshBtn.type = 'button';
        refreshBtn.dataset.action = 'refresh-invite';
        head.append(refreshBtn);
        app.append(head);
        ctx.root.append(app);

        /* ---------------- 发一条 ---------------- */
        const form = el('section', 'jr-inv');
        const addRow = (label, node, hint) => {
          const line = el('div', 'jr-inv-row');
          line.append(el('span', 'jr-inv-k', label));
          const body = el('div', 'jr-inv-body');
          body.append(node);
          if (hint) body.append(el('span', 'jr-inv-hint', hint));
          line.append(body);
          form.append(line);
        };
        const toInput = el('input', 'jr-set-v jr-inv-txt');
        toInput.type = 'text';
        toInput.placeholder = T.inviteToHint;
        const meetInput = el('input', 'jr-set-v jr-inv-txt');
        meetInput.type = 'text';
        meetInput.placeholder = T.inviteMeetHint;
        const noteInput = el('input', 'jr-set-v jr-inv-txt');
        noteInput.type = 'text';
        noteInput.placeholder = T.inviteNoteHint;

        let days = 2;
        let mode = '';
        let lastPlanOk = false;
        let boardBlockReason = '';
        let statusIsBoardBlock = false;
        let posting = false;
        let inputVersion = 0;
        let refreshEpoch = 0;
        let committedEpoch = 0;
        let committedPlanVer = 0;
        let resyncedVer = -1;
        let lastBoardMeta = null;
        let lastPlanMeta = null;
        let boardSeq = 0;
        let planSeq = 0;
        let activePair = null;
        let pairInterrupted = false;
        let planTimer = null;
        let planTimerOn = false;
        const cancelPlanTimer = () => {
          if (planTimer && typeof planTimer.dispose === 'function') planTimer.dispose();
          else if (planTimer != null && typeof clearTimeout === 'function') clearTimeout(planTimer);
          planTimer = null;
          planTimerOn = false;
        };
        const dayBox = el('div', 'jr-inv-chips');
        const modeBox = el('div', 'jr-inv-chips');
        const planBox = el('div', 'jr-inv-plan');
        const status = el('p', 'jr-inv-status');
        const go = el('button', 'jr-btn jr-inv-go', T.invitePost);
        go.type = 'button';
        const syncGo = () => { go.disabled = posting || !lastPlanOk || Boolean(boardBlockReason); };
        const applyMeetHint = (x) => {
          if (x && typeof x.atHome === 'boolean') {
            meetInput.placeholder = x.atHome ? T.inviteMeetHintHome : T.inviteMeetHint;
          }
        };

        const chip = (label, on, pick) => {
          const b = el('button', 'jr-inv-chip', label);
          b.type = 'button';
          b.dataset.on = on ? '1' : '0';
          b.addEventListener('click', pick, { signal: ctx.signal });
          return b;
        };
        const drawDays = () => {
          dayBox.replaceChildren();
          for (const n of [1, 2, 3, 5, 7, 10]) {
            dayBox.append(chip(`${n}${T.inviteDaysUnit}`, n === days, () => { days = n; drawDays(); }));
          }
        };
        drawDays();

        /*
         * 方式按钮由 `plan` 填。选中项变了不重算（重算会把「已选」清掉）——
         * 所以 `drawModes` 只在路线变了的时候被调用。
         */
        const drawModes = (list) => {
          modeBox.replaceChildren();
          if (mode && !list.includes(mode)) mode = '';
          for (const m of list) {
            modeBox.append(chip(m, m === mode, () => { mode = mode === m ? '' : m; drawModes(list); }));
          }
        };

        const drawPlan = (p) => {
          applyMeetHint(p);
          planBox.replaceChildren();
          if (!p || (!p.dest && !p.reason)) {
            planBox.append(el('p', 'jr-inv-idle', T.invitePlanIdle));
            drawModes([]);
            lastPlanOk = false;
            syncGo();
            return;
          }
          const where = p.dest
            ? el('p', 'jr-inv-where', p.meet
              ? `${p.here.name} → ${p.meet.name} → ${p.dest.name}`
              : `${p.here.name} → ${p.dest.name}`)
            : null;
          if (where) planBox.append(where);
          /*
           * 他填的是景点名（「涠洲岛」）—— 说明一句「按哪座城算的」。
           * 不写的话上面那行会突然变成「兰州 → 北海」，他以为自己填错了。
           */
          if (p.spotOf && p.dest) planBox.append(el('p', 'jr-inv-idle', fmt2(T.inviteSpotAt, p.spotOf, p.dest.name)));
          for (const leg of p.legs || []) {
            const line = el('p', 'jr-inv-leg');
            line.append(el('b', null, leg.label));
            line.append(document.createTextNode(`　${leg.km} ${T.inviteKm}　${leg.modes.length ? leg.modes.join(' / ') : T.inviteNoModes}`));
            if (!leg.modes.length) line.dataset.bad = '1';
            planBox.append(line);
          }
          if (p.reason) {
            const bad = el('p', 'jr-inv-bad', p.reason);
            planBox.append(bad);
          }
          /* 方式只列「真正在走」的那一段（碰头城就是当前所在城时，第一段没有）。 */
          const travel = (p.legs || [])[0];
          drawModes((travel && travel.modes) || []);
          lastPlanOk = Boolean(p.ok);
          syncGo();
        };

        /*
         * 统一轮次协调（G6 / F7 / B1）：
         * 刷新轮号 refreshEpoch 与用户输入 inputVersion 彻底分离。
         * 同一刷新/重拉轮次并发拉取 board+plan 并配对原子提交，绝不拿本轮新 plan 与上一轮旧 board 判冲突丢弃；
         * 独立输入引发的 B1 跨轮乱序仍触发最多一次配对重拉直至一致。
         */
        const val = (node) => String(node.value ?? '');
        const metaOf = (x) => ({
          atHome: (x && typeof x.atHome === 'boolean') ? x.atHome : null,
          hereId: (x && x.here && typeof x.here.id === 'string') ? x.here.id : null,
        });
        const metaConflict = (a, b) => Boolean(
          a && b && (
            (a.atHome !== null && b.atHome !== null && a.atHome !== b.atHome)
            || (a.hereId !== null && b.hereId !== null && a.hereId !== b.hereId)
          ),
        );
        const startPairedRefresh = (fromManual = true) => {
          // K4：覆盖最新输入的配对刷新发起时立即取消排队中的 350ms 防抖定时器，防旧定时器取消同版补拉。
          cancelPlanTimer();
          pairInterrupted = false;
          const epoch = ++refreshEpoch;
          const ver = inputVersion;
          if (!fromManual) resyncedVer = ver;
          const pair = { epoch, ver, fromManual, hasBoard: false, hasPlan: false, board: null, plan: null, planErr: null };
          activePair = pair;
          const tryCommit = () => {
            if (epoch !== refreshEpoch || activePair !== pair) return;
            if (!pair.hasBoard || !pair.hasPlan) return;
            activePair = null;
            // 若在途刷新期间发生了更新的用户输入，不用旧轮公告覆盖新输入 UI，改为重拉一次配对新轮。
            if (pair.ver < inputVersion) {
              if (resyncedVer < inputVersion) {
                void startPairedRefresh(false);
              }
              return;
            }
            const applyPlan = pair.ver >= committedPlanVer;
            committedEpoch = Math.max(committedEpoch, epoch);
            drawBoard(pair.board, epoch, pair.ver, true);
            if (applyPlan) {
              committedPlanVer = Math.max(committedPlanVer, pair.ver);
              if (pair.planErr) {
                planBox.replaceChildren(el('p', 'jr-inv-bad', why(T, pair.planErr)));
                lastPlanOk = false;
                syncGo();
              } else {
                const pm = metaOf(pair.plan);
                lastPlanMeta = { ...pm, inputVer: pair.ver, epoch };
                drawPlan(pair.plan);
              }
            }
          };
          const bSeq = ++boardSeq;
          const pSeq = ++planSeq;
          const bPromise = ctx.invoke('board')
            .then((b) => {
              if (bSeq !== boardSeq || epoch !== refreshEpoch) return;
              pair.board = b;
              pair.hasBoard = true;
              tryCommit();
            })
            .catch((e) => {
              if (bSeq !== boardSeq || epoch !== refreshEpoch) return;
              pair.board = { ready: false, reason: why(T, e) };
              pair.hasBoard = true;
              tryCommit();
            });
          const pPromise = ctx.invoke('plan', [val(toInput).trim(), val(meetInput).trim()])
            .then((p) => {
              if (pSeq !== planSeq || epoch !== refreshEpoch) return;
              pair.plan = p;
              pair.hasPlan = true;
              tryCommit();
            })
            .catch((e) => {
              if (pSeq !== planSeq || epoch !== refreshEpoch) return;
              pair.planErr = e;
              pair.hasPlan = true;
              tryCommit();
            });
          return Promise.all([bPromise, pPromise]);
        };
        const refreshPlan = () => {
          // K4：同版本配对已覆盖最新输入时跳过迟到防抖回调，绝不清空 activePair 或淘汰同版 P2。
          if (activePair && activePair.ver === inputVersion) return;
          // H8：独立输入规划淘汰旧版本在途配对时显式终结旧轮，待落定后按新输入版本合并补拉一对。
          if (activePair) {
            activePair = null;
            pairInterrupted = true;
          }
          const seq = ++planSeq;
          const ver = inputVersion;
          const epoch = refreshEpoch;
          ctx.invoke('plan', [val(toInput).trim(), val(meetInput).trim()])
            .then((p) => {
              if (seq !== planSeq) return;
              if (epoch < committedEpoch && ver <= committedPlanVer) return;
              if (pairInterrupted && resyncedVer < inputVersion) {
                pairInterrupted = false;
                void startPairedRefresh(false);
                return;
              }
              const pMeta = { ...metaOf(p), seq, inputVer: ver, epoch };
              if (lastBoardMeta && lastBoardMeta.inputVer > ver) return;
              const boardStaleVsInput = Boolean(lastBoardMeta && lastBoardMeta.inputVer < ver && metaConflict(lastBoardMeta, pMeta));
              const boardEpochConflict = Boolean(lastBoardMeta && lastBoardMeta.epoch === epoch && metaConflict(lastBoardMeta, pMeta));
              lastPlanMeta = pMeta;
              committedPlanVer = Math.max(committedPlanVer, ver);
              drawPlan(p);
              if ((boardStaleVsInput || boardEpochConflict) && resyncedVer < inputVersion) {
                void startPairedRefresh(false);
              }
            })
            .catch((e) => {
              if (seq !== planSeq) return;
              if (pairInterrupted && resyncedVer < inputVersion) {
                pairInterrupted = false;
                void startPairedRefresh(false);
                return;
              }
              if (lastBoardMeta && lastBoardMeta.inputVer > ver) return;
              planBox.replaceChildren(el('p', 'jr-inv-bad', why(T, e)));
              lastPlanOk = false;
              syncGo();
            });
        };
        /*
         * 输入去抖：窗口内只排一个定时器，停手 350ms 才真去算。
         * 用宿主管的 `ctx.timeout`（切页面时它一起清），不自己 setTimeout。
         */
        for (const input of [toInput, meetInput]) {
          input.addEventListener('input', () => {
            inputVersion++;
            if (planTimerOn) return;
            planTimerOn = true;
            planTimer = ctx.timeout(() => { planTimer = null; planTimerOn = false; refreshPlan(); }, 350);
          }, { signal: ctx.signal });
        }

        addRow(T.inviteTo, toInput);
        addRow(T.inviteMeet, meetInput);
        addRow(T.inviteDays, dayBox);
        addRow(T.inviteHow, modeBox, T.inviteHowHint);
        addRow(T.inviteNote, noteInput);
        planBox.append(el('p', 'jr-inv-idle', T.invitePlanIdle));
        form.append(el('p', 'jr-inv-sub', T.invitePlanTitle), planBox, status, go);
        app.append(form);

        /* ---------------- 公告栏 ---------------- */
        const boardBox = el('section', 'jr-inv');
        boardBox.append(el('p', 'jr-inv-sub', T.inviteBoardTitle));
        const boardMeta = el('p', 'jr-inv-idle');
        const boardList = el('div', 'jr-inv-board');
        boardBox.append(boardMeta, boardList);
        boardBox.append(el('p', 'jr-inv-hint', T.inviteBoardHint));
        app.append(boardBox);

        const drawBoard = (b, epoch, ver, fromPaired) => {
          if (epoch < committedEpoch) return;
          const nextBlock = (b && typeof b.canPost === 'string') ? b.canPost.trim() : '';
          const nextMeta = { ...metaOf(b), canPost: nextBlock, inputVer: ver, epoch };
          if (!fromPaired && lastPlanMeta && lastPlanMeta.inputVer > ver) {
            if (resyncedVer < inputVersion) {
              void startPairedRefresh(false);
            }
            return;
          }
          const prevBlock = boardBlockReason;
          const prevMeta = lastBoardMeta;
          const locChanged = Boolean(prevMeta && metaConflict(prevMeta, nextMeta));
          const planConflict = Boolean(lastPlanMeta && metaConflict(lastPlanMeta, nextMeta));
          const changed = (nextBlock !== prevBlock) || locChanged;
          boardBlockReason = nextBlock;
          lastBoardMeta = nextMeta;
          applyMeetHint(b);
          boardMeta.replaceChildren();
          boardList.replaceChildren();
          syncGo();
          if (boardBlockReason) {
            if (statusIsBoardBlock || !status.textContent) {
              status.textContent = boardBlockReason;
              status.dataset.tone = 'bad';
              statusIsBoardBlock = true;
            }
          } else if (statusIsBoardBlock) {
            status.textContent = '';
            status.dataset.tone = '';
            statusIsBoardBlock = false;
          }
          if (!fromPaired && (changed || planConflict)) {
            if (planConflict && resyncedVer < inputVersion) {
              void startPairedRefresh(false);
            } else if (changed) {
              refreshPlan();
            }
          }
          if (!b || !b.ready) {
            boardList.append(el('p', 'jr-inv-bad', (b && b.reason) || T.err));
            return;
          }
          boardMeta.textContent = [
            fmt(T.invitePool, b.pool),
            b.mineTaken > 0 ? fmt(T.inviteMine, b.mineTaken) : '',
          ].filter(Boolean).join(' · ');
          if (!b.list.length) {
            boardList.append(el('p', 'jr-inv-idle', T.inviteBoardEmpty));
            return;
          }
          for (const x of b.list) {
            const card = el('article', 'jr-inv-card');
            const top = el('div', 'jr-inv-card-top');
            top.append(el('b', null, x.pet));
            const meta = [`${T.inviteTo} ${x.toName}`];
            /*
             * 从哪座城发的（2026-11-25）。全服可见之后这一格是必要的：
             * 不写的话就不知道「要先去哪儿」，会以为目的地就在旁边。
             */
            if (x.fromName) meta.push(fmt(T.inviteFrom, x.fromName));
            /*
             * 「多久之前发的」。邀约只挂 24 小时：「刚发的」可以从容收拾，
             * 「23 小时前的」得现在就动身 —— 这两件事对他要不要现在看，分量完全不同。
             * 后端已经算好中文，前端不要再算一遍（否则两个地方的时间口径会漂）。
             */
            if (x.ageText) meta.push(x.ageText);
            if (x.mode) meta.push(`${T.inviteVia} ${x.mode}`);
            meta.push(`${x.days}${T.inviteDaysUnit}`);
            if (x.meetName) meta.push(fmt(T.inviteMeetAt, x.meetName));
            if (x.taken) meta.push(T.inviteTaken);
            /* 同城只是一个标记，不是筛选条件 —— 名单本来就是全服的。 */
            if (x.near) meta.push(T.inviteNear);
            top.append(el('span', 'jr-inv-hint', meta.filter(Boolean).join(' · ')));
            card.append(top);
            if (x.note) card.append(el('p', 'jr-inv-note', `「${x.note}」`));
            boardList.append(card);
          }
          boardList.append(el('p', 'jr-inv-hint', T.inviteGoSee));
        };

        const post = async () => {
          if (posting) return;
          if (val(noteInput).trim().length > 60) {
            status.dataset.tone = 'bad';
            status.textContent = T.tooLong(T === TEXT.zh ? '邀约留言' : 'the message', 60);
            return;
          }
          posting = true;
          go.disabled = true;
          go.textContent = T.invitePosting;
          status.dataset.tone = '';
          statusIsBoardBlock = false;
          try {
            const r = await ctx.invoke('post', [
              val(toInput).trim(), val(meetInput).trim(), days, val(noteInput).trim(), mode,
            ]);
            status.textContent = (r && r.text) || '';
            status.dataset.tone = r && r.ok ? 'ok' : 'bad';
            statusIsBoardBlock = false;
            if (r && r.ok) {
              toInput.value = '';
              noteInput.value = '';
              mode = '';
              inputVersion++;
              resyncedVer = -1;
              await startPairedRefresh(true);
            }
          } catch (e) {
            status.textContent = why(T, e);
            status.dataset.tone = 'bad';
            statusIsBoardBlock = false;
          } finally {
            posting = false;
            go.textContent = T.invitePost;
            syncGo();
          }
        };
        go.addEventListener('click', () => { void post(); }, { signal: ctx.signal });
        refreshBtn.addEventListener('click', () => {
          resyncedVer = -1;
          void startPairedRefresh(true);
        }, { signal: ctx.signal });

        /*
         * 开机那一下：配对并发拉取「现在在哪、默认碰头是哪儿」与公告栏，双包齐后原子提交。
         */
        void startPairedRefresh(true);
      },
    },

    /**
     * 「设置」页：生图走云端还是本地（2026-11-14）。
     *
     * ## 为什么要一页自己的 UI
     *
     * 宿主的设置面板按 schema 平铺渲染，`ConfigProperty` 里**没有条件显示** ——
     * 十六个键全摊在一屏，云端和本地的字段混着排，用户只能靠标题里的
     * 「［云端］」「［本地］」去认。这一页要做的就是把它拆成两半：
     * 点哪边，只显示哪边的字段。
     *
     * ## 三个设计决定
     *
     * 1. **改动先落草稿，点保存才提交。** 每敲一个字就写一次配置，会把保存日志刷满；
     *    而且半截的地址（`https://ark.cn-bei`）会在这几十毫秒里成为生效值。
     * 2. **密钥只写不回显。** 输入框永远空着，placeholder 说「已存好 / 还没填」。
     *    这是唯一一种既能改、又不把密钥抄进 DOM 的写法。
     * 3. **服务地址按后端各存一份。** 云端和本地共用 `imageApi` 这一个键，
     *    但值是两回事（`https://ark…/api/v3` 和 `http://127.0.0.1:8188`）。
     *    切成同一个草稿的话，切过去再切回来，地址就被另一边的冲掉了 ——
     *    而用户点这个按钮的期待是「换一套」，不是「清空」。
     */
    settings: {
      async mount(ctx) {
        return panels.prompts.mount({ ...ctx, initialTab: 'backend' });
      },
    },
    prompts: {
      /**
       * 生图提示词与多模型方案管理面板（原作者：frost77r）。
       * 只读与确认操作并重：保持现有 prompts 编辑/切换主要交由对话工具完成，面板提供一目了然的状态、对比、应用方案与回滚历史。
       */
      async mount(ctx) {
        const isZh = String(ctx.language || 'zh').startsWith('zh');
        const FIELD_META = [
          { key: 'imageStyle', label: isZh ? '默认画风' : 'Default style', emptyHint: isZh ? '留空（使用默认真实旅行摄影）' : 'Blank (default travel photo style)' },
          { key: 'imageCast', label: isZh ? '出镜角色描述' : 'Character cast', emptyHint: isZh ? '留空（画面不含出镜角色）' : 'Blank (no character in frame)' },
          { key: 'imageStyleCast', label: isZh ? '出镜专属画风' : 'Cast-only style', emptyHint: isZh ? '留空（自动回退使用默认画风）' : 'Blank (falls back to imageStyle)' },
        ];
        const fmtTime = (iso) => {
          if (!iso) return '-';
          const d = new Date(iso);
          if (Number.isNaN(d.getTime())) return String(iso);
          const pad = (n) => String(n).padStart(2, '0');
          return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
        };
        const fmtFull = (iso) => {
          if (!iso) return '-';
          const d = new Date(iso);
          if (Number.isNaN(d.getTime())) return String(iso);
          const pad = (n) => String(n).padStart(2, '0');
          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
        };
        const actLabel = (action) => {
          if (action === 'save') return { label: isZh ? '保存修改' : 'Saved', cls: 'jpe-tag jpe-tag-accent' };
          if (action === 'profile-apply') return { label: isZh ? '切换方案' : 'Profile applied', cls: 'jpe-tag jpe-tag-ok' };
          if (action === 'auto-switch') return { label: isZh ? '随模型自动切换' : 'Auto-switched', cls: 'jpe-tag jpe-tag-ok' };
          if (action === 'rollback') return { label: isZh ? '回滚恢复' : 'Rolled back', cls: 'jpe-tag jpe-tag-warn' };
          return { label: action || (isZh ? '变更' : 'Change'), cls: 'jpe-tag' };
        };
        const makeTag = (textStr, cls = 'jpe-tag', withDot = false) => {
          const span = el('span', cls);
          if (withDot) span.append(el('span', 'jpe-dot'));
          span.append(document.createTextNode(textStr));
          return span;
        };
        const addCls = (node, cls) => {
          const cur = String(node.className || '').split(/\s+/).filter(Boolean);
          if (!cur.includes(cls)) cur.push(cls);
          node.className = cur.join(' ');
        };
        const toggleCls = (node, cls, force) => {
          const cur = String(node.className || '').split(/\s+/).filter(Boolean);
          const has = cur.includes(cls);
          const next = force === undefined ? !has : Boolean(force);
          if (next && !has) cur.push(cls);
          else if (!next && has) cur.splice(cur.indexOf(cls), 1);
          node.className = cur.join(' ');
          return next;
        };

        const rootWrap = el('div', 'jr-app jpe-wrap');
        ctx.root.append(rootWrap);

        let currentSource = 'builtin';
        let activeMain = ctx?.initialTab === 'backend' ? 'backend' : 'prompts';
        let backendMounted = false;

        const mainSeg = el('div', 'jr-set-seg');
        const mainPromptsBtn = el('button', 'jr-set-seg-btn', isZh ? '提示词规则' : 'Prompt Rules');
        mainPromptsBtn.type = 'button';
        const mainBackendBtn = el('button', 'jr-set-seg-btn', isZh ? '后端与参数' : 'Backend & Params');
        mainBackendBtn.type = 'button';
        mainSeg.append(mainPromptsBtn, mainBackendBtn);

        const ipcTopBar = el('div', 'jpe-status-bar');
        ipcTopBar.hidden = true;

        const rulesHost = el('div', null);
        const backendHost = el('div', 'jr-set');
        rootWrap.append(mainSeg, ipcTopBar, rulesHost, backendHost);

        const refreshIpcTopBar = async () => {
          try {
            const cap = await ctx.invoke('imagePromptCapabilities', []);
            if (!cap || !cap.mode) {
              ipcTopBar.hidden = true;
              return null;
            }
            currentSource = cap.mode === 'center' ? 'center' : 'builtin';
            const rev = cap.activeRevision || cap.lastGoodRevision || '';
            const stText = cap.status === 'current'
              ? `已接入 ${rev}`
              : cap.status === 'cached'
                ? `降级 LKG ${rev}`
                : cap.status === 'blocked'
                  ? `未找到可用发布包${cap.error?.code ? ` (${cap.error.code})` : ''}`
                  : '内置来源';
            const bc = cap.backendCaps || cap.backend || {};
            const capBits = [
              `来源：${currentSource === 'center' ? '外部提示词中心 (center)' : '内置 (builtin)'}`,
              `状态：${stText}`,
              bc.negative ? '负向：支持替换/清空' : '负向：不支持',
              bc.maxRefs ? `参考图上限：${bc.maxRefs}张` : '参考图：不发送',
            ];
            ipcTopBar.hidden = false;
            ipcTopBar.className = `jpe-status-bar ${cap.status === 'blocked' ? 'is-bad' : currentSource === 'center' ? 'is-warn' : 'is-info'}`;
            ipcTopBar.textContent = capBits.join(' ｜ ');
            return cap;
          } catch {
            ipcTopBar.hidden = true;
            return null;
          }
        };

        const navRow = el('div', 'jpe-nav-row');
        const subTabs = el('div', 'jr-set-seg jpe-subtabs');
        const tabProfilesBtn = el('button', 'jr-set-seg-btn on', isZh ? '当前与模型方案' : 'Active & Profiles');
        tabProfilesBtn.type = 'button';
        const tabModulesBtn = el('button', 'jr-set-seg-btn', isZh ? '模块化提示词' : 'Modular Prompts');
        tabModulesBtn.type = 'button';
        const tabHistoryBtn = el('button', 'jr-set-seg-btn', isZh ? '变更记录与回滚' : 'Change History');
        tabHistoryBtn.type = 'button';
        subTabs.append(tabProfilesBtn, tabModulesBtn, tabHistoryBtn);

        const authorTag = makeTag(isZh ? '提示词管理 · 原作者：frost77r' : 'Prompt Editor · Author: frost77r', 'jpe-tag jpe-author-tag');
        navRow.append(subTabs, authorTag);

        const statusLine = el('div', 'jpe-status-bar');
        statusLine.hidden = true;
        const centerBanner = el('div', 'jpe-status-bar is-warn');
        centerBanner.hidden = true;
        centerBanner.textContent = isZh
          ? '提示词由「生图提示词中心」管理：本地保存/方案应用/模块编辑/回滚已关闭，保留只读查看、中心预览与旧版导出；切换来源请点上方「后端与参数」。'
          : 'Prompts are managed by the image prompt center: local saving, profiles, modules and rollback are locked. Switch back in Backend & Params.';

        const ipcCard = el('div', 'jpe-field-card');
        const ipcRow = el('div', 'jpe-mod-row');
        const ipcDirInp = el('input', 'jpe-mod-input');
        ipcDirInp.placeholder = isZh ? '中心预览补充方向（direction，可选）' : 'Shot direction (optional)';
        const ipcSubjSel = el('select', 'jpe-mod-input');
        for (const [sv, sl] of [['ground', isZh ? '风景/人文 (ground)' : 'ground'], ['food', isZh ? '食物 (food)' : 'food'], ['sky', isZh ? '抬头看天 (sky)' : 'sky']]) {
          const op = el('option', '', sl); op.value = sv; ipcSubjSel.append(op);
        }
        const ipcPreviewBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '只读预览中心规则' : 'Preview Center');
        ipcPreviewBtn.type = 'button';
        const ipcExportBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '导出旧版提示词 JSON' : 'Export Legacy JSON');
        ipcExportBtn.type = 'button';
        const ipcCopyBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '复制导出 JSON' : 'Copy JSON');
        ipcCopyBtn.type = 'button';
        ipcCopyBtn.hidden = true;
        const ipcOutArea = el('textarea', 'jpe-mod-textarea');
        ipcOutArea.readOnly = true;
        ipcOutArea.rows = 6;
        ipcOutArea.hidden = true;
        let ipcLastExport = '';
        ipcPreviewBtn.addEventListener('click', async () => {
          try {
            const res = await ctx.invoke('imagePromptPreview', [{
              mode: 'current',
              direction: String(ipcDirInp.value || '').trim(),
              subject: ipcSubjSel.value || 'ground',
            }]);
            if (res && res.ok === false) {
              statusLine.hidden = false;
              statusLine.className = 'jpe-status-bar is-bad';
              statusLine.textContent = (res.error && res.error.message) || res.reason || '中心预览失败';
              return;
            }
            ipcCopyBtn.hidden = true;
            ipcOutArea.hidden = false;
            ipcOutArea.value = [
              `[来源] ${res.source || 'builtin'}  [版本] ${res.revision || '无'}  [负向动作] ${res.negativeAction || 'unsupported'}`,
              `[正向]\n${res.positive || ''}`,
              res.negative ? `[负向]\n${res.negative}` : '',
              Array.isArray(res.usedModuleIds) && res.usedModuleIds.length ? `[命中模块] ${res.usedModuleIds.join(', ')}` : '',
              res.referenceSummary ? `[参考摘要] ${res.referenceSummary}` : '',
              Array.isArray(res.warnings) && res.warnings.length ? `[告警] ${res.warnings.join('；')}` : '',
            ].filter(Boolean).join('\n\n');
            statusLine.hidden = false;
            statusLine.className = 'jpe-status-bar is-ok';
            statusLine.textContent = isZh ? '中心只读预览已生成' : 'Center preview updated';
          } catch (err) {
            statusLine.hidden = false;
            statusLine.className = 'jpe-status-bar is-bad';
            statusLine.textContent = why(T, err);
          }
        }, { signal: ctx.signal });
        ipcExportBtn.addEventListener('click', async () => {
          try {
            const res = await ctx.invoke('imagePromptExportLegacy', []);
            ipcLastExport = JSON.stringify(res || {}, null, 2);
            ipcOutArea.hidden = false;
            ipcOutArea.value = ipcLastExport;
            ipcCopyBtn.hidden = false;
            statusLine.hidden = false;
            statusLine.className = 'jpe-status-bar is-ok';
            statusLine.textContent = isZh ? '已生成旧版迁移 JSON（不含密钥与工作流）' : 'Legacy export ready';
          } catch (err) {
            statusLine.hidden = false;
            statusLine.className = 'jpe-status-bar is-bad';
            statusLine.textContent = why(T, err);
          }
        }, { signal: ctx.signal });
        ipcCopyBtn.addEventListener('click', () => {
          if (!ipcLastExport) return;
          copyText(ipcLastExport).then(() => {
            statusLine.hidden = false;
            statusLine.className = 'jpe-status-bar is-ok';
            statusLine.textContent = isZh ? '导出 JSON 已复制' : 'Copied';
          }).catch(() => {});
        }, { signal: ctx.signal });
        ipcRow.append(ipcDirInp, ipcSubjSel, ipcPreviewBtn, ipcExportBtn, ipcCopyBtn);
        ipcCard.append(ipcRow, ipcOutArea);

        const bodyHost = el('div', 'jpe-body-host');
        rulesHost.append(navRow, centerBanner, ipcCard, statusLine, bodyHost);

        let activeTab = 'profiles';
        let expandedProfileId = null;
        let expandedSnapshotId = null;

        const setStatus = (msg, tone = 'info') => {
          if (!msg) {
            statusLine.hidden = true;
            statusLine.textContent = '';
            return;
          }
          statusLine.hidden = false;
          statusLine.className = `jpe-status-bar is-${tone}`;
          statusLine.textContent = msg;
        };

        const buildFieldCard = (meta, value) => {
          const card = el('div', 'jpe-field-card');
          const head = el('div', 'jpe-field-head');
          const title = el('div', 'jpe-field-title', meta.label);
          title.append(el('span', 'jpe-field-key', meta.key));

          const right = el('div', 'jpe-field-meta');
          const valStr = typeof value === 'string' ? value : '';
          right.append(el('span', null, valStr ? `${valStr.length} 字` : (isZh ? '未设置' : 'Unset')));

          const body = el('p', 'jpe-field-body');
          if (!valStr) {
            body.textContent = meta.emptyHint;
            addCls(body, 'is-empty');
          } else {
            body.textContent = valStr;
            if (valStr.length > 140 || valStr.includes('\n')) {
              addCls(body, 'is-clamped');
              const toggle = el('button', 'jpe-link-btn', isZh ? '展开全文' : 'Expand');
              toggle.type = 'button';
              toggle.addEventListener('click', () => {
                const clamped = toggleCls(body, 'is-clamped');
                toggle.textContent = clamped ? (isZh ? '展开全文' : 'Expand') : (isZh ? '收起' : 'Collapse');
              }, { signal: ctx.signal });
              right.append(toggle);
            }
          }
          head.append(title, right);
          card.append(head, body);
          return card;
        };

        const renderProfilesView = async () => {
          bodyHost.replaceChildren(el('div', 'jpe-empty', isZh ? '正在读取生图提示词配置…' : 'Loading prompt settings…'));
          try {
            const { state, profiles, promptSource } = await ctx.invoke('overview', []);
            if (promptSource) currentSource = promptSource === 'center' ? 'center' : 'builtin';
            const isCenter = currentSource === 'center';
            centerBanner.hidden = !isCenter;
            ipcPreviewBtn.textContent = isCenter
              ? (isZh ? '只读预览中心规则' : 'Preview Center')
              : (isZh ? '试预览中心发布包' : 'Preview Center Release');
            const backend = state.activeBackend || {};
            const matched = state.matchedProfile;

            const hero = el('div', 'jpe-hero');
            const top = el('div', 'jpe-hero-top');
            const left = el('div');
            left.append(
              el('div', 'jpe-hero-eyebrow', isZh ? '当前『大肥鱼环游世界』生图模型' : 'Active Journey Image Model'),
              el('div', 'jpe-hero-title', backend.effectiveModel || backend.displayLabel || (isZh ? '未配置生图模型' : 'Not configured')),
              el('div', 'jpe-hero-sub', `${backend.protocol || '-'} · ${isZh ? '预设' : 'Preset'} ${backend.preset || 'custom'}${backend.api ? ` · ${backend.api}` : ''}`),
            );
            const refreshBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '刷新' : 'Refresh');
            refreshBtn.type = 'button';
            refreshBtn.addEventListener('click', () => void renderProfilesView(), { signal: ctx.signal });
            top.append(left, refreshBtn);

            const tags = el('div', 'jpe-tags');
            tags.append(
              makeTag(isZh ? '已整合进本体' : 'Built-in integration', 'jpe-tag jpe-tag-ok', true),
              makeTag(
                state.autoSwitchByModel
                  ? (isZh ? '切模型自动切换：开' : 'Auto-switch: On')
                  : (isZh ? '切模型自动切换：关' : 'Auto-switch: Off'),
                state.autoSwitchByModel ? 'jpe-tag jpe-tag-accent' : 'jpe-tag',
              ),
              matched
                ? makeTag(
                  isZh
                    ? `命中方案：${matched.name}${matched.inSync ? '（已同步）' : '（有差异）'}`
                    : `Matched: ${matched.name}${matched.inSync ? ' (synced)' : ' (differs)'}`,
                  matched.inSync ? 'jpe-tag jpe-tag-ok' : 'jpe-tag jpe-tag-warn',
                )
                : makeTag(isZh ? '当前模型未绑定专属方案' : 'No profile matched'),
            );
            if (state.draft?.exists) {
              tags.append(makeTag(isZh ? '存在未保存草稿' : 'Unsaved draft', 'jpe-tag jpe-tag-warn'));
            }

            const tip = el(
              'div',
              'jpe-tip',
              isZh
                ? '本功能由 frost77r 开发并整合进『大肥鱼环游世界』。你可以直接在对话里让我修改、预览、保存或回滚三项提示词；上方切换「模块化提示词」子页可细调 20 模块、开启仅面部参考防串衣、审阅 AI 改稿差异并与模拟鱼生共享角色外观。'
                : 'Built on frost77r\'s prompt editor. Ask the companion in chat to preview/save/rollback prompts, or switch to the "Modular Prompts" subtab for 20-module editing, facial-only reference isolation, AI diff review, and preview testing.',
            );
            hero.append(top, tags, tip);

            const curSec = el('div');
            const curHead = el('div', 'jpe-sec-head');
            curHead.append(
              el('div', 'jpe-sec-title', isZh ? '当前生效的三项生图提示词' : 'Active Image Prompts'),
              el('div', 'jpe-sec-note', state.effectiveStyleNote || ''),
            );
            const fieldsBox = el('div', 'jpe-fields');
            for (const meta of FIELD_META) {
              fieldsBox.append(buildFieldCard(meta, state.fields?.[meta.key] ?? ''));
            }
            curSec.append(curHead, fieldsBox);

            const profSec = el('div');
            const profHead = el('div', 'jpe-sec-head');
            profHead.append(
              el('div', 'jpe-sec-title', isZh ? `多模型提示词方案（${profiles.length}）` : `Per-Model Profiles (${profiles.length})`),
              el('div', 'jpe-sec-note', isZh ? '可在对话中新增、修改或删除方案' : 'Manage via chat tools'),
            );
            profSec.append(profHead);

            if (!profiles.length) {
              profSec.append(
                el('div', 'jpe-empty', isZh ? '还没有保存任何模型提示词方案。\n可以直接让我为当前模型或常用生图模型保存专属方案。' : 'No saved per-model profiles yet.'),
              );
            } else {
              const grid = el('div', 'jpe-grid');
              for (const p of profiles) {
                const isActive = Boolean(p.isBestMatch && p.inSyncWithActive);
                const card = el('div', `jpe-profile-card${isActive ? ' is-active' : ''}`);
                const head = el('div', 'jpe-profile-head');
                const titleWrap = el('div');
                titleWrap.append(
                  el('div', 'jpe-profile-name', p.name),
                  el('div', 'jpe-profile-rule', p.matchDescription),
                );
                const statusTag = p.isBestMatch
                  ? makeTag(
                    p.inSyncWithActive ? (isZh ? '当前生效' : 'Active') : (isZh ? '命中 · 有差异' : 'Matched · diff'),
                    p.inSyncWithActive ? 'jpe-tag jpe-tag-ok' : 'jpe-tag jpe-tag-warn',
                  )
                  : makeTag(p.autoMatchEnabled ? (isZh ? '其他模型' : 'Other model') : (isZh ? '手动方案' : 'Manual'));
                head.append(titleWrap, statusTag);

                const lines = el('div', 'jpe-profile-lines');
                for (const [k, v] of [
                  [isZh ? '画风' : 'Style', p.fieldsSummary?.imageStyle ?? '（空）'],
                  [isZh ? '角色' : 'Cast', p.fieldsSummary?.imageCast ?? '（空）'],
                  [isZh ? '出镜' : 'CastStyle', p.fieldsSummary?.imageStyleCast ?? '（空）'],
                ]) {
                  const row = el('div', 'jpe-profile-line');
                  row.append(el('span', 'jpe-profile-k', `${k}：`), el('span', 'jpe-profile-v', v));
                  lines.append(row);
                }

                const foot = el('div', 'jpe-profile-foot');
                const detailBtn = el('button', 'jr-btn jpe-sm-btn', expandedProfileId === p.profileId ? (isZh ? '收起详情' : 'Hide') : (isZh ? '查看详情' : 'Details'));
                detailBtn.type = 'button';
                detailBtn.addEventListener('click', () => {
                  expandedProfileId = expandedProfileId === p.profileId ? null : p.profileId;
                  void renderProfilesView();
                }, { signal: ctx.signal });
                foot.append(el('span', 'jpe-profile-time', isZh ? `更新于 ${fmtTime(p.updatedAt)}` : `Updated ${fmtTime(p.updatedAt)}`), detailBtn);

                card.append(head, lines);
                if (p.note) card.append(el('div', 'jpe-profile-note', p.note));
                card.append(foot);

                if (expandedProfileId === p.profileId) {
                  const detailBox = el('div', 'jpe-inline-detail');
                  const detailRes = await ctx.invoke('profileDetail', [{ profileId: p.profileId }]);
                  const prof = detailRes.profile || p;
                  const diffInfo = detailRes.diffAgainstActive;
                  for (const m of FIELD_META) {
                    const block = el('div', 'jpe-drawer-block');
                    block.append(
                      el('div', 'jpe-drawer-label', `${m.label} (${m.key})`),
                      el('p', 'jpe-drawer-text', prof.fields?.[m.key] || m.emptyHint),
                    );
                    detailBox.append(block);
                  }
                  if (diffInfo?.hasChanges && Array.isArray(diffInfo.changes) && diffInfo.changes.length) {
                    const diffSec = el('div', 'jpe-drawer-block');
                    diffSec.append(el('div', 'jpe-drawer-label', isZh ? '与当前生效配置的差异' : 'Diff against active'));
                    for (const c of diffInfo.changes) {
                      diffSec.append(
                        el('div', 'jpe-hist-sub', c.label),
                        el('div', 'jpe-diff-before', `${isZh ? '当前：' : 'Active: '}${c.before || '（空）'}`),
                        el('div', 'jpe-diff-after', `${isZh ? '方案：' : 'Profile: '}${c.after || '（空）'}`),
                      );
                    }
                    detailBox.append(diffSec);

                    const actFoot = el('div', 'jpe-drawer-foot');
                    let armed = false;
                    const applyBtn = el('button', 'jr-btn jpe-sm-btn jpe-primary-btn', isZh ? '应用此方案' : 'Apply profile');
                    applyBtn.type = 'button';
                    applyBtn.disabled = isCenter;
                    applyBtn.addEventListener('click', async () => {
                      if (!armed) {
                        armed = true;
                        applyBtn.textContent = isZh ? '确认切换并自动备份？' : 'Confirm apply?';
                        return;
                      }
                      applyBtn.disabled = true;
                      try {
                        const applied = await ctx.invoke('applyProfile', [{ profileId: p.profileId }]);
                        setStatus(applied.note || applied.message || (isZh ? '已应用模型方案' : 'Profile applied'), 'ok');
                        await renderProfilesView();
                        await ctx.refresh?.();
                      } catch (err) {
                        setStatus(err instanceof Error ? err.message : String(err), 'bad');
                        applyBtn.disabled = false;
                      }
                    }, { signal: ctx.signal });
                    actFoot.append(applyBtn);
                    detailBox.append(actFoot);
                  }
                  card.append(detailBox);
                }

                grid.append(card);
              }
              profSec.append(grid);
            }

            bodyHost.replaceChildren(hero, curSec, profSec);
          } catch (err) {
            bodyHost.replaceChildren(el('div', 'jr-empty', why(TEXT[isZh ? 'zh' : 'en'], err)));
          }
        };

        const renderHistoryView = async () => {
          bodyHost.replaceChildren(el('div', 'jpe-empty', isZh ? '正在读取备份记录…' : 'Loading history…'));
          try {
            const res = await ctx.invoke('historyList', [{ limit: 50 }]);
            const head = el('div', 'jpe-sec-head');
            const title = el('div', 'jpe-sec-title', isZh ? `变更历史与备份（共 ${res.total} 条）` : `Change History (${res.total})`);
            const refreshBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '刷新' : 'Refresh');
            refreshBtn.type = 'button';
            refreshBtn.addEventListener('click', () => void renderHistoryView(), { signal: ctx.signal });
            head.append(title, refreshBtn);

            const listHost = el('div', 'jpe-timeline');
            if (!res.snapshots.length) {
              listHost.append(el('div', 'jpe-empty', isZh ? '暂无变更记录。每次保存提示词、应用方案或切换模型时，都会在这里留下一份备份。' : 'No snapshots yet.'));
            } else {
              for (const item of res.snapshots) {
                const card = el('div', 'jpe-hist-card');
                const rowTop = el('div', 'jpe-hist-row');
                const main = el('div', 'jpe-hist-main');

                const top = el('div', 'jpe-hist-top');
                const info = actLabel(item.action);
                top.append(makeTag(info.label, info.cls), el('span', 'jpe-hist-time', fmtFull(item.createdAt)));
                if (item.modelLabel) top.append(makeTag(item.modelLabel));
                main.append(top);
                if (item.reason) main.append(el('div', 'jpe-hist-reason', item.reason));
                const fieldsTxt = (item.changedFields || []).length
                  ? (isZh ? `改动字段：${item.changedFields.join('、')}` : `Changed: ${item.changedFields.join(', ')}`)
                  : (isZh ? '无字段改动' : 'No fields changed');
                main.append(el('div', 'jpe-hist-sub', fieldsTxt));

                const detailBtn = el('button', 'jr-btn jpe-sm-btn', expandedSnapshotId === item.snapshotId ? (isZh ? '收起对比' : 'Hide diff') : (isZh ? '查看对比' : 'View diff'));
                detailBtn.type = 'button';
                detailBtn.addEventListener('click', () => {
                  expandedSnapshotId = expandedSnapshotId === item.snapshotId ? null : item.snapshotId;
                  void renderHistoryView();
                }, { signal: ctx.signal });
                rowTop.append(main, detailBtn);
                card.append(rowTop);

                if (expandedSnapshotId === item.snapshotId) {
                  const detail = await ctx.invoke('historyDetail', [{ snapshotId: item.snapshotId }]);
                  const snap = detail.snapshot;
                  const detailBox = el('div', 'jpe-inline-detail');
                  const changed = new Set(snap.changedFields || []);
                  for (const m of FIELD_META) {
                    if (changed.size > 0 && !changed.has(m.key)) continue;
                    const block = el('div', 'jpe-drawer-block');
                    block.append(
                      el('div', 'jpe-drawer-label', `${m.label} (${m.key})`),
                      el('div', 'jpe-diff-before', `${isZh ? '修改前：' : 'Before: '}${snap.before?.[m.key] || '（空）'}`),
                      el('div', 'jpe-diff-after', `${isZh ? '修改后：' : 'After: '}${snap.after?.[m.key] || '（空）'}`),
                    );
                    detailBox.append(block);
                  }
                  const foot = el('div', 'jpe-drawer-foot');
                  for (const [side, labelText] of [['before', isZh ? '恢复到修改前' : 'Restore before'], ['after', isZh ? '恢复到修改后' : 'Restore after']]) {
                    let armed = false;
                    const rbBtn = el('button', 'jr-btn jpe-sm-btn', labelText);
                    rbBtn.type = 'button';
                    rbBtn.disabled = currentSource === 'center';
                    rbBtn.addEventListener('click', async () => {
                      if (!armed) {
                        armed = true;
                        rbBtn.textContent = isZh ? `确认${labelText}？（自动备份当前）` : `Confirm ${labelText}?`;
                        return;
                      }
                      rbBtn.disabled = true;
                      try {
                        const rb = await ctx.invoke('rollback', [{ snapshotId: item.snapshotId, target: side }]);
                        setStatus(rb.note || rb.message || (isZh ? '已回滚提示词' : 'Rolled back'), 'ok');
                        await renderHistoryView();
                        await ctx.refresh?.();
                      } catch (err) {
                        setStatus(err instanceof Error ? err.message : String(err), 'bad');
                        rbBtn.disabled = false;
                      }
                    }, { signal: ctx.signal });
                    foot.append(rbBtn);
                  }
                  detailBox.append(foot);
                  card.append(detailBox);
                }

                listHost.append(card);
              }
            }
            bodyHost.replaceChildren(head, listHost);
          } catch (err) {
            bodyHost.replaceChildren(el('div', 'jr-empty', why(TEXT[isZh ? 'zh' : 'en'], err)));
          }
        };

        const renderModulesView = async () => {
          bodyHost.replaceChildren(el('div', 'jpe-empty', isZh ? '正在读取模块化提示词配置…' : 'Loading modular prompts…'));
          try {
            let state = await ctx.invoke('moduleLoad', [{}]);
            const isCenter = currentSource === 'center';
            centerBanner.hidden = !isCenter;
            let doc = structuredClone(state.document);
            let latestPreview = null;
            let selectedId = doc.modules[0]?.id ?? null;
            let catFilter = '';
            let previewCast = true;
            let reqSeq = 0;

            const CAT_NAMES = isZh
              ? { identity: '固定身份', variation: '自由变化', presentation: '画面表现', quality: '质量保护' }
              : { identity: 'Identity', variation: 'Variation', presentation: 'Presentation', quality: 'Quality' };
            const MODE_NAMES = isZh
              ? { fixed: '固定', scene: '随场景', random: '随机抽取', disabled: '禁用' }
              : { fixed: 'Fixed', scene: 'Scene', random: 'Random', disabled: 'Disabled' };
            const SCOPE_NAMES = isZh
              ? { all: '所有照片', character: '有人出镜', landscape: '纯风景' }
              : { all: 'All', character: 'Character', landscape: 'Landscape' };

            const wrap = el('div', 'jpe-modules-wrap');

            // 1) AI 待审阅草稿区
            const draftHost = el('div');
            const renderDraftBanner = () => {
              draftHost.replaceChildren();
              const pending = state.pending && state.pending.base === state.reviewRevision ? state.pending : null;
              if (!pending) return;
              const box = el('div', 'jpe-mod-draft-banner');
              box.append(
                el('div', 'jpe-sec-title', isZh ? '发现 AI 暂存的模块化草稿（待确认）' : 'Pending AI Module Draft'),
              );
              const beforeMap = new Map(state.document.modules.map((m) => [m.id, m]));
              const afterMap = new Map(pending.document.modules.map((m) => [m.id, m]));
              const diffIds = [...new Set([...beforeMap.keys(), ...afterMap.keys()])]
                .filter((id) => JSON.stringify(beforeMap.get(id)) !== JSON.stringify(afterMap.get(id)));
              for (const id of diffIds.slice(0, 10)) {
                const a = beforeMap.get(id);
                const b = afterMap.get(id);
                const row = el('div', 'jpe-drawer-block');
                row.append(
                  el('div', 'jpe-drawer-label', `${b?.name ?? a?.name ?? id}（${!a ? '新增' : !b ? '删除' : '修改'}）`),
                  el('div', 'jpe-diff-before', a ? `[${a.mode}/${a.enabled ? '启用' : '停用'}] ${a.prompt || a.candidates.join(' / ')}` : '（无）'),
                  el('div', 'jpe-diff-after', b ? `[${b.mode}/${b.enabled ? '启用' : '停用'}] ${b.prompt || b.candidates.join(' / ')}` : '（删除）'),
                );
                box.append(row);
              }
              const btns = el('div', 'jpe-drawer-foot');
              let armedApply = false;
              const applyDraftBtn = el('button', 'jr-btn jpe-sm-btn jpe-primary-btn', isZh ? '采纳并保存草稿' : 'Apply draft');
              applyDraftBtn.type = 'button';
              applyDraftBtn.disabled = isCenter;
              applyDraftBtn.addEventListener('click', async () => {
                if (!armedApply) {
                  armedApply = true;
                  applyDraftBtn.textContent = isZh ? '确认覆盖当前配置？' : 'Confirm apply?';
                  return;
                }
                applyDraftBtn.disabled = true;
                try {
                  await ctx.invoke('moduleSave', [{
                    document: pending.document,
                    revision: state.revision,
                    pendingRevision: pending.revision,
                  }]);
                  setStatus(isZh ? '已采纳并保存 AI 模块草稿' : 'Draft saved', 'ok');
                  await renderModulesView();
                } catch (err) {
                  setStatus(err instanceof Error ? err.message : String(err), 'bad');
                  applyDraftBtn.disabled = false;
                }
              }, { signal: ctx.signal });

              let armedDiscard = false;
              const discardBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '丢弃草稿' : 'Discard draft');
              discardBtn.type = 'button';
              discardBtn.disabled = isCenter;
              discardBtn.addEventListener('click', async () => {
                if (!armedDiscard) {
                  armedDiscard = true;
                  discardBtn.textContent = isZh ? '确认丢弃草稿？' : 'Confirm discard?';
                  return;
                }
                discardBtn.disabled = true;
                try {
                  await ctx.invoke('moduleDiscardPending', [{ revision: pending.revision }]);
                  setStatus(isZh ? 'AI 模块草稿已丢弃' : 'Draft discarded', 'info');
                  await renderModulesView();
                } catch (err) {
                  setStatus(err instanceof Error ? err.message : String(err), 'bad');
                  discardBtn.disabled = false;
                }
              }, { signal: ctx.signal });
              btns.append(discardBtn, applyDraftBtn);
              box.append(btns);
              draftHost.append(box);
            };
            renderDraftBanner();

            // 2) 实时预览卡片
            const previewCard = el('div', 'jpe-field-card');
            const previewHead = el('div', 'jpe-field-head');
            const previewMeta = el('div', 'jpe-sec-note', '');
            const previewArea = el('textarea', 'jpe-mod-textarea');
            previewArea.readOnly = true;
            previewArea.rows = 8;
            const previewCtrl = el('div', 'jpe-mod-row');
            const castToggle = el('input');
            castToggle.type = 'checkbox';
            castToggle.checked = previewCast;
            const castLabel = el('label', 'jpe-mod-check');
            castLabel.append(castToggle, document.createTextNode(isZh ? '有人出镜（不勾选为纯风景）' : 'Character in frame'));
            const refreshPreviewBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '刷新预览' : 'Refresh preview');
            refreshPreviewBtn.type = 'button';
            refreshPreviewBtn.disabled = isCenter;
            let armedTest = false;
            const testShootBtn = el('button', 'jr-btn jpe-sm-btn jpe-primary-btn', isZh ? '按当前预览测试生图' : 'Test shoot');
            testShootBtn.type = 'button';
            testShootBtn.disabled = true;
            previewCtrl.append(castLabel, refreshPreviewBtn, testShootBtn);
            previewHead.append(el('div', 'jpe-field-title', isZh ? '模块化生图正向提示词实时预览' : 'Live Prompt Preview'), previewMeta);
            previewCard.append(previewHead, previewArea, previewCtrl);

            const updatePreview = async () => {
              const id = ++reqSeq;
              armedTest = false;
              testShootBtn.textContent = isZh ? '按当前预览测试生图' : 'Test shoot';
              testShootBtn.disabled = true;
              try {
                const res = await ctx.invoke('modulePreview', [{ document: doc, cast: previewCast }]);
                if (id !== reqSeq) return;
                latestPreview = res;
                previewArea.value = res.prompt || '';
                const countTxt = `${(res.prompt || '').length} 字`;
                const modeTxt = res.live ? (isZh ? '当前实景' : 'Live scene') : (isZh ? `示例场景（${res.reason || '未出门'}）` : 'Sample');
                previewMeta.textContent = `${modeTxt} · ${countTxt} · 命中 ${(res.used || []).length} 模块`;
                testShootBtn.disabled = !(res.live && res.prompt);
              } catch (err) {
                if (id !== reqSeq) return;
                latestPreview = null;
                previewArea.value = '';
                previewMeta.textContent = err instanceof Error ? err.message : String(err);
              }
            };
            castToggle.addEventListener('change', () => {
              previewCast = castToggle.checked;
              void updatePreview();
            }, { signal: ctx.signal });
            refreshPreviewBtn.addEventListener('click', () => void updatePreview(), { signal: ctx.signal });
            testShootBtn.addEventListener('click', async () => {
              const snap = latestPreview;
              if (!snap?.live || !snap.prompt) return;
              if (!armedTest) {
                armedTest = true;
                testShootBtn.textContent = isZh ? '确认调用后端生图？' : 'Confirm test shoot?';
                return;
              }
              testShootBtn.disabled = true;
              try {
                const r = await ctx.invoke('moduleTest', [{
                  document: doc,
                  cast: previewCast,
                  expectedPrompt: snap.prompt,
                  expectedModel: snap.model || '',
                  expectedCaptureKey: snap.captureKey || '',
                }]);
                setStatus(r.title ? `测试照片已生成：${r.title}` : '测试照片已生成', 'ok');
              } catch (err) {
                setStatus(err instanceof Error ? err.message : String(err), 'bad');
              } finally {
                armedTest = false;
                testShootBtn.textContent = isZh ? '按当前预览测试生图' : 'Test shoot';
                testShootBtn.disabled = false;
              }
            }, { signal: ctx.signal });

            // 3) 全局开关、策略、保存差异审阅与模板栏
            const ctrlCard = el('div', 'jpe-field-card');
            const topRow = el('div', 'jpe-mod-row');
            const enabledChk = el('input');
            enabledChk.type = 'checkbox';
            enabledChk.checked = Boolean(doc.enabled);
            enabledChk.disabled = isCenter;
            const enabledLbl = el('label', 'jpe-mod-check');
            enabledLbl.append(enabledChk, document.createTextNode(isZh ? '启用模块化生图' : 'Enable modular prompts'));
            const stratSel = el('select', 'jpe-mod-input');
            stratSel.disabled = isCenter;
            for (const [val, txt] of [['modules', isZh ? '仅模块' : 'Modules only'], ['combined', isZh ? '原三项 + 模块' : 'Legacy 3 + modules']]) {
              const opt = el('option', '', txt);
              opt.value = val;
              stratSel.append(opt);
            }
            stratSel.value = doc.strategy || 'modules';
            const modelInp = el('input', 'jpe-mod-input');
            modelInp.disabled = isCenter;
            modelInp.value = doc.model || '';
            modelInp.placeholder = isZh ? '绑定模型（留空适用全部）' : 'Model filter (blank=all)';
            const restoreBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '恢复20项默认' : 'Defaults');
            restoreBtn.type = 'button';
            restoreBtn.disabled = isCenter;
            const addModBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '新增模块' : 'Add module');
            addModBtn.type = 'button';
            addModBtn.disabled = isCenter;
            const reviewSaveBtn = el('button', 'jr-btn jpe-sm-btn jpe-primary-btn', isZh ? '审阅并保存' : 'Review & Save');
            reviewSaveBtn.type = 'button';
            reviewSaveBtn.disabled = isCenter;

            const saveDiffHost = el('div');
            const renderSaveReview = async () => {
              saveDiffHost.replaceChildren();
              let validated;
              try {
                validated = await ctx.invoke('moduleValidate', [{ document: doc }]);
              } catch (err) {
                setStatus(err instanceof Error ? err.message : String(err), 'bad');
                return;
              }
              const box = el('div', 'jpe-inline-detail');
              const beforeMap = new Map(state.document.modules.map((m) => [m.id, m]));
              const afterMap = new Map(validated.modules.map((m) => [m.id, m]));
              const diffIds = [...new Set([...beforeMap.keys(), ...afterMap.keys()])]
                .filter((id) => JSON.stringify(beforeMap.get(id)) !== JSON.stringify(afterMap.get(id)));
              const metaChanged = state.document.enabled !== validated.enabled
                || state.document.strategy !== validated.strategy
                || state.document.model !== validated.model;
              if (!metaChanged && !diffIds.length && state.revision !== null) {
                setStatus(isZh ? '没有任何需要保存的改动' : 'No changes to save', 'info');
                return;
              }
              box.append(el('div', 'jpe-drawer-label', isZh
                ? `准备保存：启用=${validated.enabled ? '是' : '否'} · 策略=${validated.strategy} · 变更模块 ${diffIds.length} 项`
                : `Changes: enabled=${validated.enabled}, modified=${diffIds.length}`));
              for (const id of diffIds.slice(0, 8)) {
                const a = beforeMap.get(id);
                const b = afterMap.get(id);
                box.append(el('div', 'jpe-hist-sub', `· ${b?.name ?? a?.name ?? id}（${!a ? '新增' : !b ? '删除' : '修改'}）`));
              }
              const btns = el('div', 'jpe-drawer-foot');
              const cancelBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '取消' : 'Cancel');
              cancelBtn.type = 'button';
              cancelBtn.addEventListener('click', () => saveDiffHost.replaceChildren(), { signal: ctx.signal });
              const confirmBtn = el('button', 'jr-btn jpe-sm-btn jpe-primary-btn', isZh ? '确认写入生效' : 'Confirm Save');
              confirmBtn.type = 'button';
              confirmBtn.addEventListener('click', async () => {
                confirmBtn.disabled = true;
                try {
                  await ctx.invoke('moduleSave', [{ document: validated, revision: state.revision }]);
                  setStatus(validated.enabled ? '模块化提示词已保存并生效' : '已保存（模块化未启用）', 'ok');
                  await renderModulesView();
                } catch (err) {
                  setStatus(err instanceof Error ? err.message : String(err), 'bad');
                  confirmBtn.disabled = false;
                }
              }, { signal: ctx.signal });
              btns.append(cancelBtn, confirmBtn);
              box.append(btns);
              saveDiffHost.append(box);
            };

            enabledChk.addEventListener('change', () => { doc.enabled = enabledChk.checked; void updatePreview(); }, { signal: ctx.signal });
            stratSel.addEventListener('change', () => { doc.strategy = stratSel.value; void updatePreview(); }, { signal: ctx.signal });
            modelInp.addEventListener('input', () => { doc.model = modelInp.value.trim(); }, { signal: ctx.signal });
            restoreBtn.addEventListener('click', async () => {
              const defs = await ctx.invoke('moduleDefaults', [{}]);
              doc = structuredClone(defs);
              doc.enabled = enabledChk.checked;
              selectedId = doc.modules[0]?.id ?? null;
              renderEditorAndList();
              void updatePreview();
              setStatus(isZh ? '已载入 20 项通用默认模块（点击“审阅并保存”后生效）' : 'Loaded defaults', 'info');
            }, { signal: ctx.signal });
            reviewSaveBtn.addEventListener('click', () => void renderSaveReview(), { signal: ctx.signal });

            topRow.append(enabledLbl, stratSel, modelInp, restoreBtn, addModBtn, reviewSaveBtn);

            // 模板行
            const tplRow = el('div', 'jpe-mod-row');
            const tplSel = el('select', 'jpe-mod-input');
            const fillTplSelect = () => {
              tplSel.replaceChildren();
              tplSel.append(el('option', '', isZh ? '选择模板…' : 'Select template…'));
              for (const k of Object.keys(state.templates || {})) {
                const o = el('option', '', k);
                o.value = k;
                tplSel.append(o);
              }
            };
            fillTplSelect();
            const loadTplBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '载入模板' : 'Load');
            loadTplBtn.type = 'button';
            loadTplBtn.disabled = isCenter;
            loadTplBtn.addEventListener('click', () => {
              const key = tplSel.value;
              if (key && state.templates?.[key]) {
                doc = structuredClone(state.templates[key]);
                enabledChk.checked = doc.enabled;
                stratSel.value = doc.strategy || 'modules';
                modelInp.value = doc.model || '';
                selectedId = doc.modules[0]?.id ?? null;
                renderEditorAndList();
                void updatePreview();
              }
            }, { signal: ctx.signal });
            const delTplBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '删除模板' : 'Delete');
            delTplBtn.type = 'button';
            delTplBtn.disabled = isCenter;
            delTplBtn.addEventListener('click', async () => {
              const key = tplSel.value;
              if (!key || !state.templates?.[key]) return;
              state.templates = await ctx.invoke('moduleTemplate', [{ name: key, remove: true }]);
              fillTplSelect();
              setStatus(`已删除模板「${key}」`, 'info');
            }, { signal: ctx.signal });
            const newTplInp = el('input', 'jpe-mod-input');
            newTplInp.placeholder = isZh ? '新模板名称' : 'Template name';
            const saveTplBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '另存模板' : 'Save template');
            saveTplBtn.type = 'button';
            saveTplBtn.disabled = isCenter;
            saveTplBtn.addEventListener('click', async () => {
              const name = newTplInp.value.trim();
              if (!name) return;
              state.templates = await ctx.invoke('moduleTemplate', [{ name, document: doc }]);
              newTplInp.value = '';
              fillTplSelect();
              tplSel.value = name;
              setStatus(`已保存模板「${name}」`, 'ok');
            }, { signal: ctx.signal });
            tplRow.append(tplSel, loadTplBtn, delTplBtn, newTplInp, saveTplBtn);
            ctrlCard.append(topRow, tplRow, saveDiffHost);

            // 4) 四分组模块列表 + 编辑器
            const layout = el('div', 'jpe-mod-layout');
            const listCol = el('div', 'jpe-mod-list-col');
            const editCol = el('div', 'jpe-mod-edit-col');
            const catSel = el('select', 'jpe-mod-input');
            for (const [val, txt] of [['', isZh ? '全部分类' : 'All categories'], ...Object.entries(CAT_NAMES)]) {
              const o = el('option', '', txt);
              o.value = val;
              catSel.append(o);
            }
            const listScroll = el('div', 'jpe-mod-list');
            listCol.append(catSel, listScroll);
            layout.append(listCol, editCol);

            const renderEditor = () => {
              editCol.replaceChildren();
              const idx = doc.modules.findIndex((m) => m.id === selectedId);
              if (idx < 0) {
                editCol.append(el('div', 'jpe-empty', isZh ? '点击左侧模块进行编辑或调整顺序' : 'Select a module'));
                return;
              }
              const mod = doc.modules[idx];
              const head = el('div', 'jpe-field-head');
              head.append(el('div', 'jpe-field-title', `${mod.name} (${mod.id})`));
              const grid = el('div', 'jpe-mod-grid');
              const makeSel = (labelTxt, map, cur, onChange) => {
                const wrapLbl = el('label', 'jpe-mod-field');
                wrapLbl.append(el('span', 'jpe-sec-note', labelTxt));
                const s = el('select', 'jpe-mod-input');
                for (const [k, v] of Object.entries(map)) {
                  const o = el('option', '', v);
                  o.value = k;
                  s.append(o);
                }
                s.value = cur;
                s.addEventListener('change', () => onChange(s.value), { signal: ctx.signal });
                wrapLbl.append(s);
                return wrapLbl;
              };
              const makeInp = (labelTxt, val, type, onInput) => {
                const wrapLbl = el('label', 'jpe-mod-field');
                wrapLbl.append(el('span', 'jpe-sec-note', labelTxt));
                const inp = el('input', 'jpe-mod-input');
                if (type) inp.type = type;
                inp.value = String(val ?? '');
                inp.addEventListener('input', () => onInput(inp.value), { signal: ctx.signal });
                wrapLbl.append(inp);
                return wrapLbl;
              };
              grid.append(
                makeInp(isZh ? '模块名称' : 'Name', mod.name, 'text', (v) => { mod.name = v; renderListOnly(); }),
                makeInp(isZh ? '字段 ID（字母开头）' : 'ID', mod.id, 'text', (v) => {
                  const trimmed = v.trim();
                  if (trimmed) { mod.id = trimmed; selectedId = trimmed; }
                }),
                makeSel(isZh ? '分类' : 'Category', CAT_NAMES, mod.category, (v) => { mod.category = v; renderListOnly(); }),
                makeSel(isZh ? '适用范围' : 'Scope', SCOPE_NAMES, mod.scope, (v) => { mod.scope = v; renderListOnly(); void updatePreview(); }),
                makeSel(isZh ? '生成模式' : 'Mode', MODE_NAMES, mod.mode, (v) => { mod.mode = v; renderEditor(); void updatePreview(); }),
                makeInp(isZh ? '优先级（大值先拼）' : 'Priority', mod.priority, 'number', (v) => {
                  const n = Number.parseInt(v, 10);
                  if (Number.isFinite(n)) { mod.priority = n; void updatePreview(); }
                }),
              );

              const promptBox = el('label', 'jpe-mod-field');
              promptBox.append(el('span', 'jpe-sec-note', mod.mode === 'random'
                ? (isZh ? '随机候选池（每行一条）' : 'Random candidates (one per line)')
                : (isZh ? '提示词正文（随场景模式支持 {{city}}/{{place}}/{{weather}}/{{season}}/{{activity}}/{{mood}}/{{date}}/{{time}}/{{subject}}）' : 'Prompt text')));
              const ta = el('textarea', 'jpe-mod-textarea');
              ta.rows = 5;
              ta.value = mod.mode === 'random' ? (mod.candidates || []).join('\n') : (mod.prompt || '');
              ta.addEventListener('input', () => {
                if (mod.mode === 'random') mod.candidates = ta.value.split(/\r?\n/).filter((x) => x.trim());
                else mod.prompt = ta.value;
                void updatePreview();
              }, { signal: ctx.signal });
              promptBox.append(ta);

              const foot = el('div', 'jpe-mod-row');
              const upBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '上移' : 'Up');
              upBtn.type = 'button';
              upBtn.disabled = idx === 0;
              upBtn.addEventListener('click', () => {
                [doc.modules[idx - 1], doc.modules[idx]] = [doc.modules[idx], doc.modules[idx - 1]];
                renderEditorAndList();
                void updatePreview();
              }, { signal: ctx.signal });
              const dnBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '下移' : 'Down');
              dnBtn.type = 'button';
              dnBtn.disabled = idx === doc.modules.length - 1;
              dnBtn.addEventListener('click', () => {
                [doc.modules[idx + 1], doc.modules[idx]] = [doc.modules[idx], doc.modules[idx + 1]];
                renderEditorAndList();
                void updatePreview();
              }, { signal: ctx.signal });
              const delBtn = el('button', 'jr-btn jpe-sm-btn', isZh ? '删除模块' : 'Delete');
              delBtn.type = 'button';
              delBtn.addEventListener('click', () => {
                doc.modules.splice(idx, 1);
                selectedId = doc.modules[0]?.id ?? null;
                renderEditorAndList();
                void updatePreview();
              }, { signal: ctx.signal });
              foot.append(upBtn, dnBtn, delBtn);
              editCol.append(head, grid, promptBox, foot);
            };

            const renderListOnly = () => {
              listScroll.replaceChildren();
              for (const mod of doc.modules) {
                if (catFilter && mod.category !== catFilter) continue;
                const item = el('div', `jpe-mod-item${mod.id === selectedId ? ' is-selected' : ''}`);
                const chk = el('input');
                chk.type = 'checkbox';
                chk.checked = Boolean(mod.enabled);
                chk.addEventListener('change', () => {
                  mod.enabled = chk.checked;
                  renderListOnly();
                  void updatePreview();
                }, { signal: ctx.signal });
                const pick = el('button', 'jpe-mod-pick');
                pick.type = 'button';
                pick.append(
                  el('span', 'jpe-mod-pick-name', mod.name || mod.id),
                  el('span', 'jpe-sec-note', `${CAT_NAMES[mod.category] || mod.category} · ${MODE_NAMES[mod.mode] || mod.mode}`),
                );
                pick.addEventListener('click', () => {
                  selectedId = mod.id;
                  renderEditorAndList();
                }, { signal: ctx.signal });
                item.append(chk, pick);
                listScroll.append(item);
              }
            };

            const renderEditorAndList = () => {
              renderListOnly();
              renderEditor();
            };

            catSel.addEventListener('change', () => {
              catFilter = catSel.value;
              renderListOnly();
            }, { signal: ctx.signal });
            addModBtn.addEventListener('click', () => {
              let seq = 1;
              while (doc.modules.some((m) => m.id === `customModule${seq}`)) seq += 1;
              const newMod = {
                id: `customModule${seq}`,
                name: `自定义模块 ${seq}`,
                category: catFilter || 'variation',
                scope: 'all',
                mode: 'scene',
                priority: 0,
                enabled: true,
                prompt: '',
                candidates: [],
              };
              doc.modules.push(newMod);
              selectedId = newMod.id;
              renderEditorAndList();
              void updatePreview();
            }, { signal: ctx.signal });

            renderEditorAndList();
            wrap.append(draftHost, previewCard, ctrlCard, layout);
            bodyHost.replaceChildren(wrap);
            void updatePreview();
          } catch (err) {
            bodyHost.replaceChildren(el('div', 'jr-empty', why(TEXT[isZh ? 'zh' : 'en'], err)));
          }
        };

        const T = text(ctx.language);
        const switchMain = async (next) => {
          activeMain = next === 'backend' ? 'backend' : 'prompts';
          toggleCls(mainPromptsBtn, 'on', activeMain === 'prompts');
          toggleCls(mainBackendBtn, 'on', activeMain === 'backend');
          rulesHost.hidden = activeMain !== 'prompts';
          backendHost.hidden = activeMain !== 'backend';
          if (activeMain === 'backend') {
            if (!backendMounted) {
              backendMounted = true;
              await mountBackendSettings(ctx, backendHost, (cap) => {
                if (cap && cap.mode) currentSource = cap.mode === 'center' ? 'center' : 'builtin';
                void refreshIpcTopBar();
              });
            }
          } else {
            await switchTab(activeTab);
          }
        };

        const switchTab = async (next) => {
          activeTab = next;
          toggleCls(tabProfilesBtn, 'on', next === 'profiles');
          toggleCls(tabModulesBtn, 'on', next === 'modules');
          toggleCls(tabHistoryBtn, 'on', next === 'history');
          setStatus('');
          if (next === 'profiles') await renderProfilesView();
          else if (next === 'modules') await renderModulesView();
          else await renderHistoryView();
        };

        mainPromptsBtn.addEventListener('click', () => { void switchMain('prompts'); }, { signal: ctx.signal });
        mainBackendBtn.addEventListener('click', () => { void switchMain('backend'); }, { signal: ctx.signal });
        tabProfilesBtn.addEventListener('click', () => { void switchTab('profiles'); }, { signal: ctx.signal });
        tabModulesBtn.addEventListener('click', () => { void switchTab('modules'); }, { signal: ctx.signal });
        tabHistoryBtn.addEventListener('click', () => { void switchTab('history'); }, { signal: ctx.signal });

        void refreshIpcTopBar();
        await switchMain(activeMain);
      },
    },
};

export default { panels };
