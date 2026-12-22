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
  /** 原稿 v1 默认即忙碌动效；内部 prop 保留供以后接真实任务信号，界面不提供开关。 */
  busy?: boolean
  /** 把设计 `.top` 与正文一起渲染进 `.app`（页面与抽屉正文都用它；`SideDrawer` 只出平台标题行）。 */
  includeTopBar?: boolean
  /** 顶栏外层标签：入口需要避免 `<header>` 语义/嵌套时传 `div`。 */
  topBarAs?: 'header' | 'div'
  /** 抽屉里的平台标题已是 h2，品牌标题降为非 heading（视觉不变）；页面形态保留 h1。 */
  brandHeading?: 'h1' | 'div'
}>

type DeckState = Readonly<{
  index: number
  leaving: BazaarDeckItem | undefined
  /** 每次推进递增；离场/进场节点与 DeputyTerminal 的 key 都靠它唯一（单条 deck 也不撞 key）。 */
  transition: number
}>

const DECK_INTERVAL_MS = 3400

/**
 * 申猴 · 情报黑市 — 整屏正文（顶栏 + 左舞台 + 中热点/舆情 + 右详情）。
 *
 * 页面形态与殿里 surface 共用本组件：`SideDrawer` 的标题行归壳，设计 `.top` 与正文同在本屏内。
 * 默认（`busy=true`）就是原稿 v1 动效：轮播、打字、粒子网、状态语与顶栏 BUSY；`busy=false` 只留给
 * 以后接真实任务信号时使用，界面没有开关。减少动效或页签不活动时停轮播/打字/粒子。
 */
export function BazaarScreen(props: BazaarScreenProps): ReactElement {
  const {
    snapshot, resolveText, time, busy = true, includeTopBar = false,
    topBarAs = 'header', brandHeading = 'h1'
  } = props
  const pageActive = usePageActive()
  const reducedMotion = usePrefersReducedMotion()
  const visible = useDocumentVisible()
  const active = pageActive && visible
  const newsSorted = useMemo(() => sortNewsByPublished(snapshot.news), [snapshot])
  const hotSorted = useMemo(() => sortHotByRank(snapshot.hotTopics), [snapshot])
  const deckItems = useMemo(() => buildBazaarDeckItems(newsSorted, hotSorted), [newsSorted, hotSorted])
  const [selection, setSelection] = useState<BazaarSelection>(() => bazaarInitialSelection(newsSorted))
  const [windowId, setWindowId] = useState<BazaarWindowId>('all')
  const [deck, setDeck] = useState<DeckState>({ index: 0, leaving: undefined, transition: 0 })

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
        transition: previous.transition + 1
      }))
    }, DECK_INTERVAL_MS)
    return () => { clearInterval(interval) }
  }, [busy, reducedMotion, active, deckItems])

  useEffect(() => {
    if (deck.leaving === undefined) return undefined
    const timer = setTimeout(() => {
      setDeck((previous) => ({ ...previous, leaving: undefined }))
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
        transition={deck.transition}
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
          <BazaarTopBar
            busy={busy}
            resolveText={resolveText}
            time={time}
            active={active}
            as={topBarAs}
            brandHeading={brandHeading}
          />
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
  topBarAs?: 'header' | 'div'
}>

/** 整页宿主形态（页面宿主将来可用）：同一份 BazaarScreen + 自有容器与顶栏。 */
export function BazaarPage(props: BazaarPageProps): ReactElement {
  const { snapshot, resolveText, time, busy = true, topBarAs = 'header' } = props
  return (
    <div className={`mi-bazaar mi-bazaar-page${busy ? '' : ' is-idle'}`} data-task={busy ? 'busy' : 'idle'}>
      <BazaarScreen
        snapshot={snapshot}
        resolveText={resolveText}
        time={time}
        busy={busy}
        includeTopBar
        topBarAs={topBarAs}
      />
    </div>
  )
}
