# retrospect（午马 · 持仓复盘台）

「持仓 + 复盘」能力包：只读接入读者自己的交易所账户（v1 币安、OKX，每所一条连接），
查看当前持仓与敞口、进行中与已平仓交易，并对单笔已平仓交易做复盘。**只读，不交易。**

主代理人午马（`zodiac-horse`），没有小弟。能力名「持仓复盘台 / Position review desk」，
岗位名「持仓复盘 / Position review」，id 仍为 `retrospect` / `zodiac-horse`（P13）。
旧定位与旧复盘技能已按 P1 剥离停用；本包不再承接那次定位。

**当前进度：R52 B3-2（两所成交/收入/订单解析与 30 天同步/重同步服务）**，B3-1 数据层已完成。B1 已落 manifest v4（`settings` / `texts` /
`runtime` / `ipc`，含出口 IP 诊断读）、两所完整只读 `ExchangeDefinition` 与 5 项探针、`connections.json` /
`health.json` / 平台 secrets 凭据存储、`settings/ExchangeConnectionPanel` 与两语文案、
`contracts/methods.ts` + 读 client；B2-A 落 manifest v5（`surfaces.portfolio-cockpit`）、
`ui/portfolio` 的 `PortfolioContent`/`PortfolioDrawer`（首次空态/未同步/错误态；首页节点/殿里/顶部按钮统一打开同一只抽屉，不再有整页隐藏页），
角色行与工作记录声明 `enabled: true`（首页午马节点不再「未启用」、可点开同一只驾驶舱抽屉）；B2-2 落账户快照契约/两所快照解析（含 OKX 交易+资金账户与张数×面值）、`portfolio_snapshots` 存储、按连接/按币种聚合与同口径合计/新鲜度；B2-3 落 manifest v6（`getPortfolioSnapshot` 读口 14 方法、`jobs`、`surfaces.data.entrypoints`）、`portfolioService`、`instrument_metadata` TTL 24h 缓存、`jobs/snapshotJob` 按连接排期；B3-1 落交易账本契约与 `retrospect.sqlite` schema v3 原地迁移（v1→v2→v3；`raw_records`/`executions`/`orders`/`income_entries`/`trades`/`trade_versions`/交易链接/`sync_cursors`/`sync_runs`/`schema_migrations`/`trade_backfill_state`；`trades.market_kind` 旧行按 executions 回填）、单连接内纯重建（开/加/减/部分平/平/反手、双向不互抵、不跨所、已实现/未实现分列、手续费/资金费分列、未归属收入单列、`needs-review` 不给盈亏结论）、交易版本 append-only 与窗口外/另一连接保护；B3-1 审核补记落：盈亏资产取成交计价/结算资产、`otherIncome` 并入净额、未归属收入按账户范围/市场类型/标的/方向命中交易标 `needs-review`、现货强制长仓、按市场 `windows` 生效、`Trade.marketKind` 必带（现货/合约不合并）、现货强制长仓与不估值（未实现恒 not-applicable）、四态语义与坏行/收入归属完整性校验；B3-2 落两所成交/收入/订单解析、公开/私有 access 与签名守卫、合约 30 天滚动回补 + 现货长期回补（币安按活跃 symbol fromId 续页 / OKX 90 天 documented floor）、增量带 12h 重叠回看、单连接节流与 429/418 有限退避、重同步真实重建（失败不覆盖旧账本、不动窗口外与另一连接）、`sync_runs` 运行记录与 resync 文案更新；B3-3a 落交易读口（listTrades/getTradeDetail、historyCoverage）、按连接任务、OKX 轮询、marks、工作记录与 retention-prune；B3-3b 落币安用户数据流管理（平台 WebSocket + listenKey、有限退避、REST 降级、停用注销、流事件补活跃集合与触发 REST 增量，不占新路由）；B3-4 交易页签界面尚未落地。仍不声明
`cards / entrypoints / internalTools / sources`，不出现产品顶部触发按钮（随 B2-E）。

