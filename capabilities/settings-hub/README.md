# settings-hub（设置中心）

能力层里的**设置抽屉通用能力**——与 `capabilities/data-sources/` 同一种形态：不是十二能力包（无 manifest、无 lead、
不占十二格、扫描显式排除），没有运行时入口，只给渲染层用。用户 2026-12-19 定：
「设置抽屉不应该在产品里面，应该就在能力层」「这应该是个能力层里面的一个类似数据源一样的通用能力」。

## 管什么 / 不管什么

- **管**：设置抽屉的外壳与组合——
  - 抽屉本体与左栏导航/分组、pane 容器、保存栏、脏检查与丢弃确认（与业务无关的 `Drawer` / `SettingsRow` /
    `SettingsSection` 等基础件仍在 `platform/ui/components/*`，这里只用它们）；
  - **通用设置区**：转载 `@capabilities/data-sources/ui` 的站点级数据源配置（来源树/站点详情/凭据/启用/连接测试/
    健康/同步运行记录）与运行日志；
  - **模块设置区**：按能力名列出各能力 `manifest.settings` 声明的设置面（单一直接显示、多个为模块内子导航），
    经生成的渲染层装载表按 `settings[].component` 懒加载，组件只从 `@capabilities/<name>/ui` 取。
- **不管**：任何一只能力自己的设置内容（源项配置、内容处理/AI 设置、日历提醒、日报设置……都在各包 `settings/`）；
  站点级数据源的数据与页面（在 `data-sources/`）；平台设置（模型服务、通道、通知推送、外观、时区、语言、代理）；
  产品级分析设置（AI 分析开关留产品分析时间线的 `MarketAnalysisSettingsDialog`）。不 import 产品/壳，不出现产品 id。

## 入口

| 入口 | 状态 | 说明 |
|---|---|---|
| `@capabilities/settings-hub/ui`（仅渲染层） | 已建骨架（P0 取消，先落骨架；旧产品抽屉暂留，S10 切入口/删旧） | 抽屉壳、分组/导航、保存栏/脏检查、通用设置区（`data-sources/ui`）、模块发现与装载 |

无运行时 `index.ts`：没有主进程代码。跨根只走 `@capabilities/settings-hub/ui`。

## 发现与装载

- 壳读生成的能力注册表 `capabilityRegistry[].declaration.settings`：有哪些模块、每个模块有哪些设置面、标题与绑定源项；
  模块名取 `manifest.name`（两语），设置面标题取 `settings[].title`。
- 组件经**生成的渲染层装载表** `capabilities/generated/capabilitySettingsLoaders.ts` 懒加载，表项按
  `settings[].component`（`./settings/...` 包内路径）指向 `@capabilities/<name>/ui` 的同名导出；缺导出由 tsc 兜住。
- 顺序与看板/名册的能力顺序同源，不硬编码能力表；能力新开一套目录并在 manifest 声明 `settings` 即自动出现在模块组。

## 落层与理由

- 抽屉基础件（`Drawer`、`SettingsRow`、`SettingsSection`、`IconButton`、`Switch`）在 `platform/ui/components/*`：
  与业务无关，平台通用。
- **设置抽屉壳**放这里（能力层），不放平台、不放单只能力包、不放产品：平台不认识能力的 `settings` 声明与模块目录；
  单只能力不能托管其余所有能力的设置；产品按用户口径不再持有设置抽屉。各能力自己的设置内容住各自 `settings/`。
- 方向合法：settings-hub → `@capabilities/data-sources/ui`、`@capabilities/<name>/ui` 是能力层内经公开入口；
  **不得 import 产品/壳**（G2/G5），各能力 `settings/` 组件不得 import settings-hub（不造环）。

## 守卫与现状

- 适用：G2/G5（`capabilities/**` 全扫，不 import 产品/壳、不出现产品 id）、G3（跨根只经 `ui/index.ts`）、
  G12/主进程构建拦截（主进程不得 import 能力 `ui/`）、G15′（`ui/index.ts` 闭包无 `node:*`、不引自己的 `index.ts`）。
- 现状：**骨架已建**（`ui/SettingsHubDrawer.tsx`、`ui/settingsHubDiscovery.ts`、
  `ui/settingsHubText.ts`、`ui/settingsHubTypes.ts`、`ui/settingsHub.css`）；`ui/index.ts` 是唯一渲染层入口。
  模块发现读 `capabilityRegistry[].declaration.settings`，装载读 `capabilitySettingsLoaders`（由
  `pnpm generate:capabilities` 生成）。通用设置区直接渲染 `@capabilities/data-sources/ui` 的
  `SourcesSettingsPanel`（`pane="sources"`）与 `SyncRunSection`，未传入 `commonSettings` 时显示平台
  `StateView` disabled 态。各能力 `settings/` 组件接收 `onState` 上报脏/保存状态，壳据此渲染保存栏并在
  关闭/切换前确认丢弃。本轮不删不切产品旧抽屉与 7 屏，等 S1–S8 迁完由 S10 收口。
