# 房车租赁对接文档（v2 修订稿）

## 鱼鱼出行 × 大肥鱼环游世界

> 版本：v2（已对照 `coopani-world-journey@2.15.7` 源码与跨扩展文件桥规范修订）  
> 日期：2026-12-04  
> 鱼鱼出行对接版本：1.3.1+  
> 环游世界对接版本：2.15.7+

### 相对草案 v1 的关键修订摘要

1. **目录路径对齐**：明确所有路径相对宿主传入的共享 `ctx.dataDir`（不含前导 `data/`），即 `<dataDir>/rv-rental/{ready.json,requests/,responses/}`，并钉死「谁写谁删」文件所有权。
2. **双时钟严格分离**：请求防过期与超时（`createdAt` / `requestExpiresAt`）统一走**真实时钟**；房车租期（`pickupAt` / `returnAt` / `returnedAt`）统一走**世界时钟**（与 `journey-public.json` 的 `clock.worldNow` 一致），彻底杜绝 24x/240x 倍速下误判过期。
3. **封死超时双扣竞态**：`book` 请求携带真实时刻 `requestExpiresAt`（默认 `realNow + 7500ms`）；鱼鱼出行超过该时刻一律拒单回 `STALE_REQUEST`，环游世界等到 `requestExpiresAt + 500ms` 无响应才回退内置。
4. **新增在场心跳声明 `rv-rental/ready.json`**：未装鱼鱼出行或装了不支持房车的旧版时，环游世界零延迟直走内置，不再每次白等 8 秒。
5. **补齐缺失字段**：`return` 请求补齐必填 `rentalId`；`quote` / `book` / `return` 补齐异地还车字段 `returnCityId` / `returnCityName`。
6. **打通车费桥入账、模拟鱼生扣款与日记渲染**：环游世界 `bridge.ts` 白名单扩展支持 `kind: "rental"`；`settleRides()` 结算增量同步递条子至 `life-spend/`（开了「花鱼自己的钱」时不再白开）；日记渲染把 `kind: "rental"` 单独写成 `**特殊事件**：...`，不混进「今天叫了 N 次车」。
7. **明确费用与押金口径**：走鱼鱼出行成交时，环游世界跳过内置固定租车费（`600` / 日租），跨城路费仅按普通油电费 `1.0x` 计算（不叠加 `1.5x` 房车溢价）；押金 `deposit` 仅作报价/展示与可选预算参考，不写入旅行账，避免单向记账无法退押金。
8. **城市表核对**：环游世界当前内置城市覆盖草案 24 城中的 **23 城**（`墨尔本` 暂不在环游世界城市表中，先标记预留；支持通过 `ready.json` 的 `cities` 字段动态协商）。

---

## 1. 目标

环游世界在**跨城房车自驾**或**当地租房车（`journey_rent_car` `tier: "camper"`）**时，若配置允许且检测到鱼鱼出行房车服务在线，则通过共享文件桥交由鱼鱼出行完成：

```text
在场探测（rv-rental/ready.json）
→ 报价（quote）
→ 租车下单（book）
→ 行程中使用（st.car.camper = true, rentalSource = 'fish-ride'）
→ 还车（return）
→ 单源记入旅行账与日记
```

核心硬约束：

- **不重复扣钱**：鱼鱼出行负责租金结算并经 `ride-pending/` 写入一笔旅行账，环游世界不再扣内置租车费与跨城房车溢价。
- **无驾照禁租**：环游世界前置校验 + 鱼鱼出行二次校验 `licenseOk === true`。
- **静默高可用回退**：鱼鱼出行未安装/未就绪/超时/无车/无库存时，环游世界平滑回退到内置租车，且确保鱼鱼出行不落单不记账。
- **两边状态一致，日记只记一次**。

---

## 2. 职责分工与文件所有权

### 职责分工

