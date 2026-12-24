import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'

import type { CandidateBoardRow } from '../../contracts/candidate'
import {
  candidateChannelOf,
  lifeText,
  poolNumberText,
  poolStateText
} from './newsroomCandidateModel'
import {
  newsroomKey,
  type CandidatePoolState,
  type NewsroomPoolKind,
  type NewsroomResolveText,
  type NewsroomSelection
} from './newsroomModel'

export type CandidatePoolsProps = Readonly<{
  material: CandidatePoolState
  view: CandidatePoolState
  selection: NewsroomSelection
  onSelectReal: (pool: NewsroomPoolKind, index: number, id: string) => void
  onRetry: (pool: NewsroomPoolKind) => void
  resolveText: NewsroomResolveText
}>

function RealCards(props: Readonly<{
  pool: NewsroomPoolKind
  items: readonly CandidateBoardRow[]
  selection: NewsroomSelection
  onSelectReal: (pool: NewsroomPoolKind, index: number, id: string) => void
  resolveText: NewsroomResolveText
}>): ReactElement {
  const { pool, items, selection, onSelectReal, resolveText: t } = props
  return (
    <>
      {items.map((row, index) => {
        const active = selection.kind === 'candidate' && selection.pool === pool && selection.id === row.id
        const state = poolStateText(pool, t)
        const channel = candidateChannelOf(row)
        const title = row.text.trim() !== '' ? row.text : (row.title ?? row.url ?? '')
        const userRequest = row.userRequest !== undefined && row.userRequest.trim() !== '' ? row.userRequest : undefined
        return (
          <button
            key={row.id}
            type="button"
            className={`cand${active ? ' active' : ''}`}
            aria-pressed={active}
            data-pool={pool}
            data-i={index}
            onClick={() => { onSelectReal(pool, index, row.id) }}
          >
            <div className="cand-top">
              <span className="cand-no">{poolNumberText(pool, index, t)}</span>
              {channel === undefined ? null : (
                <span className="cand-channel">{t(newsroomKey(`pool.channel.${channel}`))}</span>
              )}
              <span className={`cand-st${pool === 'view' ? ' pick' : ''}`}>{state}</span>
              {row.validityState === 'soon' ? (
                <span className="life l-soon">{lifeText('soon', t)}</span>
              ) : null}
            </div>
            <div className="cand-text">{title}</div>
            {userRequest !== undefined ? (
              <div className="cand-ureq">
                <span className="k">{t(newsroomKey('pool.ureq.label'))}</span>
                <span className="v">{userRequest}</span>
              </div>
            ) : null}
          </button>
        )
      })}
    </>
  )
}

function Panel(props: Readonly<{
  pool: NewsroomPoolKind
  state: CandidatePoolState
  selection: NewsroomSelection
  onSelectReal: (pool: NewsroomPoolKind, index: number, id: string) => void
  onRetry: (pool: NewsroomPoolKind) => void
  resolveText: NewsroomResolveText
}>): ReactElement {
  const { pool, state, selection, onSelectReal, onRetry, resolveText: t } = props
  const isMaterial = pool === 'material'
  const title = t(newsroomKey(isMaterial ? 'pool.materialTitle' : 'pool.viewTitle'))
  const sub = t(newsroomKey(isMaterial ? 'pool.materialSub' : 'pool.viewSub'))
  const meta = state.state === 'real' && state.items.length > 0
    ? t(newsroomKey('pool.meta'), { N: state.items.length })
    : ''
  return (
    <div className={`panel cand-panel${isMaterial ? ' mat-panel' : ' view-panel'}`}>
      <div className="panel-h">
        <h2>{title} <span>{sub}</span></h2>
        <div className="meta">{meta}</div>
      </div>
      <div className="cand-list" id={isMaterial ? 'matPool' : 'viewPool'}>
        {state.state === 'loading' ? (
          <LoadingState label={t(newsroomKey('loading'))} size="sm" />
        ) : state.state === 'error' ? (
          isMaterial ? (
            <StateView
              state="error"
              reasonCode="unreadable"
              size="sm"
              action={{ labelKey: 'ui.state.action.retry', onSelect: () => { onRetry('material') } }}
              productReason={{ key: 'pages.weMedia.newsroom.pool.materialError', resolve: t }}
            />
          ) : (
            <StateView
              state="error"
              reasonCode="unreadable"
              size="sm"
              action={{ labelKey: 'ui.state.action.retry', onSelect: () => { onRetry('view') } }}
              productReason={{ key: 'pages.weMedia.newsroom.pool.viewError', resolve: t }}
            />
          )
        ) : state.items.length === 0 ? (
          isMaterial ? (
            <StateView
              state="empty"
              reasonCode="nothing-in-window"
              size="sm"
              productReason={{ key: 'pages.weMedia.newsroom.pool.materialEmpty', resolve: t }}
            />
          ) : (
            <StateView
              state="empty"
              reasonCode="nothing-in-window"
              size="sm"
              productReason={{ key: 'pages.weMedia.newsroom.pool.viewEmpty', resolve: t }}
            />
          )
        ) : (
          <RealCards pool={pool} items={state.items} selection={selection} onSelectReal={onSelectReal} resolveText={t} />
        )}
      </div>
    </div>
  )
}

/** 候选两池（S2 起只读真实数据；加载/空/读不到三态，空态用平台 StateView empty）。 */
export function CandidatePools(props: CandidatePoolsProps): ReactElement {
  const { material, view, selection, onSelectReal, onRetry, resolveText } = props
  return (
    <div className="cand-row">
      <Panel pool="material" state={material} selection={selection} onSelectReal={onSelectReal} onRetry={onRetry} resolveText={resolveText} />
      <Panel pool="view" state={view} selection={selection} onSelectReal={onSelectReal} onRetry={onRetry} resolveText={resolveText} />
    </div>
  )
}
