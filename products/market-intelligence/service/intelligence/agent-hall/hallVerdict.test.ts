import { describe, expect, it } from 'vitest'

import type { PostRunSource } from '../../../contracts/postRunSource'
import { hallVerdictOf, type HallVerdictSources } from './hallVerdict'

const post = (state: string, attempts: ReadonlyArray<{ result: string }> = []): PostRunSource =>
  ({
    post: { state },
    traces: {},
    attempts
  }) as unknown as PostRunSource

function sources(over: Partial<HallVerdictSources> = {}): HallVerdictSources {
  return {
    readPostSource: () => undefined,
    latestItemOf: () => undefined,
    ...over
  }
}

describe('殿行的产品结论端口（主进程）', () => {
  it('发帖单：账上已发布且有 sent → 结论是状态词「已完成」+ ok；工作记录失败 → 双方打架', () => {
    const readPostSource = () => () => post('published', [{ result: 'sent' }])
    const verdict = hallVerdictOf('askbot:p1', sources({ readPostSource, latestItemOf: () => ({ status: 'failed' }) }))
    expect(verdict).toEqual({
      conclusion: { labelKey: 'pages.intelligence.portal.dashboard.workLog.status.succeeded', tone: 'ok' },
      conflict: { labelKey: 'pages.intelligence.portal.dashboard.workLog.hall.accountConflict', tone: 'warn' },
      statusLine: {
        prefixLabelKey: 'pages.intelligence.portal.dashboard.workLog.hall.accountSent',
        detailLabelKey: 'pages.intelligence.portal.dashboard.workLog.hall.accountConflict'
      }
    })
  })

  it('发帖单：账上已发布但工作记录成功 → 不报冲突', () => {
    const readPostSource = () => () => post('published', [{ result: 'sent' }])
    const verdict = hallVerdictOf('askbot:p1', sources({ readPostSource, latestItemOf: () => ({ status: 'succeeded' }) }))
    expect(verdict?.conflict).toBeUndefined()
    expect(verdict?.conclusion?.tone).toBe('ok')
    expect(verdict?.statusLine).toEqual({
      prefixLabelKey: 'pages.intelligence.portal.dashboard.workLog.hall.accountSent'
    })
  })

  it('发帖单：还在写（writing）→ 结论是进行中；帖库里没有这一单 → 不给结论', () => {
    const writing = hallVerdictOf('askbot:p2', sources({ readPostSource: () => () => post('writing') }))
    expect(writing?.conclusion).toEqual({
      labelKey: 'pages.intelligence.portal.dashboard.workLog.status.running',
      tone: 'info'
    })
    expect(writing?.statusLine).toBeUndefined()
    expect(hallVerdictOf('askbot:missing', sources({ readPostSource: () => () => null }))).toBeUndefined()
  })

  it('读不到：读口没装配 / 读口抛错 / 工作记录查不到 → 不编结论、不抛', () => {
    expect(hallVerdictOf('askbot:p1', sources())).toBeUndefined()
    const throwing = sources({
      readPostSource: () => () => {
        throw new Error('boom')
      }
    })
    expect(hallVerdictOf('askbot:p1', throwing)).toBeUndefined()
    // 没有工作记录行也能按账给结论（冲突按 null 状态判 = 不冲突）
    const verdict = hallVerdictOf('askbot:p1', sources({ readPostSource: () => () => post('published', [{ result: 'sent' }]) }))
    expect(verdict).toEqual({
      conclusion: { labelKey: 'pages.intelligence.portal.dashboard.workLog.status.succeeded', tone: 'ok' },
      statusLine: { prefixLabelKey: 'pages.intelligence.portal.dashboard.workLog.hall.accountSent' }
    })
  })

  it('生成帖子：四档结论各对应迁移前那颗药丸（成稿成功 / 进行中 / 本次不写 / 成稿未成）', () => {
    const base = 'pages.intelligence.portal.dashboard.workLog.hall.postRun.outcome'
    const verdict = (status: string, payload?: Record<string, unknown>) =>
      hallVerdictOf('postgen:g1', sources({ latestItemOf: () => ({ status, ...(payload === undefined ? {} : { payload }) }) }))
    expect(verdict('running')?.conclusion).toEqual({ labelKey: `${base}.run`, tone: 'info' })
    expect(verdict('refused')?.conclusion).toEqual({ labelKey: `${base}.refused`, tone: 'warn' })
    expect(verdict('failed', { post: { title: '标题', body: '正文' } })?.conclusion).toEqual({ labelKey: `${base}.ok`, tone: 'ok' })
    expect(verdict('failed', {})?.conclusion).toEqual({ labelKey: `${base}.fail`, tone: 'bad' })
  })

  it('其余工作（12 格常态记录）没有产品账：返回 undefined，行退回记录自己的状态', () => {
    expect(hallVerdictOf('run:r1', sources({ latestItemOf: () => ({ status: 'succeeded' }) }))).toBeUndefined()
    expect(hallVerdictOf('broadcast:b1', sources())).toBeUndefined()
  })
})