| 侧 | 职责 |
|---|---|
| **鱼鱼出行** | 维护 `rv-rental/ready.json` 在场声明；房车库存、车型与按天报价；创建/管理/归还租赁单；按 `ride-pending/<id>.json` 写入一笔 `kind: "rental"` 旅行账；在鱼鱼出行面板展示当前租赁。 |
| **环游世界** | 决策是否房车出行与取还城市/天数；校验驾照（有模拟鱼生看「驾照」证书，否则看 `hasLicense` 配置）；按 `rv-rental/ready.json` 探测在场后发 `quote`/`book`/`return`；成交后跳过内置租车费并记录 `rentalId`；结算 `ride-pending/` 时同步扣减旅行账与（若开启）模拟鱼生钱包并独立写日记；超时或不可用时回退内置。 |

### 三条文件所有权铁律

1. **谁写的文件谁删**：
   - 环游世界只写/删 `<dataDir>/rv-rental/requests/*.json`；永不写、不改、不删 `responses/` 与 `ready.json`。
   - 鱼鱼出行只写/删 `<dataDir>/rv-rental/ready.json` 与 `<dataDir>/rv-rental/responses/*.json`；永不删 `requests/`。
2. **所有文件一律原子写**：先写 `<file>.tmp`，再 `rename` 为正式文件名，禁止直接覆写目标文件。
3. **各自滚动清理**：环游世界读完响应或超时后清理自己发出的 request（并兜底清理真实 mtime 超过 10 分钟的遗留 request）；鱼鱼出行定期清理真实 mtime 超过 10 分钟的旧 response。

---

## 3. 共享目录与在场声明（相对 `ctx.dataDir`）

> 注意：以下路径均**直接相对宿主传入的 `ctx.dataDir`**（例如 `.../companion/data/`），**不要**再多套一层 `data/`。

```text
<dataDir>/rv-rental/
  ready.json                  # 鱼鱼出行写：房车服务在场心跳与能力声明
  requests/<requestId>.json   # 环游世界写：quote / book / return 请求
  responses/<requestId>.json  # 鱼鱼出行写：对应 requestId 的响应
```

### 在场心跳：`rv-rental/ready.json`

鱼鱼出行支持房车租赁并启用时，启动即写，且每 30–60 秒刷新一次（原子写）：

```json
{
  "schema": 1,
  "provider": "coopani-world-fish-ride",
  "version": "1.3.1",
  "rvRental": true,
  "updatedAt": "2026-12-04T22:00:00.000Z",
  "expiresAt": "2026-12-04T22:02:00.000Z",
  "cities": [
    "beijing", "shanghai", "guangzhou", "shenzhen", "chengdu",
    "hangzhou", "xian", "kunming", "wulumuqi",
    "losangeles", "sanfrancisco", "lasvegas", "newyork",
    "vancouver", "toronto", "sydney", "auckland",
    "london", "paris", "rome", "tokyo", "osaka", "seoul"
  ]
}
```

- `updatedAt` / `expiresAt` 均为**真实时钟** ISO 字符串。
- 环游世界判定在线条件：`schema === 1` 且 `rvRental === true` 且（`expiresAt > realNow` 或 `realNow - updatedAt <= 120_000`）。
- 卸载/停用时可写 `rvRental: false` 或停止刷新，最长 2 分钟自动失效，不锁死环游世界。
- `cities` 可选；若省略则默认使用第 9 节的 23 城基线清单。

---

## 4. 两个时钟的严格口径

| 字段 | 使用时钟 | 说明 |
|---|---|---|
| `ready.json` 的 `updatedAt` / `expiresAt` | **真实时钟** | 判进程存活与服务在线 |
| 请求的 `createdAt` / `requestExpiresAt` | **真实时钟** | 判超时、`STALE_REQUEST` 与防双扣竞态 |
| 响应的 `cancellableUntil` / `settledAt` | **真实时钟**（或注明与请求一致） | 订单操作/结算时间戳 |
| `pickupAt` / `returnAt` / `returnedAt` | **世界时钟**（对齐 `journey-public.json` 的 `clock.worldNow`） | 行程租期与还车时刻，适配 1x/4x/24x/240x 倍速 |
| `ride-pending/<id>.json` 的 `at` | **世界时钟** | 归属哪一天旅行日记（见现有车费桥契约 `BRIDGE.md`） |

