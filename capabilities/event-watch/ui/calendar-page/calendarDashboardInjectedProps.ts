/**
 * 看板组件的**注入型 props**（从页面层递进来的入口与读口），与组件主体同处一份形状。
 *
 * 单独放一处只为一件事：`CryptoIntelligenceDashboard.tsx` 已经顶到文件体积上限，而这一块是
 * 纯声明、没有任何运行时依赖——搬家不改行为，改的人也不用在 480 行里翻自己的那一行。
 */
import type { SettingsHubEntryId } from '@capabilities/settings-hub/ui'
import type {
  CrossAssetEventLine, CrossAssetObservationClient, MacroMarketSnapshotClient, MacroRatesSnapshotClient
} from '@capabilities/market-watch/ui'
import type { CrossAssetQueryInput, CrossAssetSnapshot, DashboardFeedStatusView } from '@capabilities/market-watch/browser'
import type { MarketCalendarMonthRead } from '../calendar/readMarketCalendarMonth'

export type CalendarDashboardCellEnabledIo = Readonly<{
  read: () => Promise<Record<string, boolean>>
  /** 每格选了哪个源；缺键 = 没选过（用默认主源）。 */
  readSelection?: () => Promise<Record<string, string>>
}>

export type CalendarDashboardCrossAssetClient = Omit<CrossAssetObservationClient, 'query'> & Readonly<{
  query: (input: CrossAssetQueryInput) => Promise<
    CrossAssetSnapshot | Readonly<{ state: 'unavailable'; cause: 'query' | 'contract'; field?: string }>
  >
}>

/** `DashboardFeedStatusClient` 的结构部分（真客户端仍留产品）。 */
export type CalendarDashboardFeedStatusClient = Readonly<{
  query: () => Promise<DashboardFeedStatusView>
}>

export type CalendarDashboardInjectedProps = { collectCapitalConditionsSources?: () => Promise<void>; crossAssetClient?: CalendarDashboardCrossAssetClient; macroMarketClient?: MacroMarketSnapshotClient; macroRatesClient?: MacroRatesSnapshotClient; dashboardFeedStatusClient?: CalendarDashboardFeedStatusClient; conclusionSlot?: (node: HTMLDivElement | null) => void; policySlot?: HTMLDivElement | null
  /**
   * The calendar's event-title vocabulary, read from the product registry by the page entry and
   * carried here so the cross-asset panel can name the lines it draws. Never copied inline: one
   * list, one owner.
   */
  calendarEventTitles?: Record<string, string>
  /** The 0xRouter month's events, injected by the page: the chart's lines read both calendars. */
  readCalendarMonth?: (month: string, asOf: string) => Promise<MarketCalendarMonthRead | null>
  /** A chart event line the reader picked: the page opens its detail and records it. */
  onSelectChartEvent?: (line: CrossAssetEventLine, month: string) => void
  /**
   * 格级启用的读口（宿主注入；真实来源是主进程那份 `intelligence-cell-enabled.json`）。
   * 不传 = 全都启用：看板在设置那条链路接上之前行为一字不变。
   */
  cellEnabledIo?: CalendarDashboardCellEnabledIo
  /** 页面层请求打开 settings-hub 的入口（`sources` / `runLog` / `module:<capabilityId>`）。 */
  initialSettingsEntry?: SettingsHubEntryId
  /** 每次页面层请求打开都递增；计数一变就打开一次（布尔表达不了「已经开着又点了一次」）。 */
  openSettingsRequest?: number
  /** 本层开的模态抽屉（设置 / 关键指标 / 政策详情）开着没有，报给布局：圆钮 z 比它们高，不报就是第二层入口。 */
  onModalLayerChange?: (open: boolean) => void
}
