# event-watch（丑牛 · 事件监听台）

宏观日历这条线的能力包：日历事件的采集/解析/标准表/回补、发布播报与解读、事件提醒、
渲染读口与卡片/小日历/事件抽屉壳，以及丑牛（`zodiac-ox`）与铁角/弯角两位小弟的声明和四本 skill。

## 管什么 / 不管什么

- **管**：日历域本体（`macro-calendar/`）、日历契约与形状（`contracts/`）、读口与端口
  （`application/`）、渲染组件与入口（`ui/`）、丑牛与小弟的 agent 声明和技能（`agents/`、`skills/`）。
- **不管**：产品页面挂载与导航、看板布局/格级启停、26 个整页/抽屉正文组件、设置抽屉挂载位、
  示例模式、产品文案表与角色名册（C3/C5/C6 前仍在产品）。
- **站点依赖**：Narwhal / 0xRouter / Fed / BEA / [secret] 五个站点仍归 data-sources 的站点目录、
  凭据、限额与健康；`capabilities/data-sources` **不许反向 import 本包**（G11）。

## 布局与入口

| 位置 | 放什么 |
|---|---|
| `index.ts` | 运行时入口（主进程/服务）。**不许**出现 `.tsx`/CSS/react/antd 或转出 `./ui` |
| `browser.ts`（`@capabilities/event-watch/browser`） | 浏览器安全纯值入口：渲染层与主进程都可用的纯数据/函数/类型，不引 node-only |
| `ui/index.ts`（`@capabilities/event-watch/ui`） | 渲染层入口：ClockCard 族、日历卡、迷你日历、抽屉壳、提醒设置、读口 hook、共用的纯日历 helper |
| `settings/` | 本包**全部设置界面**：日历源项配置（官方/聚合/provider 分组、feed 开关/频率）、日历提醒设置（开关/提前量/重要性/推送面/落地过滤与国家，从 `ui/calendarSettings/` 归入）、`macro-calendar-bls` 的 ICS 导入动作；只在渲染层用，公开组件经 `ui/index.ts` 转出；按 §3.4.4 在 S1 批建 |
| `contracts/` | 日历契约、形状、事件码与跨文件纯数据（含 `marketCalendarEventLifecycle.ts`） |
| `application/` | 端口（`calendarPorts.ts`）、读策略、展示名工厂、身份/作业/通知 id（`eventWatchIdentity.ts`） |
| `macro-calendar/` | 日历域本体：采集/解析/标准表/回补/播报/解读/提醒/作业 |
| `agents/` | 包声明用的纯数据角色表（丑牛 + 铁角/弯角） |
| `skills/` | `calendar-broadcast`、`calendar-evidence-scout`、`calendar-release-value-lookup`、`ox-macro-event-analysis` |
| `capability.manifest.ts` | 能力包声明（agents / entrypoints / cards / surfaces；纯数据） |

## 端口（能力包不 import 产品）

形状与实现都在 `application/calendarPorts.ts`；绑定集中在产品
`service/intelligence/application/calendarPortBindings.ts`（随 `dataSourcePortBindings` 调用）。

| 端口 | 语义 | 未绑时 | 到期 |
|---|---|---|---|
| `CalendarNotifyPort` | 刷新失败通知 | 记具名日志后跳过 | **永久** |
| `EventLandedPort` | 发布落地通知（带去重表） | 记具名日志后跳过 | **永久** |
| `CalendarNotificationCopyPort` | 通知文案解析 | 返回 `''` + 记日志（等价缺句不发） | **永久**（文案表过渡期留产品，后续换实现） |
| `CalendarNotificationAuthorPort` | 通知署名角色 | 返回 `undefined` + 记日志 | **永久**（角色表过渡期留产品，后续换实现） |
| `StreamLinePort` | 采集流水线进度行 | 记具名日志后跳过 | 到期 = hall 有通用实现后换实现，**签名不变** |
| `PolicyPathLinkPort`（临时桥） | 政策路径三个 store（现实现为 `stores()`；`macroCalendarRepository` 三个 getter 转发） | **必需端口**：抛 `policy-path-link-port-unregistered` | 收窄条件 = `policyPathRuntime` 去掉 `deps.repository.policy*` 兜底且产品自建自持三个 store 后逐操作收口（首个应为 `recordSchedule`）；到期 = `macro-research` 建包那笔改直连后删端口 |
| `createMarketCalendarDisplayNames`（工厂，不是全局端口） | 展示名工厂，必传 `{ metricConceptOf, priorityConcepts }` | 缺参数编译期即红 | `priorityConcepts` 待 `macro-research` 导出后只传引用 |

