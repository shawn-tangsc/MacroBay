import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { RefreshStaleLine } from './RefreshStaleLine'
import { StateView } from '@platform/ui/components/state'

import { newsroomKey, type NewsroomResolveText, type NewsroomWorkLogState } from './newsroomModel'
import { workLogActorLabelKeyOf, workLogStatusViewOf, workLogTimeTextOf } from './newsroomWorkLogModel'
import type { NewsroomTime } from './newsroomTime'

export type WorkLogPanelProps = Readonly<{
  state: NewsroomWorkLogState
  resolveText: NewsroomResolveText
  time: NewsroomTime
  onRetry: () => void
}>

/**
 * 最近工作记录（真实 `agentHall.list` + `copy`）：只读列表，行不是按钮、不做假点击。
 * 时刻按读者时区（同日 HH:MM，跨天 MM-DD HH:MM）；执行者用真实角色显示名；状态词用本屏芯片
 * （固定映射；固定深色设计源，登记不套全局 StatusPill 的例外）；
 * 加载 / 空 / 读不到三态分开（读不到不用空态顶）。
 */
export function WorkLogPanel(props: WorkLogPanelProps): ReactElement {
  const { state, resolveText: t, time, onRetry } = props
  // 内容按数据长度渲染（门禁 check-state-content-ternary）：有行就画行，不用状态位藏内容。
  const rows = 'rows' in state ? state.rows : []
  const nowIso = new Date().toISOString()
  return (
    <section className="worklog" id="workLogPanel">
      <div className="worklog-h">
        <h2 className="worklog-t">{t(newsroomKey('worklog.title'))}</h2>
      </div>
      {state.state === 'ready' && state.refreshStale === true
        ? <RefreshStaleLine resolveText={t} onRetry={onRetry} />
        : null}
      <div className="worklog-list" id="workLogBody">
        {rows.length > 0 ? (
          rows.map((row) => {
            const status = workLogStatusViewOf(row.status)
            const timeText = workLogTimeTextOf(row.occurredAt, time, nowIso)
            const title = row.title ?? t(newsroomKey('dash'))
            return (
              <div className="worklog-row" key={`${row.workKey}:${String(row.seq)}`}>
                <span className="wr-time">{timeText ?? t(newsroomKey('dash'))}</span>
                <span className="wr-who">{t(workLogActorLabelKeyOf(row.actorKey, row.executor, row.executorUnknown === true))}</span>
                <span className="wr-msg" title={title}>{title}</span>
                <span className={`worklog-st st-${status.code}`}>{t(status.labelKey)}</span>
              </div>
            )
          })
        ) : state.state === 'loading' ? (
          <LoadingState label={t(newsroomKey('worklog.loading'))} size="sm" />
        ) : state.state === 'error' ? (
          <StateView
            state="error"
            reasonCode="unreadable"
            size="sm"
            action={{ labelKey: 'ui.state.action.retry', onSelect: onRetry }}
            productReason={{ key: 'pages.weMedia.newsroom.worklog.error', resolve: t }}
          />
        ) : (
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="sm"
            productReason={{ key: 'pages.weMedia.newsroom.worklog.empty', resolve: t }}
          />
        )}
      </div>
    </section>
  )
}
