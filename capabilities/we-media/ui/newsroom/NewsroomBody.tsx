import { useEffect, useState, type ReactElement } from 'react'

import { CandidateDetailBody } from './CandidateDetailBody'
import { CandidatePools } from './CandidatePools'
import { PostDetailPanel } from './PostDetailPanel'
import { PublishedPanel } from './PublishedPanel'
import { StagePanel } from './StagePanel'
import { WritingPanel } from './WritingPanel'
import { usePrefersReducedMotion } from './newsroomMotion'
import {
  NEWSROOM_STEPS,
  featuredPostOf,
  type NewsroomPoolKind,
  type NewsroomResolveText,
  type NewsroomSelection,
  type NewsroomStaticPost,
  type NewsroomStaticSnapshot
} from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'

const STEP_INTERVAL_MS = 3600

export type NewsroomBodyProps = Readonly<{
  snapshot: NewsroomStaticSnapshot
  resolveText: NewsroomResolveText
  time: NewsroomTime
}>

/**
 * 设计 `.main`（舞台 + 中列三行 + 详情）：页面宿主与殿里 surface 共用同一份。
 * 静态阶段按设计 3.6s 步进；卸载与减少动效下定时器清理干净。
 */
export function NewsroomBody(props: NewsroomBodyProps): ReactElement {
  const { snapshot, resolveText, time } = props
  const reducedMotion = usePrefersReducedMotion()
  const [stepIndex, setStepIndex] = useState(0)
  const [selection, setSelection] = useState<NewsroomSelection>(() => {
    const initial = featuredPostOf(snapshot)
    return initial === undefined ? { kind: 'none' } : { kind: 'published', id: initial.id }
  })

  useEffect(() => {
    if (reducedMotion) return undefined
    const id = setInterval(() => {
      setStepIndex((previous) => (previous + 1) % NEWSROOM_STEPS.length)
    }, STEP_INTERVAL_MS)
    return () => { clearInterval(id) }
  }, [reducedMotion])

  const selectCandidate = (pool: NewsroomPoolKind, index: number): void => {
    setSelection({ kind: 'candidate', pool, index })
  }
  const selectWriting = (post: NewsroomStaticPost): void => {
    setSelection({ kind: 'writing', id: post.id })
  }
  const selectPublished = (post: NewsroomStaticPost): void => {
    setSelection({ kind: 'published', id: post.id })
  }

  return (
    <div className="we-newsroom-body we-nr-body">
      <div className="main">
        <StagePanel
          snapshot={snapshot}
          stepIndex={stepIndex}
          resolveText={resolveText}
          reducedMotion={reducedMotion}
        />
        <section className="mid">
          <CandidatePools
            snapshot={snapshot}
            selection={selection}
            onSelect={selectCandidate}
            resolveText={resolveText}
          />
          <WritingPanel
            snapshot={snapshot}
            selection={selection}
            onSelect={selectWriting}
            resolveText={resolveText}
            time={time}
          />
          <PublishedPanel
            snapshot={snapshot}
            selection={selection}
            onSelect={selectPublished}
            resolveText={resolveText}
            time={time}
          />
        </section>
        <section className="panel detail" id="detail">
          {selection.kind === 'candidate' ? (
            <CandidateDetailBody
              snapshot={snapshot}
              pool={selection.pool}
              index={selection.index}
              resolveText={resolveText}
            />
          ) : (
            <PostDetailPanel
              snapshot={snapshot}
              selection={selection}
              stepIndex={stepIndex}
              resolveText={resolveText}
              time={time}
            />
          )}
        </section>
      </div>
    </div>
  )
}