---

## 5. 请求格式（`rv-rental/requests/<requestId>.json`）

文件名必须等于 `id + ".json"`，`id` 仅含 `[A-Za-z0-9_-]` 且长度 `<= 64`。

### 5.1 报价请求（`action: "quote"`）

```json
{
  "schema": 1,
  "id": "rv-quote-m8x1a2-k9p3",
  "action": "quote",
  "createdAt": "2026-12-04T22:00:00.000Z",
  "requestExpiresAt": "2026-12-04T22:00:04.000Z",
  "cityId": "losangeles",
  "cityName": "洛杉矶",
  "returnCityId": "sanfrancisco",
  "returnCityName": "旧金山",
  "pickupAt": "2026-12-05T09:00:00.000Z",
  "returnAt": "2026-12-08T09:00:00.000Z",
  "days": 3,
  "licenseOk": true,
  "budget": 5000,
  "note": "从洛杉矶房车自驾前往旧金山，预计租期 3 天"
}
```

### 5.2 下单请求（`action: "book"`）

```json
{
  "schema": 1,
  "id": "rv-book-m8x1a2-q4w2",
  "action": "book",
  "quoteId": "rv-quote-20261204-001",
  "createdAt": "2026-12-04T22:00:01.000Z",
  "requestExpiresAt": "2026-12-04T22:00:08.500Z",
  "cityId": "losangeles",
  "cityName": "洛杉矶",
  "returnCityId": "sanfrancisco",
  "returnCityName": "旧金山",
  "pickupAt": "2026-12-05T09:00:00.000Z",
  "returnAt": "2026-12-08T09:00:00.000Z",
  "days": 3,
  "licenseOk": true,
  "budget": 5000,
  "note": "从洛杉矶房车自驾前往旧金山，预计租期 3 天"
}
```

### 5.3 还车请求（`action: "return"`）

```json
{
  "schema": 1,
  "id": "rv-ret-m8x5c1-z7n1",
  "action": "return",
  "rentalId": "rv-rental-20261204-001",
  "createdAt": "2026-12-04T22:30:00.000Z",
  "requestExpiresAt": "2026-12-04T22:30:04.000Z",
  "cityId": "losangeles",
  "cityName": "洛杉矶",
  "returnCityId": "sanfrancisco",
  "returnCityName": "旧金山",
  "returnedAt": "2026-12-08T09:00:00.000Z",
  "note": "行程到期/换乘/回家，归还房车"
}
```

### 请求字段总表

| 字段 | 类型 | 适用 action | 说明 |
|---|---|---|---|
| `schema` | number | 全部 | 固定 `1` |
| `id` | string | 全部 | 请求唯一 ID（幂等键），与文件名一致 |
| `action` | string | 全部 | `quote` / `book` / `return` |
| `createdAt` | string | 全部 | 真实时钟 ISO 时间 |
| `requestExpiresAt` | string | 全部 | 真实时钟截止时刻；超过此时间鱼鱼出行不得受理 `book`，应返回 `STALE_REQUEST` |
| `cityId` | string | 全部 | 取车城市 ID（小写，匹配环游世界 `cities.ts`） |
| `cityName` | string | 全部 | 取车城市中文名 |
| `returnCityId` | string | 全部 | 还车城市 ID（同城租还时等于 `cityId`） |
| `returnCityName` | string | 全部 | 还车城市中文名 |
| `pickupAt` | string | `quote` / `book` | 取车时间（世界时钟 ISO） |
| `returnAt` | string | `quote` / `book` | 预计还车时间（世界时钟 ISO） |
| `days` | number | `quote` / `book` | 租期天数，整数 `1–7` |
| `licenseOk` | boolean | `quote` / `book` | 环游世界已确认有驾照 |
| `budget` | number | `quote` / `book` | 当前可用预算（CNY），`0` 表示不限 |
| `quoteId` | string | `book`（可选） | 对应报价单 ID |
| `rentalId` | string | `return`（**必填**） | `book` 返回的租赁单 ID |
| `returnedAt` | string | `return` | 实际还车时间（世界时钟 ISO） |
| `note` | string | 全部 | 备注，可为空串 |

