import { useCallback, useEffect, useState } from 'react'

import { useStateViewText } from '@platform/ui/components/state/stateViewText'

import type { NewsSentimentClient } from '../../../shared/ipc/newsSentimentClient'
import { newsSentimentClient } from '../../../shared/ipc/newsSentimentClient'
import type { NewsSentimentWindow } from '../../../../service/intelligence/schema/newsSentiment'
import type { NewsSentimentPatrolView } from '../../../../service/intelligence/news-sentiment/newsSentimentPatrolView'
import type { NewsSentimentText } from './NewsSentimentCard'
import { NewsSentimentCard } from './NewsSentimentCard'
import { NewsSentimentDrawer } from './NewsSentimentDrawer'
import { withTimeout } from './newsSentimentTimeout'
import { useNewsSentiment } from './useNewsSentiment'

import './newsSentiment.css'

/**
 * 右列的舆情卡 + 全量抽屉 + 模型设置。读取只有一处（useNewsSentiment），
 * 卡片与抽屉共享同一个窗口状态，避免两处各读一份。
 */
export function NewsSentimentFeature(props: {
  text: NewsSentimentText
  client?: NewsSentimentClient
  now?: () => Date
  /** Tests shorten the read deadline; production uses the hook's default. */
  readDeadlineMs?: number
  /** 重试间隔（启动竞态那三次读之间）；测试缩短它。 */
  readRetryDelayMs?: number
  /**
   * 宿主给「打开设置」的去处时调它（现在指：打开配置抽屉并停在内容处理屏）。
   * **不传就退回本地弹框**——判空与回落写在同一处，别在外面再包一层 if。
   */
  /**
   * 「配置」的去处：**舆情对应的数据源**（`{ business: 'sentiment' }`，宿主演成
   * `openConfigDrawer({ menu: 'sourcesData', focus })`）。服务两处：抽屉里那颗设置，
   * 以及「来源没有启用」那颗动作。卡片上不再有自己的设置入口。
   */
  onOpenSettings?: (focus: Readonly<{ business: 'sentiment' }>) => void
  /** Publish the clicked item so the agent can start from that story. */
  onSelectContext?: (item: import('../../../../service/intelligence/news-sentiment/newsSentimentQuery').NewsSentimentItemView) => void
}): React.ReactElement {
  const client = props.client ?? newsSentimentClient
  const now = props.now ?? (() => new Date())
  const state = useNewsSentiment({
    client,
    now,
    ...(props.readDeadlineMs === undefined ? {} : { readDeadlineMs: props.readDeadlineMs }),
    ...(props.readRetryDelayMs === undefined ? {} : { readRetryDelayMs: props.readRetryDelayMs })
  })
  const refresh = state.refresh
  // The `older-than-window` state advertises "widen the time window"; this is that action, and it must
  // really change the window (a plain re-read would leave the same emptiness on screen).
  const WINDOW_ORDER: NewsSentimentWindow[] = ['1h', '4h', '24h', '7d', 'all']
  const widenWindow = (): void => {
    const next = WINDOW_ORDER[Math.min(WINDOW_ORDER.indexOf(state.window) + 1, WINDOW_ORDER.length - 1)]
    if (next && next !== state.window) state.setWindow(next)
  }
  // StateView prints platform state sentences; the product only chooses the state and its code.
  // 语言来自壳层上下文——产品不许自带语言参数，也不再从 app 层借解析函数。
  const resolveStateText = useStateViewText()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [focusItemId, setFocusItemId] = useState<string>()
  // 巡榜/综述是抽屉打开时读一次的只读数据：与新闻列表各读各的，一处失败不连累另一处。
  const [patrol, setPatrol] = useState<NewsSentimentPatrolView>()
  const [patrolLoading, setPatrolLoading] = useState(false)
  const [patrolFailed, setPatrolFailed] = useState(false)
  const readPatrol = useCallback((): void => {
    setPatrolLoading(true)
    setPatrolFailed(false)
    void withTimeout(client.getPatrol())
      .then((next) => { setPatrol(next); setPatrolFailed(false) })
      .catch(() => { setPatrolFailed(true) })
      .finally(() => { setPatrolLoading(false) })
  }, [client])
  useEffect(() => {
    if (drawerOpen) readPatrol()
  }, [drawerOpen, readPatrol])

  return (
    <>
      <NewsSentimentCard
        failed={state.failed}
        loading={state.loading}
        onOpenSources={props.onOpenSettings}
        onRefresh={state.refresh}
        onWidenWindow={widenWindow}
        includeNeutral={state.filters.includeNeutral}
        onIncludeNeutralChange={(includeNeutral) => state.setFilters({ includeNeutral })}
        onSelectItem={(item) => { setFocusItemId(item.itemId); setDrawerOpen(true); props.onSelectContext?.(item) }}
        text={props.text}
        view={state.view}
      />
      <NewsSentimentDrawer
        client={client}
        failed={state.failed}
        filters={state.filters}
        focusItemId={focusItemId}
        loading={state.loading}
        onClose={() => setDrawerOpen(false)}
        onFilters={state.setFilters}
        onOpenSettings={props.onOpenSettings === undefined ? undefined : () => props.onOpenSettings!({ business: 'sentiment' })}
        onRefresh={state.refresh}
        onWindowChange={state.setWindow}
        onPatrolRetry={readPatrol}
        open={drawerOpen}
        patrol={patrol}
        patrolFailed={patrolFailed}
        patrolLoading={patrolLoading}
        text={props.text}
        view={state.view}
        window={state.window}
        resolveStateText={resolveStateText}
      />
    </>
  )
}
