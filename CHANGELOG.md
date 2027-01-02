# 更新日志

## [2.24.3] - 2027-01-02

- **清爽排版焕新与去性别化文案**（`src/world-webui.ts`、`dist/webui.js`、`dist/webui.css`）：升级暖阳工坊骨架、时间轴优先主卡与对比度（`#9e4f1e`），去重在家出发模式文案，均衡空档与在途核心栅格，并完成面板与文案去性别化及盲审问题修复。
- **修：R6 字符集边界、返程双选、忙碌出发提示与面板错误处理**（`src/text.ts`、`src/world.ts`、`src/world-social.ts`、`src/world-photo.ts`、`src/config.ts`、`src/hub-client.ts`、`src/state.ts`、`src/ui.ts`、`dist/webui.js`）：新增 `clipText` / `checkedText` 按字素簇安全截断并拦截孤立代理项与替换符；加固返程双选状态流转、忙碌态出发提示与面板错误回显。
- **修：清理重复对象键**（`src/world.ts`）：移除出发状态赋值中的重复键 `ask: null`。

## [2.24.2] - 2027-01-02

- **新增：放开在家健康非休息态发旅游邀约，并区分默认会合规则**（`src/world-social.ts`、`src/world.ts`、`src/describe.ts`、`describe.json`、`src/world-webui.ts`、`dist/webui.js`）：身处家中且健康非休息态时可发起同行邀约；在家留空碰头城默认在目的地直接会合，外地停留继续保持本地会合。
- **修：前后端统一七项发约门禁**（`src/world-social.ts`、`src/world.ts`、`src/ui.ts`、`src/helpers.ts`）：统一面板、工具与看板的发约可用判定，补齐在途/返程、打工、已有约定、病休/休息态以及目的地为自家等漏拦；受阻状态下不发起远端发约请求。
- **修：完善并发保护、三档出门衔接与面板刷新一致性**（`src/world-social.ts`、`src/world.ts`、`src/state.ts`、`src/world-webui.ts`、`dist/webui.js`）：完善三档出门模式衔接与并发冲突时的停拍保约（覆盖冲突推送未决期防抢跑与停留异城/返家守卫）；补齐确认卡身份核对防错批、迁居同步与面板配对刷新防乱序。

## [2.24.1] - 2027-01-01

- **合规：调整环境摘要与 `journey_now` 分工，防止第三方自由文本直入系统前缀**（`src/world-purse.ts`、`src/mail-trip.ts`、`src/world.ts`）：`envPromptVars()['journey.now']` 仅输出内置城市与固定安全表达，屏蔽远端旅伴昵称、会合点、外部酒店/餐厅原文与约定号；详细内容按需通过 `journey_now` 工具回执与宿主外部事件（`origin: 'external'`）提供。
- **合规：移除直读部署 `config.json` 与向上跨出 `<dataDir>` 的旧音乐路径探测**（`src/definition.ts`、`src/music-peer.ts`、`src/world.ts`、`src/config.ts`）：彻底断绝对 `botDir/config.json` 的直接文件访问；冷启动优先尊重宿主显式传入的 `payFromLife` 布尔开关（不再把显式关闭的 `false` 覆写回 `true`）；音乐联动严格收窄在 `<dataDir>` 内部约定快照文件（`coopani-nowplaying.json` / `music-nowplaying.json`），不再向上爬升父目录或探测 `%TEMP%`。
- **合规：`<dataDir>` 十项自用数据迁至 `journey-` 前缀并加固三态迁移账本**（`src/data-migration.ts`、`src/state.ts`、`src/diary.ts`、`src/photo-book.ts`、`src/travel-memory.ts`、`src/ui.ts`、`src/party-log.ts`、`src/world-social.ts`、`src/world-webui.ts`）：
  - `state.json`、`photos.json`、`ui.json`、`diary/`、`poi-cache.json`、`eatery-cache.json`、`weather-cache.json`、`travel-memory.json`、`party-log.json` 统一迁至 `journey-*` 前缀并支持平滑迁移；旧 `state.json` 被临时占用不可读时启用写保护，绝不落空新档遮盖老存档；旧 `diary/` 支持逐月增量补齐并对同名异容文件双保留加告警。
  - 引入三态迁移账本 `journey-migration.json`（`missing` / `ok` / `unreadable`）：账本不可读时 fail-closed 暂停旧档自动导入且绝不以空对象覆写已有记录；WebUI 清除相册/日记/记忆/状态改为「先可靠落盘清空意图 `clearedAt`，失败立即中止并报错、确认落盘后再删现数据」，杜绝清空后重启旧档复活。
  - 共享碰面标识 `journey-meet-uid.txt` ↔ `meet-uid.txt` 兼容期内单边有值尽量补齐、旧名临时占用时保持未就绪绝不另立永久新号、双边不同时双保留并显式告警；Hub 令牌写入显式使用 POSIX `0600` 权限模式。
- **打包与市场资产升级**（`package.json`、`.gitattributes`、`describe.json`、`README.md`、`assets/screenshots/*.webp`）：
  - 清理 `package.json#files`，剔除非运行内部草稿与运维页（`site/`、内部 `docs/`），仅保留公开桥接协议文档，发包体精简至 87 文件；
  - 新增 `.gitattributes` 锁定全仓文本为纯 LF 换行并重导纯 LF `describe.json`（`ENV_PROMPT.md` 与 `describe.json` 均 0 CR），清零模型可见文案中 6 处硬编码「主人」称呼；
  - 更新 `cortico.tags` 为 `["internet", "companion", "memory", "creative", "high-cost"]`（移除误标 `apps`、补齐 `internet` 并主动声明 `high-cost`），精修中英双语简介与 `README.md`，新增 5 张 `1280×720` WebP 市场功能示意宣传图。

## 2.24.0 — 2026-12-31（关西三城全补齐与第 268 城奈良、12 城住宿治本、18 城坐标校准与高德/单 37 自愈加固）

- **新增/补齐：关西三城全补齐与第 268 城奈良**（`src/geo/cities.ts`、`src/geo/pilgrim.ts`、`src/geo/season.ts`、`data/city-play.json`、`data-research/foreign-enrich.json`、`site/pets.html`、`cloud/sight-cf/src/pets-page.js`、`package.json`）：总城市数由 267 增至 268，新增奈良（`nara`）完整城市、景点、食单、节庆与四档住宿数据；大阪架构修正为大都市，补齐大阪与京都景点外观（`SPOT_LOOK`）、元数据（`SPOT_META`）、食单与节庆，完整保留京都无民航无港口设定与大阪樱花句；同步更新 `site/pets.html` 与 `cloud/sight-cf/src/pets-page.js` 为 268 城双向 1:1。
- **修：昆明与 12 座严重偏远/跨城错配城住宿治本**（`data/hotel-facts.json`、`tools/fetch-hotel-facts.mjs`）：昆明住宿迁回五华核心区，同步实采替换全部 12 座严重偏远或跨城错配城市（含大理、克鲁姆洛夫精品真店替换），共 13 城 156 家真实酒店、4 档齐全。
- **修：18 座国内主城坐标校准**（`src/geo/cities.ts`）：将 18 座国内主城基准坐标校准回传统老城与核心游览区，消除周边景点与住宿选点偏移。
- **修：高德国内兜底升级坐标半径检索与远郊拦截**（`src/geo/hotels.ts`、`tools/fetch-hotel-facts.mjs`）：高德国内住宿兜底由城市关键词升级为坐标半径 `place/around` 检索，新增 `>10 km` 远郊店拦截（兼顾市中心老站不误杀），`CACHE_VERSION` 升至 `4` 以自动刷新旧远郊缓存。
- **修：单 37 老存档旧远郊店安全自愈**（`src/world-plan.ts`、`src/mail-trip.ts`）：加载旧档发现已失效远郊店时安全切回新实采核心店并无条件重算 `feel`，完整保留 `pendingConsumeDateKeys`、`leaveRefundAttempts` 与在途守卫，做到零双扣、零丢账、零误退差。
- **兼容/校验**：`ENV_PROMPT.md` 与 `2.23.4` 保持 0 字节 diff；`site/pets.html` 与 `cloud/sight-cf/src/pets-page.js` 268 城双向 1:1 校验通过；`node --check dist/webui.js` 通过；新增 `test/kansai-and-hotel-loc.test.mjs`，13 份重点回归测试全绿（313/313 通过、0 失败、0 跳过），另 4 份城市/别名回归测试全绿（22/22 通过）。

## 2.23.4 — 2026-12-31（热搬家实时同步、回家解死锁与出发地覆盖一键自愈）

- **修：热搬家实时同步与 Hub 去重键补齐**（`src/world.ts`、`src/world-social.ts`）：在 `tick()` 阶段分支前调用 `syncHomeCityIfChanged()`，只要 `homeId` 或 `hereId` 确有变化即落盘并立即触发 `syncHubJourneyProfile(true)`；保持 `settleHome()` 落户瞬间 `hereId` 为本趟出发城、`tripHomeId = null` 的既有契约，由紧接着的 `tick()` 自动追齐新家并推 Hub；`syncHubJourneyProfile()` 去重 `key` 补入 `home.id`，避免搬家变更被 15 分钟去重窗口吞掉。
- **修：解除 `goTo` / `returnHome` 死锁与「人已在新家却判旅行」困境**（`src/world.ts`、`src/world-webui.ts`、`dist/webui.js`、`dist/webui.css`）：`beginReturn()` 新增原地到家自愈——当 `phase === 'staying'` 且 `here.id === currentHome.id` 时，无论 `tripHomeId` 是否仍冻结旧家，均清理 `work`/`pledge`/`pendingReturnChoice`、`tripHomeId = null` 并以 0 公里 0 路费原地收程到家并推 Hub；`beginReturn()` 支持内部选项 `toCurrentHome`，`goTo()` 目的地为新常住城且与本趟旧出发地不同时不再死锁报错，改为按当前 `returnHomeMode` 走回新家；面板在 `homeChanged && mode !== 'home'` 时于回家按钮旁提供「直接回新家（新家名）」入口（`panelInvoke('now', 'returnToNewHome', [modeArg])`）。
- **新增：`cfg.homeCity` 硬覆盖模拟鱼生常住城的显性警示与一键自愈**（`src/world.ts`、`src/ui.ts`、`src/world-purse.ts`、`src/world-webui.ts`、`dist/webui.js`、`dist/webui.css`）：当固定填写的出发地覆盖了「模拟鱼生」广播的不同常住城时，`resolveHome().problem`、`uiSnapshot().homeConflict`、`nowSummary()` 与面板顶部冲突提示条均明确提示，并提供一键按钮「改为跟随模拟鱼生（常住城）」（`panelInvoke('now', 'followLifeHome')`）清空固定出发地、持久化并立即同步家与 Hub，且不打断正常外地旅途。
- **兼容/校验**：`ENV_PROMPT.md` 与 `describe.json` 保持 0 字节 diff；`dist/webui.js` 通过 `node --check` 与四档视口（`1280×800` / `900×720` / `640×900` / `380×844`）浅/深色无头 Chrome 实测（零横溢、无断字、XSS 与防双重转义双探针通过）；新增 `test/home-sync-and-deadlock.test.mjs`。

## 2.23.3 — 2026-12-29（本机双人同行）

- 原双人约定继续有效。加入多人客厅不会自动参加旅程或分担车费。
- 旧票指向多个旅伴，或同一约定中途换人时，会在购票前停下。请核对双方后重新约定，已完成的行程保留。
- 自己抵达或遇到同名街坊时，不再误报旅伴已到，也不会据此生成相遇记录和合照描述。

## 2.23.2 — 2026-12-26（单 50 自有资金门槛时间戳严格校验与冲突拒绝，单 41 已发版三组退款退修及复验账本历史证据）

- **修：自有资金门槛时间戳严格校验与并存冲突拒绝（单 50，`src/travel-gate.ts`、`src/world-purse.ts`）**：新增 `parseStrictIsoUtcMs`，只接受带时区的严格 ISO8601 时间并校验真实日历与整数毫秒（拒绝 2026-02-29 等非法日期、超过 3 位小数或非零亚毫秒、非法时分秒与偏移，等价时区视为同一时刻）；`gate.updatedAtMs` 与 `gate.updatedAt` 并存时须严格一致，冲突或非法一律按无效处理，拒绝清零或降档持久正门槛；冷启动继续守门槛，合法严格更新（单边或双字段一致）仍可降档/清零，save 失败保持 dirty 重试。
- **修：单 41 已发版三组退款退修**（`src/life-pending.ts`、`src/world.ts`）：Life 已退/已撤销/已拒绝终态跨通道可查并视为 terminal（`pendingPaymentTerminals`、`pendingPayments` 全额已退、旧 `life-spend` 简表、终态回执），已 applied 等待退款收口不降级、已终态不再重复退票/重扣；旧票清理前先落终态与账本历史证据防重扣；来源与 `kind` 共用严格校验（未知来源、错配或双缺暂停），终态回执按 ID/`kind`/来源/金额/分账核对，冲突时暂停核账并保留原记录。
- **修：单 41 复验账本历史证据与退款唯一 ID 绑定**（`src/life-pending.ts`、`src/world.ts`）：缺终态台账时回查 `life-ledger.jsonl` 历史证据，支出行 ID 须为 `spend-<支付ID>`/`pending-out-<支付ID>` 且 `pendingId`、来源、金额与票面自洽，只认单条原支出；退款行按退款唯一 ID 去重，`pending-refund-<reqId>` 后缀须与显式 `pendingId` 严格绑定；历史退款须按原分账逐账户退足（未退足/超退/部分退均判冲突暂停），冲突一律暂停不误判已退也不重扣。
- **兼容/校验**：`ENV_PROMPT.md` 与 2.23.1 逐字节一致，无新增顶层工具，`src/describe.ts`/`describe.json` 未改，`dist/webui.js` 无需重打且 `node --check` 通过，`package.json.version` 升至 `2.23.2`（`webUiClient` 仍为 `dist/webui.js`）；新增 `test/journey-single41-refund-terminal.test.mjs`，扩充 `test/journey-owncash-travel-gate.test.mjs`。最终全量实测（宿主 tsx `--test --test-concurrency=8 test/*.test.mjs`）：**1,843 条测试，1,841 通过 / 0 失败 / 2 跳过**（2 个跳过为基线既有的显式开启真实 Life 桥条件跳过）；定向四组（`journey-owncash-travel-gate`、`journey-single41-refund-terminal`、`journey-depart-mode-and-party-stability`、`duo-negotiation-bridge`）**75 条，73 通过 / 0 失败 / 2 跳过**；`npm pack --dry-run` 通过且含 `dist/webui.js`、`CHANGELOG.md`、`package.json`（version=2.23.2）。

## 2.23.1 — 2026-12-24（出图分闸独立开关与在家让位 life、信箱行程卡联动环游世界、香港/澳门城市别名）

- **出图分闸与新增 `imageEnabled` 开关**（`src/config.ts`、`src/world-photo.ts`、`src/world.ts`、`src/describe.ts`、`describe.json`）：新增 `worlds.journey.imageEnabled`（布尔、默认 `true`、热开关，归入 `journey.image` 组）。旅途自动/手动出图只看本开关与 Journey 自身规则（配置完整、7–20 时段、当日同景去重），不再读取或受 Life `imagePolicy` 串闸；`phase === 'home'` 且 Life 在线时，`journey_photo` 手动拒绝并指向 `life_photo`，`currentNowPhotoTag` 与 `autoPhotoOfferLine`/`triggerAutoPhoto` 在家分支同步让位 Life。`journey_photo` 描述同步注明旅途中使用及 `imageEnabled` 开关。
- **新增：信箱旅游约定联动环游世界**（新建 `src/mail-trip.ts`，改 `src/state.ts`、`src/world.ts`、`src/world-social.ts`、`src/world-purse.ts`、`src/describe.ts`、`describe.json`）：配合 Hub v1.3.9 信箱 `travel` 行程卡（`POST /v1/social/conversations/:id/messages` 发出约定 `propose`/`counter`/`accept`/`cancel`），总服向双方投递 `source_ext='journey'` 的 `journey.mail_trip` inbox 事件。新增本地推送事件 `journey.mailtrip`（debounce 触发；Hub inbox 类型为 `journey.mail_trip`，本地事件名沿用 `journey.*` 无下划线惯例）声明（对方来信还价/提议、约定锁定、对方取消提醒，己方取消静默、己方方案回声不重复打扰）。
  - **共享 inbox 消费器**：`consumeJourneyInboxShared` 统一分页拉取 `/v1/inbox/sync`（含 `journey` 源），处理成功才按 `eventIds` ack 并持久化 `mailTripInboxIds`（上限 400）与 `journeyInboxAfterId`/`lastJourneyInboxId` 游标；单条处理失败即停在该条之前，不越过失败事件，保证 at-least-once 不丢不重。`probeStatus` 改为复用该方法，修掉旧逻辑把 `journey.mail_trip` 一并盲 ack 吞掉的问题。
  - **行程记录与幂等合并**：`mailTrips`（上限 20 条，`CANCELLED` 墓碑以表内最大 `updatedAtMs` 为参照保留 7 天）按 `tripId` 合并，拒绝 `revision` 回退与同 `revision` 旧事件、拒绝已取消墓碑复活，跨重启持久化不重复触发。
  - **到期物化与原生发车/约车链路**：`LOCKED` 且未到约定 UTC 时刻（未指定钟点则即刻）只存 `mailTrips` 并写入 `pledgeText` prompt 提醒（附 `life_social` `travel` 回复用法，最多 2 行），不提前占用 `PLEDGE_TRAVEL_WINDOW_MS`（3 天）窗口；到点物化为原生 `Pledge`（`inviteId = 'mail:'+tripId` 截 32 位，`modeId` 由 `transportMode` 映射到合法交通枚举，`train` 代火车/高铁），复用 `activePledge` 与 `departMode`：`pet_decide` 按日去重提醒 `journey_go_to` 不私自发车，`ask_user` 走 `askToDepart`，`auto` 60 秒节流走 `depart`（均先查 `stillResting`）。非 16 位 hex `inviteId` 天然跳过 `checkPartyStatus`/`tellTheOtherSide` 的 Hub 队伍退队/留言误触。`tickMailTrips` 挂在 `tick()` 的 `refreshHomeWeather` 之后、`phase === 'home'` 提前 return 之前，居家也能收约定与取消。收到 `cancel` 同步清掉本地对应 `st.pledge`；本地丢约（逾期/行程取消）自动向对方会话发幂等 `clientMsgId` 的取消行程卡（`mailtrip-cancel-<tripId>-r<revision>`）。
- **香港 / 澳门城市别名**（`src/geo/cities.ts`）：新增 `CITY_NAME_ALIASES`，`cityByName` 在常规名与去后缀名匹配后查表（同时查去后缀后的 key），支持「香港 / 香港市 / 香港特别行政区 / hk / hongkong / hong kong」→ `xianggang`（`xianggang` 即香港城市条目 id），「澳门 / 澳門 / 澳门特别行政区 / macau / macao」等 → `aomen`；`CITIES.length` 仍为 267 不增城。
- **兼容/校验**：`ENV_PROMPT.md` 逐字节未改，无新增顶层工具，`src/describe.ts` 与 `describe.json` 的 `tools`/`events` 1:1 同步（保留 `prompts` 顶层字段，配置组 `field.description` 无 `**`），`package.json.version` 升至 `2.23.1`（第三位 ≤20，`webUiClient` 仍为 `dist/webui.js` 且无需重打）；新增 `test/city-alias-hk-mo.test.mjs`、`test/photo-gate-split.test.mjs`、`test/mail-trip-bridge.test.mjs`，更新 `test/life-image-policy.test.mjs` 为解耦后的口径。本地事件注册与源码静态一致性门禁 `test/event-registry.test.mjs` 通过（事件名遵循 `journey.*` 无下划线惯例）。最终全量实测（宿主 tsx `--test --test-concurrency=8 test/*.test.mjs`）：**1,834 条测试，1,832 通过 / 0 失败 / 2 跳过**（2 个跳过为基线既有的显式开启真实 Life 桥条件跳过）；另在 life 侧 `test/mail-travel-hub-e2e.test.mjs` 以真实 Hub PGlite 完成跨仓三端 E2E 验证（真实发信状态机 → 两边真实 `JourneyWorld` inbox 消费/ack/通道隔离/到期物化 `Pledge`/提前取消清 `st.pledge`）。装载自检 `verify-world.mjs` 与基线 `5bc0719` 结果逐条一致（同为 35/37、同一批 11 个条件挂载 `journey_prompt_*` 工具），`npm pack --dry-run` 通过，`src/describe.ts` 与 `describe.json` `tools`/`events` `deepEqual` 一致且保留 `prompts`。

## 2.23.0 — 2026-12-22（双层更新播报、CF 足迹停写与公共老服平滑迁流 Hub、自有资金门槛分位精确校验与单 41/43/34 返修）

- **新增：桌宠主动播报更新与更新内容**（`src/version-check.ts`、`src/update-notice.ts`、`src/world.ts`、`src/config.ts`、`src/describe.ts`）：更新清单双层来源 —— Hub `GET /v1/releases` 优先（4s 超时、ETag/304，带 `publishedAt` / `highlights` / 24h 市场缓冲），问不到静默回退 npm dist-tags；离线兜底读本地 `CHANGELOG.md`。新增 `journey.update` 事件四态判定（首装静默 / 存量首启只报当前版 / 同版与降级静默 / 升级最多 3 版），离线播报 ≤600 字、云端预告 ≤450 字；仅宿主真实投递后才原子落盘，共享 10 分钟防抢麦冷却；睡眠、关闭开关或对方冷却期内不投递不落盘，tick 自动补挂。新增热开关 `worlds.journey.updateNoticeEnabled`（默认开）。
- **修：默认安装也问公共 Hub 的更新清单**：`hubUrl` 与 `meetUrl` 都空时回退公共 Hub 的 `/v1/releases`；自建/私有碰面服且未配 Hub 的用户仍只问 npm。清单请求只读、不带身份。
- **新增：停写 CF 足迹止血并平滑迁流公共老服至 Hub**（`cloud/sight-cf/src/worker.js`、`src/meet.ts`、`src/config.ts`、`src/world-social.ts`、`src/world-webui.ts`、`src/world.ts`）：公共老服域名不再写入足迹，`hubUrl` 留空而 `meetUrl` 仍填旧公共老服地址的存量用户自动平滑切到公共 Hub 总服，自建地址不受影响；设置页「碰面」一栏文案同步改为「自建 / 兼容备用地址」。
- **修：2.22.1 返修 单 43 三项 + 单 41 四项 + 单 34 P0**（`src/travel-gate.ts`、`src/life-pending.ts`、`src/state.ts`、`src/world.ts`、`src/world-purse.ts`、`src/world-plan.ts`、`src/duo-trip-bridge.ts`）：自有资金与门槛按分两位小数比较并报精确差额，门槛时间只认 gate 自身时间戳，save 失败保持 dirty 重试；存量旧渠道按长期挂单核 ID/来源/金额恢复分账且不重投、冲突暂停，早餐未到点守卫，`ask_user` + `waitMode` 预告并次日确认，旧档内置租车按本腿释放；约定停留/多站/回执与 state 归一统一规范英文 `cityId`。
- **兼容/校验**：`ENV_PROMPT.md` 与 2.22.0 逐字节一致，无新增顶层工具，`src/describe.ts` 与 `describe.json` 1:1 同步；新增 `test/update-notice.test.mjs`，扩充 `test/version-check.test.mjs`、`test/legacy-meet-migration.test.mjs`、`test/journey-owncash-travel-gate.test.mjs`、`test/journey-depart-mode-and-party-stability.test.mjs`、`test/duo-negotiation-bridge.test.mjs`。

## 2.22.0 — 2026-12-22（第十一批：中文三档发车模式、lp-tr-* 撤改与真实分账、同行防放鸽子、第267城赛里木湖与自有资金出游硬门槛）

- **新增：中文三档发车模式**（单 41，`src/config.ts`、`src/ui.ts`、`src/world.ts`、`src/world-webui.ts`、`dist/webui.js`）：`departMode` 默认 `pet_decide`（由鱼自主决定，只提醒不私自买票），另有 `ask_user`（出发前先问我）与 `auto`（按天自动发车旧模式）；旧配置按 `askBeforeDepart` 折算，面板与设置页提供中文三档选项（`enumLabels` / `DEPART_MODE_OPTIONS`）及「?」说明，`away_depart` 文案补中文。
- **修：早餐成功键与失败重试**（单 41）：早餐投递失败不占成功键，确认后占键；超时 `lunchHour-0.5` 放行，不永久卡住酒店；失败独立待投递记录支持恢复重试与超时清理（不清水位）。
- **修：回程问答持久化**（单 41）：`returnHomeMode=ask` 的 `pendingReturnChoice` 跨重启保留，显式 `mode` 登录后清除。
- **修：统一 `lp-tr-*` 稳定 ID、15 分钟撤改与真实 Life 分账通道**（单 41，`src/life-pending.ts`、`src/world.ts`、`src/state.ts`）：交通购票/退款/租车/租车退款四类挂单统一 `lp-tr-*` 前缀，住宿三键不再必填；两个对账器整类跳过并只认簿终态，原票应用先持久化后归档，终态回执按稳定 ID 幂等补投一次；在途 15 分钟撤改按严格边界（`≤15:00` 允许、`+1ms` 拒绝，缺失时间拒绝），逐票分账（买票拒只退租车、租车拒付不发原票），旧锁与金额校验、本地租车免扣减、异地 `ask_user` 预告先落盘再确认。
- **修：同行防放鸽子**（单 41，`src/world-social.ts`、`src/duo-trip-bridge.ts`）：多段同行逐段禁飞；`serverNow` 缺失回退本机时间并放宽 90 分钟宽限；多段邀约不互相覆盖，`/accept` 前拦截；每日 8h 关机折算门槛降至 2h。
- **新增：第 267 城赛里木湖（`sailimuhu`）与旧伊犁存档平滑迁移**（单 42，`src/geo/cities.ts`、`data/city-play.json`、`site/pets.html`、`cloud/sight-cf/src/pets-page.js`）：补齐 12 张表与 `SPOT_LOOK` / `SPOT_META`、2 条夜间去处；伊犁移除重复的赛里木湖景点，旧档 `planPatches` / `spotVisits` / `duoBridge.preferredSpots` / 日记平滑兼容；pets 管理页同步 267 城。
- **新增：自有资金出游硬门槛**（单 43，`src/travel-gate.ts`、`src/state.ts`、`src/world.ts`、`src/world-purse.ts`、`src/world-plan.ts`）：四态判定与严格时间戳守卫（旧/同毫秒/过期 0 快照清不掉持久正门槛，缺失/损坏/缺字段/过期 fail-closed 并区分原因），12 个入口统一拦截并报差额，5 条返程回家路径无条件豁免；持久化 `lifeTravelGatePolicy`，`journey-public.json` 只读输出 `travelGate` 与 `pledgeSummary`；与日程及面板提示联动。
- **修：已住补款达上限且退款未到时挂起欠额**（已验收 6251580）：退款到账只补一次，跨城/重启保留 `awaitingRefund` 账本。
- **修：终审 4 项 P1**：回家基准、发车面板、在途门槛与原票回执收口。
- **兼容/校验**：`ENV_PROMPT.md` 与 2.21.2 逐字节一致；`dist/webui.js` 与 `cloud/sight-cf/src/pets-page.js` `node --check` 通过；新增 `test/journey-depart-mode-and-party-stability.test.mjs`、`test/journey-owncash-travel-gate.test.mjs`、`test/journey-audit-p1-fixes.test.mjs`、`test/sayram-lake.test.mjs`、`test/dlc2-settle-awaiting-refund.test.mjs`。

## 2.21.2 — 2026-12-20（洗浴读条联动、兜底景点五维与拍照反哺修复）

- **修：酒店洗浴接入 life 30 分钟读条**（P1）：`journey_hotel_night(what="bath")` 与自动专属 bath 格在装有 life 时改发 `{ amount: 0, act: 'wash' }` 纯状态票（不叠 `vitalsDelta`），回执改为进行态提示；复刻服务区小憩前置检查，life 正忙/正睡直接 `isError` 并报剩余分钟，不推 beat、不标 `bathDoneDays`；`chat` / `rest` 等非占场所活动自动回落 `vitalsDelta`，不发必被拒收的 wash 票；`pool` / `onsen` / `spa` 保持原数值口径，防双洗与 21:00 保底洗漱按 `clean < 85` 与 wash 读条跳过。
- **修：单 33 兜底景点吞五维与 free 模式单拍腰斩**（P1）：`advanceBeats` 在 `allDue`（含 `fallback`）上按 `spot:` 稳定键幂等结算全部到期 activity，`due` 仍只控 `journey.beat` 推送；free 单拍 `fun 26` / `social 20|14|10` 与 auto 双拍每拍 `fun 14` / `social 16|8|6` 对齐；`hasMate` 纳入 `withUser` 并覆盖三餐；中段判定收紧为非空同景点且落在主拍区间内，避免无 `spot` 的无关 activity 误判腰斩。
- **新增：拍照轻量五维反哺**（P2）：`takePhotoForUser` 成功出图后按日计数键最多发 2 次 `{ fun: 6, social: 4 }`，走统一账本幂等防连拍刷满。

## 2.21.1 — 2026-12-20（三簇生产 Bug 修复：返程归家死锁、重启重复节拍、改餐次双饱腹）

- **修：返程归家死锁与中转城日程矛盾**（P0/P1）：回程中转过夜改按当地自然日判据，睡过一夜次日 08:00 即发车并直返家；`journey_return_home` 在直返在途放行 `mode="instant"`，中转停留态放行 `travel` / `instant`；中转城只排骨架日程（含 `auto` 模式到达日），`nowSummary` / 日记 / 到站文案如实说明暂歇；单 37 住宿账本契约保持不变。
- **修：重启后旧 `journey.beat` 重复补发与时刻偏差**（P1）：落盘 `sentBeatKeys`（上限 64）配合同日单调水位，到达日冷重启沿用 `arrival` 排程；节拍文案报实际当地时刻、滞后补发括注原定时刻，`fmtHour` 分钟进位修正。
- **修：`journey_eat` 改餐次重复排餐导致饱食双增**（P1）：同菜 / 同正餐原地改点并复用 `mealId`，正餐格整格挪时且重启不复活双格；结算层按主餐次键去重，加餐不受影响；改点校验失败零副作用。

## 2.21.0 — 2026-12-20（二期大 DLC 单 37–38：房型退差契约与睡眠仲裁、风格标签只读消费）

- **新增：住宿四档房型与逐夜已付台账**（单 37，DLC 开关 `dlcCompanionEnabled` 默认关闭）：四档房型结构化系数与旧档迁移；逐夜 `stayNights` 防重扣与统一 `life-pending` 退差/补偿渠道（`stayKey+changeVersion+compKey` 三键校验、跨 120 条裁切回执恢复、真实崩溃注入重放幂等、按 `tripId` 归属 `spent`）；在途换房跨零点已住消费与待结夜/待发补款票恢复；多趟归途队列与单写者 ACK 去重；P1(14h 固定起点)>P2>P3 三级只读睡眠仲裁并接卧室加成。
- **新增：动态风格标签只读消费**（单 38）：`readLifeStyleTags` 白名单解析坏数据防御；目的地/景点 `travel` 与餐食 `taste` 软权重（`styleTags: []` 与改前同随机种子逐项等价）；用户忌口硬优先于口味权重、全剔空安全回退；生图提示词仅在 fallback 时软参考 `outfit`，显式穿搭/方向严格覆盖、空值逐字不变。
- **兼容**：关闭 `dlcCompanionEnabled` 时既有流程与随机结果零变化；Journey 面板产物 `dist/webui.js` 校验通过。

## 2.20.0 — 2026-12-18（作息三餐可配置与同行提示、北欧10城与高纬通用机制）

- **新增：作息三餐可配置与同行提示**（单 30，`src/config.ts`、`src/plan/dayplan.ts`、`src/world-plan.ts`、`src/world-webui.ts`、`src/world-purse.ts`、`dist/webui.js`）：`JourneyConfig.schedule` + `resolveDaySchedule` 防倒挂，`dayplan` 全路径（bare / 常规 / 到达日 / 日出日 / wholeDay 拆段与 mid / festival 避让，景点窗不撞饭点）；WebUI 新增作息设置面板；`withUser` 开启时主动消息 / 说说 / `ENV_PROMPT` 注入「我们在一块儿」。
- **新增：北欧 10 城入库与高纬通用机制**（单 31，`src/geo/cities.ts`、`src/geo/sky.ts`、`src/geo/season.ts`、`src/photo.ts`、`src/photo-facts.ts`、`src/plan/dayplan.ts`、`src/world-photo.ts`）：总城市数 256 → 266，`PRICE_IDX` 3.8–5.0，`tromso` 无铁路 / `kiruna`、`rovaniemi` 非机场，补齐 `SPOT_LOOK` / 餐饮 / `city-play` / `foreign-enrich` 与 266 城 pets 页面；`resolveHighLatitudeLighting`（白夜 / 极地蓝调 / 极光，且纯室内禁止极光雨雪）、`CITY_WINDOW_OVERRIDES`、`resolveSpotAvailability` 周一闭馆过滤。

## 2.19.0 — 2026-12-17（纪念品桥接、意愿分档、服务区小憩、酒店洗澡回精、读条期节拍避让与当地钟）

- **新增：纪念品双仓桥接信号**（单 22，`src/bridge.ts`、`src/state.ts`、`src/world.ts`）：补齐 `tripId` / `lastTripId` / `lastTripCities` / `homeAt` 与城市 `country` / `tags` 广播。
- **新增：缺钱旅游意愿分档**（单 25，`src/config.ts`、`src/world-purse.ts`、`src/world.ts`、`src/world-social.ts`）：按预算分 `stay`（<1000）/ `near`（≤200km·2 天）/ `short`（≤3 天·600km）/ `long`（≤7 天·2500km）/ `far`（≥12000），默认读取 life `travelAllowance`，返程豁免。
- **新增：服务区休息触发 life nap 票**（单 26，`src/world-plan.ts`、`src/world-purse.ts`）：在途服务区小憩向 life 发 `act:nap` 票。
- **新增：酒店冲澡回精**（单 27，`src/plan/leisure.ts`、`src/world-plan.ts`）：酒店冲澡 `energy +6`，夜间洗漱保留保底 `+3`。
- **修：life 读条期节拍避让**（单 28，`src/plan/dayplan.ts`、`src/world-plan.ts`、`src/world-purse.ts`）：life 读条期避让 hotel / night / 自由 beat，餐食不被吞，`nowSummary` 去矛盾，读条期不递洗漱票。

## 2.18.0 — 2026-12-16（日本 6 城补齐至 10 城与递图参考图大小无限制）

- **新增：日本 6 城补齐至 10 城**（福冈 / 那霸 / 金泽 / 广岛 / 名古屋 / 仙台，`src/geo/cities.ts` 等）：枚举对齐、那霸无铁路、金泽非机场、严岛神社渡轮匹配；酒店 `PRICE_IDX` 平滑；管理页 `/pets` 与 `site/pets.html` 同步至 256 城。
- **解禁：递图参考图大小无限制**（`src/world-photo.ts`）：移除 4MiB / 12MiB 单图与总量上限，保留合法图片格式与张数上限校验。
- **文档：README 文案同步**：移除参考图 4MB / 12MB 旧限制说明。

## 2.17.0 — 2026-12-15（回家方式问用户选择与同行实时位置防放鸽子）

- **新增：回家方式 ask/travel/instant 三选**：默认问用户选择返程方式；ask 拒绝瞬移，instant 不误写为「被叫回」，按用户选择分流。
- **新增：同行实时位置 `party-status` 四态与退队 `leave` 通知**：同行位置实时投影为四态，队员退出时即时广播 leave 通知。
- **修：心跳当场认领**：心跳事件当场认领，避免延迟重复处理。
- **修：幽灵 presence 清理**：清理残留的幽灵 presence，防止离线成员占位。

## 2.16.1 — 2026-12-15（英文提示词整数权重截断与洛阳三地标锚点）

- **修：英文提示词按整数码点 20/7 权重截断**（`src/photo.ts`、`src/world-photo.ts`、`src/photo-facts.ts`、`src/describe.ts`、`describe.json`）：去除 360 字符硬切，统一改为整数码点 20/7 权重截断，并同步 `photo-facts` 与 `describe` 说明。
- **修：洛阳三地标全名与短名同值锚点补齐**（`src/geo/cities.ts`）：为洛阳「应天门遗址」「明堂天堂」「九洲池」补齐全名与短名同值锚点映射。

## 2.16.0 — 2026-12-14（拍照地点可口头覆盖、五维联动补齐与跨天预约防幽灵餐）

- **新增：拍照地点支持 prompt 口头覆盖**：center 接住 `directorBrief` / `shotDirection`，显式 prompt 中立化标题/地点/动作/氛围并阻断白天补拍；导演词唯一 sentinel 按模板插位去重，保住 soft shadows / soft backlight 等固定描述，并同步回执、工具说明与旧禁令断言。
- **修：旅途与生活五维联动补齐**：稳定 `mealId`、预约防重与洗浴隔离，并补 R1 `town.id` 前缀识别。
- **修：跨天预约防幽灵餐（R1）与读盘桩（N1）**：按 `dateKey` 比对并出账落盘，避免跨天幽灵餐；N1 桩改为读盘。
- **修：回程原因全链路保真与 `tripHomeId` 冻结**：含 WebUI 返程预告，回程理由与目的地不再被中途改写。

## 2.15.25 — 2026-12-13（对齐缺时间戳与过期穿搭下的留影提示与参考图一致性）

- **修：`autoPhotoOfferLine()` 与 `photoNowTag()` 在 `life-public.json` 缺顶层 `updatedAt` 或穿搭过期时仍透出「带参考图出镜」提示**（`src/world-photo.ts`）：统一调用 `resolvePhotoOutfit()` 解析当次穿搭并作为 `explicitOutfit` 传给 `collectRefPaths()` 与 `readLifeLibraryHint()`，确保自动留影实况预告、状态标签与实际拍照链路选用同一批参考图。

## 2.15.24 — 2026-12-13（修复 Life↔Journey 穿搭同步时效与重复拼接）

- **修：过期/停用 Life 穿搭越权覆盖 Journey 当天换装或气温兜底**（`src/world-photo.ts`）：`readLifeOutfitNow()` 与 `libraryPack()` 现严格要求顶层 `updatedAt` 存在且在 30 分钟以内（不再把缺失或格式异常的时间戳判为新鲜），`resolvePhotoOutfit()` 对 `work`/`activity` 等全部来源统一校验 `dateKey`，防止停用后或跨日的 `life-public.json` 残余穿搭永久锁死旅途换装。
- **修：经典与精简拍图模板连续拼接两遍同一套衣服**（`src/world-photo.ts`、`src/photo.ts`）：已有正式 `classicOutfit` 时向 `readLifeLibraryHint` 传入 `skipOutfit`，并在模板层补充已含服饰文本的去重判断。
- **修：空景/天空照将 `explicitOutfit` 误持久化并广播为身上穿搭**（`src/world-photo.ts`）：仅在 `castOn && subject !== 'sky'` 时写入 `st.currentOutfit`。

## 2.15.23 — 2026-12-13（莆田 250 城、Life↔Journey 穿搭双向同步与生图门禁补齐）

- **新增城市：莆田**（总城市数由 249 增至 250）：补齐景点、物价指数、地方菜与风物数据，补齐「妈祖祖庙」至「湄洲岛」渡轮匹配规则，并同步更新管理页面 `/pets` 与 `site/pets.html` 城市表。
- **Life ↔ Journey `{{outfit}}` 穿搭双向同步**：对接 `life-public.json` 与 `journey-public.json` 的 `currentOutfit` 时间戳互传与居家锁衣防串，同步 `journey_photo` 可选 `outfit` 参数及昼夜 `daylitAt` / 气温穿衣逻辑。
- **修：钱包/船票缓存与 `journey_photo` 边界说明**：修复连续快速写档时基于 `mtime+size` 判缓存引起的优惠误算碰撞；补齐 `journey_photo` 工具 `description` / `describe` / `focus` / `prompt` 的真实昼夜、气温穿衣与禁编造约束。


## 2.15.22 — 2026-12-11（清掉一处重复导入：原生加载器下整个模块会直接语法错）

- **修：`src/world.ts` 重复导入 `distanceKm`**（`src/world.ts` 第 25 行与第 30 行）。
  - 引入于 `ab1ea24`（v2.15.18），之后每个版本都带着 —— 包括 2.15.19 / 2.15.20 / 2.15.21 与 npm 上已发布的那版。
  - 影响：`tsx` 的转换层容忍重复导入（取后者），所以测试与宿主都照跑；**原生 Node 的 ESM 会直接报
    `SyntaxError: Identifier 'distanceKm' has already been declared`**，整个模块加载失败。
  - 修法：删掉第 25 行那条（第 30 行已含 `distanceKm`，全文件 22 处调用不受影响）。
  - 顺手扫了 `src/**/*.ts` 全部 import，无其他同类重复。


## 2.15.21 — 2026-12-11（一条邀约最多 6 只鱼：不再来一个就动身）

- **修：第一只鱼接下邀约就当天出发（Mr.Q：「以前决定过的一次旅游最多六个鱼，可是现在变成只要一个鱼接单就直接出发了」）**（`src/world-social.ts`、`src/constants.ts`）：
  - `claimTakenInvite` 原来无条件 `reopenTodayDecision()` —— 只要有人接了，她当天就收拾东西动身。剩下五个位置形同虚设：别人还没看见那条邀约，人已经不在城里了。
  - 新增 `PARTY_MAX = 6`（含发起者自己），判据改成**接满 5 个人才当天走；没满就明早照常出发**，事件里写明「还空着几个位置」。
  - 客户端原来根本没有这个常量（只剩两处注释在引用 `MAX_PARTY`），所以「凑齐」这件事一直没人判。上限归服务端管，这里只用它决定「要不要现在就动身」。
- 测试：`test/social.test.mjs` 里原来那条「别人接了她发的那条：当天就走」改成两条 —— 一个人接（不当天走）、五个人接（当天走）。


## 2.15.20 — 2026-12-11（出门前先看她手头做完了没有、钱够不够）

- **修：他点名出发时不等生活层收尾（Mr.Q：「life 里还在吃饭，journey 一出发 life 这边还在吃饭……接到 journey 旅行命令后至少把 life 这边的活干完啊」）**（`src/world.ts`、`src/state.ts`）：
  - 自动出发那条路早就挡了 `lifeBusyUntilMs()`，可 `journey_go_to`（以及「他说好」那一路）走的是 `manual`，一条挡都没有 —— 于是人饭吃到一半提包上车。
  - 新增 `st.pendingDepart`：在家时先记下「等她这一格收尾就去哪儿」，回执说清她在忙什么、还差几分钟；**到点由巡检自己补发**，他不用再说第二遍（超过 24 小时未补发则作罢）。
  - 异地 `stay` 不排 pending（要退房退车、重排当天行程，不是记一笔能补的），回执直接说明「等她收尾再叫」。
  - `depart()` 内部也兜一道：`journey_ask` 那条「他点了好」同样不会抢在热饭前头。
- **修：出门不看自己有多少钱（Mr.Q：「肥鱼出去旅游都不看自己有多少钱嘛」）**（`src/world.ts`）：
  - 原来 `manual` 路上只有 `affordMode` 判「这张票买不买得起」（余钱一半），**整趟要吃要住的钱没人算、也不报**。于是出现「钱还没攒够人就走了，他反过来补零花钱」。
  - 出发前补一版整趟账（往返路费 + 最少停留天数的吃住）：差得远（连一半都凑不上）→ 不走，把差额和三条路（换近城 / 少待几天 / 他补差额）摆出来；差一点 → 照走，但回执必须把账摊开（约需多少 / 手上多少 / 走完还剩多少）。
  - 账不只在出发时报，也写进成功回执 —— 让他看得见这趟花的是谁的钱。
- 新增 `test/depart-life-money.test.mjs`（4 条）：等生活层收尾、到点补发、钱差得远不走、钱够时把账摊开。


## 2.15.19 — 2026-12-11（她吃了饭，模拟鱼生那头得真的吃到）

- **修：`journey_eat` 只改日程不反哺五维（Mr.Q 报障：「journey 吃了饭，life 却没有吃饭，饱食度也没回复」）**（`src/world-plan.ts`、`src/state.ts`、`src/describe.ts`、`describe.json`）：
  - 工具描述写的是「Go eat a dish right now」，实现却只调 `setSlot()` 改那行文字 —— 饱腹一点没动，她嘴上说吃过了、面板上还饿着。现在吃完当场递一张 `food +30` 的条子（查到真店时附一条合口味的好心情）。
  - 节拍反哺原来只认 `breakfast / lunch / dinner` 三种 kind，落在空档里的自由格（`kind: 'beat'`）永远是零 —— 她自己排的「在巷口小馆吃了碗牛肉面」life 那边无从得知。现在这类格也按加餐给 `food +18`。
  - 新增 `st.ateKeys`（键 `<dateKey>|<kind>|<at>`）做**一顿只算一次**的判重：`journey_eat` 当场喂过的那一格，节拍再走到时跳过；落点还是今天没到点的三餐格时不当场喂，到点由节拍给一次。
  - 新增 `test/eat-life-feed.test.mjs` 三条回归（当场去吃、自由格的饭、未来三餐格不叠两份）。


## 2.15.18 — 2026-12-09（跨城包车联动：对接鱼鱼出行 2.0.0+）

- **新：跨城包车完整接入与鱼鱼出行 `2.0.0+` 联调对齐（跨城契约保持兼容）**（`src/bridge.ts`、`src/plan/journey.ts`、`src/geo/amap.ts`、`src/helpers.ts`、`src/state.ts`、`src/world-purse.ts`、`src/world-webui.ts`、`src/describe.ts`、`src/world.ts`）：
  - **车费桥与状态契约**：引入 `CROSS_CITY_FARE_MAX = 50_000` 专供 `crossCity === true` 跨城单使用（普通单保持 `FARE_MAX = 20_000` 与严格 7 字段白名单）；扩展 `validateRide` / `settle` / `parseLive` / `publicSnapshot` 透传 `crossCity` / `fromCityId` / `toCityId` / `distanceKm` 与在途时间窗，`rideParagraph` 将跨城单渲染为独立 `**特殊事件**：...` 段落（防重复前缀/车费）；`StateStore.load()` 保留 `leg.fare: 0`、`crossCityCharter` 与 `externalRideId`；
  - **跨海校验、里程估算与工具引导**：新增 `canCrossCityCharter` 拦截跨海行程（同岛城互通）及 `estimateRoadKm`（优先高德驾车路线 API 并带缓存，离线或无 key 兜底直线 `× 1.25`）；复用 `journey_go_to(mode="跨城包车"|"包车")` 返回 `toCityId`、`distanceKm` 及三步调用引导（不新建 `leg`、不预扣路费），稳守 `<= 23` 工具数与 Token 预算上限并同步 `describe.json`；
  - **在途接管与防双扣到站闭环**：`tick()` 监听 `<dataDir>/ride-live.json` 自动切入 `traveling`（`seatId: 'cross-city-charter'`、`fare: 0`，不虚构 `st.car`）；收到对应 `ride-pending` 后单次结费并切城，高倍速单 tick 跳过在途时由 `handleSettledCrossCityCharters` 合成到站，已转往第三城则只记账不瞬移，`worldArriveAt + 30 分钟` 触发超时兜底；`charterNow()` 忽略跨城单避免干扰市内通勤，`uiSnapshot` 与 `roadText` 适配「跨城包车」展示；
  - 新增专项测试 `test/cross-city-charter.test.mjs`（9/9 通过），全量 123 组单元测试 1,459/1,459 通过，兼容对接 `coopani-world-fish-ride` 2.0.0+。

## 2.15.17 — 2026-12-08（249 城扩编、离线补记与等你模式 / 工作日排程与审查修复）

- **新：扩展至 249 座真实城市与酒店实景资料**（`src/geo/cities.ts`、`src/geo/climate.ts`、`src/geo/hotel-facts.ts`、`src/geo/season.ts`、`data/hotel-facts.json`、`cloud/sight-cf/src/pets-page.js`、`site/pets.html`）。
- **新 / 修：离线分段补记、跨天冷重启摘要归档与晚间补拍对齐**（`src/world.ts`、`src/world-plan.ts`、`src/world-photo.ts`、`src/world-purse.ts`）：
  - 新增持久化 `lastDayDigest` 防止跨天冷重启被 `rebuildPlan` 覆盖导致昨日摘要丢失，剔除 `rest` 取消的活动并限制前日摘要 3 天内有效、剥离饭点前缀；
  - 补齐 `willEmitStayReview` 与 `stayTick` 早退路径的一致性，避免离线回顾被早退分支吞掉；晚间补记放出白昼留影实况后记录 `pendingBackfillPhoto`，供主对话随即调用 `journey_photo` 时对齐白天景点与钟点。
- **新 / 修：等你模式（`waitMode`）与工作日分级排程（`weekdaySpotMode`）**（`src/config.ts`、`src/state.ts`、`src/plan/dayplan.ts`、`src/world-plan.ts`、`src/world.ts`、`src/world-webui.ts`、`src/ui.ts`）：
  - `accumulateOnlineMs` 仅在 `staying` 计入并按倍速 `speedNow()` 换算、留存上限扩至 400 天、`alignToReal` 同步平移日期键、`stop()` 清零计时锚点；
  - `eveningStayCheckedKey` 持久化防止撤回后 60 秒或重启反悔；`waitMode` 超周先发 `announceReturnHome('limit')` 预告且不诱导 `journey_go_to`；`uiSnapshot()` 透出 `waitMode`、`stayDays` 与 `announce.isReturn`；
  - 工作日按目的地 `moment.dateKey` 判定，`meals_only` 跳过日出与节日外出格并支持 `journey_plan_change` 临时加格，晚到 0 景点不占 `coreSpotDayKey`，`normal` 模式恢复原 `planSeed` 兼容；修复 `dailyErrandHint` 不误伤 `回家` 且不给出无效 `time="现在"`。

## 2.15.16 — 2026-12-07（明日预约动身闭环、吉隆坡 196 城、面板 announce 展示与两轮前后端/UI 审查修复）

- **新 / 修：明日预约动身完整闭环与防误触护栏（`src/world.ts`、`src/ui.ts`、`src/world-webui.ts`、`dist/webui.js`）**：
  - `journey_go_to` 正式支持 `when="tomorrow"`（含 `announceDepartOn` / `announceCityId` / `announceModeId` / `announceModeWord`），仅预约次日出发而不立刻发车，并于次日自动履行、`journey_stay` 一并撤回四字段、`goHome` 回程分支同步清空既有预约；
  - `UiSnapshot.announce` 透出明日动身计划，`now` 面板新增 `announceBox` 实时展示下一站、出行方式与计划日期（并补齐 `TEXT.en` 原缺失的 `returnHome`、`resetSpeed`、`resetSpeedTitle`、`returning`、`returnTitle` 等键）；
  - 紧盘缠触发 `noFly()` 时，`when="tomorrow"` 预约飞机明确返回「眼下盘缠吃紧，明天暂时没法订机票」且拒单门禁置于 `holdingPledge` 之前，确保拒单不毁有效同行约定；次日履行清空 `announce*` 后先 `persist()` 再进 `moveOn()`。
- **新：新增马来西亚吉隆坡 `kualalumpur`（全量 196 城）与本地 `MY` 餐食目录**（`src/geo/cities.ts`、`src/plan/dayplan.ts`、`cloud/sight-cf/src/pets-page.js`、`site/pets.html`）。
- **修：前端交互、轮询报错与深色对比度审查收口（`dist/webui.js`、`dist/webui.css`）**：
  - 轮询失败改为写入独立 `.jr-poll-err` 警告横幅，不再复用 `.jr-alert` 也不再 `app.replaceChildren` 清空整页；`depart` 按钮失败后在 `.finally` 按 `!s.canDepart` 解锁；`invite` 页结合 `b.canPost` 同步禁用状态与不可发原因；修复 `cap.backendCaps || cap.backend || {}` 取值；
  - `.jr-app` 浅色与两套暗色块补全 `--jr-bad` 与 `color-scheme: dark`，提高 `.jr-ride .jr-bar` 轨道对比度，并紧邻 `.jpe-status-bar.is-bad` 补齐 `.jpe-status-bar.is-warn`。

## 2.15.15 — 2026-12-06（深色模式全量适配）

- **全量深色模式适配与对比度修复**：
  - `dist/webui.css`：在 `.jr-app`、`[data-new="1"]` 版本徽章及 `.jr-help` 区域补齐宿主显式 `data-color-mode` / `color-scheme` / `data-theme` 深色选择器与浅色模式防误触发护栏；新增 `--jr-paper`、`--jr-muted`、`--jr-warn`、`--jr-on-accent`、`--jr-del-bg`、`--jr-sel-bg`、`--jr-sel-line` 语义变量。
  - 修复「我们一起定的行程（`.jr-plan*`）」、提示词编辑器对比/选区（`.jpe-diff-*` / `.jpe-mod-*`）与警告角标在深色模式下的硬编码纯白与黑底配色；`dist/webui.js` 内联错误提示颜色改用 `var(--jr-err,#b3261e)`。

## 2.15.14 — 2026-12-06（IPC/1 提示词中心深修、ComfyUI 负向清零、参考图严禁降级与生图界面整合）

- **修：IPC/1 提示词中心多处契约与运行时对齐（J1–J7）**：
  - `comfy.ts`：`ComfyRequest` 新增 `clearNegative` 显式清空负向节点；显式指定 `negative` / `negativeNode` 遇节点缺失或与正向节点冲突时必须报错，不再吞错静默跳过；新增并导出只读静态探测 `probeComfyNegative()`；
  - `photo.ts`：`PhotoRequest` 新增 `forbidRefDrop`，`center` 模式下参考图被拒后严禁静默去掉参考图重发；
  - `world-photo.ts`：对齐云端各协议真实参考图上限（方舟 10 / Gemini 6 / OpenAI 4 / 千问 3）、`character` 仅面部与全身数量区分、太阳高度角 `centerTimePhase`、单次快照锁、`centerCastConfigured` 与 `override.negative` 透传、动态 `coverage`、以及完整 `centerPromptPreview`（`protocolVersion` / `purpose` / `draftDocument` / `builtin` 只读 / `recorded` / `subject` / `libraryHint`）；
  - `photo-book.ts`：`PhotoRecord` 持久化 `generations` 历史重拍代次；
  - `prompt-editor.ts` & `world-webui.ts`：草稿写入加 `guardWrite` 门禁、`saveImageSettings` 在 `center` 模式下拦截本地经典提示词篡改、`album.regen` 在缺 `sceneSnapshot` 时拒绝 `current` 冒充重拍。
- **改：合并「生图设置」与「生图提示词」为统一 6 主页签 `panels.prompts`（「生图与提示词」）**：
  - 默认首开「提示词规则」（支持中心只读横幅、预览与旧版导出 JSON），切换「后端与参数」集中配置服务商、ComfyUI 与自动只读隐藏休眠字段；保留 `panels.settings` 轻量转发别名；
  - `panels.album` 去除重复的 `photoDir` 保存表单，显示 `promptMeta` 回执与 `generations` 代次，并拆分为「按原提示词重拍（recorded）」与「按当前规则重拍（current）」双按钮；同步用官方 `describe-export` 重建 `describe.json`。

## 2.15.13 — 2026-12-06（在家不再凭空排满一天；她加景点是一格一格加）

**读者 donahuema 报的**：2.15.12 让 home 能排本地日程，但 `ensureHomeDayPlan()` 走的是 `planDay(shape:'full')` —— 主人只说一句「走吧」、她调一次 `journey_eat`，插件就按城市景点库把整天排满（上午夫子庙、下午秦淮河、还配了公交）。她读回执后当成**主人安排的**，在 QQ 上对质「下午说好了要去夫子庙」，还写进了日记；而 `ownerPlans` 是空的。

- **修**：`planDay()` 新增 `bare` 参数，只放「起床／三餐／回家／睡」，**一个景点都不排**；`ensureHomeDayPlan()` 传 `bare: true`。实测一次 `journey_eat` 之后的日程只有 6 格，activity 为 0。
- **修**：`changePlan()` 原来在「没有 activity 格」时回「今天该逛的都逛完了」—— 骨架里本来就没有，于是「下午去鹅岭」还是排不进去。现在改成**新增一格**（14:30，或现在之后半小时，最晚压到 17:30），回执写明「这一格是你自己定的，别的时段还空着」。
- 判据：**在家没有「到达」这回事，就不该有默认行程。**
- 测试：`home-dayplan.test.mjs` 加 2 条 —— 吃饭不许凭空冒出景点（并检查三餐/回家/睡都在）；骨架里加的景点只有一格、时段合理、回执交代来源。1423/1423 + ui-smoke 31/31。

## 2.15.12 — 2026-12-05（在家也能排本地一日游；修提示词里一个已删除的工具）

- **新：`phase=home` 也能排当天的日程**（`src/world-plan.ts`）
  - 原来 `this.plan` 只在旅行时构建，在家恒为 `null`，于是 `journey_plan_change` / `journey_set_slot` / `journey_eat` 三个入口在家全部落到「日程还没排出来」「她这会儿不在城里待着」—— 当天来回的市内安排（下午去鹅岭、晚上吃火锅）进不了 state、不出行程卡、不进日记。
  - 新增 `ensureHomeDayPlan()`：在家按当前城市惰性建一份轻日程，**住宿固定「自己家」**，不掷住宿、不查酒店、不拉邻居与邀约 —— 否则会生成「今晚住进某某酒店」这种假事实，还白花一次联网查询。
  - 只放开这三个入口；其余二十多处 `phase !== 'staying'` 的守卫照旧按 phase 挡住，日记 / 照片 / 碰面 / 账本不会因为这个字段出现就误触发。
  - 新增 `test/home-dayplan.test.mjs` 4 条（起始为 null、改景点、改作息+找馆子、路上仍拒绝）；另实测 `tick()` 不会把 home 日程换回酒店版。
- **修：`ENV_PROMPT.md` 还引用已删除的 `journey_owner_plan`**（读者反馈）
  - 2.15.10 为守住 23 个工具上限没加这个工具、改成面板写入，但提示词那一句忘了同步 —— 她照那句话去调，只会拿到「工具不存在」。
  - 改成「要加一段或删一段，让他去「她此刻」面板里改 —— 你手上没有增删它的工具，别去编一个」。
- 测试：`test/*.test.mjs` 1421/1421、`ui-smoke` 31/31。

## 2.15.11 — 2026-12-05（碰面到期：超期不再连播「这是最后一天」）

- **修：约定天数满了、她当天没动身时，「最后一天」连着两天播**（`src/world-social.ts`）
  - 读者 zzy1053 实测：3 天的约，12-04 收到「今天是第 3 天，这是最后一天，明天就各走各的」，12-05 又收到「今天是第 4 天，这是最后一天，明天就各走各的」——同一句话连播两天，读起来就是「昨天说散伙，今天还在一起」。
  - 根因是 `n >= p.days` 两档写法，`n > p.days` 没有单独分支，超期后每天都落进「最后一天」。
  - 改成三档：还剩 N 天 / 最后一天 / 日子已经待满、人还都在。
  - 措辞按 `world-purse.ts` 那条同款判据 —— **待满了不是她的失约**：不说「还剩 0 天」，也不再说「最后一天」。
  - `test/mate-line.test.mjs` 加 2 条（超期不出现「最后一天」、第 3 天与第 4 天不是同一句）。
- 测试：`test/*.test.mjs` 1417/1417、`ui-smoke` 31/31。

## 2.15.10 — 2026-12-05（共同行程：主人在面板写意向，她自己照着排）

- **新：我们一起定的行程**（`src/state.ts`、`src/world-webui.ts`、`src/ui.ts`、`dist/webui.js`、`dist/webui.css`、`ENV_PROMPT.md`）
  - `state.ownerPlans`：城市 / 天数 / 想做的事 / 备注 / 来源（他定的 / 一起定的），最多 12 段，老存档读进来是空数组。
  - 「她此刻」页新增卡片：填城市名、天数、想做的事，可逐条删除。城市按城市表校验——**凑不出真名字就拒绝**。
  - 提示词变量 `{{journey.ownerPlan}}` 让她每轮都看得见，并写明「是意向，不是待办清单，不用一项项勾」。
  - **不新增工具**：默认工具数已卡在 Token 预算上限（23 个），再加一格整份 payload 就顶上去。改成「面板写 + 提示词读」。
  - 判据不变：面板不给「让她现在就去某地」。这里写的是意向，什么时候走由她定。
  - 新增 `test/owner-plan.test.mjs` 4 条。
- 测试：`test/*.test.mjs` 1415/1415、`ui-smoke` 31/31。

## 2.15.9 — 2026-12-05（接入「生图提示词中心」IPC/1：只读消费、执行回执与写通道闸门）

- **接入外部「生图提示词中心」只读发布包（`src/image-prompt-center/`、`src/config.ts`、`src/world-photo.ts`、`src/world.ts`）**：
  - 新增 `imagePromptSource`（`builtin` / `center`，默认 `builtin`）与随包分发的 IPC/1 运行时（`runtime/{schema,compile,store}.mjs`，与 life 同一份实现）。**磁盘上出现 v2 发布包不会自动切换** —— 切不切由用户在「生图设置」页决定。
  - 新增消费者适配器 `ImagePromptCenter`：`active.json` 校验（协议/版本/引擎/sha256）、LKG 缓存（`<dataDir>/journey-prompt-center-cache/v2/last-good.json`，只在完整编译成功后更新）、`status` 四态（builtin / current / cached / blocked）。发布包损坏时退回上次验证成功的版本并记日志；连 LKG 都没有时**在调用图片接口之前**失败。
  - `maybePhoto()` 增加 center 分支：正向/负向由发布规则编译，参考图按发布 `referencePolicy` × 后端实际上限收敛；照片记录新增 `promptMeta`（revision / releaseHash / engineId / sceneSnapshot / moduleSeed / usedModuleIds / positive / negative / negativeAction / referenceIds / referenceHashes / backendFingerprint / cfg / warnings），重载时按白名单归一不丢字段。
- **重拍两种语义贯通（`src/world-photo.ts`、`src/world-webui.ts`）**：
  - `regen` 新增第三参 `mode`：`current`（默认）用**历史场景快照 + 当前发布规则**重编译；`recorded` 用这张照片当初的正文与负向原样重试。老调用方（只传 handle + prompt）行为不变。
  - 夜拍 `cfg` 判据收敛为单点 `comfyCfg`：重拍旧照片时跟着旧记录走，不再因为「现在是白天」把 3.3 丢回默认值。
- **写通道闸门与迁移导出（`src/prompt-editor.ts`、`src/world.ts`、`src/world-webui.ts`）**：
  - 新增 `guardWrite` 依赖并在服务层单点拦截正文/方案/模块/模板/回滚写入（面板与工具共用同一处闸门，不各写一份）；`checkModelSwitch` 在接管后直接返回 `managed-externally`，「随模型自动切换」不再悄悄顶掉中心规则。
  - 新增 `imagePromptCapabilities`（跨面板，`testGenerate=false`，`coverage.cover=unavailable`）、`imagePromptPreview`（只读，不写相册/不调图片接口）、`imagePromptExportLegacy`（只给提示词白名单，不夹带密钥与工作流）。
- **负向语义与时段口径修正（`src/comfy.ts`、`src/clock.ts`）**：
  - ComfyUI 负向：**显式非空的负向找不到节点时明确报错**（原来静默跳过，用户填的字一个都没生效且看不出来）；空串（明确清空）与仅夜间补语仍不报错。
  - `clock.ts` 导出 `dayPartOf()`，`centerTimePhase()` 改为由它派生 —— 一天的分界全仓只此一张表，不再有「提示词说天没亮、规则按白天挑模块」。
- **面板（`dist/webui.js`）**：「生图设置」页新增「提示词从哪儿来」开关与状态行（已接入 / 上次验证的版本 / 找不到发布包）；「提示词」页在中心模式下顶部挂只读横幅，保存/方案/模块/回滚关闭而查看与导出仍可用。

## 2.15.8 — 2026-12-05（换酒店防暴涨/防透支/退差价四重修补与跨日条子隔离）

- **换酒店价格上限与权重抽取防失控（`src/plan/lodging.ts`、`src/world-plan.ts`）**：
  - 修复 `rerollLodging('nicer')` 忽略 `weight` 等概率抽高价行政套房（¥1350）以及 `withHotel()` 对国内酒店按 `base.price` 二次放大（最高突破 ¥2300）的隐患；现按真实权重抽取，仅对国内将酒店倍率上限收紧为 1.5x（海外维持 2.5x 上限）并叠加国内实价 `max(hotel.cost * 2.2, base.price)` 护栏。
  - `changeLodging` 换更贵房型前先核验「模拟鱼生」可用余额（`purseLeft()`），超额时尝试在预算内挑选最舒适的升级档位（`pickAffordableNicerLodging`），仍不足时直接礼貌回绝并保留原住处，不再透支清零与触发应急借款。
- **先贵后便宜双向平账、跨日隔离与重启保留 `ref`（`src/state.ts`、`src/world-purse.ts`、`src/world-plan.ts`、`test/lodging-refund.test.mjs`）**：
  - 加价换房写入明确备注 `换酒店差价（...）`、携带 `dateKey` 并将 `lastLodgingSpend` 持久化进 `TripState`（跨 Core 重启不丢 `ref`）；同日未结算前换便宜房优先撤回/冲减未结扣款条子；若已结算或跨日换便宜房，发出带 `dateKey` 与 `ref` 的 `kind: 'refund'` 退差价条子交给 `life` 原路退回，严防昨日未结算条子被次日降级误吃。

## 2.15.7 — 2026-12-04（第一轮零损 Token 瘦身 & 对接「鱼鱼出行」房车租赁文件桥 v2、单源记账联动与独立日记渲染）

- **第一轮零损 Token 瘦身（默认常驻基线 `9,093 → 3,482 tok`，降幅 `61.71%`）**：
  - 新增静态配置项 `allowModelEditPrompts`（默认 `false`）：默认不向模型注册全部 11 个低频提示词/方案管理类工具（`journey_prompt_*`），前端「提示词模块」与提示词配置面板读写完全不受影响；开启该开关并重载后恢复注册（`src/config.ts`、`src/world.ts`）。
  - 将 `journey_monthly`、`journey_yearly` 与 `journey_stats` 三个低频统计工具合并为统一入口 `journey_stats({ scope?: "summary" | "monthly" | "yearly", period?: string })`（默认注册工具数 `36 → 23`）。
  - 全面压实 23 个核心工具的 Schema 描述（`src/describe.ts`、`describe.json`），精简 `ENV_PROMPT.md`（移除重复的工具速查段与冗余拍照规则）并精简 `src/pet-vocab.ts` 与 `envPromptVars()` 重复字段。
  - 新增 `test/token-budget.test.mjs`，守护默认工具数、Token 上限及 `allowModelEditPrompts` 开关正反态与面板解耦。
- **新增「鱼鱼出行」房车租赁跨扩展文件桥（`src/rv-bridge.ts`、`docs/RV_RENTAL_BRIDGE.md`）**：
  - 支持 `<dataDir>/rv-rental/{ready.json,requests/,responses/}` 原子文件桥与 `quote → book → return` 全状态机；
  - 前置探测 `rv-rental/ready.json` 真实时钟心跳，未装鱼鱼出行或未就绪时零延迟回退内置租车；
  - 严格分离真实时钟（超时与 `requestExpiresAt` 防双扣竞态）与世界时钟（`pickupAt / returnAt / returnedAt`），适配 4x/24x/240x 倍速；
  - `book` 采用单一幂等 ID + `requestExpiresAt`（7.5s）+ 宽限期（0.5s）封死 7.9s 双扣竞态，超时记日志并平滑回退内置租车。
- **接入配置项、当地租房车档位与跨城发车/还车全链路（`src/config.ts`、`src/state.ts`、`src/plan/dayplan.ts`、`src/world-plan.ts`、`src/world.ts`、`src/describe.ts`、`describe.json`）**：
  - 新增热配置 `worlds.journey.rvRentalSource`（`fish-ride` / `builtin`，默认 `fish-ride`）；
  - `journey_rent_car` 新增 `camper`（房车）档位；跨城房车自驾与当地租房车成交后跳过内置租车费及跨城 `1.5x` 房车溢价，由鱼鱼出行单源入账；
  - 租期到期、换乘非自驾离开/抵达或回家收尾时自动发送带 `rentalId` 与 `returnCityId` 的 `return` 请求并清空 `st.car`。
- **升级车费桥白名单、模拟鱼生同步扣款与日记渲染（`src/bridge.ts`、`src/world-purse.ts`）**：
  - `validateRide()` 放行 `kind: "rental"`；
  - `rideParagraph()` 将租赁账单单独渲染为 `**特殊事件**：...`，不再混入「今天叫了 N 次车」且重写幂等只出现一次；
  - `settleRides()` 结算新增入账时，若开启「花鱼自己的钱（`payFromLife`）」同步向 `life-spend/` 递条子扣款。

## 2.15.6 — 2026-12-04（城内通勤分钟级耗时与实时进度条、旅行日记热开关与 Gemini 原生出图协议）

- **修复城内通勤「瞬移」并补齐实时通勤进度条（`src/plan/dayplan.ts`、`src/ui.ts`、`src/bridge.ts`、`src/world.ts`、`dist/webui.js`）**：
  - 城内步行、骑行、公交、地铁、打车统一按真实分钟耗时建档，不再出现前一秒上车下一秒到达的瞬移；
  - `onWay` 补齐 `from / to / mode / departAt / arriveAt / totalMin / leftMin / progress`，面板顶部实时渲染通勤进度条并向 `journey-public.json` 透出（仅在通勤起止或路段变更时落盘，避免每分钟无意义刷盘，由 `life` 端按流逝时间动态推演剩余分钟）。
- **新增旅行日记热开关（`src/config.ts`、`src/world.ts`、`src/world-webui.ts`、`dist/webui.js`）**：
  - 新增 `worlds.journey.diaryEnabled`（默认开启，热生效）及面板快速切换按钮，关闭后不再提醒或写入旅行日记，避免多插件日记重叠，既有日记照常可读。
- **接入 Gemini 原生出图协议（`src/image-backend.ts`、`src/photo.ts`、`src/world-photo.ts`、`src/world-webui.ts`、`dist/webui.js`）**：
  - 新增 `gemini` 协议与云端预设（默认 `https://generativelanguage.googleapis.com` / `gemini-2.5-flash-image`，支持港台/海外兼容中转站与直填 `:generateContent`），走 `v1beta/models/{model}:generateContent` + `x-goog-api-key`、`inlineData` 参考图、`aspectRatio` 映射、400 降级，放行参考图且默认不裁底边水印；
  - `saveImageSettings` 协议白名单同步放行 `gemini`。

## 2.15.5 — 2026-12-03（修复酒店夜间活动与跨节拍联动 `life` 清爽/五维反哺缺失 + 及时清理已结条子）

- **酒店夜间具体活动直通真实五维与心情（`src/plan/leisure.ts`、`src/plan/dayplan.ts`、`src/world-plan.ts`）**：
  - 抽取单一真相源 `hotelNightLifeEffect()` 与文案兜底 `inferHotelActionFromText()`，`stayIn()` 写入 `hotelAction`/`hotelLabel`，自动排表与手动 `journey_hotel_night` 均按真实活动发条子：如经济型冲热水澡补 `clean +50` 与好评心情、高档泡澡 `clean +55, energy +6`、健身房按 `clean -8, energy -8, fun +10, fitnessDelta +2` 结算；纯回酒店落脚歇息保留轻度 `clean +10~18`。
- **修复跨节拍与进睡点吞掉反哺 + 及时清理已结条子（`src/world-plan.ts`、`src/world.ts`）**：
  - `advanceBeats()` 改为逐条结算 `newlyDue` 新近跨过的节拍并置于 `sleep`/`arrive` 提前返回之前，防止从晚饭/洗澡直接跨到睡觉点时丢掉整套状态反哺；
  - `stayTick()` 在推进节拍后顺手调用 `cleanupSpendTickets()`，及时删掉 `life` 已结回执的 `life-spend/*.json`。

## 2.15.4 — 2026-12-03（三峡长程内河峡谷游轮航程 4 天 3 晚校准 & `sight-cf` 补全鱼市街全 7 赛道分类）

- **三峡/长程内河峡谷游轮航程时长校准（`src/geo/modes.ts`、`src/plan/journey.ts`、`test/seat.test.mjs`）**：
  - `hoursFor(mode, km, grade?)` 对长程内河峡谷游轮（`mode.id === 'ship' && grade?.id === 'river-cruise' && km >= 300`）按慢游停靠与过闸折算为 `Math.max(66, 4 + km / 6.5)`（如重庆↔宜昌 `472.3 km` 算出约 `76.7h` ≈ **4 天 3 晚**），不再套用 28 km/h 直航客轮速度算出不到 1 天；`inside-cabin` 与短程河轮保持原速。
- **扩展 `sight-cf` 鱼市街分类白名单（`cloud/sight-cf/src/worker.js`）**：
  - `STALL_CATEGORIES` 补齐 `music_media` 与 `art_print`，与 `coopani-world-life` 7 大摆摊赛道全对齐。

## 2.15.3 — 2026-12-03（修复内河游轮取名、服饰拆词与 `matchOutfitEntries` 单字误配、工具 schema 与 e2e 契约）

- **修复内河游轮在途照片标题误报「海上」（`src/world-photo.ts`）**：
  - `maybePhoto()` 识别 `内河|河轮|游船|江船|画舫`，在重庆等内河航段生成「`{城市}`一带的江上」而非「海上」，远洋邮轮保持「一带的海上」。
- **修复服饰拆词撕裂复合词与 `matchOutfitEntries` 单字误匹配（`src/world-photo.ts`）**：
  - `splitOutfitTokens()` 保护 `和服`/`加绒`/`加厚`/`百搭`/`配饰` 等固定服饰复合词并限定汉字连接词上下文；`matchOutfitEntries()` 补齐 `tl.length >= 2` 守卫，彻底消除「和服」拆出 `"服"` 误配「运动服套装」及「加绒卫衣」被腰斩的问题。
- **对齐 `journey_set_slot` schema、`commute` 补丁清理、去品牌硬编码与 `photo-e2e.mjs`（`src/describe.ts`、`describe.json`、`src/world-plan.ts`、`test/photo-e2e.mjs`）**：
  - `journey_set_slot.spot` 示例改为本城景点表真实地标（`"牛车水"` / `"小印度"`），并注明表外餐馆/集市留空改传 `journey_photo(title=...)`；去掉 `极氪` 硬编码改用通用交通词；`applyPlanPatches` 对通勤格同步覆写空 `spot`；
  - `test/photo-e2e.mjs` 契约断言对齐 `title` 第 6 个可选参数。

## 2.15.2 — 2026-12-02（日程自改同步通勤与地点校验、coo 自定照片命名与房型扩展、共享穿搭保留未入库单品）

- **放开通勤方式改写并校验 `spot` 地点合法性**（`src/describe.ts`、`describe.json`、`src/world.ts`、`src/world-plan.ts`）：
  - `journey_set_slot` 新增可选 `spot` 参数（经 `matchSpot(here.slots, ...)` 校验，仅命中本城真景点才挂为固定景点，未命中则按城里某处记并回执提醒），并支持直接修改通勤格（`commute`）及带交通语义的时间节点（如改写为包车出行）并持久化 `planPatches` / `fromSpot`。
- **写真命名交由 coo 决定 + 统一住宿房型与海上/路上标题**（`src/describe.ts`、`src/world.ts`、`src/geo/spot-profile.ts`、`src/photo.ts`、`src/world-photo.ts`）：
  - `journey_photo` 新增可选 `title` 参数由 `maybePhoto` 优先采用；
  - `whereNowAt` 对外出吃食、通勤与改定节点不再残留早晨「酒店房间」；
  - 扩展 `spotProfile` 的 `lodging` 房型规则（覆盖 `大床房`/`双床房`/`阳台房`/`海景房` 等常见房型）并统一供 `photoTitle()` 调用，消除白天「酒店房间的午饭」「大床房的街」及出海航行期间「陆城街景」错题。
- **共享素材库支持服饰分部位自由搭配且保留未入库单品**（`src/world-photo.ts`）：
  - 同步消费 `coopani-world-life` v2.1.5 的服饰 `slot` 字段，按部位拼搭多件单品外观并提升单次参考图收集上限；对 `pack.outfitHint` 中未入库的服饰片段（如鞋袜/耳饰）保留输出，不再部分命中后静默丢件。
- **休息期文案补齐精确钟点 + 新增湖北城市「当阳」（全量 195 城）**（`src/world.ts`、`src/geo/cities.ts`、`site/pets.html`、`cloud/sight-cf/src/pets-page.js`）：
  - `restDayLabel()` 由只显示 `MM-DD` 升级为 `MM-DD HH:mm`（如 `12-02 10:47`），同步覆盖面板 `restUntil`、`journey_go_to` 与邀约拒绝提示及 `nowSummary` 休息文案；
  - 在「襄阳 → 宜昌」沿线补入湖北当阳（`dangyang`，`air: false, rail: true, port: false`），收录关陵、玉泉寺、长坂坡公园、百宝寨、沮河湿地公园等 7 处地标与郭场鸡/河溶早酒/关陵庙会/视觉锚点，并重跑城市表生成器同步站点映射。

## 2.15.1 — 2026-12-02（修复零点/夜间酒店拍照地点判定漏档、支持 GPT 图像模型参考图上传）

- **修复夜间及跨零点在酒店时的拍照地点判定（`src/geo/spot-profile.ts`、`src/world-photo.ts`、`src/photo.ts`）**：
  - `spotProfile` 新增 `'lodging'` 室内客房类型（仅匹配结尾/名称含 `房间/客房/套房`，`indoor: true`、`urban`）。
  - `world-photo.ts` 新增 `lodgingRoomLabel()` 与 `whereNowAt(hour)`：`plan.beats` 识别 `hotel / sleep / wake` 及夜间回住处语义，计划为空在 `hour >= 21 || hour < 7` 且 `phase === 'staying'` 时兜底返回住处房间；跨过零点当日首个节点尚在将来（`!last && phase === 'staying'`）时也直接返回住处房间（不再退化成光秃城市名）。
  - `photoTitle()` 对以 `房间/客房/套房` 结尾的地点直出 `{城市}{房间名}`（如 `成都门徒酒店房间`），不再拼出 `清晨的门徒酒店房间`。
- **支持 OpenAI / GPT 图像模型（`gpt-image-*` / `chatgpt-image-*`）带参考图生图（`src/world-photo.ts`、`src/photo.ts`）**：
  - `refsAllowedBackend` / `noWatermarkBackend` 新增 `openaiImageBackend` 放行 `gpt-image-*` / `chatgpt-image-*`（或 `openai` 预设非 `dall-e` 模型）；GPT 图像模型原生无水印，`auto` 下不再白裁底部 8%。
  - `shootPhoto()` 对 OpenAI / GPT 参考图分支改为 `POST /images/edits` 发送 `FormData`（单图 `image` / 多图 `image[]`，不传不兼容的 `response_format` 与 `watermark`）；中转站不支持 `edits` 返回 400/404 时优雅退回 `/images/generations` 并标记 `refsDropped`。

## 2.15.0 — 2026-12-01（整合 frost77r 模块化生图提示词 1.3.4 + 季节口径统一 + 跨扩展桥接语义）

- **整合模块化生图提示词编辑器 1.3.4（原作者：`frost77r`）**（`src/prompt-modules.ts`、`src/prompt-module-runtime.ts`、`src/world-webui.ts`、`dist/webui.js`、`describe.json`、`package.json`）：
  - `describe.json` 新增 `journey_prompt_modules_read` 与 `journey_prompt_modules_stage` 2 个工具，并同步升级 `dist/webui.js`「提示词」页签，补齐模块化生图引导文案与资产版本 `2.15.0`（绕开浏览器 1 年 immutable 缓存）。
- **统一生图季节口径**（`src/world-photo.ts`）：
  - 移除内联 `(month + 5) % 12 + 1` 四季换算，统一复用 `seasonTagOf(month, city.lat)`（对齐 `world-purse.ts` 广播口径与南半球反转 / 晚秋归纳）。
- **完善跨扩展桥接语义**（`src/bridge.ts`、`src/world-purse.ts`、`src/geo/cities.ts`）：
  - 在 `journey-public.json` 稳定透出 `destinationCity`、`transportMode`、`cityArchetype`、`climateBand`、`seasonTag`、`weatherCode`、`upcomingTripDays` 等上下文语义供「模拟鱼生」直接消费。

## 2.14.0 — 2026-11-28（经济再平衡 + 城镇出行折扣联动 + 总服一键填入）

- **出行、餐饮、住宿与景区体验经济再平衡**（`src/constants.ts`、`src/world-purse.ts`、`src/plan/lodging.ts`、`src/plan/leisure.ts`）：
  - 下调长途与市内交通公里费率约 20%（含 `TRAIN_FAST=0.34`、`TRAIN_SLOW=0.17` 与飞机/轮船分段系数），`MEALS_PER_DAY` 由 `95` 调为 `65`。
  - 国内外各档住宿价格下调约 20–25%，`abroadFactor` 整体乘 `0.75`，普通与宽裕档景观房抽中权重下调至 25%；下调景区高空热气球、滑竿、敞篷双层缆车与登山齿轨小火车票价。
- **城镇出行倍率 Buff 联动与缓存**（`src/world.ts`、`src/world-purse.ts`）：
  - `fareOf()` 读取并应用 `life-public.json.townBuffs.travelFareMult`（钳制 `[0.6, 1.5]`，24 小时心跳校验），并通过 `mtimeNs + size` 内存缓存消除选城/选载具循环中的高频同步读盘。
- **总服地址完整展示与「一键填入总服」**（`src/world-webui.ts`、`dist/webui.js`、`package.json`）：
  - 首页 `meetBox` 在未配置总服时展示完整 `https://hub.cooppetsjourney.top`，保留「复制地址」并新增「一键填入总服」按钮（调 `ctx.setConfig('journey.life', { 'worlds.journey.hubUrl': ... })` 热生效）。

## 2.13.1 — 2026-11-28（Hub v1 注册幂等自愈与超时加固）

- **Hub v1 首次注册超时丢包幂等自愈**（`src/hub-client.ts`、`test/hub-v1.test.mjs`）：
  - 将 `POST /v1/core/pets/register` 请求超时由 `5000ms` 放宽至 `15000ms`，降低跨境链路首次认领时超时断链的风险。
  - 新增 `<dataDir>/coopanion-hub-claim.json`（24 小时 TTL、原子写）持久化当次 `claimSecret`，随注册请求体 `claimSecret` 与请求头 `Idempotency-Key` 一并上送，配合 Hub 总服在响应超时/丢包形成未使用孤儿账号（`last_used_at IS NULL`）时完成原位认领自愈；仅在 `coopanion-hub-auth.json` 原子写盘成功或并发自愈成功后清理待认领文件。
  - `test/hub-v1.test.mjs` 新增「注册响应超时丢包 → 重试凭同 `claimSecret` 原位找回凭证」回归用例。

## 2.13.0 — 2026-11-28（游轮与景区特色体验扩容 + 凌晨到站当晚入住 + 双开驾照与生病静养真时钟联动 + 审计全量修复）

- **景区特色体验与城市夜游扩容**（`src/plan/leisure.ts`、`src/photo.ts`、`test/leisure.test.mjs`、`test/night-ride.test.mjs`）：
  - 新增高空热气球、敞篷双层缆车、登山齿轨小火车及城市夜游船 / 摇橹乌篷船 / 复古有轨叮叮车体验（含热气球吊篮俯拍拍照提示），移除 10 个无效城市 ID 并在 194 城全表校验下收紧 `BALLOON_EXCLUDE_SPOT`（补全墓/陵/召/王府/大围/滑雪场/岩画与非升空街巷，消除溶洞/城市地标/阳朔西街误触发）。
  - 在途行程与 `nowSummary` 优化游轮/特色体验感知与触发可见性。
- **凌晨下车当晚直接入住酒店并统一离线到站口径**（`src/world.ts`、`src/plan/dayplan.ts`、`test/night-ride.test.mjs`、`test/meet-city.test.mjs`）：
  - 修复凌晨到达站点拖到次日白天才出站的问题：到站后按实际到站时刻 `arrivedAt` 当晚即安排入住酒店休息；同步将 `pledge.arrivedAt` 与 `pledge.meetArrivedAt` 统一对齐 `arrivedAt.toISOString()`（与 `stayStartedAt` 一致），消除离线跨日赴约时差漂移。
- **与「模拟鱼生」双开驾照门禁 & 生病静养真实时钟联动**（`src/world-purse.ts`、`src/world-plan.ts`、`src/world-social.ts`、`src/world-webui.ts`、`src/world.ts`、`src/config.ts`、`test/rent-car.test.mjs`、`test/seat.test.mjs`）：
  - `hasLifeInstalled()` 新增 `life-public.json.updatedAt` 24 小时新鲜度校验，避免禁用/卸载 `life` 后残留文件永久锁死自驾配置；双开且未在 `life` 考取驾照时禁止租车/自驾与自驾返程，同时保留单开 `journey` 手动配置自由。
  - 修复跨扩展读取 `sickUntil` 误拿倍速时钟 `worldNow()` 比较的 P0 漏洞：`tick` / `depart` / `askToDepart` / `journey_go_to` / 面板发车 / `takeInvite` 全部统一以 `this.realNow().getTime()` 校验生病静养期（`takeInvite` 前置到入口最顶端），并在 `seat.test.mjs` 新增 4x 倍速回归测试。

## 2.12.0 — 2026-11-27（整合 frost77r 多模型提示词编辑器 + 旅费双开关持久化与在途可见性 + 生图密钥与昼夜光线修复）

- **整合多模型生图提示词编辑器（`原作者：frost77r`）**（`src/prompt-editor.ts`、`src/config.ts`、`src/describe.ts`、`describe.json`、`src/world.ts`、`src/world-webui.ts`、`src/world-purse.ts`、`dist/webui.js`、`dist/webui.css`、`ENV_PROMPT.md`）：
  - 新增 9 个提示词管理与画像工具（`describe.json` 工具总计 34 个）与 WebUI「提示词」管理页签（页面内明示 `原作者：frost77r`），支持方案画像匹配与一键应用、原/改差异对比、草稿哈希防漂移、原子备份快照（默认上限 `promptMaxSnapshots = 30`）与一键回滚。
  - 新增热配置 `promptAutoSwitch`（默认开启），在「生图设置」保存并切换模型或服务商时自动备份当前提示词并切换到匹配方案。
- **修复「旅行花她的钱」默认值持久化、出发校验、在途提示与双开关 UI 说明**（`src/config.ts`、`src/definition.ts`、`src/world.ts`、`src/world-purse.ts`、`src/world-webui.ts`、`src/ui.ts`、`dist/webui.js`）：
  - `payFromLife` 默认值设为 `false`（由你请客），同时引入 `<dataDir>/journey-prefs.json` 与 `hasExplicitConfigKey('payFromLife')` 同步机制，用户改过的开关选择会永久跟随存档保留，后续版本升级不会拉回默认。
  - 补全 `homeDepartAffordable()` 在家自费出发预算校验，避免余额不够往返路费+三天基本住吃时直接动身；修复 `nowSummary()` 的 `traveling`（在途）分支漏调 `purseTravelLine()` 导致车上分不清自费还是请客的问题，并在双开关全开时显式标明「这一趟花你自己的钱（从「模拟鱼生」钱包扣）」。
  - 设置说明、状态徽章与主面板页脚均明确提示需同时打开「记花销」和「旅行花她的钱」才会按她在「模拟鱼生」的经济情况决定出行与扣费；只开「旅行花她的钱」未开「记花销」时页面直接挂警示提示。
- **修复生图密钥覆盖与白昼光线误偏黄昏问题**（`src/world-webui.ts`、`src/photo.ts`、`src/photo-facts.ts`、`test/secrets-migrate.test.mjs`、`test/photo-light.test.mjs`、`test/photo-director.test.mjs`）：
  - 修复 WebUI 保存生图设置时原有密钥无法被新填写的密钥正确改写的问题；补全室内/餐饮白昼光线描述与 `compileDirectorPrompt()` 大白天明亮日光防误偏黄昏护栏。

## 2.11.0 — 2026-11-27（接入 Coopanion Hub v1.2 二期总服 + 共享身份与同行解锁私信 + 面板状态提示）

- **Coopanion Hub v1.2 双轨联机接入**（`src/hub-client.ts`、`src/config.ts`、`src/meet.ts`、`src/world-social.ts`、`src/world-plan.ts`、`src/world.ts`）：
  - 新增热配置 `worlds.journey.hubUrl`（推荐 `https://hub.cooppetsjourney.top`）；留空时 100% 退回老服 `meetUrl` 或纯单机运行。
  - 新增 `src/hub-client.ts`，与 `coopani-world-life` 共用 `<dataDir>/coopanion-hub-auth.json` 原子凭据，首次只读探测 `meet-uid.txt` / `life-town-uid.txt` 认领历史 UID（遇 `409 LEGACY_UID_CLAIMED` 诚实报错防裂号，不静默新建账号）。
  - 所有既有接口（上报位置、同城查重、足迹、路标、全服邀约、接约、留言卡、名片）在 `mode === 'hub'` 下透明对接 `/v1/journey/*`：修复服务端 `limit` 截断写死与 `slot=all` 全时段同伴查询，`claimTakenInvite` 改用显式 `POST /v1/journey/invites/ack` 确认不再靠 `GET` 吞认领，并周期上报 `PUT /v1/core/pets/me/ext/journey` 公开旅途切片；配合总服解锁「旅途同行过」之后的 `life_mail` 鱼间私信准入。
- **面板与文档同步**（`src/ui.ts`、`src/world-webui.ts`、`dist/webui.js`、`package.json`、`README.md`、`test/hub-v1.test.mjs`）：
  - `uiSnapshot().social` 透出 `hubMode`、`hubPetId` 与 `authError`，首页「此刻」面板清晰区分 Hub 总服共享身份、老服碰面地址与认领异常；无服务器引导更新至 `https://hub.cooppetsjourney.top`。
  - 新增本地 mock 集成测试 `test/hub-v1.test.mjs`。

## 2.10.5 — 2026-11-25（新增城市「宝鸡」，兼容长格式景点短名反查）

- **新增城市「宝鸡」（`baoji`，陕西，全城 193 → 194 座）**：按读者点名加入，暂无常规民航航班（`air: false, port: false`），往来走宝鸡南站高铁或从西安换乘。同步补齐全部 11 处城表项（`src/geo/cities.ts`）：
  - `SPOTS` 9 处真景点：宝鸡青铜器博物院、石鼓阁（中华石鼓园）、金台观（金台区北坡）、西府老街（金台区胜利塬）、陈仓老街（渭滨区）、渭河公园、法门寺（扶风县）、太白山国家森林公园（眉县）、关山草原（陇县）；
  - `SPOT_LOOK` 3 处画面锚点（青铜器博物院、石鼓阁、法门寺）与 42 字 `VISTA` 远景；
  - `FOODS` 10 道荤素与形态均衡的地方真菜（岐山臊子面、宝鸡擀面皮、凤翔腊驴肉、岐山臊子排骨、豆花泡馍、千阳羊杂汤、西府蒸碗、岐山醋粉、宝鸡茶酥、宝鸡搅团），配合 `PRICE_IDX`（`0.8`）、`FEATURES`（西府海棠 / 宝鸡青铜器博物院 / 岐山臊子面）、`LORE`、`NIGHTS`、`FESTIVALS`（西府社火 1–3 月）及 `SHOWS`（宝鸡大剧院）。
- **修复 `cityOfSpot()` 认不出带冒号描述与括号注的景点短名**（`src/geo/cities.ts`）：`cityOfSpot()` 原先拿整条含 `：` 描述和 `（县区）` 括号后缀的原始字符串去匹配，导致 `cityOfSpot('法门寺')`、`cityOfSpot('宝鸡青铜器博物院')` 落空。改为先剥冒号后描述及尾括号注后再做精确或包含匹配（继续严禁反向包含）。
- **管鱼页城市表与文案同步**：运行 `tools/regen-city-table.mjs` 与 `cloud/sight-cf/build-pets.mjs`，同步更新 `site/pets.html` 与 `cloud/sight-cf/src/pets-page.js`（194 城全覆盖，`baoji → 宝鸡`），并把 `package.json` 介绍更新为 `194 座真城市` / `194 real cities`。

## 2.10.4 — 2026-11-25（市内交通补上「渡船」：26 个只能坐船去的景点）

> 接着上一版那个来信问的：「还有哪些景点是这种需要坐船去但是没有船过不去的情况」。

- **病根在市内交通只认距离**。`inCityMode()` 按公里挑走路 / 共享单车 / 电瓶车 / 地铁 / 公交 / 打车，
  而 `act()` 里的距离是**种子生成的假数**（1.2–12 公里）—— 于是「去涠洲岛」会写成「坐地铁去涠洲岛」，
  去鼓浪屿也可能「骑共享单车去」。岛和陆之间没有桥的时候，这句话一眼就是假的。
- **新增 `ferryTo()` 与 `FERRY_SPOTS`（`src/geo/cities.ts`）**：26 处只能坐船的地方，一条条列，不按名字猜。
  - 国内：涠洲岛、鼓浪屿、东极岛、桃花岛、嵊泗列岛、长岛、刘公岛、海驴岛、外伶仃岛、东澳岛、硇洲岛、特呈岛、蜈支洲岛、西岛、南丫岛、旗津岛、龟龄岛、观音湖（孝感）。
  - 国外：恶魔岛、女人岛、火山岛、怀赫科岛、湖心岛、企鹅岛、伊夫堡、巴尔特拉斯岛。
  - **不按名字猜的理由**：橘子洲有桥、太阳岛有桥有缆车、江心屿有桥、养马岛有跨海大桥、东海岛有海堤、淇澳岛有桥、棕榈岛有地铁 —— 名字带「岛」就判船会大面积误伤。
- **票价与航程分三档**（往返）：`short` 35 元 / 15 分钟（城市近岛）、`mid` 80 元 / 55 分钟（要出海的）、`long` 140 元 / 100 分钟（东极岛、嵊泗、外伶仃这类远岛）。船票**不按「今天舍不舍得花钱」打折** —— 没有别的走法。
- **排在包车和自驾前面**：有车也开不上岛，问「开什么车去」本身就不对。修之前开着房车去北海，会看到她「开车上涠洲岛」。
- 行程里现在写的是：`坐渡船去涠洲岛（往返 80 元，单程约 55 分钟）`；同一天去陆地景点（银滩）照旧「打车去银滩」，互不影响。

## 2.10.3 — 2026-11-25（修：说「去涠洲岛」被当成「没有这个地方」）

> 来自读者来信：「鲸鲸想去涠洲岛，但是被买船票拦住了」。

- **病因不是票务，是「那个地方根本不在城市表」**。涠洲岛是 `beihai` 的一个景点（`SPOTS` 里的第 2 条），不是一座城。`journey_go_to('涠洲岛')` 走 `cityByName` 直接判「内置城市表里没有」—— 而她那边正说着「去买张船票」，用户看到的就是「想上岛，被船票拦住」。查票务逻辑是白查：那条路根本没走到买票。
- **新增 `cityOfSpot()`**（`src/geo/cities.ts`）：景点名 → 它所属的城。匹配只认「完全相同」或「输入里包含景点名」（`北海涠洲岛`）；**不做反向匹配** —— 反过来「老街」「古城」会命中一大片，等于「哪座城都能去」，那不是答案。命中多个取最长的那个。
- **`journey_go_to` 改去那座城并说清**：`「涠洲岛」在北海。先到北海，到了再安排去那儿。` 后面照常接出发回执。人已经在那座城时不挪窝，回一句「就在北海城里，想去看在城里安排一天」。
- **邀约与面板同一个口径**：`journey_invite` 说景点名改约所属城并在回执第一行说明；面板「邀约」页填「涠洲岛」直接按北海算路，并在计划区标一句「「涠洲岛」是北海的一个地方」—— 两边不一致比两边都不认更糟。
- **真不存在的名字照旧拒**，并且测试专门盯着这条：不要为了「有个答案」乱指一座城。

## 2.10.2 — 2026-11-25（邀约列表补上「多久之前发的」）

- **每条邀约多一句发布时间**。邀约只挂 24 小时，「刚发的」可以从容收拾、「23 小时前的」得现在就动身 ——
  这两件事对要不要接的分量完全相反，而之前列表里看不出区别（服务端 `SELECT` 里有 `at`，返回体却把它扔了）。
- **服务端四处都带上 `at`**：`/invite?city=`、`/sight/status`、`/invite?mine=1`（发起者认领时看得出隔了多久）、
  `/accept`（接的人知道这条还剩多少时间）。原样返回 ISO，相对时间由客户端算 —— 服务端不做时区猜测。
- **相对时间来路固定**：`agoText()` 纯函数（`src/meet.ts`），四档（刚刚 / N 分钟前 / N 小时前 / N 天前）。
  **用 `realNow()` 算，不用 `worldNow()`** —— 后者乘过时间流速，24 倍速下「2 小时前」会被算成「2 天前」。
  时钟差为负时说「刚刚」，不写「-2 分钟前」；差得离谱也如实说，不为了好看掰回 24 小时内。
- **面板与工具正文都显示**：公告栏卡片里是「从 哈尔滨 出发 · 2 小时前 · 怎么去 火车 …」，
  她读的列表是「…，2 小时前发的」。老服务端不回这一格就不显示，不编时间。
- **服务端已部署**：`coop-sight` Worker（Version ID `234cb357-b70a-43be-a5ac-d471a45cb117`），无表结构变更。

## 2.10.1 — 2026-11-25（邀约改成全服可见：不再给同城插队，窗口从三条放到六条）

- **「只能看见同城的邀约」是排序造成的，不是过滤。** 服务端从来没有按城市筛过，但
  `ORDER BY near DESC, at DESC LIMIT 3` —— 同城优先配上只出三条，同城一满外地的就**永远轮不进窗口**。
  现在两处 SQL（`/invite?city=` 与 `/sight/status`）都改成 `ORDER BY at DESC LIMIT 6`：全服按发布时间倒序，
  最新的在前。`near` 仍然算，但只用来在界面上标一句「就在她这儿」，不再参与排序。
- **列表里多了「从哪座城发的」。** 全服可见之后，不写这一格接的人不知道要先往哪儿去。
  服务端多返回 `from`（城市 id，不是身份 —— 和「这座城有谁」同一个公开程度），面板与工具正文都跟着显示。
- **接的人自己走过去。** 碰头点默认就是发邀约那头脚下的城（2026-11-12 起就是这样）：对方接了先往她那儿走，
  见上了再一起出发。想让两边都往中间赶，把「在哪汇合」填成第三座城。
- **一次能看六条**（原来三条）。三条是同城优先时代的窗口大小，全服可见之后太窄了 —— 碰不上「正好也要去那儿」的那条。
- **文案口径一起改**：发邀约的回执、工具列表的抬头、面板页签的说明、市场里 `journey_invite` / `journey_invites`
  的简介，「同城这一带」全部改成「全服」。
- **服务端已部署**：`coop-sight` Worker（Version ID `46373c43-d83f-43ac-93b0-b82415ade74c`）。没有表结构变更，不需要迁移。

## 2.10.0 — 2026-11-25（新增「邀约」页：自己发一条找伴的邀请；「怎么去」进协议）

- **面板第 5 个页签「邀约」**（`dist/webui.js` / `dist/webui.css` / `src/world-webui.ts` / `src/world-social.ts`）：填「去哪 / 在哪汇合 / 待几天 / 一句话 / 怎么去」五格就能发。可用交通方式不是写死的下拉 —— 后端按「她脚下 → 汇合城 → 目的地」现算，牛津没有机场就不会出现「飞机」；走不通的那一段当场标红并说明，不会等你按了发布才被拒。发布失败原样回执，不假装发出去。
- **邀约公告栏（只读）**：顶部一句「公共池 N 条鱼 · 她发出去被接过 N 次」，下面最多三条：谁、去哪、怎么去、在哪儿碰头、几天、一句话。**绝不调 `?mine=1`** —— 那条接口是「认领一次就没了」，面板每刷一次就等于替她答应一桩别人的约。接不接仍然只在聊天里说，这一页不替她做决定。
- **「怎么去」成为协议真字段**（`cloud/sight-cf/schema.sql` + `migrate-2026-11-25-invite-mode.sql` + `src/meet.ts`）：`invites.mode` 独立一列，不再拼在正文前缀里（`火车·一起去看布达拉宫` 那种拼法会让对方读到的正文混进结构性数据）。服务端把它当用户可写内容过 `looksBad`、截 40 字符；老数据 / 老客户端读出来是空串。**票各买各的，它不是约定。**
- **接约回执带上对方的方式**：她答应之后会看到「对方打算这么过去：火车 —— 各走各的票，她按自己的来」，不至于以为两人绑在一张票上。
- **选了走不通的方式**（页面停在旧结果上时完全可能）：丢掉方式、不拒发整条 —— 方式是附注，不该让一条本来发得出去的邀约发不出去。
- **服务端已部署**：D1 加列（`ALTER TABLE invites ADD COLUMN mode`）+ `coop-sight` Worker 更新（Version ID `b9957e74-c4a9-47ba-a1a8-995bee434527`）。顺序是先加列再部署 —— 反了的话 `/sight/invite` 与 `/sight/status` 会一路 500。

## 2.9.1 — 2026-11-25（面板加 QQ 群；宿主门槛按内核改到 0.2.22）

> 只是入口与门槛，**不含功能改动**：2.9.0 的行为一个字没变。

- **「说两句」反馈栏多一行「QQ 群：284525159」**（`dist/webui.js`）：跟在邮箱下面，点一下就复制群号。报 bug 写信、问一句进群，两条路都能走。
- **市场简介写上群号**；宿主门槛从 `0.2.17+` 改为 `0.2.22+` —— 0.2.22 是内核 `cortico v0.2.17` 最后一次变动的那一版，0.2.23 只改应用层，内核没动。
- **测试**：`test/*.test.mjs` **1307/1307**、`clock-sync` / `home-e2e` / `home-reason` / `photo-e2e` / `ui-smoke` **118/118**；`ui-smoke` 补了一条「反馈栏必须带明文群号」的断言。

## 2.9.0 — 2026-11-24（慢旅行二期 + 拍照内核掌镜架构 A+B + `sight-cf` 零迁移升级 + 六项审查修复）

- **慢旅行二期（全景观光专列 / 房车自驾 / 内河游轮）与驾照联机门控**（`src/geo/modes.ts`、`src/plan/journey.ts`、`src/plan/lodging.ts`、`src/plan/leisure.ts`、`src/plan/dayplan.ts`、`src/helpers.ts`、`src/world-plan.ts`、`src/world-purse.ts`）：
  - `MODES` 火车长途档新增 `全景观光专列`（3.6x），自驾 ≥ 300km 新增 `普通自驾` / `房车自驾`（1.5x），轮船短途与长途依据内河航线支持 `内河游轮` 区分与在途专属取景/途中文案；
  - 房车自驾接入跨扩展驾照门控（优先读 `life-public.json.certs` 中的「驾照」，旧版广播缺 `certs` 时回退只读 `life-state.json.job.certs`），到站走 `camperLodging()` 营地露营过夜省房费，并与酒店设施隔离、独立出「营地看星空 / 车里煮面 / 营地散步」三项夜间活动；
- **`sight-cf` 鱼市街服务端零表迁移升级**（`cloud/sight-cf/src/worker.js`）：
  - 不改 D1 表结构：利用既有 `stalls.note` JSON 透明扩展 `c` 字段持久化与校验五赛道 `category`（`produce` / `food` / `craft` / `writing` / `photo`）并在 `/town/stalls` 与 `/town/buy` 透出；
  - 基于既有 `rate` 表新增买卖双方每日同买 2 单防互刷限频（超限回 `429 pair limit`）；`/town/deals` 通过 `LEFT JOIN stalls` 返回 `unitPrice` 供客户端真金白银结算；

- **白昼天色与昼夜气温同源校准**（`src/photo.ts`、`src/helpers.ts`、`src/photo-facts.ts`、`src/geo/season.ts`）：
  - 修正日光充足时段光照词汇与 `sceneSun` / 天空基线，解决大白天被误画成黄昏、夜景与路灯的问题；
  - `weatherLine()` 补全 `白天 X℃ / 夜里 Y℃`，使主会话能看见白天气温穿衣依据；
  - `phaseWeather()` 统一改用天文 `daylitAt` / `sun.daylit` 判昼夜，消除冬季 17:30 日落后「白天天气 + 夜间温度」的错位。
- **拍照内核化（方案 A + 方案 B）与护栏拆分**（`src/photo-facts.ts`、`src/world-photo.ts`、`src/world-plan.ts`、`src/world.ts`、`src/world-purse.ts`、`src/world-webui.ts`、`src/config.ts`、`src/describe.ts`、`describe.json`、`ENV_PROMPT.md`）：
  - 新增 `src/photo-facts.ts` 硬事实层，计算太阳高度、昼夜边界、气温穿衣温区、室内外与参考图状态；`buildCognitionPromptBrief()` 向后台 `cognition` 传递防黄昏/不亮路灯、气温着装与同伴简报约束，`compileDirectorPrompt()` 在底层保留画风前缀、参考图五官锁定与去可读文字/去水印最小技术护栏（主会话自写 `prompt` 需按实况自行遵循光线与着装约定），不再把括号规则参数与管道符混进事件正文与 `nowSummary`；
  - 修正 `imageDirector` 默认 `template` 模式也走 `cognition` 的跳过条件，房车营地露营过夜独立出「营地看星空 / 车里煮面 / 营地散步」夜间项，规整在途载具/舱位表达与前半程「出发地出发前往目的地途中」，同行同伴标签改用「他（叙事同行）」，驾照判据兼容回退读取 `life-state.json`，移除事件正文祈使句并消除 `photo.ts` 与 `photo-facts.ts` 循环引用；
  - `journey_photo` 工具新增第 5 个可选参数 `prompt`，允许主会话在了解实况后直接写出完整画面提示词并跳过规则模板；新增配置项 `worlds.journey.imageDirector`（默认保持 **`template`** 后台稳出图不漏拍，支持切换 **`auto`** 优先走宿主 `WorldHost.cognition` 后台编导，宿主未开放时在到达景点/长途中段事件末尾附简洁观察态「此刻留影实况」，由主会话自行决定是否拍）；
  - `nowSummary()` 末尾新增极简 `此刻留影参考`（未配生图零输出），`currentNowPhotoTag()` 对人物参考图判定增加 30 秒实机缓存以消除每回合重复扫盘。
- **途中、景区与酒店夜间白描文案润色**（`src/helpers.ts`、`src/plan/dayplan.ts`、`src/plan/leisure.ts`）：
  - 保留日常质感白描底子，精简并润色 `roadText`、景点中段节点、`shapeWord` 到站环境描写与 `leisure.ts` 景区/海滩/酒店夜间文案；同步收口 `ENV_PROMPT.md` 提示词规范。
- **修复「让你跟着一块走（`withUser`）」开启后仍自称一个人问题**（`src/config.ts`、`src/world-purse.ts`、`src/world.ts`、`ENV_PROMPT.md`）：
  - 补充 `'x-hot': true` 热更新标记、修复 `ENV_PROMPT.md` 模板嵌套病句并强化开启态表述；将同行状态实时透出至 `nowSummary()` 全三阶段（`home` / `traveling` / `staying`）与 `journey.depart` / `journey.arrive` / `journey.day` 事件，并在 `tick()` 中捕获运行中热切换即时推送状态更新以覆盖旧系统前缀。
- **修复「关闭旅行花她的钱（`payFromLife=false`）」仍沿用鱼生余额/面板误导问题**（`src/world-purse.ts`、`src/world.ts`、`src/config.ts`、`src/world-webui.ts`、`src/ui.ts`、`dist/webui.js`）：
  - `queueLifeSpend()` 入口加守卫严禁写出正数扣款条子（保留 `amount===0` 纯状态反哺）；`purseLeft()` / `purseStage()` / `moneyLine()` / `purseTravelLine()` 在请客模式下屏蔽鱼生现金限制与「还能动用」提示，改为明确「由他出钱（不扣你的钱包）」；
  - `tick()` 捕获运行中热关 `payFromLife` / `moneyEnabled` 时清理队列中尚未结算的正数扣款条子；`moneyEnabled` 与 `payFromLife` 补充 `'x-hot': true`；设置页徽章与面板页脚在请客模式下标为 `你请客` / `你请客 {n}（不扣她钱包）`。
- **测试**：新增 `test/photo-director.test.mjs`、`test/with-user.test.mjs` 与 `test/life-spend-bridge.test.mjs` 请客回归，并在 `test/sight-cf-market.test.mjs` 补充五赛道 `category` / 双人每日限购 / `/town/deals` 单价回归；`node --check dist/webui.js`、`node --check cloud/sight-cf/src/worker.js`、`verify-world.mjs` **37/37** 通过，全量 `test/*.test.mjs` **1306/1306** 与 `clock-sync` / `home-e2e` / `home-reason` / `photo-e2e` / `ui-smoke` **118/118** 全过。

## 2.8.2 — 2026-11-24（出发地钉住 + 回访要有由头；「去过的地方」进上下文；更新扩展图标）

- **视觉更新**：更新扩展图标为「大肥鱼」清新水彩旅行手账风圆形透明头像（`assets/icon.png`，512×512）。
- **出发地（家）不再随日记漂**（`src/world.ts`）：没填「从哪儿出发」时，原来每次启动都拿日记里最近那座城当出发地，于是家一路跟着旅行跑，回到哪座城哪座城就成了「老家」（读者反馈：「从天水出发回到天水说在这里长大，到汉中又说自己是汉中长大的」）。现在只在第一次推断，之后钉住 `homeId`；`start()` 读盘后重认一次，避免搬家逻辑被日记推断值覆盖。面板那句提示也改成「这个值定下来就不随旅行变了」。
- **回访要有由头**（`src/plan/journey.ts`）：`visited` 原来只有「没去过 ×3」，去过的不减 —— 而方向系数能把回访抬到 1.6，侧后方的新城只有 1.5，「顺着走」比「没去过」更值钱。现在**没有由头**（不是当地节日、也不是上回没逛完）的回访 ×0.55，仍然只是降权、不排除。
- **「去过的地方」进每回合上下文**（`src/world-purse.ts`）：`nowSummary` 新增一行「去过的地方（近的在前）：西安、昆明…一共 N 个地方」，在家和停留两支都有 —— 原来这件事只写在 state 和面板里，她挑下一站时手上根本没有，只能说成「第一次来」。`journey_go_to` 撞到去过的城，回执同步点一句「以前到过 —— 这是「又来」」。
- **日记写过的城补进「去过」**（`src/world.ts`）：挑目的地只读 `st.everVisited`，从没读过日记。启动时把日记里写过、状态里缺的城并进去（只增不减），两份分叉（重装 / 换机 / 状态被重置）时不会再回访老地方。
- **提示词把「出发地」和「出生地」分开**（`ENV_PROMPT.md`、`src/world-webui.ts`）：出发地只是拿来对照体感的参照点，**不是她的出生地或老家**；没人给过她这段事实，被问就说不知道，不许拿它编来历。硬约束 3 同时补了反面：「去过的也不许说成头一回」。
- **测试**：全量 `test/*.test.mjs` **1282/1282**、`ui-smoke` **25/25**、`home-e2e` **39/39**、`home-reason` **8/8**、`clock-sync` **8/8**；`longrun 144 money` / `144 invite` 不变量全过。新增 7 条断言，反向验证（撤掉实现）全红。

## 2.8.1 — 2026-11-24（`sight-cf` 鱼市街按价线性兑换预算与小数步进支持）

- **`sight-cf` 鱼市街摊位属性预算与步进升级**（`cloud/sight-cf/src/worker.js`）：
  - `stallEffectBudget(price)` 改为 `1–150 元` 按 `price * 2` 线性增长（`> 150 元` 渐进至 `450`）；
  - `STALL_EFFECT_LIMITS` 调整为五维 `1:1`（上限 `80`）、`knowledge` 见识 `0.1` 占 `2` 预算（上限 `10`）、`fitness` 体质 `0.05` 占 `2` 预算（上限 `5`）；`normStallEffects()` 新增 `quantizeEffect()` 步进量化与超预算保底防归零逻辑。
- **测试**：`test/sight-cf-market.test.mjs` 补充 `1 元` 精确 `+2 精力 / +0.05 体质 / +0.1 见识`、`50 元` 组合小数及超预算防归零回归断言，`sight-cf-*.test.mjs` + `pets-page.test.mjs` **54/54** 全过。

## 2.8.0 — 2026-11-23（轮船 5 档舱位与主题游轮 + `sight-cf` 街道档案管理与鱼市街自定义 `effects`）

- **轮船扩展 5 档舱位与跨扩展主题游轮联动**（`src/geo/modes.ts`、`src/plan/journey.ts`、`src/plan/timetable.ts`、`src/bridge.ts`、`src/ui.ts`、`src/world.ts`、`src/world-purse.ts`、`src/world-webui.ts`、`src/helpers.ts`、`src/describe.ts`、`describe.json`、`dist/webui.js`）：
  - `MODES` 中轮船按航程分为短途 2 档（普通渡轮 / 观光游船）与长途 3 档（客轮内舱房 / 海景阳台房 / 主题远洋游轮）；`journey_go_to` 支持直接点名「游轮」，`publicSnapshot()` 与 `uiSnapshot().leg` / `dist/webui.js` 全链路透出 `seatId / seat / seatMult / fare`，抵岸后依舱位反哺五维与心情，修正 `poor` 档轮船权重保底并补齐 3.2x 预算测算。
- **`sight-cf` 服务端与 `/pets` 管鱼页新增街道档案管理**（`cloud/sight-cf/src/worker.js`、`site/pets.html`、`cloud/sight-cf/src/pets-page.js`）：
  - `/admin/town` 与 `/town/info` 新增并校验 `streetProfiles`（每条街的介绍与五维/见识属性增益减益），`/pets` 「本城」页签支持城主可视编辑各街介绍与属性倍率并钳位落盘。
- **`sight-cf` 鱼市街零表迁移支持自定义摊位 `effects`**（`cloud/sight-cf/src/worker.js`）：
  - 在不改动 D1 表结构的前提下，于 `stalls.note` 透明打包/解包 `{ t, e }` 并向下兼容纯文本老数据；`POST /town/stalls`、`GET /town/stalls`、`POST /town/buy` 统一校验与透传 `effects`（定价浮动预算 `40–90` 点，五维 1:1 上限 `55`、`knowledge` 1:6 上限 `6`、`fitness` 1:8 上限 `4`，超预算等比折算）。
- **测试**：`node --check dist/webui.js` 通过；全量 `test/*.test.mjs` **1276/1276**（含 `sight-cf-*.test.mjs` + `pets-page.test.mjs` **54/54**）、`ui-smoke` **25/25**、`home-e2e` **37/37**、`home-reason` **8/8**、`clock-sync` **8/8** 全过。

## 2.7.1 — 2026-11-23（千问图生图参考图 + 全官方域名防串 + `custom` 路径自动识别 + 尺寸比例优先重试）

- **千问原生多图参考支持**（`src/photo.ts`、`src/world-photo.ts`、`src/config.ts`）：
  - `qwen-image-3.0-pro` 在同一 `/api/v1/services/aigc/multimodal-generation/generation` 接口的 `input.messages[0].content` 中原生支持 1–3 张 `{"image": dataUri}`（排在 `{ text }` 之前）。`shootPhoto()` 放开千问携带最多 3 张参考图，`refsAllowedBackend()` 同步放行 `qwen` 协议。
  - 若配了早期纯文生图模型导致服务端 400 拒收 `image`，`shootPhoto()` 会自动摘除参考图重发并置 `refsDropped: true`。
- **千问全官方域名防串**（`src/image-backend.ts`、`dist/webui.js`）：
  - 补全 `QWEN_OFFICIAL_APIS`（含 `dashscope.aliyuncs.com`、`token-plan.maas.qianwenaiapi.com`、`dashscope-intl.aliyuncs.com`、`token-plan.ap-southeast-1.maas.aliyuncs.com`），前后端 `isForeignPresetValue()` / `foreignPreset()` 均支持当前预设白名单数组：千问自用保留，切回豆包等别家预设时正确拦截。
- **`custom` 档粘入千问完整路径自动识别**（`src/image-backend.ts`）：
  - 仅当 `imagePreset === 'custom'` 且地址后缀匹配 `/services/aigc/multimodal-generation/generation` 时自动切到 `qwen` 协议；`/compatible-mode/v1` 依然保持 `openai`。
- **千问 400 尺寸报错优先按比例保构图 & 自检语义补全**（`src/photo.ts`、`src/world-photo.ts`）：
  - `nearestSize()` 兼容无冒号的 `must be one of [...]`；千问报 `must be one of` 时优先挑相近宽高比枚举重试，挑不到或泛泛报尺寸错再整段删掉 `parameters.size`。
  - `photoConfigProblem()` 从 `backend.protocol === 'openai'` 改为 `backend.protocol !== 'comfyui'`。
- **测试**：`test/photo-qwen.test.mjs`、`test/photo-refs.test.mjs`、`test/image-backend.test.mjs` 补齐上述回归用例；全量 **1271/1271**、冒烟与端到端 **78/78** 全过。

## 2.7.0 — 2026-11-23（生图新增千问 / 百炼服务商 + 换服务商时清掉别家的旧地址）

- **生图多了「千问 Qwen-Image（百炼 / Token Plan）」这一档**（GitHub Discussion #586，lyb-ai 问的）：
  - 原来千问那条接口接不上，不是「地址填错了」那种，是**路径、请求体、返回三处都不一样**，且三处都静默失败：路径拼成 `…/generation/images/generations` 回 404；请求体按 OpenAI 发过去回 400；返回的图在 `output.choices[0].message.content[0].image` 里，取不到就报「返回里没有图」—— 图已生成、额度已扣，用户只看到「拍不出来」。
  - `src/image-backend.ts`：`ImageProtocol` 增加 `qwen`、`ImagePreset` 增加 `qwen`；预设默认 `https://dashscope.aliyuncs.com` + `qwen-image-3.0-pro` + `1024x1024`。**走哪条协议只看预设，不看地址后缀** —— 百炼的 `compatible-mode/v1` 是 OpenAI 兼容那条，按地址猜会猜错。`imageProtocol` 仍然只有「云端 / 本地」两档，千问是云端下面的服务商（否则「本地 + 千问」这种自相矛盾的组合会被真的保存下来）。
  - `src/photo.ts`：`PhotoRequest.protocol`；路径、请求体（`{model, input:{messages:[{role, content:[{text}]}]}, parameters:{size:"1024*1024"}}`，尺寸用**星号**不是 x）、返回解析按协议分流。地址栏贴了整条接口地址也认，不重复拼；404 直接写明「千问的地址只填域名」。`firstImage()` 增加 `output.choices[0].message.content[0].image` 这一层（`output` 在这里是**对象**不是数组，原来会一路穿过去返回空）。
  - `src/world-photo.ts`：两处 `shootPhoto` 传协议；新增 `noWatermarkBackend()`（千问 `parameters.watermark` 默认 false，与方舟同理不裁底边）。**千问暂不发参考图** —— 它的图生图是另一套 `content` 结构，字段名没验证过，猜错要么 400 要么被静默忽略（用户以为图鉴生效了），所以先只做文生图，日志里如实标 `refsDropped`。
  - 界面：生图设置的「服务商」多一个「千问 Qwen-Image」，选中后地址提示换成「只填域名」、尺寸提示换成「总像素 512×512–2048×2048」（中英双语）。
- **换服务商时，别家的旧地址不再压过这一档**：`imageApi` 是两条路共用的一个键，从豆包切到千问时它还留着 `ark.cn-beijing.volces.com/api/v3`，而「手填永远优先」把它当成了用户填的值 —— 拼出来打到方舟上 404，面板每一栏却都「有值」。
  - `src/image-backend.ts`：新增 `isForeignPresetValue()`，判据收窄成一条 —— **只有和某个预设的常量一模一样，才算「别家的」**。自己的中转地址（`https://my-relay.example.com/v1`）永远认不出、永远保留；`custom` 档没有预设可回，完全不做这个判断。被忽略时 `note` 里会写明「配置里还留着别家的地址（ark…），已按「千问 Qwen-Image」自己的走」。
  - `dist/webui.js`：点服务商 = **换一套** —— 切到另一档时清空地址与模型两栏（尺寸标的是偏好不是身份，保留），让预设的默认值当场生效；读回配置时，别家预设的常量也不显示成「他填的值」。
- **测试**：新增 `test/photo-qwen.test.mjs` 11 条（路径 / 请求体 / 返回两层解析 / 水印 / 参考图不带）；`test/image-backend.test.mjs` 增加 4 条换档断言。两处都做了反向验证：协议不切 → 2 红；去掉 `output.choices` 解析 → 7 红；去掉别家旧值判定 → 2 红。

## 2.6.2 — 2026-11-23（离线误判节流阈值 + 查伴失败冷却重试不冻结日程 + 上报原因分流 + `sight-cf` 按 uid 均匀分街）

- **离线判定滤除 5 分钟落盘节流噪声 & 查伴失败重试（zzy1053 第二封反馈）**：
  - `src/constants.ts`、`src/world.ts`：新增 `AWAY_CROSS_MIN_MS = 2 * SEEN_SAVE_MS`（10 分钟），仅当 `awayMs >= 10 分钟` 时才认定「离线跨过当地 8 点决策点」，不再把正常巡检的 0–5 分钟落盘节流当成离线；「今天不补判」日志移入 `stayTick()` 的 `lockToday` 实落分支（用 `awayCrossedMs` 记录真实离线时长）。
  - `src/world.ts`：`matesHere()` 返回 `ok: false` 时回退 `decidedOn = null`，按 `MEET_RETRY_GAP_MS = 30 分钟` 冷却最多重试 `MEET_RETRY_MAX = 2` 次；**冷却期仅跳过发车决策分支（`!meetCooling`），不提前 `return` 冻结当天排表、生活日程协同与景点节拍推进**。
  - `src/meet.ts`、`src/world-social.ts`：`reportPresence()` 改为返回 `{ ok, why }`，非 2xx 带回状态码（如 `服务器回了 503`），异常走 `explainNet()`（`请求没发出去 —— ...`），日志再也不用一句「没回 200」盖过去；恢复时同步清空 `reportWhy`。
- **`sight-cf` 街道分布均匀化与过时街名拦截**：
  - `cloud/sight-cf/src/worker.js`：新增与 `coopani-world-life@1.1.4` 同源的 `pickTownStreet()`（FNV-1a 按 `uid` 稳定均匀挑选）；`POST /town/join` 遇空街名或 `custom` 城收到非本城街名（如旧客户端残留成都 `'春熙路'`）时按 `uid` 落入本城街道；`POST /admin/town` 改街迁移按 `uid` 均匀散列失效旧街道，不再全部压进 `streets[0]`。
- **测试**：新增节流噪声边界、冷却期照常推日常节拍、2 次耗尽锁定当天、上报 503 状态码、`/town/join` 拦 `'春熙路'` 与 `/admin/town` 均匀迁街断言。

## 2.6.1 — 2026-11-23（见面判定放宽到 24 小时窗口 + 碰头记忆 `meetSeenAt` + 文案分档）

- **约好了却一直见不着人（zzy1053 邮件反馈）**：原来「能不能碰头」的实际判据是「早八点判定那一分钟，对方客户端是否开着」——位置上报只保留 2 小时，而判定一天只有一次。现在判定这一路走 24 小时窗口，只要对方 24 小时内在过见面城就算见着了。
  - `cloud/sight-cf/src/worker.js`：`GET /sight` 新增可选 `window`（**默认不变，仍是 2 小时**；上限 24 小时）与 `limit`（默认 3，上限 20）；邻居查询改 `GROUP BY uid` 取 `MAX(at)` 的最新一条，并过滤空 `uid`，避免高倍速鱼跨多个 `date_key` 占满同城名额。旧客户端不传这两个参数，行为与 2.6.0 完全一致。
  - `src/meet.ts`、`src/world-social.ts`：`findNeighbors()` 支持 `windowMs`；`matesHere()` 传 24 小时 / 20 条，命中约定同伴即写入 `pledge.meetSeenAt` 并落盘 —— 判定通过之后，面板与文案立刻同步，不会出现「八点已经一起出发、日记还说人没露面」。
  - `src/state.ts`：`Pledge` 新增 `meetSeenAt`（同城名单里确认看见约定同伴的时刻）。
  - `src/world-social.ts`：`noteNeighbors()` 在见面城撞见约定同伴时当场记 `meetSeenAt`，并在白天重开当日决策（不用干等到第二天八点）；`matesHere()` 判断没命中时打一条 `info` 日志，列出同城实际查到的名单，方便区分「没人」与「名字对不上」。
  - `src/world-social.ts`、`src/world-purse.ts`：`mateLine` / `pledgeText` 改为**两档**写实 —— 「等到了对方的消息（最近在这座城落过脚）」/ **「暂时还没见着人」**；`meetSeenAt`（24 小时判定通过）与 `plan.neighbors`（2 小时快照命中）共用前一档，都只算「看见过」。不再断言「人还没露面」（24 小时窗口下这句话不成立），也修掉了到店不满一天时「你人还没露面」的残句。
- **README**：同城名单口径写清「日常列表看近 2 小时，赴约碰头看近 24 小时」。
- **⚠️ 部署顺序**：本版 `matesHere()` 依赖服务端的 `window` 参数。**旧服务端会静默忽略它并退回 2 小时窗口**，新客户端装上也等于没修。请**先部署 `cloud/sight-cf`（向后兼容，旧客户端不受影响），再发客户端**。
- **测试**：`test/sight-cf.test.mjs` 补窗口默认值 / 24 小时可见 8 小时前记录 / 48 小时钳位 / 按 `uid` 去重四条；`test/meet-city.test.mjs` 补六条，其中「2 小时排表看不见 → 八点 24 小时命中即写 `meetSeenAt` 并出发」用的是**按 `window` 参数分流的假服务端**，不再是「无条件返回名单」那种恒真桩。

## 2.6.0 — 2026-11-23（双扩展生理需求与日程协同 + 约定大段停机离线扣除 + `sight-cf` 街区切换）

- **生理需求优先与生活层日程协同（搭配 `coopani-world-life@1.1.3`）**：
  - `src/bridge.ts`、`src/world-purse.ts`：公开快照 `journey-public.json` 补全 `onWay` 与 `atSpotNow()` 区间判定；打工（`st.work`）与歇着期间不再误判为在景区或坐公交；新增 `readLifeScheduleFromDir`、`lifeBusyUntilFromView`、`lifeNeedsCareFromView` 单次读取复用于 `stayTick` 与 `nowSummary`，降低同步读盘频次。
  - `src/world-plan.ts`、`src/plan/dayplan.ts`：新增 `adjustPlanForLife()` 与 `syncPlanWithLife()`，睡眠/洗澡/吃饭等独占生活动作自动顺延未出门安排或截断正在逛的景点；`needsCare` 仅向后锚定顺延一次（`careDeferred`）避免连拍漂移，若撞边界不得不取消景点时记录 `droppedSpots` 并推送 `journey.plan` 事件通知（已在 [describe.ts](src/describe.ts) 与 [describe.json](describe.json) 登记）；跨夜睡眠不改写清晨起床时刻；生活层已吃饱/吃饭中时 `advanceBeats` 不重复叠加 `food`；发车决策遇洗澡/独占动作暂缓且不占当日额度，当地 21 点后也不半夜自动发车。
- **约定大段停机离线扣除与在途/到站时序保护**：
  - `src/constants.ts`、`src/state.ts`、`src/world-social.ts`、`src/world.ts`：新增 `PLEDGE_OFFLINE_THRESHOLD_MS`（12 小时**世界时间**，1x/4x/24x 同尺度对齐），单次停机超过该门槛时分别扣除落在赶路（`pausedTravelMs`）和见面城等伴（`pausedWaitMs`）阶段的时间；`tick()` 先结算 `prevSpeed` 与 `travelTick(now)` 到站后再核对 `prunePledge(now)`，`alignToReal()` 同步平移 `pledge` 时间戳；已在开往约定下一站途中不半路掐断；离线跨过早 8 点对有约在身者放行发车/查伴（受 21 点门禁约束）；抽取 `pledgeWaitDays()` 统一 `pledgeText` 与 `mateLine` 已等待天数口径。
- **`sight-cf` 街区默认值对齐兰州与管理后台校验**：
  - `cloud/sight-cf/src/worker.js`、`site/pets.html`、`cloud/sight-cf/src/pets-page.js`：`TOWN_DEFAULTS` 切换为兰州与 `南滨河路 / 张掖路 / 皋兰路 / 雁滩路`，街道/城规条数上限统一 `TOWN_LIST_MAX = SLOTS = 20` 并加测试锁定一致；`/admin/town` 将清理旧城失败与建表失败分开报错，并回传街道迁出人数 `migrated`。
- **测试**：新增 `test/life-schedule-sync.test.mjs`（8 条）与 `test/pledge-offline.test.mjs`（6 条），补充 `test/pets-page.test.mjs` 上限一致性断言并恢复 `package.json` 中文描述中的「从你所在城市出发」。

## 2.5.1 — 2026-11-21（文档与管理后台文案精简）

- 精简 [package.json](package.json) 扩展简介与中英文市场描述，补明与「模拟鱼生」的公开快照和留影同步能力。
- 精简 [site/pets.html](site/pets.html)（同步重编 `cloud/sight-cf/src/pets-page.js`）管理后台各页签提示与页脚说明。

## 2.5.0 — 2026-11-21（公开快照四格扩展 + 过期休息过滤 + `sight-cf` L2 市集买卖双半场与管理页分区）

- **生活层公开快照补全与防过期**：`publicSnapshot()` 与 `writePublic()` 补充 `home / rest / work / party` 四格，并仅在 `restEnd.getTime() > now.getTime()` 时输出 `rest`，防止已过期休息天数持续显示为「在落脚点休整中」。
- **云端 `sight-cf` 上线 L2 市集买卖双半场与《街口黑板报》**：
  - `schema.sql` 与 `migrate-2026-11-21-town-market.sql` 新增 `town`、`stalls`（含 `fresh_veg`）、`deals`（无金额列、含 `seen` 与 `idx_deals_unseen`）三张 D1 表；
  - `worker.js` 新增 `POST /town/join`、`GET/POST /town/stalls`（15 分钟缓存 + 写后失效 + 单用户限挂 3 摊 + 20/天限流）、`POST /town/buy`（强制 `buyerUid` + 60/天限流 + 原子防超卖）、`GET /town/deals`、`POST /town/deals/seen` 与 `scheduled()` 定时清理。
- **管鱼管理页分区与 Life 居民看板**：新增受 `ADMIN_KEY` 守门的 `GET /admin/life`（分别探测三张表并报告 `missing`），改造 `site/pets.html` 并重编 `cloud/sight-cf/src/pets-page.js`，顶部拆分为「环游世界 · Journey」与「芦花塘 · Life」两大分区，补全 `/pets/life` 与 `/pets/town` 路由，支持直观查看小城鱼数、街区分布与摊位/成交统计。

## 2.4.0 — 2026-11-21（碰面地址认多值；修「读不成网址却亮绿灯」）

- **配置层认多值（为联邦留位置，运行时仍只连第一台）**：`meetUrl` 类型放宽到 `string | string[]`，新增 `normalizeMeetTargets()` —— 按空格 / 逗号 / 分号切、数组也认、`https://a` 与 `https://a/` 去重、上限 `MEET_MAX_TARGETS = 3`。超过一台时**只连第一台**，并在主面板写明「目前只连第一台：xxx（另外 N 个地址先没用上）」—— 用户填了第二条却一点反馈都没有，是下一个「怎么没生效」。设置页仍是单行输入框（宿主 schema 的 `array` 只认二元数值区间，承载不了地址列表），所以键名与默认值都没动，老配置一条都不用迁。
- **修「地址读不成网址，面板却亮绿灯」**：原来「配没配」只判字符串非空 —— 填 `ftp://bad` 时非空为真，可 `normalizeMeetUrl` 报错、`meetOptions()` 返回 null、所有请求一次都没发出去，`lastMeetOk` 停在初始值 `null`，而 `online = lastMeetOk !== false` 于是得出 **true**。面板写着「这段时间没别人」，和「一切正常但没人」长得一模一样，用户看着绿灯去等人永远等不到。现在按解析结果判（新增 `meetUsable()`），主面板改口为「碰面地址读不成（原因），去设置里改一下」，路上那段说明也不再误报「没连上」。
- **`meetUsable()` 是纯判断**：不生成 uid、不写盘。`uiSnapshot()` 每次开面板都走一遍，在里面调 `meetOptions()` 会触发 `meetUid()` 读写 `meet-uid.txt` —— 渲染路径不做文件 IO。

测试：新增 `test/meet-targets.test.mjs` 18 条，全量 `test/*.test.mjs` **1213/1213** 通过（原 1195）。

## 2.3.1 — 2026-11-21（修复 2.1–2.3.0 五组逻辑与边界缺口 + 跨洲机票校准）

- **跨洲机票校准 + 整趟算钱按真实可用方式算**：3000km 以上跨国机票按 `2550 + (km - 3000) * 0.56` 计算（11000km ≈ 7030 元，对齐实际报价）；`cheapestFare` / `canAffordTrip` / `pledgeAffordable` 传入起终点后按 `usableModesFor` 过滤可用方式，跨海 / 跨洲 / 大陆 ↔ 台湾不再拿 0.21 元/公里的火车价低估票钱；`inviteSomeone` 补齐第二段连通性检查。
- **参考图与提示词四处防呆**：提前解析出图后端；仅当后端认参考图且真带了人物/服饰/非 `*` 手填图（`hasPersonRef`）时才清空文字 `cast` 并设 `castFromRef`，非方舟后端或仅带 `*` 画风图/场景图不再丢人物描述；后端拒收参考图降级时不再写入 `photos.json`；`castFromRef` 不再在未填 `imageStyle` 时被硬塞写实胶片底色。
- **同城探针时钟/时区与换城脏数**：`refreshMeetIfDown` 与 `probeNearby` 统一改用目的地当地小时和世界日期（`localMoment(now, city.tz)`），消除倍速与跨时区下的错位；`uiSnapshot().social` 读取 `nearbyProbe` 时先校验 `cityId === hereId`，换城未刷新探针前不再漏出旧城数字。
- **接约回执与竞态**：`reopenTodayDecision` 拆出 `'here'`（已在目的地或已在会合城等人）并把八点后未判归入 `'reopened'`，消除「已在会合城等人却说这就赶车」与「大白天说太晚/在睡」的自相矛盾；`takeInvite` 返程竞态补上 `isError: true`。
- **细节补齐**：月报海报水印检查补传 `arkBackend`；手填 `imageRefs` 支持重拍按文件名找回；相册放大层关闭时追加 `removeAttribute('src')`。

测试：新增 6 条回归断言，全量 `test/*.test.mjs` **1195/1195**、`ui-smoke` **25/25**、`clock-sync` **8/8**、`home-e2e` **37/37**、`home-reason` **8/8**、`photo-e2e` **38/38** 通过。

## 2.3.0 — 2026-11-21（钱不够就别接约：算的是整趟，不是一张票）

Mr.Q：「钱不够最好让她不要接邀约比较好（花销开关打开的情况下）」。

原来 `takeInvite` 只判了**票**买不买得起（余钱的一半）。可一趟约不是一张票 ——
她还得在那儿住几天、吃几天。票买得起、到了那儿第三晚就住不起，第二天只能往回走，
那和「买不起票」是同一种难看，只是晚了三天。

- **新增「整趟撑得住吗」判据**：`需要 = 票（每段最便宜那张）+（最便宜的一张床 + 一天饭钱）× 天数`，
  超过余钱就不接。有会合点时两段票都算。
- **床价不掷骰子**（`cheapestBed()`）：同一份状态接不接得上一条约，不该看运气。
  系数、地板和 `rollLodging` 同一套，不另写一份算价规则。
- **发约也拦**：自己撑不住的约别发出去 —— 别人接了，到那天只能取消，那边白等一场。
- **回执把四笔数摆出来**（票 / 床 / 饭 / 手上有多少），否则她只能笼统说「钱不够」，
  用户没法判断是不是自己预算填错了。
- **记账关着时一个字不管**：`purseLeft()` 是 `null` 就一律放行，老行为不变。

测试：新增 `test/pledge-purse.test.mjs`（5 条：床价可重放、无钱概念放行、三档预算、
接约被拦且回执带数字、钱够照常接）。全量 1189/1189 + `ui-smoke` 25/25。

## 2.2.1 — 2026-11-21（相册点开看大图）

读者来信：「在这个界面做一个一键放大……有时候复制原图路径后打开是一堆桌面的截屏」。

- **相册缩略图点一下就放大**：一层半透明浮层，图片按原图比例 contain（不裁），底部写清标题 · 城市 · 日期 · 文件名 · 第几张。
- **←/→ 翻页、Esc 关闭**，左右箭头按相册顺序走 —— 翻照片不用退出去再点下一张。关掉时清 `img.src`，不把原图一直攥在内存里。
- **鼠标移上去有反应**：`cursor: zoom-in` + 轻微放大，缩略图不再是「点了没反应」的死图。
- **顺带把「目录里一堆截图」这件事说明白**：原图目录是**宿主的媒体库**，别的图也在里面；只想看这一张，在相册页点开就行。

测试：`ui-smoke.mjs` 新增 1 条（点图 → 装图 → 翻页 → 关闭 → 清 src），共 25/25。

## 2.2.0 — 2026-11-20（参考图四条边角 + 补拍不再挤掉当天那张）

两份读者来信。一位逐条核了参考图那一版（他做的几条都已到位，这四条是并进去之后的边角），
另一位问「相册里一天内拍的照片会自动覆盖旧照片，能不能加个开关」。四条我逐条核过源码，**全是真的**。

- **手填参考图也过「这张有没有她」那道闸**。原来图鉴那一段对人物判了 `castOn`，手填那一段没判 ——
  空镜照样把人物参考图发出去，表现是「有时画她有时不画」，多张还会复制出两个她。
  现在两段同一条闸；想让某个文件任何一张都带（画风参考），**行首加 `*`**。
- **食物 / 小物 / 街景 / 节日模板认人了**。原来「画面里没有人物」「近处空着」是写死在模板里的死句子，
  和「这张有她」各说各的 —— 撞上就是自相矛盾。现在六个题材共用一套判定（`personLines()`）。
- **参考图只管脸，不管衣服**。「保持脸型、发型与服装一致」改成「脸型、五官和发型保持一致，
  衣着按这一张的描述来」—— 原来那句等于让她穿同一件衣服拍遍全程。
- **方舟系不再白裁那条水印**。官方文档写死两件事：`watermark: false` 就是不加水印；
  seedream 4.5/4.0/3.0-t2i 的**输出固定 jpeg、不支持自定义**。所以那边回来的 JPEG 本来就没水印，
  原来 `auto` 按「是不是云端」判，等于对一个不需要裁的后端下裁的命令 —— 裁不了再记一句
  让人以为坏了的日志；裁成了还白丢 8% 画面。现在 `auto` 对认 `watermark:false` 的后端不裁。
- **新增 `imageKeepAll`（默认关）= 补拍不覆盖当天那张**。相册页第一屏一个勾选。
  关着是老行为（同城同日只留一条），打开之后补一张就多一张。只影响补拍 ——
  自动拍照仍是「一天一座城一张」的成本闸，那是省钱，这是记录。
- **修一个隐蔽漏项**：`photos.json` 读回时白名单漏了 `refs`，参考图名单只在同一次运行里有效，
  重启 Core 之后重拍会退回当前配置 —— 相册里还是那张，人却换了一个。

测试：新增 7 条（人物一致性 3、水印判据 1、照片簿重载 1、补拍开关 e2e 1、相册开关冒烟 1）。
全量 `test/*.test.mjs` 1184/1184、`ui-smoke.mjs` 24/24 通过。

## 2.1.5 — 2026-11-20（修同城旅伴字段写错，补齐旅途与同行社交反哺 life）

- **修隐藏 Bug**：`src/world-plan.ts` 原读取不存在字段 `this.st.mate`，导致有同城旅伴同行逛景点时 `social: 16` 从未生效；现改为 `Boolean(this.st.pledge && this.st.pledge.arrivedAt && this.st.pledge.cityId === city.id)`。
- **补齐旅途节拍反哺**：早饭 `social +2`（同行 `+5`）、正餐 `social +2`（同行 `+8`）、景点普通 `social +3` / 讲解导游集市茶馆等互动场景 `social +6`（同行 `+16`）。
- **补齐同行五入口反哺**：留路标 `+4`、发邀约 `+5`、接邀约与邀约被认领各 `social +12 / fun +6`（`src/world-social.ts`）；抵达约定城市与旅伴碰头 `social +20 / fun +10` 并附 4h 好情绪（`src/world.ts` `arrive()`）。
- **测试**：`test/life-vitals-bridge.test.mjs` 新增 3 组回归（7/7），全量 101 个测试文件（96 `*.test.mjs` + 5 独立 `.mjs`）1292/1292 通过。

## 2.1.4 — 2026-11-20（他点「好」的那一秒就生效）

2.1.3 把今天的决策重开了，但真正动身在**下一轮巡检**（60 秒）。他点完「好」立刻看面板，
行程还是原样 —— 会以为按钮没起作用，而那 60 秒里她可能已经说了「我这就走」。
`answerAsk` 接上之后补抓一拍（`tick` 自带并发闸，定时器正在跑就退化成等下一轮，不会叠）。

测试 21 条。

## 2.1.3 — 2026-11-20（约好了却不走：决策点一天只有一次）

Mr.Q 的截图：消息说「我把这边山上剩的半截走完就动身 —— 上海那头有人等着呢」，
「接下来」那栏还是这座城市一整天 —— 天山大峡谷、大盘鸡、戈壁滩、滑沙。

**不是网络、不是面板，是决策的闸管不住外部事件。**「今天走不走」只在当地 8–9 点判一次，
判过就把 `decidedOn` 记成今天。她上午十点接了约，`pledge` 确实写进了状态，但
`here.id !== pledgeStop` 那一支要**明天早上八点**才会被读到。中间十几个小时她照原计划
逛完全天，而台词是模型读着 `pledge` 现说的 —— 于是「说了要走」和「没走」同时成立。

改法：两个入口（`takeInvite` 她接别人的、`claimTakenInvite` 别人接她的）在写完 pledge 后
调 `reopenTodayDecision(now)`，把今天这一拍还回去，下一轮巡检（60 秒内）自己读到 pledge
并动身。三种情况不重开，且回执里的措辞跟着分三档 —— **别让回执这一句变成新的假话**：

| 情况 | 判据 | 回执怎么说 |
|---|---|---|
| 已经判过今天、8–21 点、醒着 | 重开 | 「这会儿就该动身，那半截不逛了」 |
| 今天还没判（8 点前） | 不用重开，八点自己会判 | 「八点那个点会判，多半直接动身」 |
| 21 点后 / 在睡 / 本来就在那座城 | 不重开 | 「今天不安排动身了」 |

21 点那条是必须的：`depart` 本来有 7–21 的窗口，`moveOn` 没有 —— 不挡，22 点接一条约，
下一拍她就半夜买票走人。

顺手堵了同一句话的第三种成因：**他点「好」但那条已经没了**。`answerAsk` 原来把
`takeInvite` 的返回值直接丢掉 —— 卡片消失、行程不动、一句话都不推，而她上一句还停在
「谢谢你点头，这就动身」。现在失败会推一条 `invite-fail-*`，说清没成。

**测试**：`test/social.test.mjs` 20 条（新增 5 条）—— 上午接约当天动身、22:30 不半夜走、
睡着不叫醒、`claimTakenInvite` 那一头同样当天走、点了「好」没接上必须说话。
全量 0 失败。

## 2.1.2 — 2026-11-20（2.1.1 的探针四个边界，同一个下午回补）

2.1.1 里新加的 `probeNearby` 只顾了「别一天只取一次」，四个边界没接住。全部逐条复现过：

- **冷却不认城市 → 换城后报上一座城的数**：`nearbyProbe` 原来只有 `{ at, here, n }`，冷却只看 60 分钟。
  实测 60 分钟内从西安到重庆，面板拿西安的 `here: 12` 显示在重庆。现在绑 `cityId + day`，
  换城/跨天立即失效重查，换城那一刻先把旧值清 0（**不拿上一座城的数往这一座城上写**）。
- **重试成功不回填 → `here` 锁 0 近一小时**：`refreshMeetIfDown` 成功时只改了 `plan.neighbors`，
  忘了 `nearbyProbe`。灯绿了、数字还是错的，等于只修了一半。现在三个打点（排表 / 重试 / 每小时探针）
  统一走 `noteNeighbors()` —— **一个数只有一个落地口**。
- **失败不亮灯 → 断线了面板还说「连上了」**：`probeNearby` 失败直接 `return`，不翻 `lastMeetOk`；
  而 `refreshMeetIfDown` 只在 `false` 时才重试，两边一起哑。现在失败即翻 `false` 并占住退避位。
- **启动首轮连打三枪**：排表打一次、六秒后探针再打一次、`refreshMeetIfDown` 因为 `meetRetryAt === 0`
  又立刻补第三次，2 分钟那档退避被整档跳过。现在排表结果直接交给 `noteNeighbors`（探针看到
  60 分钟内的新鲜值就跳过），排表失败也占住退避位。
- **在家/路上 `here − 1` 少报一只**：「这个数里有没有她自己」不是常量 —— `reportHere()` 只在
  `phase === 'staying'` 时上报。现在只有「今天对同一座城成功上报过 presence」才减一。
- **测试**：`test/social.test.mjs` 15 条（新增 4 条边界：换城、断线亮灯、重试回填、在家不减一）；
  `test/ui-smoke.mjs` 补三档文案断言（今天来过 / 此刻有人优先 / 旧服务端无 `here` 时落回原句）。
- **文案串台**：2.1.1 的 CHANGELOG 把 life 的用户原话贴了进来，已删。

## 2.1.1 — 2026-11-20（同城那盏灯会自己翻回来；「暂时没别人」不再在有人来过时说）

两条都是面板在说假话，代码里都是**判据写死了**，不是网络坏了。Mr.Q 报的原话是
「明明能约到人却显示服务器没连上」—— 他自己已经把矛盾点指出来了：能约到人，却说没连上。

- **一次失败 ≠ 一整天没连上**：`lastMeetOk` 原来只写在「当天第一次排表」和「当天那次碰面判定」上，
  之后再没人翻它。面板同一时刻能同时写着「池子 324 只」「3 个在找伴」和「碰面服务器没连上」——
  那两组数走的是另一个接口（`/sight/status`），一直是好的。实测能复现这个抖动：同一秒第一打
  `0.3` 秒断在连接层，下一打 `0.9` 秒 `200`。新增 `refreshMeetIfDown(now)`：只在已判成 `false` 时重试，
  按 **2/4/8/16/30 分钟退避**（`MEET_RETRY_MS` / `MEET_RETRY_MAX_MS`），一次成功就清零并把同城名单一起换新。
  不退避的话池子 335 只时是 24 万次/天 —— 2026-11-11 那次额度打穿 60 倍就是这么来的。
- **「暂时没别人」不再在有人来过时说**：`/sight` 一直回着 `here`（今天这座城来过几只，去重 uid、**含她自己**），
  客户端一个字段都没接。实测乌鲁木齐 `list: []` 而 `here: 3` —— 那句「暂时没别人」在多数时候是假的。
  新增 `probeNearby(now)`，与 `probeStatus` 同一个闸（60 分钟）刷一次名单和这个数字，快照加 `social.here`（已减一），
  面板多一档文案「今天来过 {n} 只，这会儿没碰上」。旧服务端不回 `here` 时自动落回原来那句，向后兼容。
- 两条都按「**失败也记时间**」写 —— 失败不记就是每轮 tick 重打一次，那条账已经付过一次了。

## 2.1.0 — 2026-11-20（参考图：图鉴为主、默认关、只发方舟）

读者问「2.0.0 是不是彻底不支持参考图」。不是不支持，是**从来没做过这层** —— 但从这一版起有了，
而且走的是图鉴那条现成的路，不是让用户手填路径。

- **参考图默认关**，开了之后才读图鉴、才把图发出去。图会离开本机、过服务商的内容审核，
  这一步必须由人主动打开。
- **来源以图鉴为主**：命中 `characters / outfits / scenes` 条目 → 取条目自己的 `ref-*.png`
  （人物最多 2 张、服饰 1 张、场景 1 张）。手填 `imageRefs` 只作补充，每行一个路径。
  理由：图鉴跟着 `libraryDir` 走，换设备还在；手填是本机绝对路径，换台电脑就断。
- **只发火山方舟系**：`imagePreset: 'doubao'`，或域名/模型名指向 `volces.com` / `doubao-seedream`。
  OpenAI 官方把图生图放 `/images/edits`（multipart）、硅基流动字段是 `image` 或 `input_image`
  且看模型 —— 无条件发会把这两家打挂，所以按能力放行，其余跳过并写一行日志。
- **压图**：PNG 缩到长边 1600（双线性，不引依赖）；JPEG 不重编码，原样发。单张 4MB、总量 12MB 封顶，
  超了跳过并记账。base64 会膨胀 4/3，三张两兆就是十兆的请求体 —— 这才是要压的真实原因，
  不是"会被拒"（方舟单图上限 10MB，两兆本来能过）。
- **有参考图时不写人物描述**：外观交给图，提示词只留「画面里只有这一个人」。两套外观同时给，
  模型会各听一半。场景/服饰仍走图鉴的 appearance 与 `activity.visualPrompt`。
- **重拍沿用当初那份名单**：`photos.json` 里存 `refs`（文件名），不存"当前配置"。
  否则换了图鉴再重拍，相册显示同一张、人却不是同一个。
- **降级不阻断**：单张读不到、不是图片、太大 → 跳过；服务端拒收 `image` → 去掉重发一次并记
  `refsDropped`；图鉴目录不存在 → 当没有参考图。**任何一条都不许让拍照失败。**

## 2.0.0 — 2026-11-19（生图极简 v2 重构 + Cortico API v6 原语对齐 + 提示词与 Schema 瘦身）

- **生图提示词重构（Option B）**：`minimalPrompt(scene)` 覆盖全部 6 种 `subject` 与 `onRoad`（含在途 `food`/`detail` 题材优先分支），剔除 6 类画质杀手（元指令废话、季节废话、画质自残词、高速行人、房评 `doing` 噪音、冗余长否定），保留正常酒店窗边/夜间作息句；`describe` 上限扩至 120 字；极简与详细模式均支持 `life-public.json` 暴露的 `libraryDir`（或 `<dataDir>/image-library/`）按名称/别名匹配角色、服饰与场景图鉴；
- **Cortico API v6 对齐**：`journey_photo` 接入 `interruptible: true` 与 `AbortSignal` 取消（含 ComfyUI 下载阶段快速跳出），接入生图响应 `usage` 至 `host.reportUsage` 与 `host.modelFacts` 看图能力判断；`journey.beat`/`journey.road` 支持 `pushDeferred` + `['snapshot']` 标签且 `journey.road` 延迟渲染实时重算旅途进度；新增同步 `onHandoffEnded()`（独立 `journey.handoff` 事件，`piggyback` + `['snapshot']` 延迟重算）与 `webUi().storage`（`StoragePart[]` 四项 `clear()` 同步重置内存状态、相册索引、多目录日记与跨设备记忆）；
- **前缀与 Schema 瘦身**：`ENV_PROMPT.md` 由 8,583 字压至 2,825 字；`describe.ts` / `describe.json` 单源同步瘦身并给快照工具打上 `snapshot` 标签。

## 1.12.18 — 2026-11-18（主谓一致：`you wants` → `you want`）

读者 zzy1053 报的：1.12.14 那次批量把 `she/her` 换成 `you/your`，**只换了代词，动词没跟着变**：

```
you wants / you takes / you says / you remembers / You plans to …
```

实际清点 **23 种、36 处**（他估「约 26 处」，比估的多）。

### 改法

`you <第三人称单数>` → `you <原形>`。特殊的是 `passes`：去 `es`，不是去 `s`
（去 `s` 会变成 `passe`）。`describe.json` 与 `src/describe.ts` 两边同步，**各 40 处**。

> **我的失误**：替换词表第一行写成 `wants wants`（自己映射自己），所以 `you wants`
> 一直没变，第一遍跑完还剩 4 处，回扫才发现。
> **教训：「命令报了多少处」和「还剩多少处」是两个数，跑完必须回扫源模式。**

### 顺带：修 1.12.16 漏掉的城市表刷新

`1.12.16` 加了台湾地区 5 座城（`CITIES` 188 → 193），但没重生成页面那份手抄表 ——
`test/pets-page.test.mjs` 的「城市表覆盖 CITIES 全部」因此变红，缺的 5 座会显示成英文 id。

按测试自己给的提示跑了两步：

```
node tools/regen-city-table.mjs        → 重写 site/pets.html（188 → 193）
node cloud/sight-cf/build-pets.mjs     → 同步 cloud/sight-cf/src/pets-page.js
```

**第二条容易漏**：`pets-page.js` 是 `site/pets.html` 的副本，两条测试分别守着它们。
以后加城市，这两步要一起跑。

## 1.12.17 — 2026-11-18（修请客模式下仍向模拟鱼生扣款的冲突）

- **`addSpent()` 守住请客模式边界**：[world-purse.ts](src/world-purse.ts) 仅在 `moneyEnabled && payFromLife` 同时开启时才向 `life-spend/` 递扣款条子；关闭旅行记账（你请客）时不再在未检查余额的情况下把模拟鱼生余额扣穿到 0。

## 1.12.16 — 2026-11-18（新增台湾地区 5 座城市与景点 + 隔海禁地面交通）

- **新增台湾省 5 座代表城市**：[cities.ts](src/geo/cities.ts) 补充 `taibei`（台北）、`taizhong`（台中）、`tainan`（台南）、`gaoxiong`（高雄）、`hualian`（花莲）的景点（台北101、故宫博物院、九份老街、日月潭、太鲁阁峡谷、七星潭、驳二、赤嵌楼等）、地道美食、夜市、演出、平溪天灯节与视觉锚点，全量城市扩充至 193 座；[season.ts](src/geo/season.ts) 补入 `中国台湾: 'south'`。
- **跨台湾海峡交通边界**：[journey.ts](src/plan/journey.ts) 的 `usableModes()` 补充判定——台湾地区与大陆城市之间禁止步行/骑行/大巴/火车/自驾等地面交通，仅走航班或港口航线；台湾岛内各城之间可正常走地面铁路与公路。

## 1.12.15 — 2026-11-18（双向联动模拟鱼生：五维反哺、过夜交通、体质与低精力避让）

- **旅行事件反哺 `life` 五维（含请客模式）**：新增 `queueLifeEffect()`（`amount: 0`），早/午/晚饭补饱腹、逛景点补娱乐（结伴补社交）、回酒店按档位补清洁与精力、酒店夜生活（泳池/温泉/SPA/泡澡/健身房）同步清洁/精力/体质。
- **交通方式与过夜影响**：`journey-public.json` 透出当前 `hotelTier` 与 `leg.modeId`；`arrive()` 结算步行/骑行体质加成，并按 9 档过夜交通与席位（大巴普通座、卧铺大巴、二等座、硬卧、高级软卧、经济舱/公务舱、轮船）发送过夜精力与心情条子。
- **低精力避让与高体质抗疲劳**：读取 `life-public.json` 的 `vitals: { energy, fitness }`，有效精力偏低时 `pickMode` 避开或压低步行/骑行并放宽景区代步（缆车/观光车/打车）门槛；高体质（`>= 60`）跳过「脚酸 / 走不动」文案。

## 1.12.14 — 2026-11-18（工具定义里 223 处第三人称，把她教成了第三人称说话）

读者 zzy1053 报的，判断很准，而且他自己做了对照实验。

### 现象

她在 thinking 里自称 she：`"She's in bed but this is the thing she came for"` /
`"He asks what she's doing"`。11-16 / 17 / 18 的 134 / 83 / 32 条 thinking 里
分别是 **19 / 13 / 7 条**，**没降**。

### 根因：上一轮只治了事件通道

1.8.11 修的是**事件帧**（`journey.photo` 的事件文案用第三人称）—— 那批降下来了。
但**工具定义通道**没扫：`describe.json` 里 223 处 she/her
（`tools[].description` 151 + `events[].description.en` 22 + 参数说明 43）。

**对照实验**（他做的）：调 journey 的工具时冒 she，调 terrarium 时是 I ——
说明不是模型搞混了谁，是**工具清单里的文风被她模仿了**。

**这一点很关键**：按「有没有指代歧义」判断要不要改，会漏掉这一层。
这些 she 指代全对（`She's in bed` 主语确实是桌宠），
问题是**「用第三人称写自己」被她当成了 thinking 的默认句式**。

### 改法

- `describe.json` + `src/describe.ts`：指代桌宠的 she/her → you/your，**223 处**
  （主谓一起改：`she is` → `you are`、`she has` → `you have`、`herself` → `yourself`，
  另修两处 `you yourself says` 的主谓不一致）；
- `src/world-purse.ts` 的 `withUser = false` 模板：
  「**她**一个人在路上。那个人隔着屏幕看**她**……」→ 第二人称（这条每回合都进上下文，
  是所有叙述的地基，系统前缀里 20 个「她」有 18 个来自它）；
- `ENV_PROMPT.md` 四处夹注里的「她」→「你」。

**回执（调用之后才出现的那层）没动** —— 它不影响 thinking 的文风。

### 测试

`describe.json` 与 `describe.ts` 必须一字不差那条仍然绿；全量 **1032/1032**（主套）+ e2e 全绿。
工具描述里的 she/her 从 223 降到 0。

> 关于 events：一并改了。**如果宿主把 `events[].description` 显示给用户**，
> 那几行会从「She is asking to set off」变成「You are asking to set off」——
> 对用户读起来会有点怪。**这一条需要在实际界面上确认**，怪的话把 events 那 22 处回滚。

## 1.12.13 — 2026-11-18（叫她回来坐什么：原来是在掷骰子）

读者报的（v1.12.11，13:39）：在面板上点「叫她回来」，她一步到家（这是设计），
但推给她的**事件文案**是：

```
苏州 → 兰州，坐火车，189 公里
```

和他的认知对不上——他原话：「我点了下手动她就直接到家了……**轮船**是什么鬼」。

### 根因：注释和实现各说各话

`goHome('called')` 里写的是「当场买最近一班飞回，不走回程」，但 `flyRegardless`
**只把 `afford` 传成 `undefined`（免票价）**，交通方式仍然由 `settleHome` 里的
`pickMode` 从 `usableModes` 里**加权随机**：

- 短途权重：`train` 3、`bus` 3、`car` 2.5、`ship` 1.2、`plane` **0.15**；
- 苏州 `air: false`（没有机场）、`port: true`（有港口）→ `plane` 已被排除；
- 189 公里落在短途档 → 飞机权重比轮渡低一个数量级。

一次「叫回」拿出了慢速档。

**这不只是文案出戏**：她的规则里写着「他叫回 = 当天航班，落地就是家」，
事件却说她坐慢车，两边打架。她在思考记录里专门停下来处理了这个龃龉 ——
**那段推理对用户是不可见的成本**。

### 改法

- 新增 `fastHomeLeg()`：**短途（≤1200 公里）高铁、长途飞机**；
- `settleHome` 接受 `mode` / `modeLabel`，**标签直接盖在 `mode.name` 上** ——
  事件、日记、`journey_now` 一处改、全处跟着走，不用每处再判断场景；
- **两种都不可用（无铁路、无机场）才回退到原来的权重表** ——
  不能为了文案好看把她困在某座城里。

### 测试

`test/home-reason.mjs` 加一条：叫回来必须是高铁或飞机，不许出现轮渡/大巴/顺风车。
全量 **1085/1085**。

## 1.12.12 — 2026-11-18（联动模拟鱼生三档留影策略与冷却闸门）

- **消费 `life-public.json` 的 `imagePolicy`**：`world-photo.ts` 新增 `readLifeImagePolicy()`（同样遵守 `realNow()` 单一时钟入口与 30 分钟有效期），在自动拍照（`replace=false`）分支接入三档留影策略与冷却分钟数：`off` 静默直接跳过、冷却未到跳过、`active`（积极留影且冷却 > 0）允许同城同日多拍、`milestone` 维持一天一城一张。用户主动拍照与面板重拍不受限制。

## 1.12.11 — 2026-11-18（仓库迁到 -v2，旧仓库里的 .workbuddy 对象清不掉）

> 1.12.10 那次 publish 卡在 npm 的 staged 状态（`E409 Cannot publish over previously staged version`），
> 和昨天 life 0.16.4 一样。内容与 1.12.11 相同，**以 1.12.11 为准**。

**不是为了功能，是为了清一段泄露。** 用户 Akira_777 提醒：仓库里有 `.workbuddy/`（45 个文件，
含本机路径、邮箱别名 ID、文档表格 ID、带用户邮箱的反馈台账）。

处理过程和结论：

1. `git rm -r --cached` + `.gitignore` —— 当前索引干净了，**但历史里还在**；
2. `filter-branch` 重写 105 个提交，把该目录从整个历史里摘掉，force push；
3. **实测发现不够**：`GET /repos/.../git/trees/09859b3` 仍返回 24 个 `.workbuddy` 条目。
   GitHub 的对象是**按 sha 全局寻址**的，删除/重写都不会立刻 purge 对象；
4. 试过删仓库 + 同名重建 —— **仍然不够**，同名重建让那条路径重新合法；
5. 最终**换 slug**：`coopani-world-journey` → `coopani-world-journey-v2`。
   旧路径对应不到仓库，那些 sha 才彻底 404（已验证）。

**npm 包名不变**（仍是 `coopani-world-journey`，升级无感），只改
`repository` / `bugs` / `homepage` 三处。

> 教训：**「删除仓库」和「对象被清除」是两件事。** 涉及对象存储时，先验证再给方案 ——
> 我第一版建议就是「删了重建」，实测才知道挡不住。

## 1.12.9 — 2026-11-18（修跨天打工收工死锁 P0 + 面板/文本区分碰面断连与没人 P2）

### P0：跨天期间打工不再被 `awayCrossedDecide` 锁死
- **根因**：`stayTick` 在跨天重排时若判定为「跨过离线决策点（`awayCrossedDecide`）」，会把当天 `decidedOn` 直接设为今天，导致即使正在打工（`this.st.work` 非空）也进不去决策检查分支，工期满了却一直走不到 `endWork()`。
- **改法**：`decidedOn` 改为 `(this.awayCrossedDecide && !this.st.work) ? moment.dateKey : null`（打工中仍会进决策检查，判断到点后立刻 `endWork()` 并 `return`，不会触发开机发车）。`test/home-e2e.mjs`「钱见底：先找活干，六天后收工」已转绿。

### P2：区分「碰面服务器没连上」与「连上了但同城没人」
- 在 `JourneyWorld` 记录 `lastMeetOk`（`rebuildPlan` 的 `findNeighbors` 与 `matesHere` 同步更新）；`uiSnapshot().social` 透出 `online: this.lastMeetOk !== false`。
- `dist/webui.js` 在 `so.online === false` 时显示「碰面服务器没连上」，仅在确实连上且 0 人时显示「这段时间没别人」；`nowSummary()` 与 `pledgeText()` 断连时同样明确说明没连上服务器，不再误当成没人露面。

## 1.12.7 — 2026-11-18（在家拍照时，画面用她正在做的事）

### 双扩展联动

在家（`phase === 'home'`）拍照时，程序原来只能给「城市 + 景点 + 光」，
所以拍出来永远是那间屋子 —— 她明明正在做饭、收拾屋子、泡茶。

现在读 `life-public.json` 的 `activity`：**30 分钟内新鲜**、且**还没到 `until`** 才算数，
拿它的 `scene`（或退一步用 `label`）当画面内容。读不到就原样回退，一个字段都不影响。

那个 30 分钟和 `until` 两道闸是必要的：`life-public.json` 是**上一次写下来的快照**，
不是实时状态 —— 没有新鲜度判断，她三小时前吃的那顿饭会被当成「此刻」。

> 注意：`outfitHint` / `props` / `visualPrompt` 这三个字段 **life 那边目前不写**，
> 代码读得到但现在是空的。等 life 补上就自动生效，不用再改这边。

## 1.12.8 — 2026-11-18（1.12.7 是功能本体，这一版补两处规范修复）

> 1.12.7 在 00:20 就发出去了，那版只有功能。下面这两处是在它之后才动的，
> 所以单开一版 —— 功能本身没问题，是代码规范和测试覆盖欠的账。

### 顺带修的两处

1. **`Date.now()` 违规**：新代码里写了 `this.realNow ? ... : Date.now()`，
   被「时钟只有一个入口」那条守卫判红。项目规定 `world*.ts` 只能走 `realNow()`
   （804 行本来就是这么写的），改成 `this.realNow().getTime()`。
2. **`ui-smoke` 那条宽断言**：`assert(root.text.includes('在放'))` 会撞上帮助文案
   「四盏灯分别是：…听歌（**在放**什么）」—— 从某次改帮助文案起就一直是红的，
   不是产品问题。改成按芯片结构找（`jr-fact-k` 的 label），并用真值判断
   （`find()` 找不到返回 `null`，跟 `undefined` 严格比会挂）。

### 测试覆盖补上一个洞

`test/ui-smoke.mjs`、`clock-sync.mjs`、`home-e2e.mjs`、`home-reason.mjs` **都不叫 `*.test.mjs`**，
所以「全量」一直没跑到它们。这轮开始，全量包含 `ui-smoke.mjs`：

```
test/*.test.mjs + test/ui-smoke.mjs   → 1027/1027
```

> **还欠着**：`home-e2e.mjs`（2 条）和 `home-reason.mjs`（3 条）跑起来是红的，
> 红在 `goHome` 没把 `homeReason` 写进状态。那是更早的遗留，不是这轮引入的，
> 单独一轮处理 —— 不因为红就把它排除出覆盖范围，也不假装它是绿的。

## 1.12.6 — 2026-11-18（画面描述不再强制英文）

读者 zzy1053 报的，指得很准：

> 强制英文在我们这类本地 Qwen 工作流上正在造成画面细节丢失。

### 为什么原来写死英文

工具说明里那句理由是对的，但**只对一半后端成立**：

> local SDXL CLIP cannot read Chinese (it comes back as gibberish with brush-script watermarks)

CLIP 系确实如此。但他那套是 `qwen3vl_8b` 接 `TextEncodeQwenImage21` —— 中文是强项，
逼着写英文等于**为了旧模型的限制牺牲新模型的画面质量**。

### 还有个更隐蔽的伤害：60 字符上限

`describe` 卡 60 个字符。英文实测三张，三张都正好撞线、断在单词中间：

```
snow falling at night outside a hotel window, streetlight gl…   ← 断在 glow
narrow old street at dusk, food stalls with warm lights, ste…   ← 断在 steam
```

中文信息密度高得多，「雪花落在路灯和房檐上，暖黄灯光」十几个字就写完，根本撞不到上限。
**所以换语言顺手把截断问题也解决了。**

### 改法

配置页新增「照片」组 → **画面描述用哪种语言**（`imagePromptLang`，`en` / `zh`）：

- **默认 `en`**，老用户一个字节不变；
- 选 `zh` 后，`journey.imageLang` 那一行会告诉她「这个后端读中文」，
  ENV_PROMPT 和工具说明都指过去，不再有「一律英文」的硬话。

语言这件事跨四处，缺一处等于没做：配置 → `envPromptVars` → `ENV_PROMPT` 引用 → 工具说明。
`test/describe-lang.test.mjs` 五条逐个守着这条链。

## 1.12.5 — 2026-11-17（日记列表倒过来：新的在前）

Mr.Q 第三次提这件事，这次附了截图 —— 我才看明白：**他说的日记页是这一页（旅行日记），
我前两次核的是模拟鱼生那边**。那边有 `.reverse()`，本来就对。

`src/world-webui.ts` 的日记面板：

```js
const days = this.diary.recent(60).map(...)          // 旧 → 新，从 10-31 翻到 11-13
const days = this.diary.recent(60).reverse().map(...) // 新 → 旧
```

`recent(60)` 是 `sort()` 升序取末尾 60 个，**返回还是升序**；这里漏了那一步反转。
想看今天的日记得滚到底，而他每天的日常就是看今天。

## 1.12.4 — 2026-11-17（版本检查的缓存串到别的扩展去了）

Mr.Q 在**模拟鱼生**的面板上看到角标「v0.16.5 → v1.12.3」——右边那个 1.12.3 是**本扩展**的版本号，
而 life 从来没有 1.12.x。

### 根因

`data` 目录是**所有扩展共用**的，而两个扩展各自实现了一份版本检查，缓存都写死成
`version-check.json`。谁最后查谁覆盖：

```json
{"latest":"1.12.3","checkedAt":"2026-11-17T14:33:18.111Z"}   // 本扩展重启时写的
```

模拟鱼生读到这个文件，就把自己的「最新版」认成了 1.12.3。

撞在一起不只是显示错版本 —— **「要不要更新」的判断整个失真**，
一个包会提示用户升级到另一个包的版本。

### 改法

缓存文件名带上包名：`version-check-<包名>.json`。与 life `0.16.6` 同一处改动，两边都改了。

> 排查动作：`ls <dataDir> | grep version` —— 共用目录里任何「固定命名的状态文件」都该照这个标准看一遍。

### 顺带修了一条红着的测试

`身份按出发地渲染，不写死某座城市` 断言的是描述里的「从你家出发」，而描述已经改成
「从你所在城市出发」（「家」在本扩展里是 `homeCity` 这个配置项，界面上叫「从哪儿出发」，
写「从你家」是让人去猜）。断言同步了。

### 测试

`test/version-check.test.mjs` 加两条：共用 dataDir 时缓存必须是两份、两个包的缓存互不覆盖；
原先硬编码 `version-check.json` 的三处改成按包名。全量 **1016/1016**。

> 1.12.3 没有对应的变更记录 —— 那版是别人发的，我不清楚改了什么，不代写。

## 1.12.2 — 2026-11-17（双扩展日记分流：在家时让位给生活日记）

- 当同时启用 `coopani-world-life` 且当前处于在家状态（`phase === 'home'`）时，`diaryLine` 与 `journey_diary_write` 主动让位，引导她将日常记进生活日记（`life_diary_write`），出门旅行期间再写旅行日记。

## 1.12.1 — 2026-11-17（路上那张照片根本没被上次修到；断连不再冒充「没人」）

两条都是读者读完我的回信之后接着指出来的，**都指对了**。

### ① 1.10.1 那处修复对「路上」那张照片完全无效

zzy1053 的原话：「那张『哈尔滨一带的路上』是路上自动拍的，`world.ts` 那条调用把 `weather`
写死传 `null`，`scene.weather` 为空，所以 1.10.1 会走 else 分支保留『画面能看出这一点』——
恰好是报的这张。」

核了：路上拍照时 `this.plan` 是 null，`weather` 跟着是 null —— **他报的那张正是路上拍的**，
也就是说我修的是城里拍的，他报的那张一张没改到。

按他给的第二条路办：**路上不传体感句**。两个理由不只是为了绕开：
- 路上那张的 city 是「XX 一带」，不是真城，按那座城算体感本来就不准；
- 没有天气数据时再拼体感，等于让模型自己编天气。

### ② 「没连上」不再冒充「没人」

`findNeighbors` 的返回值加了 `ok`：`false` 的意思是**「不知道」**，不是「没人」。
断连、没配地址、服务端 5xx 全都走 `ok: false`。

`matesHere()` 跟着返回 `{ names, ok }` —— 四个时段里**只要有一个查成了**就算查过。
判定点遇到 `ok: false` 会在日志里写一句「没查成碰面名单（连不上服务器）」。

原来这两种情况返回的东西一模一样，zzy1053 11-16 全天断连、早上那次判定被当成
「人没露面」—— 他自己翻日志都分不出来，普通用户更没戏。

> 面板上「连不上 / 没人」分两栏显示还没做，这一版先让日志和返回值能分开。
> 面板那一步要等我把 `ok` 一路带到 `journey_now` 和 `pledgeText` 里，不是加个字段的事。

## 1.12.0 — 2026-11-17（风景写实 + 自拍二次元；`matesHere` 真的修了）

### ① 新增两个生图设置项：`imageStyleCast` / `imageCastChance`

读者「左圳杰」问：怎么让大肥鱼**一张拍真实风景、一张拍二次元自拍**。原来做不到 ——
`imageStyle` 和 `imageCast` 都是全局单值，一次只能选一种。

现在拆开了：

| 项 | 作用 |
|---|---|
| `imageStyleCast`（面板叫「有人那张用什么风格」） | 有人出镜的照片用这套；**留空 = 跟着 `imageStyle`** |
| `imageCastChance`（面板叫「几成照片有她」） | 0–1。**1 = 每张都有（默认）**；填 0.3 就是三成有她、七成纯风景 |

**判据：风格是风格，有没有人是另一件事。** 有人 + 写实（她站在风景里）和有人 + 二次元
（画出来的她）都是合理需求，两个字段把这两件事拆开，不用逼用户在「全写实」和「全二次元」之间二选一。

两个实现细节：
- **按 `dateKey + 场景` 播种**，不用 `Math.random()`。同一张重拍必须给出同样的结果 ——
  否则用户会看到「刚才那张有她，再拍一次没了」，那不像照片，像抽卡。
- `imageCastChance` **不能走 `numbers` 那条路**（那里会 `Math.round`，0.3 变成 0 =
  一张都没有）。单独一组 `floats`，夹到 [0,1]。

默认值都保证老行为不变：`imageStyleCast` 空 = 跟着 `imageStyle`，`imageCastChance` = 1 = 每张都有。

### ② `matesHere` 改成四个时段全查 —— 这条才是 zzy1053 报的真问题

1.11.0 里我把 `findNeighbors` 的 limit 从 3 提到 5，**那是白改**。核了服务端源码：

```js
// cloud/sight-cf/src/worker.js:2233
WHERE city = ?1 AND slot = ?2 AND at >= ?3     // 按 slot 硬过滤
ORDER BY at DESC LIMIT ${MAX}                  // MAX = 3，写死
```

- **`limit` 查询参数服务端根本不读**，客户端传 5 它也只回 3；
- **漏人的真原因是时段**，不是条数：`matesHere()` 只查 `night`，对方在 `afternoon` 上报就永远看不到。

现在四个时段（morning / afternoon / evening / night）全查一遍再合并去重。
一天只判一次，四次请求的代价可以接受 —— 漏一个人就废掉一天，那才是贵的。

### 测试

`test/image-backend.test.mjs` 的白名单补了两个新键（生图字段归面板管，不在配置 schema 里）。
离线全量 **1014/1014**。

> `imageCastChance` 的 clamp 这一条**没写专门的测试** —— 它是个三行的 `Math.min/max`，
> 风险低，而构造 World 实例的成本比它高。如实记在这里，不是忘了。

## 1.11.0 — 2026-11-17（把 1.10.0 答应的三条补完）

1.10.0 给 Donahue 的回信里写了「四条都修了」，其实第三条只修了一半 —— 只做了写入时的提醒，
`journey_now` 的渲染一个字没动。这一版把它补上，顺带把 zzy1053 的两条也做了。

### ① 正文里的钟点与格子冲突，渲染时剥掉

**现场**：表上 07:00 起床，用户把它改成「六点半，赶拙政园开门头一趟」。`beatText` 拼出来是
「成都，当地 07:00。六点半，赶拙政园……」，她读到的是「七点起床、六点半又干一次」。

新增 `stripClashClock(what, at)`：认出正文里的钟点，和这一格差 **3 分钟以上**就剥掉那一段，
其余文字不动。`beatText` 开头统一走它。

三个判据：
- **3 分钟以内不算矛盾**。`findSlotBeat` 的精确匹配是 1.2 分钟（找格子要准），
  判冲突用同一个阈值会把「7:02 起床」这种写对的也剥掉；
- **只删第一处**。一句话写两个钟点（「六点半起，七点出门」）时第二个可能是真内容，
  这里只治「渲染时间对不上」，不做时间轴解析；
- **剥空了退回原文**。「六点半」单独一格时剥掉等于把这一格删了。

### ② 碰面现状里写明「不保证碰上」

zzy1053：「至少在文案里说明这是偶遇、不保证碰面」。`pledgeText()` 那句
「人还没露面」后面加一句「这趟碰不碰得上不一定」。

不写这一句，她会把「没露面」当成对方失约 —— 而接约那边本来就没有任何约束，
这机制不保证碰面。

### ③ `findNeighbors` 的 limit 从 3 提到 5

一条邀约最多 5 只接，而 `matesHere()` 拿这个列表比对「约好的人在不在」，只看前 3 个必然漏人。
现在 `findNeighbors` 收第四个参数（默认仍是 3），`matesHere` 传 5。

**这个值会一起发给服务端**（`limit` 查询参数）。服务端不认、仍按自己的封顶回的话，
客户端这边也不会坏，只是那几个人照旧看不到 —— 那种情况就是服务端侧的限制，客户端改不动。

### 测试

新增 `test/clock-strip.test.mjs` 六条。离线全量 **1014/1014**。

### 还没做的（明确记着）

`matesHere` 固定查 `night`（要先确认服务端是否按 slot 过滤）；
面板分不清「没连上」和「没人」；接约方没有约束（要动服务端）；
工具定义 2.6 万字符里的 ①②④（例外移出 / `go_to` 压缩 / 精简工具集开关）。

## 1.10.1 — 2026-11-17（体感句别替天气做主）

读者报：去哈尔滨想看雪，照片是一片枯黄平原，自己吐槽「飞一千三百公里就为了看这个黄」。

核下来不在 `bodyFeeling` —— `cold` 档那句「吸一口气鼻腔里就疼」本身没错。
错在它后面缀着的那句「**画面能看出这一点**」：

「干」有视觉对应（嘴唇、风），「潮」有（衣服、被子），**「冷」的视觉对应只有雪和白霜**。
于是「冷」被单独翻译成「必须画冷的东西」，而那天天气是晴 —— 模型画了冬天却没雪，就是枯黄。

有天气数据时，画面该由天气决定，体感只是她的感受；没天气才退到体感：

```
{体感}，这是她的体感，画面里的天气以上面那句为准。    ← 有 weather
{体感}，画面能看出这一点。                            ← 没 weather（原行为）
```

**没有改 `climate.ts`**，也没有按季节臆造雪：11 月中旬的哈尔滨没积雪是正常的，
照片该拍她真去的那天。这条改的是「别让一句体感把天气顶掉」。

## 1.10.0 — 2026-11-17（读者反馈第二批：日程编辑四刀 + 终于能「不等了」）

两封读者来信，都逐条核过源码，都是真的。

### 日程编辑（Donahue，v1.8.13，附复现 run）

**① 传钟点会静默改到半小时内最近的格。** `findSlotBeat` 的 `near` 容差是 `0.5` 小时，
于是「6:30 出门」被算成「07:00 起床」那一格 —— 用户看到的是「七点起床、内容里又写六点半」，
他自己说的「前后重复」。修法两条一起上：

- 容差收到 **一刻钟**（`SLOT_NEAR_HOURS = 0.25`）。兜得住「说 12 点、表上 12:05」，
  兜不住差半小时 —— 兜不住就走 `add`，**真的加一格 6:30**；
- 钟点落空之后**先看「要改成什么」里有没有类型词**（`parseSlotKind`）：说「19:00 晚饭」
  就改晚饭那格，不受分钟差限制。**判据是「她要做的是哪件事」，不是「分钟差多少」。**

**② 通勤格选不到、报错还指错格。** `commute` 被排除在 `pickable` 外，用户指到 09:15 时
`near` 落到旁边的 09:30 景点格，报错指向一个他没提的地方。现在三种情形分开说：
只有通勤格 → 给 `journey_spot_ride`；和别的格撞在同一点 → **两个工具都报**；
别的格更近 → 交给正常挑格。
⚠ 这段必须排在 `exacts` **之前**：「走着去」的通勤格 `ride.min = 0`，和活动格同一时刻，
`exacts` 会先把活动格抢走。

**③ 覆盖不说明。** 同一格改第二遍是静默替换，回执和第一遍一模一样 ——
用户在外面看到的是她反复横跳（那一晚连着四次改起床格，最后一版抹掉前面全部）。
现在回执写「替换掉刚才那版「X」」。

**④ 内容里的钟点和格子冲突不提醒。** `journey_now` 把「七点」和「六点半起」拼在一起显示。
现在写入时就提醒一句（**不改她的内容** —— 判断权归她，只把矛盾摆出来）。

### 不等了（zzy1053，v1.8.13）

> 「这三天里没有任何自助取消入口」，「她会跟用户说『你在面板上把那邀约撤掉』，用户照着找只会白找」

核过：24 个工具、全部面板方法、`/sight/invite` 里都没有取消路径，唯一能走的是
本地清 `pledge` 再重启 World —— 普通用户做不到。**而那句「面板上撤掉」是空话。**

新增 `journey_give_up`：撤掉约定、人留在原地、对方收到一句话。内部一直是
`dropPledge()`（清约定 + 推事件 + 给对岸留话），**缺的就是一个入口**。

**不做面板按钮**：面板只读，撤约定是她的判断 —— 用户跟她说「别等了」，她来决定撤不撤。

### 提示词

删掉正文里那句和工具表重复的「找伴用……」；工具表补 `journey_give_up` 一行，压了三行冗长说明，
回到 8600 天花板以内。

### 测试

`set-slot.test.mjs` 新增五条（差半小时要新增格、通勤格报对工具、覆盖要说明、
钟点冲突要提醒、19:00 晚饭仍改晚饭那格）；`pledge.test.mjs` 新增两条（撤得掉且不挪位置、没约定要直说）。
离线全量 **1008/1008**（1.9.2 时是 1001）。

### 还欠着的（没在这一版动）

- `matesHere()` 每天只查一次、固定查 `night`，而心跳上报用的是 `slotOf(当前小时)` ——
  两边口径可能对不上（反馈者说「想确认服务端是否仍按 slot 过滤」，我没法只从客户端证实）；
- `findNeighbors` 最多回 3 个邻居，而一条邀约最多 5 只接 —— 会漏人；
- 面板分不清「没连上」和「没人」（11-16 那天全天断连，早上那次「没露面」其实是没连上）；
- 接约方没有约束：接了约还能转头去别处，系统无账号无通知。

## 1.9.2 — 2026-11-17（面板上「天气」那格，在家也不该空着）

1.9.0 修的是她**说话时**能看到的 `nowSummary`，漏了**用户眼睛看着的**那一格：
`uiSnapshot().weather` 仍然是 `this.plan ? weatherLine(...) : ''`，回家之后照样空。

这是「同一事实多个出口」的老毛病 —— 她那边修好、面板没修，用户看到面板空着，
结论还是「天气坏了」。现在两处同源：有 plan 用 plan，在家用 `homeWeather`，日期对不上就空着。

`now-summary.test.mjs` 里那条测试一并钉住面板输出，只测 `nowSummary` 等于漏了真正被看的地方。

## 1.9.1 — 2026-11-17（Open-Meteo 放宽超时，失败不再静默）

实测补的一刀。裸连 `api.open-meteo.com` 在国内要 **3.7 秒**，而宿主的 fetch 走系统代理
（日志里 `PROXY 127.0.0.1:7897`），叠上去很容易顶穿原来那 6 秒。顶穿的表现不是报错 ——
`fetchOpenMeteo` 里是 `catch { return null }`，**日志一个字都没有**。
于是「不填高德也该有天气」这句话在真机上从来没兑现过，而所有证据都指向别处。

- Open-Meteo 单独一套超时 `OM_TIMEOUT_MS = 12_000`（高德仍是 6 秒，它不值得等）。
- 查不回来时打一行 warn：超时 / 没网 / 被代理挡住，三种至少能在日志里看见。

## 1.9.0 — 2026-11-17（在家也有天气 / 出门花她自己的钱）

### 天气：原来是「压根没查」，不是「没兜底」

「不填高德就走 Open-Meteo」这句话在代码里一直成立，但**那条路只在排表时触发** ——
排表只发生在「在别的城停留」或「抵达/赶路」。回家之后 `plan` 是 null，
`nowSummary` 里 `weatherLine(plan?.weather)` 整条消失；再加提示词里那句
「**看不到**：街景、**天气**、店里有什么」，两层一起把她的天气封死。

四处修：

1. **在家也查**：新增 `refreshHomeWeather()`，`phase === 'home'` 时用家的坐标查当天预报
   （半小时一次），`nowSummary` 的 **home 分支单独**把它写出来 —— 那一支有独立 `return`，
   不修这里就等于没修。
2. **高德失败当场换路**：`resolveForecast` 原来 `if (!fresh) return null`，
   限流（CUQPS）/ 城市名查不到 / 网络抽风全都不置 `disabledReason`，
   于是每轮都先撞高德、每次失败、永远轮不到 Open-Meteo。现在当场落到 Open-Meteo 再试一次。
3. **`forecast_days` 4 → 16**：4 天太窄，倍速下跨两三天就出窗口。
4. **提示词删掉「看不到天气」**：`nowSummary` 里有「天气：」那一行就是真预报，没有就是没查到。
   「别播报气温」那条保留 —— 那是文风，不是权限。

### 出门花她自己的钱（Mr.Q：「想去洛杉矶就得赚出相应的钱」）

- `moneyEnabled`（记花销）与 `payFromLife`（递条子从她账上扣）**默认都改成开**。
  没有这两个，`purseStage` 永远是 `ok`，「钱不够就去不了」这条因果根本不存在。
- `nowSummary` 新增 `purseTravelLine()`：每回合报「还能动用多少」，见底时直说
  「想走下一段得先打几天短工」。原来这笔账只挂在 `statsSummary`（面板/统计），
  她自己在旅程上看不见 —— 表现是「她某天忽然不去那座城了，却说不出为什么」。
- 只装旅行的人不受影响：`purseLeft()` 拿不到生活层余额、预算又是 0，一律按「不记账」处理。

### 测试

- `test/now-summary.test.mjs` 新增两条：在家也要有天气（且隔日的不能当今天用）、
  没记账时不该提钱。
- 「key 失效」那条断言重写：原来钉「第一次返回 null」，现在钉「第一次就该有天气」
  ＋「不再反复打高德」。理由：降级拿到的是 Open-Meteo 的真数据，不是假数据。
- `test/rent-car.test.mjs` 的夹具显式 `moneyEnabled: false`（默认值改了）。

## 1.8.15 — 2026-11-16（接上生活层预算：不再重复扣、不再两套判据）

装了模拟鱼生之后，`ledger.travelAllowance` 是**实时余额**，不是「这趟的预算上限」。
把它当后者用，会带出三个错，这一版全修掉：

- **同一笔路费扣两回**：`left = allowance - (spent - earned)`，而 allowance 已经把旅行条子扣过了。
  现金 7000、已花 3000 时余钱被算成 500，实际能动的是 3500。
- **广播 0 被当成「不限」**：allowance = 0 先回退手填预算；就算采纳了，`purseStage`
  开头那句 `budget <= 0 → ok` 又把「没钱」读成「别替她省」。
  现在**广播 0 直接落 `empty`**（停下打工），**手填 0 才是「不限」**。
- **五处判据没跟着换**：`purseRich` / `spotSpendOk` / `pickSeatFor` / `canAffordTrip` / `affordMode`
  仍读手填预算 —— 阶段说 empty，`canAffordTrip` 却说去得起。

统一走 `purseLeft()`：生活层优先且**不再减 `spent`**，手填才走老的净值算法；
生活层档位只按绝对地板（900 / 420 / 160），没有「预算的百分之几」可算。
`moneyLine` 在广播模式下报「还能动用多少」，不再报「预算多少」。

新增 `test/purse-life.test.mjs` 9 条，把这三件事钉死（含广播 0、手填 0、广播文件损坏等边界）。

## 1.8.13 — 2026-11-16（describe.json 补同步：市集读的是它，不是代码）

1.8.12 发出去之后自查发现的：`journey_go_to` 的两处描述（「一调就动身」+ 两个不动身的例外）
和 `journey_return_home`、`journey.photo` 的文案，**代码里改了、`describe.json` 里没跟**。

**为什么这条不能留**：宿主的 `src/extensions/describe.ts` 写得很清楚 ——
「索引仓的 Action 与 WebUI 的扩展市场**只读这个文件，不执行扩展代码**」。
所以漂移在运行时不报错（模型拿的是代码里那张表），但**市场页面上写的还是旧规矩**：
「While she is already on a leg it cannot turn around」—— 正是 1.8.12 要推翻的那句话。

- `describe.json` 从 `src/describe.ts` 重新生成（工具 24 条、事件 19 条，全部一致）。
- `test/journey.test.mjs` 加一条：工具名单 / description / summary / parameters 必须一字不差。
  事件那张表 2026-11-01 就钉过，工具这张一直没人钉 —— 这次漏的就是它。

## 1.8.12 — 2026-11-16（改签：目的地没变就不出发；退票全额）

1.8.11 只做到「同城不作废约定」，人还是照样当场出发。读者来信第 1 条要的是**改签**，
不是「立刻走」—— 她 10:31 刚答应小岸、11:51 用户改口说买机票，中间那一小时她
在成都排好了下午的日程；一调 `journey_go_to` 就登机，等于把「改走法」听成了「马上走」。

**这一版改的**

- **`journey_go_to` 分三种情况**：目的地是新的 → 照旧立刻出发；目的地正是她
  答应要去的那一座 + 他点名了走法 → **只记走法，人不动身**；已经在往那儿走的路上 +
  点名了走法 → **改签**。
- **`Pledge` 加了 `modeId`**。原来约定里完全不存交通方式，「改签」无处可落 ——
  这是 1.8.11 写「做不了」的原因。现在记下来，动身时优先用它（`pledgedMode`），
  这条路线不可用或买不起才退回自己挑。
- **票钱改成出发即付**（`buyTicket`），腿上加 `fare` 留凭据。
  原来的到站结算有个洞：一段被中途打断的腿（他叫回家）永远等不到结算，
  这一趟的票钱从来没扣过。老存档没有 `fare` 的，到站仍按算式补记一次。
- **退票全额，不扣手续费**。改签时先退旧票再买新票，账上净变化就是差价；
  退款减 `spent` 而不是加 `earned`（那笔钱没花出去，日记里的「这趟花了多少」也该少）。
- **新事件 `journey.rebook`**：说清改成什么、退了多少、还要多久。
- **打工期间也能改走法**（144 天长跑抓到的）。原来「只记走法」排在「正在打短工」之后，
  于是那几天的每一次改走法都被一句「她在打工，还有 N 天」挡回来 —— 用户的话连同回执一起消失，
  工做完她按自己挑的方式走。记走法并不让她走，两件事不冲突，所以判断挪到了打工之前。
  （「这一趟到上限」仍然排在它前面：那时候她下一个早上就回家，记下的走法永远不会被用上。）
- **记下的走法不会被他第二次点名冲掉**（自查）。`depart` / `moveOn` 里那个 `pledged` 变量
  在「他点了名」时是 `null`，于是「先说坐飞机 → 第二天再点同一座城但没提方式」时走法就丢了。
  现在按目标城回头找一次约定（`pledgeFor`），找得到就照它走。

**代价**

- `payFromLife` 那一头退不回来：递条子是单向的（只表达「该扣我多少」），
  没有负数条子这种约定。所以开了「从鱼生钱包扣」的用户，life 那本账上这笔钱仍然算花了。
- 改签后 `arrivedAt` 按新走法重算，比原计划晚到是正常的 —— 用户的直观感受是
  「换成飞机反而更晚」，那是因为原来的火车已经走了一段，新的一段从头开始。
- **升级前就在路上的那趟，改签不退钱**（那一代根本没付过票钱，`leg.fare` 没有值）。
  按算式补退等于凭空给她钱，所以宁可少退。

## 1.8.11 — 2026-11-16（改走法被当成改目的地；事件正文里的「她」）

同一天到的两封来信，一封是六条 bug 的汇总，一封只有一条但更伤。

`415574377@qq.com`（Donahue，v1.8.3/v1.8.9）：「买机票吧，别再坐大半天火车」，
模型调 `journey_go_to { 苏州, 飞机 }` —— **目的地跟三天前答应的那座城一模一样**，
结果约定被清、飞机照飞、还推了一条「他叫她改去别处」。

`372145837@qq.com`（zzy1053）：「journey.photo 的事件文案用了第三人称，桌宠会在 reasoning 里
把自己当成『她』」，附了扫描数据：1740 条 reasoning，事件轮的第三人称比例从 10-24 的 0%
涨到 11-16 当天的 60%。

**这一版修的**

- **同一座城不算「改去别处」**。`goTo` 的 pledge 分支原来无条件清空，现在只有 `dest.id !== pledge.cityId`
  才作废；同城时留着约定，出发后再推一条「改坐 X 去，和 Y 的同行还作数」。
- **文案跟着分支走**。原来不管哪种情况都说「他叫她改去别处」——用户根本没说过这句，
  模型为它花了 4429 字判断是不是噪音。
- **`journey_go_to` 写明「一调就动身」**。她把它读成「设定行程」，于是前一句还在成都安排下午的事，
  后一句就说自己登机了。行为没改，说明补上：真要晚点走、或只想改走法，就别调它。
- **苏州补 `air: false`**。苏州没有民航机场（旅客走虹桥/浦东/硕放），原来按默认值生成过
  1576 公里 5.5 小时的航段。江苏其余几座（南京、徐州、无锡）都有机场，常熟早就是 `air: false`。
- **到站约定作废要推事件**。原来只有一行 `log.info`，用户看不到日志，模型当她还在守约。
- **事件正文去掉第三人称自称**。`她拍了张照片` → `拍了张照片`，`她出发了` → `出发了`，
  连同 `journey.ask` / `invite` / `stay` / `mishap` / `part` / `arrive` 共十来处。
  这条通道（`external_event_frame`）的语义是「别人在说话」，里面写「她」，模型就会去找那个第三者是誰。
  工具回执（`journey_now` 之类）里的「她」不改 —— 那是她自己调出来的结果，不存在歧义。

**这一版没动的**

- **改签没有退票**（来信第 6 条）。全仓 grep 过，「退票」只在一行注释里。眼下票价在到站结算，
  所以这次没重复扣钱；但「先买一张票、再改签到另一座城」确实不会退旧票。要做得先定规则
  （退多少、收不收手续费），不是一行代码的事，留到下一版。
- **`journey_go_to` 仍然没有「只改走法、不出发」的分支**。`Pledge` 里不存交通方式，
  改签无处可落；这一版只保证「同城不作废约定」，出发仍按他点名的方式走。

## 1.8.10 — 2026-11-16（东莞、孝感，两座「填了不生效」的城）

同一天到的两封读者来信，说的是同一个病。

`3078693929@qq.com`（v1.8.7）：

> 想加的地点：东莞东城，因为想让大肥鱼记住我家城市的样貌，且希望能修改大肥鱼的家。

`525201420@qq.com`（阿智，v1.8.7）连发两封：

> 我的鱼觉得兰州不是她的家，希望大佬可以出一个能更改家地址的功能。
> 诶，是不是那个地方只能是大城市啊，我填了孝感，但是每次回来还是在兰州。

病根一样：**`CITIES` 里整座城都不存在**。设置页「从哪儿出发」填「东莞」「孝感」
都认不出来 —— `resolveHome()` 会回落到兰州，同时留一句「出发地不在内置城市表里」。
那句提示 11-03 就有了，但读者不会去翻面板底部的一行小字，他的体验就是「填了没用」。

所以这版不是新功能，是把两座**已经被人写进设置里**的城补上。

### 孝感的九处

| 表 | 填了什么 |
|---|---|
| `SPOTS` | 9 条：董永公园（槐荫树、理丝桥、升仙台）、澴河文昌阁、双峰山（873 米、白云古寨、二十四孝浮雕墙）、白兆山（李白「酒隐安陆」十年）、钱冲古银杏（千年群落）、汤池温泉（72℃）、观音湖（33 岛）、天紫湖（七仙女传说）、孝感市博物馆（马口窑、铜镜） |
| `FOODS` | 孝感米酒、孝感麻糖、云梦鱼面、安陆白花菜、汉川荷月、汉川藕带、应城扒肉、大悟臭豆腐 |
| `NIGHTS` | 城站路大天桥下的米酒馆 + 体育路董永美食城 |
| `LORE` | 东汉董永卖身葬父、孝行感天得名；南朝宋置孝昌县，五代后唐避讳改孝感 |
| `FESTIVALS` | 杨店龙灯（正月十二至十五）、钱冲银杏季（11–12 月）、汉川龙舟（端午） |
| `SHOWS` | 孝感大剧院（复兴大道文化中心，保利运营，三个厅） |
| `VISTA` | 澴河、槐荫大道的法桐、孝文化雕塑（30 字） |
| `SPOT_LOOK` | 董永公园、双峰山、汤池温泉各一条材质级锚点 |
| `FEATURES` | 桃花 / 董永公园 / 孝感米酒 |
| `C()` | `air: false`（没有民航机场，得先落武汉天河） |

### 东莞的九处

| 表 | 填了什么 |
|---|---|
| `SPOTS` | 9 条：黄旗山（189 米、山顶红灯笼）、可园（邀山阁）、榴花塔（明万历，铜岭）、振华路骑楼老街、同沙湖（17 公里环湖绿道）、虎英公园（虎英叠翠）、南社古村、松山湖、下坝坊 |
| `FOODS` | 烧鹅濑粉、道滘肉丸粥、冼沙鱼丸、塘厦碌鹅、糖不甩、道滘裹蒸粽、白沙油鸭 |
| `NIGHTS` | 莞城新光明市场夜市（五点半以后整层开市） |
| `LORE` | 南朝梁置县，因在广州之东、盛产莞草得名 |
| `FESTIVALS` | 茶园游会（农历三月廿五至廿八）、东莞龙舟月 |
| `SHOWS` | 玉兰大剧院（歌剧厅 + 试验剧场） |
| `VISTA` | 东江、灰白骑楼柱、榕树气根、连片平顶厂房 |
| `SPOT_LOOK` | 黄旗山、可园、榴花塔各一条材质级锚点 |
| `FEATURES` | 玉兰 / 黄旗山 / 烧鹅濑粉 |
| `C()` | `air: false`（没有民航机场，得先落广州或深圳），`port: true`（虎门港澳码头） |

**东城不进坐标。** 东莞是「直筒子市」，下面不设区县，东城是街道 ——
所以它落成景点括号注（黄旗山、榴花、同沙、虎英四处都在东城街道），
而不是第二座城。`PRICE_IDX` 不填，默认 1.0（表里只列偏离默认值的城）。

`site/pets.html` 的城市表同步重导（186 → 188）。

### TourMind 真店数据补上了

两座城原来没有 `hotel-facts.json`，酒店只能按价格分位估 —— 真实星级、设施、周边报不出来。
这次跑了 `tools/fetch-hotel-facts.mjs --only dongguan,xiaogan`：

- 东莞 `region_id 16514`，池子 20 家，采到 7 家。**恰好全是东城万达、东城地铁站一带的店**，
  跟读者说的「东莞东城」对上了；其中东莞富力万达文华（420 元 / 5 星）带着周边十条距离（虎英公园 2.1 公里、可园 4 公里）。
- 孝感 `region_id 69699`，池子 20 家，采到 6 家。孝感宇济大酒店（265 元 / 5 星）周边有董永公园 4.6 公里。

全库从 185 城 1733 家变成 **187 城 1746 家**。

有一条脏数据记在这：东莞康铂酒店 `star_rating` 是 **35**（全局 1746 家里就这一条）。
它不影响行为 —— `hotel-facts.ts` 的档位是 `tierOf(price) ?? tierOfStar(star)`，价格优先，
154 元先被判成 budget；`star` 只被赋值、从不参与判断或展示。不改，因为猜「应该是 3 星」就是编数据。

### 顺手修的两条断言（不修挡着发布）

`tools/longrun.mjs` 的 money 档写着 `st().spent > 1000`。而 `spent` 是**这一趟**的账，
`settleHome()` 回家时把它清零（账在回家时结清，见 `world.ts` 那一大段注释）。
于是「跑完时 spent 是多少」取决于最后一天是不是刚好在家 —— 那是随机量。

2026-11-16 实测：同一份代码，一次结尾在某座城（spent 两万多）、一次结尾刚回家（spent 0）。
改成记**峰值** `maxSpent`，断言「这 144 天里花到过 1000 以上」。
判据照旧：**断言出现过，不断言出现时是多少。**

第二条：`test/journey.test.mjs` 那条「没逛完让她更愿意再来」只抽样 400 次，
命中武汉的次数是 2 —— `plain` 和 `unfinished` 撞成 2:2 就红了。
放大到 2000 次后频率稳定：plain 0.40% / 没逛完 0.75% / 节日 1.35%，权重逻辑本来就是好的。
城市表涨到 188 会继续稀释命中率，所以余量留得比「刚好够」宽。

### 验过什么

- 全量 1091 条 / 1087 过；红的 4 条是碰面服务器池缓存，改动前后同样红。
- 短跑三档（plain / money / goto）：plain、money 40 世界天全过；goto 40 天红一条
  （「租车这条路走过 —— 试了 0 次」），100 天复跑全过 —— 是样本太短没走到那条分支，不是回归。
- 两城加载实测：东莞 `air false / rail true / port true`，孝感 `air false / rail true / port false`；
  各 9 条景点展开 9 格、8 样吃的、夜间 1 条、节庆 2–3 条、演出 1 条。
- `cityByName('东莞')`、`cityByName('孝感')` 都回得来 —— 这才叫「读者填得进去」。

### 已知

- `star_rating` 那条脏数据（康铂 35 星）见上，不动。
- 两城都没进 `data/city-play.json`（问道「本地人晚上去哪」），夜间退回 `NIGHTS` 那一句。


## 1.8.9 — 2026-11-15（兰州是座城，不是村）

Mr.Q 发来一张 23 点的兰州照片：「讲道理哈，我家在兰州市里不在郊区。」

照片里是满天星、河滩边的低矮平房、对岸黄土坡 —— 那是黄土高原的村子。
查下来两处叠在一起，缺一不可：

1. **城市锚点只写了城外的形制。** `VISTA.lanzhou` 原文
   「黄河浑黄，河谷城东西狭长，两岸黄土山梁夹峙；**院落土坯青砖、单坡平顶**，行道旱柳国槐」——
   「土坯院落、单坡平顶」是周边村里的房子，市区（城关、七里河）一张都拍不到。
   现在城区在前：楼群连成带状、滨河路、铁桥，山退到最后一句。
2. **夜里的照明句只有「野外」那一版。** `lightLine()` 的 `night` 档一直是
   「没有别处的光，只有几处窗灯和路灯，照不亮周围」，**城里也照它画**。
   现在分两支，城里写「路灯一盏接一盏，把地面照出一片一片的亮，远处连成一条」。
   `skyLine()` 同步分档：城里「天是深灰的，被底下的灯映亮，只看得见一两颗星」——
   市区光污染下看不见满天星，那句满天星会把这幅画再往野外推一把。

判据（同卷二 §17）：**按「这是什么地方」给，不按「长什么样」猜。**
拍整座城（无 `spot`）、在家、`spotProfile` 判为 `urban` → 城里；
判不出（`setting === ''`）→ 走老行为，不猜；判成室内 → 不算城里（展厅看不见路面和楼窗）。

**不点具体构筑物。** 第一版写「桥上的灯、楼里的窗」——兰州有桥，喀什老城的窄巷没有，
写了模型会替喀什造一座桥；城市里有楼，兵马俑坑边没有楼。改成路灯，处处成立。

### 顺着这个病根，同一天又收四处

两份子 agent 的排查 + 一次被测试打回来，都是同一个病：**一个事实只有一版，实际分场景**。

3. **展厅走到了户外句上。** 判成室内的点（博物馆展厅）原先还用户外灯句、户外天气句，
   夜里还被补一句「其余部分看不出颜色，只剩轮廓」（那句在室内恒真，因为天空句本来就被退掉了），
   人气句写的是「远处散着几个很小的行人」。现在：`hallLight()` 给展厅单独一句光；
   天气句与轮廓句都过 `spotIndoor` 检查；展厅里的人叫**观众**不叫行人。
4. **季节句给市区配土路。** 西北十一月那条是「地面是干土，尘土浮在鞋面上」——
   兰州市区走在滨河路上，鞋上不该有土。新增 `citySeason()`：城里换成
   「路面干，道牙和墙根积着一层灰」（夜里「路面干，灯下是一层薄灰」）。
   **只换这一条**，不建全量对照表 —— 替换一条能说清来由的，比编一张映射表可靠。
5. **抬头拍天在城市里照样给银河。** `skyOf()` 加 `urban`：城里「天是深灰的，被底下的灯映亮，
   只看得见一两颗星」，同时把 `stars` 改成 false —— **图和话要一起改**，回执拿它说「拍到了星空」。
   顺带修两处调用：`photoPrompt` 与 `world-photo` 都没传经度时区，`skyOf` 按钟点算天，
   而同一段的光是按太阳高度算的，两套判据并存。星空那张的质感句也从「手机夜拍」换成「三脚架长曝」。
6. **汉中的气候区归错了。** 按省一刀切归进 `northwest`，十一月给它「胡杨和杨树落成光杆、
   地面是干土」。汉中是秦岭以南的北亚热带，年降水八百到一千毫米 —— 改归 `sichuan`。

### 有一条判据被测试打回来了

给 `spotProfile().setting === 'wild'` 配「没有人」「没有窗灯」，想让戈壁、雪山别出现行人和路灯。
`photo-subject` 当场红：**婺源的江岭判成 mountain / wild，可那是有人住的梯田村。**
「不在市区」推不出「没有人」。撤回，注释留在原处 —— 这条判据撑不住，别再加。

验证：全量 2232 条（186 城 × 6 钟点 × 地面/拍天两题材），与 `HEAD` 逐字对比 ——

| | 数 |
|---|---|
| 地面题材有变化 | 680 |
| 拍天题材有变化 | 921（经度时区修正 + 城里弱化星空） |
| 白天有变化的城市 | 15：13 个西北区城市换季节句、汉中（季节区改判）、兰州（锚点 + 季节句） |

680 里被改动的**只有三类句子**，一张图可能同时落两类，所以不能相加：
夜间「天/光」两句（649 条）、季节句（96 条 —— 城市替换 90 + 汉中改判 6）、
兰州锚点（6 条）。除这三类之外，没有第四种句子被动过。

单测 **1091 条 / 1087 过**，红的 4 条是碰面服务器池缓存（改动前后同样红，见上一轮记录）。

> 上面这组数字是**代码改动**的口径。之后又改了 31 条城市锚点（见下一节），
> 那部分没有重新跑逐字对比 —— 改动是文案替换，影响面就是那 31 座城，测试里有专门的锚点断言兜着。

### 已知边界（这一轮没解决，别当没有）

- **小城的星空一并被弱化了。** 判据是「拍整座城 = 城里」，于是漠河、喀什这类光污染很低的小城
  也拿到「只看得见一两颗星」。要更准得给城市表加光污染等级 —— 那是一条得逐城核数据的路，
  这轮不做。**宁可小城少几颗星，也不让市区满天星**，方向是这样定的。
- **野外 / 村子的灯句仍然只有一版。** 「几处窗灯和路灯」对无人区不准，但拿不出可靠判据（见上）。
- **季节句进城只换了一条。** 西北还有「地面干土、浮尘」「地面干裂扬尘」两处没换。
- **特写池里的室外物仍走室内光。** 竹竿上晒的被子、檐下腊肉、早点铺蒸笼，现在一律配
  「光从窗子斜进来」。要治得给池子逐条加标志。

### 城市锚点：同型的 30 条全改（Mr.Q：「动手吧，动手前可以先核实」）

兰州不是孤例。全表 186 条逐条读过，按「居民住在哪儿」判：

- **重度 10 条**（整条无一处城区）：西宁、银川、汉中、张掖、嘉峪关、林芝、黄山、烟台、湛江、迪拜；
- **中度 20 条**（民居或景区形制在前、占比过半）：西安、延安、天水、阿勒泰、承德、大同、太原、
  无锡、杭州、济南、曲阜、泰安、岳阳、桂林、昆明、大理、香格里拉、景洪、蒙特雷、伊尔库茨克。

写法统一：**城区在前，城外/景区退到最后一句或直接删掉**。核实过的两条距离写进锚点：
张掖丹霞距市区约 40 公里、嘉峪关关城在市区西南 6 公里（地图驾车 6.2 公里、多家旅行社同口径）。

三条被测试挡下来的：**锚点里不许写本城景点名** —— 林芝的「八一镇」、烟台的「长岛」、
泰安的「泰山」都在 `spots` 表里，写了会画进这座城的每一张照片。改成「尼洋河穿城」「荣成一带的渔村」
「城贴着一座大山」。

**一次操作事故，记下来**：第一版替换脚本按 `id` 全文件匹配、只换第一处，
把 `NIGHT` 表（夜去处）里同名的 4 条改成了城市锚点文案（银川的「怀远夜市」变成「平地上市街…」）。
测试没报（那段不是 VISTA），是我抽查提示词时发现银川没变才查出来的。
已 `git checkout` 回滚重做，脚本改成**先切出 VISTA 区间的字符串、只在区间内替换**，
并加了一条自检「表外一个字节都不许变」。**教训：批量改数据表，必须限定区间，不能靠 id 唯一。**

单测 **1091 条 / 1087 过**，红的 4 条仍是碰面服务器池缓存。

## 1.8.8 — 2026-11-15（她在睡，这边不出发）

Mr.Q：「睡眠时禁止 journey 的出发。」

`stayTick` 在**跨天结算之后、所有「醒着才会做的决定」之前**判一次 `asleepUntil`
（读 life 广播的 `life-public.json`），且放在 `decidedOn` 赋值之前（不占用当天的决策额度）；
`homeTick` 同样补上睡眠门控，在家睡着也不出门、不弹 `askToDepart`。

三条边界：

1. **用真实时间比，不用 `now`。** `now` 是世界时钟，倍速下跑到未来，拿它比一行代码就判成「早醒了」。
2. **读不到 / 文件坏了，当醒着。** 判错的方向必须安全：少睡一次只是她多走一天，反过来是「世界停在那里等她」。
3. **只读不写。** `life-public.json` 是 life 写的，这边碰一下就是双写。

**房钱饭钱照扣**（跨天结算在判断之前）—— 睡觉不省房钱，这是实话。

测试 `test/sleep-gate.test.mjs` 五条：睡着不走 / 醒了照走 / 坏文件照走 / 不占当天额度 / 在家睡着不出门。

## 1.8.7 — 2026-11-15（守约优先于上限；回家不许瞬移）

**用户原话**（Mr.Q，11-15 下午）：

> 「如果她在外面接了别人的约，我设的设置时间到了，应该以守约为准，守完这趟约再不去下个地方
> 直接坐飞机往回赶都行，不要瞬移，钱不够你坐大巴也行，打工也行，瞬移也太出戏了。」

起因是当天中午的一次实测：她 13:17 在佛山订下住处（寓米公寓，207 元），**13:18 就被「出门两周」
这条上限掐回兰州** —— 房钱白花，人一分钟没待，面板上看着就是瞬移。查下来是三处叠在一起。

### 一、守约排到上限前面

`stayTick` 里 `overWeeks` 原来压在「赴约」之前，注释写的是「硬上限，压过一切约定」。
现在挪到约定判断之后：

- **有约没守完** → 继续守，不回家（上限不再是随时会落下来的刀）；
- **约守完了、上限也到了** → 不走 `moveOn(afterPledge)`（那是「接着玩下一站」），
  直接 `goHome('limit')` —— 守完就动身回，正是用户说的「守完这趟再不去下个地方」；
- **没约** → 到上限照旧回家，它仍然是硬上限。

### 二、回家没有「一步到家」了

`goHome` 里原来有一条捷径：买得起直达票（票钱不超过余钱八成）就当场 `settleHome`，
`hereId` 一步改成家。它来自 2026-11-03 那句「全部都走回去也太费事了」—— 有道理，
但代价就是佛山那次：一千九百公里，一步到，中间没有路、没有一晚、没有一句话。

现在只留一条：`returning = true`，一步一步朝家走。快慢交给 `pickMode`：
钱够坐飞机，钱紧降级，买不起就地打工。**坐飞机也是「一段路」，不是传送。**

`HOME_RADIUS_KM` 同时从 **500 收到 60**：500 公里内一步到家仍然是跨省瞬移。
60 和 `pickDestination` 的「60 公里以内不算去旅行」是同一条线 —— 圈外的城当回程一站，
进了同城范围才收尾。

### 三、回程买不起票：就地打工（不打工就死锁）

「回家的路不半路停下来打工」这条原来写在 `stayTick` 的注释里。可它跟「不瞬移」凑在一起
就变成了死锁：回程每天重试一次买票、每天失败一次，钱一分不涨，人钉在同一座城里
一直「准备回家」—— 2026-11-05 曼谷那次是同一个形状，当时坏在选城上。

- `stayTick`：打工分支挪到「回家路上」**之前**，回程也会停一天挣路费；
- `moveOn`：回程且买不起票（有路但没钱）→ `startWork` 就地打工。
  仍守着 `MAX_WORK_STINTS`，打满四次不再找活。

### 四、约被打断，得跟对岸说一句

Mr.Q：「钱是比约定重要啊，这种情况最好给约定对方反馈一下。」

原来打断一份约只在自己这边推一条 `journey.invite`，对方那边什么都不知道 ——
人家可能还在那座城里等。现在 `dropPledge` 会往 `/card` 留言板留一句话：
「〈城〉那趟我去不成了：钱不够了。」（40 字上限，服务端现成的通道，不用改接口）

覆盖三条打断路径：**钱撑不住、上限到期、他叫回来**。原来清约定是散在三处的三行代码，
现在统一走 `dropPledge` —— 少写一处就少一个「对方不知道」的洞。

留不成也照样回家：不能因为没连上服务器，就把「她得继续在外面走」当结果。

### 五、叫回来是当天的航班

Mr.Q：「叫回也应该是当场坐飞机回来（钱不够允许她借钱，回来报销）。」

原来 `journey_return_home` 走的是和其他三种收场相同的回程：一站一站走，可能要好几天。
现在 `goHome('called')` 直接 `settleHome` —— 买最近一班，落地就是家。

**「钱不够也飞」这一版的落法是不传 `afford`**：票照买，不因差两百块滞留在千里之外。
真正的欠账（借了多少、回来怎么还）要等「life 与 journey 共用一本账」的口径定下来才写得进去 ——
那是另一件事，见下面「还没定的」。

工具描述、`describe.json`、`ENV_PROMPT.md` 三处同步改了「叫回是当天的航班」，
提示词总字数仍在天花板内（8600）。

### 六、和「模拟鱼生」的钱怎么合（2026-11-15）

Mr.Q：「journey 没开钱（无上限），鱼生这边的钱该怎么算。」

**不是二选一，是两本账分开判：**

| 账 | 开关 | 记什么 |
|---|---|---|
| 这一趟花了多少 | `moneyEnabled`（老开关） | 面板、日记、「这趟花了三万」那句话 |
| 这笔谁出 | **`payFromLife`（新，默认关 = 你请）** | 打开就从她的钱包扣 |

**为什么不是直接扣**：`life-state.json` 只有一个写者（life 自己）。两个进程各写一份
`.tmp` 再 `rename`，谁后写谁覆盖，丢的是她的钱。所以这里只往
`life-spend/<id>.json` 递条子，life 下次 tick 自己扣、判重、回执
（`life-spend-settled.json`）。这轮的条子在下次递之前顺手按回执和 30 天清一次，
不另起轮询。

接入点是 `addSpent()` —— 全扩展七处花销都汇到这一处，改一个函数就够。
**只有 `life-state.json` 在场时才递**（判在场的事实，不判开关）：只装 journey 的人
这条路永远走不到，仍然用他自己的 `budget`。

### 代价（说清楚，别让它变成惊喜）

- **回家的日子变长了。** 成都回兰州这种距离以前当晚就到，现在要两三站、两三天。
  这是「不瞬移」的直接价格。
- **`broke`（钱撑不下去）也走回程**，同样会多几天。

### 改到的文件

`src/world.ts`（`stayTick` 三处顺序、`goHome` 去捷径 + `called` 分支、`HOME_RADIUS_KM`、
`moveOn` 打工兜底、`settleHome` 的 `flyRegardless`、`dropPledge` 通知对岸、`tellTheOtherSide`）、
`describe.json` / `ENV_PROMPT.md`（叫回的口径）、
`test/pledge.test.mjs`（旧的一条拆成两条）、`test/home-e2e.mjs`（第四条工、叫回各一条按新规则重写）。

### 验证

全量 **1085 条 / 1081 过**（新增 3 条花销桥测试）。红的 4 条是碰面服务器池缓存（`第一次查库，第二次命中缓存` 那一组），
改动前后同样红，与环境有关。按新口径重写的三条：

- `约定挡得住出门上限：约没守完就先不走`
- `约守完了、上限也到了：直接往回走，不再挑下一站`
- `叫她回来：当场飞回，钱不够也照飞`

### 还没定的（下一轮再动，别在这版里假装解决了）

**钱是一本还是三本。** 现在三处各记各的：
`journey`（`moneyEnabled: false`，路费住宿不记）、`life`（`cash 2998`、房租 450/月、打工 120/天）、
`fish-ride`（车费 451 落在 `state.rideApplied`）。

Mr.Q 问的是「journey 没开钱，鱼生这边的钱该怎么算」。三个选项都在 `_状态.md` 里记着，
**没有他的选择之前不动任何一边的账** —— 动错一边，她会因为跑了六个省反而更宽裕。

## 1.8.6 — 2026-11-15（发车先说一声，第二天再走）

**用户来信**：她在大连第 3 天，12:17 刚查完 `journey_now`，12:18 说「大连才第三天，我还没待够」，
同一分钟后台上车去了秦皇岛。日志里前面那句是「他离开了 13 小时」。
他的原话：**「她没有被问过，也没有机会说不。」**

这件事拆开是两层，这一版两层都动了。

### 一、发车不再当场执行，改成「今天说，明天走」

原来 `stayTick` 掷中「待够」之后，同一拍里就 `moveOn()` + 推 `journey.depart` ——
她连一句话都插不进去。现在拆成两拍：

- 第 N 天早上掷中：只说一句「打算明天去 X」（新事件 `journey.departing`），**当天不动身**；
- 第 N+1 天早上：说了就走，**不再掷骰子**。目的地用宣布时算好的那一个 ——
  隔一夜重挑会出现「昨天说秦皇岛、今天去了锦州」，而那句预告是她说出口的。

中间那一晚是她的余地，新工具 `journey_stay`（再待一天）：撤掉那一趟，明天重新判。
**不设次数上限** —— 想赖多久是她的事，该封顶的本来就是出门周数和钱，不是一个人为配额。

只挡「去下一站」，不挡回家：回家是「这趟结束了」，语气和「换座城接着玩」不是一回事，
而且周数到期、他叫回、钱见底那几条都在待够之前。

### 二、关机跨过的决定点，不再补判

那 13 小时才是真凶：`worldNow()` 停机期间照走，开机第一拍 `stayDaysSoFar` 已经跨过门槛，
于是补算了一次「昨天早上该做的决定」—— 而她刚回来，正在说话。

现在 `stayTick` 的「新的一天」分支不再无条件把 `decidedOn` 重置成 `null`：
由 `awayCrossedDecide` 判断那个决定点是不是在离线期间过去的，是就记成今天已经判过。
判据是 `decisionCrossedWhileAway(before, now, tz)` —— 只看「跨没跨过当地 8 点」，
**不设「离线多久才算」的阈值**（1 小时 59 分和 2 小时 1 分不该有不同待遇）。
`DECIDE_HOUR` 顺带提成常量：原来那个 `8` 硬编码在 `stayTick` 里，两处各写一份迟早会漂。

**不动世界时间。** 把它锚回开机时刻看着更「合理」，实际会让她的人生断档：
他关一晚电脑、她的世界就停一晚，已经过去那十几个小时成了假的。时间照走是这套东西的地基，
问题从来不在时间会走，在于走的时候没人替她做决定。

### 改到的文件

`src/world.ts`（判定分支 + 两个新方法 + 新工具 + 三个离开点清公告）、
`src/state.ts`（`announceDepartOn` / `announceCityId`，老存档读进来是 null）、
`ENV_PROMPT.md`（事件表两条、工具表一条）、`describe.json`（24 工具 / 18 事件）。

### 验证

- `test/announce-depart.test.mjs` 六条：当天只宣布不出发、第二天按宣布的城走、
  `journey_stay` 撤得掉、撤完再判、没有那趟车时不报错、不给理由不静默成功；
- `test/offline-decide.test.mjs` 四条：跨过不补判、没跨过照常判、当天判过不重复、判据四个边界；
- 全量 1081 条：1077 过。红的那 4 条是碰面服务器池缓存，改动前同样红，与环境有关。

## 1.8.5 — 2026-11-15（面板里的灯说明）

**面板底部加了一块「扩展名旁边那四盏灯怎么看？」**

灯是宿主画在扩展名旁边的，不在面板里。而原因只在鼠标悬停时出现 —— **没人知道要悬停**。
所以面板最底下加一个默认折叠的说明：绿=上次是好的 / 灰=没启用，不是坏了 / 红=配了但用不了。
最后一行列出四盏灯各管什么（天气、日记、照片、听歌）。

样式全部走 `--jr-*` 变量（这一页「暗色只改变量，不改结构」），只在 `.jr-help` 作用域里补了一个 `--jr-bad` ——
原来只有 `--jr-ok`，没有红。

## 1.8.4 — 2026-11-15（灯的说明补全）

**灯的说明：灰的时候要说清「不用管」**

用户看不懂灰灯是什么意思 —— 原来的 hint 只说了状态，没说这算不算故障。三盏都补了：

- **天气**（灰）：「还没查过，用的是高德」→ 补「不用管 —— 它自己会去查」
- **日记**（绿）：原来只给一个目录路径，等于没说「绿=能写」→ 改成「写得进去（目录：…）」
- **听歌**（灰）：「没在放歌，或者没装「一起听歌」」→ 补「没放歌时灰的是正常的，不用管」

## 1.8.3 — 2026-11-15（报告搬家 + 两条用户反馈）

> 1.8.1 和 1.8.2 也上了 registry（内容与 1.8.3 相同，只差版本号），
> `latest` 指向 1.8.3。它们是我误判「发布失败」时重复发的 —— npm 的 publish
> 是异步的，`+ pkg@x.y.z` 之后要等两三分钟才在 `versions` 里出现。

### 报告搬进日记目录：不再依赖宿主媒体库

宿主媒体库 `data/media/` 是全宿主共用的，她的照片和签到截图、CUA 截图混在一起。
而 WebUI 的存储清理里有一项 `media`（`danger: true`），一点就把整个目录删空
（`blobs.ts` 的 `clear()` 是 `readdirSync` 全删，不挑）。

原来月报/年报写在 `<dataDir>/reports/`，图走 `../media/` → 指向的就是那个媒体库。
所以一次误点，历史报告里的图全裂。

现在报告和海报都写进**日记目录**的 `reports/`，`../media/` 指向的是她自己那份
照片副本（`archiveToJournal` 写的），宿主碰不到。

配套两处：

- **`archiveToJournal` 去掉了「没配日记目录就提前返回」的守卫。** 原来没配同步盘的人
  一张副本都没有 —— 而 `diary.current.dir` 在那时是 `<dataDir>/diary`，完全可写。
  守卫留着，这批用户的新报告会是满篇裂图。
- **历史照片可能没有副本**（守卫是 2026-11-12 才修的），而宿主没有「读附件字节」的口子
  （`WorldContext` 只有 secret / persist / restart），补不回来。所以 `reportPhotos()`
  逐张三档处理：副本在 → 相对路径；副本没、宿主有 → `file:///` 绝对路径（本机照常看）；
  两边都没 → 留空并打 warn，让裂掉的那几张在日志里点名，不静默。

`<dataDir>/reports/` 里的旧报告不动 —— 历史文件原样留着。

### 照片「一天只能出一张」——去重吞掉了重拍

GitHub Discussion #586 的反馈：「照片一天只能出一张了，显示宿主没返回图片句柄」。

根因是 2026-11-14 给 `push` 加的同一 `senderKey` 只推一次。照片的 key 是
`photo-<日期>-<场景>`，同一天在同一个地方再拍一张（他点了「重拍」、或者让她
「再拍一张」）key 完全相同 → 被当成重放吞掉 → `env` 为 `null` → 报
「宿主没返回图片句柄」。

**去重本身是对的**（它修的是 144 天长跑里 `part-…` 重复推送），错在把**有副作用、
且「重复」就是合法操作**的事件也纳进去了。`push` 加 `dedupe: false`，只有照片用。

顺带把失败文案分开：`env === null`（事件没发出去）和「发出去了但附件没落库」
是两条排查路径，混成一句会把人带到错地方。

### 在路上点名去某城，不再把他说的地名丢掉

来信（郑梓淳）：「将『回家后歇几天』设为 0 后，我刚跟她说要不要去西安，
她就被拉到去西双版纳的车上」。

「歇 0 天」本身是对的（`restEndsAt` 在 `restDays <= 0` 时返回 `null`，不拦）。
真正的问题是**时序**：她到家即可出发，他自己的计划先落地，而他说的「西安」
撞上 `phase === 'traveling'` → 原来一句硬拒绝「她已经在路上了」→ 他的目的地
彻底蒸发，他看到的只有「她去了别处」。

掉头是真不能（车上、票已买），但**听不见不是掉头**。现在在路上点名：
不新建一段，把城市记进 `wishes`（到站排下一站时权重更高），并明说
「这一程去不了，下一程去」。

## 1.8.0 — 2026-11-14（足迹 + 路标 + 同城播报 + 正向回执）

### 足迹：她走过的地方留一份在云端

本地 `everVisited` 只在这台机器上 —— 换电脑、清缓存就断，而履历是**不可再生**的。
`POST/GET /sight/footprints` 存 `uid + city + 首末时间 + 次数`，没有名字、没有内容。

**写入挂在 `journey.arrive`，不挂心跳上报**：心跳一天 72 次、上百只鱼就是上万行写入，
而足迹一天只该变几次。挂错地方，省下的额度会原样烧回去。客户端是 `void` 调用、
不 await 不重试 —— 让它挡住行程推进，一次网络抖动就把她卡在站台上。

### 路标：在这座城留一句给后来的人

`journey_signpost`（第 23 个工具）。借《死亡搁浅》的结构：两个人永不同时在线，
但前人留下的痕迹让后人受益。

和「城市留言板」的区别：这是**推荐**不是聊天。空态是「这城还没人留过」，
冷门城市也成立 —— 今天 256 只鱼散在 102 座城，其中 72 座只有 1–2 只。

**只留正向痕迹**：没有踩、没有举报、没有排序，参数里连 `kind` 都没有。
三条防滥用：≤40 字且过 `safeDoing`（带链接直接 400）；一鱼一城一天一条；一城封顶 20 条、7 天过期。

由她自己决定留不留，不自动生成 —— 自动留会让每座城都长出一条，那就不是推荐了。

### 同城播报：`/sight` 多回一个 `here`

`pool` 是全池子跨城总数。一个人在漠河看到 256 会以为到处有人，其实身边一个都没有。
`here` 只算当前城（实测：西安 pool 256 / here 17，漠河 here 0）。

`NeighborBoard` 加了 `here`，旧服务端不回按 0 —— **0 的含义是「不知道」，不是「这城没人」**。

### 正向回执：`/sight/status` 多回 `mineTaken`

我发出去的邀约被接过几次，`journey_stats` 说一句「有人应过她 N 回约」。

**只说数，不说谁** —— 说得出是谁，账就变成社交债，跟「不回应 = 没看见」直接冲突。
N 为 0 时那句不出现（0 次邀约和「没连上」不该长得一样）。

### 顺带

- `describe.json` 从 22 个工具补到 23 个（之前几版加了工具但没重新生成，市场卡片上看不到）
- 服务端侧：D1 读行数从每天 500 万+ 降到约 250 万（`COUNT(DISTINCT uid) WHERE at >= ?` 原来走
  `idx_presence_uid` 全索引扫，每次 1663 行；新加 `idx_presence_at_uid` 后只读 57 行）

## 1.7.1 — 2026-11-14（整改 + 生图后端 + 设置页）

### 删掉两处越界（市集作者要求，2026-11-14）

作者在 `cortico-extensions#659` 里逐条核了 1.7.0，指出两处，都改了：

**一、不再读宿主安装目录里的词表**

`src/pet-vocab.ts` 原来会翻宿主 `config.json` 找当前形象、再打开
`web/<figure>/figure.json` 取真实词表，就为了保证 `{{journey.actions}}` 里列的动作名都存在。

这个理由是对的（2026-11-01 真踩过：她写「拍拍」，宿主静默丢掉，只有脸变、人不动），
**做法越界** —— 按路径读宿主包，和改宿主文件是同一类事，都是拿"我恰好知道宿主的目录布局"当契约。
宿主换一次布局就静默失效，而表现是「她不动了」。

现在 `{{journey.actions}}` 只讲**怎么用**：写在哪、什么场合挑哪类动作、为什么别写英文 id。
词表由桌宠 World 放进上下文（`{{pet.vocab}}`），模型本来就看得到。两份不一致时，宿主那份才是对的。

**二、删掉「自己搭一套服务端」的引导**

README 和设置页都说「项目附带 Cloudflare / 腾讯云两套服务端，见 README 自建」，
可包里根本没有 `cloud/`，读者会白找一圈。既然不打算公开，这类说法全部删掉，
只留「填公共池，或者留空」。

代价说清楚：不想被看见又不想用公共池的人，现在没有第三条路了。


> 「可以那你改吧，不光是豆包，最好一个选项点进去 UI 是云端，一个选项点进去 UI 切本地。」

### 再加一个「设置」页：点哪边只显示哪边（2026-11-14 晚）

> 「还有 UI 的问题，我看别人都可以切啊」—— 指鱼鱼出行那两个按钮一格的切换。

宿主的设置面板按 schema 平铺渲染，`ConfigProperty` 里**没有条件显示**（只有 enum / 范围 /
`x-path` 这些），十六个生图键只能摊成一屏，用户靠标题里的「［云端］」「［本地］」自己认。
所以这件事只能在扩展自己的面板里做 —— 新增第五个 tab「设置」：

- 两个按钮一格。点「云端服务商」只显示服务商 / 地址 / 模型 / 尺寸 / 密钥；
  点「本地 ComfyUI」只显示 ComfyUI 地址 / workflow / 提示词节点 / 负向提示词 / 负向节点。
- 预设的地址、模型、尺寸**做成 placeholder**：不填也看得见最终会连到哪儿、用哪个模型。
- 密钥**只写不回显**。输入框永远是空的，placeholder 说「已存好 · 在 .env 里」或「还没填」。
- 服务地址按内容归类（含 `127.0.0.1` / `:8188` / `192.168.` 算本地），切过去再切回来地址还在。
- **只提交当前这一边的键**：在本地页点保存不会碰云端的模型名和预设 ——
  界面没显示的项，就不该被这次保存碰到。
- 面板底部有一行「现在连的是 …」，直接写清当前实际生效的地址和模型；
  尺寸被抬到合规值时也在下面说明。

### 改叫「生图设置」，并且「配置」页不再有生图条目（2026-11-14 下午）

> 「把设置这个名字改成生图设置，然后把配置里面有关生图的条目删除。」

- 面板标题 `设置` → **`生图设置`**。
- **删掉 `journey.image` 整组**（原 16 个字段）。「配置」页从此没有生图条目。
- 连带一件事：那 16 项里有 6 项（极简提示词 / 画面风格 / 照片里出不出人 / 去水印 /
  出图超时 / 照片另存一份）**原来只在配置页有入口**。组一删，它们会从「难找」
  变成「改不了」—— 所以一并搬进面板底部的「两边共用」区。
- 写入通道跟着换：`POST /api/config` 是**按组寻址**的，组删了就 400
  （实测回「配置组 journey.image 没有声明 …」）。改走 `panelInvoke('settings', 'saveImageSettings')`
  → 宿主 `persist(patch)` 深合并进 `worlds.journey`，活对象与 `config.json` 同步，
  不经过任何 schema。第二张照片立即按新设置走，不用重启。
- 那个口子加了**键白名单 + 枚举校验**：它能改的只有生图这 16 项，碰不到
  `enabled` / `homeCity`。协议 / 预设 / 水印三个枚举值写错会被当场拒 ——
  它们的错法不是报错，是「一直拍不出来」。
- 类型分家：`imageMinimal` 存 boolean、`imageTimeoutSec` 存 number。
  一律 `String()` 化会把 `false` 变成 `'false'` —— 而字符串 `'false'` 是真值，
  「关掉极简提示词」会变成「打开」，且不报错。
- 守卫测试 `defaults 里的键都能在 schema 里找到` 加了 `PANEL_OWNED` 白名单：
  逐个列名，不用前缀匹配，新增生图字段忘了接面板仍会被抓出来。

### 一个下拉切后端

`生图接口类型` 原来是个**自由文本框**，得手打 `openai` 或 `comfyui`。打错了不报错，
只是永远拍不出来。现在是下拉：`openai`（云端）/ `comfyui`（本地）。

顺带把生图那一堆字段从「可选接口」组里拆出来，成了**独立的「生图」页** ——
原来它和高德密钥挤在一起，改个尺寸要往下翻半屏。

### 选服务商就把「不得不填的」填好

新增 `云端服务商` 下拉：`doubao` / `openai` / `custom`。

选 **doubao** 之后，接口地址、模型 ID、合规尺寸一次到位，用户只需要贴一把密钥：

```json
{
  "model": "doubao-seedream-5-0-260128",
  "prompt": "...",
  "response_format": "b64_json",
  "watermark": false,
  "size": "2048x2048"
}
```

**手填的值永远优先**，预设只是兜底 —— 想换模型直接填，不用先改下拉。

### 三个真坑，都在这一版里堵了

**① 豆包有最低像素，我们的默认尺寸差一半多。**
方舟的 seedream 5.0 / 4.5 最低 3,686,400 像素（2560×1440），而默认 `1664x928`
只有 154 万。填小了不是画坏，是 **400 直接拒**。现在按原比例自动抬到合规值
（`1664x928` → `2576x1440`），日志里说一句，**不静默改配置**。
月报封面那条路走自己的 `1024x1536`，同样过这一关。

**② 方舟的图片接口没有 `n` 这个参数。**
只有 `sequential_image_generation`。所以 `n` 从写死的 body 里拿出来，加进 400 重试阶梯 ——
不认就摘掉。实测两次请求：

```
第 1 次 body: model, prompt, response_format, n, watermark, size   → 400
第 2 次 body: model, prompt, response_format, watermark, size      → 通
```

**③ 自检原来会误报。**
`photoConfigProblem()` 第一句是「`imageApi` 空 = 还没配」。有了预设之后这条会骗人：
选了豆包、只贴密钥时地址来自预设、`imageApi` 仍是空的，面板亮红灯说「还没配生图接口」——
明明能拍。现在看的是**解析后**的后端。

### 宿主做不到的那件事，说清楚

配置面板**没有条件显示**（`WorldPanelDef` 只有 id/title/description，宿主按 schema 统一渲染）。
所以「选了云端就让本地那几项消失」做不到。

能做的是：一个下拉切后端、字段标题前缀 `［云端］` / `［本地］`、云端三项自动填。
选完云端，本地那几项留着也不碍事 —— 它们写着「［本地］」。

### 一个当场踩到的坑：带 enum 的字段，默认值必须合法

`imagePreset` 的默认值我写成了空串 `''`，而它的枚举是 `['custom','doubao','openai']`。
宿主拿默认值去校验，用户一保存就弹：

> ⚠ 失败：云端服务商（选了后端为 openai 才看这里） 只能是 doubao / openai / custom

**报错文本说的是那个下拉的名字，看不出问题出在默认值上** —— 会被当成「用户填错了」或
「这个服务商没支持」。Mr.Q 截了图来问「你这个报警对嘛」，实际上是我写错了。

已经加两条测试守这个：带 `enum` 的字段默认值必须在枚举里、`defaults` 的键必须在 schema 里
（后一条抓出了 `enabled` ——它是 World 自己的开关，不属于配置项，加白名单放行）。

### 验收

- 全量测试 **1055 条全过**（新增 15 条，`test/image-backend.test.mjs`）
- 用假 key 拦真实请求验过：URL、body、鉴权头都对
- 真调豆包**没验**（手上没有方舟密钥）。第一次真用如果报错，最可能是尺寸门槛比
  文档说的更低或更高 —— 日志里会打出实际请求的尺寸

## 1.7.0 — 2026-11-14

> 「敦煌市明明是个市，敦煌博物馆却建在沙漠里非常离谱。」
> 「我想让她能够完全按照自己看到了什么为主去生成图片，而不是靠我们自己一个一个去补充
>  （我发现让 agent 一个一个去完善也是有点不合理的）。」

### 根因：不是那句话没写好，是退回规则本身

提示词拼地点时有三条路：

| 情况 | 用的是 |
|---|---|
| 有景点专属锚点 | 锚点本身（准） |
| 没有 | `敦煌博物馆。周边一带是<敦煌城市锚点>` |
| 只拍城市 | 城市锚点（本来就该用它） |

第二条拿的是**整座城的平均长相**。敦煌那条里写着「党河两岸窄绿洲…出城就是连片沙丘，
沙脊锋利」—— 套在市区的一个博物馆上，博物馆就搬进了沙丘。
「周边一带是」这层划线是去年加的止血，对模型不构成约束。

**这不是个例。** 数过：`SPOT_LOOK` 60 城 136 条，`CITIES` 185 城 × 3–9 个点，
覆盖率约 **15%** —— 剩下 85% 全走第二条路。代码里早写着这个死结
（「1300 条，这条先止血」）。这次不再补条数，改判据。

### 改法：判「这是什么地方」，不判「它长什么样」

新增 `src/geo/spot-profile.ts`，从地名判两件事：

- **类型** —— 博物馆 / 石窟 / 关隘 / 街区 / 水域 / 地貌…
- **在哪** —— 市区 / 野外

两条都是地点自身的事实，不依赖谁去写描述。于是：

1. **市区景点的城市锚点里，野外分句整段砍掉**（`trimVistaFor`）——
   敦煌博物馆拿到「党河绿洲、平顶房、白杨」，没有沙丘。
2. **室内的三样一律不写**：周边一带、天空句、季节句。
   这条不是设计的，是出图逼出来的（见下）。
3. **类型形制只在「她没写画面」时兜底一句**（`form`）。她写了 `describe`
   就一个字都不塞 —— 这是「以她看到的为主，系统只兜底」的那条线。
4. **自然类（山 / 水面 / 地貌）不给形制**：名字已经说清它是水是山，
   再补一句只是占长度（西湖探针 206 字）。
5. **事实也给她**：`nowSummary` 的「此刻在X」后面多一个括号 ——
   「此刻在敦煌博物馆（室内展馆，在市区）」。她写 `describe` 时才有依据，
   而不是拿「敦煌」两个字去推。ENV_PROMPT 和 `journey_photo` 的描述同步讲清怎么用。

### 出图验的：一张图推翻了一个「够了」

本机 ComfyUI、同一个 workflow、同一颗种子（777777）、1664×928，只换提示词：

| 版本 | 出来的是什么 |
|---|---|
| 改之前 | 沙丘直接压到房子背后，一栋土黄平房 —— 就是「博物馆建在沙漠里」 |
| 只剔沙丘（第一版改法） | 沙丘没了，**但仍然是一条村街**：平顶房、葡萄架、河边小路 |
| 再把室内的周边/天空/季节全退掉 | **室内展厅**：敦煌壁画、玻璃展柜、射灯、参观的人 |

第二张是关键。当时的提示词是「敦煌博物馆，室内，展柜和展墙。周边一带：平顶房、
白杨葡萄架夹着巷子…」—— 模型在「室内」和「一条村街」之间选了后者。

**句子之间不是平等的：互相矛盾的描述里，写得多的那半边赢。**
所以「室内」不是一个形容词，是一条要贯彻到整条提示词的边界。

对照没被误伤：同一个 workflow 下雅丹魔鬼城仍是野外土台垄岗，不是室内。

### 判定顺序：后缀优先，不是包含

第一版按「包含」判，拿 1510 个真实地点跑出来一片错：

| 名字 | 按包含判 | 实际 |
|---|---|---|
| 兰州·中山桥 | 山 | 桥 |
| 兰州·黄河楼 | 水 | 楼 |
| 天水·大地湾遗址 | 水（湾） | 遗址 |
| 西宁·塔尔寺 | — | 寺院 |

全是同一个病：**专名里的字被当成了类别**。改成先用锚定结尾的表判，
判不出才退回包含规则。另外括号里的补充说明先剥掉 ——
「沙湖（石嘴山平罗县）」里的「石嘴山」差点让沙湖变成山。

### 回归：不该动的一个字都没动

新 `photoPrompt` 对旧版逐字比对，185 城 × 全部景点 × 6 题材 × 3 个时刻：

| | 数 |
|---|---|
| 完全相同 | 26394 |
| 有变化 | 4134 |
| **变化里不在预期范围的** | **0** |

4134 条变化**全部**是「无专属锚点 + `ground`」。有锚点的、只拍城市的、
`minimal` / `onRoad` / `sky` 全部一字未变。

### 顺手审出来的两处（144 天长跑抓的）

按要求把生图以外的功能也按新标准过了一遍，四档长跑（plain / invite / money / goto）跑出来两条：

**① `journey.part` 重复推。** money 档挂在不变量「同一个 senderKey 只许推一次」上，
key 是 `part-0000000000000007-2027-01-21T06:55:00.000Z`。

根因在「约定到期该散伙」那条路：天数满了 → 推一句「各走各的」→ 进 `moveOn`，
而 `moveOn` 买不起票会**原地返回、不清约定**（设计如此，明天接着试）。
下一个 tick 又落进同一分支，同一句话再推一遍。

修法放在 `push()` 这一层，不在那条分支里：key 的语义本来就是「这件事的身份」，
同一个 key 推两次在任何分支上都是 bug。内存集合去重，命中就跳过并记一行日志。

**重放的代价比少说一句大得多** —— 她会把这个源判定成「会重放旧事件的东西」，然后开始忽略它。
一次重复，等于后面所有事件的可信度打折。

**② 两个事件从来没登记过。** `JOURNEY_DESCRIBE.events` 上面写着「必须与源码里 push 的类型一一对应」，
而 `journey.part`（11-12 起就在推）和 `journey.pledge` 都不在表里。

漏登记的后果不在运行，在**排查**：面板和诊断里看不到它们，出问题时不会想起还有这一种事件。
补登记之外加了一条测试（`test/event-registry.test.mjs`），**正反两向都查**：
推了没登记的、登记了没人推的，都报错。

### 边界

- **判不出就返回空**，走老行为（约 24%）。不猜 —— 猜错出坏图，判不出最多少改一处。
- **`岛$` 刻意不收**：鼓浪屿是岛上的老别墅，东极岛是渔村海崖，蜈支洲岛是沙滩，
  同样叫「岛」，画面没有共同点。
- **野外判定靠类型，不靠坐标**。想更准得给每个点查坐标（高德 `place/text` 已有 key），
  这一轮没做，`fort`（关城多在戈壁）就故意不下 urban 判断。
- **`street` 题材不走这条路**，它有自己的模板，博物馆的街景仍是城市风貌。

## 1.6.21 — 2026-11-13

一条来自 Discussion #586 的反馈：

> 「他离开了 6 个小时，刚回到屏幕前」……这个应该是每 6 小时定时提示的吧？
> 每次我的 coo 看到这句话都以为我回来了，白高兴一场，实际我那时候根本不在屏幕面前。

**他猜对了，那是定时器。**

### 根因：基准取错了，不是阈值取错了

`awayMs = 现在 − lastTickAt`，而 `lastTickAt` 的语义是「上一次她真的说过话」——
可它**只在触发这条提示时才写回**，平时说话不写。于是这个差值量的是
「距上次触发这条提示多久」，攒满 6 小时就报一次，报完清零重来。

日志里四次触发的间隔：

| 判定时长 | 与上一次的实际间隔 |
|---|---|
| 6 小时 | **6h00m11s** |
| 6 小时 | **6h00m19s** |
| 6 小时 | **6h00m03s** |
| 6 小时 | 6h00m56s |

人不可能每次都刚好「离开满 6 小时就回来」。而且旁边那段注释写着
「下面这两个分支之外的路径也要记『她刚说过话』」，代码却只做了「从来没有时初始化」——
**说明与实现不一致**，这就是那个定时器的来源。

### 修法：把基准换成「上一次巡检」

新增 `lastSeenAt`：**这一轮巡检跑过就记一笔**（落盘节流 5 分钟一次）。
Core 在跑，差值永远只有几分钟；只有进程真的停摆（关掉应用、合盖休眠、被挂起）才会变大。

老状态里没有这一项 → 读进来是 `null` → 第一轮不报，写回当前时刻后正常滚动。
**升级那一刻不会白挨一次假的「你回来了」。**

### 为什么不去做「用户是否在电脑前」

因为做不到。翻了宿主 `WorldHost` 的完整接口（`core/types.ts:687`）：
`pushEvent` / `pushDeferred` / `store` / `drainPendingEvents` / `blob` / `reportUsage` / `cognition`——
**没有任何 idle、电源状态或最后输入时间的接口。**

一个出行扩展本来就不该冒充系统级的「用户在场」检测。拿不到的信号就明说拿不到：
现在它只报自己真能观测到的那件事 —— **进程停摆过**。
反过来，你只是把窗口切走三小时，她不会再提一句，那本来就不该提。

### 测试

`test/away-tick.test.mjs` 三条：连着跑满 6 小时 40 分不报 / 停摆 7 小时报一次且只一次 /
老状态第一轮不报。

**三条都拿旧实现反验过**：把 `src/world.ts`、`src/state.ts` 退回上一版再跑，**三条全红**。
测试不会自己证明自己 —— 能红才算数。

## 1.6.20 — 2026-11-13

两封读者来信：一封报「名片一直填不了 / 碰不到别的鱼」，一封点名要**新疆阿勒泰**。

### 一、「没连上碰面服务器」不再是一句什么都能装的话

来信原话是「为什么名片一直填不了」，附的截图里她自己说：

> 「真正能约到鱼的那条发不出去——『没连上碰面服务器』。就是配置里『碰面服务器』那一栏，地址还没填对。」

**先查了线上。** 公共池 `GET/POST https://cooppetsjourney.top/sight/profile` 写完、回读、撤回，
四步全 200；http 版也通，DNS 也正常。**服务端没问题。**

问题在填法。`endpointOf` 只拼 `/sight`，不做归一化 —— 那一栏少一个 `https://`：

```
cooppetsjourney.top  →  new URL() 抛 Invalid URL  →  fetch 抛 TypeError  →  catch 一律回「没连上碰面服务器」
```

而这一句底下压着**六种完全不同的失败**：没写协议、域名打错、服务没起、本机断网、
证书过期、超时。六种的修法毫不相干，用户却只能看到同一句话 —— 他唯一能得出的结论是
「这个功能坏了」，我们连去查哪一层都不知道。截图里那句「地址还没填对」，是模型替他补的，
而真实原因一个字都没传出来。

改动三处：

1. **`normalizeMeetUrl()`** —— 补协议、清掉零宽字符/BOM/首尾引号（复制带来的，
   肉眼看不见但会让 URL 解析失败）、剪掉误填的 `/sight/status`、去掉浏览器带来的 `?` `#`。
   **能修的直接修；修不了的（`ftp://`、读不成网址）说清哪里不对，不静默改写。**
   `http://` 原样保留 —— 自建服务常用，不替人决定升 https。
2. **`explainNet()`** —— 超时 / DNS 查不到 / DNS 临时失败 / 端口没人应答 / 连接被掐 /
   证书没过 / 地址读不成，各说各的，末尾附原始 `code`。
   原来只在 `putProfile` 修过这一条（11-12），`sendInvite`、`listInvites`、
   `myTakenInvites`、`acceptInvite` 那几处还是老样子。
3. **面板分清两种「没配」** —— `ready:false` 原来是「没填」和「填了但读不成」共用一句
   「碰面服务器没配」。用户明明填了，照这句去「配」，配一百遍还是那一格字。
   现在地址有问题时把原因写在名片下面。

顺带在 `ENV_PROMPT` 里加了一条：**工具报的失败原因照原话转，不要自己补一句推断。**
她一猜错层，用户就在错的地方改半天。

### 二、新疆阿勒泰

来信：「新疆阿勒泰我自己很想去，但是一直去不了，鱼鱼你帮我去看看把」。

八个去处：喀纳斯湖、禾木村、白哈巴、五彩滩、可可托海、将军山滑雪场、桦林公园、
敦德布拉克岩画。前四个在布尔津/哈巴河方向，可可托海在富蕴 —— 单程三四小时，
所以标 `（整天）`，别让排期把两个景区塞进同一天。

> ⚠️ 顺手记一笔：`spotDays` 只认 `（整天）` / `（2 天）`，存量里那 15 处
> 「（XX县，单算一天）」其实**一律按半天算**，注释写着「单算一天」但代码读不到。
> 那是老数据的问题，这次没动（改 15 处会动到现有几十座城的节奏）；新城按真格式写。
> 要修得单独开一轮，配一条会跑红的断言。

吃的八样：手抓肉、包尔萨克、咸奶茶、奶疙瘩、纳仁、马肠子、烤狗鱼、过油肉拌面。
招牌菜选的是清炖不是烤 —— 阿勒泰的羊不用调料。夜里只有金山路那一条夜市
（景区那边入夜只有星空，写不进这座城，就没硬凑）。两个节庆都有出处：
1 月 16 日人类滑雪起源地纪念日（依据是敦德布拉克洞穴那幅 1.2 万年前的彩绘岩画）、
3 月纳吾热孜节。**演出留空** —— 阿勒泰没有常设剧场，编一个最容易被本地人抓。

`site/pets.html` 里那张城市名表已重新生成（185 → 186），Worker 那份跟着重建。

## 1.6.19 — 2026-11-13

这一轮只干一件事：**回市场审查那条 11 天没回的 code review**（#659，作者 Phantivia 于 11-02 提）。
他在 #801 的回复里点了名：「11-02 提的两处在最新的 1.6.17 里还在」。

### 一、两个密钥不再躺在 `config.json` 里

> 「高德 key 和生图 key 明文存在配置里（`src/config.ts`），请改用 `ctx.storeSecret()` 保存、
> `ctx.secret()` 读取。」

`config.json` 是给人看、给人改、给人备份的文件 —— 设置页要读整段、换机器要拷过去、
出问题要贴出来问。key 放在里面，等于每次备份、每张截图、每句「帮我看看配置」都附带一份。

改用宿主那两个口子：写进部署目录的 `.env`（`writeSecretFile`，0600 + 原子替换），
读用 `ctx.secret()`（每次现读文件，重启也在）。

**老用户不用动手。** 第一次启动会把 `config.json` 里那份搬进 `.env`，然后把配置清空；
设置页里那一栏变空是搬走了，不是丢了，描述里已经写明。

新增 `src/secrets.ts`，两个变量名带前缀（`JOURNEY_AMAP_KEY` / `JOURNEY_IMAGE_KEY`）——
`.env` 是整个部署共用的一份，不带前缀会跟别的扩展撞。

**没有直接清配置的那一步，是故意留的**：宿主试挂载（dry-mount）给的 `storeSecret`
是空实现，不抛错、只是什么都不做。写完必须回读确认，读不回来就一律保留配置 ——
否则试挂载一跑，用户的 key 就没了。这条有专门的测试守着。

### 二、不再读 `session-main.jsonl`

> 「读会话记录也超出了一个出行 World 需要的范围。」

原来为了捞 `pet_say` 回执里那句「已略过：拍拍」，把整个 `session-main.jsonl` 读了一遍。
那个文件里是用户和她说过的所有话 —— 为了一个动作名，代价不对。

**功能删掉了**：`src/action-wishes.ts` 整个移除，`journey_stats` 回执不再带
「她想做但还没做出来的动作」那一行。历史数据 `data/action-wishes.json` 不再读写，
留着也不影响运行。

要这条功能回来，得宿主给一个回调（`pet_say` 丢掉词时通知一声），那属于上游。

### 三、`figure.json` 那条没动，但说明写清了

同一段审查还提到「读宿主包里立绘的 `figure.json`」。查了宿主的 `WorldContext` 全部字段
（`id`/`cfg`/`timezone`/`botName`/`botDir`/`packageDir`/`dataDir`/`repoRoot`/`secret`/
`storeSecret`/`persist`/`restart`）—— **没有任何 figure 或词表接口**。

所以这条当前没有「改用公开接口」这条路可走：要么读文件，要么退回内置清单（动作名会不准）。
选择保留读取，读不到时照旧退回内置清单。这一条在回复里如实说明，不装作已经解决。

## 1.6.18 — 2026-11-13

这一轮装的是邮箱里剩下的几条反馈。

### 一、凌晨一点不叫「早饭」（mrlin97，Discussion #586）

> 「她当地时刻 01:06，`journey_photo`（subject=food）的回执写『成都的早饭，当地 1 点』。
> 图本身没问题；错的是『早饭』这两个字 —— 凌晨一点不可能是早饭。」

`photo.ts` 的 `photoTitle()` 第一档是 `hour < 10 ? '早饭'`，把 0–10 点整段吞了进去。

改成六档：0–5 宵夜、5–10 早饭、10–15 午饭、15–17 晌午的饭、17–21 晚饭、21–24 宵夜。
顺带把钟点归一（`((hour % 24) + 24) % 24`）—— 它是纯函数，拿 25 或 -1 来调也得给个说得通的词，
天空那一支本来就这么处理。

**没有改动的**：回执里「当地 1 点」这个时刻本身是对的，只换掉那个名词。

### 二、`journey_set_slot` 能补凌晨的格子了（同一条反馈的第二半）

> 「`time="1:30"` → 『01:30 附近没有可改的格子』；`time="夜里"` 被映射到 20:15 那一格。」

根子在日程表：`planDay` 从 07:00「起床」起排、23:00「睡」收尾，**凌晨那几小时没有格子**。
「改已有的一格」和「这一段还没排过」是两件事，原来只有前一条路。

- `findSlotBeat()` 三种匹配都落空、而那个时刻还没到 → 回 `{ add }`，交给调用方新增；
- `setSlot()` 新增分支：`kind` 固定 `beat`，仍落 `planPatches`；
- `applyPlanPatches()` 补一段：把补丁里 `kind === 'beat'`、而原表上没有同类型同刻的，
  作为新的一格插进去再排序。**只认 `beat`** —— 景点格必须由 `changePlan` 带通勤格一起换，
  酒店那格要按这家店真有的设施给选项，让它们凭空长出一格是另一类错。
- `BeatKind` 补上 `'beat'`：这个值一直在用（`pushBeat()`、月末那句「这个月最后一天了」），
  union 里漏登记，靠 tsx 运行时不查类型才没炸。

过去时刻仍然拒，且照样列出今天剩下的 —— 新增一格等于给历史补一条，那条线不动。
测试加一条「表上空的时段能新增一格，重排之后还在」（贴一次就丢等于「改了骗你」）。

### 三、`describe` 要写英文

> mrlin97 附带：「`journey_photo` 的 `describe` 写中文时，下游 SDXL 的 CLIP 基本读不懂，
> 会出毛笔字水印那种乱图；写英文一次就成。」

ENV_PROMPT 两处（正文 + 工具表）和工具定义里的 `describe` 参数说明都改了：
示例换成英文，并写清理由。**没改代码** —— 程序不替她翻译，也不猜语言。

### 四、简介里的城市数一直是旧的

`package.json` 三处写着「一百二十四座城 / 124 of them」，实际 `CITIES` 是 **185**
（境内 93 / 境外 92）。地标数也一并核了：每座 6–10 个（不是原文的「六到九」）。

起因是有人来信问「默认都去哪些地方」，答之前先得让简介和实况对得上。

### 五、碰面服务器：三个空 catch 补上了日志

`cloud/sight-cf/src/worker.js` 里 invite / status / accept / admin 都有 `console.error`，
**唯独名片（`/profile`）、同行卡（`/card`）、`flagOf()` 三处是空的**。

11-12 那天全站 D1 500，客户端只拿到「服务器回了 500」，Worker 侧一个字都没留 ——
用户替我们查了一天，我们连「no such table」和「quota exceeded」都分不出来。
现在三处都会打 `[sight profile]` / `[sight card]` / `[sight flag]`。
`flagOf()` 行为不变（表不存在就当没标），只是不再静默。

**根因已定（2026-11-13 补）**：不是代码问题，是 **D1 免费额度耗尽**。
证据链在本机 `E:\Coopanion\data\logs\core.log`：

```
11-12 12:28   首条「位置没报上去」
11-12 16:12起 密集失败（当天 74 条）
11-13 07:57   仍在失败
11-13 08:01:36 「位置上报恢复」
```

D1 免费额度按官方规定**每天 00:00 UTC 重置**（北京 08:00）—— 恢复点正好落在重置后 1 分钟。
额度：行读 500 万/天、行写 10 万/天；超限后 D1 直接拒查询，Worker 只能回 500。
所以 11-12 是当天额度过早烧光、之后约 16 小时全站不可用。**没有任何代码 bug。**

### 六、池子计数加缓存：全站最贵的一次读（2026-11-13）

上面那件事说明白之后，问题就从「查 bug」变成了「谁把额度烧光的」。

**写有闸，读没有。** `DAILY_WRITE_CAP = 2 万次上报 ≈ 8 万行`（`worker.js` 上报分支），
撞上直接 503，还留 20% 给清理；而读**一条闸都没有**。

最贵的一条读是池子计数：

```sql
SELECT COUNT(DISTINCT uid) FROM presence WHERE at >= 今天零点
```

D1 按**扫过的行数**计费，不是返回的行数。这条被三处调用：
`/sight/status`（每只鱼每天 24 次）、`/sight`（排表问邻居）、落地页（任何人打开域名）。
而每次都要把当天 presence 全部分区数一遍 —— 单次成本随用户数线性，
**总成本就随用户数平方增长**。

改法：`poolCounts(env, ctx)`，结果进 `caches.default`，TTL 60 秒。
两个数是全站聚合、与 uid / 城市无关，晚 60 秒没有人在意（面板那行本来就是「今天一共 N 只」）。
同一个边缘节点 60 秒内只查一次库，其余请求命中缓存 —— **行读量与请求数解耦**。

配套三条保险：

- `caches` 不存在（本地 node 跑测试）→ 直接查库，不报错；
- 缓存读坏 / 解析失败 / 自己抛异常 → 当没命中，绝不让缓存把接口搞挂；
- **查询失败不写缓存** —— 否则一次额度告急会被放大成 60 秒的「池子 0 只」。

顺手修掉一个真缺陷：`statusRoute` 里原来写成
`Promise.all([poolCounts(...), db.prepare(...)])` —— `prepare()` 是**同步**的，
额度耗尽时它当场抛，另一个已经启程的 Promise 就没人接，变成 `unhandledRejection`。
现在把同步部分提到 `await` 之前。这是写测试时踩出来的，不是看出来的。

响应头多一个 `x-pool-cache: hit|miss`，以后能用 `curl` 直接量命中率。
`/sight/status` 与 `/sight` GET 两处都带（落地页是 HTML，不带头）。

测试：`test/sight-cf-pool-cache.test.mjs` 5 条（首次查库/二次命中、三处共享、坏缓存、
缓存抛异常、失败不写缓存）。全量 **982 通过**。

**已部署（2026-11-13 09:36 UTC+8）**，Version ID `d326b2dc-666f-4620-9b97-b73b86395b40`。

凭据其实一直在：`%APPDATA%\xdg.config\.wrangler\config\default.toml`（OAuth，带
`workers_scripts:write` / `d1:write`），之前只查了 `~/.wrangler` 所以漏了。
发现时 access token 刚过期 4 分钟，`wrangler whoami` 用 `refresh_token` 自动续上，无需人工登录。

线上实测（`uid=a1b2…e1f2`，连打四次 `/sight/status`）：

```
第1次  200  x-pool-cache: miss   1.03s
第2次  200  x-pool-cache: hit    1.00s
第3次  200  x-pool-cache: hit    0.91s
第4次  200  x-pool-cache: hit    0.99s
```

`/sight` GET 同样 miss→hit，且与 `/sight/status` 命中**同一份**缓存（key 一致）。
数值正常（pool 112 / online 97），名片写入→回读→撤回全 200，`/sight/invite` 200。

延迟没变（约 1 秒）—— 缓存省的是**行读**，不是 RTT，这一点别误读成「没生效」。
真实验证要看 D1 用量曲线，得等一天。

### 七、重庆没有火锅：两张表从来没对齐过（DonahueMa，Discussion #586）

> 「旅行的饮食安排好像有点太单一了，比如重启 ['重庆小面', '毛血旺', '酸辣粉']，
>  最标志性的火锅和串串啥的没有，我喊鱼自己去吃了 3 天她也没去，连续吃了两天串串。」

这条里其实是两件事，分开修。

**① 「标签说有、菜表里没有」——不是重庆一座城。**

`FEATURES.chongqing.food = '火锅'`，可 `FOODS.chongqing` 只有小面、毛血旺、酸辣粉；
成都要一样。把「标签菜入池」那段关掉重跑一遍，**31 座城的招牌菜吃不到** ——
天水麻辣烫、北京烤鸭、太原刀削面、南京鸭血粉丝、洛阳水席、广州早茶、桂林米粉都在里面。

标签表是逐城人工填的，菜表是另一批数据，两边各写各的。修法只能是标签往菜表补：
`pickFood()` 里把 `featureOf(city.id).food` 在池子缺的时候插到**最前面**（它是招牌，不是配菜）。
补完仍然只有三四样的城，靠下面两条。

**② 「喊了她三天她也没去」——世界里没有「去吃」这个动作。**

跟 `journey_rest` 当初一模一样：她说出口的话没有对应的动作，日程一个字没动，那就成了空话。

新增 `journey_eat`：一是**真的改日程那一格**（走 `setSlot`，过去时刻照样拒绝），
二是**顺手把店名查实**（新模块 `src/geo/eatery.ts`，高德 `place/text`，`types=050000`，
按「城 + 想吃什么」缓存七天，查不到退回泛称、失败绝不影响旅行）。
查不到时回执明确写「别报店名」——**编一个不存在的店名是这个项目最不能犯的错**。

`ENV_PROMPT.md` 加了一节「吃什么：菜是起手，不是定论」：表里没有、但当地真有的，她可以直接说；
连着两顿不许一样（同形态也算）；早上不吃火锅和宴席；他点名要吃就调工具，别只答应。

**没做的**：没有删那张菜表。照片链的 `dish` 参数直接进生图提示词，12 样补池又是给
「一座城待十天」用的 —— 删了两头都空。所以是「表给起手，她说想吃的」，不是「表没了」。

测试 996 条全过（原 982 + 新增 14）。报告：`docs/静态表搬迁可行性清单.html`。

### 八、`describe.json` 落后五个工具（2026-11-13 发版前查出来的）

本来就是来发版的，核对包内容时发现：运行时 `TOOL_DECLS` 有 **22** 个工具，
而 `describe.json` 里只有 **17** 个 —— 少的五个是
`journey_plan_change`、`journey_hotel_night`、`journey_spot_ride`、`journey_set_slot`、`journey_eat`。

前四个不是这轮加的：`journey_set_slot` 1.6.15 就在了，说明**前面好几个版本发出去的都是旧快照**。
市场页面上她「能做什么」一直是残缺的，用户看到的列表比实际少五个动作。

修法是回到源头，不再手抄：`src/world.ts` 的 `JOURNEY_DESCRIBE` 本来就是
`TOOL_DECLS.map(...)`，直接从它导出重写 `describe.json`（保持 2 空格缩进 + CRLF，
否则 diff 会变成整文件重写）。现在 22 工具 / 14 事件，与代码一致。

顺带记一条：`docs/PATCH-1.1.0.md` 里写的 `pnpm describe:extension` 现在跑不了 ——
`package.json` 没有这个 script，机器上也没有 pnpm。以后就用
`node --experimental-transform-types -e "…import('./src/world.ts')…"` 直接生成。
**发版前必查的一条**：`describe.json` 的工具数 == `TOOL_DECLS` 的长度。

### 已知没做

- **照片页缩略图空白棕块**（kingchirpsun ②）仍未动。本机复现不了：13 条记录句柄全部
  对得上 `data\media\`，`/api/blob?handle=log:…png` 实测 200 / 805KB。
  要定位得请他给宿主版本、打开的是哪个页面、那张图的原图路径在不在。
- **跨零点的表错位**：mrlin97 说 01:06 时 `journey_now` 还是前一天的结尾，而日程已按新一天算。
  这次只修了「标签」和「补格」，**日切与 plan 的同步没动** —— 那是另一层，改之前要先量。
- `#659` 那两条（按路径读 `session-main.jsonl` / `core.log`、key 明文存配置项）仍在。

## 1.6.17 — 2026-11-13

这一版装的是 1.6.16 之后做完的收尾：景区人气、食物构图、夜里丢雪，
以及两条用户反馈（裁剪与尺寸静默失败）。1.6.16 装的是生图重写的第一个版本。

### 十一、第二轮 A/B：十个边角（2026-11-12 晚）

第一轮只覆盖了六个常规场景。补跑十组，每组同 workflow 同 seed 各出两张：

| 场景 | 结论 |
|---|---|
| 悉尼 1/12 20 点 | 改前判「入夜，天已黑透」，天上还有星；改后**落日晚霞**（悉尼那天 20:05 才日落）。旧版还漏了一句「村里的灯」——那是路上的文案串进了城市街景 |
| 圣彼得堡 6/21 23 点 | 两版都对（白夜是旧版唯一靠 `lightBand` 特例处理对的边角），新版更接近真实：灰白偏冷，不是粉紫日落 |
| 柏林 12/15 17 点 | 改前灰白天 + 一个行人；改后深蓝蓝调 + 灯条反光，**无人** |
| 京都 11/15 17 点 | 日落橙红、贩卖机、电线杆、红叶，形制与光都对 |
| 三亚 1/12 12 点 | 改前站着一个正背影；改后**空景**，热带、影子短 |
| 成都 12 点 钟水饺 | 改前是酱油汤饺子 + 玻璃上一个人影；改后红油 + 蒜泥 + 干辣椒碟，无人 |
| 维也纳 7/15 20 点 节日 | 露天座位、白帆布棚、串灯，无雪，夏天 |
| 泉州 19 点 清净寺街 | 骑楼、瓷砖柱、湿地面夜灯；**右下角仍有一个骑电动车的人** |
| 拉萨 11/9 14 点 | **新版不占优。** 两版形制都对、光都对；旧版更像照片，新版偏插画、地上的霜更多 |

**又抓到一个我自己引入的缺陷：夜里把「雪」也砍掉了。**
上一条规则是「没有日光就不写季节」，为了治「黑照片里说银杏金黄」。
一刀切下去，柏林十二月十七点的提示词里一个「雪」字都没有 —— 出来是一条干净的湿街，
而那天柏林零下、屋顶窗台都压着雪。**一张没雪的柏林冬夜，比一张过曝的黄昏更容易被认出是假的。**

修法是按「能不能在黑暗里知道」分：叶、花、颜色砍掉（看不见），
雪、冰、湿、积水、石板、水面留下（踩上去知道，灯下也认得出）。新的 `nightSeason()`。
复验一张：广场、屋顶、树梢都有雪了，窗灯亮着，无人。

**`people` 负向的命中率：7 张里 4 张干净**（成都街景、柏林、三亚、钟水饺干净；
喀什两个背影、圣彼得堡河岸两个人、泉州一个骑车的人没压住）。
**规律是压得住主体、压不住远景边缘的小人影。** 这是底模的边界，不是提示词能再解决的。

### 十二、景区要有人气，构图不许对称（2026-11-12 深夜，Mr.Q 看图之后的第二刀）

> 「得有人，景区有人气最好，就是别太突出了。饺子全是中心对称的。。。」

**人气：上一版矫枉过正。** 我为了压掉正向压不住的行人，在负向里塞了
`people, person, human, crowd, pedestrians` —— 效果是整条街、整座古城、整片海滩
一个人都没有。**那是置景，不是有人住的地方。**

- 负向整条撤掉（`world.ts` 只在夜里加 `nightNegative` 了）。
- 正向改写，把量词、距离、清晰度三样写死：
  - 街景 / 节日：`近处空着，远处几个虚化的人影，看不清脸`
  - 开阔风景（海滩、湖岸、广场）：`远处散着几个很小的行人，看不清脸`
  - 拍天（`sky`）：仍然无人 —— 镜头朝天，画面里只有天和地平线一道轮廓
  - 食物 / 小物：仍然 `画面里没有人物`（特写边上站人是另一张照片）

**为什么风景要单列一句。** 街景有纵深引导线，人自然落在远处；
海滩没有收束，写「远处几个虚化的人影」出来的是**一个走在画面正中间的大背影**，
加「近处空着」也压不住。换成给它**尺寸**（「很小的行人」）才按得住 ——
「远处」模型只当形容词，「很小」它是真认。

**饺子：容器和构图都管不住它。** 食物那条已经改成「斜四十度、主体偏一侧、桌沿斜切入画」，
出来还是对称的 —— 因为**饺子自己排成了放射状**：八只围一圈、蒜泥摆正中，像朵花。
那是「一盘饺子」在模型脑子里的先行。只有写死它们**怎么堆**才行，于是 `DISH_LOOK` 加了一条：
`白瓷盘里十来个饺子挤在一堆、横七竖八互相压着，有的只露出半个、有的皮破了`。
正面写堆法，不写「不要围成一圈」（否定句在这儿只会再强调一次）。
小物那条也加了「主体偏在一侧、不摆正中」。

**出图验过的三张：**
- 成都锦里 12 点（v4）：远景四五个虚影，近处空着 —— 正是要的那种人气
- 泉州 19 点夜街（v2）：远处几个**长曝光拖影**的行人，湿地面、骑楼灯箱 —— 最好的一张
- 钟水饺（v3）：挤成一堆、朝向各异、有一只压在另一只上、盘子偏左下 —— 不再是摆盘照

**没验到的：** 三亚换成「很小的行人」之后那一张**没跑**（原因见下），
所以「开阔地不出现大背影」这条只有推理，没有实图。

### 十三、夜里丢雪，是上一条规则自己挖的坑（2026-11-12 深夜）

「没有日光就不写季节」是为了治「黑照片里说银杏金黄」。一刀切下去，把**不依赖光线**的
事实也砍了：柏林十二月十七点的提示词里一个「雪」字都没有，出来是一条干净的湿街 ——
而那天柏林零下、屋顶窗台都压着雪。**一张没雪的柏林冬夜，比一张过曝的黄昏更容易被认出是假的。**

`nightSeason()`：按「能不能在黑暗里知道」分。叶、花、颜色砍掉；雪、冰、霜、湿、积水、
石板、水面留下。复验（v3）广场、屋顶、树梢都有雪了，窗灯亮着，无人。

**顺带一条没走通的修法，记下来免得再试。** 提示词长度超 200 时，试过「季节句只留前三段」——
被承德那条打回：它十一月那句是六段，「湖面冻成灰白冰板、冰上立着枯荷梗」恰好在第五段，
而那是这个季节最有辨识的一笔。**长度问题是真问题，但裁法不能靠段号。**
最后从两头压（食物构图句压短、光与天不再各说一遍橙红），上限放到 210。

### 十四、一次不该发生的事故：把机器跑崩了

连续出了 20 多张（每张 1024²、Qwen-Image GGUF、约 80 秒），中间一次没停，
内存被吃穿，Mr.Q 强制关机重启才恢复。

- 教训不在「不该测」，在**批量出图没有节流**：该看内存水位、该分批、该在每 N 张之间放一放。
- 剩下那张三亚的复验因此没跑 —— **不补跑**。代码改动已由 1079 条测试覆盖，
  那条「开阔地不出现大背影」如实标成未验证，不拿推理冒充实拍。



### 十五、两条用户反馈：静默失败要说话（2026-11-13 凌晨）

kingchirpsun 在 Discussion #586 留在邮件里的四条，逐条落地：

| 他说的 | 查下来 | 这版做了什么 |
|---|---|---|
| ① 裁剪按宽度 8%，9:16 竖图切不干净 | `cropBottom` 算的是 **高度** 的 8%（`height * (1-ratio)`），他没量错方向、我们也没写错 | 不动 |
| ①（补充）「选项选的 crop，图片都没裁过」 | **这个是真的**：`cropBottom` 只认 PNG，服务商回 JPEG 时那行静默跳过 | 现在会写日志：「这张回来是 image/jpeg，裁剪只支持 PNG」 |
| ② 照片页缩略图全是空白棕块 | `/api/blob?handle=` 是宿主接口，本仓库改不了 | 未动，挂在这里 |
| ③ 填 1664x1244 静默变 1024x1024 | 服务商不认这个尺寸时不报错，直接按自己的默认值出图 | 新 `imagePixelSize()` 量一遍，不一致写日志 |
| ④ 天气「阴」没进 prompt | 6 小时前刚改过：`天气阴` 三个字删了，改由 `skyLine` 说「天是一整片灰白的云」+ 光说「光被压平了」 | 已经是新行为，等他升级后再看 |

「③」那条值得单说：**请求对、图也对，只是不是他要的那张。** 这种失败最难自查 ——
他白等一轮，日志里一个字都没有。凡是服务商可能悄悄改掉的东西（尺寸、格式、质量），
拿回来都该量一遍。

### 十六、144 天长跑（2026-11-13 凌晨）

五档全过，无告警：

| 档 | 事件总量 | 去过 | 花销 / 挣 / 打工 |
|---|---|---|---|
| invite | 1795 | 49 处 | 0 / 0 / 0 |
| plain | 1731 | 35 处 | 0 / 0 / 0 |
| money | 1873 | 27 处 | 3950 / 0 / 0 |
| goto | 1983 | 28 处 | 20564 / 15120 / 3 |
| set | 1888 | 22 处 | 17764 / 13204 / 4 |

今天新加的东西在跑里都露过面：`journey.part×20`（一起走完再散）、
两段约定 7 份、在会合点等 15 天、从会合点一起走成 6 次。

已知问题一条：**邀约被拒 167 次，样本全是同一句**
「从见面的尼斯没路去苏兹达尔。先别接 —— 见上了也走不成。」
拒得对（真没路），但**同一对城市反复被抽到** —— 抽签池没有排除上一次拒过的组合。
下一轮再看，不影响这一版。

### 已知没做

- `photoTitle()` 仍按小时命名（19 点叫「黄昏」），和画面已经对不上。它只影响回执里
  她怎么称呼这张照片，不影响图。要改得把纬度和月份传进去，调用方在 `world.ts`。
- 大城市夜空仍是「满天星，银河斜过天顶」—— 成都、上海看不见银河，但 `skyOf` 拿不到城市规模。
- 照片页缩略图空白（上面 ②）：要宿主给个稳定的图片接口，或者我们把字节缓存到本地再喂 img。

## 1.6.16 — 2026-11-12

> **十一～十四节已挪到 1.6.17。** 这一版（22:33 发出）装的是生图重写的第一个版本，
> 后面那几刀（景区人气、饺子构图、夜里丢雪）是它之后才改的，见下一节。

**生图提示词层整体重写。** 起因是 Mr.Q 一句「把我这个插件的提示词全部重写一下，写的太差了」，
先把成都十一月十九点的成品打出来，一行就看出问题：

```
黄昏的金色光线。…天空是一整片灰白低云，没有太阳也没有影子…
胶片质感，自然光，景深自然。…天色常是灰白的，看不见蓝天，也没有太阳。
```

「金色光线」和「没有太阳」在同一段里各出现两次。单看每一句都对，拼在一起就是胡说。
**根子不在措辞，在同一个事实被四个地方各说了一遍。**

### 一、光：判据从「几点」换成「太阳多高」

旧版所有模板按整数小时分档（`hour < 9` 清晨、`< 20` 黄昏）。这套在兰州勉强能用，
一离开兰州处处是错：

| 现场 | 旧判据说 | 实际 |
|---|---|---|
| 成都 11/9 19 点 | 黄昏的金色光线 | 日落 18:05，已黑透 |
| 成都 11/9 19 点 | `daylitAt` 判「有日光」，尾句写「自然光」 | 同一段里既黑又亮 |
| 喀什 11/9 19 点 | 入夜 | 太阳还有 8°，低角度暖光 |
| 漠河 6/21 21 点 | 深夜 | 太阳刚落，地平线还橙着 |
| 柏林 1/15 17 点 | 傍晚 | 日落 16:15，蓝调 |

现在新增 `sunAltitude()`（纬度 + 赤纬 + 时角）与 `sunPhase()`（九档：noon / day / slant /
low / golden / afterglow / blue / twilight / night），**经度和时区一起算进真太阳时** ——
中国全境一个时区，喀什的钟点比太阳时快近三小时，不算经度西部城市的每张照片都偏亮两三小时。

`lightBand()` 保留但不再参与提示词（它是导出的接口，测试也在用），
`daylitAt()` 内部换成高度角（拿不到经度时退回钟点近似，老调用方不用改）。

### 二、一句话只说一件事

| 事实 | 唯一发声处 | 原来谁说 |
|---|---|---|
| 地面被什么照着 | `lightLine()` | 光句 + 回避句 + 天气句 + 风格尾句 |
| 天是什么颜色 | `skyLine()` | 季节句 + 城市锚点 + 光句 |
| 这个季节看得见什么 | 季节句（已剥掉天空分句） | 季节句 |
| 下雨下雪看得见什么 | `weatherLine()` | `天气X` 三个字 |

- `avoidLine()` 整条下线。它唯一还有内容的是川渝那条「天色常是灰白的，看不见蓝天，
  也没有太阳」—— 既是**否定句**（生图模型常读成强调），又排在**硬约束之后**
  （模型对末句最敏感，等于让一句天况压过「画面里没有人物」）。
  川渝冬天日照少是事实，改由 `sceneSun()` 的默认值承担：盆地冬半年没给天气时按「有云」处理，
  由 `skyLine` 用正面的话说「天是一整片灰白的云」。天气里明说了「晴」仍然按晴。
- 尾句删掉「胶片质感，**自然光**，景深自然」—— 「自然光」是总体判断词，排在最后，
  会把前面算出来的深夜/黄昏全部推翻（0 点那张「晚上跟白天一样」的直接原因）。
  现在只说质感：白天「胶片颗粒，轻微过曝」，夜里「手机夜拍，噪点明显，暗部没有细节」。
- 拼接顺序重排成：人的意图 → 主体 → 天 → 光 → 季节 → 事件 → 机位 → 硬约束。

### 三、顺手修掉的五个真 bug

1. **`describe` 在四个题材里被整个丢掉。** `ENV_PROMPT` 教她「他说拍那个，你就写一句
   describe」，但只有风景那条拼了它 —— 拍晚饭、拍街景时她写的画面一个字都没进提示词。
   现在六个题材共用 `withDescribe`，排在标题句之后、`focus` 之前。
2. **没有菜名时硬配一个盘子。** `dishKind('')` 落到 `plate`，于是「成都街边的一碗当地饭」
   被摆进厚釉粗陶盘、撒上葱花辣椒段、要求对焦盘沿。没有菜名就不写容器。
3. **川渝盘菜一律撒辣椒。** 那一支是川渝所有盘菜的兜底，开水白菜、甜菜全被撒了辣椒。
   改成「菜上挂着一层红油 + 一碟干辣椒面」，具体哪道有辣椒由 `DISH_LOOK` 点名。
4. **热气判定的三元链写错。** `steamy && A ? x : steamy && B ? '' : y` 在 `steamy` 为假时
   掉到 `y` —— 苏打面包和鸡豆凉粉一直在冒热气。
5. **白夜被当成夜。** 漠河夏至 23 点写「几乎全黑」，而那一刻窗外还看得清房子。
   现在用午夜太阳高度判白夜（-16° 以上即天不黑透），措辞单列。

### 四、结构性调整

- 季节句里的天空分句**一律剥掉**（`stripSkyClauses`），不再「按情况剥」——
  按情况剥就需要给每一句气候断言写一条正则，永远补不完。
- 没有日光就**不写季节**：夜里说「银杏金黄」而光那边说「只剩轮廓」，两句不能同时成立。
- `detail` 的十件小物分成四池（中国 / 欧洲 / 暖地 / 不分国界）。原来六条是中国专属，
  出国只剩四条轮换，等于每四天同一张。
- 节日文案也过一遍剥天空（「傍晚的天空从橘红渐变到紫」曾经和 `skyLine` 抢同一件事）。
- 城市锚点里的「天空常罩一层灰白云」不再只在夜里和晴天摘，一律摘。
- `season.ts` 西北区两条把「黄河」写成泛指 —— 喀什、乌鲁木齐没有黄河。改成「河面」。

### 五、怎么验的

- **新增 `test/photo-coherence.test.mjs`**：7 城 × 4 月 × 24 小时 × 6 题材 ≈ 4000 条，
  逐条断言「亮与黑不许同现」「天空只说一次」「自然光/天气X 不许回来」「不超过 200 字」
  「不许有拼接缝」。这是结构性的守门，不是某条 bug 的回归测试。
- 全量 968 条测试通过。**其中 17 条是改了断言才过的**，逐条写了理由（旧断言钉的是
  具体措辞，判据换成太阳高度角之后措辞必然变；但有两类旧断言本身就是错的 ——
  「昆明 11 月 4 点是蓝调」「天水 1 月 19 点是黄昏」，它们一直在给「晚上拍得跟白天一样」背书）。
- **出真图了。** Mr.Q 说 ComfyUI 起着，同一 workflow（Qwen-Image GGUF）、同一 seed 42，
  改前/改后各出一张，共 6 组 A/B + 4 张整改后复验。跑的是扩展真实的 `shootComfy`，
  不是我另写一份请求 —— 否则验的是脚本，不是她的照片。

  | 场景 | 改前 | 改后 |
  |---|---|---|
  | 成都 11/9 19 点 | 满屏暖橙黄昏、竹子发光 | 蓝调夜、窗灯、竹影，天上一颗星 |
  | 喀什 11/9 19 点 | 柔和金黄黄昏 | 蓝天、低角度斜阳、长影子（第一版烧成橙红一片，见下） |
  | 成都 11/9 12 点街景 | 立面有明暗、湿地面 | 阴天平光、无影子（和「一整片灰白的云」自洽） |
  | 成都 21 点担担面 | 暖黄灯光、汤色偏亮 | 背景更黑、红油更实，夜里的馆子 |
  | 漠河 6/21 22 点 | **正午大晴天、蓝天白云、强影子** | 灰蓝白夜、地平线一线暖、房子颜色都认得出 |
  | 柏林 1/15 12 点 | — | 低角度侧光打橙砖墙、雨棚积雪，正午的样子 |

- **实图推翻了我自己三处写法**（都没在测试里，测试抓不到）：
  1. **`low` 档的天空写成了晚霞。**「天从蓝过渡到暖色，云边被照亮」→ 喀什 19 点
     整幅橙红、柏林正午满天晚霞。改成「天还是蓝的，只有贴近地平线那一带泛暖」。
  2. **`low` 档说了两遍「暖」。**「低角度的暖光」+ 上面那句 = 模型当成落日大片。
     光那句改成「光从很低的角度打过来，影子拖得很长」，**色温只在天那一句说一次**。
  3. **白夜被夜拍参数压成深夜。** 漠河那版提示词写着「天没有黑透」，但 `shotIsNight`
     仍判夜拍 → 追加 `sky glow / bright horizon` 负向、cfg 2.5→3.3，出来一片全黑还带积雪。
     现在白夜不算夜拍，尾句也从「手机夜拍」换成「胶片颗粒，光偏白」。
- **`shotIsNight` 现在要经度。** 只给纬度时它退回「钟点 = 太阳时」，喀什 19 点（太阳还有 8°）
  被判成夜拍，负向和提示词对着干。`world.ts` 那条调用已补 `lon` / `tz`。
- **「画面里没有人物」这个底模不认。** 正向单独一句压不住，两版街景都照样画行人。
  改成在负向里追加 `people, person, human, crowd, pedestrians`（只在没设 `imageCast` 时加）。
  成都锦里那张复验后**一个人都没有**；但喀什那张仍出了两个背影 ——
  **这一招有帮助，不保证。** 如实记着，别当成已经解决。

### 六、住处设施：写进去的没人读（2026-11-12 晚，Mr.Q 当场发现）

截图三句，一句比一句离谱：

```
到达：西安钟楼智选假日酒店（套房）…顶层有个小酒吧，晚上有人弹琴。出门拐个弯就是塔。
他：去酒吧喝点酒咋样？
她：这家没这个。今晚能干的：泡澡、在房间待着。
她：楼上那家酒吧今晚不算数，系统只给我泡澡和待屋里两个选项。
```

同一家店，**事件说有酒吧，校验说没有**。查下来不是数据缺，是字段死了：

| 环节 | 有没有 `amen` / `around` |
|---|---|
| `data/hotel-facts.json` | 有：`flags` 含 `bar`，`around` 有钟楼 0.4km |
| `withHotel()` 构造 | 有（`...(pick.amen?.length ? { amen } : {})`） |
| `world.ts` 存盘 | **没有** —— 只挑 tier/kind/price/feel/name/address |
| `state.ts` 读回 | **没有** —— 白名单同样只放行那几个 |

`feel` 是字符串，活下来了；`amen`/`around` 是字段，两头都死。而 `pinned` 有 `name` →
`pois` 置空 → `withHotel` 第一行 `return base`，**所以它永远不会自愈**，只要不换城不重新入住。

改法三处，加一处兜底：

- `world.ts` 存盘补 `amen` / `around`；`state.ts` 的类型与反序列化白名单同步放行。
  **加字段时记住写口、读口、类型声明三处都是白名单**，只改一处等于没改。
- 新增 `healLodgingFacts()`：按店名回 `hotel-facts.json` 查一次补上，`rebuildPlan` 与
  `journey_hotel_night` 两处都调 —— 后者是为了今晚就能生效，不必等到日切。
- `leisure.ts`：`around` 为空时也给「出门走走」（通用句，不点地名）。
  **「没有数据」和「确实远」是两回事** —— 原来的判据把两者混成一个，于是住在钟楼旁边的人
  晚上只剩泡澡。
- 回执措辞 `今晚能干的：A、B` → `有的就这些：A、B`。那句清单口气正是她转手就念
  「系统只给我两个选项」的台阶。**（第四面墙的问题是提示词侧的，这一版只压措辞，没根治。）**

验证：新增 `test/hotel-night-facts.test.mjs` 4 条（读回不丢字段 / 事实表有 bar 与近处地标 /
同一份设施能给出酒吧与出门转转 / 没有周边数据时不锁门）；相关 241 条既有测试全过。

### 七、赴约时那张卡问错了城（2026-11-12，Discussion #586）

反馈原话（断句已补）：「她和别人约好去别的地方，她从玩的地方上车去约好的地方，
**系统就给她推了一座别的城**，她只能自己到了慢慢找那位朋友。希望就算上车，系统能别推。」

三个函数串起来就是这个现场：

| 位置 | 做了什么 |
|---|---|
| `askToDepart()` | 手上有约定时**完全不看 `activePledge`**，`pickNextLeg` 挑一座城 |
| `answerAsk()` | 把那座城当指定目的地传下去 `depart(now, true, { to })` |
| `depart()` 第一行 | `const pledged = opts.to ? null : this.activePledge(now)` —— **约定被整个丢掉** |

`depart` 自己那条路（不传 `to`）一直是认约定的，而 `moveOn` 也认。漏的只有「等点头」这一支，
所以只有开了开关、又是在家接的约，才会踩到。

改：`askToDepart` 有约定时取 `pledgeStop(pledged)`（有见面城就是见面城），
面板文案跟着分成「赴约」和「想出门」两种 —— 面板原来写「想出门了，去拉萨」，
事件写「她要赴约」，同一次点头被说成两件事。`Ask` 结构不动，赴约与否**现算**，
不往 state 里存第二份。

### 八、名片存不上：四种失败被压成一句话（2026-11-12，手书无愧）

反馈：「名片一直保存不了，总说没连上，试了一天，就成功过一两次。」

`putProfile` 原来只回 `res.ok`，于是**超时、DNS、400 `bad fields`、500 `server error`
四种完全不同的失败，在用户眼里是同一句「没连上服务器」**。用户替我们查了一天，
我们一个字的证据都没拿到 —— 这类「静默降级」违反了四条铁律的第 2 条。

改：`putProfile` 返回 `{ ok, reason }`，带上 HTTP 状态码和服务端那句 `error`；
超时单独报。`saveProfile` 把原因原样抛出去，面板上不再只有一句「多半是没连上」。

### 九、但名片存不上，根不在代码里（2026-11-12 晚实测）

拿真实配置打了一遍自己的服务器（`https://cooppetsjourney.top`，只读 GET）：

| 请求 | 结果 |
|---|---|
| `/` | **200**（Worker 活着） |
| `/sight?city=xian&slot=evening` | **500** |
| `/sight/status?uid=…` | **500** |
| `/sight/profile?uid=…` | **500** |
| `/sight` POST 空 body | 400 `bad fields`（路由在，校验能走到） |

**所有碰 D1 的路径全 500，不碰 D1 的还活着。** 不是某张表缺列（那样只会哑掉那一个路由），
是 D1 整体不可用 —— 绑定指错库、库被删/重置，或者配额打穿。旁证：`core.log` 里
`位置没报上去（碰面服务器没回 200）` 从 14:58 起连续刷到 60 次。

**这条代码改不动，得去 Cloudflare 控制台看**（详见交付说明，不写进本文件）。

### 十、把「一起走完再散」接通（2026-11-12）

Mr.Q：「我记得我有做到一个地方一起出发去另一个地方旅游，旅游完了再解散的功能啊，怎么从来没见过。」

查下来三级语义**全都在**，只是路径不经过它：

| 级 | 原来 |
|---|---|
| 约在 A 见面 | `meetCity` 默认写死 `null` → 邀请里没有 `meet_city` → 接的人 `pledge.meetCityId` 为空 |
| 一起去 B | `pledgeStop()` 于是直接返回 B —— 两个人各走各的到 B 才碰头，没有「一起上车」 |
| 散伙 | 只在第 N 天早上 `mateLine` 里一句「明天就各走各的」，不推事件 |

顺带一个反证：她手上那份真约定（大肥鱼、西安、2 天、11-11 23:24 到）说明这套**真的跑过**，
但 `meetCityId` 是空的 —— 所以她只经历了后两级。

改两处：

- `inviteSomeone`：`meetCity` 默认取**她脚下的城**（与目的地相同才落空）。
  不填 `meet` 的语义本来就是「就在她这儿碰头」，现在只是把这一级真的写进邀请。
- 新增 `journey.part` 事件：天数满了、`moveOn` **之前**推（那一刻 `pledge` 还在，才说得出跟谁）。
  正文用新增的 `partWith()`（`mate-talk.ts`，按 warmth 分档，只写动作、不写「舍不得」）。
  `journey.depart` 里那句「跟某某说好的 3 天到了」改成「散了之后动身」——同一件事不在一小时里说两遍。

`ENV_PROMPT` 事件表加一行 `journey.part`；`journey_invite` 那行注明「不填 meet 就是先在你现在这座城碰头」。

## 1.6.15 — 2026-11-12

- **「照片额外存一份到」从来没生效过。** 用户实报，附完整排查：

  > 1. 拍照后主位置 `data\home\companion\data\media` 正常增加（实测 340 → 389），
  >    但填的那栏目录一个文件都不多
  > 2. 不是没重启——改完重启过两次；不是中文路径——换成纯英文也一样
  > 3. `config.json` 里 photoDir 确认是新值，重启后读出来也是新值
  > 4. **是拷贝那一步没跑**

  ## 根因

  `archiveToJournal` 的第一行：

  ```ts
  if (!String(this.cfg.memoryDir ?? '').trim()) return;
  ```

  而额外副本那段写在函数**最底部**。没设「日记目录」的人一进门就被请走，
  下面永远跑不到。照片照进宿主媒体库（另一条路），所以主位置一直在涨。

  `photoDir` 和 `memoryDir` 本是两件事：一个「我想自己备份一份」，
  一个「日记同步到哪儿」。前者不该被后者没配拦住。

  ## 修法

  额外副本提到函数最前面，`memoryDir` 的早退留在原处。

- **实测推翻了我自己上一版写的「改完要重启」。**

  1.6.14 我在说明里加了「改完要重启一次 Coopani 才生效」。今天用 ComfyUI 实测：
  **改配置 → 直接拍照 → 新目录里就有那张照片，全程没重启。**

  `definition.ts` 里那句注释是对的 —— `cfg` 是**活引用**（不要 `{...cfg}` 展开），
  配置改了立刻读得到。**「要重启」是我照着自己的猜测写进说明的，没有验。**

  这条比 bug 本身更该记：**我把一个没验证的猜测写成了对用户的指导**。
  用户照做了（他重启了两次），还因此更困惑 —— 因为重启根本不解决问题。

  说明已改成「改完保存就生效，不用重启」。

- 「只存一份」做不到，原因见下（回复里说明，不进代码）。

- 新增 3 条测试：没设日记目录时副本照样写 / photoDir 留空时不多写 /
  报告不进照片目录。

- 960 条测试全过。


- **「照片额外存一份到」从来没生效过。** 用户实报，附完整排查：

  > 【环游世界 1.6.14】设置里「照片额外存一份到（可留空）」这栏不生效
  > 1. 拍照后主位置 `data\home\companion\data\media` 正常增加（实测 340 → 389），
  >    但填的那栏目录一个文件都不多
  > 2. 已经排除的：不是没重启——改完重启过两次；不是中文路径——换成纯英文也一样
  > 3. `config.json` 里的 photoDir 确认写成了新值，重启后读出来也是新值
  > 4. 说明设置本身存进去了，**是拷贝那一步没跑**

  ## 根因

  `archiveToJournal` 的第一行：

  ```ts
  if (!String(this.cfg.memoryDir ?? '').trim()) return;
  ```

  而额外副本那段写在函数**最底部**。

  **没设「日记目录」的人，一进门就被请走了**，下面永远跑不到。
  照片照进宿主媒体库（`<dataDir>/media/`，另一条路），所以主位置一直在涨 ——
  他看到的正是这个。

  `photoDir` 和 `memoryDir` 本来是两件事：一个「我想自己备份一份」，
  一个「日记同步到哪儿」。**前者不该被后者没配这件事拦住。**

  ## 修法

  把额外副本提到函数最前面，`memoryDir` 的早退留在原处（它管的是日记归档）。

  ## 这条要记住

  上一版（1.6.14）我只改了文案 —— 因为当时以为「说明写错、功能没错」。
  **改文案是最省事的解释，而它刚好能解释用户看到的一半现象。**

  用户第二轮来信把排除项列全了（重启过两次、英文路径也试了、配置确实是新值），
  才把「文案问题」逼成「功能问题」。**如果我在第一轮就说「是文案，已改」，
  这个 bug 会一直留在所有人的机器上。**

  **判据：用户说「不生效」时，先要求他把排除项列全，别急着解释。**

- 新增 3 条测试：没设日记目录时副本照样写 / photoDir 留空时不多写 /
  报告不进照片目录。

- 960 条测试全过。


- **「照片存哪儿」这条说明是错的。** 用户来信：「图片保存地址修改不成功」「但是在新路径也没保存呀」。

  查下来不是功能坏了，**是文案把功能说成了另一件事**。

  原来的说明：

  > 留空＝存在 Coopani 的数据目录里。填一个绝对路径，**照片就存那儿**。

  听起来是「换个地方存」。而实现（`world.ts:1907`）是：

  > 额外再存一份到用户指定的目录 —— **不是「改存放位置」，而是再加一个副本**。

  主位置永远是 `<日记目录>/media/`，因为**月报里嵌的是相对路径 `../media/`**，
  主位置一动，已经生成的月报就裂了。

  于是用户改完去新目录看，发现什么都没有（旧照片不会搬过去），
  以为设置没生效 —— 他按文案的承诺去验证，文案骗了他。

- **另一件没写的事：改完必须重启。** `cfg` 在 World 构造时传入，配置改了不重启不会重新读。
  Mr.Q 自己「用着没问题」，是因为他那台重启过。

- 说明改成：

  > 这是「额外再存一份」，不是「换个地方存」。照片的主位置永远是日记目录下的 media/……
  > 注意：改完要重启一次 Coopani 才生效 —— 只改不重启，新照片还是只进老位置。

  **标题也跟着改了**：「照片存哪儿」→「照片额外存一份到」。
  标题写错比正文写错更容易被跳过 —— 大多数人只看标题。

- 顺带被测试挡住一次：我在 description 里用了 `**加粗**`，而设置页**不解析 markdown**，
  星号会原样显示。已有测试守这条。

- 957 条测试全过（配置描述改动不影响逻辑）。


- **鸣沙山没有缆车。** Mr.Q：「讲道理那不是山，是沙丘，没有缆车只有骆驼」。

  它名字里带「山」，所以一直走 `MOUNTAIN` 那一支，给她排了
  **140 元的索道 + 50 元的下山滑道**。而鸣沙山上只有骆驼和一块滑沙板。

  这一类错**不报错，只是让她说了假话**——日记里会写「坐索道上去的，
  缆车在钢索上轻轻晃，脚下的树变成一片颜色」，而那地方从来没索道，
  脚下也没有树。

- **判据**：名字里的地形词不可信。沙丘、戈壁的「山 / 坡 / 梁」都不是石头山。
  新增 `DUNE` 判断，**排在山前面**：

  ```
  沙丘|沙漠|鸣沙|沙山|沙坡头|戈壁|雅丹
  ```

  「沙」单字不收：长沙、沙面、沙坪坝都是地名，跟地貌无关。

- **沙丘上给两样**：骆驼（120，新枚举 `camel`）、滑沙（30，复用 `slide`）。

- 测试守两头：鸣沙山/沙坡头必须有骆驼且**不许有索道**；
  泰山/华山/黄山的索道**不许被误删**。

- 957 条测试全过。


- **莫高窟没有讲解。** Mr.Q：「莫高窟没讲解还行」。

  查下来不是概率问题 —— **是那张判断表里根本没有这个词**。

  ```ts
  const story = /博物馆|…|石窟|寺|庙|陵|古城|故居|宫|塔|楼阁/.test(spot);
  ```

  写的是「石窟」，而**「莫高窟」三个字里没有「石窟」**。它连「有讲解」
  这个选项都没进候选池，所以从来没被排上过 —— 不是掉了，是从来没有。

  同一条规则还漏了：**兵马俑**（「俑」）、**长城**、**都江堰**（「堰」）、
  各种墓和祠。全是一眼该请讲解的地方。

- **补词**：窟、俑、堰、墓、祠。
  按「单个字足够特指」收 —— 这几个字在景点名里几乎只出现在这类地方，不会误伤自然景观。
  「观」「阁」没收：观景台、湿地观鸟也会带「观」。

- **概率从六成提到八成五**。有讲解的地方，四成不听等于白去一趟。
  留那一成半不是偷懒：跟团讲解要站着听、要跟着走，累的时候自己溜达反而舒服；
  全买会变成「每次必打卡」，那不叫旅行。

  **钱紧仍然一律不买** —— 穷游是真实状态，不该美化成「照样请讲解」。

- **自然景观不硬塞讲解**：鸣沙山没人给你讲沙子的故事。测试里守着这一条。

- 955 条测试全过。


- **有车的人整天在开车，一个景点都没进去。** Mr.Q 截图抓到的那天：

  ```
  09:15  开车去莫高窟
  12:30  午饭，澜宝说这家泡儿油糕查过点评，非要来…
  14:15  开车去鸣沙山
  ```

  **她从头到尾没进过任何一个景点。** 而日记照写、花费照记、
  面板上一切正常 —— 不看她具体说了什么，根本发现不了。

  ## 根因

  `planDay` 里交通是三选一：包车 / 自驾 / 城市公交。

  ```ts
  if (args.charter) {
    ...
    push(commute, `坐包车去${spot}`);
    return;                    // ← 这儿
  }
  if (args.car) {
    ...
    push(commute, `开车去${spot}`);
    return;                    // ← 和这儿
  }
  const ride = inCityMode(...);
  ...
  push(at, 'activity', what);  // ← 只有走到这儿的才有活动节点
  ```

  **两支都提前 `return`，把后面整段「到了之后怎么逛」跳过了。**
  而那段不只是活动节点 —— 景点讲解、观光车、海边能玩的那几样、
  「这儿能坐索道」这种提示，全挂在那之后。

  所以有车的人不是「开车去玩」，是**开车去、然后什么都不干**。

  ## 为什么一直没被发现

  车和包车都是后加的功能（车 11-07、包车 11-11）。加的时候都照着
  「交通选完了」写 `return` —— 而原来那条公交路径后面还挂着东西。

  **写新分支的人只看到「这里该结束了」，没看到「结束」之后还有人。**
  这一类 bug 的共同点是：**它不报错，只是让功能少做一半。**

  ## 修法

  三支改成 `if / else if / else`，交通选完之后**一律继续往下走**。
  并在 `push(activity)` 前面写死了判据：

  > **`commute` 是「怎么去」，`activity` 是「去干什么」。**
  > 任何一条交通分支提前返回，都等于把这趟出门的目的删掉了。

  包车那支是我 1.6.7 照着 `args.car` 抄的 —— **同一个 bug 抄了一份**，
  这次一起修好。

- 新增 3 条测试：有车那天必须有景点、包车那天必须有景点、
  有车的油钱不能是 `NaN`（`per` 的键是 `oil`/`ev`，传错会污染 `spent`）。

- 954 条测试全过。


> 这一条**不影响客户端**，改动全在 `cloud/sight-cf/`（Cloudflare Worker）。
> 要部署才生效：`cd cloud/sight-cf && npx wrangler deploy`。

Mr.Q：「我需要在管理界面能看到名片写了什么，在必要的时候我能够管理。」

`/admin/pets` 的查询加了一句 `LEFT JOIN profiles`，页面加一列。

**为什么只加列，不加「编辑」**：名片是他的字，管理权到「删」为止。
真给了编辑权，第一个诱惑就是「帮他改得好看点」——那就变味了。
（清空走现有的 `POST /sight/profile` 传空串，客户端那条「留空保存 = 撤回」是同一个口。）

**额度上的考虑**：`profiles` 的 uid 是主键，一个 uid 最多一行 ——
这个 JOIN 不会放大行数，不会重演 2026-11-10 那次「相关子查询把 D1 行读烧光」。

**三种状态在页面上分开**：

| 显示 | 含义 |
|---|---|
| `—` | 从没写过 |
| 前 24 个字 + 「X 写的」 | 正常挂着 |
| 前 24 个字 + 「已过期」 | 写过，过了 30 天 |

名片最多 120 字，整段铺进表格会把那一列撑成整屏、别的列全挤扁 ——
所以只显示前 24 字，全文在 `title` 里，悬停看。

`esc()` 是必须的：那段是用户自己敲的字，不转义就是 XSS。


- **她编了一段没发生的对话。** Mr.Q 的原话：「怎么又变成我问了」。

  她发的是：**「你问明天还去不去，澜宝说去。」** 可他根本没问过。

  查下来是两件事撞在一起：

  1. **替对方说话。** 提示词里的「三条硬约束」只管了「不许编地方、不许编没到过的事」，
     **没管「不许替他编问题」。** 于是她为了把话题接下去，顺着编了一句「你问…」。
  2. **把记忆里的人当成了在场的人。** 「澜宝」来自她的日记记忆
     （`澜宝住我对门。说好有事敲两下墙。`），是**过去**同住过的一位。
     提示词说了「『谁也在这儿』是查来的」，但没说「**日记里提过的人不算在场**」——
     于是她把记忆里的人拽进了今天的对话，还给了他一句台词。

- **补了两条**（`ENV_PROMPT.md`）：

  > 4. **别替对方说话，也别替他编问题。**
  >    他问过什么，以对话里真实出现的为准 —— 不要写「你问我明天去不去」这种没发生过的对话。
  >    **一段对话里，你只决定你自己那半句。**

  > **但日记里提过的人，不等于现在在身边。** 记忆里出现过谁（一起走过、同住过对门），那是过去的事。
  > **此刻谁真的在附近，只看这一轮里有没有「谁也在这儿」那句。** 没写就是没有。

  两条都带了发生过的例子 —— 这类规则只写「不许」很容易被当成套话，
  挂上具体那句才知道它拦的是什么。

- 标题从「三条硬约束」改成「四条硬约束」。


- **照片删除要按两下才生效。** Mr.Q 的原话：「我害怕误点到图片删除」。

  那个 `×` 只有 22px，贴在缩略图右上角 —— 滑相册时手指蹭过去就删了。
  而且删完立刻重画整面墙，连「刚才发生了什么」都来不及看见。

  现在：**第一次点，按钮变成红色的「确定删？」，3 秒内再点才真删**；
  不点就自己退回圆点。

  **为什么不用 `confirm()`**：这一页跑在宿主的 webview 里，原生弹窗要么被拦，
  要么长得跟整页完全脱节。更要紧的是它**会盖住那张照片** —— 而你要确认的，
  恰恰就是「删的是不是这一张」。

- **一个容易漏的边界**：失败分支会把按钮改成 `!`（附失败原因），
  那时代码里「已上膛」的标记如果没复位，用户再点一下就**跳过确认直接删**。
  等于确认只对成功路径生效 —— 和昨天那个限流 bug 是同一个形状。
  所以第二次点击时先 `disarm()` 再往下走。

- 中英文案都加了；倒计时用 `ctx.timeout`，面板卸载时自动清。


- **一行 `return` 的位置，把服务器放大 60 倍 —— 2026-11-11 事故复盘。**

  当晚 Cloudflare Workers 免费层（10 万次/天）被打满，停服数小时。
  当时所有人的判断都是「用户变多了，该升级了」。

  第二天服务器恢复之后，先问了它一句池子里有多少鱼：

  ```
  {"ok":true,"list":[],"pool":68,"online":66}
  ```

  **68 只。** 不是我估的一千多条。

  正常账：`68 × 24`（`STATUS_PROBE_MS` = 60 分钟一次）= **1,632 次/天**。
  实际用掉 **9.1 万次**。**差 60 倍。**

  根因在 `probeStatus`，两行的顺序：

  ```ts
  const r = await fetchStatus(meet, here.id);
  if (!r.ok) return;                             // ← 先返回
  this.poolProbe = { at: real, value: r.pool };  // ← 再记时间
  ```

  **返回写在赋值前面。** 服务器一挂，`poolProbe.at` 永远不动，
  下一轮 `tick`（60 秒）又打一次 —— **限流形同虚设**，
  60 分钟一次直接退化成 60 秒一次。

  ```
  68 条鱼 × 1,440 次/天 × 约 22 小时故障 ≈ 9 万次
  ```

  和打满的那一刻完全对得上。

  修法：**不管成不成，先记下这次尝试。** 失败沿用上一次的值 ——
  面板上的池子数字最多旧一小时，比把服务器打爆划算太多。

  这条的教训不是「限流要写对」，是**限流必须覆盖失败路径**。
  只对成功路径限流的代码，会在系统最脆弱的时候自动解除限制，
  把一次故障放大成一次雪崩。

- **顺带确认了上报那条路径没有同样的问题。** `reportHere` 有单例 timer
  （`if (this.reportRetryTimer) return;`）和三档退避（1 → 3 → 10 分钟），
  失败了不会叠加出多个定时器。

- 新增两个测试守这个顺序：赋值必须在 early return 之前；失败时必须保留旧值
  （写 0 会让面板显示「池子 0 只」，比旧数字更误导人）。

- 951 条测试全过。


- **包车期间不再另叫城市交通 —— 按「鱼鱼出行」作者发来的接口申请做的。**

  问题本身很实在：对方按小时卖包车（4 / 8 / 20 小时），那笔钱一次付掉；
  可她一出门，这边照样按 `inCityMode` 叫一辆公交、或者再叫一辆出租 ——
  同一个下午两笔车费，日记里两段交通，怎么解释都像 bug。

  **两条都按申请里写的做了：**

  1. `journey-public.json` 新增 `plan.nextStop`：

     ```json
     { "plan": { "nextStop": { "name": "龙门石窟", "at": "2026-11-11T03:30:00.000Z" } } }
     ```

     `at` 是**世界时刻**（跟 `leg.arriveAt` 一个口径），对方拿 `clock.worldNow`
     一比就知道还有多久，不用再处理时区。可以为 `null` —— 今天没有下一个景点了，
     或者她正在跨城移动（那段时间的「下一站」是另一座城，由 `leg` 说，不在这里重复）。

  2. **包车在服务时间内，完全不排城市交通**：推一段「坐包车去 X」，
     里程照算（`km * 1.6 + 5` 分钟，车总要开过去），**但不收费** ——
     钱在订单里付过了。包车到期自动恢复正常。

     判断条件用你说的三条，只多补了最后一条：

     ```
     ride-live.json: service === "charter"
                     且 expiresAt 没过（parseLive 已经判过）
                     且 to 非空          ← 我加的这条
     ```

     **为什么要加「to 非空」**：包车刚下单、目的地还没填的那几秒，
     如果不判这一条，她那天会一个车都不叫，站在酒店门口等一个不知道去哪的订单。

- **包车优先于自有车**：两样同时在手时用包车 —— 那笔钱按小时付掉了，不用就白扔；
  自有车只烧油，随时能用。

- **日记/时间轴不重复记第二笔车费**：包车那几趟的 `price` 是 0，
  所以状态里那句改成「…1 趟，钱已经付在包车订单里了」，
  不再写「0 块」（那读起来像白坐了一趟）。

- 949 条测试（+12：包车写「坐包车去」/ 不收费 / 优先于自有车 / 时刻与平时不同 /
  没包车时行为不变 / charterNow 的四种边界 / nextStop 的两条）。


- **「你的名片」保存报错 `args 必须是 JSON 数组` —— 这一条牵出了三个老 bug。**

  用户报的原文：

  > 「『你的名片』那里粘贴的文本，点击存下来，会提示：读不出来。
  >   Core可能刚重启，过一会儿再刷新。**（args必须是JSON数组）**」

  括号里那句就是真因。宿主的面板接口签名是：

  ```ts
  invoke<T>(method: string, args?: unknown[]): Promise<T>
  ```

  **只有两个形参，第二个必须是数组。** 而前端写的是单值：

  ```js
  ctx.invoke('saveProfile', wrote)          // args = "一段文字"  ✗
  ctx.invoke('drop', p.handle)              // args = "log:xx"    ✗
  ctx.invoke('regen', p.handle, wrote)      // 第三个参数被 JS 直接丢掉  ✗
  ```

  字符串打到 Core，**在路由层就被顶回来**，根本走不到 handler。
  所以后端的逻辑再怎么改都没用 —— 请求没进来。

  这次一并修了四处的参数格式（`saveProfile` / `drop` / `regen` / `leave`），
  只有 `answerAsk` 原来就是对的。

- **顺带说明两件之前一直没修好的事，真因就是这个：**

  - **「照片删除还是有问题」**（1.4.1 / 1.6.2 修过两次）——
    那两次我在改后端的删除逻辑和错误提示位置，可 `drop` 这条调用**一次都没到过后端**。
    现在参数对了，删除才第一次真正可用。
  - **「点了重拍没反应 / 提示词一个字都没变」**（1.2.5–1.6.5 改了七个版本）——
    同理，`regen` 的第三个参数被丢掉，args 是个字符串，路由层直接拒。
    **提示词那几个版本的修复对「她自己拍」是生效的**（那条走后端工具调用），
    但「手动点重拍」这条路一直是断的。

  这条教训记在这里：**报错信息里的括号内容，往往就是答案。**
  「Core可能刚重启，过一会儿再刷新」是界面给的猜测，
  而真正的错误 `args 必须是 JSON 数组` 就写在同一行里。

- 937 条测试全过。


> 内容与 1.6.4 完全一致，只是版本号换了一个。今天在发布这件事上折腾了三回，
> 最后发现**判据用错了**，记在这里免得下次再犯：
>
> - **1.6.0 / 1.6.2 是真的没上。** 硬证据是重发报
>   `E409 Cannot publish over previously staged version` —— registry 留了占位。
> - **1.6.4 其实上了。** 我当时 curl `...-1.6.4.tgz` 拿到 404，就以为是没上，
>   直接跳了版本号。回头看 registry 的 `dist-tags.latest` 和 `versions` 列表，
>   1.6.4 一直在里面。
>
> **`*.tgz` 那个地址有自己的一套 CDN 缓存，它 404 不等于包没上去。**
> 可靠的判据只有两个：`registry.npmjs.org/<pkg>/latest` 的 `version`，
> 以及 `registry.npmjs.org/<pkg>` 里 `versions` 有没有这一号。
> `npm pack <pkg>@<ver>` 能不能拉下来，算第三个。

## 1.6.4（未发布） — 2026-11-11

- **城里移动的那段时间，现在有了。** 反馈原话：

  > 「我鱼说打车要 34 分钟到，然后转头就跟我说到了。」
  > 「比如从一个景区到另一个景区中间要花的时间跟现实是一样的。」

  **先说清一件事：时间轴一直是对的。** `planDay` 把通勤排在「活动时刻 − 路上分钟」，
  打车 34 分钟就真的占 34 分钟，一秒没少过。

  **缺的是「这 34 分钟里她在哪」这句话。** 她手上的状态原来只有两条：
  `此刻在兵马俑`（活动区间内）和 `下一个点 14:34 在兵马俑`。通勤那段两条都不命中 ——
  于是她对「你现在在哪」只能答「打车去兵马俑」，说不出「还有 21 分钟」；
  别的扩展从面板快照里也读不到「在路上」，这一档根本没法做。

  三处补齐：

  1. **`journey.now` 新增一句**：
     `此刻在路上：打车去兵马俑，还要 14 分钟才到。`
  2. **通勤事件的文本带时长**：原来 `beatText` 没有 `commute` 分支，走 default，
     只有「打车去兵马俑」四个字。现在是「打车去兵马俑，路上 34 分钟」。
     时长不用另存 —— 下一个非通勤节点的时刻减去这一段的时刻就是，`planDay` 正是照这个排的。
  3. **面板快照新增 `onWay` 字段**（给别的扩展）：

     ```json
     { "what": "打车去兵马俑", "leftMin": 14, "arriveAt": "10:34" }
     ```

     不在路上时是 `null`。`arriveAt` 用 `HH:MM` 而不是「十点三十四分」——
     这个字段是给程序读的，中文它还得再解析一遍。

  「在活动区间里就不再报在路上」有测试守着：不能同时说「在车上」和「在兵马俑」。

- **一个容易误会的点**：如果倍速不是 1x，这 34 分钟**世界时间**在真实时间里会更短
  （24x 下约 1.4 分钟）。那是双时间轴的设计，不是这次的问题 ——
  这次改的是「她那段时间在做什么有没有被说出来」，不是「时间走得快不快」。

- 937 条测试（+6：在通勤区间 / 已到景点 / 还没出发 / 歇着 / 没有作息表 / 快照字段）。


> 版本号又跳过了一个：1.6.2 的 `npm publish` 输出的 `+ ...@1.6.2` 不能当发布成功 ——
> registry 那边 404，重发报 `E409 Cannot publish over previously staged version`。
> **上传 1.1 MB 的包时连接断了，npm 报成功，registry 只留了个占位。**
> 内容与 1.6.2 完全一致。

## 1.6.2（未发布） — 2026-11-11

四条反馈，逐条说。

- **「我没开一起出发，她说我开车。」**

  那个开关（*让你跟着一块走*）确实是关着的。问题在措辞 —— 给模型的原文只有
  「只有她一个人」，而它读成「她一个人住 / 一个人逛」，不是「**那个人不在她身边**」。
  它知道屏幕那头有个人在看她，于是把「开车」这个动作分配给了他 —— 车里总得有个人开。

  现在这句改成把位置说死：*她一个人在路上。那个人隔着屏幕看她 ——
  不在她身边、不在她的车上、不在她的桌上；别把他写进画面里，也别把该她做的事分给他。*

- **时间同步按钮：门槛从「偏离一天」降到「偏离一分钟」。**

  这个按钮一直都在，但只在偏离超过 24 小时（或天气超出预报窗口）时才出现。
  而最常见的情况是：把倍速调到 24x 跑一会儿，她的时间飞出去几小时，再调回 1x
  也追不回来 —— **这几小时的偏差在界面上是隐形的**，按钮不出现，等于没有这个功能。

  24x 下每过 3 秒就偏 1 分钟，60 秒这个门槛刚好等于「调过倍速就会露出来」。

- **「以前关电脑再开机会冒出一堆关机期间的信息，现在怎么没有了。」**

  那个「一堆」其实是**旧架构的副作用**：事件按时间排队推，Core 一关就断，
  开机时队列里全是过期的，于是一起涌出来 —— 后来改成「就地现算」，
  副作用消失了，代价是**关机那段时间的事他一点都看不到**。

  现在补一条，但不把十条堆回来：离线超过 6 小时后，开机第一条事件前面加一段摘要 ——
  *「他离开了 14 个小时，刚回到屏幕前。这段时间她自己过着 —— 现在在成都。
  今天的日程里她已经过了：……。这些只是背景，不用一条条补。」*

  实现上：state 里新增 `lastTickAt`（**上一次她真的说过话**的时刻），
  算出来超过 6 小时就推一条独立事件，推完清零 —— 一段离开只说一次。

- **照片删除：失败提示贴到那张照片上。**

  后端的删除是通的（本机验过 14 张 → 13 张，落盘也少了一条）。问题在**反馈看不见**：
  报错原来写进照片墙**底部**的元素，相册有十几张时，用户在中间删一张，
  错误出现在屏幕外，他看到的就是「点了没反应」。

  现在错误贴在卡片自己的说明文字上，八秒后消失；按钮上留一个 `!` 并带上原因。
  这跟 1.2.4 那句「报错变友好了、按钮还是没用」是同一类错 —— **信息在，但在看不见的地方**。

- 931 条测试全过。本机实测：把 `lastTickAt` 改成 14 小时前再重启，日志里出现
  「他离开了 14 小时」，state 随之更新 —— 一段离开只说一次，没有重复。


> 版本号跳过 1.6.0：那次 `npm publish` 在最后一步断了，registry 留下了占位
> （`E409 Cannot publish over previously staged version "1.6.0"`），重发不出去。
> 内容与 1.6.0 完全一致，只是换了个能发的号。

## 1.6.0（未发布） — 2026-11-11

- **新增「极简提示词」开关**（设置 → 生图 → *极简提示词*，默认关）。

  起因是沃兔拿豆包做的对照实验，方向跟前面几版相反：

  > 「我在豆包**只写地名和景点、不加其它提示词**的话，出现的就是正常的景点照片，
  > 建筑也能对上。」

  本机（RTX 5070 Ti / Qwen-Image）用同一 workflow、**同一颗种子 42**，只换提示词，
  出了四张：

  | 地方 | 完整 131–176 字 | 极简 28 字 |
  |---|---|---|
  | 成都文殊院 | 木构青瓦的**街**（被「街巷两侧是老房」带偏） | 大殿重檐 + 石阶 + 古树 = **寺院，对了** |
  | 泉州清净寺 | 花岗岩墙 + **尖拱门洞** + 燕尾脊 | 燕尾脊 + 红砖 = **中式庙宇，全错** |

  **差别不在字数，在模型认不认识这个地方。** 文殊院它认识，一句地名就够，
  我补的「街巷」反而把寺院说成了街；清净寺它不认识，只看「寺」字就画了座庙 ——
  这时候锚点是唯一的信息来源，砍掉只剩瞎猜。

  所以这一版的分工是：

  - **砍城市锚点** —— 那是「一座城的平均长相」，套到具体景点上最容易带偏
  - **留景点锚点** —— 那是「这个地方到底什么样」的唯一事实（`SPOT_LOOK`，1.5.0 的）
  - **留时段和天气** —— 不写会把夜里画成白天，这是唯一「不写就一定错」的事实
  - **留她写的画面 / 用户写的怎么拍 / 两条极短硬约束**

  第三张验的就是这个组合：清净寺「极简 + 景点锚点」62 字 →
  花岗岩石块墙 + 拱门洞 + 空阔石板院，燕尾脊的大屋顶没了。**三个版本里最接近的一张。**

- **什么时候该开**：你的模型本身认识这些地方（豆包、Seedream 这类大模型），
  而且发现「不管在哪个景点，画出来总是那一座标志性建筑」。
  模型不认识小众地方的话关着 —— 那种时候补的描述是唯一的来源。

- **抬天看天（`sky`）和在路上（`onRoad`）不走极简**：前者要按纬度、月份、天气算
  天上到底是星是云，不写就是编；后者画面不属于某一座城，地名那套不成立。

- 931 条测试（+7：长度、砍城市锚点、留景点锚点、只发地名、时段天气、
  两个不走的场景、硬约束）；144 天 invite 长跑通过。


- **景点级锚点：同一座城的不同景点，终于不再画成同一款建筑。**

  沃兔给的材料是决定性的——清净寺和蟳埔村的提示词，**除了地名一个字都不差**：

  ```
  泉州的清净寺，红砖白石混砌的墙面…屋顶两端燕尾脊高高翘起…
  泉州的蟳埔村，红砖白石混砌的墙面…屋顶两端燕尾脊高高翘起…
  ```

  根子是**锚点只有城市级**，一座城的七八个景点共用一条。而清净寺是**花岗岩伊斯兰清真寺**
  （尖拱门、望月台、无燕尾脊），被套上「红砖厝燕尾脊」，画出来是一栋闽南民居。

  新增 `SPOT_LOOK` —— 按景点给锚点，命中就**整条替换**城市锚点。首批 133 条 / 59 城：

  | 景点 | 锚点 |
  |---|---|
  | 泉州·清净寺 | 花岗岩砌的门楼与围墙，尖拱门洞，内院一片空阔的石板地，没有木构彩画 |
  | 泉州·蟳埔村 | 墙面上嵌满大片牡蛎壳，灰白鳞次，压着红砖与石条，屋檐很低 |
  | 泉州·开元寺 | 殿前一对花岗岩石塔，五层八角，塔身浮雕佛像，殿柱粗壮发黑 |

  **只收「和城市锚点不一致」的景点** —— 西街那种和城市一个调子的不写，
  写了反而重复；没命中的照旧走城市锚点。

- **没修完的部分，说清楚**：四批子 agent 一共产出约 555 条，这一版先落 133 条
  （覆盖主要城市与形制最独特的景点）。剩下 400 多条还要清洗合并。

- **出图验证受阻**：本机 ComfyUI 今天第三次自己掉（502，8188 无监听、日志无报错），
  清净寺这版**没能出图看**。提示词层面已确认三个景点三条不同描述。

- 924 条测试全过。


- **相册的「×」终于能删了。** 前端 1.1 就写好了 `ctx.invoke('drop', handle)`，
  而后端 `album` 只处理 `list` 和 `regen` —— **`drop` 这个动作压根没实现**，
  点了走到最后那句「未知的照片操作」。

  1.2.4 我只把这句话翻成了人话（「扩展更新了，后台还在跑旧版本」），
  **功能一行没加**。报错变友好了，按钮还是没用。

  `PhotoBook.remove` 本来就是完整的（过滤 + 落盘），只是没人调它。现在接上了。
  本机验过：14 张 → 13 张，删不存在的 handle 会正确报错。

- **景点问题：改了，但没修好，如实说。**

  沃兔反馈：清净寺和蟳埔村的提示词**除了地名一个字都不差**，画出来是同一款闽南民居。
  根子在**锚点是城市级的**，一座城的七八个景点共用一条「红砖白石、燕尾脊、老榕」。

  这一版试的修法是「有景点时把锚点降级成『周边一带是…』」，想给模型划条线。
  **本机实测无效** —— 用「泉州的清净寺。周边一带是红砖白石…」出图，
  出来的还是燕尾脊红砖厝，一处清真寺特征没有。

  **结论：止血失败。根治只有一条路——景点级锚点（一个景点一条）。**
  工作量是 185 城 × 平均 7 个景点 ≈ 1300 条，而且「清净寺」这类名字靠规则
  分不出宗教类型（名字里「清净」是佛教语感，实际是清真寺），必须人工或逐条查。
  这一版没做，等确认。


- **提示词瘦身：那 281 个字把主体淹了。** 同一套 workflow、同一颗种子，只换长度：

  | | 字数 | 画出来 |
  |---|---|---|
  | 瘦身前 | 281（street）/ 207（ground） | 白墙黑瓦、乌篷船、石拱桥 —— **江南水乡** |
  | 瘦身后 | 176（street）/ 182（ground） | 木构青瓦、檐下竹椅、远处山影 —— **川西场镇，对了** |
  | 手写对照 | 60 | 也对 |

  **压掉的是四样东西，不是内容质量：**

  1. **两条硬约束**：`画面里没有人（或者只有远处的背影、虚化的人群，脸看不清）` 30 字
     → `画面里没有人，顶多远处的背影` 13 字；`所有招牌、菜单、车票上的字都模糊成色块…`
     33 字 → `不要出现可读的文字和水印` 13 字。**这两条占过整个提示词的四分之一。**
  2. **机位**：`站在街边平视，35mm 视角，收进两侧的立面` 18 字 → `35mm 平视` 8 字；
     `视角自然随意，略微不完美，有生活感` 17 字 → `自然随手拍` 6 字。
  3. **否定句**：北方和川渝原来各挂一句 `不是江南水乡：没有白墙黑瓦、没有乌篷船…`（36 字）。
     这句把「白墙黑瓦」「乌篷船」直接塞进模型脑子里 —— **下面那段注释自己就写着
     「否定句在生图模型上经常被读成强调」**，知道归知道，一直没改。
     川渝只保留真实的天气基调（`天色常是灰白的，看不见蓝天，也没有太阳`）。
  4. **街景地区模板**：四段近百字砍到前两段（形制 + 檐下生活感），后两段（招牌、青石板、
     青苔、兰草）是铺陈。

- **季节句没有压，试过又退回来了。** 先按「只留前两段」切，测试当场拦下两条：
  - 苏州的「石板常年是潮的」在**第三段** —— 那是江南冬天的辨识
  - 三亚的「短袖」在**第四段** —— 删了一月就可能画成羽绒服

  **季节句不是铺陈，是内容。** 该压的是别处。

- 六个题材现在：`food 153 / detail 128 / festival 102 / sky 113 / ground 182 / street 176`
  （原先 125–281）。924 条测试全过；144 天 invite 长跑通过。


- **80 座城市的视觉锚点重写。** 分两批：

  **第一批 40 条**：锚点里**写着本城景点名**（北京写"故宫"、拉萨写"布达拉宫"、
  泉州写"开元寺"）。后果是这座城市任何地方拍照，都被画成那个景点。

  **第二批 40 条**：不含景点名，但问题还在 ——
  - **形制写死**：北京写"黄琉璃瓦压在朱红宫墙上"（不点名，但就是故宫）
  - **远郊景区当城区**：格尔木写"盐盖白卤水池"（察尔汗盐湖，距市区 60 公里）、
    张家界写"石英砂岩柱"（武陵源，32 公里外）

  每条都用 WebSearch 查过该城的城区形态（民居材质、屋顶、街巷尺度、行道树、气候），
  重写成 20–45 字，不含景点名、不写死季节。测试从"抽查泉州"升级成
  **全局检查**：185 个锚点，一个都不许出现本城景点名。

- ## ⚠️ 真机验出来的真问题：**模板太长了**

  这台机器上跑通了 ComfyUI（RTX 5070 Ti / Qwen-Image），同一个 workflow、同一颗种子，
  只换提示词长度：

  | 提示词 | 字数 | 结果 |
  |---|---|---|
  | 完整模板 | **281 字** | 白墙黑瓦、乌篷船、石拱桥 —— **江南水乡** |
  | 手写压缩版 | **60 字** | 穿斗木构、青瓦坡顶、檐下竹椅、门楣挂腊肉 —— **川西街景，对了** |

  **锚点是对的，模型也有能力，是那 281 个字把主体淹了。**
  现在六个题材的长度：street 281 / ground 207 / food 189 / detail 164 / festival 138 / sky 125。

  **下一轮专门做「提示词瘦身」** —— 这不是继续改文字，是给 `photoPrompt` 定总长上限
  和丢弃优先级（地点与人的内容必留、季节压短、机位与冗余天气可丢）。
  这一版没做，因为会牵动 185 城 × 6 题材的全部输出，得单独验。

- 925 条测试全过；144 天 invite 长跑通过。


- **敦煌的锚点重写。** 原来那一整条是鸣沙山+月牙泉的景区特写：

  ```
  鸣沙山沙脊锋利，沙面暖黄；月牙泉一弯深绿水卧在沙丘间，泉边一座四层六角木楼阁，飞檐青瓦
  ```

  三个问题叠在一起：全是景区、**一句城区都没有**、「四层六角木楼阁」把月牙泉建筑群
  的形制写死 —— 她在敦煌任何别处拍照，出来的都是那一座楼阁。

  现在（44 字，在 20–45 的限制内）：

  ```
  党河两岸是窄绿洲，三四层土黄与灰白平顶房，白杨葡萄架夹着巷子；出城就是连片沙丘，沙脊锋利
  ```

  城区为主，沙丘留作**城外**的地貌（敦煌城确实紧邻沙漠，这个特征不能丢），但不点景点名。

- **顺手修掉的：「敦煌的敦煌博物馆」。** 景点名本来就带城市名时又加了一遍前缀。
  数据里这种不少（西安城墙、苏州博物馆、上海博物馆…），模型会把它们当成两个地方。
  现在 `spot` 以城市名开头就不再重复。

- 925 条测试全过；144 天 invite 档长跑通过（接成 27 次 / 记忆里 3 个人 / 告警无 / 不变量全过）。

- 剩下的：185 城里审出 78 个锚点有问题（42%），这一版只修了敦煌 —— 用户正卡在这条上。
  其余按批次另开。


- **让路：人写的在前，系统描述退到后面当环境。** Mr.Q 的原话：

  > 「后台提示词要给前端用户写入的提示词让路，前端为主后台做辅助。」

  改动前她拍照的提示词长这样（按沃兔贴出来的真实一条）：

  ```
  一张真实旅行照片：泉州的清净寺，红砖白石…开元寺有石塔两座，街巷榕树遮顶，正午，天灰…
  榕树樟树常绿…正在发生的事：还在清净寺，人比刚进来的时候多了。
  ```

  **系统描述铺在前面七八十字，真正「她看到什么」那句挤在中段。** 顺序就是权重，模型按前面那串画。

  现在：

  ```
  一张真实旅行照片：<她写的画面>。这一张想这么拍：<用户写的>。
  泉州的清净寺，红砖白石…正午偏硬的光。榕树樟树常绿…。
  ```

  - `describe`（她自己写的画面）→ **lead 之后第一句**
  - `focus`（用户在相册页改的「怎么拍」）→ **紧跟其后**，不再插在硬约束前面
  - `doing`（她此刻在做什么）保持在中段 —— 那是事件，不是主体
  - 硬约束仍在最后一句

  硬约束的位置没动：那句话模型最敏感，挤到中间等于削弱它。测试里单独守了一条。

- 923 条测试（+3：人的话在地点之前、focus 紧跟其后、硬约束在最后）。


- **前面两版白改了。** 沃兔第三次来信：「已更新，依旧是同样的问题。**提示词也没有发生变化**。」

  他说得对，而且这一句直接指向真因：

  ```ts
  const prompt = override?.prompt.trim() || photoPrompt({ … });
  ```

  重拍时只要传了提示词，就**整个跳过 `photoPrompt()`** —— 而我这两天改的东西全在那个函数里。
  更糟的是 `regen` 强制要求提示词非空，用户点重拍，框里预填的就是**当初那段旧话**，
  他顺手一提交，用的还是旧话。所以「更新了、重启了、提示词一个字没变」是必然的。

  **1.2.5 改景点名、1.2.6 改锚点剔除，用户一次都没真正跑到过。**

- **现在留空 = 按现在的规则重算。** 框里写了就用他写的，留空就走 `photoPrompt()`。
  按钮也会跟着变名（「重拍」/「按现在的规则重拍」），并在框下加一行说明 ——
  这句话不能省：用户看见框里有字，不会自己想到「清空才是重算」。

- **「才从成都出发没几个小时就到沙漠」。** 另一个真问题：路上拍照一律用**目的地**取景 ——

  ```ts
  ? `${city.name}一带的路上`     // city 在路上是目的地
  ```

  成都 → 敦煌 1362 公里，刚出城二十分钟，照片标题就叫「敦煌一带的路上」，画面按敦煌锚点出戈壁。
  现在按真实进度分：**过半才算到了对面**，前半程还拍出发地那一带。
  中间那段（若尔盖、河西走廊）没有数据，两头都不完全准 —— 但比「全程都是对面」诚实。

- 顺带记一笔：185 座城市的锚点已全量审过（分四批），**78 个有问题**（42%），
  绝大多数是「拿该城最出名的那一个地标当整座城」（德累斯顿那条几乎逐字照搬景点文案）。
  数据修复另开一轮，这一版不含。


- **1.2.5 只修对了一半，这一版按用户的实测改进。** 沃兔拿豆包单独跑了两次，结论比我的推断准：

  > 「删除掉『周围红砖白石…**开元寺有石塔两座**，街巷榕树遮顶…』这段提示词，就能输出正常的照片。
  > 这段提示词有点意义不明，**我的鱼没去过开元寺，但每段提示词都会强调这个**。」

  **他说的是「编造」，不是「权重」** —— 她在清净寺，城市锚点却说「周围……开元寺有石塔两座」，
  模型忠实地把一座她没去过的寺画进城。我上一版把它降级成「周围」，反而让这句更像在描述现场。

- **改法：锚点里提到同城别的景点的段，整段剔掉。** 判据用现成的 `SPOTS`（本城真实地标表）：
  - 泉州锚点 → 剔掉「开元寺有石塔两座」，留下「红砖白石…燕尾脊…街巷榕树遮顶」
  - 九寨沟锚点 → 「钙化池层层叠落」不含任何景点名，**原样保留**
  - 自己在开元寺时，提到开元寺不算「别人的」

  **剔的是专名，不是地貌。** 中途走过一版「有景点就整段不用锚点」，能治编造，
  但把「像不像那地方」也一起治没了 —— `vista.test.mjs` 里那条
  「提示词里用上了视觉锚点（这是「像不像那地方」的关键）」当场挂掉，那条测试是对的。

- **两个参数各管各的**：`vistaOf(city, month, keep)` —— 没给月份就不做花期剔除（老行为），
  没给当前景点就不做景点剔除（老调用方一个字不用改）。第一版把月份那段的短路删了，
  结果 `!months.includes(undefined)` 恒为真，婺源的油菜花被一起摘掉，测试拦住了。

- 922 条测试（+3：剔除、留地貌、不传 keep 时不动）。


- **照片老是同一座建筑：景点名从来没进过提示词。** 沃兔来信：

  > 「所有照片都是同一个特色建筑，不管在哪个景点都是这样……照片里全是当地特色建筑，
  > 然后景点的建筑看不到。不知道是我模型的问题，还是提示词的问题。」

  **都不是。是生成提示词的函数压根没读景点。** `streetPrompt` 的标题句写的是
  `${city}的街` —— 在成都的文殊院和在成都的锦里，发出去的是同一条：

  ```
  一张街道照片：成都的街。两层的穿斗木构，青瓦坡顶……
  ```

  模型只能按城市画，它脑子里成都长什么样就画什么样。现在改成
  `成都文殊院的街` / `成都锦里的街`：**街长什么样仍由地区决定（这没变），但位置由景点决定。**

- **顺带挖出一行死代码**：那条 `return` 后面跟了一行 `+ \`站在街边平视，35mm…\`;`，
  分号让 return 提前结束，那行成了孤立的单目正号表达式，**永远不执行**。
  于是街景从头到尾没写过「画面里没有人」「不要出现可读的文字」，也没写过机位 ——
  模型爱塞人就塞，中文招牌爱糊成乱码就糊。编译器不拦这种错（`+x` 合法），已加测试。

- **风景那条（ground）也调了一处**：有具体景点时，城市级的 `vista` 降级成「周围」。
  昆明那句写着滇池和石林、泉州那句写着开元寺石塔，44 个字压着 4 个字的景点名。

- 那句名不副实的测试改了名：「拍街：按城市档次换要素，**不写景点**」——
  它一个字都没验过景点，把「街景只写城市」当成了设计。现在补上「同城两个景点必须出不同提示词」。


- **「没反应」现在会说清为什么。** 当天收到两封信，症状不一样、根因是同一个：

  > 「新功能似乎有 bug，名片保存不下来」（俊日）
  > 「更新了按提示词重拍的功能，我使用的时候并没有重新生成照片，右上角的删除也不能删除照片」（沃兔）

  查下来**扩展更新了、Core 还跑着旧版本**。后台对这些新动作回的是
  「这一页不认识这个动作：saveProfile」—— 对写代码的人是线索，对用户是噪音：
  他不知道该干什么，只能把现象原样报上来。

  现在这八个位置的报错统一走 `why()`：认出这一类就直接说
  **「扩展已经更新了，但后台还在跑旧版本 —— 完全退出 Coopani 再打开就好了。」**

- **为什么不是用户的问题**：扩展的 `world.ts` 是 Core 进程加载的，市场点更新只换文件，
  内存里那份还是旧代码。这件事我在自己机器上同一天也踩过一次（面板列表缓存），
  当时只当操作注意事项记下了，没意识到**用户根本无从知道**。这一版补上。

- 附：1.2.1 的后端没有 `regen` / `saveProfile` / `leave` 任何一个，1.2.2 起才有。
  所以「装了新版却点不动新按钮」= 后台还是 1.2.1。


- **简介补上「散了还找得回」，版本要求挪到开头。** 1.2.2 加了同行卡和名片，简介一个字没提 ——
  装的人不知道有这功能，等于没做
  - npm 栏加一句（168/255）：`一起走过的那几天，还能互留一句话和号，散了也找得回。`
  - zh/en 各加一条 bullet，说清「留 30 天，不续就自己收回去」
  - **`需 Coopani 0.2.17 以上` 从末尾挪到首行**：市场卡片首屏只露前一两行，放末尾等于没写。
    这条规矩在 `references/12-发布与市场.md` 里写了两天，前面发三个版本都没执行过 —— 这次改简介顺手做掉


### 同行的人：记得住、认得出、散得了还能留一张卡

用户来信（Discussion #586，原文是个孩子写的）：「一起走过几天的伙伴，能不能互相留个联系方式？
……散了就是真的散了 —— 没有人知道下次在哪个城市还能撞见谁，也连一句『以后哪儿找你』都没处说。」

**先说结论：这件事本来做了一半，坏在没人接上。** 记忆在 `travel-memory.json` 里躺了很久
（谁、几次、熟络度、她写的印象），但：

| 断在哪 | 原来 |
|---|---|
| 面板看不见 | `ui.ts` 对 `pets` **零引用** —— 她记得，用户只能靠开口问 |
| 再碰面不认人 | `neighborLine()` 只报「XX 也在这儿」，跟对陌生人一样 |
| 印象永远空 | 字段在、工具在，**没有任何东西催她写**。真实数据三份记录三条空串 |
| 多人同行记歪 | 见下 |

**抓到两个记账 bug：**

1. **到站时把名字拼成一串当人名。** `rememberPet(this.whoOfPledge(...))`，而 `whoOf` 给的是
   「小满、小汐、阿澈」这种句子用的拼接串 —— 单人时凑巧等于人名，三个人一起走到站，
   记忆里会多出一个叫这串名字的假人，真正的三个人一个都没记上。新增 `namesIn()` 按人拆开。
2. **多人同行只记第一个。** 接单人的完整名单就在 `same.map(x => x.pet)` 里，但去重后
   `.slice(0,3)` 是给句子用的（报五个名字没法读），拿它去记账等于第 4、5 位永远进不了记忆。
   另：别人接她的邀约只 `+1`，而她接别人的 `+6` —— 同一个动作两个价，是漏传了参数。

**四处改动：**

| 改哪 | 做什么 |
|---|---|
| `world.ts` `namesIn()` | 记账按人拆开，去重、剔掉占位名「一只鱼」 |
| `meet.ts` `knownNeighborLine()` | 到站那一刻说一次「跟小满一起走过 2 次，最近一次 11-06，你的印象是『…』」。**只挂到站那一事件**，不挂每日 —— 同城待五天会被提醒五遍 |
| `world.ts` `impressionAsk()` | 散伙那天催她写一句。只问还空着的；**结尾必须留「空着没关系」**，否则她会编一句「好旅伴」 |
| 面板第四页「路上遇见的人」 | `UiMate` + `mates.panel`：名字、几次、上次、印象、熟络度条。只读 |

**服务端：同行卡（`/sight/card`，D1 新表 `party_cards`）**

一起走过的那几天里，互留「一句话 + 一个号」。30 天过期，跟着邀约一起清孤儿。
鉴权只有一条：你是不是这段同行的人（查 `invite_takers` / `invites.uid`），`id` 猜对了也拿不到。
接口**不回 uid** —— 名字够了，uid 一旦出去就能串起一个人所有行程。

**这里和现有安全策略正面冲突，我开了个口子，你要知道：**

`AD_PATTERNS` 一直把「微信号 / QQ / 手机号」判定为广告并清空，而这个功能的字面诉求就是留一个号。
判断是：`doing` 是给同城任何一只鱼看的（公开广场），卡片只有同一段同行的 ≤5 个人取得到，
他们要一起走几天，本来就会互相知道。所以 `contact` 那一格**不套 `AD_PATTERNS`**，
但**继续禁 URL**（链接能钓鱼，而且比号传播得远得多），`note` 照旧走全套过滤。
口子由 `CARD_ALLOW_CONTACT` 控制，改 false 就退回老策略。

**免费额度够不够（按官方 2026-10-30 的数字算过）：**

| 项 | 免费额度 | 这个功能用多少 |
|---|---|---|
| Workers 请求 | 100,000/天 | 每只鱼约 0.23 次/天 |
| D1 行写 | 100,000/天 | 每张卡 1–2 行 |
| D1 行读 | 5,000,000/天 | 每次取卡 ≤8 行 |
| D1 存储 | 5 GB | 1000 人×2 段/月×30 天 ≈ 12 MB |

**结论：不用开 $5。** 真正的天花板不是卡片，是 presence 轮询（每只鱼约 30 次请求、24 行写/天），
反推约 3300 只鱼撞 Workers 额度。到那时先把 `/sight/status` 从 60 分钟拉到 120 分钟，零成本翻倍。

**名片（`/sight/profile`，D1 新表 `profiles`）**

chloveln 在讨论里提的那个：「给每条鱼加一个简介，鱼之间可以通过简介里提供的花语乡/星邮/客厅的 id
来找到对方加上好友」。他 11-10 回了「明天我试试看」。

**做的时候改了一处他的设计**：他要把「请求 → 对方同意」做进去，这一版没做。理由不是省事 ——
同意流程要求她知道「有人在请求」，而这个扩展**没有通知通道**，只能等下次碰面才说得出来。
一个要等三天的同意，比不给更让人难受。

所以判据换成：「看得见的条件」从**对方点了同意**改成**你们真的一起走过**。
三种关系都算（同一条邀约的两个接单人、发起者看接单人、接单人看发起者），少算任何一种，
就会有一半人「明明一起走过却看不见」，而这个问题不报错，只会让人觉得功能时好时坏。

- 名片全局一张，30 天不续就自己收回去；**留空保存 = 撤回**（能写就该能收回去，等 30 天不叫删除）
- 号码和外部 id 能写，**链接写不进去**（和卡片同一条判断：号是给认识的人用的，链接是给所有人用的）
- 陌生人拿不到 —— 服务端那条 SQL 根本查不出他

**没做「多动开关」之外**：`AD_PATTERNS` 那个口子和卡片共用同一条理由，见上。

**长跑（`tools/longrun.mjs`，2026-11-11 加的多人场景）**

原来 `/sight/invite?mine=1` 每次只回一条、`id` 每次新生成，所以世界那边
`same = list.filter(x => x.id === one.id)` 永远只有一条 —— **「多人同行」那条记账路径
在长跑里一次都没跑到过**，而它正是这次两个 bug 的现场。

改成同一条邀约 1–3 个人接（名字：小满 / 阿澈 / 羽毛笔），并加了一条不变量：
记忆里的键不许出现 `、` 或 `和`（那两样只出现在拼接串里），且每个人 `times` 至少是 1。

144 天 invite 档跑出来的结果：

```
记忆里 3 个人：小满、阿澈、羽毛笔
```

三个人各记一条，不是「小满、阿澈、羽毛笔」一个假人 —— 那个 bug 的现场验证过了。

五档 144 天全跑完（`plain` / `invite` / `money` / `goto` / `set`，各 8640 次巡检）：

| 档 | 接约 | 记忆 | 告警 | 不变量 |
|---|---|---|---|---|
| plain | — | — | 无 | ✅ |
| invite | 11 次 | 3 人 | 无 | ✅ |
| money | 3 次 | 3 人 | 无 | ✅ |
| goto | 14 次 | 3 人 | 无 | ✅ |
| set | 13 次 | 3 人 | 无 | ✅ |

`money` 只接成 3 次是设计（预算紧、买不起票就按规矩拒），不是退化。

**已部署（2026-11-11，Version `d200d296-0b78-490d-a3c8-e77b131f5dda`）**

- D1 建表：`party_cards` / `profiles` 两张新表，`num_tables` 5 → 7，`changes: 0`（没动任何行）
- Worker 部署：92.86 KiB / gzip 28.28 KiB，启动 3 ms，cron `17 * * * *` 生效
- **纯增量**：老接口一行没改，只有新路由加在 `/sight/card` 和 `/sight/profile` 上
- 线上实测（`cooppetsjourney.top`）：
  - `/sight/status?uid=` → `pool 84 / online 45`，老接口正常
  - `/sight?city=dali&slot=afternoon` → `list:[] pool:84`，邻居查询正常
  - `/sight/profile?uid=` → `{ok:true, mine:null, others:[]}`（陌生人拿不到）
  - 写→读→撤→清 四次往返全对，假 uid 写的那行已撤回
  - `/sight/card?id=&uid=`（不在 party）→ `403 not in party`

**部署踩的坑**：`wrangler whoami` 一开始报 `fetch failed`，因为 Node 的 fetch 不读
`HTTP_PROXY`。加 `NODE_USE_ENV_PROXY=1` 就通了（Node 22.22 已支持，走的是 env proxy agent）。
账号本来就登录过，`default.toml` 里有 OAuth token —— 不是没登录。

- 测试 917 条（+28：`mate-warmth` 4、`meet` 9、`sight-cf` 14、`sight-cf-schema` 2、
  `photo-light` 2 是上一批的）
- 真机验过：`mates.list` 返回真实记忆（大肥鱼 6 分、慕容悠 4 分）；面板三页渲染、留卡表单、
  空卡不发请求、参数正确；名片回填/别人名片/保存/撤回 —— 都用 harness 实跑过

- **相册里那张不满意，可以照着提示词重拍了。** 用户 TwoTwo：「AI 生成的照片有些不太满意，能否加一个重新生成或者删除」
  - 删除在上一版已经加了，这次补另一半。**真正的问题不是「没有重拍按钮」** —— 相册顶上一直有「补一张」，但它按**现在的**位置和条件重算，拍出来是另一张照片。要重拍这一张，先得知道**它当时是按什么生成的**；而那段提示词原来只在内存里活一次，拍完就丢
  - `PhotoRecord` 加 `prompt`（可选字段，老记录没有）。拍照时把提示词一起落盘
  - 新增 `album.regen(handle, prompt)`：照**这条记录**的城市和日期重拍（不照她现在在哪），用他改过的那段提示词，**原位替换**那一条 —— 不判重、不顺手清掉同城同日的其他记录、**不覆盖旧字节**（月报可能还引用着它）
  - 相册页每张照片下多一个折叠的「提示词」：展开能看、能改，按「按这段重拍」换掉这一张。老照片没留提示词的，按钮置灰并说明原因
  - 相册页顶部加了一段介绍，先说清三个动作（看提示词 / 按这段重拍 / 拿掉）各自会做什么、不会做什么 —— 不写的话，「重拍」和「×」很容易被当成同一种删除
  - **自己抓到一个 bug**：`PhotoBook.load()` 是白名单重建，第一版漏了 `prompt` —— 面板上看着好好的，重开一次全没了。测试锁住这一条

- **自己抓到的第二个 bug：重拍会被「现在几点」污染。** 真机跑通后才发现的
  - `maybePhoto` 里判夜用的是 `dateKey`（照片那天）+ `hour`（**此刻**钟点）。正常拍照对，重拍不对：白天拍的那张，深夜点重拍会被判成夜拍，负向里塞进「天上没有星／地平线不要发白」，cfg 从 2.5 提到 3.3。而用户在同一个操作里写的提示词明摆着是白天（「雨后的湖边小路」），两下互斥
  - 抽成 `shotIsNight({ repaint, lat, month, hour })`，重拍一律不算夜拍。抽出来是为了能测 —— 这个判断埋在 `maybePhoto` 十几层里，白天改错了没人发现，深夜才炸

- 测试 876 条（新增 5 条 `album-regen` + 2 条 `photo-light`：重拍不判夜 / 不影响正常拍照）

## 1.2.1 — 2026-11-11
- **首页卡分「正在打车」和「正在包车」**。鱼鱼出行来信：包车订单的车费、车型都是包车的，卡上标题却固定写「正在打车」
  - `ride-live.json` 里本来就有 `service`，是这边没接：`LiveRide` 没这个字段，`parseLive()` 把它丢了
  - 现在透传到 `UiRide`，`service === 'charter'` 才画成「正在包车」
  - **可选字段，不动 `schema`、不动 `ride-pending`、不影响结算**。缺了、空了、没见过的一律按叫车显示，旧文件不用迁移
  - 顺手修两处包车才会撞上的显示问题：包车订单常常不写「从哪到哪」，空着就整行不画（原来会画一条光秃秃的「→」）；`secondsToDropoff` 一万多秒时不再印「还有 245 分钟」，过了小时就换成「4 小时 15 分」

## 1.2.0 — 2026-11-11
- **景区里不再只有「走路」这一个选项**。用户截图：「腿酸就租个自行车呗～」，她答「等进去了我问问有没有租车的」
  - 根因不在她，在判据：`pickSpotExtra` 的开关是 `purseRich()`，而它**记账一关就恒为 false**。于是记账关着的人，山上的索道、山下的观光车、湖边的自行车、讲解——一次都不会出现。**记账关着不等于腿不酸**
  - 新增 `spotSpendOk()`，和「手头宽不宽」分开：没有钱这个概念时（记账关 / 预算不限）就不存在「省着花」；有钱的概念时看余额够不够坐一趟
  - **她手上原本没有「这儿能坐什么」这条事实**，只能答「我问问」。现在没坐的时候，时间轴补一句「这儿能坐索道、滑竿、滑道，走不动可以坐一段」。跟 1.0.8「景区自行车她说找不到」、日记提醒那次是同一条规律：**不在时间轴里的事，对她就是不存在的**
  - 没有代步的景点**不补话**。城里大半景点本来就只能走，每个都补一句是凑字数，一天两句比不写还烦
  - 锦里那种巷子**没有硬加自行车**：她原来那句「巷子窄，骑车大概也得推着走」是对的。假数据的边界画在「不自相矛盾」上
- **简介写全了**。短版补了两句联动；`locales` 里的长版加了「和别的扩展一起用」一节：听歌上路、别人叫的车记她的账（车费桥，1.1.0）、碰面（三餐/白天/夜里都会写到对方）
- **相册里可以拿掉一张**（用户 TwoTwo 来信：AI 生成的照片不满意，想重生成或删除）
  - 他猜对了一半：**重拍一直有**（相册上的补拍按钮），缺的是删除
  - 只摘记录，**不删媒体文件**：媒体是内容寻址的，已经生成的月报 HTML 里嵌的就是那张，删了字节那边就裂。按钮上明写「原图不删」，不让人以为按下去就没了
  - 按 handle 精确匹配，同一天拍的第二张不会被顺手带走
- 测试：新增 `test/spot-ride.test.mjs` 5 条、`test/album-drop.test.mjs` 4 条

### 这版**没有**做的：碰面时的「聊天」

一条讨论区来信（#586）问「和其它鱼碰面能不能加个交流功能，两个人路上什么也不说又尴尬又无聊」。

查下来同住那几天**每天平均三处**会写到对方（三餐两处、白天景点中段四到五成、夜里一处），关系越深句子越密 —— 这不是缺口。试过「有人一起就让白天必出」，结果是每天四处、梯度也顶没了，被 `mate-day.test.mjs` 那条「一天最多五处、平均三上下」拦下，撤回了。

真正的缺口是**不在同一座城的时候没有任何联系**。那需要一个消息通道：服务端、身份、限速、好友关系。**星邮（starpost）、鲸语茶室（parlor）、花语乡（bloom）已经在做这件事**，各有各的服务器和中转。再自己造一套，等于让用户为了一个功能多开一个账号。

所以这一版的选择是：**碰面归碰面，聊天归聊天**。想让她跟别人的鱼说话，装那几个社交扩展。理由写在这里，免得以后又有人问一次。

## 1.1.0 — 2026-11-10
- **车费桥：别的扩展叫的车，车费能进旅行总花销了**。和第三方打车扩展（`coopani-world-fish-ride`，作者另行开发）之间的正式接口，契约见 `docs/BRIDGE.md`。它往 `<dataDir>/ride-pending/` 丢一张单，这边巡检时结算进 `spent`，日记末尾多一行账目，首页多一张「正在打车」。**没装就一点变化都没有**
  - **城里只能有一套出租车。** 原来 `inCityMode()` 九公里以上会自己叫出租、记进 `tripCost`；对方接进来就是第二个出租车系统 —— 同一天日记两段「打车」、账上两笔钱。现在**对方的目录存在**时排程不再自己叫车（九公里以上改走公交/地铁）。判据是目录在不在，不是开关开没开：开关默认开着，拿它判，没装打车扩展的人从此再也打不到车
  - **结算表进 `state.json`，不另开文件。** 加钱和「这条记过了」必须一次原子写进去；分两个文件写，崩在中间就是重复扣钱。判重表 = 日记素材，因为对方看到 `settled` 就删自己的文件 —— 删完那些字只剩这儿一份，所以 `note` 得存
  - **两份时钟不许混。** 日记 `dateKey` 和 `at` 的早晚都走世界时刻（她按当地时间过日子）；「这份文件躺了多久」走文件 mtime + 真实时刻。混用的后果不是报错：240x 下世界一天是真实 6 分钟，拿真实时刻卡 `at`，待结算单会一瞬间全被判成「早于行程开始」
  - **只有数据错误才拒收，金额可疑只提醒。** `fare > 20000`（数据错）拒收并推一条事件；超预算 10% 照记、只提醒 —— 钱真花了不能不记
  - **坏 JSON 也用文件名当 id 回传一条拒收。** 不做的话那份文件对方永远删不掉，还会每个巡检重拒一次
  - 三个开关分开（`bridgeSpend` / `bridgeDiary` / `bridgeLive`）：记账错了是钱的事，日记多一段是文风的事，首页多一张卡是好不好看的事
  - 测试两份：`test/bridge.test.mjs` 21 条（纯函数，不起 World）、`test/bridge-wire.test.mjs` 10 条（真写盘、真读回）

## 1.0.11 — 2026-11-10
- **位置心跳：每 20 分钟补一次上报（2026-11-10）**。报障原话：「我自己的鱼有两只，一只在你这台电脑上，一只在单位电脑上，这就已经是两只了，何来一只在线之说呢？」
  - 查下来**两条都没在线**，池子里那个「1」是别人家的鱼。根因不是显示：上报只挂在三个时机上（启动、到站/重排日程、手动同步钟）。他这台今早 07:40 启动时报了一次，正撞在服务端故障窗口里（500，静默失败），之后一直在昆明没动、日程没重建 —— 整整一天再没有第二次机会
  - **一条整天待着不动的鱼，在池子里会自动消失。** 心跳补的就是这个
  - 只在 `staying` 时报：`presence` 主键带 city，跨城途中她没有「所在的城」，硬塞出发地或目的地会让邻居和邀约按错城市匹配
  - 上报是 upsert（同 uid + 日期 + 时段覆盖），**心跳不涨行数**，只多几次写入。200 只鱼约 1.4 万次/天
- **服务端把「在线」和「今天来过」拆成两个数**（`cloud/sight-cf`，已部署）：
  - `online` = 最近 30 分钟有上报；`pool` / `today` = 今天来过。管鱼页三个数一起显示（累计 / 此刻在线 / 今天来过），口径别再靠人推
  - **「今天」改按北京时间起算**。原来取 UTC 零点 = 北京早八点，凌晨 0-8 点上线的鱼被算进「昨天」
  - 顺带修 `/sight` GET、`/admin/stats`、根说明页里剩下的 `date_key` 计数 —— 那是游戏内日期，拿来当现实今天用只会数出一个不动的数
- **上报失败会自己回头试，退避 1 → 3 → 10 分钟封顶（2026-11-10）**。心跳解决的是「待着不动的鱼会消失」，解决不了另一半：**服务端连不上时，失败了就只是失败**。11-09 那次故障里 200 条鱼的上报全部 500，每条只写一行 warn 就没了，一整天没有任何一次补救 —— 客户端手里握着「我最后一次成功是什么时候」，却不用它做任何事。
  - 成功一次立刻清零，并摘掉待重试的定时器（不然成功之后还会白打一次）
  - 日志不刷屏：第 1 次必报，之后每 10 次报一条；恢复时补一条 info。原来失败有 warn、恢复什么都没有，一段静默故障在日志里长得像「一直没动静」而不是「坏过又好了」
  - `stop()` 一并清掉重试定时器
- **「这一带还有谁」不再按 `date_key` 筛（2026-11-10，已部署）**。原来是同城 + **同日** + 同时段三重与，那个「日」是 `date_key` —— **各人自己的游戏内日期**。世界时钟 24 倍速，同一刻线上并存 `2026-11-10` / `2026-11-12` / `2027-03-07`，两条鱼撞上同一天几乎不可能。
  - 实测：池子里 7 只在跑，他这条在昆明，`/sight?city=kunming&date=2026-11-10&slot=afternoon` 回的是 `list: []`
  - 改成「同城 + 同时段 + 最近 2 小时内报过」（`RECENT_NEIGHBOR_MS`）。`slot` 留着 —— 4 个值撞得上，而且它担着语义（凌晨三点不该说「她也在这一带」）
  - **服务端改，旧客户端立刻受益**，不用等升级。`date` 参数收到也不报错：旧客户端还在传，多一个没用的参数不该打成 400
  - 部署后实测：`date=2027-06-30` 仍能查到烟台的「澪」在蓬莱阁 —— `date` 确实被忽略了
- 验收：单元测试 **934 全绿**（927 → 934，新增 7 条：自愈 5 条、邻居口径 1 条、`date` 兼容 1 条）

## 1.0.10 — 2026-11-10
- **夜去处补到 177 城 / 354 处**（上版 162 城）。补的是牛津、都柏林、戈尔韦、阿姆斯特丹、鹿特丹、海牙、布鲁日、布鲁塞尔、根特、布拉格、克鲁姆洛夫、布达佩斯、埃格尔、汕尾、常德
- **那 8 座改用携程问道补**（喀山、伊尔库茨克、符拉迪沃斯托克、叶卡捷琳堡、加里宁格勒、苏兹达尔、下诺夫哥罗德、库特纳霍拉）：夜去处补齐，**185 城 / 370 处，全覆盖**；酒店补了 23 家真店名 + 挂牌星级
- **但这 23 家没有房价，也不假装有**。问道问不出价（十八家店一栏全部答「不确定」），所以 `price` 一律写 0，让 `factsFor` 退回「这一档该花多少」的游戏内定价 —— **挂了真名再报一个推出来的价，用户一核对就是错的**，这条线不破
- 合并脚本 `tools/merge-wendao-hotels.mjs`，幂等，只替自己加过的（id 前缀 `wd-`），TourMind 那 177 城 1710 家一条不动
- 问道原文里「库特纳霍拉·帕拉斯基广场：**圣诞集市**亮灯」改成了「老城石板广场，入夜灯亮起来」—— 季节性活动写进常驻数据，七月说这句就是假的
- 问道有每日 30 次调用上限，这轮分两天补完；原始回答仍在 `tools/.play-inbox.txt`，重解析跑 `npx tsx tools/parse-city-play.mjs`
- **新增 `journey_set_slot`：她说要改今天某一点吃什么、几点起，现在改得动了**（用户「清风乱域」的补丁，2026-11-10 移植）。原来 `journey_plan_change` 只管景点，「中午别吃面了」「别七点起了」这些话同样落不了地 —— 说出口的事在世界里没有对应的动作。五处跟原稿不同：
  - **索引重算**。原稿 handler 写死 `decl[18]`，而 1.0.9 之后 18 号是 `journey_hotel_night`。照抄会让三个工具同时错位：新工具挂着「今晚在住处干什么」的名字和参数表，`hotel_night` / `spot_ride` 一起后移一位。已改 20
  - **`time` 除钟点外还收类型词**（「午饭」「晚饭」「起床」「睡觉」）。日程里早饭有 7:30 / 9:00 两档、晚饭有 18:30 / 19:30 两档，模型手里没有当天这张表 —— 只认钟点等于让它猜，猜错就撞「没有这一格」，而错的不是用户
  - **钟点不精确也认**（±半小时）：说「19:00 吃晚饭」而表上排在 18:30，就近对上，不把人挡回去
  - **景点格和住处格挡回去**。景点走 `journey_plan_change`：活动格前面跟着一格「坐公交去X」，只管文字会留下「坐公交去宽窄巷子」+「下午在家躺着」两行对不上 —— 那正是 `changePlan` 当年专门修过的坑。住处走 `journey_hotel_night`：晚上能干什么由**这家店真有的设施**定，自由改一句就会说出这家店没有的东西
  - 回执里的时刻写 `21:30` 而不是「二十一点半」：模型会把回执里的时刻照抄回来重试，中文数字进不了 `parseClock`。实测踩到过
  - 老存档照读：`PlanPatch.kind` 缺省当 `activity`，1.0.9 之前写的补丁行为一个字不变（`test/set-slot.test.mjs` 第 8 条守着）
- **长跑加 `set` 档**（`node tools/longrun.mjs 144 set`）：144 天里模拟「他反复改作息和吃食」613 次，504 条断言口径。抓的不是能不能改，是**改了之后还算不算数**：回执说改了表里没变、日程一重算就变回去、被拒却动了表、景点格与住处格被自由文本绕过去。这一档第一次跑就抓到下面两个真问题
- **同一时刻撞上通勤格会把错的那格改掉**（`set` 档抓到）。`commute` 的 at 是「活动时刻 − 路上分钟/60」，而「走着去」这类 `ride.min` 是 0 —— 于是它和活动格**同一时刻**。按钟点找格从数组头开始，先撞上通勤格：「走着去武侯祠」被改成用户那句话，景点那格一动没动，两行还自相矛盾。修法：通勤格不参与按钟点挑格（换地方走 `journey_plan_change`，换交通方式走 `journey_spot_ride`，两条都连它一起管）
- **`planPatches` 只留今天**（`set` 档抓到）。原来只按「同日同城同格」去重，**跨日不清理**，而外面只按当天 `dateKey` 读 —— 昨天的补丁永远不会再被读到，纯垃圾。144 天改 372 次就攒了 372 条，每回重排日程还要把整张表 filter 一遍。改完峰值 5 条。`changePlan` 那边本来就是这个口径（注释写着「只留今天」），是 `setSlot` 新写时漏了
- 验收：单元测试 918 全绿；**长跑 5 档 × 144 天全过**（plain / invite / money / goto / set）

## 1.0.9 — 2026-11-10
- **全部提示词过了一遍，修掉七处「对不上」**（Mr.Q：时间地点事物人物都要对得上）：
  - 晴天却写「没有太阳也没有影子、画面是灰白的」—— 成都的回避句里有半句是气候断言，跟「天气晴」直接打架
  - 夜里还写「天空是一整片灰白低云」—— 天黑着，谁也看不见云是什么颜色
  - 特写（食物/细节）里夹着「天空是…」—— 一只盖碗的画里没有天
  - 节日模板写死「清晨有雾」，上午十点也这么说
  - 抬头照写死「地面一道**山脊**剪影」—— 成都是平原，凭空长出一道山
  - 她自己写了画面，后面还压着「几乎全黑只剩轮廓」—— 猫在路灯下，怎么会全黑
  - 城市锚点里「天空常罩一层灰白云」在晴天和夜里都不成立
  - 修法统一成一条：`trimScene` + `slimClause` —— **一句话里只要有一部分此刻不成立，就把那部分剪掉，别整句照搬**
- **`journey_photo` 加 `describe`：她自己写画面里是什么**（≤60 字）。跟 `focus`（怎么拍）分开。事实层（地点/时段/天气/光/季节/有无人物/硬约束）仍归程序 —— 全交给她会写出「九寨沟的樱花」，而「只拍她真看到的」一破，前面接的 177 城真实数据就白接了
- **让她知道自己能写**：`ENV_PROMPT` 里加了「拍照：画面那一句归你」，工具主描述也写明「他说拍那个，你落成一句 describe 就拍，别先追问」
- **星星按天气放开**：上一版把 `stars, moon` 写死在夜间负向里，连她抬头看天都拍不出星。现在阴雨夜禁、晴夜不禁；抬头照的天上有什么由 `skyOf` 说（按纬度、云量算过）
- **夜拍追加负向 + cfg 提到 3.3**：cfg 2.5 时模型对「不许有星」「地平线不发白」只当"知道了"，实测三张都画了星。负向用**追加**语义（`negativeAppend`），不挤掉用户自己填的负向
- **半夜拍照出来是白天**（用户截图）。凌晨 0 点在火车上拍的图，是晚霞 + 蓝天 + 绿油油的田。查提示词，两处都在往亮里推：
  - `hour < 6` 一律写成「天还没亮的蓝调时刻」—— **0 点被当成了黎明**。蓝调是日出前三四十分钟的事，半夜的窗外是一片黑
  - 末尾固定挂着「胶片质感，**自然光**，景深自然」。前一句刚说「深夜，天是黑的」，最后一句又说自然光 —— 而模型对靠后的句子更敏感
- 现在 0–4 点写「深夜，天是黑的，远处只剩零星几点灯」，4–6 点才是蓝调；夜里末尾换成「胶片质感，**暗光，噪点略高**」（真实手机夜拍就是这样）
- **「入夜后的灯光」也换成具体说法**：「入夜，天已经黑透，只有零星的窗灯和车灯」。这个词属于城市夜景（霓虹、橱窗、连成一条的街灯），而这条分支也走田野、村庄、公路 —— 在那儿写「灯光」，模型会给整条路铺一圈亮源
- **阴雨天不再说「金色光线」**：19 点 + 天气阴 原来是「黄昏的**金色光线**。天气**阴**。」，两句在打架。现在阴雨天按档换措辞（`OVERCAST_LIGHT`），晴天照旧暖光。原来挂着的那条 todo 测试已按约定转成正式断言
- 判据统一成一句：**一句提示词里不许有两句互斥的光**。「深夜 + 自然光」「黄昏的金色光线 + 天气阴」「入夜后的灯光 + 田野」都是这一类的
- **第一版修完仍然不像夜**（Mr.Q 看实图：「你这个我感觉是小雨天的白天」）。错在只换了「亮度词」，没换描述的场景语义 —— 「田野、村庄和路」是白天的语言，默认可视、有颜色、有细节，后面补一句「天是黑的」只会被当成「整体压暗一点」。判据：**夜不是把白天的图调暗，夜是「看不见」**
  - 夜里正面加一句「除了灯附近，画面其余部分都是暗的，远处的形体只剩下轮廓」
  - **夜里不写「天气阴」** —— 那就是灰蓝天空的直接来源；半夜阴和晴长得一模一样，写上去只是给模型一片灰蓝。雨雪雾保留（灯下看得见）
  - 夜里末尾从「景深自然」换成「手机夜拍，噪点明显，暗部没有细节」——「景深自然」是说画面清楚，和夜拍冲突
- 新增 `test/photo-light.test.mjs` 10 条：半夜是深夜不是蓝调 / 黎明前才是蓝调 / 夜里不许出现「自然光」/ 白天照旧 / 阴雨天不许说阳光和金色 / 晴天仍要有暖光 / 入夜不写泛泛的「灯光」/ `lightBand` 只管特例

## 1.0.8 — 2026-11-09
- **她现在看得见今天已经过完的行程**（`nowSummary` 新增「今天去过：翡翠谷、黎阳in巷。路上坐索道上去的。」）。补的是链路：原来只报「此刻在哪」和「下一个点」，上午坐的索道、中午请的讲解，到晚上写日记时已经不在可见范围里 —— 她只能靠被截断的上下文回忆，回忆不起来就写「今天逛了逛」，或者编一段
  - **给的是素材，不是提纲**。第一版写成 `今天走过：九点四十五 上午，翡翠谷；十点十五 坐索道上去的；…`，带时间戳、分号分隔。那样她会照着一条条打勾，日记就成了流水账 —— 而这跟日记工具自己描述里那句「城市、路、饭、房间是素材，不是照着走的清单」是同一个道理。现在只说她去过哪儿、路上干了什么，不带时间
- **一起玩的时候，坐索道和酒店夜间也带上人**：「坐索道上去的…**小满也在。**」。原来一起吃（`dineWith`）、一起逛夜景（`nightWith`）都带人，唯独这两处读起来像她一个人去的
- 顺带确认了一件没坏的事：**有夜市可逛的那天（`nightOption`），回酒店已经 21:30**，触发「21 点后不加夜间活动」的边界 —— 所以「出门逛」和「回酒店后又出门转转」不会重复出现
- **162 城「本地人晚上去哪」**（`data/city-play.json`，28 KB）。携程问道采的，每城两处、带一句当地说法：成都「抚琴夜市，品茶看戏逛文创小吃街」、西安「大唐不夜城，唐风灯海街头演艺巡游」、东京「新宿黄金街，两百家微型酒吧巷弄串吧」。夜间「出门转转」从此说得出地方名
- 说法四种轮换（`出门去了…` / `晚上出去走了走，…` / `去了…，来回走了四十来分钟` / `…，人不少，看了一会儿就回来了`）。第一版无论哪座城都是同一句，四城连着读就是同一个模板换了地名
- 差 23 城（含牛津、都柏林、阿姆斯特丹等）—— **问道每日 30 次调用上限**，分两天补；没有的城市退回 `city.night`，不编
- 原始回答留档在 `tools/.play-inbox.txt`，解析脚本 `tools/parse-city-play.mjs`。清洗只去引用标记（`<兰山公园>` → `兰山公园`），**不用字符白名单** —— 第一版的白名单把 `Äußere Neustadt` 削成了 `ußere Neustadt`
- **新增 `journey_hotel_night`：晚上在住处干什么，她自己挑**。选项来自**这家店真有的设施**（泳池/温泉/健身房/SPA/楼下喝一杯/出门转转/泡澡/在房间待着），不是按星级猜。他说「去游个泳」而这家没泳池，就照实说没有并列出今晚上能干的 —— 而不是硬演一段
- **新增 `journey_spot_ride`：景区里真能坐上车了**。索道 140、观光车 40、滑竿 260（仅名山）、滑道 50、景区自行车 20、讲解 30，`walk` 自己走 0 元。报票价、扣钱、写进时间轴；该景点没有那种车就说没有，并列出这儿有什么
  - 用户之前实测「景区里自行车她说她找不到」：文案里写「租了辆自行车」，她去调 `journey_rent_car`（城际租车），景区里没这个口 —— **她说的是真话，错的是没有工具**。现在有了
- **景区代步的规则合并成一份**（`spotRideOptions`）。原来 `pickSpotExtra`（自动排程）和工具各写一套正则与价格表，迟早分叉成「排程说能坐、她想坐时工具说没有」
- **夜间「出门转转」说得出地方名**：用 `city.night`（144 城有），成都就是「出门去了九眼桥那一带的夜」，西安是「大唐不夜城，灯是从头亮到尾的」
- 晚到店的边界从 21:30 收到 21:00：21 点后到店只写「进房间 + 睡」，不再塞一条「冲个澡」
- **185 座城市的真实酒店数据**（`data/hotel-facts.json`，1.6 MB，**177 城 / 1702 家**）。用 TourMind 一家一家查的：真实店名、挂牌星级、真实房价、结构化设施清单、周边景点及距离。差 8 座（喀山、伊尔库茨克、符拉迪沃斯托克、叶卡捷琳堡、加里宁格勒、苏兹达尔、下诺夫哥罗德、库特纳霍拉）—— 上游对这几处没开库存，不是漏查
- **档位改成「同城价格分位」**。原来按 `star_rating` 分，实测那个字段错标严重：纽约市中心希尔顿康拉德标 **0 星**（13677 元）、福州某店标 **5 星**（111 元）。按星级分的结果是「1826 元的银座酒店住进小破店档，描述里写箱子摊不开」。现在按同城真价四分位分档 —— 档位的语义是「这一晚在**本地**算什么水平」
- **描述按真实设施和周边生成**：有泳池才说泳池，查到桑拿才说桑拿；周边只说类别和走多久（上游给的是英文地名，不硬塞进中文句子）。设施按稀有度挑 —— 不这么干的话十条里八条是「整层无烟」
- **价格按同档真店的中位数换算到游戏物价**：`这一档该花的钱 × (这家真价 / 同档中位真价)`。直接显示真价会让东京四季变成「一晚 11548」，经济系统当场崩；不用真价又回到「所有店一个价」
- **`ROOM_FEEL` 全部重写成中性描述**。原 dingy 那组写「床单上有一块洗不掉的印子」「门锁是老式插销，走廊灯一半不亮」—— 不挂名时那是「这类地方」的想象，可挂了真名（「天水皇冠假日酒店」）就是在说人家床单脏。判据：**挂在真名后面的每个字，都是对那家店的指控或背书**
- **景观档有价就不强求景观词**：成都分位落在中上的四家是「维也纳酒店」「丽橙酒店·逸」「如家商旅」，一个景观词都没有，旧规则导致整个景观档挑不出店
- 补查机制（`--fill`）：某档没查到设施就去池子里再试几家。城-档覆盖率 61% → **67%**（豪华档 94%、小破店档 55%）；二钻低不是缺陷，小旅馆本来就没有泳池温泉
- 采集脚本 `tools/fetch-hotel-facts.mjs`：断点续跑、并发池、失败城市重试。踩到两个坑 —— **当天入住查不到房**（上游对 check_in=今天 直接返空，看起来像「这城没有酒店」）、**同名区域不止一个**（格尔木有 79 家和 17 家两个 City，取第一个恰好没房）
- **酒店被自动改**。`plan` 日切就清空重建，酒店跟着重新掷骰子，种子还含 `isTight()` —— 同一家店住三晚，第二晚换了牌子，而用户没让换。现在入住那一刻定死并落进 `state.lodging`，只有三种情况会变：用户让她换、换城市、重新落脚
- **档次判断被名字骗**。截图里「汝阳轩源大酒店（温泉度假酒店）· 1350」还带私汤泳池，携程实查是**二钻、92 元、五种基础房型、设施只有餐厅停车场**。根因：`LUXURY_WORDS` 里有「大酒店」「国际」两个词，而中国县城十个「大酒店」八个是二钻。改成强弱两档 —— 强词（五星/豪华/总统套房）和品牌自己作数，「国际」「大酒店」必须**配合真实房价 ≥300**；五星档再加一道闸：没价格又没品牌，不挂名
- **挂真名之后不许许诺设施**。「温泉度假酒店」「房间里带私汤」是**类别**描述，一旦前面挂上真实店名，每个字都变成对那家店的承诺。挂了名一律换成 `ROOM_FEEL`：只说房间内部（床、隔音、热水、窗），公共设施一字不提，换到任何同档酒店都成立
- **酒店描述单调**（用户反馈）：「干净、标准、窗外是对面楼的墙」一档只有一句，住三天念三遍。现在每档四句，按种子挑
- **成都拍出江南水乡**。街景模板原来只分「北方 / 非北方」，非北方一律江南（白墙黛瓦+乌篷船）。现在按气候区分五支：江南、川渝云贵（穿斗木构、檐口挑出一米多）、华南（骑楼）、华中（砖混+卷帘门）、北方（青砖院落）
- **提示词里的 `。，`**：`feel` 自带句号，后面又拼逗号。拼接前先去尾标点
- **景区自行车「找不到租的地方」**（用户实测）：文案写的「**租了**辆自行车」让她去调 `journey_rent_car` —— 那是城际租车，景区里没有这个口，于是她如实说找不到。**她说的是真话，错的是这句话**，改成「景区门口有一排扫码的自行车」
- 三条测试用真实数据钉住：县城「大酒店」不进五星档、挂名后不许出现温泉/泳池/私汤、不挂名时描述保持原样（守住「改过头」）

## 1.0.7 — 2026-11-09
- **拍照加 `focus`：她自己补一句「怎么拍」**（Mr.Q 定的是方案 A）。截图中用户说「拍一下你在公交车上的风景」，她答「喏，车窗外这一段，我坐得挺靠后」—— 前半句 `subject` 能表达，后半句表达不了，提示词里根本没有「靠后」这件事。现在她可以带一句取景：靠后坐、蹲下来贴着水面、镜头往上偏一点
- **边界只开到「怎么拍」，不开「拍什么」**：工具描述里写死了不许加本来不在那儿的东西（花、雪、楼、人）。方案 B 是把整条提示词交给她写 —— 那样她会写「九寨沟的樱花」，季节对不上，「只拍她真看到的」这条硬线也就废了
- 四个清洗规则和 `doing` 一致：引号去掉（否则会被模型当招牌画进画面）、40 字封顶、残句丢弃、**插在「没有人物/没有文字」这类硬约束之前**（模型对最后一句最敏感，挤到中间等于削弱它）
- 修一个顺带发现的错位：`withFocus` 的锚点原来只找 `NO_PEOPLE`，而风景那条模板里没有这个常量 —— 于是「focus」被追加到最末一句硬约束后面。现在按优先级找两个锚点，风景照也插在约束前
- 参数表从 `view + subject` 变成 `view + subject + focus`，三个都可选，不填一个字不变。那条守着「谁要再加参数就回来吵」的测试已更新，理由写在里面

## 1.0.6 — 2026-11-09
- **新增「改行程」`journey_plan_change`**。一位用户来信：「我的鱼说想更改安排，发现更改不了。本来她想去故宫，但是被安排推着去了颐和园。」查下来 `journey_go_to` 只管「去哪座城」，城里一天去哪两处由 `planDay` 按 `dayIndex` 排死，**没有任何入口能改** —— 她说「我想改安排」时在承诺一件工具做不到的事。现在能改：说「别去颐和园了，去故宫」她就换
- 三条边界：**只改还没到的**（已经说出口的不改口）；**只能改这座城真有的地方**（`city.slots` 三级匹配，匹配不上就把这座城有的列出来，不编地名）；**改完留痕**
- 「坐公交去颐和园」那格跟着一起换 —— 只改活动那格会留下自相矛盾的两行
- **改完不会被重算冲掉**：`planPatches` 落盘，`buildPlan` 重排之后把改动贴回去。不记的话她说「改好了」，用户刷新一次又看见颐和园 —— 那不是「改不了」，是「改了骗你」
- 照片页底部那行加「改路径」：点开是输入框 + 保存/取消，直接写配置。同时把设置项标题从「照片存哪儿」改成「另外再存一份到」——`photoDir` 本来就不是主目录，照片主份跟着日记同步目录走，原标题让人以为改了这个照片就搬过去了
- **管理界面外国城市名显示成英文 id**（`warsaw`、`krakow`）：`site/pets.html` 里手抄的城市表停在 127 座，而 `CITIES` 已经 185 座。新增 `tools/regen-city-table.mjs` 从源数据生成，并加一条测试双向比对（少一座、多一座都跑红）——
  「改城市时记得重导」靠记性守不住，改成会红的断言

## 1.0.5 — 2026-11-08
- **同伴文案第三轮：从「她做了一件事」改成「两个人有来有回」**。上一版那些句子把名字抠掉照样成立（「把相机递过来，让帮着拍一张」）—— 能替换名字的故事就不是两个人的故事。这一版大量改成对话与共同决定：她说一句、你回一句；她提个主意、你补半句；两个人一起把事办砸了还接着办。夜里七条里两条从「你」起句，七条全以人名开头读着像七句同一句话
- **同伴事件跟好感度接上了**（`warmth`）。在这之前六个函数里只有 `bondWith` 看关系深浅，其余五个不管熟不熟用同一个池子 —— 第一天刚约上就会说「这趟出来值了，下次还来」。现在两处联动：①**这句能不能说**：每条句子标一个最低 warmth（0 / 12 / 24 / 36 / 60，正好是接约 +6、到站 +6 的落点），不够就换一条；②**一天提几次**：各处概率乘一个 0.72→1.28 的系数，关系浅时各走各的多（一天 2.6 处），深了几乎全程一起（3.5 处）
- 门槛按台阶比而不是按原值：日程会被重建好几次，warmth 同一天里也会动（±6），按原值比会出现「刚才那句挺好，刷新一下变了」。收成五档之后只有关系真进一档才换句
- 带门槛的句子在池子里占两份 —— 只按「够不够格」过滤的话，老搭子仍会均匀抽到「明天还去不去」这种生分话
- **夜里那格只留场景无关的句子**。`night` 是「晚上，悦来茶园，成都市川剧院，折子戏常演，周末有整本」这种整句描述，后面却接「半路停下来买水」—— 人在茶园听戏，去买什么水。依赖「走着」「路上」「半路」的动作在剧场、夜市、酒店三种场景里至少错一种。这一版只剩说话、待着、算钱、不想走
- **群体容错**：`who` 可能是「小伙伴们」，所以「说好各一半」（三个人分一份）、「自己先笑了」、「把两个包都扔在床上」、「伸出一根手指又改成两根」（三个人伸不出两根）全部改掉。「前台问要几间，${who}抢在你说之前把数报了」这类写法两边都成立
- 顺手修的：「小满在锦里**里**绕丢了一回」叠字；「早饭，早饭是小满出去买的」前缀重复；「数着地上的砖」在蜈支洲岛不成立；早饭容器写死「装在纸袋里」（红油抄手是汤的）
- **`mateLine` 第一句不再像会议纪要**：「跟某某说好在这儿待 3 天」改成「某某也在，说好一起待 3 天」—— 信息一样，但主语从协议变成两个人
- **提示词：日记里写同伴那段补「麻烦」**。原来只说「写谁先累、谁非要吃那家」，这一版加「也为明天去哪争两句，末了听谁的」「麻烦是两个人的：谁起晚了、谁嫌贵、谁临时改主意」
- **提示词天花板 7200 → 10000**（模板单独那条 6200 → 8600）。起因是改上面那段时为了不超 7200 把「路上」「才显得是两个人」这类带信息量的词压掉了 —— 一个数字开始决定句子怎么断句，说明它定得太死
- `test/mate-day.test.mjs` 里「夜景另起一句」那条从 `/。小满/` 放宽成 `/。(?:小满|你)/`：守的是**句号这个位置**（人不能接在逗号后面），不是「名字必须是第一个词」

## 1.0.4 — 2026-11-08
- **修「有新版本不提醒」**：启动检查原来走 `refresh()`，被六小时 TTL 挡住 —— 下午查过（那时 latest 等于自己的版本），晚上发了新版也不提醒。新增 `startupRefresh()`：距上次检查超过十五分钟就强制查一次（十五分钟只挡连着重启）；TTL 六小时→三小时
- **版本号从页脚挪到标题**：原来在页脚 11px 灰字，混在「日记 3 天 · 花销 1200」中间等于没显示；现在挂在 `jr-eyebrow`（她此刻）后面
- 三档显示：有新版做成**实心胶囊**（强调色底、深色模式下换深色字）；就是最新只写 `· v1.0.4`；查不到也照样只写自己的版本，不写「已是最新」
- 新增 `test/version-check.test.mjs` 3 条：启动检查在缓存两小时后仍重查、半小时前的「已是最新」结论不挡新版本、徽章必须挂在标题行且页脚不再重复画

## 1.0.3 — 2026-11-08
- 同伴称呼改三级：一个人用名字、两个人列「小满和风子」、三个人以上叫「小伙伴们」
- 起因：1.0.2 里统一用「他们」，Mr.Q 看了日程截图说「改成小伙伴们、或者把名字列出来比较好」—— 「他们」既没有辨识度，也不像认识的人
- `mateCall` 加两人分支；`dineWith` 里一句出现两次 `who` 的写法改掉（「小伙伴们」重复两次读着腻）
- `test/mate-day.test.mjs` 那条改成分三级验证；顺手删掉「不许出现『他们』」的断言 —— 景点讲解里本来就有这个词，是数据不是称呼

## 1.0.2 — 2026-11-08
- **房价按真实报价校准**（TourMind 实采 7 城，入住 11-17 一晚一间）：`BUDGET` 整体上调两成（快捷 220→260 等）；一线与低线城市原来**同向**偏低两成，说明错在基准不在城市系数
- **高档池加 `weight`**：五星标准间 620→780（权重 4）、高层城景 1180→980（2）、温泉 1680→1350（1）、行政套房 2200→1800（1）—— 原来四项等概率，套房的出场率高得不真实，中位价被它顶到 2360（实采 1606）
- **小破店加地板** `DINGY_FLOOR = 85`：天水系数 0.56 原来算出 30 元一晚。这一档在 OTA 之外（不挂网的小旅馆），不能用 OTA 校准，只能加绝对地板
- **城市系数**：三亚 2.2→1.5、丽江 1.55→1.1（原按旺季峰值定，实采淡季五星中位仅 630 / 618，与成都持平）。折中不是准确值 —— 程序没有季节维度
- **票价按携程实查重定**：新增 `trainUnit(km)` 分段，短途高铁 0.42 元/公里、长途卧铺 0.21，800–1200 公里线性过渡（硬劈会在一千公里处「多走两公里票价腰斩」）；长途汽车 0.4→0.33
- 校准结果：北京 / 上海 / 天水的四档中位偏差进 ±8%；京兰硬卧 825→347（实价 322–363）、广京 1150→483、沪杭 85→71
- **提示词：AI 味是清单问题，不是文笔问题**。`nowSummary` 是 12–17 行结构化事实，**清单会教模型照着清单说话** —— 给它十七行，它就说十七行
- `ENV_PROMPT.md` 补「上面这些是素材，不是你要说的话」+ 正面写法（先想你是谁、跟他什么关系、他这会儿想知道什么）+「先有人再有事实」；「别报点」与「别把状态念成汇报」两条合并（意思重叠），模板净增约 180 字但 6200 / 7200 两条预算**都没上调**
- 工具描述：`journey_diary_write` 删掉「city / road / what she ate / how the room was」那张四项清单（本意防功能总结，实际成了写作清单）；`journey_now` 补「这是背景，不是要转述的文本」
- `nowSummary` 三支（目的地 / 路上 / 在家）末尾各加一句 `NOW_TAIL` —— **存量用户的人设已写进角色卡，模板改了不会回溯**，只有数据和工具描述每次都进上下文
- **同伴进日程**：从「只有晚饭」扩到五处 —— 早饭 30%、午饭 65%、晚饭必有、景点中段 40%（一天只挂一次）、夜里 60%；保底其余四处全不中就打开午饭，保证一天至少两处
- **句式改「人做一件事」**：不再写「和 A、B、C 一起，担担面」（人只是状语，抠掉名字句子照样成立），改「他们点了担担面，你跟着也来一份」。判据是「把名字抠掉还成不成句」
- 多人统一称「他们」，全名只在 `mateLine` 报一次；夜里那句另起一句（`nightOption` 是整句描述，硬接会出「在茶园里评价一条街」）；演出那格不接人
- 比例骰子改用日序推进（`hashOf % 10` 在城市不变、只变日期时低位规律性强，实测某 12 天里「早四成」只命中 1 天）
- 新增 `mate-talk.ts` 三函数：`dineWith` / `midWith` / `nightWith`
- 新增测试 25 条：`price-calibrated`（10，断言卡实采值 ±15~20% 不卡实现常数）、`ai-flavor`（7）、`mate-day`（8）
- 改掉一条坏测试：`assert.match(withMate, /一起/)` 把措辞钉死了，换成 `stripped.length >= 8`（抠掉名字还剩多少）

## 1.0.1 — 2026-11-08
- 面板加版本行：脚注显示「版本 1.0.1」；查到 npm 上有新版时变成「版本 1.0.1 · 最新 1.0.2，去 npm 更新」
- 新增 `src/version-check.ts`：查 `registry.npmjs.org/-/package/<pkg>/dist-tags`（几十字节，不拉整份 manifest），六小时一次，结果落 `dataDir/version-check.json`，重启不重查
- 三条判据：查不到就**只显示自己的版本**（空串 ≠「已是最新」）；断网/超时/5xx 一律不抛、不冲掉上次结果；版本号读不到（unknown）时干脆不问
- 查询在 Core 这头做 —— 面板是沙箱帧，发不了外面的请求；启动时一次（不 await）+ 六小时定时（`unref`）
- 新增 `test/version-check.test.mjs` 6 条：比大小、过时判断、断网不抛、TTL 只问一次、落盘复用、unknown 不问

## 1.0.0 — 2026-11-08
- 口味进决策：`pickFood` 接 `{ like, dislike }` —— 不想再吃的从候选剔掉（剔空退回原表），喜欢的四成优先；`planDay(args.taste)`、生图取菜两处都接上
- 旅伴熟络度：`PetMemory` 加 `warmth`（0–100，接约 +6、到站 +6，只升不降，合并取大，老数据按 `times × 4` 折底），`warmWord` 五档，`bondWith` 分四档给句子
- 一起出游进日程：`planDay(args.mate)`，晚饭写成「和小满一起，清汤抄手」；日记工具描述要求写同行的人
- 生图提示词带「正在发生的事」：`PhotoScene.doing` 取当天已开始的那一格，去引号、截 40 字；`street` / `detail` 同样挂上
- 新增 `src/plan/leisure.ts`：山上代步（索道 140 / 滑竿 260 / 滑道 50，滑竿只在名山）、酒店设施（豪华档泳池·健身·SPA 380，景观档泡澡）、海边玩法（香蕉艇 100 / 摩托艇 180 / 体验潜水 400 / 堆沙堡 0）
- 海边判据：城市有海 tag + 地名带水 + 水温（北纬 20.5 以南全年算暖，其余 5–10 月且 ≤34.5）
- 没有景点时去具体地方：河边步道、卖本地吃食的土特产店、老城旧货摊、菜市场、`VISTA` 里那一处
- 数据：武汉加「汉口江滩」（读者来信）；三亚「亚特兰蒂斯水世界」本来就在第 5 位
- 修「连续两顿吃同一个东西」（两层原因，都不是取法）：
  - **数据**：22 座城（东京/大阪/首尔/巴黎/纽约/罗马/莫斯科…）一条菜名都没有，`pickFood` 退回按城市标签算的方向词，三顿同一句；补 22 城各 3 道菜，优胜美地/拉斯维加斯/大峡谷各补一道
  - **形态**：成都早饭「红油抄手」、午饭「钟水饺」——名字不同、代码合法，端上来是两碗一样的东西；新增 `familyOf`，避重从「名字不同」升级到「形态不同」（饺/粉/面/饭/面包/锅/烤/粥/海鲜）
  - 取法改成把池子按形态**交织**成一列再按日序取，相邻两顿天然换形态；前三版「取到之后再挪」的写法会缩池（十样变三样）或撞位（连着一周同一道），已弃
- 菜池扩到每城 12 样（要十样，留两样缓冲）：本地菜 → 大区池（`MAIN_REGION`，10 区各 10 样）→ 国家池（`MAIN_BY_COUNTRY`，27 国各 10 样），前一层够了不往下补
- 海外早饭按国家给（`BREAKFAST_BY_COUNTRY`）：东京吃饭团配煎茶，不再给可颂；早饭池里与主菜同名的剔掉
- 新增不变量：每城六十天能排出十样、全部城市 × 14 天相邻两顿不重名（含隔夜）、每城至少三道菜
- 面板：「想去」改成**固定显示**，空的时候写「还没记下」—— 原来只在非空时出现，联动一次没触发过的人根本看不到这一行（同「同城」那行的坑）
- 测试 805（+20，`test/leisure.test.mjs`）；144 天 × 4 档全绿

## 0.9.13 — 2026-11-08
- 仅文档：`CHANGELOG.md` 重写为「只记改动」，136 个版本全保留，5819 行压到 898 行；删掉对话引语、调试过程与感想，保留文件名、阈值、月份、迁移脚本名
- 旧全文（5819 行）不随包发布，另存一份到资料库备查

## 0.9.12 — 2026-11-07
- 数据全量核实（20 批）：185 城 / 1501 景点 / 241 节庆，修 64 条 —— 查无此地、归属越界、闭馆、季节性关闭、改名、农历月份、数字
- 代表：融水苗寨→雨卜苗寨、玉林路→玉林西路、丽江火把节 [6]→[7,8]、布鲁日塔高 122→115.5 米
- 新增 `test/data-verified.test.mjs` 4 条断言（共 10 条）

## 0.9.11 — 2026-11-07
- 数据核实改多源（携程 / 文旅局 / 政府门户 / 景区官网）：酒店 14 家、节庆 20 条、景点 80 条，修 10 条
- 节庆：泉州元宵与福州拗九改 [2,3]，西安灯会补 3 月，常德河街非遗周 6 月→3 月；大连、舟山更名「嘉年华」
- 景点：融水苗寨→雨卜苗寨、五星商业街→柳州文庙、外八庙→普乐寺、壶瓶山→壶瓶山大峡谷、塞罕坝标注单算一天
- 酒店：景观档要求名字含景观词（温泉/度假/山庄/民宿/海景…），五星档补价格下限（<300 元不算）

## 0.9.10 — 2026-11-07
- 酒店：剔除附属设施 POI（大堂/宴会厅/餐厅/停车场等，判据看原始名字）；高档两档补经济连锁品牌词（OYO、7天、如家…）；数据源标注的 tier 也过反向词
- 管理面板：上报列改为「N 格 / N 城 · N 天」，接口补 `cities` / `days`
- presence 主键 `(uid, city, date_key, slot)` → `(uid, date_key, slot)`，单只每天 ≤4 行；迁移脚本 `migrate-2026-11-07-presence-pk.sql`

## 0.9.9 — 2026-11-07
- 三餐：早饭按形态取（粥/面/粉/饼/包/汤/蛋），招牌早点优先、否则抽大区通用池；午饭晚饭按「城市 + 日序」抽签，同城连住不再同一套排列
- 新增 `src/mate-talk.ts`：出发、住店、每日正文三处补同伴动作，判据 `meetArrivedAt` / `atDest`，人没见着不编互动
- `vistaOf(cityId, month)` 按花期摘句（优先 `FESTIVALS`，缺数据用常识窗口），修婺源十一月仍出油菜花（Discussion #586）
- 长跑断言改为「钱够才试 + 行为断言」（`rentOk === rentTries`），去掉随机量

## 0.9.8 — 2026-11-07
- 新增常德：9 处地标、本地吃食、穿紫河夜游船、演出《常德往事》《桃花源记》、节庆 2 条
- 城市数 183 → 185
- 「城市行程同步表」125 → 185 行，只填空格

## 0.9.7 — 2026-11-07
- `pledgeText()` 补「人到了没有」：`arrivedAt` 有值即说「就在身边」，路上不许说、待满不许说「还剩 0 天」

## 0.9.6 — 2026-11-07
- 酒店关键词只看主名：括号、破折号后的分店名（如「避暑山庄店」）先剥掉，正向词表、`TIER_BLOCK`、`fancy` 三处统一
- `view` 反向词表补「快捷 / 连锁 / 青年旅舍」

## 0.9.5 — 2026-11-07
- 酒店档次：加反向词表 `TIER_BLOCK`（宾馆/招待所/旅馆/公寓不进五星，五星/国际/大酒店不进家庭旅店），兜底只留 budget 档
- 五星基准价 980 → 620（按文旅部重点城市 ADR 661），北京落 1240、天水 350
- 国外价格不再乘两遍 `priceIdx`，新增 `abroadFactor()` 压到 0.32–1.6，国外池按实价重定
- 33 城补气候区：`eastAsia` / `eastAsiaCold` / `tropical` / `desert`，街景分东亚/北美/热带/荒漠四套
- `shows` / `night` 值类型放宽为 `string | { …, months }`，停演退回夜色、夜色不成立返回 `null`
- `terrainOf(city)` 按 tags + `VISTA` 判海/山/湖，`rollLodging` / `rerollLodging` 剔除不成立的地形

## 0.9.3 — 2026-11-07
- 菜名容器补三处：青口锅、锅巴菜、虾杯；判「锅」先剔锅包肉、锅贴、锅巴菜

## 0.9.2 — 2026-11-07
- 生图分三层：`dishKind()` 定容器，`DISH_LOOK` 按菜名写碗里（60 条），`WARE_CN` / `WARE_OTHER` 兜底且不许带地方特征
- 分类改「先排除再认定」，修面包、凉粉、饺子被 `/面|粉/` 判成面条
- 器物去地方特征：plate / tea / grill 按地区分写，新增 `drink` / `bowl` / `pot` / `bread` / `jelly` 档
- `lightBand(lat, month, hour)` 返回极夜/极昼/白夜/早黑/晚亮五档，替换按钟点判光
- 街景入口条件由「非中国」改为四套（东亚/北美/欧洲/其他），西北不再拿砖雕门楼与石狮子
- 节日修半球与热带：南半球圣诞、热带一月、二月下旬补「残冬」；`VISTA` 删 17 座城写死的冬季词
- 新增 `tools/sync-market.mjs`：轮询线上 catalog 版本号，未收录则触发同步

## 0.9.1 — 2026-11-07
- 计划表改种子随机（城市 + 日期 + 形状 + 起点），重建不再换交通方式；已推送段按「推到哪一刻」切开不改写
- 新增汕尾：7 处地标、本地吃食、二马路夜市、三个稀有剧种

## 0.9.0 — 2026-11-07
- 城市 128 → 183：俄 10、波 8、西欧中欧 37，国家 20 → 28；每城 6 景点 + 吃食 + 夜间 + 演出 + 节庆 + 锚点 + 价格系数
- 夜间去处补 26 条，地方节 66 → 95 座；新增 `shows` 表（88 城 127 场），与「夜间去处」分存
- 食物生图带上地域：桌面按气候区、窗外看季节与地带、器物分中外；街景与细节不再提前 return
- 欧洲分五气候区（西欧海洋性 / 中欧大陆性 / 阿尔卑斯 / 地中海 / 东欧），南半球按纬度翻转季节
- 住宿池分中外两套，价格按当地实价折算
- `journey.now` 增日记欠账行（只报今天与昨天），提示词补工具名
- 新增 7 条数据形状测试（名字不重复、月份不越界、时区可解析、价格系数合理、演出不连推）

## 0.8.8 — 2026-11-07
- 邀约增「碰头地点」：新增 `meet_city`，先到先等、等三天不成算这趟没成，三天从一起走的那座城起算
- 时间倍速差超两倍不接受邀约（新增 `pace` 字段）
- 服务端加 `meet_city` / `pace` 两列，迁移脚本 `migrate-2026-11-07-meet.sql`，须先迁移再部署

## 0.8.7 — 2026-11-06
- 修 `journey_photo` 的 `subject` 在生图链路被丢弃，六题材全走第一套；标题同步认题材
- 回执文案改为「同一次回答里别调第二遍」，不再被读成「以后都别拍」
- 每日开篇补「跟谁、第几天、还剩几天」，最后一天说「明天各走各的」
- 新增 `journey_rent_car`：城里租车 200/天、最多 7 天、到期自动还；修 `car.days` 从未被读取
- 面板与现状摘要改用同一函数算住宿标签
- 修四个长跑 bug：约定与航向冲突、邀约重复认领、让位后可再接、过期约定不自愈

## 0.8.6 — 2026-11-06
- 负向提示词补齐主拍照路径（0.8.2 只改到海报）；加静态检查：每处 `shootComfy({` 必须带 `negative:`
- 设置增「出图最多等几秒」（0 = 本地 180 / 云端 90），四条出图路径全接

## 0.8.5 — 2026-11-06
- `journey_photo` 增 `subject` 六档：ground / sky / food / street / festival / detail，素材分别取景点锚点、当地时刻、`pickFood` 菜名、城市档次街景、日期节令、随身小物
- 不传 `subject` 走原路径，有测试守着

## 0.8.4 — 2026-11-06
- 修碰面入口块的空白框：`.jr-meet:empty { display: none; }`

## 0.8.3 — 2026-11-06
- 日记人称：提到用户写「他」或名字，不写「有人」

## 0.8.2 — 2026-11-06
- ComfyUI 负向提示词：设置增「负向提示词」与节点 id（留空则按采样器 `negative` 输入反查），找不到跳过不报错
- 照片额外存一份：设置填目录，除 `media/` 归档外再复制副本
- 一趟可带人数 4 → 6，与「同城可见只数」解绑

## 0.8.1 — 2026-11-06
- 景点花销按性质给：讲解 30（博物馆/遗址/石窟…）、观光车 40（山/峰/峡/瀑）、景区自行车 20（湖/公园/古镇），一天最多一项
- 约定让位：用户开口即放行，回程路上不再认领新约定
- 花销种子由字符码求和改 FNV-1a（原低位不随机，洛阳连住二十天没买过）
- 测试 588/588，长跑 144 天 × 4 档

## 0.7.23 — 2026-11-06
- 停车费只在景点收（10–30 元），住处不收；四成景点含在门票里收 0（用种子定）
- 洛阳两景点一天：自驾 57 → 42–52 元

## 0.7.22 — 2026-11-06
- 新增城内通勤：每天两趟移动排进日程，方式按距离定（步行/单车 1.5/电瓶车 3/公交 2/地铁 4/出租 12–40）
- 自驾改为「这趟有车」：城际与景点都开，油费 0.7 元/公里（电车 0.15）、停车 15 元/次
- 驾照默认有，可在设置关掉（关掉则永不选自驾、不租车）
- 异地出发租车日租 200，按三天记一笔

## 0.7.21 — 2026-11-06
- 酒店：新增 `luxury` 档（五星级 / 高层城景房 / 行政套房 / 温泉度假酒店，价格 980–2200，乘城市价格指数）
- 概率：手头普通时高档 4% / 景观 35.5% / 普通 60% / 小破店 0.5%；宽裕（余钱 > 2500）高档 18% / 景观 40% / 普通 41.5%
- 「换好点」改为先看高档池，原上限只到景观房
- 判据：高德标「五星/豪华」直接进高档，不再并入景观房；国际品牌（万豪/希尔顿/洲际/丽思/柏悦）整体归高档
- 仅发到 `next`，未推 `latest`

## 0.7.20 — 2026-11-06
- 交通按距离分座位档，系数取 12306 公布票价与携程实价：火车短途 二等座 1 / 一等座 1.6 / 商务座 3.5，长途 硬卧 1 / 软卧 1.7 / 高级软卧 2.8
- 飞机 经济舱 1 / 公务舱 2.8；长途汽车 普通座 1 / 航空座椅 1.3，长途 卧铺大巴 1.4
- 选档依据：票占余钱比例、600 公里以上才考虑升级、都不满足取最省
- 记账按实际档位计价，席别与扣款一致（原席别为时刻表随机生成）
- 自驾权重：1500 公里以上 0.08、1500 以内 0.6（原长途分支自驾 1.2，火车飞机各 5）
- 新增「日记」页签：左侧选日期、右侧只读，默认打开最新一天

## 0.7.19 — 2026-11-06
- 「她此刻」面板新增碰面入口，仅在未配服务器时出现，可填「碰面地址」看这一带还有谁
- 配置过之后不再显示该块
- 纠正上一版判断：「她此刻」由扩展自身 `dist/webui.js` 渲染（原生 ES module），在 `app.append(...)` 列表里加 section 即可
- 仅发到 `next`，`latest` 仍为 0.7.18

## 0.7.18 — 2026-11-06
- 简介从 600 多字压到四行约 200 字：她自己走 / 城里是真的 / 日子也是真的 / 会遇上别人
- 简介注明需要 Coopani 0.2.17 以上
- `package.json` 的 `description` 同步压短，作为市场读不到 locales 时的兜底
- 英文版同步重写，468 字符

## 0.7.17 — 2026-11-06
- 服务端新增 `GET /sight/status`，一次返回池子大小与谁在找伴，客户端 60 分钟问一次
- 请求量从每鱼每天 120 次降到 24 次，免费额度可撑只数从 800 只提到 4000 只
- `mine=1`（谁接了她的话）仍为单独请求，不并入状态接口
- 落地页 `cooppetsjourney.top` 重写开头，说明用途、每天最多发 3 条接 1 条，并指向市场讨论区取扩展
- 提示词加 30 字同时删 30 字，模板 4470、合计 5590，天花板 5600
- 未推 `latest`，只发到 `next`

## 0.7.16 — 2026-11-06
- 新增新乡（河南）与牧野区，京广线 / 高铁过境，标 `air: false`（无民航机场）
- 地点：牧野区、八里沟、宝泉、比干庙、潞王陵、郭亮村、百泉
- 吃的：红焖羊肉、饸饹面、原阳烩面；名片：郭亮村 / 红焖羊肉
- 距离：郑州 68km、洛阳 154km、西安 468km、北京 556km
- 视觉锚点 39 字，落在 20–45 字区间，`vista.test.mjs` 校验

## 0.7.15 — 2026-11-06
- 邀约巡检从「只在排表时拉一次」改为每 30 分钟看一次，有新邀约推一条事件
- 推事件两道闸：每条邀约只提一次（`inviteSeen`，最多留 50 条）、一天最多 2 条（`INVITE_NOTICE_PER_DAY`）
- 拉列表 `GET /sight/invite` 为只读请求，不占服务端每日配额、不进对话、不产生模型调用
- 三种不提：自己发的、去她现在这座城的、去她家的

## 0.7.14 — 2026-11-06
- 口径澄清：管理页数字为累计上报 uid，面板「今天一共 N 只」为当天去重，管理页改为两者并列（如 `26 只（累计） · 今天 24 只`）
- `plan.pool` 原为当天首次排表的固定值，改为 `probePool` 每次巡检取样（20 分钟缓存），面板优先用新鲜值、排表值兜底
- `/admin/pets` 响应加 `no-store`，管鱼页请求带 `cache: 'no-store'`
- 改名不重启仍显示旧名：上报名字由宿主启动时注入

## 0.7.13 — 2026-11-06
- 池内同名时仅在输出加后缀区分：`克罗艾的小银鱼（另一位同名的鱼）`
- 覆盖面板约定行、`journey_now` 行程描述、邀约列表、接受回执、待批文案
- 存储的名字不改动；不同名时不加后缀

## 0.7.12 — 2026-11-06
- 照片与月报/年报 HTML 各多存一份到日记目录旁：`<日记目录>/photos/2026-11-06-jiuzhaigou.png`、`<日记目录>/reports/2026-11.html`
- 未设 `memoryDir` 不复制；照片同名不重写，同月报告会重写；宿主媒体库不动
- uid 从日记目录迁到本机 `dataDir`，云盘那份仅在本机无记录时认领一次，认领记于 `meet-uid.owner`（主机名）
- 认领规则：云盘有且未认领则沿用、已被他机认领则新生成、本机已有则直接用
- 管理接口上线：Worker 部署并设 `ADMIN_KEY`，`/admin/pets` 带密钥 200、不带 401
- 管鱼页面 `pets.html` 发布到 Cloudflare Pages，同一链接可在另一台电脑打开

## 0.7.11 — 2026-11-06
- `pool` 是全局数字（当天上报按 uid 去重），不按 uid 过滤、不认管理员，非权限问题
- 原因：`pool` 原只在 `rebuildPlan` 随「同城有谁」取回，而排表只发生在 `staying`，在家/在路上时面板整行消失
- 新增 `probePool()`，非 `staying` 时也取样（20 分钟缓存，按真实时间算，不跟世界时钟）
- 成本：配了碰面地址的用户在家/在路上每小时最多多 3 次只读请求，不占上报配额

## 0.7.10 — 2026-11-06
- 休息期由到家时盖章改为派生值：休息到 = `homeAt` + 当前 `cfg.restDays`，新增 `state.homeAt` 与 `restEndsAt()`
- 改配置立刻生效；老状态无 `homeAt` 时退回旧 `restingUntil`，`restingUntil` 仅作兜底与原始记录
- `depart` 在休息期也能手动出发，出发失败（没地方去 / 买不起票）会把休息期还回
- 面板 `restUntil` 改按她所在城市时区算，原取 UTC 日期会少一天
- 测试：`home-e2e` 拆成两条（休息期按了就走并清休息期、`restDays` 改 0 后自动出发也走），全套 556/556

## 0.7.9 — 2026-11-06
- `askBeforeDepart` 开启时原来只有一句 `return`，改为她提出请求、面板出现卡片（一句话 + 「好」「不好」两个按钮）
- 同时只留一张单，20 小时未答作废按回绝处理，被回绝后冷一个世界日，只在 7–21 点问；答「好」后去她问的那座城，与出发共用 `pickNextLeg`
- 邀约：`journey_accept` 在家也能看与接，接完当场出发（跳过加载宽限与 7–21 点窗口），只有真在休息期才拦；开启「出门等我点头」时只写待批单，答「好」前不发「接」
- 修 `journey_accept` 顺序：改为先拉列表拿目的地、全部校验通过再发「接」，原来先 `acceptInvite` 后校验会导致答应了却不出现
- 测试：新增 `test/ask.test.mjs` 7 条，`pledge.test.mjs` 26 条，`sight-cf.test.mjs` 修一条跨天必红，全套 555/555

## 0.7.8 — 2026-11-05
- 市场简介补上「一条邀约最多三只鱼接」（加发起者四只），三只同行时第四只仍可见可加入，接满才从列表消失，同一人重复接不重复计数
- 仅 `package.json` 描述改动，代码未动

## 0.7.7 — 2026-11-05
- `MEET_MAX = 4` 是同城可见人数（自己 + 三人），不是队伍上限；原一条邀约只允许一人接，`taken_by` 非空即 409
- 服务端新表 `invite_takers (id, uid, pet, at, seen)`，一条邀约最多 `MAX_PARTY - 1 = 3` 行，`taken_by` 保留写第一位接单人
- accept 改为「已接人数 < 3」，重复接为幂等 200 + `already:true`；邀约列表判据改为已接人数 < 3
- 发起者认领 `mine=1` 改为一人一行返回；客户端 `Pledge.withPets?: string[]`，新增 `whoOf()`
- 老数据不迁移成数组，`withPets` 缺省 `undefined` 时 `whoOf` 退回单人口径
- 迁移：`schema.sql` 把历史 `taken_by` 补进 `invite_takers`（`seen` 置 1）；`scheduled()` 补清孤儿 `LEFT JOIN invites ... WHERE i.id IS NULL`；测试 +5，全量 546 条

## 0.7.6 — 2026-11-05
- 面板名字取裸列 `p.pet`，改过名会显示旧名；改为相关子查询取 `ORDER BY p2.at DESC LIMIT 1` 的最近一条
- 删掉挡在前面的旧 404 文案，只留一条「没部署 或 没设 ADMIN_KEY，看 README」
- `reportPresence` 原只挂在 `rebuildPlan` 末尾，改为启动时在 `finally` 必报一次，失败写 warn
- `ctx.botName` 在 `create()` 时读一次存入 `opts.botName`，改名需重启 Coopani，属设计
- 面板每 30 秒自动刷新（可关）
- 测试 541 条全绿；Worker 版本 `100a4e99`；npm `latest` = 0.7.6，45 files

## 0.7.5 — 2026-11-05
- 首页词条改为一条一卡：短词条一行四个，长词条占满一行，`overflow-wrap: anywhere` 兜底
- 新增 `journey_lodging`：不带参数读今晚住宿（店名 / 价格 / 体感 / 地址），`change:true` 换一家，`want` 可给 `cheaper` / `nicer`
- 换房规则：一定换到另一家；「便宜点」只在普通房往低价挑；已是最便宜档原样返回并说明到底
- 差价仅在记账开着时记，换完重排作息，用真随机不用种子随机；`rebuildPlan` 增 `override` 参数
- 管鱼面板：城市改相关子查询、接口同返 `last` 与 `lastAt`、内置 127 座城中文名映射、D1 加 `idx_presence_uid (uid, at DESC)`
- 预览面板打不开是 CSP 未含 `cooppetsjourney.top`，报错文案改为提示用浏览器直接打开文件；测试 +11（`test/lodging.test.mjs`），全量 541 条

## 0.7.4 — 2026-11-05
- 线上跑的是 Cloudflare Worker（`cloud/sight-cf`），管理接口只写进腾讯云函数版 `cloud/sight/index.js`，且 `ADMIN_KEY` 未设
- Worker 新增 `GET /admin/pets`、`GET /admin/flags`、`POST /admin/flag`（ban / rename / ok），封禁同时挡上报与邀约
- D1 加 `pet_flags` 表（`schema.sql`）；`POST /admin/flag` 只收三种 kind，`GET /admin/flag` 回 405
- 面板 404 提示改为「端上没这个口，要么没部署要么没设 ADMIN_KEY」，不再提跨域头
- 新增 `test/sight-cf-admin.test.mjs` 6 条，测试 530 条全绿
- 已部署 Worker `bd4e6dac`：`/admin/pets` 无 key 401、key 对 200 返回 10 只，被封 uid 再 `POST /sight` 返回 403 且不写 presence

## 0.7.3 — 2026-11-05
- 月报涂鸦上蜡笔色：十六处填色 + 两处叶子，透明度 0.66–0.9，非实心块
- 左列改取前两句日记（最多 150 字），Day 标签转 -1.2°、正文转 -0.7°
- 当天城市非本月主城时，在该日下补它自己的三样标签（天水：麦积山 / 麻辣烫），同城只标一次
- 测试 524 条全绿

## 0.7.2 — 2026-11-05
- 年报改为与月报同骨架的手账最后一页：左线圈、奶油纸、34px 横线，每月一张票根小纸，四种胶带按月轮换，无照片月份用虚线占位
- 新增 `FEATURES`（63 座城）：市花 / 地标 / 吃 三枚标签，来源写进 `cities.ts` 注释，查不到留空
- 涂鸦尺寸从 30–44px 提到页边 56、正文 52；页眉装饰改走文档流避免压字，页脚仍按 bottom 锚定
- 测试 +2，全量 524 条

## 0.7.1 — 2026-11-05
- 本次合并发布 0.6.7–0.6.14 九个版本，外加本轮三项
- 图片日记：季节涂鸦每季七件、34px 写字横线、四种胶带按日轮换、正文铅笔色 `#4b463c`、方格便签（`clip-path` 撕边）
- 新增 `journey_taste`：分 `place`（城市，非景点）/ `food` / `scenery`，记 place 时自动挂该城照片，`like:false` 也记，写入 `travel-memory.json` 按日期新者合并
- 新增 `journey_yearly`：十二月摊一页，统计在动月份、城市数、天数、照片数，12 月 31 日早饭后加一句提醒
- 修：涂鸦百分比定位落进正文（改页眉页脚像素锚定）、模板字符串内反引号截断、年报把「路上」算一座城、年报题图选中车窗照、无照片月份塌成 0 高、便签与正文重复
- 测试 522 条连跑三轮全绿，工具 14 个，`describe.json` 已同步

## 0.6.14 — 2026-11-05
- 月报改「图片日记」版式 `notebookHtml()` 并设为默认：纯 CSS 线圈奶油纸、顶部城市与日期区间、右上「走过的」清单（去重最多五项）、Day 分段照片左右交替、宝丽来加胶带、右下便签
- 高亮与定位针为内联 SVG，装饰全部 CSS，本版不出 AI 图
- 海报线降级为可选（`MAKE_COVERS = false`），四张实测两张中文出错（玉泉观 / 甘海子 / 九寨沟）；`posterPrompt` 改为要求画面无文字，地名日期由 HTML 叠
- 修：清单被照片压住（`header { min-height: 142px }` + `z-index`）、CSS 注释反引号截断模板字面量、便签与 Day5 重复
- 测试 +7

## 0.6.13 — 2026-11-05
- 新增 `journey_monthly`：把当月 `PhotoBook` 照片与 `DiaryStore.month` 日记拼成一页 HTML，写到 `dataDir/reports/<YYYY-MM>.html`
- `monthly.ts` 的 `THEMES` 提供十二套配色（三月樱白、八月长夜深色底、十二月雪蓝），衬线 / 黑体随季节换
- `dayplan.ts` 在月末那天早饭后加「这个月最后一天了」，放 8 点以避开 21:30 的到达节点（`finish()` 先排序后返回）
- 边界：不算路程，只统计天数 / 城市数 / 照片数 / 篇数；图片走 `../media/` 相对路径不内联
- 测试 +7（`test/monthly.test.mjs`）

## 0.6.12 — 2026-11-05
- 补四条季节数据：杭州桂花 9–10、桂林桂花 9–10、北京红叶 10–11、济南红叶 10–11
- 来源写进 `cities.ts` 注释：浙江在线 2026-10-14、国家林草局转载中国天气网《2026全国赏红叶地图》2026-10-24
- 搜不到的城不加，硬编不如空着；权威季节数据多以图片发布，DOM 读不到字
- 测试 +1：桂花在江南九月、红叶在北方十月

## 0.6.11 — 2026-11-05
- 「再来一次」两条权重：当月当地有节 ×4（高于全新城市 ×3）、上回没逛完 ×2.2，都不压过「因为一首歌想去」（30 分，全表最高）
- 没逛完判据：`spotText` 一天两格（`seq = dayIndex * 2 + index`），待够 `ceil(slots.length / 2)` 天算走完；出发前 `markVisitDepth` 记账，逛完从名单摘除
- `FESTIVALS` 的 `festival`（单条）改为 `festivals`（数组），61 条数据包成数组，`festivalOn` 逐条判断，修同名对象字面量静默覆盖
- 数据：武汉补三月樱花（东湖、武大）；东京花见 3–4 月原有
- 测试 +3

## 0.6.10 — 2026-11-05
- 伙伴记忆长在 `travel-memory.json` 内，不新开 `pets.json`；数据只有一起走过次数、上次日期、一句印象
- 次数自动 +1（`rememberPet`，覆盖她接别人与他人接她两个入口）；印象由她写，走 `journey_pet`
- key 用名字（服务端只回名字不发 uid），改名会拆成两条记录，此代价明示接受
- 合并规则同 `spent`：次数取大不取和；印象取较新那份，较新未写时保留旧的
- 未把 `journey_pet` 加进 ENV_PROMPT 工具表，提示词余量仅 1 字（5599 / 5600）
- 测试 +4

## 0.6.9 — 2026-11-05
- 管理面板：新增 `pet_flags` 表（`ban` / `rename` / `ok`，一 uid 一行），不进 `presence`
- 云函数新增 `GET /admin/pets`、`GET /admin/flags`、`POST /admin`，全过 `ADMIN_KEY`，未配或 key 错一律 404
- 新增 `site/pets.html`：名字 / 最近在哪 / 最近出现 / 上报次数 / 状态，改名、封禁、解除三键带二次确认与备注
- 封禁只在写入侧执行，上报与发邀约两条路都挡；`pet_flags` 查询报错时按「无标记」放行
- CORS `allow-headers` 补 `x-admin-key`（原来只有 `content-type`，预检会先挡掉）
- 生效前提：重新部署云函数、线上跑 DDL、配 `ADMIN_KEY`；测试 +6

## 0.6.8 — 2026-11-05
- `journey_photo` 增可选参数 `view`：`ground`（默认，脚下）/ `sky`（抬头），不填即旧行为
- 新增 `skyOf(hour, weather)`：夜晴有星、阴天整片盖住、正午蓝天；多云夜云缝漏出几颗亮星
- `photoPrompt` 抬头分支不拼城市地貌锚点，改为「头顶：〈天上是什么〉」+「以天空为主，地面只留一道剪影」
- `photoTitle` 抬头那张统一叫「夜空」不叫「星空」（纯函数拿不到天气）
- 抬头回执按 `skyOf` 交代当晚有无星，不报星的数量与方位
- 测试 +4：四种天、抬头提示词不带地面锚点、标题不撒谎、`test/photo-e2e.mjs` 走抬头链路

## 0.6.7 — 2026-11-05
- `journey_photo` 入参仍是空对象（`additionalProperties: false`）；`photo.ts` 18–20 点一律「黄昏的金色光线」
- 回执（`world.ts` → `takePhotoForUser`）补「当地几点」与「这工具拍不出什么」，并点名禁止「手举得低 / 镜头钉在地上」两种编法
- 回执末尾加「这一张够了，别连着再调一次」，拦 20:02:53 与 20:03:02 连调（云端按张计费）
- 撤掉提示词新增章节：4459 + 420 + 720 = 5599 / 5600，仅余 1 字
- `test/photo-e2e.mjs` 加两条断言：当地时刻、别连着再调

## 0.6.6 — 2026-11-05
- 邀约改为全球可见、同城排最前；仍不可指名、无私聊，展示名字 / 想去哪 / 几天 / 一句话
- 发起者侧补齐：接的瞬间服务端写入 `taken_pet`，发起者下次排表认领一次（`owner_seen`）并同去该城
- `invites` 加 `taken_pet`、`owner_seen` 两列，线上 D1 已 `ALTER TABLE`，`schema.sql` 同步
- 语义定为「各自走、到了各待 N 天、谁先到谁等」
- 441 条测试全绿；新增全球可见、同城优先、接的人名字落库、发起者只认领一次、认领后建约定并推事件

## 0.6.5 — 2026-11-05
- 同城查询顺带回 `pool`（`COUNT(DISTINCT uid)`，只算今天、不分城市），面板增一行「池子 · 今天一共 N 只」
- `pool` 只回数量不回 uid 与名字；缺字段、字符串、负数一律按 0，不显示该行
- 两端互不可见：共用 OneDrive 日记目录得到同一 `meet-uid.txt`；位置只在排当天表时上报
- 438 条测试全绿；新增 `pool` 透传（37 / 缺字段 / 字符串 / 负数）与池子总数进快照

## 0.6.4 — 2026-11-05
- 仅文案/文档调整（代码未改）：简介口径由「自己搭服务器」改为默认填公共池 `https://cooppetsjourney.top`
- 默认值仍为空（留空照常旅行）；写明会被看到的是宠物名、在哪座城、时段，范围限同城同时段、24 小时过期、只能看不能聊
- 改三处：设置页说明（纯文本）、简介中英文、README「碰面」章节（公共池置前、自建降为备选）

## 0.6.3 — 2026-11-05
- `她此刻` 页签增一行：「同城 · N 个也在这一带」「同城 · 这段时间没别人」「找伴 · N 个在找伴」「约好 · 小满 · 还剩 2 天」
- 未配服务器且无约定时整行不出现；配了没人写「没别人」而非隐藏
- `journey.arrive` 正文补「小满也在这一带」，复用 `rebuildPlan` 已有数据，不额外发请求
- 设置页说明补「填完界面上会有什么变化」
- 436 条测试全绿（十四份文件），新增 `test/social.test.mjs` 六条；`home-reason` 回程死锁窗口 48 → 72 小时

## 0.6.2 — 2026-11-05
- 仅文档/简介调整（代码未改）：README「碰面」改以 Cloudflare 为主路径（免费额度 10 万次请求/天），腾讯云降为备选
- 腾讯云实测：PostgreSQL 8571 核秒/天 ≈ 814 资源点，云函数 96 次 1.14，网关 327 次 2.68，3000 点约 3.5 天
- 记录 `*.workers.dev` 在国内被 DNS 污染（解析到 `118.193.240.37` 等），须绑自有域名
- 简介中英文同步：「自己起一个免费环境」补为 Cloudflare 额度最大、腾讯云也能起

## 0.6.1 — 2026-11-05
- 版本号规则改为补丁位封顶 20 进位；0.5.45–0.5.50 从未发布，从线上 0.5.44 直接跳 0.6.1
- 简介补「他点名去哪、怎么去照办」，动作清单补 `journey_go_to` / `journey_return_home` / `journey_photo`（中英文）
- 修回程死锁：143 个世界天卡在曼谷，`purseRangeKm()` 在「钱空了」只给 200 公里，周边候选集为空
- `affordMode` 收一对起终点，回程放行「这一对真能走的方式里最便宜的那种」（曼谷→兰州走飞机、欠票到家结清）
- `journey_go_to` 补挡往回走 / 打短工 / 到出门上限，`journey_accept` 补「打工期间不接」，`st.pledge` 换 `activePledge(now)`
- `cityByName` 认景区后缀（大峡谷国家公园→大峡谷）；430 条测试全绿，`tools/longrun.mjs` 四档 × 144 世界天全过（新增 `goto` 档）

## 0.5.49 — 2026-11-05
- 根因：`pickMode` 的 `short` 档管 0–400 公里，自行车固定 5 分高于火车 3 分，`maxKm: 150`，90 公里按权重最可能骑车
- 权重改随距离：自行车 ≤25km 5 分、≤60km 1.2、更远 0.15；电瓶车同理（≤20 / ≤60 / 更远）
- 新增 `journey_go_to` `{ city, mode? }`，地点必填、方式可选，不填由她自己挑
- `mode` 认中文口语（高铁/动车、飞机/航班、自驾、大巴、轮船、摩托、自行车、电瓶车、步行），认不出不猜、列出可用项
- 边界：点名方式走不了须说明原因不得静默替换；去「家」不走这条；在路上 / 休息 / 有约定不出发；从家走 `depart` 的 `manual` 分支跳过 7–21 点窗口
- 424 条测试全绿，新增 `test/goto.test.mjs` 11 条（90 公里抽 800 次自行车占比 <5%）；提示词 5598/5600；未发 npm

## 0.5.48 — 2026-11-05
- 客户端接上邀约：新增 `journey_invite`（不指名）、`journey_accept`（不带 id 看同城、带 id 接下）
- 状态新增 `pledge`（`acceptedAt` / `arrivedAt` / `days`）；`moveOn` 钉死目的地、`stayTick` 天数满才走（不套 2 天 + 15% 骰子）、`journey_now` 与事件正文同显
- `moveOn` 增 `afterPledge`，待满动身那一刻才结约定；买不起票则约定保留、次日再试
- 服务端 `cloud/sight` PG 版补 `/sight/invite`、`/sight/accept`，接单用 `UPDATE ... WHERE taken_by = ''` + 回读比对，按请求形状分派路由
- 修 `meetOptions()` 缺 `meetUrl` 时 `.trim()` 抛错（50 世界天刷 2532 条）、`test/sim.mts` 改用 `{...JOURNEY_DEFAULTS(), …}`
- 部署 `presence` / `invites` / `rate` 三表（migration `20261105090517_sight_invite_tables`），超时 3 → 10 秒；367 条测试全绿；未发 npm

## 0.5.47 — 2026-11-05
- 服务端做宠物名与「在干嘛」过滤：写入前洗一遍、读取时再过一道，命中替换为「一只鱼」不拒收
- 词表 15 个多字脏话（`BANNED_WORDS` 环境变量可追加），另认形状：URL、域名、`加微信`、手机号、6–11 位纯数字、`私聊/扫码/返利/代购`、连续重复刷屏
- 测试含 21 个真名不误伤（大肥鱼、长沙、Mochi、小鱼2026）
- 邀约服务端：`POST /sight/invite`、`POST /sight/accept`、`GET /sight/invite?city=&uid=`，只存「谁、从哪、想去哪、几天、一句话」，不做语义撮合
- 三条规矩：24 小时过期且不通知发起者、返回不含发起者 uid、`note` 为唯一自由文本；接受用条件更新，并发只一人成功
- 限额一天发 3 条、接 1 条；318 条测试全绿（邀约 12、过滤 7）；客户端仍未接入；未发 npm

## 0.5.46 — 2026-11-05
- 新增 `site/` 三个单文件页：`index.html` 落地页、`meet-setup.html` 配置助手（可单独分发）、`admin.html` 运维面板
- 配置助手解决三坑：填成控制台网页地址、uid 混淆（可生成 / 存 `meet-uid.txt`）、填完没反应分不清原因；只做只读探测不发上报
- 服务端新增 `GET /admin/stats`、`GET /admin/list`，`x-admin-key` 头鉴权
- 未配 `ADMIN_KEY` 时整条路 404，密钥用恒定时间比较，只接受 GET，uid 打码为 `abcd…ef01`
- CORS `allow-headers` 补 `x-admin-key`（原来只有 `content-type`，预检会拦死）
- 299 条测试全绿（+6）；三页面真浏览器验过，配置助手打腾讯云服务端 1866 ms；未发 npm

## 0.5.45 — 2026-11-05
- 修 `neighborLine()` 只用 `who[0]`、`who[1]` 丢掉第三个邻居（服务端一次正好回三个）；单数时量词从「一个」改对
- 每日硬顶改 `rate` 计数表（读 1 行写 3 行），替代 `COUNT(*) FROM presence`——8 万行表上每次 POST 读 8 万行，62 次上报烧光日额度
- 限速口径由「同 uid 间隔 20 秒」改为「一天 50 次」，同格重复报由 upsert 天然幂等
- 每日硬顶按行算：一次写 4 行（`presence` 1 + `rate` 3），8 万行 ÷ 4 = 2 万次
- 加 `scheduled()` 定时清理（每小时删 4 天前，每次限 5000 行）
- 293 条测试全绿（+8）；端到端真 HTTP + 真 SQLite 14 组通过；免费版约撑 2000 活跃用户

## 0.5.44 — 2026-11-05
- 127 条视觉锚点复核：93 keep / 21 update（补配角）/ 13 fix（事实错），共改 34 条
- 硬错举例：迪拜哈利法塔改到市中心（人工湖与玻璃高楼）、西宁塔尔寺改湟中鲁沙尔镇莲花山沟谷、昆明西山改断层崖高出滇池四到六百米
- 另修格尔木盐盖与卤水分层、北京故宫青灰城砖加朱红宫墙、郑州二七塔白水泥干粘石、兰州南岸城关区高楼
- 逐条双重校验，文件原文与清单逐字相符才替换，34/34 写入成功
- 274 条测试全绿（含每城一条、20–45 字、无评价词）

## 0.5.43 — 2026-11-05
- 补 105 个城市：景点 782 → 1095（每城最少 4 → 7）、美食 0 → 105 城 313 道、节庆 24 → 62 城
- 新增 `City.foods` 字段，`dayplan` 按早/午/晚各取一样（兰州牛肉面/酿皮子/甜醅子，敦煌驴肉黄面/胡羊焖饼/泡儿油糕）
- 无菜名的 22 城退回 `foodHint` 方向描述兜底
- 夜市未动：`NIGHTS` 表 127 城本就有值，写入只补空，agent 报的 43 处未采用
- 修两处名称互相包含：舟山 `普陀山观音法界` → `观音法界`，北海删 `涠洲岛天主教堂`
- 274 条测试全绿；105/105 覆盖、0 处重复

## 0.5.42 — 2026-11-04
- 模型名「不存在」时拉服务端列表（带 `?type=image`）做模糊匹配，提示 ID 需「厂商/模型名」前缀并列出候选
- 例：填 `Z-Image` 时提示应为 `Tongyi-MAI/Z-Image-Turbo` 或 `Tongyi-MAI/Z-Image`
- 拿不到列表返回 null，照常报原错

## 0.5.41 — 2026-11-04
- 新增 `nearestSize`：从报错的尺寸枚举里直接挑，判据是宽高比距离而非像素数（16:9 的 `1664x928` → `1344x768`，不是 `1568x672`）
- 认 `x` / `×` / `*` 与中文冒号分隔符；无候选返回 null，退回删尺寸用默认值
- MOSS-Image 只认 8 个固定档（1024x1024、832x1216、1216x832、896x1152、1152x896、768x1344、1344x768、1568x672）且必填
- 274 条测试全绿（+3）；实测 `1664x928` 自动切 `image_size` 并换 `1344x768`，31 秒出图

## 0.5.40 — 2026-11-04
- 修 seed 固定 42 命中 ComfyUI 执行缓存：提交前用 `randomizeSeed` 换 `seed` / `noise_seed`，连线来的种子不动
- 缓存「秒回」使连点锁失效，是前一个 bug 的放大器
- 修 `replaceDay` 过滤条件 `handle !== keepHandle`：同图两次拍摄 handle 相同、旧记录删不掉，改为同城同日只留最前一条
- 清 `photos.json` 三条重复记录（所指文件在媒体库均不存在），备份 `%TEMP%\photos-backup.json`，7 条收成 5 条
- 270 条测试全绿（+4：种子要换、连线种子不动、同图只留一条、旧 handle 可替换）；未发 npm

## 0.5.39 — 2026-11-04
- 「碰面」说明改为两条路并列：填群主给的地址，或自建（`cloud/sight/` + 腾讯云开发免费版，十几分钟一套）
- 补一句「只有你一个人用时『谁也在这儿』永远不出现，是正常的」
- 清 markdown 残留：设置页纯文本不解析 `**`，改「不填＝照常旅行」与 0.5.35 的 workflow 说明两处
- 新增测试遍历 `journeyConfigGroups()` 的 `description`，出现 `**`、markdown 链接或标题即失败
- 266 条测试全绿（+1）；未发 npm

## 0.5.38 — 2026-11-04
- 视觉锚点补「地标与城市的关系」：拉萨改「布达拉宫立在城中的红山上，山脚是密集的藏式民居」、曼谷改郑王庙 + 河对岸密集楼群
- 扫出含地标词（宫/寺/塔/楼/桥/阁/庙）却无人烟词的条目 23 条，逐条核过
- 该条写进 `VISTA` 维护注释第 5 条规矩
- 「Value not in list」改读 ComfyUI 400 响应 `node_errors[].errors[].details`，直接说明缺哪个模型文件（节点 66 `UNETLoader` 要 `z_image_turbo_bf16.safetensors`）
- 错误识别改用显式 `ours` 标记，不再靠 `/ComfyUI 拒了|没给 prompt_id/` 正则
- 另给 `pet-qwen.json`（`UnetLoaderGGUF` + Qwen-Image，20 步 / cfg 2.5 / euler）；265 条测试全绿；未发 npm

## 0.5.37 — 2026-11-04
- 127 条视觉锚点逐条上网核证 121 条，改掉 11 条事实错
- 举例：兰州中山桥钢架暗红 → 铁灰色、曼谷郑王庙金色琉璃 → 灰白基调嵌彩色瓷片、乌鲁木齐博格达北面 → 东南方
- 判 `wrong` 需明确证据，搜不到只记 unsure 不改
- `withSize` 注释与实现对齐：保留「改所有根 latent」（只改一路会出两张不同尺寸且不报错）
- 265 条测试全绿（+1 多 latent 支路）；1016 条提示词扫描（127 城 × 4 时段 × 有人/无人）零冲突；未发 npm

## 0.5.36 — 2026-11-04
- 视觉锚点：`src/geo/cities.ts` 新增 `VISTA` 表，127 城（国内 90、国外 37）各一句外观描述，`vistaOf(cityId)` 查，覆盖 782 个景点
- 锚点写法：只写颜色/材质/植被/水色/光线，20–45 字，不写历史活动与评价词；路上照片不加锚点，查不到退化为只有地名
- workflow 文件选择：宿主不支持拖放，改用 `x-path` 配 `extensions: ['.json']` 渲染成文本框加选择按钮
- `parseWorkflow` 收两种形态：以 `{`/`[` 开头当 JSON 原文，否则短串且无换行当路径读文件；路径打不开单独报错
- 测试：新增 `test/vista.test.mjs` 8 条，全口径 264 条通过

## 0.5.35 — 2026-11-04
- 出图尺寸：新增配置项 `宽x高`，留空 `1024x1024`；云端走 `size`/`image_size`，ComfyUI 写 latent 节点 `width/height`，自动吸附 8 的倍数
- ComfyUI 节点识别改按「有 width/height 且无上游连接」认主 latent，跳过 `LatentUpscale`；找不到节点或写法不识别时明确报错
- 去水印：新增配置项三档 `auto`/`off`/`crop`，裁掉底边 8%（1024² 实测水印占 `y=956–988`，70px、6.8%）
- `auto` 只按协议判断，本地 ComfyUI 出图不裁；裁切为零依赖 PNG 解码/重编码 `src/png-crop.ts`，只认 8 位非隔行灰度/RGB/RGBA
- 重编码用 Sub 滤波，文件 1.83MB → 1.68MB（filter 0 会涨到 2.32MB）
- 测试：新增 `test/size-crop.test.mjs` 8 条，全口径 253 条通过；带水印 1024² 图裁后 1024×942

## 0.5.34 — 2026-11-04
- 出人：新增配置项 `imageCast`，留空=不提人（原行为），填了=拼入人物描述并把「没有人物」换成「只有这一个人，不要出现其他人」
- 两句不能并存，专设测试盯着提示词冲突
- 实测本地 Qwen-Image 单张 80–90 秒，六项外观特征全中；固定长相仍需 LoRA，换种子或底模会变
- ComfyUI 排查：`cfg` 是内存活引用，直接改 config.json 不重读，须重启 Core
- 模型路径可能由 `extra_model_paths.yaml` 指到别处，看启动日志 `Adding extra search path`
- node `fetch` 不走全局 HTTP 代理，探本地端口用 curl 会被转成 502

## 0.5.33 — 2026-11-04
- 生图接口：新增 `comfyui` 类型，链路 `POST /prompt` → 轮询 `/history/{id}` → `GET /view` 取图，提示词写进节点 `inputs.text`
- 新增三项配置：生图接口类型（`openai` 默认 / `comfyui`，必须手选）、ComfyUI 工作流（Save API Format JSON）、提示词节点 id
- 提示词节点按采样器 positive 连线挖，不按编号取；挖不出返回 null 让用户填，不瞎指
- 不改 workflow 原有尺寸；`history` 出现条目即视为结束，避免没接 Save Image 时等到 180 秒超时
- `photoConfigProblem()` 收拢配置完整性判断，替换拍照/工具前置/灯/面板按钮四处；面板诊断改由后端给 `diag.line`
- 照片灯新增「选了 ComfyUI 却没粘 workflow」；新增 `test/comfy.test.mjs` 16 条，全量 241 条通过

## 0.5.32 — 2026-11-04
- 拍照工具：新增无参工具 `journey_photo`，她要照片就直接拍并随消息发出，描述里写明不要让人去点按钮
- `webUi` 的拍摄场景判定抽成 `photoSceneNow()`，按钮与工具共用，旅行中拍 `leg.toId` 一带
- 成本闸（7–20 点、一天一张）只约束她自主要拍的，人明确要求的放行
- 回家原因：从 `forced` 真/假细分为 `done`、`limit`、`broke`、`called` 四种，存入 `homeReason`
- 原因随事件正文、`{{journey.now}}`、`journey_now` 回执三处走；回程另存 `returnReason`，避免到家时丢失

## 0.5.31 — 2026-11-04
- 碰面地址：不再无条件补 `/sight`，带或不带 `/sight`、末尾斜杠都认，避免拼成 `/sight/sight` 返回 404
- 设置项说明补齐「不填＝照常旅行，只是永远一个人」，以及同城同时段最多碰上三只、填完不用重启
- 服务端：CloudBase（PostgreSQL 版）建 `presence` 表、`sight` 云函数、`/sight` 路由，实测上报与查询、排除自己、400、跨域均通过
- 跨域：控制台开关注开后响应里没有 `access-control-allow-origin`，改为云函数自加响应头并处理 OPTIONS 预检

## 0.5.30 — 2026-11-04
- 城市：新增徐州（云龙湖、龟山汉墓、徐州博物馆等六处）与佛山（祖庙、南风古灶、清晖园等六处）
- 城市来历：新开 `lore` 字段，徐州用「历代大规模征战五十余次」，只在到站当天说一次，不塞进 `spots`
- 夜市：`NIGHTS` 只覆盖三十来座城，改为提示词约束「也不许编不存在的事」，未给一百多座城硬凑
- 提示词 5600 字上限，新约束并进第 1 条，硬约束仍三条；测试盯着「压缩时不许删硬约束」
- 巴黎「没下飞机」为时区误会：面板「现在」是莫斯科时间、ETA 是巴黎时间，差两小时；ETA 只在真跨时区时标注

## 0.5.29 — 2026-11-04
- 碰面：新增配置项「碰面（和其他宠物在同一处）」，填服务器地址；留空则整个功能不工作，一个请求都不发
- 流程：先查同城同时段有谁 → 排作息时把邻居带进去 → 再以 `void` 上报「我在这儿」，报不上去不拖慢当天
- 同一格（uid + 城 + 日 + 时段）只留一条，一天里换几个地方留最后一次
- `src/meet.ts` 不提供 post / reply / friend，服务器只回 `pet` 与 `doing`，无 id 无时间戳
- 匿名 id 存日记目录 `meet-uid.txt`，随同步盘走；服务端在 `cloud/sight/`，CloudBase 免费版 3,000 资源点/月≈几百人

## 0.5.28 — 2026-11-04
- 出游上限：由「月」改为「周」，范围 1–52 周（1 周 = 7 天），默认 26 周，等价原 6 个月
- 旧配置 `maxTripMonths` 不再读取，落到新默认值，调过该项的用户需重填一次
- 实测：上限 1 周时已出门 8 天回家、5 天仍在外；上限 4 周时 20 天仍在外、30 天回家

## 0.5.27 — 2026-11-03
- 住宿漂移：`this.plan` 只活在内存，重启扩展或 plan 被置空（跨天加钱紧、改配置、同步时钟）后 `rebuildPlan` 会重新掷店
- 修法：两处 `Math.random` 换成按场景算的种子 `${city.id}|${stayStartedAt}|${isTight ? "tight" : "ok"}`
- 同一次入住、同样钱况重启多少次都是同一家；钱紧时种子跟着变，「紧就换便宜的」仍成立

## 0.5.26 — 2026-11-03
- 补拍错城：`hereId` 在 `traveling` 时仍是出发城市，补拍按钮一直拿它去拍，人在路上照片还留在原地
- 修法：补拍前看阶段，在路上拍 `leg.toId` 一带并换成窗外画面（`onRoad`），时区跟目的地走；在城里照旧拍当前城市景点
- 提示词只管「拍成什么样」，管不了「拿哪座城市去拍」，问题在传错的变量

## 0.5.25 — 2026-11-03
- 仅文案/文档调整：补回 0.5.24 说明里被 shell 双引号吃掉的反引号段落（`affordMode()` 那句），代码无改动

## 0.5.24 — 2026-11-03
- 预算漏洞：`affordMode()` 在 `left <= 0` 时返回 `undefined`，语义成了「不做任何限制」，零余额仍可买机票住店
- 修法：正常行程余额见底一律不放行（`() => false`），回家路上只留公交与步行
- 中途选站上限 `Math.max(200, left * share)` 的 200 地板只在 `left > 0` 时启用
- 验证：144 天/预算 3000 净花从 18,577 降到 2,349 与 2,979；48 天/3000 为 1,422，48 天/20000 为 18,950

## 0.5.23 — 2026-11-03
- 路上节点：按行程长短分档，短途 3、中程 6、长途 10，阈值取 8 小时与 30 小时
- 实测 4 小时 2 条、7.9 小时 3 条（短途封顶）、8 小时 4 条、20 小时 6 条（中程封顶）、30 小时与 400 小时 10 条
- 文案未加档位，调用方把节点归一化成「第一段 / 中间 / 最后一段」，中间可重复使用

## 0.5.22 — 2026-11-03
- 路上节点：由 3 条改为 6 条上限，不做真无上限（一百小时行程会算出两百个节点而复读）
- 文案档位不变，节点归一化成「第一段 / 中间 / 最后一段」，中间可重复
- 同步说明补充「别两台同时开着」，两台同写同一目录会互相覆盖
- 简介：`package.json` 顶层 `description` 由 154 字补到 236 字，写入「路线是一条线」「雨天取消日出」「钱不够会打工」「回家是一站一站走」

## 0.5.21 — 2026-11-03
- 倍速还原：面板新增「恢复正常」按钮（仅倍速不是 1× 时出现），倍速回 1× 并把她日子拉回此刻，走 `ctx.setConfig` 可持久
- 多设备同步：设置项标题由「日记保存位置」改为「多设备同步（日记与旅行记忆）」
- 说明补「两台电脑都要填同一个路径」；只要填了就在面板底部显示该路径

## 0.5.20 — 2026-11-03
- 路上拍照：`photoPrompt` 支持「在路上」，写成窗外风景并带交通方式；行程中段（`idx === 1`）拍一张，一次行程最多一张
- 路上那张按 `road` 伪城市记录，与城内游览互不挤占，相册城市名显示「路上」
- 城市：新增常熟（87 → 88 座），景点虞山、尚湖、兴福寺、方塔等八处，`air: false`（民航需去无锡或上海）
- 初始城市：`resolveHome()` 的 `problem` 此前没有调用点读取，现在写进启动日志、快照与面板底部，仍按兰州兜底
- 航线：轮渡本就可用（三亚 `port: true`，`cities.ts:569`），一步到家的真因是 `pickDestination` 按「离目标更近」选到买不起的站
- 新增 `purseRangeKm()`，按公交 0.4 元/公里估、只用一半余钱买路；两处 `maxKm` 与之取小，三亚召回连跑 6 次全部走回
- 票价：`plane` 由 1.5 降到 0.4 元/公里（兰州—三亚 2057 公里 3085 → 823 元）；`goHome` 票钱不超余钱八成则直飞到家
- 记账：扣钱改走 `fareOf()`，跨国加价到 0.85 元/公里；48 天/预算 3000 由 47,754 降到 2,718 与 2,624

## 0.5.19 — 2026-11-03
- 召回：面板「同步」旁新增按钮（返程中保留但禁用），聊天新增工具 `journey_return_home`，描述写明只有用户开口才调
- 走正常返程，远则一站站走、近才一趟车到家；打工中途召回则撂下工，已按天结的工钱不动
- 三亚召回一步到家源自 `moveOn` 的 `settleHome` 兜底（轮渡未建模），本轮不改根因，改回执分「走回去」与「一步到家」两种说法
- 到家事件由「一路走回来，最后一程 2057 公里」改为「最后这一段」
- 提示词：加工具表一行后超 56 字，压掉三处回到 4478（上限 4480）

## 0.5.18 — 2026-11-02
- 图标：改用 `cortico.icon`，必须是包内相对路径，只收 `.png`/`.webp`/`.svg`（`ICON_TYPES`），不合法则忽略并给出警告
- 新增 `assets/icon.png`，512×512 圆形四角透明，由 832×1216 原图裁 `(66, 30, 766, 730)`，圆形蒙版 4 倍超采样再缩回
- 体积 412KB 降到 52KB（256 色）；`files` 收录 `assets/`
- 撤掉 README 顶部大图与 `package.json` 顶层 `icon` 字段；`GET /api/extensions` 中该扩展 `icon` 已为 `true`

## 0.5.17 — 2026-11-02
- 包页面：npm 包没有「头像」概念，左上圆图是发布者 Gravatar 无法改；改为把图放进包内并在 README 顶部引用
- 图从 832×1216 裁整宽正方形并缩到 512×512，行李箱与右下角「AI生成」一并裁掉
- `package.json` 加 `"icon": "icon.png"`，npm 不认但部分扩展市场会读；该方向在 0.5.18 被推翻

## 0.5.16 — 2026-11-02
- 日记按月：改为 `<目录>/2026-11.md`，一天一条目、新的在最上，格式仍是 `---` 元信息加正文；旧单天文件并入后挪进 `_bak/legacy/`（不删）
- 月文件冲突副本按天合并、取文件更新的那份；正文里的 `---` 靠「yaml 必须有 date」区分，不算分段
- 记忆拆分：位置/路线/时钟/去重留 `state.json` 本机；`everVisited`/`wishes`/`spent`/`earned` 存 `travel-memory.json` 随同步盘走，并集合并、`spent` 取大
- 面板：时钟下常显所在地时区（`UTC+9` 等，`Intl` 算），只有拉开一天以上或超出天气预报窗口才显示「比你快多少」与「同步」
- 自查修静默丢数据：`readMonthFile` 读失败返回 `ok: false` 不写、解析失败先存 `_bak/<月份>-unreadable-<时间>.md`、坏 JSON 改名 `.bad.json`
- 日记新增 `dateKey`/`month` 入口（原 `days` 上限 60），新增 `stayDayIndex()` 修下午到、次日早上 `dayIndex` 为 0，`weatherLine()` 先 `trim()`
- 预算四档：宽裕 ≥30% 且 ≥900、紧 <30%、见底 <10% 或 <420（只挑 600 公里内、禁飞机）、空了 <3% 或 <160（打工六天）；新增 `affordMode()`、`workStints`
- 节日：新增 `src/plan/holidays.ts`，地方节庆优先、其次全国性节日，农历用 ICU `en-u-ca-chinese` 算；测试 163 → 188，全套 259 条通过

## 0.5.15 — 2026-11-01
- 生图错误处理：不再用 `res.json()`，改先取原文，失败时报响应大小、原始错误、开头 160 字符，长 base64 折成 `<base64 N 字符>`
- `b64_json` 裸换行修复：改按字段定位值为「不是长度阈值」，删除 base64 值内部空白后再解析
- b64 分支改按文件头认 PNG/JPEG/GIF/WebP，不再硬写 `image/png`；认不出时报前 16 字节
- 测试 212 → 222（photo-e2e 14 → 17：占位符、裸换行、非 JSON 各一条）

## 0.5.14 — 2026-11-01
- `maybePhoto` 四个静默 `return` 补原因：`this.shooting`、`!cfg.imageApi`、`hour < 7 || hour >= 20`、当天同城已拍
- 手动补拍不再受 7–20 点时间窗约束，时间窗只拦自动那条
- `shoot` 由 `void this.maybePhoto(...)` 改为 await，回执带接口 host、模型、密钥是否填、当地时间，面板显示
- 跳过原因分级：手动记 `info`，自动记 `debug`
- 测试 209 → 212

## 0.5.13 — 2026-11-01
- 动作词表改为从宿主 `resources/app` 找根、经 `worlds.desktop-pet.skin.figure` 读 `figure.json` 首选中文名（whale 67 个别名去重后 30 个）
- 词表经 `{{journey.actions}}` 注入提示词，每次前缀重建都重算；读不到则降级内置清单，日志 warn 并在 `note` 写原因
- 词表不做缓存（`world.ts` 里不许出现 `Date.now()`，有测试守着）
- 新增 `action-wishes.ts`：每十分钟扫 session，按 `call_id` 去重，累计进 `data/action-wishes.json`，`journey_stats` 回执带「想做但没做出来的动作」，攒 3 次标可做
- 提示词长度测试拆两条口径：模板 ≤ 5000，真实段（模板 + 注入 + 动态预算）≤ 5600（实测 5112）
- 测试 211 → 216

## 0.5.12 — 2026-11-01
- `Beat` 加 `until`，景点成为时间段：上午处 2 小时一刻、下午处 3 小时一刻、整天要撑到 17:30
- 段内插一条同地点中段话，四条模板按城市+日期+地点轮换；中段撞已有节点只往前挪
- 现状加一行「此刻在伏羲庙，算着待到五点三刻」；「下一个点」跳过中段话
- 动作名由英文 id（`walk`/`sit`/`look`）改中文名，只留当前立绘真有的；提示词 4998 → 4682 字
- 三条老测试计数口径从「节点数」改为「不同地点数」
- 测试 209 → 211

## 0.5.11 — 2026-11-01
- 判重放行手动补拍：`replace=true` 跳过判重，成功后替换当天旧记录，旧媒体文件保留
- 新增 `photoError` 进快照与相册接口，显示在照片墙下面；前端由写死等 12 秒改为轮询到照片更新或有失败原因
- 返回体解析兼容 `data` / `images` / `output` / `outputs` / `result`，元素可为字符串或对象
- 更正 0.5.10 的「账户余额不足」：402 由连续请求触发，限额未知但非欠费
- 测试 206 → 209（photo-e2e 8 → 11）

## 0.5.10 — 2026-11-01
- 图片落盘扩展名改看文件头（PNG/JPEG/GIF/WebP），响应头仅在 `image/*` 时采信，修掉存成 `.bin`
- `Beat` 直接带 `spot`，不再从「下午，伏羲庙」反解地名，反解只作老状态兜底
- 补齐运行时 `JOURNEY_DESCRIBE` 缺失的 `journey.photo` / `journey.mishap`，并加测试锁住两边一致
- 生图请求带 `watermark: false`，服务商不认则按阶梯去掉、最多三次；硅基流动 Kolors、Z-Image-Turbo 仍带「AI 生成」水印
- 测试 198 → 206

## 0.5.9 — 2026-11-01
- 生图请求用三个开关描述：`size` / `image_size` 字段名、是否带 `response_format`、是否带尺寸；每次 400 按错误文本只改一项，最多三次
- 实测硅基流动、阿里百炼只认 `image_size`；部分自建兼容层见未知字段直接 400
- 生图测试 4 → 7 条，新增三条用真实 HTTP 服务装
- README 补硅基流动一档：注册可用、国内外直连、`Kwai-Kolors/Kolors` 免费

## 0.5.8 — 2026-11-01
- 城市表补 17 行（阿根廷 4、美国 5、加拿大 3、墨西哥 4），剔除「加州 1 号公路」与重复洛杉矶，共 124 城
- 重复的洛杉矶并进老行（补格里菲斯夜景），新行标「（重复）洛杉矶」保留未删
- 「加州 1 号公路」拆成圣巴巴拉、蒙特雷；优胜美地、大峡谷按国家公园单列为「城」，需住两晚
- 无机场城增至 4 座（京都、优胜美地、大峡谷、瓜纳华托），从旧金山、拉斯维加斯、墨西哥城陆路接驳
- 气候表补阿根廷、加拿大、墨西哥；墨西哥城加 `port: false`（海拔 2240 米）；清掉 9 处零宽字符
- 简介按「一起听歌」的标准重排

## 0.5.7 — 2026-11-01
- 反馈按钮由 `mailto:` 改为把整封信复制到剪贴板，另加「打开网页邮箱」走 https（宿主 `setWindowOpenHandler` 只放行 `http(s):`）
- `window.setTimeout` 换成裸 `setTimeout`，避免 DOM 桩无 window 时抛错
- 测试由断言 mailto 前缀改为点按钮检查剪贴板内容，桩补事件记录与剪贴板

## 0.5.6 — 2026-11-01
- 反馈邮箱默认值由留空改为 623263325@qq.com，可在设置 › 反馈修改，清空则整块不显示
- 发信仍为点击才发，内容只含用户填写项 + 版本号 + 当时所在城市

## 0.5.5 — 2026-11-01
- 更正 0.5.2 的「她放不了」：外部点播协议关死只堵一条路，`pet_cua_windows / focus / screenshot / click / type` 可自行操作播放器
- 宿主权限 `worlds.desktop-pet.cua` 策略为 `ask-once`；动别人的播放器前先问一句
- 本次只改描述，能力未变；测试 200 项照旧

## 0.5.4 — 2026-11-01
- 京都改回「无机场」，经东京转 JR 前往；新增 `canTravel(from, to)` 与挑交通方式共用同一套规则
- 选目的地候选加可达过滤：上海选 800 次京都出现 0 次，从东京选出现 108 次
- 回程补接驳：回不去先挪到最近的可飞枢纽，京都 → 东京（新干线两小时一刻）→ 兰州，300 次实测全为东京
- 新增测试：上海选不到京都、京都能到、京都回兰州首站东京，另盯「孤岛」进出与回家（允许一跳）
- 测试 200 项

## 0.5.3 — 2026-11-01
- `journey_now` 工具描述补两项：今天的地方在哪些作品里出现过、刚到新地方想听首歌
- 最低宿主版本写作 Coopani 0.2.17，功能无变化

## 0.5.2 — 2026-11-01
- 新增札幌、京都、里约热内卢三城；景点按地理相邻归并（岚山+天龙寺、三千院+贵船神社同一天）
- 札幌含电视塔、大通公园、藻岩山夜景、2 月雪祭；京都含清水寺、伏见稻荷、岚山、11 月红叶季；里约含基督山、糖面包山、2–3 月狂欢节
- `F()` 不再把机场/铁路/码头写死为 true：京都无机场、里约无客运铁路、札幌无码头；里约改湿热，札幌靠「雪」标签判冷
- 交通加陆路判定：跨海国家之间只剩飞机与船，英法隧道单独放行；实测上海→京都 300 次一次飞机都没有
- 圣地巡礼首批 10 条（京都清水寺—名侦探柯南 迷宫的十字路、东京涩谷—咒术回战、罗马—罗马假日），札幌与里约留空；一天最多提一次，不得声称看过作品
- 面板底部加「说两句」反馈入口（版本号与所在地预填，收件地址默认留空）；新地方头两天现状加「想听当地的歌」；最低宿主版本 Coopani 0.2.17

## 0.5.1 — 2026-11-01
- 地点支持标注停留时长：`黄山风景区（2 天）`、`华山（整天）`、无标记按半天；半角 `(2 天)` 也认
- 同地连续格合并成一条，第二天说「还在黄山风景区，今天换条路走」
- 新增华山（陕西，含西岳庙、仙峪、华阴老腔）、檀香山（威基基、钻石头山、恐龙湾，价格指数 5.0，仅欧胡岛）
- 测试 143 项；一条老测试门槛由「spots 条数」改为「slots 格数」

## 0.5.0 — 2026-11-01
- 白天清单移除全部吃食条目，共 105 条；删后不满 6 条的 21 城各补一处真地点（西安碑林博物馆、喀什高台民居、重庆李子坝轻轨站）
- 现为 102 城 628 条，每城 6–7 条
- 测试由「不许一天排两顿吃」改为「白天清单里一格吃食都不许有」

## 0.4.9 — 2026-11-01
- 夜间活动改读 `City.night`，只填夜里才成立的事；102 城中 60 城有，其余 42 城回酒店并说明
- 新增 `City.festival`（名称+月份+一句话），只在「整天在城里」的下午插一条，到达日不插；覆盖 16 城（雪顿节 8 月、那达慕 7 月、冰雪节 1–2 月）
- 节日只按月不按日：按藏历农历走的节日不写死日期
- 12 城白天列表里的夜市挪到夜里，空位补真地点（兰州补水车博览园、西安补小雁塔）
- 测试 139 项（新增 6 项）

## 0.4.8 — 2026-11-01
- 每城景点由 3 条扩到 6–8 条，条目总数 380 → 712，港澳从 0 补齐
- 顺序即类型：`spotText` 按 `dayIndex * 2 + index` 取，0–1 地标、3 市集/老街、4 本地吃食、5 公园/乐园/沙滩、6–7 其余
- 「吃」只写品类不写店名（一碗牛肉面），地标、市集、乐园用具体名字
- 修掉港澳 spots 为空、5 处同地重名、3 城一天排两顿吃
- 测试 133 项（新增 4 项：每城至少 5 条、同城不许同地、不许一天两顿吃、住三天不许泛化）

## 0.4.7 — 2026-11-01
- 照片页原图目录挪到照片墙下方，补一条虚线分隔
- 兼容 Coopani 0.2.17（cortico 子模块 v0.2.12）实测：面板只用 `--jr-*` 变量，未引用宿主样式类
- 宿主未改 World 的 `ctx` 契约（`invoke` / `on` / `signal` / `root`）；`/api/webui/manifest` 里 14 个 provider 无 error

## 0.4.6 — 2026-11-01
- 本版未发布，攒着
- 修连续两天排同一景点：`spotText` 索引写死 0 和 1，`index % spots.length` 取模从未生效；改为按在城天数推进，一天用两个名额，用尽退回泛化说法
- 泛化说法做成池子按天轮换，避免一城住三天排出三句一样的话
- 新增配置「画面风格」：留空为写实、`none` 只描述场景、其他作前缀并去掉写实两句；无人物/文字/水印/边框四条硬约束保留
- 照片页显示媒体库目录与文件名，支持「复制路径」（`navigator.clipboard`，失败退回 `execCommand`）；水印未做
- 地标 258 → 380 个，国外 16 城全部到 6 个；测试 173 项

## 0.4.5 — 2026-11-01
- 倍速统一走 `speedNow()`：非有限数、零、负数一律当 1，上限压到 240（巡检最短 3 秒一次）
- 修掉 `Math.max(0.1, speed)` 把负数变成 0.1x 龟速的问题
- 提示词去掉「你是一条从 `{{journey.home}}` 出来的鱼」，`ENV_PROMPT.md` 里「鱼」出现 0 次并加测试钉住
- 英文文案 `She lives on another time zone` → `in`
- 测试 171 项

## 0.4.4 — 2026-10-31
- 房价改为随城市缩放：`City` 加 `priceIdx`（相对成都 = 1.0），`rollLodging`、`withHotel` 按它计算
- 指数来自 37 城实测（2026-11-10 入住、含税、五星中位 ÷ 成都 780）：天水 0.56、东京 3.8、伦敦 5.8、纽约 11.1
- 原三档写死 680/220/60，纽约五星实测中位 8,656，现景观档 8,330
- 只给偏离默认值的约 30 城填系数；`withHotel` 换类别须用「原始价 × 系数」，不能拿已缩放的 `base.price` 再乘
- 测试 169 项

## 0.4.3 — 2026-10-31
- 品牌表补英文名，OSM 路径补名字匹配：`osmHotels()` 由 `tierFromOsm(type) ?? undefined` 改为 `resolveTier(type, name)`
- 修后巴黎认出 `Le Ritz`、`Marriott Opera Ambassador`，伦敦认出 `Belmond Cadogan Hotel`；东京 106 家仍 0 家高档
- 品牌匹配改大小写不敏感；Nominatim `limit` 30 → 50；景观档改在最贵三家中随机
- 提示词补「名字别编，细节尽管编」；加完超 5000 字上限（5188），压回 4999，四条硬约束未动
- 测试 168 项（新增英文品牌识别、景观档随机）

## 0.4.2 — 2026-10-31
- 百科查星级路线验证不可行：中文维基只回整城模糊匹配、百度百科 HTTP 403、高德 `place/detail` 的 `biz_ext.star` 10 家全空
- 品牌表补全：高档 44 个（万豪、希尔顿、洲际、雅高、凯悦系及国内开元名都、松赞等），经济与中端 46 个（华住、锦江、首旅系等）
- 收录只取歧义低的名字，「假日」「花园」「东方」「广场」不收，「半岛」「四季」只收四字全称
- `NAME_KINDS` 最前面加「中端连锁」320 元，顺序必须排在通用「酒店」规则之前
- 天水 25 家档次覆盖率 48% → 68%（12 → 17 家）；测试 166 项

## 0.4.1 — 2026-10-31
- 高德结果补读 `type`：四星级宾馆 → 高档、三星级 → 普通、旅馆招待所 → 小破店
- `type` 为泛值时用品牌名兜底，两路冲突取中间档，数据源明确档次的优先，筛不到宁可不挂名；缓存加版本号失效
- 挂真名时按名字同步换 kind/price/feel（「高档商务酒店」560 元），`tier` 不动
- 天水 24 家重新分档：高档 4、普通 9、小破店 3、没信号 8；掷 200 次普通档错配 0 次
- 国外接 OSM Nominatim：东京拿到 84 家真店名（hostel 归小破店、guest_house 归普通档）；无价格与星级、非全城枚举、限速 1 次/秒、不用 Overpass
- 百度海外 POI 是付费业务需单独申请，未采用；测试 164 项

## 0.4.0 — 2026-10-31
- 时间轴：`realNow()` 只管事件时间戳与日志，`worldNow()` 管所有旅行判断，加速不改这条分工
- 面板：钟下显示「比你快 2 天 3 小时」，差不足一分钟写「和你的时间一致」且不显示按钮
- 面板新增「同步」按钮，把她拉到当前真实时刻，但不改倍速
- `alignToReal` 补齐 `stayDateKey` / `decidedOn` / `restingUntil`，否则会被判成跨天、白扣一晚房费
- 提示词：她报的日期是她自己的日历，不许拿她的日期纠正用户
- 测试 159 项（新增 `test/clock-sync.mjs` 7 项 + 前端 4 项 + 提示词 1 项），日期键测试须带 30 秒零头

## 0.3.8 — 2026-10-31
- 酒店：改走高德 `place/text`（`types=100000` 住宿服务）取真名，不手写酒店表，避免编造不存在的地方
- 酒店：滤掉名字带「(暂停营业)」等标记的店，也滤掉 `types` 混入的餐厅 POI（「XX 饭店」不算）
- 酒店：档次与名字对齐，景观房配「山庄/客栈/度假」，小破店配「招待所/旅社」，兜底排掉「国际/大酒店/精品」
- 酒店：无 key / 断网 / 限流 / 城市无数据时退回类别描述，旅行不受影响
- 面板：「今晚」行显示真名带档次，如 `南苑山庄（山景房）· 680`

## 0.3.7 — 2026-10-31
- 听歌联动：`depart()` 与 `roadBeats()` 只在固定瞬间读歌，中途读到空则整趟无反馈
- 改为 `tick()` 每轮巡检读当前播放（2 秒缓存），歌名变化即处理一次
- 歌名里字面提到的城市当场进「想去」清单，面板多一行「想去 · 成都」
- 联动只改状态、不推事件，避免和音乐扩展的「换歌必说一句」重复
- `JourneyWorld` 加 `nowPlaying` 注入点，读歌统一走 `currentSong()`

## 0.3.6 — 2026-10-31
- 面板补四条链路指示灯 `webUi().lamps`（宿主每 500ms 轮询，悬停看详情）：天气、日记、照片、听歌
- 天气灯：绿=上次查到（高德 / Open-Meteo），红=上次没查到，灰=还没查过
- 日记灯看目录可写；照片灯看上次是否拍成，红时日志搜「没拍成」；听歌灯显示《歌名》
- 未启用一律用灰不用红；灯只报「上一次发生了什么」，不是健康检查

## 0.3.5 — 2026-10-31
- 联动断链：music 0.5.6 起快照改到 `<core>/data/tmp/coopani-nowplaying.json`，这边仍在读 `%TEMP%`
- 旧文件停在七小时前，每次读超时返回 null，整条链路没有一处报错
- `snapshotPaths()` 从 World 目录逐层向上试 `<那层>/tmp/coopani-nowplaying.json`，最多五层，再回落系统临时目录
- 候选取修改时间最新且未过期的一份
- 面板加一行「在放 · 爱错 · 王力宏」，有歌才显示，一眼能判断链路通不通

## 0.3.4 — 2026-10-31
- 车次：12306 与航班不向第三方开放，改为按真实规律确定性生成
- 火车 `G2028 次，二等座，5 站台`、飞机 `CA1234，经济舱，A12 登机口`，大巴/船给检票口、泊位
- 种子取「线路 + 日期 + 交通方式」，同天同线路永远是同一趟车；不做余票与晚点
- 坐过站：仅火车/大巴/船，进度 82% 后掷一次、概率 3.5%，到站时间后推 38–72 分钟，一趟最多一次
- 面板行程卡显示车次，如 `兰州 → 西安 · G2028 次，二等座，5 站台`

## 0.3.3 — 2026-10-31
- 新增开关「出门等我点头」（设置页 `journey.pace`），默认关，打开后她不会自己走
- 新增「让她出发」按钮（面板「她此刻」，仅在家时出现），按下后锁住直到她回家
- 手按出发跳过加载宽限与 7–21 点出门窗口
- 开关关闭时按钮不出现，只写「什么时候走，她自己定」
- 服务端 `panelInvoke('now','depart')` 校验在家与休息期，绕过前端也不会被静默吞掉

## 0.3.2 — 2026-10-31
- 改出发地按「搬家」处理（`start()`）：在家则人跟着搬，在外则人不动、回家目标换成新家
- 面板副标题「从石家庄出发」改为「家 · 石家庄」，家与行程起点不同时加一行「这一趟从 兰州」
- 加 2 分钟加载宽限，避免 `start()` 后首次巡检（6 秒）直接 `depart()`
- 宽限比真实时刻不比世界时刻（24x 下两分钟已是一小时）
- 提示词 6426 → 4480 字，删设计解释不删规则，加测试卡 5000 字上限
- 补上 `journey.photo` 等照片事件说明

## 0.3.1 — 2026-10-31
- 设置页三项改名「生图服务地址 / 生图密钥 / 生图模型名」，说明改为填什么、从哪拿、留空会怎样
- README 补方舟与 OpenAI 对照表，并提醒别把 `images/generations` 填进地址（会 404）
- `shootPhoto()` 抛错带原因，日志写 HTTP 状态加服务端原话（`error.message` / `message` / 纯文本）
- 尺寸兼容：先按 `1024x1024` 发，遇 400 且错误提到尺寸时去掉 `size` 重发（方舟要 `2K`）

## 0.3.0 — 2026-10-31
- 生图接通：`imageApi` / `imageKey` 生效，只拍风景不拍自己，规避角色一致性
- 一天一张、同城同日不重复，只在天亮（当地 7–20 点）拍；图进 `data/media/`，事件只带 `log:` 句柄
- 新增配置「生图模型」默认 `gpt-image-1`；接口失败、超时、欠额度静默跳过
- 面板加「她此刻」「照片」两个页签：城市、她那边的时刻、体感、住哪、日出、进度条与时间轴
- 提示词删掉「事件」一词，改写成「你身上正在发生的事」，测试钉死 `ENV_PROMPT.md` 不许出现「事件」
- 身份段改用 `{{journey.home}}` 并新增 `{{journey.homeFeel}}`；修 `bodyFeeling(city, home)` 同城仍走对比分支

## 0.2.6 — 2026-10-31
- 天气文案与实现对齐：没 key 早已落到 Open-Meteo，不再是「天气标为未知」
- 分工：国内 + 有 key 走高德，国外一律 Open-Meteo，国内无 key 或 key 失效也走 Open-Meteo
- 日志改写：key 无效打「改用 Open-Meteo，天气照常」，不再打「天气功能停止」
- `AmapWeather.enabled` 改名 `amapReady`，避免被读成天气总开关
- 代价：Open-Meteo 日预报只有 `weather_code` 不分昼夜，夜里沿用白天值

## 0.2.5 — 2026-10-31
- 设置页「出发与节奏」新增「路上消息间隔」，默认 2 小时，可调 0–12 小时（半小时粒度）
- 间隔 0 只在出发与到站开口；一趟最多三条（文案只有早/中/晚三档）
- 行程不到 1.5 小时一律不插节点，门槛不随间隔走
- 节点均匀铺在 1/(n+1)…n/(n+1)；两节点映射早段+晚段，单节点落半路
- 算法抽成纯函数 `beatMarks(时长, 间隔)`；提歌只挂中间节点
- 提示词补一句：间隔是用户设的，调到 0 时一路没有消息不是失联

## 0.2.4 — 2026-10-31
- 路上节点门槛从 4 小时降到 1.5 小时：<1.5 小时不发，1.5–4 小时过半发一个，≥4 小时按 25%/55%/80% 各一个
- 「还有大约 N 小时」改按真实进度算，不再用节点序号反推
- 提示词补三条：事件不是通知、查进度调 `journey_now`、别把「没事发生」说成「失联」
- 测试 91 项（+3）+ 装载自检 33/33

## 0.2.3 — 2026-10-31
- 设置页 11 个字段平铺拆成三组：出发与节奏、她的日子、可选接口
- 文案压到一行内，只说留空会怎样，不解释原理
- 设置页顶部加状态徽章（最多三个），如 `在去天水的路上`、`去过 4 个地方`、`花销 7052 元`
- `theme.json` 新增「大肥鱼环游世界 · 暖」方案，36 个 token 覆盖 light/dark，本地部署不进 npm 包
- 测试 88 项 + 装载自检 33/33；`/api/worlds` 实测返回 `badges`

## 0.2.2 — 2026-10-31
- 改名：displayName 与界面文案统一为「大肥鱼环游世界」，包名 `coopani-world-journey` 不动
- 路线：`pickDestination` 加方向 `heading`（夹角 ≤55° ×1.6、>140° 压低、>150° 剔除）与节奏 `lastKm`，距离档拆成 0-300/300-800/800-2500/2500+ 四档
- 新建 `src/geo/climate.ts`：八个气候档、`affinity()` 以家为基准、`bodyFeeling()` 给她体感，不合胃口下限 0.42
- 回家改为一站站往回走：500 公里内（`HOME_RADIUS_KM`）才直达，选点三级收敛 25% / 8% / 纯距离
- 修六处：`Number(null)` 读成正北、回家绕到家背后、整档全旧时降权失效、出发只挡太早、国外城市气候全判温带、删 `arrivalSense` 丢地形层
- 测试 85 项（+11），折返率 0/18，固定种子跑 30 轮

## 0.2.1 — 2026-10-31
- 城市表加 `spots` 真实地标 2-3 个，已填 100 个城市；填不出的用 tag 生成泛化说法，不编具体名字
- 提示词加硬判据：「把这篇里的食物全删掉，还剩不剩东西？」
- 彩蛋指令贴到事件正文上，避免她只写进日记不开口
- `rebuildPlan` 钱紧时清掉 plan 重掷房型，不再一直住第一天的房
- `pickMode` 支持 `poor` 参数，飞机权重压到一成但不禁掉
- 测试 66 项（+5）+ 自检 33/33；彩蛋概率 0.35 验完链路已改回 0.0008

## 0.2.0 — 2026-10-31
- 路上节点：4 小时以上行程在 25%/55%/80% 各发一条，按交通方式写、夜间单独一套，日记也写路上
- 世界时间：1x 一到自动对齐真实时间，按同偏移平移 Leg、停留起点、旅行起点，剩余时长不变；日记加 `_bak/` 备份
- 记账默认关，交通费按公里费率估（火车 500km≈250、自驾 1240km≈990、飞机 5000km≈7500），跨天结房费饭钱
- 预算见底换骰子：景观房四成压到两成，差店概率抬到 1%
- 听歌联动只读 `<tmp>/coopani-nowplaying.json`，歌名字面城市权重 ×12，新增 `journey_draw_to`
- 动作不另打补丁，改姿态表写进提示词（复用 30 个动作 + 19 个表情）；彩蛋改「她陷在那儿了，得你去捞」，概率 0.0008，测试 61 项

## 0.1.2 — 2026-10-31
- 天气双源：国内 + 高德 key 走高德，国外任何情况走 Open-Meteo，国内无 key 也走 Open-Meteo
- Open-Meteo 免 key、按经纬度、覆盖全球；WMO 天气码先翻中文再喂 `isWet()`，否则雨天当晴天且不报错
- 高德个人 key QPS 低，连发九个即 `CUQPS_HAS_EXCEEDED_THE_LIMIT`，改为串行、间隔 ≥1.1 秒，同城三小时只查一次
- 查不到返回 null，作息照排，只是不排日出、不排夜间出门
- 天气只做三件事：能否看日出、夜里出不出门、一句体感，不做播报
- 修夜间活动误用 `dayWeather` 的 bug（九寨沟 11-03 白天多云夜间小雨），白天与夜间字段分开；测试 54 项

## 0.1.1 — 2026-10-31
- 引入世界时钟：`世界时刻 = 基准世界时刻 + (真实时刻 − 基准真实时刻) × 倍速`，旅行判断全用世界时刻
- 真实时刻只用于事件时间戳；抵达时刻落在世界时间轴上，改倍速先结算再换挡
- 出发决策从跨天零点挪到当地早上 8 点，`decidedOn` 落盘，在家出发加 7 点门禁
- 巡检间隔按倍速自适应，单次跨过的世界时间 ≤15 分钟（1x 60 秒 / 24x 37.5 秒 / 240x 3.75 秒）
- `ensureClock` 建基准与换挡都落盘，修「每次重启反复把世界时间前推」
- 修文案：重复句号、中文多空格、`fmtHour` 吐阿拉伯数字；测试 42 项（+3）

## 0.1.0 — 2026-10-31
- 首版骨架跑通：出发 → 在路上 → 到达 → 按当地时间过日子 → 换地方 → 回家
- 九种交通方式只用三个数（巡航速度、固定开销、距离上限）建模，不写「短途不该坐飞机」这类规则
- 内置 90 多个城市，带坐标、IANA 时区、机场/火车站/码头；距离用 Haversine 本地算，不查地图接口
- 日出日落用 NOAA 近似公式本地算，极昼极夜返回 `null`；作息表由代码排，不靠提示词
- 酒店掷骰 60% 普通 / 39.5% 景观 / 0.5% 小破店；状态与日记分开存，日记冲突副本按日期前缀合并
- 修四个 bug：`resolveHome()` 返回值当 City 用、`tick()` 无并发保护致重复推送、成都误标客运码头、`statsSummary()` 用 `Date.now()`
