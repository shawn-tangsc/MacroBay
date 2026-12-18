# data-sources（数据源站点底座）

**不是能力包。** 在能力层根下与十二个能力包同级，但：不占十二格、没有 lead 智能体、没有 `capability.manifest.ts`，
构建期扫描按目录名显式排除，只经自己的公开入口。

## 只管「站点」这一层

- **站点（源）**：同一个网站 / 供应商（如 Binance、FRED、0xRouter、Narwhal、BLS、BEA、Fed）的登记、
  凭据引用与校验、连接测试、**按源共享的限速/并发/退避**、源级健康与新鲜度、采集运行记录、原始报文与保留期，
  以及「设置 → 数据源」那屏的来源配置界面。
- **源项不归这里**：某个站点上的某一个接口 / 数据系列（日历 feed、宏观序列、ETF 净流、新闻解析器等）
  归服务它的**能力包**，由能力包 manifest 的 `sources` 声明；同一 `(source, endpoint)` 只有一个 owner。
  `calendarFeedRegistry`、`macroMarketSeries`、`providerSourceDefinitions` 等都在各自能力包或产品侧，**本目录不保留副本**。

## 公开入口（只有三个）

| 入口 | 给谁 | 规矩 |
|---|---|---|
| `index.ts`（运行时） | 主进程、服务、其他能力、产品 | 只导 `.ts` 契约/服务/存储/纯函数；**不得静态导出 `.tsx` / CSS / `./ui/*`**（G12） |
| `ui/index.ts`（别名 `@capabilities/data-sources/ui`） | **只有渲染层** | 配置页组件与样式；主进程不得 import（G12） |
| `browser.ts`（别名 `@capabilities/data-sources/browser`） | 渲染层 | 浏览器安全的纯函数/常量（与运行时同一实现、不含 node-only 模块），供 value import |

**G13**：渲染层对 `@capabilities/data-sources` 的非 type value import 即红（必须走 `ui` 或 `browser` 入口，或 `import type`）。
**G3**：跨根只经 `index.ts`；`ui/` 是 data-sources 显式允许的第二个渲染层入口。

## 目录

- `adapters/`：通用采集机制（RSS / HTML / 状态页 / REST 轮询、metric adapter、解析器注册表等），以及少量仍待随能力包搬走的域 parser/fixtures。
- `application/`：站点级服务与纯逻辑——source profile store、默认 profile、凭据校验、runtime config、源显隐/投影、轻量请求治理（限额/并发/退避）、运行记录、健康与新鲜度、请求自检、启动恢复等；也仍暂含少量待迁的源项级判读文件（见「迁移现状」）。
- `contracts/`：与平台/产品/能力共用的端口契约（如 `syncRunRecords.ts`、`sourcesUiPorts.ts`）。
- `retention/`、`storage/`、`store/`、`schema/`：原始记录与内容寻址存储、保留期、凭据/源/记录形状。
- `ui/`：**站点级**来源配置页（来源树、站点详情、开关、连接测试、同步运行记录、代理横幅、提示横幅、过滤器；通用源项行与频率读数展示件供能力包 `settings/` 复用），只经 `@capabilities/data-sources/ui` 或 `@capabilities/data-sources/browser` 取值。**能力自己的设置界面（源项配置、业务设置内容、核心指标；以及各能力自己的 AI/处理、提醒、日报设置）不在本目录**，归各能力包顶层 `settings/`（设计 §3.4.4）；设置抽屉本身是能力层通用能力 `capabilities/settings-hub/`，它转载本目录的 `ui/` 作为通用设置区（数据源、运行日志），再按能力名挂各能力 `settings/`；产品只留打开/挂载入口。

## 边界与规矩

- **G11**：本目录**不得 import 任何能力包**，也不得持有源项目录的副本（如日历 feed 清单）。方向只能反过来：
  能力包 → `@capabilities/data-sources`；产品 → 两者。
- **G2 / G3**：不 import 产品代码、不出现产品 id 与产品词；产品身份、文案与页面挂载位留产品。
- **站点级**配置只有一处：填 key、启用开关、测试连接、按源限额、健康、保留期都在这一套配置页。
  源项级配置界面归各能力包 `settings/`（设计 §3.4.4），不在此新开入口。
- 同一站点下的多个接口**共用一份**限额/并发/退避状态——这是「数据源管理必须统一」的原因。
- 「源就绪」与「能力启用」是两件事，不合并成一个开关。
- 不新建本地定时器/队列：采集由平台 `@platform/jobs` 调度；解析器 / 取数目标 / 配置解析由能力/产品经注册端口注入。

## 迁移现状（2026-12-18）

最初抽取时，若干**源项级**文件曾一度放在这里；按设计文档要求正在分批搬回服务它的能力包：

- **已落**：G11-1 三处注册端口（`metricRestApiAdapter` 解析器注册表、`resolveMetricFetchTargets`、`sourceRuntimeConfig` 的 configParser）与 `index.ts` 停止导出域件；
  G11-2 日历四件（`blsReleaseCalendar`、`officialCalendarAvailability`、`marketEventStore`、`schema/marketEvent`）+ `ui/blsIcs/*` 搬入 `capabilities/event-watch/`；
  G11-4 derivatives 的 `binanceFuturesPositioningParser` 与两支 funding fixtures 搬入 `capabilities/derivatives/sources/`；
  G0 群任务通用件从 `askbot/` 提到 `platform/ai/agent/capabilities/group/`。
- **仍留在本目录、待对应能力包批次搬出**（搬出前保持原样，不删不瘦身）：`application/impactRules/*`、`sourceClassifiers/*`、评分/聚类/评估与五个 `schema/intelligence*`（→ `intelligence`，G11-5）；
  `macroMetricAdapterConfig` 与宏观 parser 相关（→ `macro-research`，G11-3）；`cryptoEtf*`（→ `funds-ledger`）；
  恐贪 / 行情 parser 与相关 fixtures（→ `sentiment`/`market-watch`，G11-4）。
- **临时端口（到期要删）**：`derivedReleaseCalendarPort` → G11-3 随 macro-research 搬走后删；
  `symbolExposureMatcher` 里的事件形状镜像 → G11-5 搬走 intelligence 时收回并改公开入口。
- `capabilities/data-sources` 的「不是能力包」扫描排除、两个公开入口与 G11/G12/G13 守卫都已落地；完整规范见 `capabilities/README.md` 与 `docs-private/02-architecture/capability-authoring.md`。

维护者：殿开发；归属口径：观潮项目总架构师。
