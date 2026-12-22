[English](./architecture.md) | [中文](./architecture.zh-CN.md)

# 架构

MacroBay 是一个本地优先的 Electron 应用，由通用平台、可拆卸的产品壳和共享能力层组成。本文面向
使用者和贡献者，解释需要理解的边界，不是内部实现手册。

![MacroBay 架构图](./assets/macrobay-architecture-2026-12-22.png)

交互版（缩放/平移、深浅色主题）：[macrobay-architecture-2026-12-22.html](./assets/macrobay-architecture-2026-12-22.html)；
静态矢量图：[macrobay-architecture-2026-12-22.svg](./assets/macrobay-architecture-2026-12-22.svg)。
2026-10-22 的旧图（`docs-private/02-architecture/assets/macrobay-architecture.html` / `.drawio`）仅作历史，
描述的是拆分前的结构。

## 三层加壳

```mermaid
flowchart TB
  subgraph Shell["apps/desktop-shell · 通用壳"]
    Main["Electron 主进程"]
    Preload["preload 桥"]
    Renderer["React 工作区壳"]
  end

  subgraph Product["products/crypto · 产品壳"]
    Manifest["product.manifest.ts<br/>id: crypto · notificationNamespace: market-intelligence"]
    Contracts["contracts/ · catalogs/"]
    Desktop["desktop/ 页面组合与展示"]
  end

  subgraph Capabilities["capabilities/<name> · 能力层"]
    Packs["12 个能力包<br/>briefing · derivatives · event-watch · funds-ledger · intelligence<br/>macro-research · market-open · market-watch · retrospect<br/>sentiment · trading-desk · we-media"]
    Common["data-sources · settings-hub · shared-contracts<br/>shared-skills · generated"]
  end

  subgraph Platform["platform · 通用层"]
    Providers["模型供应商"]
    AIRun["ai · analysis-run · agent-hall"]
    Jobs["jobs"]
    Notifications["notifications"]
    Storage["存储 · 密钥"]
    Network["代理网络"]
  end

  Renderer --> Preload --> Main
  Main --> Platform
  Shell -->|"生成注册表"| Product
  Product -->|"启用能力<br/>@capabilities/<name>/ui、index"| Capabilities
  Capabilities -->|"平台 API"| Platform
  Platform -.->|"只读生成注册表 + 注入端口"| Capabilities
```

- **依赖方向只有一条：**`products/* → capabilities/* → platform/*`。平台不 import 能力或产品实现；
  能力不 import 产品。
- **产品只是壳：**只声明启用了哪些能力、组合页面与路由、持有产品级文案与契约；领域行为都在能力层。
- **能力不感知产品：**不写死产品 id、产品名、产品路由，不拿 `productId` 做业务判断；跨能力只走
  `index.ts` / `ui/index.ts` / `browser.ts` 公开入口，跨能力取数走 `readPorts`。
- **平台只消费生成注册表和注入端口：**不 import 能力或产品实现（`capabilities/generated/` 与
  `products/generated/` 是允许的构建期聚合点）。

### `apps/desktop-shell`

桌面宿主。负责 Electron 主进程、preload 桥、React 工作区 shell、窗口生命周期，以及通用的设置、
智能体、助手页面。它通过生成的产品注册表加载产品，不知道产品专属的数据源和业务规则。

窗口外观属于 shell，且按平台分叉：Windows 上应用自绘标题栏（应用图标、应用菜单、搜索/布局、
窗口按钮），macOS 保留带红绿灯的原生标题栏。两个平台共用同一份应用菜单定义，所以新增、删除或
实现一个菜单项都只改一处。

### `products/crypto`

内置产品壳（`productId: crypto`，显示名 数字货币 / Crypto）。产品目录只留：

- `product.manifest.ts`：产品 id、显示名、版本、描述、启用的能力、壳贡献、服务路由、默认产品
  智能体，以及（需要时）通知命名空间；
- `contracts/`：IPC 方法名、路由形状、默认智能体身份；
- `catalogs/`：产品级声明目录（角色、通知审批/事件键、分析目录）；
- `desktop/`：页面组合、挂载位、产品主题文案、薄传输客户端。

产品里不再有采集器、存储、流水线、作业、分析编排或领域 UI——这些都在能力层。见
[平台与产品](./platform-and-products.zh-CN.md)。

### `capabilities/<name>`

能力层持有跨产品复用的领域行为：源项、采集、存储、分析、卡片/详情、设置界面、智能体、技能与作业。
现有 12 个能力包（每个都有 `capability.manifest.ts`）和公共件：

