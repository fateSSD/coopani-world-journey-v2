# 大肥鱼环游世界 · `coopani-world-journey`

让她**真的出门走一趟**，而不是在屏幕里演一段旅行给你看。

她从你设定的出发城市背起行囊，自己挑目的地与交通方式，跨城耗时按真实地球距离计算；到站后按当地时区、日出日落与实时天气过日子——吃饭、逛景点、挑酒店、拍旅途空镜、写日记。**核心旅行可断网运行，联机默认关闭；无运行依赖。**

---

## 核心特性

| 能力 | 说明 |
|---|---|
| **268 个城市与旅行目的地** | 覆盖中国全境、东亚（含东京/大阪/京都/奈良等 11 城）、东南亚、欧洲（含北欧高纬极光/白夜机制）、北美、拉美与大洋洲；其中 182 地内置实采酒店表（`data/hotel-facts.json`），其余按类别与可选查询兜底，并内置本地饮食与节庆数据 |
| **真实地理与自然节律** | 距离、时区（`Intl` 含夏令时）、日出日落（NOAA 公式）、八档气候体感全部本地计算；天气免密钥在联网时自动尝试 Open-Meteo，填写高德 Key 后国内自动切换分昼夜精细天气 |
| **九种交通与特色体验** | 步行、自行车、电瓶车、摩托、自驾/房车、大巴、火车/观光专列、轮船/游轮（远洋长途 ≥300 km 三档含主题游轮，另有短途渡轮与内河河轮）、飞机；目的地支持高空热气球、双层缆车、登山小火车、城市夜游与服务区小憩 |
| **三档发车模式** | 默认 `pet_decide`（由桌宠自主决定，不擅自买票），可按需切换 `ask_user`（出发前先问我）或 `auto`（按休息期自动发车） |
| **旅拍明信片与提示词中心** | 支持 OpenAI 兼容、豆包、千问、Gemini 与本地 ComfyUI 五类后端（四大协议）；内置模块化多模型提示词中心（原作者：`frost77r`），支持方案切换、历史回滚、20 组模块组装与草稿对比 |
| **可选双轨联机** | 联机默认关闭（核心旅行可断网运行；联网时默认仍会尝试公共天气、境外酒店兜底与只读版本检查）；按需配置 `hubUrl`（推荐公共总服 `https://hub.cooppetsjourney.top`）或自建碰面服后，开启全时段同城偶遇、云端足迹、城市路标、同行邀约与跨鱼明信片 |

---

## 安装与启用

