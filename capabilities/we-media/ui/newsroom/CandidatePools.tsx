import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactElement } from 'react'

import { ContextMenu, type MenuAnchor } from '@platform/ui/components/menu'
import { LoadingState } from '@platform/ui/components/loading'
import { RefreshStaleLine } from './RefreshStaleLine'
import { StateView } from '@platform/ui/components/state'
import { useToast } from '@platform/ui/components/toast'

import type { CandidateBoardRow } from '../../contracts/candidate'
import type { CandidatePoolDeleteResult } from '../../contracts/candidateWrite'
import type { CandidateDirectStartResult } from '../read/newsroomReadClient'
import {
  candidateChannelOf,
  candidateSourceTagOf,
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
  /** §9.12 候选卡右键「生成帖子」直起单。 */
  onStartCandidate: (candidateId: string) => Promise<CandidateDirectStartResult>
  /** §9.53 候选卡右键「删除」。 */
  onDeleteCandidate: (candidateId: string) => Promise<CandidatePoolDeleteResult>
  onRefreshCandidatePools: () => void
  onRefreshNewsroomAfterStart: () => void
}>

type MenuTarget = Readonly<{
  pool: NewsroomPoolKind
  candidateId: string
  index: number
  anchor: MenuAnchor
  triggerEl: HTMLElement
}>

type PendingFocus = Readonly<{ pool: NewsroomPoolKind; candidateId: string; index: number }>

function validScore(score: unknown): score is number {
  return typeof score === 'number' && Number.isInteger(score) && score >= 0 && score <= 100
}

function topBarGenerationButtonOf(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return document.querySelector<HTMLElement>('.we-newsroom .pills .ant-btn, .we-nr-top .pills .ant-btn')
}

function cardButtonOf(pool: NewsroomPoolKind, index: number): HTMLElement | null {
  if (typeof document === 'undefined') return null
  return document.querySelector<HTMLElement>(`button.cand[data-pool="${pool}"][data-i="${index}"]`)
}

function RealCards(props: Readonly<{
  pool: NewsroomPoolKind
  items: readonly CandidateBoardRow[]
  selection: NewsroomSelection
  pendingIds: ReadonlySet<string>
  onSelectReal: (pool: NewsroomPoolKind, index: number, id: string) => void
  onOpenMenu: (pool: NewsroomPoolKind, candidateId: string, index: number, anchor: MenuAnchor, triggerEl: HTMLElement) => void
  resolveText: NewsroomResolveText
}>): ReactElement {
  const { pool, items, selection, pendingIds, onSelectReal, onOpenMenu, resolveText: t } = props
  const openFromPoint = (event: MouseEvent<HTMLButtonElement>, candidateId: string, index: number): void => {
    event.preventDefault()
    onOpenMenu(pool, candidateId, index, { x: event.clientX, y: event.clientY }, event.currentTarget)
  }
  const openFromKeyboard = (event: KeyboardEvent<HTMLButtonElement>, candidateId: string, index: number): void => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    onOpenMenu(pool, candidateId, index, { x: rect.left, y: rect.bottom + 4 }, event.currentTarget)
  }
  return (
    <>
      {items.map((row, index) => {
        const active = selection.kind === 'candidate' && selection.pool === pool && selection.id === row.id
        const using = row.status === 'picked'
        const state = using ? t(newsroomKey('pool.stateUsing')) : poolStateText(pool, t)
        const sourceTag = candidateSourceTagOf(row)
        const channel = candidateChannelOf(row)
        const sourceTagText = sourceTag !== undefined
          ? t(newsroomKey(`pool.sourceTag.${sourceTag}`))
          : channel === undefined ? undefined : t(newsroomKey(`pool.channel.${channel}`))
        const title = row.text.trim() !== '' ? row.text : (row.title ?? row.url ?? '')
        const userRequest = row.userRequest !== undefined && row.userRequest.trim() !== '' ? row.userRequest : undefined
        return (
          <button
            key={row.id}
            type="button"
            className={`cand${active ? ' active' : ''}${using ? ' is-using' : ''}`}
            aria-pressed={active}
            aria-busy={pendingIds.has(row.id) ? true : undefined}
            data-pool={pool}
            data-i={index}
            onClick={() => { onSelectReal(pool, index, row.id) }}
            onContextMenu={(event) => { openFromPoint(event, row.id, index) }}
            onKeyDown={(event) => { openFromKeyboard(event, row.id, index) }}
          >
            <div className="cand-top">
              <span className="cand-no">{poolNumberText(pool, index, t)}</span>
              {validScore(row.score)
                ? <span className="cand-score">{t(newsroomKey('pool.score.tag'), { n: row.score })}</span>
                : <span className="cand-score is-unrated">{t(newsroomKey('pool.score.unrated'))}</span>}
              {sourceTagText === undefined ? null : (
                <span className="cand-channel">{sourceTagText}</span>
              )}
              <span className={`cand-st${using ? ' using' : pool === 'view' ? ' pick' : ''}`}>{state}</span>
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
  pendingIds: ReadonlySet<string>
  onSelectReal: (pool: NewsroomPoolKind, index: number, id: string) => void
  onOpenMenu: (pool: NewsroomPoolKind, candidateId: string, index: number, anchor: MenuAnchor, triggerEl: HTMLElement) => void
  onRetry: (pool: NewsroomPoolKind) => void
  resolveText: NewsroomResolveText
}>): ReactElement {
  const { pool, state, selection, pendingIds, onSelectReal, onOpenMenu, onRetry, resolveText: t } = props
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
      {state.state === 'real' && state.refreshStale === true
        ? <RefreshStaleLine resolveText={t} onRetry={() => { onRetry(pool) }} />
        : null}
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
          <RealCards
            pool={pool}
            items={state.items}
            selection={selection}
            pendingIds={pendingIds}
            onSelectReal={onSelectReal}
            onOpenMenu={onOpenMenu}
            resolveText={t}
          />
        )}
      </div>
    </div>
  )
}