## 管什么 / 不管什么

- **管**（本包归属）：只读接入币安与 OKX 各一条连接（凭据在平台 secrets、按连接独立校验/启停/
  同步策略/交易同步）、账户快照与持仓聚合（按连接读、按币种展示层汇总并标来源、同口径合计）、
  单连接内已发生交易的重建与收入归因（不跨所合并/补全/抵消）、单笔已平仓交易复盘、
  自己的配置面与存储。交易所账户连接配置归本包，不进「设置 → 数据源」。
- **不管**：站点级公共行情源目录、凭据、限额与源健康（归 `capabilities/data-sources`）；
  发布日历与首份结论（归丑牛 `event-watch` / 产品报告线）；市场级永续持仓量与资金费率
  （归戌狗 `derivatives`）；交易策略、信号与纪律（归亥猪 `trading-desk`）；通知事件登记与
  模板、看板格子启停、产品角色名册的副本。

## 逐目录 / 文件说明

| 位置 | 现在有什么 / 管什么 |
|---|---|
| `capability.manifest.ts` | **能力包唯一声明，纯数据**。`id: 'retrospect'`、`version: 6`、名称「持仓复盘台 / Position review desk」、两语 summary、`dependsOn: []`、`agents`；B1 声明 `settings`（`exchange-connections`，标题「交易所账户与同步」，组件 `./settings/ExchangeConnectionPanel.tsx`，不写 `sources`）、`texts`（`./i18n/index.ts`）、`runtime.configure` 与 `ipc`（B2 已实现的 14 个方法，含 `retrospect.getEgressIp`/`retrospect.getPortfolioSnapshot`）；B2 声明 `surfaces`（`portfolio-cockpit`，组件 `./ui/portfolio/PortfolioDrawer`，`data.entrypoints`）与 `jobs`（`retrospect.snapshot-refresh`）。仍不声明 `cards / entrypoints / internalTools / sources`。 |
| `index.ts` | **运行时公开入口**（主进程/服务）：声明、角色/工作记录、闭集状态与原因码、交易所目录/只读定义/方法/连接状态契约、`listExchanges` 与目录纯函数、金额/新鲜度/策略/标的折算、`createRetrospectService` 服务工厂。**不导出 `.tsx` / CSS**。 |
| `agents/roles.ts`、`agents/persona.ts` | 午马身份行（岗位「持仓复盘 / Position review」、`zodiacKey: 'positionReview'`、技能 `holdings-review-skill-v1` + `plain-speech-skill-v1`、工具仍为空、B2-A 起 `enabled: true`）中英文人设。 |
| `skills/holdings-review/SKILL.md` | **本包唯一技能**（按设计稿 `11-retrospect.md` §3）：五段复盘、事实引用、四态/需核对写法、置信度与不确定性、不预测不下单不给建议。 |
| `contracts/states.ts` | **闭集状态与原因码**（技术设计 §4.1 + §3.2 + §4.4）：连接五态/失败码、权限项四态、同步/流状态、四态可用性、持仓/合计、交易/重建/可靠性、收入归因、复盘状态/新鲜度/完整性/结论/失败码、交易所分类、同步策略、新鲜度；`REASON_CODES` 唯一原因码闭集（含命令域码）。 |
| `contracts/exchangeCatalog.ts`、`contracts/exchangeDefinition.ts` | 交易所目录契约（`implemented` 必须带完整 `ExchangeDefinition`，`pending` 无可配置面）与只读定义契约（只读端点闭集 8 类、仅 `session-key` 允许 POST、凭据字段、5 项检查、标的元数据、同步端点、错误码映射）。 |
| `contracts/methods.ts`、`contracts/connectionState.ts`、`contracts/egressIp.ts` | 方法名唯一常量（读 + 配置命令；B2–B4 随批追加）、可序列化状态/测试结果/命令输入与 `ServiceResult`（只给 code，不给明文）、出口 IP 失败码闭集与三态结果。 |
| `contracts/workLogActorDeclaration.ts` | 午马工作记录（殿）声明：B2-A 起 `enabled: true`（首页不再 offline），写点仍为空，随 B2-C/B4 补齐。 |
| `contracts/portfolioSnapshot.ts` | 账户快照（`AccountSnapshot`/`SpotBalance`/`DerivativePosition`）、聚合来源行、未映射持仓与同口径合计 `TotalValue` 契约。 |
| `domain/money.ts`、`freshness.ts`、`syncPolicy.ts`、`instrument.ts`、`exchangeCatalog.ts` | 纯领域函数：十进制字符串精确运算、新鲜度单一计算、有效同步策略唯一解析、合约张数折算（面值缺失返回 null）、目录读取/写闸门/自检/只读端点守卫/目录视图。 |
| `domain/portfolioConnections.ts`、`portfolioAggregation.ts`、`portfolioTotals.ts` | 持仓聚合：每连接新鲜度/可用性/历史数据、按币种来源行、未映射合约另列、同口径合计（现货数量与多空合约名义分开；未配置/停用不进合计，缺失/过期/字段不全 → partial/unavailable；缺字段不补 0）。 |
| `sources/exchanges/catalog.ts`、`binance.ts`、`okx.ts` | **交易所目录与两所只读定义**：已接入 `binance`、`okx` 完整定义（币安 2 字段 / OKX 3 字段含 Passphrase、只读端点、5 项探针、标的解析、权限写警示字段、错误映射、同步方式与端点）；待接入 6 家只有展示元数据。两所身份/端点只在 `sources/exchanges/` 数据注册表，读者可见显示名与只读 Key 指引在 `i18n/tables.ts`；通用代码不写死交易所名。 |
| `application/exchangeProbe.ts` | 只读端点调用与连接探针：经注入 fetch 调读类端点，错误码/HTTP 状态映射闭集失败原因；凭证探测成功后鉴权拒绝归类为缺权限；5 项逐项出状态与时刻。 |
| `application/snapshotFetch.ts`、`portfolioSnapshotStore.ts`、`instrumentMetadataStore.ts`、`instrumentMetadataService.ts`、`portfolioService.ts` | 账户快照拉取（同一端点去重；两所现货钱包/合约账户/钱包子来源；失败按块 partial；元数据缺失不猜面值）、`portfolio_snapshots` SQLite 存储（每连接最新一份、future schema 拒读、损坏报错）、`instrument_metadata` 24h TTL 缓存（刷新失败沿用旧缓存并标 stale）、`getPortfolioSnapshot` 读口与手动/任务共用的 `refreshSnapshot`（失败不覆盖上次成功快照）。 |
| `jobs/snapshotJob.ts` | 每连接账户快照任务：`retrospect.snapshot-refresh:<connectionId>`、`concurrencyKey` 按连接隔离、interval 取有效策略（手动档无定义）、停用/清除/改手动注销、handler 复查失败零外部请求、`JobRunOutcome` 计数；配置变更后重新同步排期。 |
| `contracts/tradeLedger.ts`、`domain/tradeReconstruction.ts`、`tradeIncomeAttribution.ts`、`tradeDecimal.ts` | **交易账本契约与单连接重建（B3-1）**：原始记录/成交/订单/收入、`Trade`/不可变 `TradeVersion`/`UnassignedIncomeEntry`/`SyncCursor`/`SyncRun` 闭集类型；纯函数按连接+交易所+账户范围+标的(+方向)重建开/加/减/部分平/平/反手，已实现与未实现分列、手续费/资金费分列、`needs-review`（窗口跨越、缺字段、交易所已实现对不上）不给盈亏结论，收入只在唯一生命周期内归因、否则未归属单列。 |
| `application/tradeLedgerSchema.ts`、`tradeLedgerRows.ts`、`tradeLedgerStore.ts` | **交易账本存储（B3-1）**：`retrospect.sqlite` schema v1→v3 单事务原地迁移（含 old v2 快照升级）、幂等、不删表、未来版本拒读；原始记录/成交/订单/收入幂等入库与去重计数；重建结果事务落库、版本内容不变不涨、变化追加不可变版本；窗口内替换不改窗口外与另一连接（窗口外链接保留）；收入归属完整性校验；嵌套形状/闭集枚举/金额字符串坏行报 `trade-ledger-corrupt`；记录 id 契约强制含 `connectionId:exchangeId:` 前缀；未归属收入带原因码读出；同步游标、运行记录与 `trade_backfill_state` 回补断点。持仓快照与标的缓存存储改为共用同一 schema 上界。 |
| `contracts/tradeParsing.ts`、`sources/exchanges/*TradeParsers.ts` | **成交/收入/订单解析（B3-2）**：适配器把交易所私有字段翻成统一 draft（含 payload 留档）；币安现货/合约成交、收入、订单与 OKX fills-history、bills-archive、orders-history 的字段映射、方向/手续费/张数面值/收入类型按 OKX 官方 type/subType 表归一（8/173/174→funding；2/3/5/9/10/11→realized-pnl；4 自动换币、7 利息扣减等认不出→other 并保留 rawType）；坏响应抛错由同步服务落 `source-unreadable`。公开端点 `access:'public'`、其余私有，只读守卫反向校验。 |
| `application/tradeFetch.ts`、`tradeSyncService.ts`、`tradeService.ts` | **交易同步服务（B3-2）**：按定义表做成交/收入分页（`page`/`after`/`fromId` 游标、币安现货 <24h 窗口上限）、市场分轨窗口（合约 30×24h、现货 long backfill / 90 天 floor）、增量 12h 重叠回看、活跃标的集合（空集合零 fill 请求，不回退全量）、合约回补按 symbol 持久化断点分批续跑、币安现货从 `fromId=0` 向最新回补（已有近期记录也能补更早）、币安合约 `userTrades` 7 天窗口切块、单连接节流与有限重试；原始记录/成交/收入幂等入库后只在全部端点成功时重建（传入连接已存记录，由重建函数按窗口边界过滤/标记）并替换窗口内派生数据；任何端点失败/坏响应不覆盖旧账本、不推进游标；`sync_runs` 记 fetched/inserted/duplicates 与失败码；连接停用、交易同步关闭、缺凭据零外部请求；首次开启触发回补、`resyncTrades` 交给该服务真实重建。 |
| `application/connectionStore.ts`、`healthStore.ts`、`credentialStore.ts` | `connections.json`（两条连接、全局默认+单连接覆盖、原子写、损坏留 `.corrupt-*` fail-closed）、`health.json`（最近校验/错误/时刻，无密钥）、平台 secrets 凭据存储（`platform/retrospect/exchange-credentials` 命名空间、`exchange-<connectionId>-<fieldId>` 引用、掩码与单字段 reveal）。 |
| `application/connectionService.ts`、`connectionServiceTypes.ts`、`egressIpProbe.ts`、`entry/configureRetrospectRuntime.ts` | **连接服务（唯一写入者）**与运行时装配：状态/目录读取、保存连接、写/显/测凭据、启停、策略、交易同步、刷新快照交给 `portfolioService` 持久化聚合、重同步交给 `tradeService` 按 30 天窗口真实重建（未注入服务时保留只读触发兜底，仅用于无 SQLite 的轻量构造）、清凭证（只删该连接、停用、另一条不受影响）；出口 IP 诊断读（无参、只读、并发去重、不落盘/不写日志/不进连接状态/证据包/模型输入，失败返回 `unavailable`）；写命令先过 `resolveWriteTarget`；凭据变更作废旧测试；按 manifest `ipc` 注册方法，不写产品 id。运行时数据根为 `ports.dataDir/retrospect`（能力自有子目录）；出口 IP 有平台 `probeEgressIp` 端口就用它，没有则用平台 `detectEgressIp` + `ports.platformFetch` 兜底。 |
| `settings/ExchangeConnectionPanel.tsx`、`EgressIpRow.tsx`、`exchangeConnectionPanelModel.ts`、`.css` | **配置面**（经 `ui/index.ts` 转出）：两卡（`aria-pressed` + 勾）、待接入 6 行只读、全局默认策略、单连接表单与掩码/显隐/复制、必填校验与测试/保存/启用规则、失败原因、带写权限警示、5 项检查、同步策略/交易同步/实时档轮询说明、刷新/重同步（禁用原因）、清除确认与一次性提示；两所凭据段内显示同一应用级出口 IP 三态（只在打开设置面/主动刷新/重试时取，不后台探测，不加复制按钮，不显示内网/回环地址）；`focusTarget` 由配置面解释（`connectionId`/`exchangeId`/`<connectionId>:trade-sync`）。 |
| `ui/portfolio/` | **驾驶舱抽屉（B2-A，首页节点/殿里/顶部按钮同源）**：`PortfolioContent`（唯一内容实现：无连接首次空态与去配置 CTA 走 settings-hub helper、已配置未同步态、读失败可重试）、`PortfolioDrawer`（`SideDrawer` 520，`surfaces.portfolio-cockpit`，关闭按 `returnFocusTo` 回触发元素）；共享页头/页脚与 `getState` 读取，只在打开时取一次。 |
| `i18n/tables.ts`、`index.ts` | 两语可见文案表（键集相等由 `i18n/index.test.ts` 钉住）；时刻由平台 `useShellTimeFormat` 按读者设置时区格式化。快照成功态仍只说「上次快照请求」；重同步已是真实窗口重建，文案为「上次重同步」并写明只重建最近 30 天、窗口外记录与复盘保留。 |
| `ui/read/connectionClient.ts`、`ui/index.ts`、`ui/agentAvatar.ts`、`ui/assets/horse.png` | 渲染层入口：读 client（`invokeRegisteredMethod('retrospect.*')`，不写产品 id；含 `getPortfolioSnapshot`）、配置面转出、午马头像资源。 |
| 测试文件 | `capability.manifest.test.ts`（身份/声明纪律/旧定位 0 残留）、`entry.test.ts`、`contracts/states.test.ts`、`domain/*.test.ts`、`sources/exchanges/exchanges.test.ts`（两所探针/错误映射/只读守卫反向红/标的折实）、`application/connectionService.test.ts`（内存 vault/假 fetch/临时根：密钥 0 明文、缺字段、两所独立、清凭证、损坏文件）、`entry/configureRetrospectRuntime.test.ts`、`settings/ExchangeConnectionPanel.test.tsx`（happy-dom + 真服务桩桥：焦点/表单/掩码/复制/确认框/英文时区）、`i18n/index.test.ts`。 |
| `README.md` | 本说明。 |

