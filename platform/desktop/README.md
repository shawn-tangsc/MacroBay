# platform/desktop

Electron 宿主层：主进程、preload 桥、窗口、菜单、托盘，以及 IPC 的装配点。宿主只做接线，不做业务策略。

## 目录一览

| 目录/文件 | 定义 |
| --- | --- |
| `main/` | 主进程启动（`app.ts`）与装配：`boot/`、`lifecycle/`、`composition/`、各域 IPC handler（`ipc/`）、`window/`、`mcp/`、`externalApps/`、`workspace/`（工作区宿主接线），以及模型网关/兼容接线（`agentModelGateway/`、`agentModelCompatibility/`） |
| `preload/` | `contextBridge` 暴露的 `window.platform` 与命名空间（`namespaces/`） |
| `ipc/` | 主/渲染进程共用的 IPC 契约：通道名常量与产品 IPC 注册/分发（`productIpcRegistry`） |
| `window/` | 主窗创建、首帧、渲染进程生命周期/日志/诊断与窗口尺寸 |
| `menu/`、`tray/` | 应用菜单与托盘（各一处定义） |
| `packaging/` | 打包侧宿主辅助（构建信息等，被发布脚本读取） |
| `appIdentity.ts` | 应用身份常量（bundle id 等），必须与打包配置一致 |

`main/` 下级的职责索引见 `docs-private/02-architecture/directory-structure/子目录/platform/desktop.md`。

## 不管什么

- **不管业务语义**：产品能力经生成的注册表注入，`main` 里不出现 `from 'products/...'`。
- **不管 AI 运行时**：模型调用、智能体、框架适配在 `platform/ai`；这里只装配。
- **不管存储实现**：SQLite 打开、迁移、仓储在 `platform/storage` 与各产品；这里只决定路径与生命周期。
- **不管调度逻辑**：定时、去重、保留期在 `platform/jobs`；这里只在启动时注册、退出时停止。
- **不管出网**：一律经 `platform/network` 注入的 `platformFetch`。
- **不管界面长什么样**：渲染层在 `apps/desktop-shell` 与产品模块；这里只给 `BrowserWindow` 和桥。

## 该下沉到哪：三条判断

1. **它是「Electron 的能力」还是「某个能力的策略」？** 窗口、菜单、托盘、单实例锁、协议注册属于前者；重试次数、保留天数、默认模型属于后者，归 `platform/<area>`。
2. **它需要 `app`/`BrowserWindow`/`ipcMain` 才能工作吗？** 需要——留在这里，但把纯逻辑抽成不依赖 Electron 的函数，由这里调用（`productBootstrap.ts`、`bootFailurePage.ts` 是样板）。
3. **它会不会被第二个宿主复用？** 会（将来的本地服务、CLI、测试夹具），那它不该依赖 `ipcMain` 的存在。

## 别人该怎么用它

1. **新增 IPC 同时改三处**：`ipc/channels.ts` 的常量、`main` 的注册、`preload` 的暴露；少一处就是「注册了但界面调不到」或「界面能调但没人处理」。
2. **`app.ts`、`preload/index.ts`、`ipc/channels.ts` 是受保护接缝**：改动要保留现有 Agent 接线、对比改动前后的 IPC 面，并让回归守卫（`appIpcSurface.test.ts`）跟上。
3. **`app.ts` 有体积基线（只减不增）**：加逻辑前先问能不能抽出去。
4. **产品运行时入口通过生成的 `productRuntimeEntries.ts` 加载**（模块加载期 side-effect：agent hall 端口、平台 AR 装配入口），不在 `main` 里逐个产品 import。
5. **启动失败要留具名日志并给出可见失败页**，不许静默返回让窗口停在白屏。

**用错了会怎样**：把产品策略写进 `main`，第一后果是 `app.ts` 只增不减、最终没人敢动启动路径；第二后果是换一个宿主就得重写这些策略；第三后果最隐蔽——策略藏在装配里，测试只能连整个 Electron 一起启动才测得到，于是通常没有测试。
