import { useShellTimeZone } from '@platform/ui/shell/ShellTimeZoneContext'
import { formatShellClock } from '@platform/ui/time/shellTimeFormat'

import type { MarketAnalysisBroadcastAttempt, MarketAnalysisBroadcastTier } from '../../shared/ipc/marketAnalysisTimelineViews'
import { calendarBroadcastRetryClient } from '../../shared/ipc/calendarBroadcastRetryClient'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { BroadcastAttemptsGroup, type BroadcastAttemptsText } from './BroadcastAttemptsGroup'

/**
 * 殿里的「播报尝试」复盘区：**接线只在这里**（文案从产品文案表取、时间走读者时区）。
 *
 * 为什么单独一层：`MarketAnalysisTimeline.tsx` 贴着 500 行门禁（498），这一区不该再往那里堆；
 * 殿的外壳 `AnalysisDrawerTimeline` 是它的位置——「已发布」列表之后、独立折叠组。
 *
 * 文案键全部取自 `pages.intelligence.portal.analysisTimeline.broadcastAttempts.*`，与其它时间轴
 * 文案同一份表；档位词按闭集逐个取，认不出的档早在读口落成 `other`，这里不编词。
 */
const TEXT_ROOT = 'pages.intelligence.portal.analysisTimeline.broadcastAttempts'
const TIERS: readonly MarketAnalysisBroadcastTier[] = ['24h', '2h', '1h', '10min', 'manual', 'daytype', 'other']

export type BroadcastAttemptsSectionProps = Readonly<{
  /** 全部尝试；缺席或空数组＝整块不渲染（一次都没试过）。 */
  attempts?: readonly MarketAnalysisBroadcastAttempt[]
  /** 交付成功那一行的唯一动作：与已发布那一行同一个行为。 */
  onOpenCalendar?: (month: string) => void
  /** 重试成功后就地回读时间轴（在旧数据之上刷新，不闪 loading）。 */
  onRefresh?: () => void
}>

export function BroadcastAttemptsSection(props: BroadcastAttemptsSectionProps): React.ReactElement {
  const resolveText = useProductTextKey()
  const timeZone = useShellTimeZone()
  const text: BroadcastAttemptsText = {
    title: resolveText(`${TEXT_ROOT}.title`),
    allDeliveredMeta: resolveText(`${TEXT_ROOT}.allDeliveredMeta`),
    batchHeader: resolveText(`${TEXT_ROOT}.batchHeader`),
    batchHeaderAllDelivered: resolveText(`${TEXT_ROOT}.batchHeaderAllDelivered`),
    triggerMode: {
      manual: resolveText(`${TEXT_ROOT}.triggerMode.manual`),
      auto: resolveText(`${TEXT_ROOT}.triggerMode.auto`)
    },
    attemptNo: resolveText(`${TEXT_ROOT}.attemptNo`),
    delivered: resolveText(`${TEXT_ROOT}.delivered`),
    failed: resolveText(`${TEXT_ROOT}.failed`),
    objectMany: resolveText(`${TEXT_ROOT}.objectMany`),
    objectCountOnly: resolveText(`${TEXT_ROOT}.objectCountOnly`),
    retry: resolveText(`${TEXT_ROOT}.retry`),
    retrying: resolveText(`${TEXT_ROOT}.retrying`),
    retried: resolveText(`${TEXT_ROOT}.retried`),
    tiers: Object.fromEntries(TIERS.map((tier) => [tier, resolveText(`${TEXT_ROOT}.tiers.${tier}`)])) as
      Readonly<Record<MarketAnalysisBroadcastTier, string>>
  }
  return <BroadcastAttemptsGroup
    attempts={props.attempts}
    formatClock={(instant) => formatShellClock(instant, { timeZone })}
    onOpenCalendar={props.onOpenCalendar}
    onRetry={(target) => calendarBroadcastRetryClient.retry(target)}
    {...(props.onRefresh === undefined ? {} : { onRefresh: props.onRefresh })}
    resolveText={resolveText}
    text={text}
    timeZone={timeZone}
  />
}
