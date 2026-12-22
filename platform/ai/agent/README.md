# platform/ai/agent/

平台通用 agent 角色 + 已引入的 agent 框架适配。**不是第二个运行时。**

## 分工

（架构师 2026-12-16 定；2026-12-17 按 S0–S4 落地更新。）

- `capabilities/`：**框架无关能力门面**。产品与壳只准从这里取能力，不直接 import `frameworks/*`；
  今天门面内部委托当前提供方（`frameworks/dsh`），正式契约等第二份实现逼形状。
  能力声明类型在 `capabilities/capabilities.ts`。
- `frameworks/<framework>/`：每个被引入的 agent 框架各占一处，只做「按统一契约调用它」的适配；
  框架自己的团队、角色、技能、会话由框架管。`frameworks/dsh/dshCapabilities.ts` 声明 DSH 的能力，
  `frameworks/stub/` 是只用于可切换性验证的假提供方。
- `frameworks/index.ts`：提供方注册表与唯一选帧点（默认 `dsh`；显式未知 id 抛具名错误，不回落）。
- `roles/`：平台通用的固定角色——名字、人设、instructions 的唯一来源。
- `contracts/`：与产品/已接入框架共用的契约（工具调用结果、聊天上下文、权限档、模型标记、观测导出设置等纯类型）；
  其余角色/框架接入契约出现第二份实现时再补。

## 不放什么

- 旧本地 agent 运行时已退役；会话、存储、工具、审批、通道桥由 `platform/channels` 与 DSH 适配层各自负责，本目录不搬它们。
- 界面与产品身份、产品文案、产品领域规则（产品侧通过 `@platform/ai/agent/...` 引用这里的角色，不复制一份）。

## 换框架

「框架提供方可替换」的边界、门面切法与分期见
`docs-private/02-architecture/agent-framework-provider-boundary.md`。
要点：产品与壳只准经 `capabilities/` 取能力，不准直接 import `frameworks/*`；
`frameworkImportBoundary.test.ts` 守住这条线（`capabilities/` 是唯一允许内部委托的目录）。
产品侧直引已清零；共享层剩余条目都是装配点或独立窗口批的删除对象。
正式契约仍等第二份实现逼形状。
