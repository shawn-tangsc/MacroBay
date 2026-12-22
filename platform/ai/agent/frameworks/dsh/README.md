# platform/ai/agent/frameworks/dsh/

DSH（含其多 agent 团队形态）这一套框架的**适配层**。代码已按能力分批搬入；对外能力声明见
`dshCapabilities.ts`，产品与壳经 `../../capabilities/` 门面取用，不直接 import 本目录。

三条边界（架构师 2026-12-16 定）：

- 框架自己管团队、角色、技能、会话与进程；这里只把它接成「观潮按契约调用」的提供方。
- 只搬原桌面宿主层里属于 DSH/团队的那批模块；
  **消息通道投递语义**与 **Electron 宿主接线**不搬：前者归通道那条线，后者留在 `platform/desktop`。
- 目录按能力命名；文件与符号里的旧名（`bypass…`）另开一批改，不和搬家混在一笔。

搬入时同笔要做：两侧 import、`scripts/release/dsh-packaging.test.mjs` 的 import、
`scripts/file-size-baseline.json` 里跟着路径走的条目。
