import type { ReactElement } from 'react'

import { CandidateDetailRealBody } from './CandidateDetailRealBody'
import { CandidatePools } from './CandidatePools'
import { PostDetailPanel } from './PostDetailPanel'
import { PublishedPanel } from './PublishedPanel'
import { StagePanel } from './StagePanel'
import { WritingPanel } from './WritingPanel'
import { usePrefersReducedMotion } from './newsroomMotion'
import type { NewsroomResolveText } from './newsroomModel'
import type { NewsroomTime } from './newsroomTime'
import type { NewsroomReads } from './useNewsroomReads'
import type { PostGenDetailClient } from '../read/postGenDetailClient'
import type { CandidateDetailResult } from '../../contracts/candidate'

export type NewsroomBodyProps = Readonly<{
  reads: NewsroomReads
  resolveText: NewsroomResolveText
  time: NewsroomTime
  postGenDetail?: PostGenDetailClient
  candidateClient?: Readonly<{ detail: (id: string) => Promise<CandidateDetailResult> }>
}>

/**
 * 设计 `.main`（舞台 + 中列三行 + 详情）：页面宿主与殿里 surface 共用同一份。
 * S1 起只消费真实读口状态；没有 3.6s 定时器、没有静态数组兜底。
 */
export function NewsroomBody(props: NewsroomBodyProps): ReactElement {
  const { reads, resolveText, time, postGenDetail, candidateClient } = props
  const reducedMotion = usePrefersReducedMotion()
  const selectedPool = reads.selection.kind === 'candidate' ? reads.candidatePools[reads.selection.pool] : undefined
  return (
    <div
      className="we-newsroom-body we-nr-body"
      data-run-state={reads.runtime.state}
      data-paused={reads.active ? 'false' : 'true'}
    >
      <div className="main">
        <StagePanel
          runtime={reads.runtime}
          resolveText={resolveText}
          reducedMotion={reducedMotion}
          paused={!reads.active}
          onRetryRuntime={reads.retryRuntime}
          workLogs={reads.workLogs}
          onRetryWorkLogs={reads.retryWorkLogs}
          time={time}
        />
        <section className="mid">
          <WritingPanel
            state={reads.writing}
            {...(reads.selectedId === undefined ? {} : { selectedId: reads.selectedId })}
            onSelect={reads.onSelectWriting}
            onRetry={reads.retryBoard}
            resolveText={resolveText}
            time={time}
          />
          <CandidatePools
            material={reads.candidatePools.material}
            view={reads.candidatePools.view}
            selection={reads.selection}
            onSelectReal={reads.onSelectRealCandidate}
            onRetry={reads.retryCandidatePool}
            resolveText={resolveText}
            onStartCandidate={reads.startCandidateDirect}
            onDeleteCandidate={reads.deleteCandidate}
            onRefreshCandidatePools={reads.refreshCandidatePools}
            onRefreshNewsroomAfterStart={reads.refreshNewsroomAfterStart}
          />
          <PublishedPanel
            state={reads.published}
            counts={reads.board.state === 'ready' ? reads.board.counts : { drafting: 0, ready: 0, published: 0 }}
            {...(reads.selectedId === undefined ? {} : { selectedId: reads.selectedId })}
            sendingIds={reads.sendingIds}
            sendErrors={reads.sendErrors}
            onSelect={reads.onSelectPublished}
            onSend={reads.sendPost}
            onRetry={reads.retryBoard}
            resolveText={resolveText}
            time={time}
          />
        </section>
        <section className={`panel detail${reads.selection.kind === 'candidate' ? ' is-candidate' : ''}`} id="detail">
          {reads.selection.kind === 'candidate' ? (
            <CandidateDetailRealBody
              state={reads.candidateDetail}
              pool={reads.selection.pool}
              index={reads.selection.index}
              total={selectedPool?.state === 'real' ? selectedPool.items.length : reads.selection.index + 1}
              resolveText={resolveText}
              time={time}
              onRetry={reads.retryCandidateDetail}
            />
          ) : (
            <PostDetailPanel
              view={reads.detail}
              detailsEntry
              {...(postGenDetail === undefined ? {} : { detailClient: postGenDetail })}
              {...(candidateClient === undefined ? {} : { candidateClient })}
              onRetry={reads.detail.state === 'board-unavailable' ? reads.retryBoard : reads.retryDetail}
              resolveText={resolveText}
              time={time}
            />
          )}
        </section>
      </div>
    </div>
  )
}