- `capabilities/data-sources`：站点级数据源底座（`kind: 'common'` manifest）；
- `capabilities/settings-hub`：设置抽屉壳（仅渲染层）；
- `capabilities/shared-contracts`：跨能力共享的纯契约；
- `capabilities/shared-skills`：跨能力共享技能；
- `capabilities/generated`：构建期生成注册表。

构建期扫描能力 manifest，写出 `capabilities/generated/*`：能力注册表、运行时装配、读口、作业、
工具、角色、分析钩子/投影、设置装载表、工作记录 actor、窗口装载表与源注册表。生成物是构建产物，
不要手改。

### `platform`

任何产品都可以使用的通用能力：

- 模型供应商与协议处理；
- 助手和智能体运行时（含分析运行器与十二生肖殿）；
- 工具、MCP server 和 Skills；
- 任务与调度（`job_runs` 按 `capability_id` 归属能力，`product_id` 只是历史兼容列）；
- 本地存储与 repository；
- 设置、密钥、通知（含产品通知命名空间映射）与消息总线；
- 支持代理的 HTTP / WebSocket 适配器。

`platform` 不得 import `products` 或能力实现。这条规则保证删除一个产品或能力后 shell 仍然可用。

## 产品与能力注册

shell 和平台读取生成注册表，而不是直接 import 实现：

```bash
pnpm generate:products
pnpm generate:capabilities
```

生成器扫描 `products/*/product.manifest.ts` 与 `capabilities/*/capability.manifest.ts`。输出在
`products/generated/*` 与 `capabilities/generated/*`，是构建产物；`pnpm dev`、`pnpm test`、
`pnpm typecheck`、`pnpm build` 都会自动执行生成器。

产品可以贡献：

- 菜单项、工作区页面、首页动作、窗口入口、渲染层启动模块；
- IPC 路由（`serviceRoutes`）；
- 启用的能力 id（`capabilities`）；
- 默认的产品级智能体身份；
- 产品文案与主题资源。

能力通过自己的 manifest 提供源项、设置界面、卡片/抽屉、入口/工具、通知、作业、分析钩子、设置与
运行时配置。删除产品就删除它的壳贡献；通用壳与能力层必须仍然可用。

通知事件 id、审批表、producer claims 与通知文案键是已保存数据，沿用签署时的命名空间。改名后的产品
在 `product.manifest.ts` 里用 `notificationNamespace` 显式保留旧命名空间（例如
`market-intelligence`），而产品身份、数据目录、路由与产品数据库 id 使用新 `productId`（`crypto`）。
平台把命名空间映射到产品；旧签署表与旧通知不重签、不迁移。

## 进程边界

```text
渲染层  ── preload ──  主进程  ──  本地文件 / SQLite / 出站网络
```

- 渲染层拿不到原始供应商凭据。
- 数据库访问和出站请求在主进程或平台服务中完成。
- preload 只暴露窄而明确的类型化 API。新增特权能力应先有平台契约，而不是在渲染层直接 fetch。

## 本地优先数据

应用状态保存在 Electron 的 `userData` 目录：

```text
MacroBay/
  platform/        设置、模型供应商、智能体/助手数据库
  logs/            本地日志
  products/crypto/ 产品自己的数据
```

供应商凭据保存在平台密钥库中，底层是 Electron `safeStorage`。渲染层只看到掩码预览和就绪状态。
产品改名时，由产品在启动时登记旧 id（`market-intelligence` → `crypto`），平台据此通过产品身份别名
迁移让旧数据继续可用：旧数据目录复制到 `crypto`（旧目录保留不删），平台库按产品存的行经迁移
`0057_product_identity_aliases` 更新，不丢旧数据。

## 时间与证据

市场查询带明确的 `asOf` 边界。历史读取不得混入该边界之后创建的记录。看板、分析智能体和
来源追溯使用同一批证据记录，因此面板上的数字可以追回到产生它的记录。

## 当前限制

- 渠道集成已包含 Telegram、Slack、Discord、QQ、飞书的收发适配器，可以同时启用多条；微信尚未接入。
- 安装包随版本发布：macOS 提供 arm64 与 Intel 两个 `.dmg`，Windows 提供 x64 安装器；均未签名、未
  公证，也没有自动更新通道。Linux 尚未配置打包。
- macOS 是主要开发和构建平台；Windows 安装器已提供但尚未做运行态真机验收，Linux 仍按实验性支持对待。

参见[状态与限制](../reference/status-and-limitations.zh-CN.md)。

## 下一步

- [平台与产品](./platform-and-products.zh-CN.md)
- [隐私与安全](./privacy-and-security.zh-CN.md)
- [开发环境](../development/setup.zh-CN.md)
