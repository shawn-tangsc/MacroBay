import { useEffect, useMemo, useState, type ReactElement } from 'react'

import type { WorkLogDetail } from '@platform/agent-hall'

import type { PostRunSource } from '../../contracts/postRunSource'
import { createPostRunSourceClient } from '../read/postRunSourceClient'
import { PostDetailPanel } from '../newsroom/PostDetailPanel'
import {
  NEWSROOM_STEPS,
  postDetailFromSource,
  type NewsroomResolveText,
  type PostDetailView
} from '../newsroom/newsroomModel'
import { useNewsroomTime } from '../newsroom/newsroomTime'

import '../newsroom/newsroom.css'
import './postGenNewsroomDetail.css'

export type PostGenNewsroomDetailProps = Readonly<{
  detail: WorkLogDetail
  resolveText: NewsroomResolveText
  /** 板块行非 drafting/published 或没有帖子行时保留现有八块内容。 */
  fallback: ReactElement
  /** 用例可注入单帖读口；不传走真实 postRunSource。 */
  readSource?: (workKey: string) => Promise<PostRunSource | null>
  /** 用例可直接喂一份已读到的帖子快照（null＝没有板块行）。 */
  source?: PostRunSource | null
}>

type ReadState =
  | Readonly<{ state: 'loading' }>
  | Readonly<{ state: 'ready'; source: PostRunSource }>
  | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'error' }>

function activeStepOf(detail: WorkLogDetail): number {
  const latest = detail.items.at(-1)
  if (latest === undefined || latest.status !== 'running') return -1
  const payload = latest.payload
  if (payload === null || typeof payload !== 'object') return -1
  const raw = payload.currentStep
  if (raw === null || typeof raw !== 'object') return -1
  const step = raw as Record<string, unknown>
  if (typeof step.index !== 'number' || !Number.isInteger(step.index)) return -1
  if (step.index < 0 || step.index >= NEWSROOM_STEPS.length) return -1
  return step.index
}

/**
 * 殿里巳蛇「生成帖子」详情的新内容：复用 TaskDetailDrawer 内容槽，渲染同一个 PostDetailPanel。
 * 只读真实板块行；没有板块行（source null）或不是 drafting/published 时回退旧八块（信息不丢）。
 */
export function PostGenNewsroomDetail(props: PostGenNewsroomDetailProps): ReactElement {
  const { detail, resolveText: t, fallback, readSource, source } = props
  const time = useNewsroomTime()
  const client = useMemo(() => createPostRunSourceClient(), [])
  const injected = source !== undefined
  const [readState, setReadState] = useState<ReadState>(() => {
    if (source === undefined) return { state: 'loading' }
    return source === null ? { state: 'missing' } : { state: 'ready', source }
  })
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (injected) return undefined
    let alive = true
    setReadState({ state: 'loading' })
    const read = readSource ?? client.postRunSource
    Promise.resolve().then(() => read(detail.workKey)).then((next) => {
      if (!alive) return
      setReadState(next === null ? { state: 'missing' } : { state: 'ready', source: next })
    }).catch(() => { if (alive) setReadState({ state: 'error' }) })
    return () => { alive = false }
  }, [client, detail.workKey, injected, readSource, reload])

  const retry = (): void => { setReload((value) => value + 1) }

  if (readState.state === 'missing') return fallback
  if (readState.state === 'error') {
    const view: PostDetailView = { state: 'error' }
    return (
      <div className="we-newsroom we-nr-host-detail">
        <PostDetailPanel view={view} onRetry={retry} resolveText={t} time={time} />
      </div>
    )
  }
  if (readState.state === 'loading') {
    const view: PostDetailView = { state: 'loading' }
    return (
      <div className="we-newsroom we-nr-host-detail">
        <PostDetailPanel view={view} onRetry={retry} resolveText={t} time={time} />
      </div>
    )
  }
  const post = postDetailFromSource(readState.source)
  if (post === undefined) return fallback
  const view: PostDetailView = { state: 'post', post, activeStep: activeStepOf(detail) }
  return (
    <div className="we-newsroom we-nr-host-detail">
      <PostDetailPanel view={view} onRetry={retry} resolveText={t} time={time} />
    </div>
  )
}
