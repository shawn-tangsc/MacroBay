# retrospect（午马 · 持仓复盘台）

「持仓 + 复盘」能力包：只读接入读者自己的交易所账户（v1 币安、OKX，每所一条连接），
查看当前持仓与敞口、进行中与已平仓交易，并对单笔已平仓交易做复盘。**只读，不交易。**

主代理人午马（`zodiac-horse`），没有小弟。能力名「持仓复盘台 / Position review desk」，
岗位名「持仓复盘 / Position review」，id 仍为 `retrospect` / `zodiac-horse`（P13）。
旧定位与旧复盘技能已按 P1 剥离停用；本包不再承接那次定位。

**当前进度：R52 B0（契约、目录与骨架）**。已落 manifest v2、新技能、闭集状态与原因码、
交易所目录与待接入不可达闸门、金额十进制与新鲜度纯函数；尚未启用（角色行 `enabled: false`），
未声明卡片/抽屉/任务/入口/设置/文案；B0 不产生任何用户可见行为变化。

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
| `capability.manifest.ts` | **能力包唯一声明，纯数据**。导出 `retrospectCapabilityManifest`：`id: 'retrospect'`、`version: 2`、名称「持仓复盘台 / Position review desk」、两语 summary（只读接入币安/OKX、持仓与单笔复盘、不交易）、`dependsOn: []`、`agents`。B0 不声明 `cards / surfaces / jobs / entrypoints / internalTools / texts / settings / sources`（声明不跑在实现前面）。 |
| `index.ts` | **运行时公开入口**（主进程/服务）。转出 manifest、角色、工作记录声明、闭集状态与原因码、交易所目录契约、交易所目录数据与 `listExchanges`、金额十进制工具、新鲜度计算、交易所目录纯函数。**不导出 `.tsx` / CSS**；渲染层组件将来另走 `ui/index.ts`。 |
| `agents/roles.ts` | **午马身份声明，纯数据**。`RETROSPECT_HORSE_AGENT_ID = 'zodiac-horse'`；`retrospectAgentRoles` 只有 1 条：`role: 'lead'`、标题「午马 · 持仓复盘台」、岗位「持仓复盘 / Position review」、`zodiacKey: 'positionReview'`、技能 `['holdings-review-skill-v1', 'plain-speech-skill-v1']`、B0 工具为空、`enabled: false`。manifest 的 `agents` 经 `agentDeclarationFromRole` 由同一份角色行派生。 |
| `agents/persona.ts` | 午马中英文人设：持仓复盘岗位、只读接入读者账户、事后归因与结果核对；不含旧定位文案。 |
| `skills/holdings-review/SKILL.md` | **本包唯一技能**（内容按设计稿 `11-retrospect.md` §3）：持仓问题与单笔复盘固定五段（总述 / 过程 / 结果构成 / 我看到的 / 缺口与不确定性）、事实引用要求、缺数据/拿不到/不适用/需核对写法、置信度与不确定性、不能写（不预测、不下单、不给建议、不跨所合并、不编造）。由技能注册表按 `skills/holdings-review/SKILL.md` 解析。 |
| `contracts/states.ts` | **闭集状态与原因码**（技术设计 §4.1 + §3.2 + §4.4）：连接状态/失败码、权限项状态、同步/流状态、四态可用性、持仓与合计可用性、交易与重建/可靠性、收入归因、复盘状态/新鲜度/完整性/结论状态/失败码、交易所分类、同步策略、新鲜度；`REASON_CODES` 为唯一原因码闭集（码不上屏，按码查两语句子）。 |
| `contracts/exchangeCatalog.ts` | **交易所目录契约**：`ImplementedExchangeCatalogEntry` / `PendingExchangeCatalogEntry` 同一联合类型，`listCategory` 固定 `implemented` / `pending`；写命令的交易所闸门返回 `exchange-not-implemented`。 |
| `contracts/workLogActorDeclaration.ts` | 午马工作记录（殿）声明：当前 `enabled: false`，不占时间轴、不写行；启用后只记快照同步、交易同步/对账与单笔复盘的结构化工作记录，不记正文，写点随 B2/B4 补齐。 |
| `domain/money.ts` | **金额十进制工具**（纯函数）：`Money = string` 精确加减乘、取负、比较、规范化与合法性检查（BigInt 实现，不经 JS number；非法输入抛错，不悄悄当 0）。 |
| `domain/freshness.ts` | **新鲜度单一计算**（纯函数）：`computeFreshness(policy, observedAt, now)` 与 `freshnessThresholdMs`；手动档不判过期，均衡/实时档超过刷新周期 2 倍判 `stale`，时点缺失或不可解析判 `unknown`。界面只读结果，不自己判过期。 |
| `domain/exchangeCatalog.ts` | **交易所目录纯函数**：按顺序取 `implementedExchanges` / `pendingExchanges`、写命令交易所闸门 `resolveWriteTarget`（待接入与未知一律 `exchange-not-implemented`）、目录自检 `exchangeCatalogViolations`（重复 id、空展示名、非有限/重复顺序、待接入携带定义/凭据字段/能力集/探针/端点等可配置面即报错）。 |
| `sources/exchanges/catalog.ts` | **交易所目录数据注册表**（只读、不落用户数据）：`exchangeCatalog` 与唯一读口 `listExchanges()`；已接入 `binance`、`okx`，待接入清单 `bybit / bitget / gate / htx / coinbase / kraken`（只读展示元数据）。两所名称只出现在这里，通用代码不写死交易所名。 |
| `ui/index.ts`、`ui/agentAvatar.ts`、`ui/assets/horse.png` | 渲染层入口与午马头像资源（既有）；B0 未新增组件。以后 `ui/` 下的卡片/抽屉/配置面都经 `ui/index.ts` 转出，跨根不得深引。 |
| `entry.test.ts` | **运行时入口纯度守卫**：`index.ts` 不碰 `.tsx`/CSS/react/antd/产品代码；包根只允许 `index.ts` 与 `capability.manifest.ts` 两个运行时 `.ts` 入口。 |
| `capability.manifest.test.ts` | **身份与旧定位剥离守卫**：manifest v2 名称/summary、角色行岗位/技能/无工具声明、B0 不提前声明 cards/surfaces/jobs/entrypoints/internalTools/texts/settings/sources、新技能在且五段齐全、旧技能已剥离、生产源文件与 README 旧定位 0 残留。 |
| `contracts/states.test.ts` | 闭集状态逐项对齐技术设计 §4.1、原因码无重复且含设计点名码。 |
| `domain/money.test.ts` | 十进制加减乘/比较/规范化/非法输入拒绝与大数精度用例。 |
| `domain/freshness.test.ts` | 手动/均衡/实时三档新鲜度与未知时点用例。 |
| `domain/exchangeCatalog.test.ts` | 真实目录分类（已接入 2 / 待接入 6）、待接入无可配置面、写闸门拒绝待接入、反向夹具先红。 |
| `README.md` | 本说明。 |

