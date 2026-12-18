# trading-desk（亥猪 · 交易厅）

交易这条线的能力包。**当前是占位**（Chief 2026-12-19 派）：交易功能还没实现、也没启用，
这里先落身份声明、技能与说明，不写功能代码、不改任何行为。

## 定位

把交易想法写成能检验的规矩，在历史上扣完成本去验，也算预测市场的价差；**只出信号与理由，
不下单、不承诺收益**。主代理人亥猪（`zodiac-pig`），没有小弟。

## 布局

| 目录 / 文件 | 放什么 |
|---|---|
| `capability.manifest.ts` | 唯一声明（纯数据）：id / 名称 / summary / agents |
| `agents/roles.ts` | 亥猪这一条身份行（纯数据，显示元数据沿用产品角色表） |
| `skills/market-trading/` | 交易技能（2026-12-19 从产品 `agents/skills/market-trading` 原样搬入） |
| `index.ts` | 运行时公开入口（本包占位期由殿开发补；声明入口是 `capability.manifest.ts`） |
| `settings/` | 源项配置界面（组件、样式、配置纯模型，如有）：只在渲染层用，公开组件经 `ui/index.ts` 转出；按 §3.4.4 随源项迁入建 |

## 管什么 / 不管什么

- **管**：本包的身份声明、交易技能、交易自己的契约与记录落点（实现落地后：按纪律出信号、
  风控字段（仓位 / 止损 / 失效条件）、交易记录结构）。
- **不管**：行情取数与行情判断（归行情线）、通知事件登记与模板、看板格子启停、产品文案表。
  站点、凭据、限额与源健康归 `capabilities/data-sources`。

## 这轮为什么不声明更多

- `cards` 暂不声明：空态卡片等界面设计给形态、用户点头后再做。
- 无 `sources` / `entrypoints` / `jobs`：功能还没实现，先声明只会长出假入口。

## 双轨与漂移

产品 `contracts/agentRoles.ts` 仍保留亥猪那一行（本轮不删、不提前切注册表）；本包声明与它的
一致性由产品侧 `products/market-intelligence/contracts/tradingDeskPackageManifest.test.ts` 钉住。
技能已归本包：产品侧 `contracts/agentSkills.ts` 的 `market-trading-skill-v1` 指向
`@capabilities/trading-desk/skills/market-trading`，产品技能目录不再留副本。

维持者：殿开发（占位声明由亥猪落，功能实现时转给实现线）。
