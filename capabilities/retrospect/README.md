# retrospect（午马 · 复盘台）

复盘这条线的能力包。**当前是占位**（Chief 2026-12-19 派）：复盘功能还没实现、也没启用，
这里先落身份声明、技能与说明，不写功能代码、不改任何行为。

主代理人午马（`zodiac-horse`），没有小弟。占位期的定位文案仍是旧的「同一场发布的
第二次运行」；按用户 2026-12-19 新定的午马职责「持仓 + 复盘」重写的设计稿见
`docs-private/products/market-intelligence/11-ai-analysis-rules/11-retrospect.md`
（只出设计，未改本包任何代码/声明），待用户确认后随实现一起改。

## 管什么 / 不管什么

- **管**（本包归属）：本包的身份声明与角色表、复盘技能、午马自己的能力包声明；实现落地后
  还包括交易所账户只读接入（币安、OKX，每所一条连接）、持仓快照与敞口、交易账本重建、
  单笔复盘、自己的配置面与存储。交易所账户连接配置（API Key/Secret 只读、连接启停与校验、
  同步策略、凭证健康）归本包，不进「设置 → 数据源」。
- **不管**：站点级公共行情源目录、凭据、限额与源健康（归 `capabilities/data-sources`，
  且底座不许反向 import 本包）；发布日历与首份结论（归丑牛 `event-watch` / 产品报告线）；
  市场级永续持仓量与资金费率（归戌狗 `derivatives`）；交易策略、信号与纪律（归亥猪
  `trading-desk`）；通知事件登记与模板、看板格子启停、产品文案表、角色名册。

## 逐目录 / 文件说明

| 位置 | 现在有什么 / 管什么 |
|---|---|
| `capability.manifest.ts` | **能力包唯一声明，纯数据**。导出 `retrospectCapabilityManifest`（`id: 'retrospect'`、`version: 1`、名称「复盘台 / Review desk」、中英 summary、`dependsOn: []`、`agents`）。不 import 任何实现、不读环境、不做判断。占位期只声明这些；`cards / surfaces / sources / entrypoints / internalTools / jobs / texts` 均**未声明**（见下「尚未声明的部分」）。 |
| `index.ts` | **运行时公开入口**（主进程/服务）。占位期只转出 `capability.manifest.ts` 与 `agents/roles.ts` 的声明、类型、`RETROSPECT_HORSE_AGENT_ID`、`retrospectAgentDeclarations`。**不导出 `.tsx` / CSS**；将来有渲染层组件时另走 `ui/index.ts`，本入口不转出 `./ui`。 |
| `agents/roles.ts` | **午马的身份声明，纯数据**。`RETROSPECT_HORSE_AGENT_ID = 'zodiac-horse'`；`retrospectAgentDeclarations` 只有 1 条：`role: 'lead'`、名称「午马 / Horse」、岗位「复盘台 / Review desk」、颜色 `brown`、排序 `700`、技能 `['daily-review', 'plain-speech']`。类型允许 `deputy` 与 `owner`，占位期没有小弟。显示元数据沿用产品 `contracts/agentRoles.ts` 的午马行（一字不差），双轨期由产品侧 `retrospectPackageManifest.test.ts` 对账。 |
| `skills/daily-review/SKILL.md` | **本包唯一的技能**，2026-12-19 从产品 `agents/skills/daily-review` 原样搬入。今天内容仍是旧定位（同一场发布的第二次运行：只写跟首份比变了/没变/比不了，`RetrospectiveRecord` 七段，模型只写 `narrative`）；产品侧 `contracts/agentSkills.ts` 的 `daily-review-skill-v1` 指向 `@capabilities/retrospect/skills/daily-review`，产品技能根不再留副本。按「持仓 + 复盘」重写的新 skill 尚在设计稿，未落进本目录。 |
| `entry.test.ts` | **公开入口纯度守卫**（占位期版）：① `index.ts` 不碰 `.tsx` / CSS / react / antd / 产品代码；② 包根只允许 `index.ts` 与 `capability.manifest.ts` 两个运行时 `.ts` 入口（`.test.ts` 不算），多出一个即红。判据写成纯函数并在文件内先跑一次红。 |
| `expiryRegister.test.ts` | **占位包到期清单棘轮**：断言占位期不声明 `cards / surfaces / sources / entrypoints / internalTools / jobs / texts`；技能已在本包且产品技能根无副本；包内 0 个 `.tsx`；README 登记占位、到期条件与 `@capabilities/retrospect/skills/daily-review`；双轨期产品角色表仍保留 `zodiac-horse` 且 `enabled: false`。**到期条件：W6 复盘功能落地时转正，本文件连同占位声明一起消失**（清单须与实现同笔更新）。 |
| `README.md` | 本说明。 |
| `settings/` | **今天不存在**，按 §3.4.4 预留：将来本包全部设置界面（交易所账户连接配置、只读 Key 校验、同步策略与交易同步开关、刷新快照/清凭证/重同步等）放这里，只在渲染层用，公开组件经 `ui/index.ts` 转出（尚未声明 `settings`）。 |
| `ui/`、`sources/`、`store/`、`jobs/`、`i18n/`、`contracts/` | **今天都不存在**。R52 技术设计与 11 号设计稿已规划：只读交易所源、持仓快照与交易账本的包内存储、同步/对账定时任务、持仓卡片/详情与驾驶舱/配置面组件、两语文案、契约；占位期不建空目录、不声明假入口。 |

