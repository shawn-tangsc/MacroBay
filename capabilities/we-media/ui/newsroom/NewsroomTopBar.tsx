import type { ReactElement } from 'react'

import { HallPostGenerationButton } from '@platform/agent-hall/desktop/HallPostGenerationButton'
import { LoadingSpinner } from '@platform/ui/components/loading'

import snakeOrb from './assets/snake-orb.png'
import {
  newsroomKey,
  type NewsroomBoardState,
  type NewsroomResolveText,
  type NewsroomRuntimeView
} from './newsroomModel'

export type NewsroomTopBarProps = Readonly<{
  board: NewsroomBoardState
  runtime: NewsroomRuntimeView
  resolveText: NewsroomResolveText
  paused?: boolean
  /** 页面宿主用 div 避免嵌套 header；抽屉/独立屏默认 header。 */
  as?: 'header' | 'div'
}>

/** 顶栏：品牌 + 两枚药丸（运行态 / 发帖库计数）+ 生成帖子按钮（复用平台组件）。加载与读不到时不写 0；时钟已按用户 04:14 去掉。 */
export function NewsroomTopBar(props: NewsroomTopBarProps): ReactElement {
  const { board, runtime, resolveText: t, paused = false, as: Tag = 'header' } = props

  const runtimePill = runtime.state === 'loading'
    ? <div className="pill" aria-label={t(newsroomKey('loading'))}><LoadingSpinner size="sm" /></div>
    : runtime.state === 'running'
      ? <div className="pill live">{t(newsroomKey('pill.busy'), { n: runtime.count })}</div>
      : runtime.state === 'idle'
        ? <div className="pill">{t(newsroomKey('pill.idle'))}</div>
        : <div className="pill">{t(newsroomKey('pill.runUnavailable'))}</div>

  const sourcePill = board.state === 'loading'
    ? <div className="pill" aria-label={t(newsroomKey('loading'))}><LoadingSpinner size="sm" /></div>
    : board.state === 'ready' && board.refreshStale !== true
      ? <div className="pill">{t(newsroomKey('pill.source'), { drafting: board.counts.drafting, ready: board.counts.ready, published: board.counts.published })}</div>
      : <div className="pill">{t(newsroomKey('pill.sourceUnavailable'))}</div>

  return (
    <Tag className="top" data-run-state={runtime.state} data-paused={paused}>
      <div className="brand">
        <img className="mark" src={snakeOrb} alt="" aria-hidden="true" />
        <div>
          <h1>{t(newsroomKey('brand.title'))} <em>{t(newsroomKey('brand.badge'))}</em></h1>
          <div className="sub">{t(newsroomKey('brand.sub'))}</div>
        </div>
      </div>
      <div className="pills">
        {runtimePill}
        {sourcePill}
        <HallPostGenerationButton
          busyText={t(newsroomKey('postGeneration.busy'))}
          failedText={t(newsroomKey('postGeneration.failed'))}
          startedText={t(newsroomKey('postGeneration.started'))}
          scoringText={t(newsroomKey('postGeneration.scoring'))}
          label={t(newsroomKey('postGeneration.label'))}
          notWiredText={t(newsroomKey('postGeneration.notWired'))}
          poolEmptyText={t(newsroomKey('postGeneration.poolEmpty'))}
          runningText={t(newsroomKey('postGeneration.running'))}
          unreadableText={t(newsroomKey('postGeneration.unreadable'))}
        />
      </div>
    </Tag>
  )
}