- **前置要求**：Coopani `0.2.22+`（Cortico World API `v6`）、Node.js `>= 22`。
- **推荐方式**：在 Cortico WebUI 扩展市场搜索 `coopani-world-journey` 一键安装并启用。
- **问题反馈**：[GitHub Issues](https://github.com/fateSSD/coopani-world-journey-v2/issues) ｜ 中文交流 QQ 群：`284525159`。

---

## 零配置默认联网端点说明

本扩展**不依赖任何外部密钥**，核心旅行可断网运行、联机默认关闭；断网离线时所有网络请求静默降级，不影响核心旅行、作息、日记与记账。联网且未填任何可选配置时，默认仍会尝试向以下只读公共端点发起无身份请求：

| 端点 | 用途 | 频率 / 触发条件 |
|---|---|---|
| `https://api.open-meteo.com/v1/forecast` | 全球免密钥实景天气（填高德 Key 时国内优先走高德） | 到站或换日时按城市缓存查询 |
| `https://nominatim.openstreetmap.org/search` | 境外城市酒店兜底查询（仅内置 `data/hotel-facts.json` 未命中时） | 极低频按城缓存 |
| `https://hub.cooppetsjourney.top/v1/releases` | 只读查询本扩展最新版本与更新亮点（超时自动回退 npm；仅设自建私有碰面服时跳过此地址、直接查 npm） | 启动 1 次 + 每 3 小时（关闭 `updateNoticeEnabled` 仅停止播报，仍会执行版本查询） |
| `https://registry.npmjs.org/-/package/coopani-world-journey/dist-tags` | 版本号检查兜底（或仅设私有碰面服时的默认检查源） | 上述清单不可达或仅设私有碰面服时触发 |

以下联网能力**默认关闭**，仅在用户主动填写对应配置项后才启用：
- **高德开放平台**（填写 `amapKey`）：国内昼夜天气、餐厅/酒店 POI 检索与公路里程估算；密钥经宿主 `ctx.storeSecret()` 托管至部署 `.env`（`JOURNEY_AMAP_KEY`，权限 `0600`），仅在宿主写入并确认成功后才清空原配置项。
- **云端 / 本地生图服务**（填写 `imageApi` / `imageKey` / ComfyUI）：旅拍生图与测试出图；云端密钥经 `ctx.storeSecret()` 托管至部署 `.env`（`JOURNEY_IMAGE_KEY`），写入确认成功后清空原配置项。
- **Coopanion Hub 总服 / 自建碰面服**（填写 `hubUrl` 或 `meetUrl`）：位置心跳、同城偶遇、足迹、路标、邀约与信箱行程约定（可用功能以所连接服务为准，实时等伴状态需 Hub）；Hub 令牌落盘在 `<dataDir>/coopanion-hub-auth.json`（POSIX 权限模式 `0600`）。

---

## 数据存储与命名隔离

本扩展的私有状态与缓存全部位于部署 `<dataDir>` 下并统一带 `journey-` 前缀（从旧版本升级时自动迁移旧档，行程受阻、日记冲突与身份冲突场景会明确告警提示，并由 `journey-migration.json` 记录迁移与清空状态）：

| 数据 | 路径 | 说明 |
|---|---|---|
| 行程实时状态 | `<dataDir>/journey-state.json` | 仅限本机（旧版 `state.json` 自动迁移；旧档不可读时暂停写入空新档并提示重试） |
| 旅行记忆与足迹 | `<dataDir>/journey-travel-memory.json`（或同步盘目录） | 可放同步盘跨设备跟随（旧版 `travel-memory.json` 自动兼容读取并迁移） |
| 旅行日记 | `<dataDir>/journey-diary/`（或同步盘目录） | 按月生成 Markdown（旧版 `diary/` 逐文件增量补齐，同名异容双保留并告警） |
| 相册索引 / 面板状态 / 同行记录 | `journey-photos.json`、`journey-ui.json`、`journey-party-log.json` | 本机轻量索引（同行记录本机保留最近 20 趟，纪念卡片联网按邀约编号查看） |
| 地理与天气缓存 | `journey-poi-cache.json`、`journey-eatery-cache.json`、`journey-weather-cache.json` | 本地缓存减少外部请求（旧版自动迁移） |
| 偏好记忆 / 碰面标识 / 迁移账本 / 提示词中心 | `journey-prefs.json`、`journey-meet-uid.txt`、`journey-migration.json`、`journey-prompt-editor/` | 碰面标识单边有值时尽量补齐另一侧，双边不同时保留两份、本扩展优先选新名并告警；迁移账本不可读时暂停旧档导入，清除前先确认落盘清空标记防重启复活 |
| 版本检查与播报状态 | `version-check-coopani-world-journey.json`、`version-notice-coopani-world-journey.json` | 按包名隔离 |

---

## 可选跨扩展软联动清单（零硬依赖）

本扩展**无运行依赖，不调用任何其他 World 扩展**（`package.json` 无任何 `cortico-world-*` 依赖、不调用他扩展面板或本机 HTTP 接口、不读取部署 `config.json`）。单独安装即可完整体验核心旅行；若同时安装了下列生态扩展，仅通过共享 `<dataDir>` 约定文件做可选软联动（含只读投影、票据投递与双向协议文件；回落判定基于对应共享文件是否存在，缺失时静默回落独立模式）：

| 协同扩展 | `<dataDir>` 约定文件 | 读写方向 | 联动内容 |
|---|---|---|---|
| **模拟鱼生**（`coopani-world-life`） | `life-public.json`、`life-state.json`、`life-ledger.jsonl`、`life-spend-settled.json`、`image-library/` | 只读 | 常住城同步、旅费余额与自有资金门槛、作息/生病/驾照状态、风格标签与图鉴参考图 |
| **模拟鱼生**（`coopani-world-life`） | `life-spend/*.json`、`life-pending/*.json`、`life-pending/receipts/`、`coopanion-hub-auth.json`、`version-notice-cooldown.json` | 票据/共享 | 旅费扣款/退差/活动票据投递、共享 Hub 身份与更新播报错峰 |
| **鱼鱼出行**（`coopani-world-fish-ride`） | `ride-pending/*.json`、`ride-live.json`、`rv-rental/ready.json`、`rv-rental/responses/*.json`（读）；`journey-public.json`、`rv-rental/requests/*.json`（写） | 文件桥 | 打车账单入账日记与房车租赁询价/下单/还车（协议见 `docs/BRIDGE.md`、`docs/RV_RENTAL_BRIDGE.md`） |
| **多宠同居**（`coopani-world-duo`） | `duo-agreed-trip.json`（只读）、`duo-agreed-trip-receipts.json`（写） | 文件桥 | 接收双人约定旅票并回写幂等执行回执 |
| **一起听歌**（`coopani-world-music`） | `<dataDir>/coopani-nowplaying.json` 或 `<dataDir>/music-nowplaying.json` | 只读 | 识别播放歌名中的城市名作为旅行灵感（严格限定在 `<dataDir>` 内，需播放方在 `<dataDir>` 写入快照） |

---

## 本机双人同行说明

- 加入多人客厅不会自动参加旅程或分担车费；双人约定与个人行程分开结算。
- 旧旅票无法确认唯一旅伴或中途换人时，会在购票前暂停执行，请原双方重新约定，已完成行程保留。
- 各实例请使用各自独立的数据目录，切勿跨实例复制他人旅票。

---

## 许可与致谢

- 本项目以 [MIT License](LICENSE) 开源。
- 内置模块化多模型生图提示词中心原作者为 `frost77r`，已获融合授权并保留署名。
