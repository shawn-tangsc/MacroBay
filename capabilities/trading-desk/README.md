# trading-desk（亥猪 · 交易厅）

交易这条线的能力包。**当前是占位**（Chief 2026-12-19 派）：交易功能还没实现、也没启用，
这里先落身份声明、技能与说明，不写功能代码、不改任何行为。

## 定位与边界

把交易想法写成能检验的规矩，在历史上扣完成本去验，也算预测市场的价差；**只出信号与理由，
不下单、不承诺收益**。主代理人亥猪（`zodiac-pig`），没有小弟。

- **管**：本包的身份声明、交易技能，以及交易自己的契约与记录落点（实现落地后：按纪律出信号、
  风控字段（仓位 / 止损 / 失效条件）、交易记录结构）。
- **不管**：行情取数与行情判断（归行情线）、通知事件登记与模板、看板格子启停、产品文案表。
  站点、凭据、限额与源健康归 `capabilities/data-sources`；产品级设置与显示挂载留产品。

## 目录总览

```
capabilities/trading-desk/
├── README.md                     本文件
├── capability.manifest.ts        唯一声明（纯数据，构建期扫描）
├── index.ts                      唯一运行时公开入口（占位期只转出声明）
├── agents/
│   └── roles.ts                  亥猪这一条身份行（纯数据）
├── skills/
│   └── market-trading/
│       └── SKILL.md              交易技能（从产品原样搬入）
├── entry.test.ts                 入口纯度与「包根只有一个运行时入口」守卫
└── expiryRegister.test.ts        占位范围棘轮（不声明卡片/入口/源/任务/文案）
```

## 逐文件说明

| 文件 | 管什么 | 关键内容 / 入口 |
|---|---|---|
| `capability.manifest.ts` | 本包唯一声明，构建期扫描读它，产品与平台只当数据读 | `tradingDeskCapabilityManifest`：`id: 'trading-desk'`、`version: 1`、name（交易厅 / Trading floor）、summary（中英）、`dependsOn: []`、`agents` 取 `./agents/roles.ts`；同时转出 `TRADING_DESK_PIG_AGENT_ID`、`tradingDeskAgentDeclarations` 与类型。**不声明** `sources` / `entrypoints` / `internalTools` / `cards` / `surfaces` / `jobs` / `texts` / `settings`；声明内容每变一次 `version` +1 |
| `index.ts` | **唯一运行时公开入口**（主进程/服务）；其他能力或产品跨根只许从 `@capabilities/trading-desk` 取（G3） | 占位期只转出 `tradingDeskCapabilityManifest`、两个类型、`TRADING_DESK_PIG_AGENT_ID`、`tradingDeskAgentDeclarations`。**不许**导出 `.tsx` / CSS / react / antd，也不 import 产品代码；运行时读口等实现落地后从这里加；将来渲染层走 `ui/index.ts`（今天没有） |
| `agents/roles.ts` | 亥猪这一条身份行（纯数据，不 import 实现、不读环境、不做判断） | `TRADING_DESK_PIG_AGENT_ID = 'zodiac-pig'`；`tradingDeskAgentDeclarations` 一条 lead：标题「亥猪 / Pig」、岗位名「交易厅 / Trading floor」、`color: 'magenta'`、`order: 1200`、`skills: ['market-trading', 'plain-speech']`；没有小弟。显示元数据沿用产品 `contracts/agentRoles.ts` 的亥猪行，漂移由产品侧守卫钉住 |
| `skills/market-trading/SKILL.md` | 交易技能：把交易想法写成能验的规矩、拿历史扣完成本去验、算预测市场价差；不下单、不承诺收益 | 三件事（策略定义 / 回测 / 套利）、能查到的只读读口清单、今天缺的三样读口（按区间读已收盘历史、Polymarket 事件与盘口、跑回测与读结果的读口）、回测五条硬要求（无前视 / 样本外 / 成本 / 可复现 / 试了几组就说几组）。2026-12-19 从产品 `products/market-intelligence/agents/skills/market-trading` **原样**搬入，产品技能根不再留副本 |
| `entry.test.ts` | 入口纯度守卫（4 条，含先跑红的判据用例） | ① `runtimeEntryProblems`：`index.ts` 不碰 `.tsx` / CSS / react / antd / 产品代码；② `unexpectedRootEntries`：包根除 `index.ts`、`capability.manifest.ts`、`*.test.ts` 外不再出现 `.ts`（多一个入口＝多一条可深引的路） |
| `expiryRegister.test.ts` | 占位范围棘轮（5 条）：「只声明、不做事」必须可核 | ① 不声明 `cards` / `surfaces` / `sources` / `entrypoints` / `internalTools` / `jobs` / `texts`；② `skills/market-trading/SKILL.md` 在本包且产品技能根无副本；③ 包内 0 个 `.tsx`；④ 本 README 登记了「亥猪 / `zodiac-pig` / 占位 / `@capabilities/trading-desk/skills/market-trading`」；⑤ 产品 `agentRoles.ts` 仍保留 `zodiac-pig` 一行且 `enabled: false`。**到期条件：W7 交易功能落地时转正**——那时本文件连同占位声明一起消失 |
| `README.md` | 人看的定位、目录、边界、入口与到期登记 | 本文件；`expiryRegister.test.ts` 会检查其中若干必含词，改版时别丢 |

## 子目录逐说明

### `agents/`

只放身份声明。今天只有 `roles.ts` 一个文件（亥猪 lead 一条），**没有** lead 的 persona 文件、
**没有** deputy；人设仍留产品 `agents/agents/zodiacPersonas.ts`（见「今天仍留在产品侧」）。
将来新角色或 persona 按 `docs-private/02-architecture/capability-authoring.md` 往这里加，
manifest 的 `agents[].persona` 再指过来。

