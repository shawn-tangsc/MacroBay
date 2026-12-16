# platform/ai/agent/contracts/

角色与「已引入的 agent 框架」之间那层契约。

当前放的是已接入 agent 框架与产品共用的单轮工具调用结果类型（`toolInvocation.ts`）、
聊天消息上展示用上下文卡片的契约（`chatContext.ts`）、观测导出设置契约
（`agentObservabilitySettings.ts`）、权限档闭集（`agentPermissionMode.ts`）、
模型 id 标记（`agentType.ts`）与实体/管理配置契约（`agentEntity.ts`）。
角色与框架接入契约仍由第二份实现逼出来，不先造接口形状；出现第二个框架适配器时，
那里放的是「一个框架要提供什么」（建号、挂技能、发消息、读会话）与观潮侧承诺的语义，
而不是某一个框架的 API。

放进这里的东西必须是纯类型与纯函数：不读文件、不发请求、不 import 任何框架或产品代码。
