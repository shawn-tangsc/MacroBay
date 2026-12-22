# settings-hub（设置中心抽屉壳）

能力层里的**设置抽屉通用能力**——与 `capabilities/data-sources/` 同一种形态：不是十二能力包（无 manifest、无 lead、
不占十二格、构建期扫描显式排除），没有运行时 `index.ts`，只给渲染层用，唯一公开入口是
`@capabilities/settings-hub/ui`。用户 2026-12-19 定：「设置抽屉不应该在产品里面，应该就在能力层」
「这应该是个能力层里面的一个类似数据源一样的通用能力」；随后明确新抽屉骨架**不要设计参与、不画原型**，
先把各能力的设置放进来。

## 管什么 / 不管什么

- **管**：设置抽屉的外壳与组合。
  - 抽屉本体（平台 `Drawer`）、左栏导航/分组（通用设置 + 模块设置）、pane 容器、底栏保存与脏检查、
    关闭/切换前的丢弃确认（平台 `Confirm`），以及加载态（平台 `LoadingState`）与空/错/未接线态（平台 `StateView`）。
  - **通用设置区**：转载 `@capabilities/data-sources/ui` 的站点级数据源配置
    （`SourcesSettingsPanel`，`pane="sources"`：来源树、站点详情、凭据、启用、连接测试、健康）与运行日志
    （`SyncRunSection`）。
  - **模块设置区**：按能力名列出各能力 `capability.manifest.ts` 的 `settings` 声明；一个模块只有一个设置面时直接显示，
    多个时在模块内出子导航；组件经生成的渲染层装载表按 `settings[].component` 懒加载，只从
    `@capabilities/<name>/ui` 取。
- **不管**：任何一只能力自己的设置内容（源项配置、内容处理/AI 设置、日历提醒、日报设置……都在各包顶层
  `settings/`）；站点级数据源的数据、服务与站点页面（在 `data-sources/`）；平台设置（模型服务、通道、
  通知推送、外观、时区、语言、代理）；产品级分析设置（AI 分析开关留产品分析时间线的
  `MarketAnalysisSettingsDialog`）。不 import 产品/壳，不出现产品 id。

## 公开入口

| 入口 | 说明 |
|---|---|
| `@capabilities/settings-hub/ui`（仅渲染层） | 唯一公开面：抽屉壳、模块发现、设置中心导航 helper、家具文案与状态类型 |

没有运行时 `index.ts`：本目录没有主进程代码。跨根只走 `ui/index.ts`；直接深引包内文件按 G3 深引处理。

## 目录与关键文件

```text
capabilities/settings-hub/
└── ui/
    ├── index.ts                  # 唯一渲染层入口（只转出，不写实现）
    ├── SettingsHubDrawer.tsx     # 抽屉壳：导航/分组/pane/保存栏/脏检查/丢弃确认/装载
    ├── settingsHubDiscovery.ts   # 从生成注册表与装载表发现模块/设置面，解析入口 id
    ├── settingsHubNavigation.ts  # 宿主注册与打开请求：openSettingsHub / registerSettingsHubHost
    ├── settingsHubText.ts        # 设置中心自己的家具文案（zh-CN / en-US，settingsHub.*）
    ├── settingsHubTypes.ts       # 与能力 settings/ 组件的 onState / focusTarget 契约
    ├── settingsHub.css           # 抽屉壳与模块导航/保存栏样式
    └── *_test.ts(x)              # settingsHubDiscovery.test.ts、settingsHubNavigation.test.ts、SettingsHubDrawer.test.tsx
```

### `ui/index.ts`

唯一渲染层入口：转出 `SettingsHubDrawer`（及 `SettingsHubDrawerProps`、
`SettingsHubCommonSettingsProps`）、`settingsHubDiscovery` 的发现/入口函数与类型、`resolveSettingsHubText` /
`SettingsHubTextKey`、`settingsHubNavigation` 的 `openSettingsHub` / `registerSettingsHubHost` 与请求类型，以及
`SettingsHubPaneState` / `SettingsHubSettingComponentProps`。不做注册、不写组件。