---

## 6. 响应格式（`rv-rental/responses/<requestId>.json`）

### 6.1 报价成功

```json
{
  "schema": 1,
  "id": "rv-quote-m8x1a2-k9p3",
  "action": "quote",
  "ok": true,
  "data": {
    "quoteId": "rv-quote-20261204-001",
    "vehicle": "房车",
    "vehicleId": "rv-camper",
    "dailyRate": 680,
    "days": 3,
    "total": 2040,
    "currency": "CNY",
    "deposit": 1000,
    "pickupAt": "2026-12-05T09:00:00.000Z",
    "returnAt": "2026-12-08T09:00:00.000Z",
    "cancellableUntil": "2026-12-04T23:59:59.000Z"
  }
}
```

### 6.2 下单成功

```json
{
  "schema": 1,
  "id": "rv-book-m8x1a2-q4w2",
  "action": "book",
  "ok": true,
  "data": {
    "rentalId": "rv-rental-20261204-001",
    "quoteId": "rv-quote-20261204-001",
    "vehicle": "房车",
    "vehicleId": "rv-camper",
    "plate": "CA·RV-3821",
    "dailyRate": 680,
    "days": 3,
    "total": 2040,
    "currency": "CNY",
    "status": "active",
    "pickupAt": "2026-12-05T09:00:00.000Z",
    "returnAt": "2026-12-08T09:00:00.000Z"
  }
}
```

### 6.3 还车成功

```json
{
  "schema": 1,
  "id": "rv-ret-m8x5c1-z7n1",
  "action": "return",
  "ok": true,
  "data": {
    "rentalId": "rv-rental-20261204-001",
    "status": "returned",
    "total": 2040,
    "refund": 0,
    "settledAt": "2026-12-04T22:30:01.000Z"
  }
}
```

### 6.4 失败响应与错误码

```json
{
  "schema": 1,
  "id": "rv-book-m8x1a2-q4w2",
  "action": "book",
  "ok": false,
  "error": {
    "code": "NO_LICENSE",
    "message": "这条鱼还没有驾照，不能租房车。"
  }
}
```

| code | 说明 | 环游世界侧处理 |
|---|---|---|
| `NO_LICENSE` | 无驾照 | **拒绝租车，不回退内置** |
| `BUDGET_TOO_LOW` | 预算不足 | 当地租房车拒绝；跨城行程若预算够内置则允许回退内置 |
| `CITY_UNAVAILABLE` | 该城市无房车 | 回退内置租车 |
| `NO_STOCK` | 当天无可用库存 | 回退内置租车 |
| `INVALID_TIME` | 取还时间非法 | 回退内置租车 |
| `QUOTE_EXPIRED` | 报价已过期 | 回退内置租车 |
| `STALE_REQUEST` | 请求已过 `requestExpiresAt` | 不落单不写账，环游世界走回退 |
| `ALREADY_BOOKED` | 重复下单（非同一 `id`） | 不重复扣款；同 `id` 应直接返回原 `ok: true` 幂等结果 |
| `NOT_FOUND` | 找不到租赁单 | 还车时视为已结束，清理 `st.car` |
| `INTERNAL` | 鱼鱼出行内部错误 | 回退内置租车 |

---

## 7. 不重复扣费、模拟鱼生扣款与日记规则

### 7.1 环游世界侧

鱼鱼出行 `book` 成功后：

