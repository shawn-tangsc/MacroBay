# sentiment（寅虎 · 情绪交易所）

情绪面能力包：恐惧贪婪等情绪读数的解析与五档口径，以及寅虎（`zodiac-tiger`）的角色声明与技能
（随整包搬迁进入）。

## 管什么 / 不管什么

- **管**：情绪面读数解析（`alternativeFearGreedParser` 等，G11-4 从 `data-sources` 迁入后由本包直出）、
  情绪域的五档口径与后续读数/采集域。
- **不管**：站点目录、凭据、限额与源健康底座（`capabilities/data-sources`，且底座不许反向 import
  本包）；产品页面挂载、看板布局、产品文案表、IPC/装配与角色名册（C3 前仍在产品）；其它能力包的域
  （衍生品包的 `SentimentBucketPolicy` 现暂由产品同值注入，本包建包后改由本包提供绑定来源）。

## 入口与现状

- 唯一公开入口：`index.ts`（主进程/服务）。
- 当前为 **G11-1 阶段 1 的过渡态**：目录已建，`index.ts` 仅转出
  `parseAlternativeFearGreedPayload`（来自 `capabilities/data-sources` 的旧 parser 文件），行为零变化。
- 当前尚无 `capability.manifest.ts`、`agents/`、`skills/`、`ui/`，包内除本 README 与 `index.ts` 外暂无
  已迁入文件。
- 顶层 `settings/` 归**本包全部设置界面**（按 §3.4.4）：fear-greed 源项配置（恐惧与贪婪、期权偏斜两格）；只在渲染层用，公开组件经 `ui/index.ts` 转出；随 `ui/` 与源项迁入一并建。

## 待搬

`alternativeFearGreedParser`（G11-4 搬入后改为本包直出并删 data-sources 旧实现）；情绪五档口径的
绑定实现；`capability.manifest.ts` 与寅虎 lead agent 随整包补。

维护者：殿开发。