### `ui/SettingsHubDrawer.tsx`

- Props：
  - `open` / `onClose`；
  - `initialEntry?: SettingsHubEntryId`：`'sources'`、`'runLog'` 或 `'module:<capabilityId>'`，缺省 `'sources'`；
  - `initialFocusTarget?: string`：仅在入口指向模块设置面时生效，经 `focusTarget` 只交给该模块的初始设置面；
    普通重渲染不重复给，切到别的设置面后同一抽屉请求内不再恢复，重建抽屉（新请求）才重新生效；
  - `commonSettings?: SettingsHubCommonSettingsProps`：`{ runtime: SourcesUiSiteRuntime, sourcesText, runLogText,
    knownSources?, analysisFailureReasons? }`。`runtime` 是站点级 `SourcesUiSiteRuntime`（S9 收口后不再带
    源项级端口）；`SourcesSettingsPanel` 以 `pane="sources"` 渲染，运行日志用 `SourcesUiProvider` 包
    `SyncRunSection`。未传入时通用设置屏显示 `StateView state="disabled" reasonCode="capability-not-wired"`，
    不画假界面。
- 行为：
  - 左栏按 `settingsHubModules()` 列出通用设置（数据源、运行日志）与模块设置（按注册表能力顺序，模块名取
    `manifest.name` 两语，设置面标题取 `settings[].title`）；
  - 选中模块/设置面时 `settingsHubSettingLoader(capabilityId, settingId)` 懒加载组件；无 loader 或 loader 抛错/返回
    非组件时落 `StateView state="error"` 并提供重试（重新触发 loader），加载中显示 `LoadingState`；
  - 能力设置组件收到 `onState` 回调后，壳据 `SettingsHubPaneState`（`dirty`、`saving?`、`failure?`、`save?`）渲染
    底部保存栏与失败提示；
  - 未保存（`dirty`）时切换入口或关闭抽屉先经 `Confirm` 确认丢弃，确认后才导航/关闭；无脏状态直接动作；
  - 空模块（`settings.length === 0`）显示 `StateView state="empty" reasonCode="not-yet"`，模块不存在显示
    `target-missing`。

### `ui/settingsHubDiscovery.ts`

读生成的两个文件：`@capabilities/generated/capabilityRegistry`（`capabilityRegistry[].declaration.settings`）与
`@capabilities/generated/capabilitySettingsLoaders`。

| 导出 | 作用 |
|---|---|
| `settingsHubModules()` | 过滤出声明了 `settings` 的能力，返回 `{ capabilityId, name, settings }[]`；能力顺序即注册表顺序 |
| `settingsHubModuleEntryId(capabilityId)` | 生成 `module:<capabilityId>` 入口 id |
| `settingsHubSettingLoaderKey(capabilityId, settingId)` | 生成装载表键 `${capabilityId}/${settingId}` |
| `settingsHubSettingLoader(capabilityId, settingId)` | 取该设置面的懒加载器；缺声明返回 `undefined` |
| `settingsHubLabelOf(text, language, fallback)` | 取本地化标题，缺省回退到稳定的 id/声明名（不印空串） |

`SettingsHubRegistryEntry` 只读 `id` 与 `declaration.name/settings`，便于守卫和夹具注入。模块标题缺省时的回退顺序
在函数内实现，调用方不另造一份。

### `ui/settingsHubNavigation.ts`

面向调用方（如各界面入口）打开设置中心的公开 helper：

- `openSettingsHub({ entry, settingId?, focusTarget? }): boolean`：有已注册宿主接手返回 `true`；没有宿主返回 `false`，
  不产生副作用、不抛错；宿主抛错也按 `false` 处理。