## 公开入口

- **声明入口**：`capability.manifest.ts`（构建期扫描读它）。
- **运行时入口**：`index.ts`（`@capabilities/retrospect`；不深引包内文件）。
- **渲染层入口**：`ui/index.ts`（`@capabilities/retrospect/ui`：配置面 + 读 client + 头像）。
- **技能**：`skills/holdings-review/SKILL.md`，经技能注册表解析。
- **交易所目录**：`listExchanges()` / `exchangeCatalog`；写命令必须先过 `resolveWriteTarget`。

## 尚未落地 / 尚未声明的部分与到期条件

| 尚未落地 / 尚未声明 | 现在为什么没有 | 到期条件（什么时候补） |
|---|---|---|
| `surfaces`（`portfolio-cockpit` 驾驶舱抽屉）、`ui/portfolio/`、产品顶部「持仓复盘」按钮 | B2 才落；B1 不声明 `surfaces`、不加顶部按钮 | B2 只声明 `surfaces` 并写驾驶舱抽屉与产品顶部按钮；B4 在既有抽屉内加复盘界面；不声明 `cards` |
| `sources`（manifest 的 `sources[]`） | 交易所账户接口归本包（`sources/exchanges/`），**不进** `capabilities/data-sources` | 永不声明；账户凭据不是公共站点源项 |
| `entrypoints` / `internalTools` | 持仓快照、交易列表/详情、单笔复盘等读口与工具在 B2–B4 落地 | 每个读口/工具与其实现、元数据同笔声明；B1 角色行 `tools` 为空 |
| `jobs`（快照刷新、交易同步、对账、保留期清理） | 同步与重建在 B2/B3，清理任务随存储落地 | 按 `@platform/jobs` 声明任务种类并 bump `version`；启用注册、停用注销 |
| 启用（`enabled` 翻真） | 配置面可用，但读口/工具与驾驶舱未落地 | 读口/工具与界面落地后按启用流程开启 |
| 持久化持仓快照与交易账本 | B1 刷新/重同步只做只读触发与时刻记录，不落派生数据 | B2 快照与持仓聚合、B3 交易账本重建 |