- **不调用**内置租车 `addSpent(600)` 或 `addSpent(680 * days)`；
- 跨城房车自驾的 `buyTicket()` 仅按普通车辆基础路费/油费（`seatMult: 1.0`）计费，**不再叠加 `1.5x` 房车溢价**；
- 把 `rentalId`、`rentalSource: 'fish-ride'`、`plate`、`dailyRate`、`rentalTotal`、`pickupCityId`、`returnCityId` 落盘到 `st.car`；
- 收到 `ride-pending/` 结算时，同步把新增金额通过 `life-spend/` 递条子给「模拟鱼生」（仅当 `moneyEnabled && payFromLife` 开启且安装了模拟鱼生）。

### 7.2 鱼鱼出行侧（经现有车费桥 `ride-pending/<id>.json` 入账）

下单成功后，鱼鱼出行通过现有车费桥写入**唯一一笔**待结算记录（`<dataDir>/ride-pending/<rentalId>.json`，原子写）：

```json
{
  "schema": 1,
  "id": "rv-rental-20261204-001",
  "at": "2026-12-05T09:00:00.000Z",
  "cityId": "losangeles",
  "fare": 2040,
  "kind": "rental",
  "note": "在洛杉矶通过鱼鱼出行租了一辆房车，租期 3 天，租金 2040 元。"
}
```

- `at` 必须使用**世界时钟**（取车时刻），确保归入正确日期的旅行日记。
- `fare` 为实际租金总额（正整数，CNY，不含可退押金）。
- `kind` 使用 `"rental"`（`coopani-world-journey@2.15.7` 起 `bridge.ts` 已正式支持 `"rental"`，与打车 `normal/rare/special` 区分）。
- 环游世界日记渲染规则：
  - 普通打车仍保持 `（今天叫了 N 次车：...）`；
  - `kind === "rental"` 独立成段渲染为：
    ```text
    **特殊事件**：在洛杉矶通过鱼鱼出行租了一辆房车，租期 3 天，租金 2040 元。
    ```
  - 基于 `st.rideApplied` 幂等重建，重写日记多少次都只出现一次。
- **回退保护**：若因 `STALE_REQUEST` 或任何失败未成交，鱼鱼出行**不得**写 `ride-pending/`。

### 7.3 押金口径

- `deposit`（如 `1000`）仅用于报价展示与可选预算参考，**不计入 `fare`、不扣旅行账**，还车默认 `refund: 0`，避免单向账本无法退押金导致净花销虚高。

---

## 8. 驾照规则

- 环游世界判断：装了「模拟鱼生（`coopani-world-life`）」时以生活层 `certs` 是否含「驾照」为准；仅装环游世界时以 `worlds.journey.hasLicense` 配置为准。
- 只有确认有驾照才发送 `licenseOk: true`；无驾照时环游世界前置拦下，不发起请求。
- 鱼鱼出行仍须二次校验：`licenseOk !== true` 一律返回 `NO_LICENSE` 且不下单。

---

## 9. 支持房车的城市清单

以下 **23 座城市**已逐一核对存在于环游世界 `src/geo/cities.ts`（ID 全小写）：

- **中国（9）**：`beijing`（北京）、`shanghai`（上海）、`guangzhou`（广州）、`shenzhen`（深圳）、`chengdu`（成都）、`hangzhou`（杭州）、`xian`（西安）、`kunming`（昆明）、`wulumuqi`（乌鲁木齐）
- **美国（4）**：`losangeles`（洛杉矶）、`sanfrancisco`（旧金山）、`lasvegas`（拉斯维加斯）、`newyork`（纽约）
- **其他（10）**：`vancouver`（温哥华）、`toronto`（多伦多）、`sydney`（悉尼）、`auckland`（奥克兰）、`london`（伦敦）、`paris`（巴黎）、`rome`（罗马）、`tokyo`（东京）、`osaka`（大阪）、`seoul`（首尔）

> 注：草案 v1 中的「墨尔本」暂不在环游世界内置城市表中，已先预留；后续环游世界补城后，只需在 `ready.json` 的 `cities` 中包含 `melbourne` 即可自动生效，无需改协议。