## 公开入口

- **声明入口**：`capability.manifest.ts` 导出 `retrospectCapabilityManifest`（构建期扫描读它）。
- **运行时入口**：`index.ts`（其他能力/产品/平台只从 `@capabilities/retrospect` 引用；不深引包内文件）。
- **渲染层入口**：**尚无**（占位期无 `.tsx`）；将来为 `ui/index.ts`（`@capabilities/retrospect/ui`），只给渲染层用。
- **技能**：经技能注册表解析 `skills/daily-review/SKILL.md`，不写路径到 agent 声明里。

## 当前尚未声明的部分与到期条件

| 尚未声明 / 尚未有 | 为什么现在没有 | 到期条件（什么时候补、补齐后该消失的临时物） |
|---|---|---|
| `cards`、`surfaces`、`ui/` 组件 | 空态卡片与驾驶舱/配置面等界面形态、用户点头后再做；占位期包内 0 个 `.tsx` | 用户确认原型（R52 设计 v2）且实现落地时声明；同时更新 `expiryRegister.test.ts` 的占位列举与「0 个 .tsx」断言，测试转正后删该文件 |
| `sources`（交易所账户只读源） | 只读接入（币安、OKX）尚未实现；占位期不声明指向不存在实现的东西 | 只读取数、连接校验、同步策略实现落地、manifest 指向真实 handler 时声明 |
| `entrypoints` / `internalTools` | 持仓与单笔复盘的读口/工具还没实现；先声明只会长出假入口 | 公开读口（持仓快照、交易列表/详情、单笔复盘、连接配置）与包内工具落地时声明 |
| `jobs`（账户快照同步、交易账本同步/对账） | 同步任务尚未实现；走 `@platform/jobs`、启用注册/停用注销 | 同步与重建实现落地且可单跑时声明；占位期不注册任何任务 |
| `texts` / `i18n/` | 没有界面与卡片文案 | 有可见文案时声明 `texts` 并落两语表；零字面量 |
| `settings` / `settings/` | 配置面形态待用户确认、实现未开始；旧定位的复盘没有配置面 | 「持仓 + 复盘」实现落地、配置面（含交易所连接配置）写好后声明；不新开站点级入口，不取代 data-sources 的站点配置 |
| `dependsOn` 非空 | 旧定位只读已有读数，不与其它能力包 import，故今天为 `[]` | 新定位如引用别的能力公开入口时再声明依赖（只写能力 id，成环由守卫判） |
| 旧定位声明/技能/角色文案 | 占位期沿用产品角色表与旧 `daily-review` 技能，未切换 | 用户确认「持仓 + 复盘」重写后：manifest 的 summary/名称、agent 技能 id、新 skill（提议 `holdings-review`）与产品角色表/技能表**同笔**替换；`agentRoles.ts` 里午马仍未启用，启用时同笔把 `enabled` 翻真 |

**占位期验收**：改本包任何声明前先跑
`pnpm exec vitest run capabilities/retrospect/entry.test.ts capabilities/retrospect/expiryRegister.test.ts`；
另跑 `pnpm -s typecheck:products`。`entry.test.ts` 与 `expiryRegister.test.ts` 的断言目前都是绿的；
任何声明字段新增都必须先过到期清单（到期条件未到就加声明，等于提前长出假入口）。

## 双轨与漂移

产品 `contracts/agentRoles.ts` 仍保留午马那一行（本轮不删、不提前切注册表，C3 才切），
本包声明与它的一致性由产品侧 `products/market-intelligence/contracts/retrospectPackageManifest.test.ts` 钉住；
技能已归本包，产品侧 `contracts/agentSkills.ts` 的 `daily-review-skill-v1` 指向
`@capabilities/retrospect/skills/daily-review`，产品技能目录不留副本。
旧定位的「同一场发布的第二次运行」设计稿仍是本包 skill 与 manifest 文案的来源；新定位设计稿
（`11-retrospect.md`）确认前，**本包保持占位，不提前改声明、不迁旧记录结构**。

## 设计文档（只读参考，不在本包内）

- `docs-private/iterations/r52-wuma-position-review/01-prd.md`：v1 需求（币安 + OKX 两所、每所一条连接、待接入清单、验收 N1–N47）
- `docs-private/02-architecture/retrospect-capability-tech-design-2026-12-19.md`：技术设计 v2
- `docs-private/products/market-intelligence/11-ai-analysis-rules/11-retrospect.md`：能力定义、skill、prompt、流程与记录结构（2026-12-19 按「持仓 + 复盘」重写）
- `docs-private/05-desktop/ui-audit/prototypes/2026-12-19-午马持仓复盘-驾驶舱与设置面-框架-v2.html`：界面原型 v2

维持者：殿开发（占位声明由亥猪落，功能实现时转给实现线）。
