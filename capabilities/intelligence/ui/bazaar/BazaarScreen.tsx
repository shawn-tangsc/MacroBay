import { useEffect, useMemo, useState, type ReactElement } from 'react'

import { usePageActive } from '@platform/ui/shell/PageActivationContext'
import { resolveStateViewText } from '@platform/ui/components/state'

import {
  bazaarHotTopicKey,
  bazaarNextSelectionAfterHotRefresh,
  bazaarTopHotTopics,
  buildBazaarDeckItems,
  type BazaarNewsItem,
  type BazaarDeckItem,
  type BazaarResolveText,
  type BazaarSelection,
  type BazaarWindowId
} from './bazaarModel'
import { useDocumentVisible, usePrefersReducedMotion } from './bazaarMotion'
import type { BazaarBloggerPost } from './bloggersModel'
import { useBazaarLiveData, type BazaarBloggerClient, type BazaarLiveBoardClient, type BazaarLiveClient } from './useBazaarLiveData'
import type { BazaarSquadClient } from './useBazaarLiveData'
import { bazaarBloggerCollectionMeta, type BazaarSourceHealthClient } from './bazaarSourceHealth'
import { bazaarFailureReason } from './bazaarLiveData'
import { newsSentimentClient } from '../read/newsSentimentClient'
import { squareHotTopicsBoardClient } from '../read/squareHotTopicsBoardClient'
import { monkeySquadStatusClient } from '../read/monkeySquadStatusClient'
import { intelligenceAgentRoles } from '../../agents/roles'
import type { BazaarTime } from './bazaarTime'
import { BazaarTopBar } from './BazaarTopBar'
import { BloggersPanel } from './BloggersPanel'
import { DetailPanel } from './DetailPanel'
import { HotTopicsPanel } from './HotTopicsPanel'
import { NewsFlowPanel } from './NewsFlowPanel'
import { StagePanel } from './StagePanel'

import './bazaar.css'

export type BazaarScreenProps = Readonly<{
  resolveText: BazaarResolveText
  time: BazaarTime
  /** 真实读口（默认走能力自持 client；测试可注入）。 */
  client?: BazaarLiveClient
  boardClient?: BazaarLiveBoardClient
  bloggerClient?: BazaarBloggerClient
  squadClient?: BazaarSquadClient
  sourceHealthClient?: BazaarSourceHealthClient
  /** 把设计 `.top` 与正文一起渲染进 `.app`（页面与抽屉正文都用它；`SideDrawer` 只出平台标题行）。 */
  includeTopBar?: boolean
  /** 顶栏外层标签：入口需要避免 `<header>` 语义/嵌套时传 `div`。 */
  topBarAs?: 'header' | 'div'
  /** 抽屉里的平台标题已是 h2，品牌标题降为非 heading（视觉不变）；页面形态保留 h1。 */
  brandHeading?: 'h1' | 'div'
  /** 仅页面形态传（产品页挂设置中心宿主并传回调）；抽屉不传，顶栏不出齿轮。 */
  onOpenSettings?: () => void
}>

type DeckState = Readonly<{
  index: number
  leaving: BazaarDeckItem | undefined
  /** 每次推进递增；离场/进场节点靠它唯一（单条 deck 也不撞 key）。 */
  transition: number
}>

const DECK_INTERVAL_MS = 3400

/**
 * 申猴 · 情报黑市 — 整屏正文（顶栏 + 左舞台 + 中热点/舆情 + 右详情）。
 *
 * 真实阶段：列表/详情/热点/巡榜分别走能力读口；加载/失败/空态按块落位。
 * 开页即原稿 v1 动效；减少动效或页签不活动时停轮播/粒子/特征动画。
 */
