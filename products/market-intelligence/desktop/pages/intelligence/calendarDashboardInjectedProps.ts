/**
 * 看板组件的**注入型 props**（从页面层递进来的入口与读口），与组件主体同处一份形状。
 *
 * 单独放一处只为一件事：`CryptoIntelligenceDashboard.tsx` 已经顶到文件体积上限，而这一块是
 * 纯声明、没有任何运行时依赖——搬家不改行为，改的人也不用在 480 行里翻自己的那一行。
 */
import type { SettingsHubEntryId } from '@capabilities/settings-hub/ui'
import type { CellEnabledIo } from './dashboardCellEnabled'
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
  readCalendarMonth?: (month: string, asOf: string) => Promise<import('@capabilities/event-watch/ui').MarketCalendarMonthRead | null>
  /** A chart event line the reader picked: the page opens its detail and records it. */
  onSelectChartEvent?: (line: CrossAssetEventLine, month: string) => void
  /**
   * 格级启用的读口（宿主注入；真实来源是主进程那份 `intelligence-cell-enabled.json`）。
   * 不传 = 全都启用：看板在设置那条链路接上之前行为一字不变。
   */
  cellEnabledIo?: CellEnabledIo
  /** 页面层请求打开 settings-hub 的入口（`sources` / `runLog` / `module:<capabilityId>`）。 */
  initialSettingsEntry?: SettingsHubEntryId
  /** 每次页面层请求打开都递增；计数一变就打开一次（布尔表达不了「已经开着又点了一次」）。 */
  openSettingsRequest?: number
  /** 本层开的模态抽屉（设置 / 关键指标 / 政策详情）开着没有，报给布局：圆钮 z 比它们高，不报就是第二层入口。 */
  onModalLayerChange?: (open: boolean) => void
}
