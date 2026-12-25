import type { ReactElement } from 'react'

import type { BloggerPostMetricsView } from '../../contracts/bloggerMetrics'
import { bazaarKey, formatBazaarNumber, type BazaarResolveText } from './bazaarModel'
import type { BazaarTime } from './bazaarTime'

const DISPLAY_KEYS = ['views', 'replies', 'reposts', 'likes', 'bookmarks'] as const

/**
 * 博主帖互动计数只读行（第一阶段）：固定顺序 5 项，缺失项不留空位；整排无值不渲染。
 * 卡片不显示采集时刻；详情在至少一项计数时追加 capturedAt（读者时区 MM-DD HH:mm）。
 */
export function BloggerMetricsRow(props: Readonly<{
  metrics: BloggerPostMetricsView | undefined
  time: BazaarTime
  resolveText: BazaarResolveText
  showCapturedAt?: boolean
}>): ReactElement | null {
  const counts = props.metrics?.latest?.counts
  const entries = DISPLAY_KEYS.flatMap((key) => {
    const value = counts?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? [{ key, value }] : []
  })
  if (entries.length === 0) return null
  const observedAt = props.metrics?.latest?.observedAt
  const capturedAt = props.showCapturedAt === true && observedAt !== undefined ? props.time.dateTime(observedAt) : ''
  return (
    <div className="metrics-row">
      {entries.map((entry) => (
        <span className="metric" key={entry.key}>
          {props.resolveText(bazaarKey(`bloggers.metrics.${entry.key}`), {
            n: formatBazaarNumber(entry.value, props.time.locale)
          })}
        </span>
      ))}
      {capturedAt === '' ? null : (
        <span className="metric captured-at">
          {props.resolveText(bazaarKey('bloggers.metrics.capturedAt'), { time: capturedAt })}
        </span>
      )}
    </div>
  )
}
