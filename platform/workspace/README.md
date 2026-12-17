# platform/workspace

通用工作区：页面与面板的注册表、导航请求、布局持久化与标签/面板运行时。全部是不依赖 Electron 的纯状态与策略，Electron 宿主接线在 `platform/desktop/main/workspace/`。

## 目录一览

| 目录/文件 | 定义 |
| --- | --- |
| `contracts.ts` | 工作区注册、页面/面板模式、宿主与快照等契约类型 |
| `policies.ts` | 注册与尺寸/绑定上限等共享策略 |
| `registry/` | 页面注册表、面板注册表、内置页与首页声明（`home` 是内置首页的注册点） |
| `navigation/` | 导航请求的形状与归一（打开页面/标签、聚焦等） |
| `persistence/` | 布局文档、布局存储、旧版布局升级与体积预算 |
| `runtime/` | 标签页与面板状态机、命令队列、布局投影、跨窗口转移协调 |

## 能放 / 不能放

| 能放 | 不能放 |
| --- | --- |
| 页面/面板注册与校验、布局文档与持久化、标签页/面板状态机、导航请求 | 产品页面定义与产品注册（在产品侧 manifest/注册表）、产品身份与文案、Electron 窗口/IPC 宿主接线、界面组件 |

## 使用规则

- `home` 与 `settings` 内置页由 `registry/builtInWorkspacePages.ts` 声明，页面正文在壳层 `apps/desktop-shell`；本目录只声明注册，不持有页面组件。
- 产品页通过生成的注册表注入（`pageId`/`menuKey`/`title` 由产品 manifest 给出），本目录不 import 产品代码。
- 需要 `BrowserWindow`、`ipcMain` 或窗口生命周期的逻辑放 `platform/desktop/main/workspace/`；本目录只接收纯数据并返回新状态。
- 面板注册表在 `seal()` 后不可变；布局读写一律经 `persistence/` 的文档入口，不直接拼页面状态。