### `skills/`

只放本包自用的技能，今天只有 `market-trading/SKILL.md`。
`plain-speech` 是跨包共享技能，放 `capabilities/shared-skills/plain-speech`，不在本包复制。
包里新增/改名技能时，`electron-builder.yml` 的 `extraResources` 不逐技能写——整目录
`capabilities/trading-desk/skills → skills/capabilities/trading-desk` 已经对上；
但产品侧 `contracts/agentSkills.ts` 的 `market-trading-skill-v1.module` 要一起改。

### 预留但今天没有的目录（占位期约定）

| 目录 / 字段 | 今天 | 将来什么时候建、里边放什么 |
|---|---|---|
| `ui/`（及 `ui/index.ts`） | 无 | 能力卡片与可见面等界面设计出原型、用户点头后再建；`ui/index.ts` 只做转出，`.tsx`/CSS/测试就地放。占位期 `expiryRegister.test.ts` 钉住 0 个 `.tsx` |
| `settings/` | 无（顶层预留） | 本包**全部设置界面**的归属地：只在渲染层用，公开组件经 `ui/index.ts` 转出；出现设置时按 `capabilities/README.md` §设置口径建条目，manifest 才声明 `settings` |
| `entry/` | 无 | 可调用入口的 handler（出信号、读交易记录等）落地后建；manifest 才声明 `entrypoints` / `internalTools`，今天两组都为空 |
| `sources/` | 无 | 需要采数的源项与解析器（如 Polymarket 盘口）落地后建；manifest 才声明 `sources`，今天为空 |
| `store/` | 无 | 交易记录、回测结果自己的表与读口落地后建；别的包不许直接读本包的表 |
| `jobs/` | 无 | 定时任务（走 `@platform/jobs`）落地后建；manifest 才声明 `jobs`，今天为空 |
| `i18n/` | 无 | 本包可见文案落地后建，manifest 才声明 `texts`，今天为空 |

## 入口

- **运行时**：`@capabilities/trading-desk`（`index.ts`）——今天只转出声明与角色数据。
- **声明/构建期**：`capability.manifest.ts`——`capabilities/generated/capabilityRegistry.ts` 由它生成；
  生成物由殿开发维护，本线不单独提交。
- **渲染层**：今天没有 `ui/index.ts`（没有可见面、没有卡片）。
- **可调用入口与任务**：今天没有声明 `entrypoints` / `internalTools` / `jobs`，也不存在对应的 `entry/`、`jobs/` 目录。

## 双轨与漂移（今天仍留在产品侧，以及到期条件）

| 留在产品 | 现状 | 到期条件 |
|---|---|---|
| `contracts/agentRoles.ts` 亥猪行 | 仍是写校验名册的运行时来源（双轨）；`enabled: false`，保持未启用 | C3 切注册表后删这一行 |
| `contracts/agentSkills.ts` 的 `market-trading-skill-v1` | 仍留产品技能注册表，`module` 已指向 `@capabilities/trading-desk/skills/market-trading`；产品技能目录无副本 | 技能注册表切到能力包声明后删这一条 |
| `agents/agents/zodiacPersonas.ts` 亥猪人设 | 仍留产品 | 人设随包迁入时搬走并在本包 `agents/` 落 persona 文件 |
| `contracts/agentAvatarAssets.ts` 头像映射 | 仍指向 `products/market-intelligence/desktop/pages/intelligence/assets/agent-pig.jpg` | 按 capability-authoring §6 移到根 `assets/avatars/` 并在本包 manifest `agents[].avatar` 声明后删映射 |
| `contracts/workLogActors.ts` 的 `zodiac-pig` 占位 | `enabled: false`、payload 为空；`workLogActorPending` 写明「待交：亥猪的量化策略／回测／Polymarket 套利记录结构；启用前先有记录结构」 | 交易记录结构落地、本包建 `store/` 与记录声明后接线启用 |
| `desktop/home/homeRoles.ts`、`desktop/pages/intelligence/agentHallAvatars.ts`、`service/intelligence/agent-hall/agentRoster.ts` 等显示映射 | 首页与殿的显示名册由注册表驱动：本包 manifest 落库后多出亥猪一格（预期占位）；这些显示映射与文案仍留产品 | 显示面收口（C3 或能力卡面迁入）时处理 |

本包声明与产品角色表的一致性由产品侧 `products/market-intelligence/contracts/tradingDeskPackageManifest.test.ts`
逐项钉住（id / 唯一 lead / 显示元数据 / 技能归属 / 不提前删表 / 不含产品 id）。

## 守卫与验证

- 包内：`pnpm exec vitest run capabilities/trading-desk`（`entry.test.ts` 4 条 + `expiryRegister.test.ts` 5 条）。
- 产品侧漂移：`pnpm exec vitest run products/market-intelligence/contracts/tradingDeskPackageManifest.test.ts`（6 条）。
- 跨根与注册表：`platform/product-registry/dataLayerBoundary.test.ts`、`platform/capability-registry/capabilityRegistrySync.test.ts`、
  `platform/ai/agent/frameworks/dsh/capabilitySkillsRoots.test.ts`。
- 打包对账：`scripts/release/capability-skills-packaging.test.mjs`、`platform/desktop/main/composition/productSkillsPackaging.test.ts`。
- 类型：`pnpm typecheck:products`。

维持者：殿开发（占位声明由亥猪落，功能实现时转给实现线）。
