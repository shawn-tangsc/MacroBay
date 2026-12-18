# capabilities/ — 能力层

跨产品、跨市场可复用的能力。依赖方向只有一条：

```
products/*  →  capabilities/*  →  platform/*
```

往左一步（能力 import 产品）、同层横着一条（能力深引另一个能力的内部文件）都算违规。
**不靠自觉**，靠守卫（见 §守卫）。

## 这里放什么

- **一个能力包 = 一组智能体 + 它服务的源 + 它的数据、方法、卡片与文案**（成品，产品直接用）。
  主代理人进十二格；小弟挂主人名下，不占格。
- **公共件**（不是能力包）：数据源站点级底座、跨能力共享技能。见 §目录设计。

## 这里不许放什么

- 产品身份：产品 id、产品名、菜单/路由、产品专属页面、任何 `products/**` 的 import。
- 市场常量（加密 / 美股 / A 股 / BTC / ETH 这类）：市场差异走参数与数据注入。
- 界面之外的宿主能力：窗口、IPC 面、preload —— 那些在 `apps/` 与 `platform/`。
- 凭据本身（只放「凭据字段怎么取」的声明，值在 `platform/secrets`）。

生肖人设、头像、卡片文案**归能力包**（2026-12-17 定），不是产品身份。

## 目录设计

| 目录 | 是什么 | 是不是能力包 | 对外入口 |
|---|---|---|---|
| `capabilities/<能力名>/`（十二个） | 一个能力：agents、entry、sources、store、ui、settings、i18n、jobs、health | **是** | `index.ts`（运行时）；`ui/index.ts`（渲染层）；`settings/` 的公开组件由 `ui/index.ts` 转出 |
| `capabilities/data-sources/` | **站点级**数据源底座：站点目录、凭据引用、连接测试、按源共享的限额、源级健康、运行记录、保留期、站点配置页 UI | **不是** | `index.ts`（运行时）+ `@capabilities/data-sources/ui`（仅渲染层） |
| `capabilities/settings-hub/` | **设置抽屉**通用能力（类 `data-sources`）：抽屉壳、导航/分组、保存栏/脏检查、按能力 `settings` 声明发现模块、通用设置区（转载 `data-sources/ui` 的数据源与运行日志） | **不是** | `@capabilities/settings-hub/ui`（仅渲染层） |
| `capabilities/shared-skills/` | **跨能力共享**的技能（文本与资产，不含代码） | **不是** | `index.ts` |
| `capabilities/generated/` | 构建期扫描生成的注册表（**不要手改**） | — | — |

**共同规矩**：以上几个都不是能力包——不占十二格、没有 lead 智能体、没有 `capability.manifest.ts`、
**十二包扫描按目录名显式排除**、只经自己的公开入口（`index.ts` 与渲染层 `ui/index.ts`）。

**为什么源项不在这里**：`data-sources/` 只管「站点」（凭据、限额、健康）。
某个接口/数据系列（日历 feed、宏观序列、ETF 净流…）归**服务它的能力包**，由包的 manifest `sources` 声明；
同一源项只有一个 owner，别的能力要用就走它的公开入口。

**能力自己的设置管理也在能力包里**（用户 2026-12-19 定）：每个能力包顶层有 `settings/`（与 `ui/` 平级，复数），
放**这个能力包需要的全部设置界面**——源项配置只是其中一类，能力自己的 AI/处理设置、提醒设置、日报设置等也在这里
（各能力需要什么设置不一致，按自己的能力列；组件、就近的 `.css` 与 `.test.tsx`、配置用纯模型）。
manifest 用 `settings` 列出全部设置面（`component` 指向 `./settings/...`；源项配置带 `sources`，须为本包
`manifest.sources` 的非空子集且一源项一声明；非源项类设置不写 `sources`）。
`settings/` 只在渲染层使用，**不进根 `index.ts` 也不被它 import**；公开组件由该包 `ui/index.ts` 转出，
跨根只从 `@capabilities/<name>/ui` 取（直接引 `.../settings/...` 算深引）。