## 与产品侧的边界

角色行由本包 `agents/roles.ts` 唯一声明，产品从生成注册表读取，不另存副本。
平台测试 `platform/capability-registry/agentToolsGolden.test.ts` 里午马的期望工具行随角色行同笔更新
（当前为空，读口工具在 B2–B4 逐个加入）。

## 已知限制（B1）

- 凭据字段在平台 vault 中逐字段写入/删除：若中途失败，服务返回 `secret-vault-unavailable`，但此前已写入/删除的字段可能保留（失败即报、不落明文兜底；补偿清理可在 B2/B3 按需补）。
- vault 读取失败不吞成「未填」：`getState` 进入错误态（配置面 `StateView` 可重试），不把「拿不到」显示成「未配置」。
- 注入 `portfolioServiceFactory`/`tradeServiceFactory` 时刷新快照与重同步已接真实持久化/重建；不注入时的只读触发仅保留给无 SQLite 的轻量构造（生产装配 `configureRetrospectRuntime` 已注入两者）。
- B2-3 落读口/`surfaces.data.entrypoints`/`jobs`/元数据缓存/快照任务；持仓界面全量（B2-4）尚未接读口，产品顶部按钮（B2-6）未落；快照任务暂未写殿工作记录（`workLog` 写点与两语标题键待平台文案表协调后补）；未同步态不显示 0、空表或示例数据。
- 产品根宿主请求对象保留 `entry` / `settingId` / `focusTarget`，但平台 `SettingsHubDrawer` 暂无 `initialSettingId`：B1 只有 `exchange-connections` 一个设置面，`module:retrospect` 打开即命中；后续给多设置面模块按 `settingId` 精确落点时由平台设置补。

## 设计文档（只读参考，不在本包内）

- `docs-private/iterations/r52-wuma-position-review/01-prd.md`：v1 需求（币安 + OKX 两所、每所一条连接、待接入清单、验收 N1–N47）
- `docs-private/02-architecture/retrospect-capability-tech-design-2026-12-19.md`：技术设计
- `docs-private/iterations/r52-wuma-position-review/03-implementation-plan.md`：B0–B4 实现计划
- `docs-private/products/market-intelligence/11-ai-analysis-rules/11-retrospect.md`：能力定义、skill、prompt、流程与记录结构
- `docs-private/05-desktop/ui-audit/prototypes/2026-12-19-午马持仓复盘-驾驶舱与设置面-框架-v2.html`：界面原型 v2

维护者：午马（实现线）；契约与技术结论由架构师审。