## 公开入口

- **声明入口**：`capability.manifest.ts` 导出 `retrospectCapabilityManifest`（构建期扫描读它）。
- **运行时入口**：`index.ts`（其他能力/产品/平台只从 `@capabilities/retrospect` 引用；不深引包内文件）。
- **渲染层入口**：`ui/index.ts`（`@capabilities/retrospect/ui`，只给渲染层用；当前只转出头像）。
- **技能**：经技能注册表解析 `skills/holdings-review/SKILL.md`，不写路径到 agent 声明里。
- **交易所目录**：`listExchanges()` / `exchangeCatalog`；写命令必须先过 `resolveWriteTarget`。

## 尚未落地 / 尚未声明的部分与到期条件

| 尚未落地 / 尚未声明 | 现在为什么没有 | 到期条件（什么时候补） |
|---|---|---|
| `application/`、`entry/`、`contracts/methods.ts`、读 client | B0 只落契约与纯骨架；服务与 IPC 方法在 B1 接入 | B1 落 `connectionStore`、凭据、两所只读适配器、配置命令与读口时建目录并声明对应入口；入口 handler 只做薄适配 |
| `surfaces`（`portfolio-cockpit` 驾驶舱抽屉）、`ui/portfolio/` 组件 | B2 只做驾驶舱抽屉、不出看板卡、不做产品聚合页；B0 不提前声明空入口 | B1 落 `settings`；B2 只声明 `surfaces`（`portfolio-cockpit`）并写驾驶舱抽屉；B4 在既有抽屉内加复盘界面；不声明 `cards`，包内 `.tsx` 随 B1/B2 出现 |
| `settings` / `settings/ExchangeConnectionPanel` | 配置面在 B1，且挂载形态（settings-hub「模块设置 → 午马」与驾驶舱→设置面导航 helper）由架构师/界面实现前收口 | B1 配置面与产品挂载落地时声明 `settings`（含 `component`），经 `ui/index.ts` 转出 |
| `sources`（manifest 的 `sources[]`） | 交易所账户接口归本包（`sources/exchanges/`），**不进** `capabilities/data-sources`，manifest 始终不声明 `sources` | 永不声明；账户凭据不是公共站点源项 |
| `entrypoints` / `internalTools` | 持仓快照、交易列表/详情、单笔复盘等读口与工具在 B2–B4 落地 | 每个读口/工具与其实现、元数据同笔声明；B0 角色行 `tools` 为空 |
| `jobs`（快照刷新、交易同步、对账、保留期清理） | 同步与重建在 B2/B3，清理任务随存储落地 | 按 `@platform/jobs` 声明任务种类并 bump `version`；启用注册、停用注销 |
| `texts` / `i18n/` | B0 没有可见界面文案 | 第一处可见文案（B1 配置面/B2 界面）落地时声明 `texts` 并落两语表；可见文案零字面量 |
| 启用（`enabled` 翻真） | B0 不改行为，读口与工具未落地 | 读口/工具与界面落地、B1 配置面可用后按启用流程开启 |
| 两所完整 `ExchangeDefinition`（凭据字段、只读端点、权限探针、解析器） | 属 B1 两所适配器范围；B0 目录只带分类与展示元数据 | B1 填入已接入条目定义，并把目录守卫升级为「已接入必须带完整定义」 |

## 与产品侧的边界

角色行由本包 `agents/roles.ts` 唯一声明，产品从生成注册表读取，不另存副本。
平台测试 `platform/capability-registry/agentToolsGolden.test.ts` 里午马的期望工具行随角色行同笔更新
（B0 为空，读口工具在 B2–B4 逐个加入）。

## 设计文档（只读参考，不在本包内）

- `docs-private/iterations/r52-wuma-position-review/01-prd.md`：v1 需求（币安 + OKX 两所、每所一条连接、待接入清单、验收 N1–N47）
- `docs-private/02-architecture/retrospect-capability-tech-design-2026-12-19.md`：技术设计 v2
- `docs-private/iterations/r52-wuma-position-review/03-implementation-plan.md`：B0–B4 实现计划
- `docs-private/products/market-intelligence/11-ai-analysis-rules/11-retrospect.md`：能力定义、skill、prompt、流程与记录结构
- `docs-private/05-desktop/ui-audit/prototypes/2026-12-19-午马持仓复盘-驾驶舱与设置面-框架-v2.html`：界面原型 v2

维护者：午马（实现线）；契约与技术结论由架构师审。