- `registerSettingsHubHost(handler)`：宿主挂载时注册、返回注销函数；只保存当前宿主，后注册的替换前者，注销只清
  自己登记的槽位，不复活更早的宿主。
- 不 import 产品/壳/能力实现，不造抽屉、不写事件。

### `ui/settingsHubText.ts`

设置中心家具文案（标题、通用设置、模块设置、数据源、运行日志、保存/保存中、加载中、丢弃确认四句）：
`SettingsHubTextKey` 闭集 + `resolveSettingsHubText(language, key)`，两语在同一个文件内维护；不放任何能力设置句。
`settingsHubText.ts` 不 import 产品文案表。

### `ui/settingsHubTypes.ts`

- `SettingsHubPaneState`：`{ dirty: boolean; saving?: boolean; failure?: string; save?: () => void }`；
- `SettingsHubSettingComponentProps`：`{ onState?: (state: SettingsHubPaneState) => void; onOpenSourceConfig?: (sourceId: string) => void; focusTarget?: string }`。

能力包 `settings/` 组件只需认这个统一回调；不 import settings-hub，避免形成环。

### `ui/settingsHub.css`

抽屉壳的布局与模块导航/保存栏/空态容器样式；视觉基础继续使用平台 token 与组件，不在此重写平台组件。

### 用例

- `ui/settingsHubDiscovery.test.ts`：注册表发现、模块顺序、loader key/缺失、标题回退与入口 id；
- `ui/settingsHubNavigation.test.ts`：无宿主 `false` 且无副作用、有宿主透传并返回接手结果、注销恢复 `false`、只保留当前宿主、宿主抛错不崩；
- `ui/SettingsHubDrawer.test.tsx`：抽屉发现/懒加载/加载与错误态、通用设置区未接线 disabled 态、保存栏与脏状态、
  丢弃确认、模块子导航、`initialFocusTarget` 只透传给目标模块初始设置面且普通重渲染不重复聚焦。

## 落层与理由

- 抽屉基础件（`Drawer`、`SettingsRow`、`SettingsSection`、`IconButton`、`Switch`、`Confirm`、`LoadingState`、
  `StateView`）在 `platform/ui/components/*`：与业务无关，平台通用。
- **设置抽屉壳**放这里（能力层），不放平台、不放单只能力包、不放产品：平台不认识能力的 `settings` 声明与模块目录；
  单只能力不能托管其余所有能力的设置；产品按用户口径不再持有设置抽屉。各能力自己的设置内容住各自 `settings/`。
- 方向合法：settings-hub → `@capabilities/data-sources/ui`（站点级通用设置）、`@capabilities/<name>/ui`
  （各模块设置面）是能力层内经公开入口；**不得 import 产品/壳**（G2/G5），各能力 `settings/` 组件不得 import
  settings-hub（不造环）。

## 守卫与现状

- 适用：G2/G5（`capabilities/**` 全扫，不 import 产品/壳、不出现产品 id）、G3（跨根只经 `ui/index.ts`）、
  G12/主进程构建拦截（主进程不得 import 能力 `ui/`）、G15′（`ui/index.ts` 闭包无 `node:*`、不引自己的 `index.ts`）。
- 现状（2026-12-19）：**骨架已建**，旧产品抽屉与 7 屏暂留、产品挂载入口未切（设置迁移 S1–S8 已把各能力 `settings/`
  落库，S9 把 data-sources 的旧业务分支退出）。
- **到期条件 / 待收口（S10）**：产品 `config-drawer/*`、`DashboardSettingsDrawer` 的抽屉实现与
  `shellContributions.settingsDrawer` 声明删除，产品 `openSourcesSettings` 切到 settings-hub 的 `sources` 入口并只留
  打开/挂载入口；通知推送开关迁平台通知设置，AI 分析只留产品分析时间线的
  `MarketAnalysisSettingsDialog`。完成后本目录成为设置入口的唯一壳实现；在此之前不得在 settings-hub 内补产品专属
  分支或新增端口。
