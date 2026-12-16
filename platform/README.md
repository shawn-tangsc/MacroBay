# 平台层（platform）

`platform` 放通用层：与任何具体产品无关、删掉产品仍然成立的桌面应用基础设施。

这里不许依赖产品模块：本目录下任何文件都不得 import `products/*`，也不得出现只有某个产品才知道的业务概念。产品通过 `products/generated` 下的生成表登记自己（清单、agent 种子、服务、壳注册表）。

## 分区

| 分区 | 内容 |
| --- | --- |
| `desktop` | Electron 宿主：主进程启动、preload 桥、带类型的 IPC、窗口、原生菜单、托盘、装配接线。 |
| `ui` | 与产品无关的设计系统与可复用 UI 基础组件。 |
| `settings` | 通用设置 schema 与持久化适配器。 |
| `storage` | 数据库访问、缓存治理、迁移、隔离、仓储与文件持久化基础件。 |
| `jobs` | 后台任务框架：运行时、handler 注册、传输、归档、契约。 |
| `secrets` | 密钥库、加密存储与频道凭据存储。 |
| `message-bus` | 跨模块消息总线：契约、运行时、存储、IPC 桥、模块边界守卫。 |
| `network` | 遵守代理设置的外网 HTTP 与 WebSocket 适配器。 |
| `notifications` | 通知契约、运行时、存储、桌面展示面、IPC。 |
| `product-registry` | 产品发现、清单类型、注册表生成、边界守卫、预留路由、壳图标 id。 |
| `workspace` | 工作区契约与策略、面板/页面注册表、运行时、持久化。 |
| `files` | 附件处理与导出基础件。 |
| `home` | 首页（生肖殿）的静态快照契约与校验器——不含页面与数据。 |
| `i18n` | 通用国际化机制。 |
| `observability` | 结构化应用日志：单一写入器、写入器内轮转、写入前脱敏。 |
| `time` | 服务端决策用的时区读取：配置时区下的分钟数。 |
| `ai` | 模型供应商、一次模型调用编排、配置里模型引用的解析校验、模型兼容、联网搜索、产品工具注册表、agent 框架提供方（当前 DSH）。 |
| `channels` | 消息通道：渠道适配器、入站/出站、投递与审计。 |
| `contracts` | 通用平台契约类型（查询结果、结构化文本）。 |
| `mcp` | MCP 服务端机制（只读、回环）。 |
| `updates` | 应用更新检查：契约、IPC、运行时。 |

上表每个分区下面都有代码。`files` 与 `observability` 早先曾是占位声明，现在已实现；如果某个目录又只剩占位，这张表必须如实写明，而不能把它当一个分区来列。

新增一个一级分区时，必须在创建目录的同一笔提交里更新本文件。新目录没在这里登记，这张表从落地那一刻起就是错的。

## 目录说明

- `desktop/main`：Electron 主进程启动与按能力拆分的 IPC handler 模块。
- `desktop/main/composition`：主进程装配接线（含 AI/agent 装配点）；框架实现留在 `ai/agent/frameworks/`。
- `desktop/preload`：安全 preload 桥。
- `desktop/ipc`：带类型的 IPC 通道、产品 IPC 注册表、任务 IPC 信封。
- `desktop/window`：窗口创建与生命周期。
- `desktop/menu`：原生菜单构建。
- `desktop/tray`：托盘集成。
- `ui/components`：与产品无关的 UI 基础组件（`loading` 是统一的等待态标准）。
- `ui/theme`：共享主题设置。
- `ui/icons`、`ui/images`、`ui/markdown`、`ui/time`、`ui/window`、`ui/shell`：共享的渲染层基础件。
- `settings/schema`：设置 schema。
- `settings/store`：设置持久化适配器。
- `storage/cache-governance`：缓存归属规则与边界守卫。
- `storage/platformDatabase`：平台共享数据库工厂、迁移与迁移运行器。
- `jobs/runtime`：任务运行器与调度器。
- `jobs/registry`：任务 handler 注册。
- `jobs/contracts`：任务与运行契约。
- `jobs/transport`：任务传输。
- `jobs/archive`：运行归档与保留。
- `secrets/channels`：频道凭据存储。
- `message-bus/boundary`：跨模块边界守卫。
- `network`：`platformFetch` 与 `platformWebSocket`——唯一允许的出网传输。
- `workspace/registry`：工作区面板与页面注册。
- `files/attachments`：文本文件预览读取器及其大小上限。
- `observability/logging`：单一应用日志写入器（轮转与脱敏都在里面）。
- `time`：服务端决策时区运算的**唯一**位置（一天边界、一天中的分钟数）。
- `ui/time`：只管显示格式化。它把时刻变成读者看到的样子，不决定「一天」是什么。
- `desktop/main/shellTimeZone`：读取设置里的时区并传下去，自己不做任何运算。
  如果第二个地方开始算一天边界或分钟数，那就是回归：这里三个模块是分工互补，不是三套可选实现。
- `workspace/runtime`、`workspace/persistence`：工作区运行时及其存储。
- `ai/providers`：模型供应商适配器与供应商存储。
- `ai/invocation`：模型调用编排与结构化输出解析。
- `ai/model-defaults`：配置里模型引用的解析校验（不再有平台默认模型）。
- `ai/model-compatibility`：模型兼容判断与供应商运行时检查类型。
- `ai/product-tools`：产品工具注册表与装配契约。
- `ai/conversation-lane`：同一会话的 FIFO 串行。
- `ai/web-search`：搜索供应商与路由。
- `ai/agent/roles`：平台通用固定角色（小道童、祖师爷）及其技能。
- `ai/agent/frameworks/<id>`：每个 agent 框架提供方一个目录（当前是 `dsh`）。
- `ai/agent/capabilities`：框架无关能力门面（产品与壳唯一允许的 import 面）。
- `ai/agent/contracts`：正式跨框架契约——在第二个真框架接入前只有 README。
- `channels/<provider>`：每个渠道适配器一个目录（`discord`、`lark`、`qq`、`slack`、`telegram`、`wechat`）。

## 路由与导航

这里没有 `platform/routing` 层，也不该有第二个。路由、导航与工作区页面注册归下面这些地方：

- `product-registry/reservedRoutes.ts`：平台预留的路由 id。
- `product-registry/generate.ts` 与 `validate.ts`：产品注册表的发现与生成。
- `product-registry/shellIconIds.ts`：壳接受的图标 id。
- `workspace/registry`：产品如何注册工作区面板与页面。
- `apps/desktop-shell/src/renderer/src/shell/navigation/builtInNavEntries.ts`：内置侧栏入口。
- `apps/desktop-shell/src/renderer/src/shell/navigation/mergeShellNavigation.ts`：合并内置与产品贡献的导航。

## 依赖规则

```text
platform -> packages only
products -> platform + packages
apps/desktop-shell -> platform + product manifests
```