---

## 10. 超时、重试与防双扣状态机

1. **前置在场探测（0ms）**：若 `rv-rental/ready.json` 不存在或心跳过期，环游世界直接回退内置，不写请求、不等待。
2. **报价（`quote`）**：
   - 第 1 次发请求（`requestExpiresAt = realNow + 4000`），轮询等待 4 秒；
   - 无响应则用新 ID 重试 1 次（同样 4 秒）；
   - 仍无响应则清理请求文件、写日志「鱼鱼出行房车租赁超时，已回退到环游世界内置租车」并回退内置。
3. **下单（`book`，强幂等防双扣）**：
   - 仅生成**一个稳定 `id`**，写入 `requestExpiresAt = realNow + 7500`；
   - 鱼鱼出行收到请求时先校验 `Date.now() <= Date.parse(requestExpiresAt)`：
     - 未超时：按 `id` 幂等建单（同一 `id` 重复处理直接返回原 `rentalId`，绝不建第二单、绝不重复写 `ride-pending/`）；
     - 已超时：直接返回 `STALE_REQUEST`，绝不建单、绝不写 `ride-pending/`。
   - 环游世界轮询等到 `requestExpiresAt + 500ms`（总计 8 秒）：
     - 收到 `ok: true` → 成交，删掉自己写的请求文件；
     - 超时无响应 → 此时对方已过 `requestExpiresAt` 必拒单，环游世界安全删掉请求文件、打日志并回退内置，**零双扣窗口**。
4. **还车（`return`）**：
   - 触发点：① 租期天数归零到期；② 换乘非自驾交通方式离开当前城前；③ 到达新城市且不是开车来的；④ 结束行程回家（含「叫她回来」）。
   - 发送带 `rentalId` 与 `returnCityId` 的 `return` 请求（超时 4 秒），无论对方是否及时回复，环游世界都会清掉 `st.car`（不卡死行程/回家）。

---

## 11. 环游世界侧配置与入口

- **配置项**：`worlds.journey.rvRentalSource`，枚举 `'fish-ride' | 'builtin'`，默认 `'fish-ride'`（热生效，未检测到鱼鱼出行在线时零延迟走内置）。
- **触发入口**：
  1. 跨城出发选中 `campervan`（房车自驾）且当前手上无车；
  2. 当地租车工具 `journey_rent_car` 新增 `tier: "camper"` 档位（`economy / comfort / luxury / camper`）。

---

## 12. 验收清单

- [ ] `rv-rental/ready.json` 不存在或过期时，零延迟回退内置，不卡顿
- [ ] 有驾照 + 支持城市能完成 `quote → book → return` 全流程
- [ ] 无驾照在环游世界前置拦截；即便强制发 `licenseOk: false`，鱼鱼出行也返回 `NO_LICENSE` 且不回退内置
- [ ] 不支持房车的城市返回 `CITY_UNAVAILABLE` 并平滑回退内置
- [ ] 预算不足返回 `BUDGET_TOO_LOW`
- [ ] 同一 `id` 重复 `book` 幂等返回同一 `rentalId`，不重复扣费
- [ ] 超过 `requestExpiresAt` 的迟到 `book` 请求返回 `STALE_REQUEST`、不写账；环游世界回退内置并记日志
- [ ] 成交后环游世界跳过内置租车费（且跨城不收 `1.5x` 房车溢价），旅行账仅通过 `ride-pending/` 记一次房车租金
- [ ] 开启「花鱼自己的钱（`payFromLife`）」时，`ride-pending/` 结算同步向 `life-spend/` 递条子扣款
- [ ] 旅行日记对 `kind: "rental"` 渲染为独立 `**特殊事件**` 段落且只出现一次，不混入「今天叫了 N 次车」
- [ ] 还车后鱼鱼出行状态变 `returned`，环游世界清掉 `st.car`
- [ ] 24x / 240x 倍速下 `quote`/`book` 不误判超时，租期与日记归属日期按世界时钟准确落地
