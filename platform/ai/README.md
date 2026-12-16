# platform/ai/

## 定义

模型与智能体能力的平台层。目录边界比名字重要——多数「该放哪儿」的争论都出在这里。

## 目录一览

| 目录 | 定义 |
| --- | --- |
| `agent/` | 平台通用角色（小道童、祖师爷及 skill）、框架无关能力门面（`capabilities/`）、agent 框架提供方（`frameworks/<id>/`，当前 DSH）、统一契约占位（`contracts/`，只有 README）、框架 import 守卫与基线 |
| `api/` | 预留的 Python 服务端占位（`server.py` + 空 `routes/`）；仓库里没有本地 HTTP API 服务 |
| `conversation-lane/` | 同一会话的工作串行（车道）：以会话键为车道、一次完整工作为占用单位做 FIFO 互斥，避免同一 DSH 会话里两件工作的问答交错；跨会话互不阻塞。纯内存态，不调度、不持久化、不含业务语义 |
| `invocation/` | 一次模型调用的编排：选模型、组请求、解析结构化输出、请求预算 |
| `model-compatibility/` | 模型兼容判断与供应商运行时检查类型 |
| `model-defaults/` | 默认模型（对话 / 快速 / 翻译 / 嵌入）的唯一解析入口：把设置里的 `providerId:modelId` 解析成「现在真的能用来发请求」的模型（校验供应商启用/就绪、模型存在、兼容判据，失败给具名原因）；智能体实际使用模型 = 显式绑定优先，否则取默认智能体模型；不可用返回空，不静默换模型 |
| `product-tools/` | 产品工具注册表与装配契约：注册、校验 schema/哈希/运行时名称 |
| `providers/` | 模型供应商：预设、协议适配、模型目录与能力、连接检查、图像端点、配置落库 |
| `web-search/` | 联网搜索与抓网页：供应商抽象（driver）、URL 安全、黑名单、截断、给助手的 `web_search` / `web_fetch` 工具 |

`agent/` 的下级说明在 `docs-private/02-architecture/directory-structure/子目录/platform/ai/`（`agent.md` 等 9 份，索引 `ai/README.md`）。

## 能放 / 不能放

| 能放 | 不能放 |
| --- | --- |
| 模型供应商适配与预设、一次调用编排、默认模型解析、会话串行、兼容判断、联网搜索、产品工具注册表 | 具体产品的提示词、角色、技能、工具（在 `products/<product-id>`） |
| 平台通用角色（小道童、祖师爷及 skill）与框架提供方（每个框架一个目录） | 产品身份、界面文案、领域规则 |
| 框架无关能力门面（产品与壳只经它取用） | 旧本地 agent / 侧边助手运行时（已退役删除） |

## 使用规则

| 场景 | 怎么做 |
| --- | --- |
| 调模型 | 走 `invocation` 或产品自己的客户端；出网必须是注入的 `platformFetch`，不许自己 `new` HTTP 客户端绕过代理 |
| 让产品能力对智能体可见 | 注册产品工具；产品工具经生成注册表注入，平台里不出现 `from 'products/...'` |
| 新供应商 | 改 `providers/providerPresets.ts` 这一处；协议适配在 `providers/` 内；UI 不显示协议与端点 |
| 新 agent 框架 | 在 `agent/frameworks/<id>/` 各占一处，经 `agent/capabilities/` 门面暴露；产品与壳不得直引 `frameworks/*` |
| 判断要不要放这里 | 问一句：删掉那个产品之后，它还成立吗？不成立就属于产品侧 |

## 边界与现状

- `agent/` 的入口与产品调用边界见 `platform/ai/agent/README.md` 与 `docs-private/02-architecture/agent-framework-provider-boundary.md`；DSH 提供方细节见 `agent/frameworks/dsh/README.md`。
- 产品与壳对 `agent/frameworks/*` 的直引已清零；守卫基线里还剩 40 条装配点直引，按设计保留。
- `agent/contracts/` 的正式 `frameworkProvider` 契约等第二个真框架接入时再写，现在只有 README。
- 旧本地 agent / 侧边助手运行时目录（`agent-platform/`、`assistant-platform/`、`chat/`、`session-context/`）已删除；`channels/` 已搬到 `platform/channels/`。
- `api/` 仍是预留占位，不动。
- `agent/frameworks/dsh/` 里少量历史 `bypass` 身份串（旧用户数据目录名、MCP 工具身份串）属迁移兼容，保留。

## 与架构文档的关系

导出面、调用链、IPC 形态归 `docs-private/02-architecture/` 与各平台子目录的设计文档；本文件只回答「该不该用、用错了会怎样」。两者冲突时以架构文档为准，发现冲突记一行给架构师。
