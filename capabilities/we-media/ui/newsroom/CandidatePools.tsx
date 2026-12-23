import type { ReactElement } from 'react'

import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'

import type { CandidateBoardRow, CandidateValidityState } from '../../contracts/candidate'
import {
  canWriteText,
  lifeClassOf,
  lifeText,
  poolNumberText,
  poolReadNoText,
  poolStateText,
  sourceTextOf,
  type NewsroomLife
} from './newsroomCandidateModel'
import {
  newsroomKey,
  type CandidatePoolState,
  type NewsroomPoolKind,
  type NewsroomResolveText,
  type NewsroomSelection
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type CandidatePoolsProps = Readonly<{
  material: CandidatePoolState
  view: CandidatePoolState
  selection: NewsroomSelection
  onSelectReal: (pool: NewsroomPoolKind, index: number, id: string) => void
  onRetry: (pool: NewsroomPoolKind) => void
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>

function isoOf(ms: number): string {
  return new Date(ms).toISOString()
}

function lifeOf(state: CandidateValidityState): NewsroomLife {
  if (state === 'ok') return 'ok'
  if (state === 'soon') return 'soon'
  if (state === 'gone') return 'gone'
  return 'no'
}

function readinessOf(row: CandidateBoardRow): 'rejected' | 'pooled' {
  return row.status === 'rejected' || row.canWrite === 'unwritable' ? 'rejected' : 'pooled'
}

function realValidityText(row: CandidateBoardRow, t: NewsroomResolveText, time: NewsroomTime): string {
  if (row.validityKind === 'duration' && row.validityHours !== undefined) {
    return t(newsroomKey('pool.validityHours'), { n: row.validityHours })
  }
  if (row.validityKind === 'until_next_release') {
    return row.validUntil === undefined
      ? t(newsroomKey('pool.validity.nextData'))
      : t(newsroomKey('pool.validityUntil'), { time: time.instant(isoOf(row.validUntil)) })
  }
  return t(newsroomKey('pool.validity.none'))
}

function RealCards(props: Readonly<{
  pool: NewsroomPoolKind
  items: readonly CandidateBoardRow[]
  selection: NewsroomSelection
  onSelectReal: (pool: NewsroomPoolKind, index: number, id: string) => void
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>): ReactElement {
  const { pool, items, selection, onSelectReal, resolveText: t, time } = props
  return (
    <>
      {items.map((row, index) => {
        const rejected = readinessOf(row) === 'rejected'
        const active = selection.kind === 'candidate' && selection.pool === pool && selection.id === row.id
        const state = rejected ? poolReadNoText(t) : poolStateText(pool, t)
        const life = lifeOf(row.validityState)
        const title = row.text.trim() !== '' ? row.text : (row.title ?? row.url ?? '')
        const userRequest = row.userRequest !== undefined && row.userRequest.trim() !== '' ? row.userRequest : undefined
        return (
          <button
            key={row.id}
            type="button"
            className={`cand${rejected ? ' rejected' : ''}${active ? ' active' : ''}`}
            aria-pressed={active}
            data-pool={pool}
            data-i={index}
            onClick={() => { onSelectReal(pool, index, row.id) }}
          >
            <div className="cand-top">
              <span className="cand-no">{poolNumberText(pool, index, t)}</span>
              <span className={`cand-st${pool === 'view' ? ' pick' : ''}`}>{state}</span>
            </div>
            <div className="cand-text">{title}</div>
            <div className="cand-by">
              <span className="k">{t(newsroomKey('pool.provider.label'))}</span>
              <span className="who">{row.providerLabel !== '' ? row.providerLabel : t(newsroomKey('pool.providerMissing'))}</span>
              <span className={`kind-tag t-${row.contentKind}`}>{t(newsroomKey(`pool.content.${row.contentKind}`))}</span>
            </div>
            <div className="cand-intake">
              <span className="k">{t(newsroomKey('pool.intake.label'))}</span>
              <span className={`w${rejected ? ' no' : ''}`}>{canWriteText(row.canWrite === 'writable' ? 'yes' : 'no', t)}</span>
              <span className="ttl">{t(newsroomKey('pool.intake.validityValue'), { ttl: realValidityText(row, t, time) })}</span>
              <span className={`life ${lifeClassOf(life)}`}>{lifeText(life, t)}</span>
            </div>
            {userRequest !== undefined ? (
              <div className="cand-ureq">
                <span className="k">{t(newsroomKey('pool.ureq.label'))}</span>
                <span className="v">{userRequest}</span>
              </div>
            ) : null}
            <div className="cand-src">
              <span className="k">{t(newsroomKey('pool.sourceLabel'))}</span>
              <span className={`v${row.sourceState === 'absent' ? ' none' : ''}`}>{sourceTextOf(row, t)}</span>
            </div>
            <div className="cand-meta">
              <span>{t(newsroomKey('pool.enteredAt'), { time: time.instant(isoOf(row.enteredAt)) })}</span>
              {row.sourcePublishedAt === undefined ? null : (
                <span>{t(newsroomKey('pool.sourceTime'), { time: time.instant(isoOf(row.sourcePublishedAt)) })}</span>
              )}
            </div>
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
  time: NewsroomTime
}>): ReactElement {
  const { pool, state, selection, onSelectReal, onRetry, resolveText: t, time } = props
  const isMaterial = pool === 'material'
  const title = t(newsroomKey(isMaterial ? 'pool.materialTitle' : 'pool.viewTitle'))
  const sub = t(newsroomKey(isMaterial ? 'pool.materialSub' : 'pool.viewSub'))
  const meta = state.state === 'real' && state.items.length > 0
    ? t(newsroomKey('pool.meta'), { stored: state.counts.writable, total: state.counts.total })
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
          <RealCards pool={pool} items={state.items} selection={selection} onSelectReal={onSelectReal} resolveText={t} time={time} />
        )}
      </div>
    </div>
  )
}

/** 候选两池（S2 起只读真实数据；加载/空/读不到三态，空态用平台 StateView empty）。 */
export function CandidatePools(props: CandidatePoolsProps): ReactElement {
  const { material, view, selection, onSelectReal, onRetry, resolveText, time } = props
  return (
    <div className="cand-row">
      <Panel pool="material" state={material} selection={selection} onSelectReal={onSelectReal} onRetry={onRetry} resolveText={resolveText} time={time} />
      <Panel pool="view" state={view} selection={selection} onSelectReal={onSelectReal} onRetry={onRetry} resolveText={resolveText} time={time} />
    </div>
  )
}
