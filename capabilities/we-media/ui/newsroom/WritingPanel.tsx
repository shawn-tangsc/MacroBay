import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { RefreshStaleLine } from './RefreshStaleLine'
import { StateView } from '@platform/ui/components/state'

import {
  newsroomKey,
  shortId,
  showGroupName,
  type NewsroomBoardRow,
  type NewsroomListState,
  type NewsroomResolveText
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type WritingPanelProps = Readonly<{
  state: NewsroomListState
  selectedId?: string
  onSelect: (row: NewsroomBoardRow) => void
  onRetry: () => void
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>

/** 在编订单（drafting）：两列网格；加载/空/读不到三态放内容区，面板头保留；空稿不编造。 */
export function WritingPanel(props: WritingPanelProps): ReactElement {
  const { state, selectedId, onSelect, onRetry, resolveText: t, time } = props
  // 内容按数据长度渲染（门禁 check-state-content-ternary）：有行就画卡片，不用状态位藏内容。
  const rows = 'rows' in state ? state.rows : []
  const latest = rows[0]
  const meta = state.state === 'ready'
    ? t(newsroomKey('writing.meta'), {
      n: rows.length,
      time: latest === undefined ? t(newsroomKey('dash')) : time.instant(latest.updatedAt)
    })
    : ''
  return (
    <div className="panel hot-panel">
      <div className="panel-h">
        <h2>{t(newsroomKey('writing.title'))} <span>{t(newsroomKey('writing.sub'))}</span></h2>
        <div className="meta">{meta}</div>
      </div>
      {state.state === 'ready' && state.refreshStale === true
        ? <RefreshStaleLine resolveText={t} onRetry={onRetry} />
        : null}
      <div className="hot-grid" id="writingGrid">
        {rows.length > 0 ? (
          rows.map((row) => {
            const active = selectedId === row.postId
            const groupName = showGroupName(row.groupName) ? row.groupName : undefined
            const title = row.title.trim() !== '' ? row.title : (groupName ?? t(newsroomKey('writing.titleEmpty')))
            return (
              <button
                key={row.postId}
                type="button"
                className={`hot-card${active ? ' active' : ''}`}
                aria-pressed={active}
                onClick={() => { onSelect(row) }}
              >
                <div className="toprow">
                  <span className="rank">{t(newsroomKey('writing.rank'))}</span>
                  <span className="kind">{t(newsroomKey('writing.kind'))}</span>
                  <span className="imp">{t(newsroomKey('writing.words'), { n: row.bodyChars })}</span>
                </div>
                <div className="title">{title}</div>
                <div className="foot">
                  <span>{t(newsroomKey('writing.idPrefix'))}<b>{shortId(row.postId)}</b></span>
                  <span>{t(newsroomKey('writing.updatedPrefix'))}{time.instant(row.updatedAt)}</span>
                </div>
              </button>
            )
          })
        ) : state.state === 'loading' ? (
          <LoadingState label={t(newsroomKey('loading'))} size="sm" />
        ) : state.state === 'error' ? (
          <StateView
            state="error"
            reasonCode="unreadable"
            size="sm"
            action={{ labelKey: 'ui.state.action.retry', onSelect: onRetry }}
            productReason={{ key: 'pages.weMedia.newsroom.detail.listError', resolve: t }}
          />
        ) : (
          <StateView
            state="empty"
            reasonCode="nothing-in-window"
            size="sm"
            productReason={{ key: 'pages.weMedia.newsroom.writing.empty', resolve: t }}
          />
        )}
      </div>
    </div>
  )
}