/** 候选两池（真实数据只读 + 候选卡右键「生成帖子」§9.12）。 */
export function CandidatePools(props: CandidatePoolsProps): ReactElement {
  const {
    material, view, selection, onSelectReal, onRetry, resolveText: t,
    onStartCandidate, onDeleteCandidate, onRefreshCandidatePools, onRefreshNewsroomAfterStart
  } = props
  const toast = useToast()
  const [menu, setMenu] = useState<MenuTarget | null>(null)
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set())
  const pendingRef = useRef<Set<string>>(new Set())
  const pendingFocusRef = useRef<PendingFocus | null>(null)

  const closeMenu = useCallback((): void => {
    const target = menu
    if (target === null) return
    setMenu(null)
    const active = document.activeElement
    const menuEl = document.querySelector('[data-context-menu]')
    const focusInMenu = active instanceof HTMLElement && menuEl !== null && menuEl.contains(active)
    if (focusInMenu || active === null || active === document.body) {
      if (target.triggerEl.isConnected) target.triggerEl.focus({ preventScroll: true })
      else topBarGenerationButtonOf()?.focus({ preventScroll: true })
    }
  }, [menu])

  const runDirect = useCallback(async (
    candidateId: string,
    pool: NewsroomPoolKind,
    index: number
  ): Promise<void> => {
    if (pendingRef.current.has(candidateId)) return
    pendingRef.current.add(candidateId)
    setPendingIds(new Set(pendingRef.current))
    let result: CandidateDirectStartResult
    try {
      result = await onStartCandidate(candidateId)
    } catch {
      result = { ok: false, code: 'failed' }
    }
    pendingRef.current.delete(candidateId)
    setPendingIds(new Set(pendingRef.current))
    const code = result.code
    const retry = {
      labelKey: newsroomKey('action.retry'),
      onSelect: () => { void runDirect(candidateId, pool, index) }
    }
    if (code === 'started') {
      toast.success({ titleKey: newsroomKey('candMenu.started'), resolveText: t })
      pendingFocusRef.current = { pool, candidateId, index }
      onRefreshNewsroomAfterStart()
      return
    }
    if (code === 'gone') {
      toast.info({ titleKey: newsroomKey('candMenu.picked'), resolveText: t })
      pendingFocusRef.current = { pool, candidateId, index }
      onRefreshCandidatePools()
      return
    }
    if (code === 'expired') {
      toast.info({ titleKey: newsroomKey('candMenu.expired'), resolveText: t })
      pendingFocusRef.current = { pool, candidateId, index }
      onRefreshCandidatePools()
      return
    }
    if (code === 'unusable') {
      toast.info({ titleKey: newsroomKey('candMenu.unusable'), resolveText: t })
      return
    }
    if (code === 'not-wired') {
      toast.danger({ titleKey: newsroomKey('candMenu.notWired'), resolveText: t, action: retry })
      return
    }
    toast.danger({ titleKey: newsroomKey('candMenu.failed'), resolveText: t, action: retry })
  }, [onRefreshCandidatePools, onRefreshNewsroomAfterStart, onStartCandidate, t, toast])

  const runDelete = useCallback(async (
    candidateId: string,
    pool: NewsroomPoolKind,
    index: number
  ): Promise<void> => {
    if (pendingRef.current.has(candidateId)) return
    pendingRef.current.add(candidateId)
    setPendingIds(new Set(pendingRef.current))
    let result: CandidatePoolDeleteResult
    try {
      result = await onDeleteCandidate(candidateId)
    } catch {
      result = { ok: false, code: 'failed' }
    }
    pendingRef.current.delete(candidateId)
    setPendingIds(new Set(pendingRef.current))
    const code = result.code
    const retry = {
      labelKey: newsroomKey('action.retry'),
      onSelect: () => { void runDelete(candidateId, pool, index) }
    }
    if (code === 'discarded') {
      toast.success({ titleKey: newsroomKey('candMenu.deleted'), resolveText: t })
      pendingFocusRef.current = { pool, candidateId, index }
      onRefreshCandidatePools()
      return
    }
    if (code === 'gone' || code === 'expired') {
      toast.info({ titleKey: newsroomKey('candMenu.deleteGone'), resolveText: t })
      pendingFocusRef.current = { pool, candidateId, index }
      onRefreshCandidatePools()
      return
    }
    if (code === 'using') {
      toast.info({ titleKey: newsroomKey('candMenu.deletePicked'), resolveText: t })
      onRefreshCandidatePools()
      return
    }
    if (code === 'not-wired') {
      toast.danger({ titleKey: newsroomKey('candMenu.deleteNotWired'), resolveText: t, action: retry })
      return
    }
    toast.danger({ titleKey: newsroomKey('candMenu.deleteFailed'), resolveText: t, action: retry })
  }, [onDeleteCandidate, onRefreshCandidatePools, t, toast])

  // 刷新后目标离池：把焦点移到同池同位置下一张 → 上一张 → 另一池首张 → 顶栏生成帖子按钮。
  useEffect(() => {
    const pending = pendingFocusRef.current
    if (pending === null) return
    const poolState = pending.pool === 'material' ? material : view
    if (poolState.state === 'loading') return
    if (poolState.state === 'error') {
      pendingFocusRef.current = null
      topBarGenerationButtonOf()?.focus({ preventScroll: true })
      return
    }
    if (poolState.items.some((item) => item.id === pending.candidateId)) return
    pendingFocusRef.current = null
    const nextIndex = poolState.items[pending.index] !== undefined
      ? pending.index
      : (pending.index - 1 >= 0 && poolState.items[pending.index - 1] !== undefined ? pending.index - 1 : undefined)
    if (nextIndex !== undefined) {
      cardButtonOf(pending.pool, nextIndex)?.focus({ preventScroll: true })
      return
    }
    const otherPool: NewsroomPoolKind = pending.pool === 'material' ? 'view' : 'material'
    const otherState = otherPool === 'material' ? material : view
    if (otherState.state === 'real' && otherState.items.length > 0) {
      cardButtonOf(otherPool, 0)?.focus({ preventScroll: true })
      return
    }
    topBarGenerationButtonOf()?.focus({ preventScroll: true })
  }, [material, view])

  // 打开期间滚动即关，不留在旧坐标。
  useEffect(() => {
    if (menu === null) return undefined
    const onScroll = (): void => { closeMenu() }
    window.addEventListener('scroll', onScroll, true)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('scroll', onScroll, true)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [menu, closeMenu])

  // 刷新后目标不在同池（或读不到）即关，不悬空指着已消失的卡。
  useEffect(() => {
    if (menu === null) return
    const state = menu.pool === 'material' ? material : view
    if (state.state === 'loading') return
    if (state.state === 'error' || !state.items.some((item) => item.id === menu.candidateId)) closeMenu()
  }, [material, view, menu, closeMenu])

  const openMenu = useCallback((
    pool: NewsroomPoolKind,
    candidateId: string,
    index: number,
    anchor: MenuAnchor,
    triggerEl: HTMLElement
  ): void => {
    setMenu({ pool, candidateId, index, anchor, triggerEl })
  }, [])

  const menuPending = menu !== null && pendingIds.has(menu.candidateId)
  const menuState = menu === null ? undefined : (menu.pool === 'material' ? material : view)
  const menuUsing = menuState?.state === 'real'
    && menuState.items.some((item) => item.id === menu?.candidateId && item.status === 'picked')
  return (
    <div className="cand-row">
      <Panel
        pool="material"
        state={material}
        selection={selection}
        pendingIds={pendingIds}
        onSelectReal={onSelectReal}
        onOpenMenu={openMenu}
        onRetry={onRetry}
        resolveText={t}
      />
      <Panel
        pool="view"
        state={view}
        selection={selection}
        pendingIds={pendingIds}
        onSelectReal={onSelectReal}
        onOpenMenu={openMenu}
        onRetry={onRetry}
        resolveText={t}
      />
      <ContextMenu
        open={menu !== null}
        anchor={menu?.anchor ?? null}
        items={[
          {
            key: 'generate',
            labelKey: newsroomKey('candMenu.generate'),
            ...(menuPending || menuUsing ? { disabled: true } : {})
          },
          {
            key: 'delete',
            labelKey: newsroomKey(menuUsing ? 'candMenu.deleteUsing' : 'candMenu.delete'),
            tone: 'danger',
            ...(menuPending || menuUsing ? { disabled: true } : {})
          }
        ]}
        ariaLabelKey={newsroomKey('candMenu.aria')}
        onSelect={(key) => {
          if (menu === null || menuPending || menuUsing) return
          if (key === 'generate') {
            void runDirect(menu.candidateId, menu.pool, menu.index)
            return
          }
          if (key === 'delete') void runDelete(menu.candidateId, menu.pool, menu.index)
        }}
        onClose={closeMenu}
        resolveText={(key) => t(key)}
      />
    </div>
  )
}
