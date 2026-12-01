/**
 * 看板组件的**注入型 props**（从页面层递进来的入口与读口），与组件主体同处一份形状。
 *
 * 单独放一处只为一件事：`CryptoIntelligenceDashboard.tsx` 已经顶到文件体积上限，而这一块是
 * 纯声明、没有任何运行时依赖——搬家不改行为，改的人也不用在 480 行里翻自己的那一行。
 */
import type { BusinessFocus } from '../../settings/intelligence-sources/BusinessSettingsView'
import type { ConfigDrawerMenu } from '../../settings/config-drawer/drawerPreviewRows'
import type { CellEnabledIo } from './dashboardCellEnabled'
import type { SourceFilter } from '../../settings/intelligence-sources/SettingsSourceTree'
import type { CrossAssetEventLine } from '../../features/industry/cross-asset/crossAssetEventLines'
import type { createCrossAssetObservationClient } from '../../shared/ipc/crossAssetObservationClient'
import type { DashboardFeedStatusClient } from '../../shared/ipc/dashboardFeedStatusClient'
import type { MacroMarketSnapshotClient } from '../../shared/ipc/macroMarketSnapshotClient'
import type { MacroRatesSnapshotClient } from '../../shared/ipc/macroRatesSnapshotClient'

export type CalendarDashboardInjectedProps = { collectCapitalConditionsSources?: () => Promise<void>; crossAssetClient?: ReturnType<typeof createCrossAssetObservationClient>; macroMarketClient?: MacroMarketSnapshotClient; macroRatesClient?: MacroRatesSnapshotClient; dashboardFeedStatusClient?: DashboardFeedStatusClient; conclusionSlot?: (node: HTMLDivElement | null) => void; policySlot?: HTMLDivElement | null
  /**
   * The calendar's event-title vocabulary, read from the product registry by the page entry and
   * carried here so the cross-asset panel can name the lines it draws. Never copied inline: one
   * list, one owner.
   */
  calendarEventTitles?: Record<string, string>
  /** The 0xRouter month's events, injected by the page: the chart's lines read both calendars. */
  readCalendarMonth?: (month: string, asOf: string) => Promise<import('./readMarketCalendarMonth').MarketCalendarMonthRead | null>
  /** A chart event line the reader picked: the page opens its detail and records it. */
  onSelectChartEvent?: (line: CrossAssetEventLine, month: string) => void
  /**
   * 格级启用的读口（宿主注入；真实来源是主进程那份 `intelligence-cell-enabled.json`）。
   * 不传 = 全都启用：看板在设置那条链路接上之前行为一字不变。
   */
  cellEnabledIo?: CellEnabledIo
  /**
   * 页面层请求打开配置抽屉的那一屏（日报页、日历、门户的入口在别的视图里，够不到这个抽屉）。
   *
   * 只转达意图：`openSettingsRequest` 每变一次就按 `initialSettingsMenu` 打开一次；
   * 抽屉本身仍住在这一层——四个面板的 hook 都在这里，不为了入口把它搬家。
   */
  initialSettingsMenu?: ConfigDrawerMenu
  /** 「来源与采集」那一屏挂载时的初值过滤器；不传就是看板默认（只作初值，不进受控状态）。 */
  initialSourceId?: string
  /** 「采集与数据 › 舆情」右边入口卡 → 抽屉的「内容处理」屏（页面层实现跳转）。 */
  onOpenProcessingSettings?: () => void
  /** 「采集与数据」里点源名/整行：切到「数据源」屏并定位这个源（页面层实现菜单切换）。 */
  /** 「采集与数据」那一屏的屏内定位（只作初值）：业务 / 模块卡 / 格。 */
  initialBusinessPosition?: BusinessFocus
  /** 三屏的屏内分区（只作初值）：菜单 + 那一块。只交给对得上的那一屏。 */
  initialDrawerSection?: Readonly<{ menu: ConfigDrawerMenu; section: string }>
  initialSourceFilter?: SourceFilter
  openSettingsRequest?: number
  /** 本层开的模态抽屉（设置 / 关键指标 / 政策详情）开着没有，报给布局：圆钮 z 比它们高，不报就是第二层入口。 */
  onModalLayerChange?: (open: boolean) => void
}