import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'

import { Button } from 'antd'
import { Info } from 'lucide-react'

import type { WorkLogDetail } from '@platform/agent-hall'
import { Drawer } from '@platform/ui/components/drawer'
import { LoadingState } from '@platform/ui/components/loading'
import { RefreshStaleLine } from './RefreshStaleLine'
import { StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import { PostGenerationDetailContent } from '../postGenerationDetail/PostGenerationDetailContent'
import { POST_GEN_DETAIL_COPY_KEYS } from '../postGenerationDetail/postGenerationDetailCopyKeys'
import { createCandidateClient } from '../read/candidateClient'
import { createPostGenDetailClient, type PostGenDetailClient } from '../read/postGenDetailClient'
import type { CandidateDetail, CandidateDetailResult } from '../../contracts/candidate'
import { CandidateScoreBasis } from './CandidateScoreBasis'
import {
  newsroomKey,
  showGroupName,
  type NewsroomPostDetail,
  type NewsroomResolveText,
  type PostDetailView
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

export type PostDetailPanelProps = Readonly<{
  view: PostDetailView
  onRetry: () => void
  resolveText: NewsroomResolveText
  time: NewsroomTime
  /** 用例/嵌入可注入帖子详情抽屉读口；不传走 agentHall.detail/copy。 */
  detailClient?: PostGenDetailClient
  /** 仅 Newsroom 页面/抽屉宿主传 true；殿 TaskDetailDrawer 内的同一组件不传（禁止抽屉叠抽屉）。 */
  detailsEntry?: boolean
  /** 评分依据读口（按该单主内容候选 id）；用例可注入，不传走候选读口 IPC。 */
  candidateClient?: Readonly<{ detail: (id: string) => Promise<CandidateDetailResult> }>
}>

type DrawerState =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'error' }>
  | Readonly<{ state: 'empty' }>
  | Readonly<{ state: 'ready'; detail: WorkLogDetail; texts: readonly (string | null)[] }>

function writerTextOf(post: NewsroomPostDetail, t: NewsroomResolveText): string {
  return post.writerName === undefined
    ? t(newsroomKey('detail.writerLine'))
    : t(newsroomKey('detail.writerValue'), { name: post.writerName })
}

function chipsOf(t: NewsroomResolveText, time: NewsroomTime, post: NewsroomPostDetail): ReactElement {
  if (post.boardState === 'published' || post.boardState === 'ready') {
    const ready = post.boardState === 'ready'
    return (
      <div className="detail-chips">
        <span className={`chip${ready ? ' ready' : ''}`}>{t(newsroomKey(ready ? 'detail.chipReady' : 'detail.chipPublished'))}</span>
        <span className="chip">{t(newsroomKey('detail.chipUpdated'), { time: time.instant(post.updatedAt) })}</span>
        {showGroupName(post.groupName) ? <span className="chip">{post.groupName}</span> : null}
        <span className="chip">{t(newsroomKey('detail.chipWords'), { n: post.bodyChars })}</span>
      </div>
    )
  }
  return (
    <div className="detail-chips">
      <span className="chip live">{t(newsroomKey('detail.chipWriting'))}</span>
      <span className="chip">{t(newsroomKey('detail.chipUpdated'), { time: time.instant(post.updatedAt) })}</span>
      <span className="chip">{t(newsroomKey('detail.chipId'), { id: post.id })}</span>
      <span className="chip">{t(newsroomKey('detail.chipWords'), { n: post.bodyChars })}</span>
    </div>
  )
}

/**
 * 帖子详情块（在编 / 已发）——独立、宿主无关：只渲染 `.detail-body` 内容，外壳由宿主负责。
 * 页面第三列套 `.panel.detail`；殿 `postgen` 内容槽直接复用它。
 */
export function PostDetailPanel(props: PostDetailPanelProps): ReactElement {
  const { view, onRetry, resolveText: t, time, detailClient: injectedClient, detailsEntry = false, candidateClient: injectedCandidateClient } = props
  const detailClient = useMemo(() => injectedClient ?? createPostGenDetailClient(), [injectedClient])
  const injectedCandidateDetail = injectedCandidateClient?.detail
  const candidateDetail = useMemo(
    () => injectedCandidateDetail ?? createCandidateClient().detail,
    [injectedCandidateDetail]
  )
  const language = useShellLanguage()
  const post = view.state === 'post' ? view.post : undefined
  const postId = post?.id
  const primaryCandidateId = post?.primaryCandidateId
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerReload, setDrawerReload] = useState(0)
  const [drawer, setDrawer] = useState<DrawerState>({ state: 'loading' })
  const [candidateBasis, setCandidateBasis] = useState<CandidateDetail | undefined>(undefined)
  const basisCandidateIdRef = useRef<string | undefined>(undefined)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const wasOpenRef = useRef(false)
  const hasRecord = detailsEntry && postId !== undefined && postId.startsWith('postgen:')

  useEffect(() => {
    if (drawerOpen) {
      wasOpenRef.current = true
      return
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false
      triggerRef.current?.focus()
    }
  }, [drawerOpen])

  useEffect(() => {
    if (!drawerOpen || postId === undefined) return undefined
    let alive = true
    setDrawer({ state: 'loading' })
    const load = async (): Promise<void> => {
      const read = await detailClient.readDetail(postId)
      if (!alive) return
      if (read.state !== 'available') {
        setDrawer({ state: 'error' })
        return
      }
      const latest = read.detail.items.at(-1)
      if (latest === undefined || latest.payload === undefined || latest.payload === null) {
        setDrawer({ state: 'empty' })
        return
      }
      const copy = await detailClient.resolveCopy(language, POST_GEN_DETAIL_COPY_KEYS)
      if (!alive) return
      if (copy.state !== 'available' || !copy.texts.some((text) => typeof text === 'string' && text.trim() !== '')) {
        setDrawer({ state: 'error' })
        return
      }
      setDrawer({ state: 'ready', detail: read.detail, texts: copy.texts })
    }
    void load().catch(() => { if (alive) setDrawer({ state: 'error' }) })
    return () => { alive = false }
  }, [drawerOpen, drawerReload, postId, language, detailClient])

  useEffect(() => {
    if (primaryCandidateId === undefined) {
      basisCandidateIdRef.current = undefined
      setCandidateBasis(undefined)
      return undefined
    }
    let alive = true
    // 仅换候选 id 时先清旧依据；同候选重读（读口变化/父重渲染）保留已有内容，避免闪空。
    if (basisCandidateIdRef.current !== primaryCandidateId) {
      basisCandidateIdRef.current = primaryCandidateId
      setCandidateBasis(undefined)
    }
    Promise.resolve().then(() => candidateDetail(primaryCandidateId)).then((read) => {
      if (!alive) return
      setCandidateBasis(read.state === 'available' && read.candidate !== null ? read.candidate : undefined)
    }).catch(() => { if (alive) setCandidateBasis(undefined) })
    return () => { alive = false }
  }, [primaryCandidateId, candidateDetail])

  const drawerResolveText = useCallback((key: string, params?: Readonly<Record<string, string | number>>): string => {
    if (drawer.state !== 'ready') return ''
    const index = POST_GEN_DETAIL_COPY_KEYS.indexOf(key)
    const raw = index < 0 ? null : drawer.texts[index]
    if (typeof raw !== 'string') return t(newsroomKey('dash'))
    if (params === undefined) return raw
    return raw.replace(/\{(\w+)\}/gu, (whole, name: string) => (params[name] === undefined ? whole : String(params[name])))
  }, [drawer, t])

  const closeDrawer = useCallback((): void => { setDrawerOpen(false) }, [])
  if (view.state === 'empty') {
    return (
      <div className="detail-body detail-state">
        <StateView
          state="empty"
          reasonCode="nothing-in-window"
          size="sm"
          productReason={{ key: 'pages.weMedia.newsroom.detail.empty', resolve: t }}
        />
      </div>
    )
  }
  if (view.state === 'loading') {
    return (
      <div className="detail-body detail-state">
        <LoadingState label={t(newsroomKey('loading'))} size="sm" />
      </div>
    )
  }
  if (view.state === 'board-unavailable') {
    return (
      <div className="detail-body detail-state">
        <StateView
          state="error"
          reasonCode="unreadable"
          size="sm"
          action={{ labelKey: 'ui.state.action.retry', onSelect: onRetry }}
          productReason={{ key: 'pages.weMedia.newsroom.detail.listError', resolve: t }}
        />
      </div>
    )
  }
  if (view.state === 'error') {
    return (
      <div className="detail-body detail-state">
        <StateView
          state="error"
          reasonCode="unreadable"
          size="sm"
          action={{ labelKey: 'ui.state.action.retry', onSelect: onRetry }}
          productReason={{ key: 'pages.weMedia.newsroom.detail.detailError', resolve: t }}
        />
      </div>
    )
  }
  const postView = view.post
  const drafting = postView.boardState === 'drafting'
  const ready = postView.boardState === 'ready'
  const titleEmpty = postView.title.trim() === ''
  const bodyEmpty = postView.bodyText.trim() === ''
  const groupName = showGroupName(postView.groupName) ? postView.groupName : undefined
  const title = titleEmpty
    ? (drafting ? (groupName ?? t(newsroomKey('detail.titleEmpty'))) : t(newsroomKey('detail.untitled')))
    : postView.title
  const bodyText = bodyEmpty
    ? t(newsroomKey(drafting && titleEmpty ? 'detail.bodyEmpty' : 'detail.bodyEmptyBody'))
    : postView.bodyText
  return (
    <>
      <div className="detail-body">
        {view.refreshStale === true ? <RefreshStaleLine resolveText={t} onRetry={onRetry} /> : null}
        <div className="detail-head">
          <div className="kicker">{t(newsroomKey(drafting ? 'detail.kickerWriting' : ready ? 'detail.kickerReady' : 'detail.kickerPublished'))}</div>
          {hasRecord ? (
            <Button
              ref={triggerRef}
              type="text"
              size="small"
              className="detail-details"
              onClick={() => { setDrawerOpen(true) }}
            >
              <Info size={14} aria-hidden="true" className="lucide" />
              <span>{t(newsroomKey('detailDetails.open'))}</span>
            </Button>
          ) : null}
        </div>
        <h3>{title}</h3>
        {chipsOf(t, time, postView)}
        <div className="section">
          <h4>{t(newsroomKey(drafting ? 'detail.sectionBody' : 'detail.sectionBodyFinal'))}</h4>
          {drafting ? <p className="muted">{bodyText}</p> : <pre>{bodyText}</pre>}
        </div>
        <div className="section">
          <h4>{t(newsroomKey('detail.sectionWriter'))}</h4>
          <p className="muted">{writerTextOf(postView, t)}</p>
        </div>
        {candidateBasis === undefined ? null : (
          <CandidateScoreBasis candidate={candidateBasis} resolveText={t} time={time} />
        )}
      </div>
      {hasRecord && postId !== undefined ? (
        <Drawer
          open={drawerOpen}
          onClose={closeDrawer}
          size="large"
          side="right"
          header="titled"
          contentPadding="default"
          titleKey={newsroomKey('detailDetails.title')}
          resolveText={(key) => t(key)}
          mode="modal"
          destroyOnHidden
        >
          <div className="post-detail-drawer" id="postGenDetailDrawer">
            {drawer.state === 'loading' ? (
              <LoadingState label={t(newsroomKey('detailDetails.loading'))} size="sm" />
            ) : drawer.state === 'error' ? (
              <StateView
                state="error"
                reasonCode="unreadable"
                size="sm"
                action={{ labelKey: 'ui.state.action.retry', onSelect: () => { setDrawerReload((value) => value + 1) } }}
                productReason={{ key: 'pages.weMedia.newsroom.detailDetails.error', resolve: t }}
              />
            ) : drawer.state === 'empty' ? (
              <StateView
                state="empty"
                reasonCode="nothing-in-window"
                size="sm"
                productReason={{ key: 'pages.weMedia.newsroom.detailDetails.empty', resolve: t }}
              />
            ) : (
              <PostGenerationDetailContent detail={drawer.detail} resolveText={drawerResolveText} />
            )}
          </div>
        </Drawer>
      ) : null}
    </>
  )
}
