import type { ReactElement } from 'react'

import { helpTrigger } from '@platform/ui/components/popover'
import { LoadingState } from '@platform/ui/components/loading'
import { StateView } from '@platform/ui/components/state'

import type { CandidateBoardRow, CandidateValidityState } from '../../contracts/candidate'
import {
  canWriteText,
  isRejectedIntake,
  isUserProvider,
  lifeClassOf,
  lifeText,
  poolMetaCounts,
  poolNumberText,
  poolReadNoText,
  poolStateText,
  providerKindText,
  providerWhoText,
  sourceTextOf,
  validityText,
  type NewsroomLife
} from './newsroomCandidateModel'
import { NEWSROOM_DEMO_CANDIDATES } from './newsroomDemoCandidates'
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
  onSelect: (pool: NewsroomPoolKind, index: number, reason?: 'not-wired' | 'empty') => void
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

function DemoCards(props: Readonly<{
  pool: NewsroomPoolKind
  selection: NewsroomSelection
  onSelect: (pool: NewsroomPoolKind, index: number, reason?: 'not-wired' | 'empty') => void
  reason: 'not-wired' | 'empty'
  resolveText: NewsroomResolveText
}>): ReactElement {
  const { pool, selection, onSelect, reason, resolveText: t } = props
  const items = pool === 'material' ? NEWSROOM_DEMO_CANDIDATES.pools.material : NEWSROOM_DEMO_CANDIDATES.pools.view
  const isActive = (index: number): boolean =>
    selection.kind === 'candidate' && selection.pool === pool && selection.id === undefined && selection.index === index
  return (
    <>
      {items.map((item, index) => {
        const rejected = isRejectedIntake(item.intake)
        const active = isActive(index)
        const state = rejected ? poolReadNoText(t) : poolStateText(pool, t)
        const src: string | null = 'src' in item && typeof item.src === 'string' ? item.src : null
        return (
          <button
            key={`${pool}-${index}`}
            type="button"
            className={`cand${rejected ? ' rejected' : ''}${active ? ' active' : ''}`}
            aria-pressed={active}
            data-pool={pool}
            data-i={index}
            onClick={() => { onSelect(pool, index, reason) }}
          >
            <div className="cand-top">
              <span className="cand-no">{poolNumberText(pool, index, t)}</span>
              <span className={`cand-st${pool === 'view' ? ' pick' : ''}`}>{state}</span>
            </div>
            <div className="cand-text">{item.text}</div>
            <div className="cand-by">
              <span className="k">{t(newsroomKey('pool.provider.label'))}</span>
              <span className="who">{providerWhoText(item.by, t)}</span>
              <span className={`kind-tag t-${item.by}`}>{providerKindText(item.by, t)}</span>
            </div>
            <div className="cand-intake">
              <span className="k">{t(newsroomKey('pool.intake.label'))}</span>
              <span className={`w${rejected ? ' no' : ''}`}>{canWriteText(item.intake.canWrite, t)}</span>
              <span className="ttl">{t(newsroomKey('pool.intake.validityValue'), { ttl: validityText(item.intake.validity, t) })}</span>
              <span className={`life ${lifeClassOf(item.intake.life)}`}>{lifeText(item.intake.life, t)}</span>
            </div>
            {isUserProvider(item.by) ? (
              <div className="cand-ureq">
                <span className="k">{t(newsroomKey('pool.ureq.label'))}</span>
                <span className="v">{t(newsroomKey('pool.ureq.cardValue'))}</span>
              </div>
            ) : null}
            {pool === 'material' ? (
              <div className="cand-src">
                <span className="k">{t(newsroomKey('pool.sourceLabel'))}</span>
                <span className={`v${src === null ? ' none' : ''}`}>{src ?? t(newsroomKey('pool.sourceNone'))}</span>
              </div>
            ) : null}
          </button>
        )
      })}
    </>
  )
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
  onSelect: (pool: NewsroomPoolKind, index: number, reason?: 'not-wired' | 'empty') => void
  onSelectReal: (pool: NewsroomPoolKind, index: number, id: string) => void
  onRetry: (pool: NewsroomPoolKind) => void
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>): ReactElement {
  const { pool, state, selection, onSelect, onSelectReal, onRetry, resolveText: t, time } = props
  const isMaterial = pool === 'material'
  const title = t(newsroomKey(isMaterial ? 'pool.materialTitle' : 'pool.viewTitle'))
  const sub = t(newsroomKey(isMaterial ? 'pool.materialSub' : 'pool.viewSub'))
  const demoCounts = poolMetaCounts(NEWSROOM_DEMO_CANDIDATES, pool)
  const meta = state.state === 'real'
    ? t(newsroomKey('pool.meta'), { stored: state.counts.writable, total: state.counts.total })
    : state.state === 'sample'
      ? t(newsroomKey('pool.demoMeta'), { stored: demoCounts.stored, total: demoCounts.total })
      : ''
  return (
    <div className={`panel cand-panel${isMaterial ? ' mat-panel' : ' view-panel'}`}>
      <div className="panel-h">
        <h2>{title} <span>{sub}</span></h2>
        <div className="meta">{meta}</div>
      </div>
      {state.state === 'sample' ? (
        <div className="cand-note" data-reason={state.reason}>
          <span>{t(newsroomKey('pool.demoBadge'))}</span>
          {helpTrigger({ text: state.reason === 'empty' ? t(newsroomKey('pool.demoEmptyLabel')) : t(newsroomKey('pool.demoNote')) })}
        </div>
      ) : null}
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
        ) : state.state === 'sample' ? (
          <DemoCards pool={pool} reason={state.reason} selection={selection} onSelect={onSelect} resolveText={t} />
        ) : (
          <RealCards pool={pool} items={state.items} selection={selection} onSelectReal={onSelectReal} resolveText={t} time={time} />
        )}
      </div>
    </div>
  )
}

/** 候选素材 / 候选观点两池：每池独立 加载/读不到/真实/示例；真实为空或未接入才显示带标注示例。 */
export function CandidatePools(props: CandidatePoolsProps): ReactElement {
  const { material, view, selection, onSelect, onSelectReal, onRetry, resolveText, time } = props
  return (
    <div className="cand-row" id="candRow">
      <Panel
        pool="material"
        state={material}
        selection={selection}
        onSelect={onSelect}
        onSelectReal={onSelectReal}
        onRetry={onRetry}
        resolveText={resolveText}
        time={time}
      />
      <Panel
        pool="view"
        state={view}
        selection={selection}
        onSelect={onSelect}
        onSelectReal={onSelectReal}
        onRetry={onRetry}
        resolveText={resolveText}
        time={time}
      />
    </div>
  )
}
