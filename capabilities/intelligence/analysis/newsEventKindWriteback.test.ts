import { describe, expect, it, vi } from 'vitest'

import type { EvidenceSnapshot } from '@capabilities/briefing/browser'
import { runNewsInterpretationRounds } from '@capabilities/intelligence'

const snapshot = {
  id: 'mi-es-1', schemaVersion: 1, eventGroupId: 'mi-eg-1', asOf: '2026-12-09T02:00:00.000Z',
  dataCutoff: '2026-12-09T02:00:00.000Z', snapshotHash: 'h', profileId: 'p',
  facts: [
    {
      factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1', metric: 'news-sentiment', domain: 'sentiment',
      subject: 'NVDA', subjectLabel: 'NVIDIA announces CEO change', value: 'neutral · strength 4/5｜title｜quote',
      observedAt: '2026-12-09T01:40:00.000Z'
    }
  ],
  evidenceRefs: [{ evidenceRefId: 'news:item-1' }],
  sourceHealth: [], createdAt: '2026-12-09T02:00:00.000Z', policyVersion: 'p',
  trigger: { source: 'intelligence-item', itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'news:item-1' }
} as unknown as EvidenceSnapshot

const SCORE = (eventKindLine: string | undefined, s1 = '2') => [
  `S1=${s1} | 测试`, 'S2=2 | 测试', 'S3=1 | 测试', 'S4=1 | 测试', 'S5=2 | 测试',
  'systemic=否', 'sensitivity=中', ...(eventKindLine === undefined ? [] : [eventKindLine])
].join('\n')

const fullPassInvoke = (eventKindLine: string | undefined) => vi.fn(async (request: { messages: readonly { content: string }[] }) => {
  const question = request.messages.at(-1)!.content
  if (question.includes('权重评分')) return { ok: true as const, text: SCORE(eventKindLine) }
  const text = question.includes('发生了什么') ? '英伟达宣布 CEO 变更。'
    : question.includes('影响哪个资产') ? '影响 NVDA，经估值传导。'
      : question.includes('印证') ? '都不沾'
        : question.includes('这个判断就不成立') ? '若公司否认则不成立。'
          : question.includes('经济影响') ? '没有金额。'
            : '短线持仓者'
  return { ok: true as const, text }
})

describe('第一问 eventKind 写回（S4，2026-12-24）', () => {
  it('分数不够停在第一问时也回写分类（分类不是分数）', async () => {
    const recordNewsEventKind = vi.fn()
    const low = ['S1=0 | 无金额', 'S2=0 | 单一项目', 'S3=0 | 一次性', 'S4=0 | 日常', 'S5=0 | 纯背景',
      'systemic=否', 'sensitivity=低', 'eventKind=corporate | 公司人事变动'].join('\n')
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-low', snapshot, language: 'zh-CN',
      invokeText: vi.fn(async () => ({ ok: true as const, text: low })),
      recordNewsEventKind
    })
    expect(outcome).toMatchObject({ ok: false, errorCode: 'news-score-below-threshold', calls: 1 })
    expect(recordNewsEventKind).toHaveBeenCalledTimes(1)
    expect(recordNewsEventKind).toHaveBeenCalledWith('item-1', 'corporate')
  })

  it('第一问判出的类进判读记录、可被素材行读到', async () => {
    const recordNewsEventKind = vi.fn()
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-1', snapshot, language: 'zh-CN',
      invokeText: fullPassInvoke('eventKind=policy | 监管政策变化'),
      recordNewsEventKind
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.magnitude?.eventKind).toBe('policy')
    expect(recordNewsEventKind).toHaveBeenCalledWith('item-1', 'policy')
  })

  it('模型没答 eventKind 时回写 undefined（不猜类、不拿 other 顶），判读其余照常', async () => {
    const recordNewsEventKind = vi.fn()
    const outcome = await runNewsInterpretationRounds({
      runId: 'mi-ar-2', snapshot, language: 'zh-CN',
      invokeText: fullPassInvoke(undefined),
      recordNewsEventKind
    })
    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.body.magnitude?.eventKind).toBeUndefined()
    expect(recordNewsEventKind).toHaveBeenCalledWith('item-1', undefined)
  })
})