**设置抽屉本身是能力层里的通用能力 `capabilities/settings-hub/`**（用户 2026-12-19 定，类似 `data-sources`）：
它持有抽屉壳、导航/分组、保存栏/脏检查、模块发现（读生成注册表里各能力 manifest 的 `settings` 声明，按能力名进入）
与通用设置区（转载 `data-sources/ui` 的数据源、运行日志）；各能力只要在 manifest 声明 `settings`，其 `settings/` 组件就自动进模块组。
**产品不再持有设置抽屉/设置页**，只留打开/挂载入口与看板排序（设计 §3.4.4）。
站点级配置（凭据、启用、连接测试、按源限额、健康、运行记录、保留期、来源树与站点详情）仍只在 `data-sources/ui/`；
产品级设置（AI 分析开关留产品分析时间线的 `MarketAnalysisSettingsDialog`、通知推送开关迁平台通知设置、平台设置）不在能力包里也不进 settings-hub。

## 新增一个能力 / 一个角色

**新开一个能力 = 新建 `capabilities/<能力名>/` 一个目录**，填四个文件
（`capability.manifest.ts`、`index.ts`、`agents/<lead>.ts`、`README.md`），
平台按构建期扫描自动发现；产品只在 `product.manifest.ts` 里声明启用它。**不改平台与产品核心代码。**

**新开一个角色 = 在该能力的 `agents[]` 里加一条** + 一个 persona 文件：
lead 每包恰好一个；deputy 必须挂**同包**的 lead（`tools` 可以跨包，`owner` 不能跨包）。

**完整规范（字段、校验、公共件、资源路径、验收清单）**：
`docs-private/02-architecture/capability-authoring.md`。
设计口径：`docs-private/02-architecture/capability-layer-design-2026-12-17.md`。

**没有目录模板**：模板就是那份规范里的目录树与 manifest 骨架，复制粘贴即可。
不建 `capabilities/_template/`——它要么被当成一个能力包扫进去，要么要再加一条排除规则。

## 守卫

- `platform/product-registry/dataLayerBoundary.test.ts`（已进预提交，扫全树）：
  G1 通用层不 import 本层；G2 本层不 import 产品、不出现产品 id（按产品 id 全串判，不按单词判）；
  G3 跨根只经 `<name>/index.ts`；G5 允许 UI（`.tsx`/react/antd），但仍禁 import 产品与壳内部；
  G6 不直连网络。
- G7 依赖无环、G8 注册表一致、G10 源项校验（含 manifest `settings`：`id` 包内唯一、`component` 在
  `./settings/` 下且文件存在、`sources` 可选且须是本包 `manifest.sources` 的子集、一个源项只被一家声明配置）、
  G11 `data-sources/` 不得反向 import 能力包、G12 `data-sources/` 两个入口互不越界。
- `settings/` 与 `ui/` 同受渲染层约束：G3 跨根只经 `ui/index.ts`（`settings/...` 深引即红）；G15′ / G15″ 的
  闭包覆盖 `settings/`（无 `node:*`、不 import 自己的 `index.ts`）；G2/G5 不 import 产品/壳、
  不出现产品 id；主进程不得 import 能力 `ui/`。
- `pnpm check:layer-independence`：可删除性——只含 `platform` + `capabilities` + `products/generated`
  的临时 `tsc --noEmit`（手动门禁）。
- `pnpm report:layer-identity`：产品身份符号报告（判「能不能搬」），不是守卫。

**守卫红证**：每条都要有一次「往真实树塞违规跑红」，不是「今天绿了就算安全」。

## 现状

- `data-sources/` 已迁入（站点登记、源框架、健康、配置页 UI、两个公开入口）。
- `shared-skills/` 待建（`plain-speech`、`capability-map` 等被多包引用时提升过来）。
- **十二个能力包尚未建**：它们今天还在 `products/market-intelligence` 里，按包逐个搬；
  搬完一个，`capabilities/` 下才多一个目录。

详细口径见 `docs-private/02-architecture/capability-layer-design-2026-12-17.md`。
