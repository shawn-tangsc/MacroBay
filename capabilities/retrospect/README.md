# retrospect（午马 · 复盘台）

复盘这条线的能力包。**当前是占位**（Chief 2026-12-19 派）：复盘功能还没实现、也没启用，
这里先落身份声明、技能与说明，不写功能代码、不改任何行为。

## 定位

同一场发布的第二次运行：只写跟首份比哪些读数变了、哪些没变，比不了的带理由码，不重写首屏结论。
主代理人午马（`zodiac-horse`），没有小弟。

## 布局

| 目录 / 文件 | 放什么 |
|---|---|
| `capability.manifest.ts` | 唯一声明（纯数据）：id / 名称 / summary / agents |
| `agents/roles.ts` | 午马这一条身份行（纯数据，显示元数据沿用产品角色表） |
| `skills/daily-review/` | 复盘技能（2026-12-19 从产品 `agents/skills/daily-review` 原样搬入） |
| `index.ts` | 运行时公开入口（本包占位期由殿开发补；声明入口是 `capability.manifest.ts`） |
| `settings/` | 源项配置界面（组件、样式、配置纯模型，如有）：只在渲染层用，公开组件经 `ui/index.ts` 转出；按 §3.4.4 随源项迁入建 |

## 管什么 / 不管什么

- **管**：本包的身份声明、复盘技能、复盘自己的契约与读写口（实现落地后）。
- **不管**：发布日历与首份结论（归丑牛 `event-watch` / 产品报告线）、通知事件登记与模板、
  看板格子启停、产品文案表。站点、凭据、限额与源健康归 `capabilities/data-sources`。

## 这轮为什么不声明更多

- `cards` 暂不声明：空态卡片等界面设计给形态、用户点头后再做。
- 无 `sources` / `entrypoints` / `jobs`：功能还没实现，先声明只会长出假入口。

## 双轨与漂移

产品 `contracts/agentRoles.ts` 仍保留午马那一行（本轮不删、不提前切注册表）；本包声明与它的
一致性由产品侧 `products/market-intelligence/contracts/retrospectPackageManifest.test.ts` 钉住。
技能已归本包：产品侧 `contracts/agentSkills.ts` 的 `daily-review-skill-v1` 指向
`@capabilities/retrospect/skills/daily-review`，产品技能目录不再留副本。

维持者：殿开发（占位声明由亥猪落，功能实现时转给实现线）。
