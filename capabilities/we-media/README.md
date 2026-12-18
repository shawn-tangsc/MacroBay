# we-media（新闻编辑部 · 巳蛇）

发帖板块的能力包：按当前的新闻与热点生成可直接发出的帖子。巳蛇（`zodiac-snake`）是主代理人，
白鳞 / 青鳞 / 墨鳞 / 金鳞 / 银鳞 / 苍鳞是它的小弟。

## 布局

| 目录 | 放什么 |
|---|---|
| `contracts/` | 发帖形状与纯解析（帖子、交付字段、开工卡、贴单快照、结论投影、卡片留痕）＋端口声明 |
| `workflow/` | 生成流水线（工作流本体、命名、推送内容、判读、时效闸、收尾、改稿、重启扫、兜底收口） |
| `records/` | 落库与回写（发布写回、死账扫） |
| `entry/` | 装配期登记（记录读口 `registerPostRecordReader`、`submit_delivery` 端口） |
| `sources/` | 开场素材整形（`publishKickoffMaterial`） |
| `skills/` | 六本技能：`publish-angle` / `publish-write` / `publish-deep-review` / `publish-review` / `publish-playbook` / `publish-material` |
| `ui/` | 渲染层入口 `ui/index.ts`（详情页组件在 W5 搬迁后进来） |
| `settings/` | 本包**源项配置界面**（组件、样式、配置纯模型，如有）：只在渲染层用，公开组件经 `ui/index.ts` 转出；按 §3.4.4 随源项迁入建 |

## 两个公开入口

- `index.ts`：主进程/服务用。**不许导出 `.tsx` / CSS**。
- `ui/index.ts`：渲染层用（`@capabilities/we-media/ui`）。除组件外只转出纯形状与纯解析——
  `index.ts` 会带 `node:sqlite`（判读读口），渲染层静态引它会把 node 内置模块打进 bundle。

## 端口（能力包不 import 产品）

| 端口 | 谁注入 | 没注入时 |
|---|---|---|
| `contracts/workLogPort.ts` 工作记录 | 装配根（产品 `workLogStore`） | 写不进去，调用方如实报错 |
| `contracts/postBoardPort.ts` 帖子库读口 | 产品 `publishBoardStore` | 读不到 ≠ 没有：读口抛/回 unavailable |
| `contracts/newsPort.ts` 新闻 id 与细判读素材 | 产品新闻读口（`askbot/postNewsReadAdapter`） | `read-failed`，不编素材 |
| `agents/agentDirectory.ts` 角色显示名 | 产品角色表（装配期投影） | 查不到 → 「不在名册里」分支 |
| `contracts/copyPort.ts` 开场文案 | 产品 `newsInterpretationTemplateText` | 抛 `we-media-wiring-missing` |
| 推送事件 id / 生产者 id | 产品提交口（`wireAskBotWorkflows`） | 不推送；静态生产者门禁只认产品侧键表 |

## 今天仍留在产品侧（有到期条件）

- 身份行：`contracts/agentRoles.ts` 那 7 行（C3 才反向）。
- 文案：`productText` 表（过渡期由注入解析器给组件，§11.4.5）。
- 装配：`bootstrap.ts`、`wire*`、`registerPostRecordReader` 的调用点。
- 新闻读口那 1 处：到期条件＝G11-5 收口时本包对 `news-sentiment` 的 import 0 命中（现已为 0，走端口）。

## 守卫

- `platform/product-registry/dataLayerBoundary.test.ts`：分层方向（G2/G3/G5/G6）。
- `platform/ai/agent/frameworks/dsh/capabilitySkillsRoots.test.ts`：包内技能根与跨根同名技能。
- `products/market-intelligence/contracts/weMediaPackageManifest.test.ts`：包声明与产品角色表逐项一致。