export function BazaarScreen(props: BazaarScreenProps): ReactElement {
  const {
    resolveText, time, includeTopBar = false, topBarAs = 'header', brandHeading = 'h1',
    client = newsSentimentClient, boardClient = squareHotTopicsBoardClient, bloggerClient, squadClient = monkeySquadStatusClient,
    sourceHealthClient, onOpenSettings
  } = props
  const pageActive = usePageActive()
  const reducedMotion = usePrefersReducedMotion()
  const visible = useDocumentVisible()
  const active = pageActive && visible
  const [selection, setSelection] = useState<BazaarSelection>({ kind: 'none' })
  /** 博主帖选中快照：feed 刷新丢了该 id 时详情仍用点击时那条，不清空。 */
  const [bloggerSnapshot, setBloggerSnapshot] = useState<BazaarBloggerPost | undefined>(undefined)
  const [windowId, setWindowId] = useState<BazaarWindowId>('all')
  const [deck, setDeck] = useState<DeckState>({ index: 0, leaving: undefined, transition: 0 })

  const selectedNewsId = selection.kind === 'news' ? selection.id : null
  const live = useBazaarLiveData({
    client,
    boardClient,
    ...(bloggerClient === undefined ? {} : { bloggerClient }),
    squadClient,
    ...(sourceHealthClient === undefined ? {} : { sourceHealthClient }),
    windowId,
    selectedNewsId,
    active,
    time
  })

  const selectedBloggerId = selection.kind === 'blogger' ? selection.id : null
  const selectedBlogger = selectedBloggerId === null
    ? undefined
    : live.bloggers.items.find((post) => post.id === selectedBloggerId)
      ?? (bloggerSnapshot?.id === selectedBloggerId ? bloggerSnapshot : undefined)
  const selectBlogger = (id: string): void => {
    const post = live.bloggers.items.find((item) => item.id === id)
    setSelection({ kind: 'blogger', id })
    if (post !== undefined) setBloggerSnapshot(post)
  }

  const newsSorted = live.news.items
  const collectionMeta = bazaarBloggerCollectionMeta(live.collectionHealth, time)
  const hotSorted = useMemo(() => bazaarTopHotTopics(live.hot.items), [live.hot.items])
  const bloggersAvailable = live.bloggers.state === 'available'
  const deckItems = useMemo(
    () => buildBazaarDeckItems(newsSorted, hotSorted, bloggersAvailable ? live.bloggers.items : []),
    [newsSorted, hotSorted, bloggersAvailable, live.bloggers.items]
  )

  useEffect(() => {
    if (selection.kind !== 'none') return
    if (live.news.state === 'loading') return
    const firstNews = live.news.state === 'available' ? live.news.items[0] : undefined
    if (firstNews !== undefined) {
      setSelection({ kind: 'news', id: firstNews.id })
      return
    }
    if (live.hot.state === 'available' && hotSorted[0] !== undefined) {
      setSelection({ kind: 'hot', hotKey: bazaarHotTopicKey(hotSorted[0]), rank: hotSorted[0].rank })
    }
  }, [live.news, live.hot, hotSorted, selection.kind])

  // 当前榜刷新后：选中热点按稳定身份校验；被淘汰/换题 → 退出选中并回退到首条可用项；
  // 同话题换 rank 跟随；加载中/读失败不算淘汰、不清选中。
  useEffect(() => {
    const next = bazaarNextSelectionAfterHotRefresh({
      selection,
      hotState: live.hot.state,
      hotSorted,
      newsState: live.news.state,
      newsSorted
    })
    if (next !== undefined) setSelection(next)
  }, [selection, live.hot.state, hotSorted, live.news.state, newsSorted])

  useEffect(() => {
    setDeck({ index: 0, leaving: undefined, transition: 0 })
  }, [deckItems])

  useEffect(() => {
    if (reducedMotion || !active || deckItems.length === 0) return undefined
    const length = deckItems.length
    const interval = setInterval(() => {
      setDeck((previous) => ({
        index: (previous.index + 1) % length,
        leaving: deckItems[previous.index % length],
        transition: previous.transition + 1
      }))
    }, DECK_INTERVAL_MS)
    return () => { clearInterval(interval) }
  }, [reducedMotion, active, deckItems])

  useEffect(() => {
    if (deck.leaving === undefined) return undefined
    const timer = setTimeout(() => {
      setDeck((previous) => ({ ...previous, leaving: undefined }))
    }, 650)
    return () => { clearTimeout(timer) }
  }, [deck.leaving])

  const runningItems = live.news.items.filter((item) => item.autoAnalysis?.state === 'pending' && item.autoAnalysis.runStatus === 'running')
  const newsRunning = runningItems.length > 0
  const authorNameOfRunningItem = (item: BazaarNewsItem): string => {
    const auto = item.autoAnalysis
    if (auto?.authorAgentId === undefined || auto.authorName === undefined) return ''
    return (auto.authorName[time.language] ?? auto.authorName['zh-CN'] ?? auto.authorName['en-US'] ?? '').trim()
  }
  // 全部 running 行作者都可识别才带 who；存在未知作者 running 行时用通用「正在分析」，不冒充具体作者。
  const allRunningIdentified = runningItems.length > 0
    && runningItems.every((item) => item.autoAnalysis?.authorAgentId !== undefined && authorNameOfRunningItem(item) !== '')
  const runningAuthorIds = allRunningIdentified ? [...new Set(runningItems.flatMap((item) => [item.autoAnalysis!.authorAgentId!]))].sort((left, right) => {
    const orderOf = (agentId: string): number => {
      const role = intelligenceAgentRoles.find((candidate) => candidate.agentId === agentId)
      return role === undefined ? Number.MAX_SAFE_INTEGER : Number(role.order)
    }
    return orderOf(left) - orderOf(right) || left.localeCompare(right)
  }) : []
  const runningAuthorNames = runningAuthorIds.flatMap((agentId) => {
    const item = runningItems.find((candidate) => candidate.autoAnalysis?.authorAgentId === agentId)
    const name = item === undefined ? '' : authorNameOfRunningItem(item)
    return name === '' ? [] : [name]
  })
  const runningWho = runningAuthorNames.length === 0
    ? ''
    : (() => {
      try {
        // zh-CN narrow conjunction = 「白尾、朱尾」；en-US = 「Baiwei, Zhuwei」（语义分隔由语言环境决定）
        return new Intl.ListFormat(time.locale, { style: 'narrow', type: 'conjunction' }).format(runningAuthorNames)
      } catch {
        return runningAuthorNames.join(' / ')
      }
    })()
  const hasSelectable = (live.news.state === 'available' && live.news.items.length > 0)
    || (live.hot.state === 'available' && hotSorted.length > 0)
    || (live.bloggers.state === 'available' && live.bloggers.items.length > 0)
  const nothingReadable = live.news.state === 'unavailable' || live.hot.state === 'unavailable'
  const failureTexts = {
    unreadable: resolveStateViewText(time.language, 'ui.state.error.reason.unreadable'),
    needsRestart: resolveStateViewText(time.language, 'ui.state.error.reason.needs-restart')
  }
  const listFailure = bazaarFailureReason({ reason: live.news.reason, message: live.news.message }, failureTexts)
  const hotFailure = bazaarFailureReason({ message: live.hot.message }, failureTexts)
  const patrolFailure = bazaarFailureReason({ message: live.patrol.message }, failureTexts)
  const detailFailure = bazaarFailureReason({ message: live.detail.message }, failureTexts)
  const bloggersFailure = bazaarFailureReason({ reason: live.bloggers.reason, message: live.bloggers.reason }, failureTexts)
  const squadFailureReason = failureTexts.unreadable

  const main = (
    <div className="main">
      <StagePanel
        reducedMotion={reducedMotion}
        deckItems={deckItems}
        deckIndex={deck.index}
        leaving={deck.leaving}
        transition={deck.transition}
        active={active}
        hotCapturedAt={live.hot.capturedAt ?? ''}
        squad={live.squad}
        squadFailureReason={squadFailureReason}
        onRetrySquad={live.retrySquad}
        resolveText={resolveText}
        time={time}
      />
      <section className={live.bloggers.state === 'hidden' ? 'mid mid--no-bloggers' : 'mid'}>
        <HotTopicsPanel
          items={hotSorted}
          state={live.hot.state}
          capturedAt={live.hot.capturedAt}
          expired={live.hot.expired}
          failureReason={hotFailure.reason}
          onRetry={live.retryHot}
          selectedHotKey={selection.kind === 'hot' ? selection.hotKey : null}
          onSelect={(hot) => setSelection({ kind: 'hot', hotKey: bazaarHotTopicKey(hot), rank: hot.rank })}
          resolveText={resolveText}
          time={time}
        />
        <NewsFlowPanel
          items={live.news.items}
          state={live.news.state}
          newestAt={live.news.newestAt}
          window={windowId}
          onWindowChange={setWindowId}
          selectedId={selection.kind === 'news' ? selection.id : null}
          onSelect={(id) => setSelection({ kind: 'news', id })}
          onRetry={live.retryNews}
          failureReason={listFailure.reason}
          failureNeedsRestart={listFailure.needsRestart}
          resolveText={resolveText}
          time={time}
        />
        {live.bloggers.state === 'hidden' ? null : (
          <BloggersPanel
            feed={live.bloggers}
            collectionMeta={collectionMeta}
            failureReason={bloggersFailure.reason}
            failureNeedsRestart={bloggersFailure.needsRestart}
            onRetry={live.retryBloggers}
            resolveText={resolveText}
            time={time}
            selectedId={selectedBloggerId}
            onSelect={selectBlogger}
          />
        )}
      </section>
      <DetailPanel
        selection={selection}
        hotTopics={hotSorted}
        hotCapturedAt={live.hot.capturedAt}
        patrol={live.patrol}
        newsDetail={live.detail}
        hasSelectable={hasSelectable}
        listsLoading={live.news.state === 'loading' || live.hot.state === 'loading'}
        nothingReadable={nothingReadable}
        onRetryPatrol={live.retryPatrol}
        onRetryNewsDetail={live.retryDetail}
        patrolFailureReason={patrolFailure.reason}
        detailFailureReason={detailFailure.reason}
        bloggerPost={selectedBlogger}
        resolveText={resolveText}
        time={time}
      />
    </div>
  )

  if (includeTopBar) {
    return (
      <div className="mi-bz-screen">
        <div className="app">
          <BazaarTopBar
            resolveText={resolveText}
            as={topBarAs}
            brandHeading={brandHeading}
            running={newsRunning}
            runningWho={runningWho}
            {...(onOpenSettings === undefined ? {} : { onOpenSettings })}
          />
          {main}
        </div>
      </div>
    )
  }
  return <div className="mi-bz-screen">{main}</div>
}

