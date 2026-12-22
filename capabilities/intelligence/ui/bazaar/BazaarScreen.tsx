import { useEffect, useMemo, useState, type ReactElement } from 'react'

import { usePageActive } from '@platform/ui/shell/PageActivationContext'

import {
  bazaarFilterNews,
  bazaarInitialSelection,
  buildBazaarDeckItems,
  sortHotByRank,
  sortNewsByPublished,
  type BazaarDeckItem,
  type BazaarResolveText,
  type BazaarSelection,
  type BazaarStaticSnapshot,
  type BazaarWindowId
} from './bazaarModel'
import { useDocumentVisible, usePrefersReducedMotion } from './bazaarMotion'
import type { BazaarTime } from './bazaarTime'
import { BazaarTopBar } from './BazaarTopBar'
import { DetailPanel } from './DetailPanel'
import { HotTopicsPanel } from './HotTopicsPanel'
import { NewsFlowPanel } from './NewsFlowPanel'
import { StagePanel } from './StagePanel'

import './bazaar.css'

export type BazaarScreenProps = Readonly<{
  snapshot: BazaarStaticSnapshot
  resolveText: BazaarResolveText
  time: BazaarTime
  /** 忙碌态只由真实任务驱动；静态阶段恒为 false（页面不提供任何开关）。 */
  busy?: boolean
  /** 把设计 `.top` 与正文一起渲染进 `.app`（页面与抽屉正文都用它；`SideDrawer` 只出平台标题行）。 */
  includeTopBar?: boolean
}>

type DeckState = Readonly<{
  index: number
  leaving: BazaarDeckItem | undefined
  leavingIndex: number | undefined
}>

const DECK_INTERVAL_MS = 3400

/**
 * 申猴 · 情报黑市 — 整屏正文（顶栏 + 左舞台 + 中热点/舆情 + 右详情）。
 *
 * 页面形态与殿里 surface 共用本组件：`SideDrawer` 的标题行归壳，设计 `.top` 与正文同在本屏内。
 * 空闲态默认全静（只有时钟照走）；忙碌态只在 `busy` 为真时轮播、打字、跑粒子网，页面没有开关。
 */
export function BazaarScreen(props: BazaarScreenProps): ReactElement {
  const { snapshot, resolveText, time, busy = false, includeTopBar = false } = props
  const pageActive = usePageActive()
  const reducedMotion = usePrefersReducedMotion()
  const visible = useDocumentVisible()
  const active = pageActive && visible
  const newsSorted = useMemo(() => sortNewsByPublished(snapshot.news), [snapshot])
  const hotSorted = useMemo(() => sortHotByRank(snapshot.hotTopics), [snapshot])
  const deckItems = useMemo(() => buildBazaarDeckItems(newsSorted, hotSorted), [newsSorted, hotSorted])
  const [selection, setSelection] = useState<BazaarSelection>(() => bazaarInitialSelection(newsSorted))
  const [windowId, setWindowId] = useState<BazaarWindowId>('all')
  const [deck, setDeck] = useState<DeckState>({ index: 0, leaving: undefined, leavingIndex: undefined })

  const nowMs = Date.parse(snapshot.meta.exportedAt)
  const filteredNews = useMemo(
    () => bazaarFilterNews(snapshot.news, windowId, Number.isFinite(nowMs) ? nowMs : Date.now()),
    [snapshot.news, windowId, nowMs]
  )

  useEffect(() => {
    if (!busy || reducedMotion || !active || deckItems.length === 0) return undefined
    const length = deckItems.length
    const interval = setInterval(() => {
      setDeck((previous) => ({
        index: (previous.index + 1) % length,
        leaving: deckItems[previous.index % length],
        leavingIndex: previous.index % length
      }))
    }, DECK_INTERVAL_MS)
    return () => { clearInterval(interval) }
  }, [busy, reducedMotion, active, deckItems])

  useEffect(() => {
    if (deck.leaving === undefined) return undefined
    const timer = setTimeout(() => {
      setDeck((previous) => ({ ...previous, leaving: undefined, leavingIndex: undefined }))
    }, 650)
    return () => { clearTimeout(timer) }
  }, [deck.leaving])

  const main = (
    <div className="main">
      <StagePanel
        busy={busy}
        reducedMotion={reducedMotion}
        deckItems={deckItems}
        deckIndex={deck.index}
        leaving={deck.leaving}
        leavingIndex={deck.leavingIndex}
        active={active}
        hotCapturedAt={snapshot.meta.hotCapturedAt}
        resolveText={resolveText}
        time={time}
      />
      <section className="mid">
        <HotTopicsPanel
          snapshot={snapshot}
          selectedRank={selection.kind === 'hot' ? selection.rank : null}
          onSelect={(rank) => setSelection({ kind: 'hot', rank })}
          resolveText={resolveText}
          time={time}
        />
        <NewsFlowPanel
          snapshot={snapshot}
          items={filteredNews}
          window={windowId}
          onWindowChange={setWindowId}
          selectedId={selection.kind === 'news' ? selection.id : null}
          onSelect={(id) => setSelection({ kind: 'news', id })}
          resolveText={resolveText}
          time={time}
        />
      </section>
      <DetailPanel snapshot={snapshot} selection={selection} resolveText={resolveText} time={time} />
    </div>
  )

  if (includeTopBar) {
    return (
      <div className="mi-bz-screen">
        <div className="app">
          <BazaarTopBar busy={busy} resolveText={resolveText} time={time} active={active} />
          {main}
        </div>
      </div>
    )
  }
  return <div className="mi-bz-screen">{main}</div>
}

export type BazaarPageProps = Readonly<{
  snapshot: BazaarStaticSnapshot
  resolveText: BazaarResolveText
  time: BazaarTime
  busy?: boolean
}>

/** 整页宿主形态（页面宿主将来可用）：同一份 BazaarScreen + 自有容器与顶栏。 */
export function BazaarPage(props: BazaarPageProps): ReactElement {
  const { snapshot, resolveText, time, busy = false } = props
  return (
    <div className={`mi-bazaar mi-bazaar-page${busy ? '' : ' is-idle'}`} data-task={busy ? 'busy' : 'idle'}>
      <BazaarScreen snapshot={snapshot} resolveText={resolveText} time={time} busy={busy} includeTopBar />
    </div>
  )
}