**E7 现状**：`PolicyPathLinkPort` 仍取 `stores()`（本轮未删 `policyPathRuntime` 兜底，不改变行为）。

## 临时件与到期断言（data-sources 侧）

| 临时件 | 现在为什么存在 | 到期条件 | 到期后该消失的符号 |
|---|---|---|---|
| `capabilities/data-sources/adapters/metricParsers/derivedReleaseCalendarPort.ts` | `blsEconomicSeriesParser` 还没搬进 `macro-research`，又不能用日历实现（G11） | **G11-3**（parser 搬进 `macro-research` 那笔） | `registerDerivedReleaseCalendar` / `derivedReleaseCalendar`（全仓 0 命中） |
| `capabilities/data-sources/application/symbolExposureMatcher.ts` 的事件形状镜像 | `intelligence` 形状还没被正式引用 | **G11-5**（intelligence 整组搬/收回） | 镜像的 `NormalizedMarketEvent` / `EventMatch` 等本地类型（全仓 0 命中） |
| `data-sources` 的 `sourceRowAction` 源项动作插槽 | 产品设置页把 event-watch 的 `BlsIcsImportAction` 挂到源项行上；data-sources 本身**不认识日历**，只保留通用 `extraAction` 插槽 | 已不再有日历专用兼容分支（E5 后插槽保持通用）；若以后有通用动作注册表再删插槽 | — |

到期断言由 `application/expiryRegister.test.ts` 棘轮住：上述临时符号只许出现在当前登记的
文件里（文件/符号消失时断言红，要求同笔更新清单）；G3/E3 五端口与 E4 两端口的未绑行为与
转发行为在 `application/calendarPorts.test.ts` 逐条钉住。

## 今天仍留在产品侧（与到期）

- **角色名册**：`products/market-intelligence/contracts/agentRoles.ts` 的 `zodiac-ox` 与两位小弟行，
  以及 `contracts/agentSkills.ts` / `contracts/productAgents.ts` 的注册；C3 前名册仍读产品表
  （双轨），包侧 `agents` 已先行声明并由 `eventWatchPackageManifest.test.ts` 对账。
- **文案**：产品 `productText.ts`（过渡期由 `CalendarTextProvider` 注入的 `useProductTextKey` 解析）。
- **装配与挂载**：`service/wiring/calendar*`、`service/bootstrap.ts`、日历页/设置抽屉/看板
  （`DashboardMacroRow`、`CryptoIntelligenceDashboard`）、示例模式、`register*Job` 调用点。
- **页面与正文组件**：`MarketCalendarEvents`、`CalendarInspector`、`EconomicCalendarEventDetail`、
  `CalendarBackfill*` 等 26 个整页/抽屉正文；事件抽屉正文由产品经 `children` slot 传入。
- **通知事件登记**：`market-intelligence.calendar.*` 的通知事件 id 与文案仍登记在产品
  `product.manifest.ts` / 通知文案表；`application/eventWatchIdentity.ts` 只是唯一常量来源。
- **界面设计非阻塞备注（2026-12-18）**：`MiniReleaseCalendar` 的 `push` 必须由产品挂载处注入
  （`calendarMinicalWithPush.tsx` / `useCalendarPushUpcoming`）；不传不会报错，但会**静默没有播报按钮**。

## 守卫与验证

- `platform/product-registry/dataLayerBoundary.test.ts`：G1/G2/G3/G5/G6/G11（能力层不得 import 产品/点名产品 id）。
- `capabilities/event-watch/entry.test.ts`：运行时入口不碰 `.tsx`/CSS/react/antd、`ui/index.ts` 传递依赖无 node-only、包内文件不绕回自己的 ui 入口。
- `products/market-intelligence/contracts/eventWatchPackageManifest.test.ts`：manifest 与产品角色表/技能注册对账。
- `platform/ai/agent/frameworks/dsh/capabilitySkillsRoots.test.ts`、`scripts/release/capability-skills-packaging.test.mjs`：技能根与打包逐包显式条目。
- 定向用例：`pnpm exec vitest run capabilities/event-watch`；两个 typecheck：`pnpm -s typecheck:products`、`pnpm --filter @macrobay/desktop-shell typecheck`。

维护者：殿开发。