export type BazaarPageProps = Readonly<{
  resolveText: BazaarResolveText
  time: BazaarTime
  client?: BazaarLiveClient
  boardClient?: BazaarLiveBoardClient
  bloggerClient?: BazaarBloggerClient
  squadClient?: BazaarSquadClient
  sourceHealthClient?: BazaarSourceHealthClient
  topBarAs?: 'header' | 'div'
  onOpenSettings?: () => void
}>

/** 整页宿主形态（页面宿主将来可用）：同一份 BazaarScreen + 自有容器与顶栏。 */
export function BazaarPage(props: BazaarPageProps): ReactElement {
  const { resolveText, time, topBarAs = 'header', client, boardClient, bloggerClient, squadClient, sourceHealthClient, onOpenSettings } = props
  return (
    <div className="mi-bazaar mi-bazaar-page">
      <BazaarScreen
        resolveText={resolveText}
        time={time}
        {...(client === undefined ? {} : { client })}
        {...(boardClient === undefined ? {} : { boardClient })}
        {...(bloggerClient === undefined ? {} : { bloggerClient })}
        {...(squadClient === undefined ? {} : { squadClient })}
        {...(sourceHealthClient === undefined ? {} : { sourceHealthClient })}
        includeTopBar
        topBarAs={topBarAs}
        {...(onOpenSettings === undefined ? {} : { onOpenSettings })}
      />
    </div>
  )
}
