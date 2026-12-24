import type { NewsSentimentClientPort } from '../../contracts/newsSentimentUiContracts'
import type { NewsSentimentWindow } from '../../schema/newsSentiment'
import { NewsSentimentCard } from './NewsSentimentCard'
import { useNewsSentiment } from './useNewsSentiment'
import { useNewsSentimentUi } from './runtime'

import './newsSentiment.css'

/**
 * 右列的舆情卡。读取只有一处（useNewsSentiment），卡片自己不知道抽屉/页面宿主。
 * 旧「舆情」抽屉（舆情 / 热点巡榜 / 每日综述）已按用户口径整块移除；卡片行不再可点。
 */
export function NewsSentimentFeature(props: {
  /** Tests may inject a client; production reads it from the injected runtime. */
  client?: NewsSentimentClientPort
  now?: () => Date
  /** Tests shorten the read deadline; production uses the hook's default. */
  readDeadlineMs?: number
  /** 重试间隔（启动竞态那三次读之间）；测试缩短它。 */
  readRetryDelayMs?: number
  /**
   * 「配置」的去处：**舆情对应的数据源**（`{ business: 'sentiment' }`，宿主演成
   * `openConfigDrawer({ menu: 'sourcesData', focus })`）；服务「来源没有启用」那颗动作。
   */
  onOpenSettings?: (focus: Readonly<{ business: 'sentiment' }>) => void
}): React.ReactElement {
  const runtime = useNewsSentimentUi()
  const client = props.client ?? runtime.sentimentClient
  const now = props.now ?? (() => new Date())
  const state = useNewsSentiment({
    client,
    now,
    ...(props.readDeadlineMs === undefined ? {} : { readDeadlineMs: props.readDeadlineMs }),
    ...(props.readRetryDelayMs === undefined ? {} : { readRetryDelayMs: props.readRetryDelayMs })
  })
  // The `older-than-window` state advertises "widen the time window"; this is that action, and it must
  // really change the window (a plain re-read would leave the same emptiness on screen).
  const WINDOW_ORDER: NewsSentimentWindow[] = ['1h', '4h', '24h', '7d', 'all']
  const widenWindow = (): void => {
    const next = WINDOW_ORDER[Math.min(WINDOW_ORDER.indexOf(state.window) + 1, WINDOW_ORDER.length - 1)]
    if (next && next !== state.window) state.setWindow(next)
  }
  return (
    <NewsSentimentCard
      failed={state.failed}
      loading={state.loading}
      onOpenSources={props.onOpenSettings}
      onRefresh={state.refresh}
      onWidenWindow={widenWindow}
      includeNeutral={state.filters.includeNeutral}
      onIncludeNeutralChange={(includeNeutral) => state.setFilters({ includeNeutral })}
      view={state.view}
    />
  )
}
