import { beforeEach, describe, expect, it } from 'vitest'

import type { ChannelTurnMaterial } from '@platform/ai/agent-platform/channels/currentChannelTurn.ts'

import { askBotPostGoalOrFailure, ASK_BOT_MATERIAL_BLOCK_HEADER } from './bypassEmbedAskBotMaterial.ts'
import {
  POST_MATERIAL_CACHE_TTL_MS,
  forgetPostMaterialCache,
  postMaterialReuseNote
} from './bypassEmbedPostMaterialCache.ts'

/**
 * 会话级素材缓存三条守卫（Chief 2026-12-11，真机 13:36 那单）：
 * ① 引用后紧接着重派 → 第二次必须带素材块、写明「来自上一轮」，不许 material-missing；
 * ② 隔 11 分钟再重派 → 仍 material-missing（缓存过期）；
 * ③ 换会话 → 不带上次素材。
 */
const TEXT = '美国 11 月 CPI 季调后环比 -0.1%，与预期一致；卢布、OFZ 国债与油气收入同向。'

const material = (over: Partial<ChannelTurnMaterial> = {}): ChannelTurnMaterial => ({
  text: TEXT,
  title: '美国11月CPI公布',
  sourceAgentName: '申猴 · 情报黑市',
  sentAt: '2026-12-11T13:36:00.000Z',
  lookup: 'push-record',
  ...over
})

const failureText = (code: 'material-missing' | 'post-duplicate'): string => code

function dispatch(input: {
  now: number
  conversationKey: string
  readMaterial: () => ChannelTurnMaterial | null
  /** 去重键含问题原文：每个用例用自己的问法，免得撞上一条用例的「刚派过」。 */
  question: string
}) {
  return askBotPostGoalOrFailure({
    workflow: 'post',
    baseGoal: input.question,
    limit: 4000,
    readMaterial: input.readMaterial,
    requestKey: 'req-1',
    target: 'zodiac-snake',
    conversationKey: input.conversationKey,
    now: input.now,
    failureText
  })
}

describe('成稿素材：同一会话里紧接重试沿用上一轮', () => {
  beforeEach(() => {
    forgetPostMaterialCache()
  })

  it('① 引用后重派：第二次仍带素材块，并写明来自上一轮（不是 material-missing）', () => {
    const t0 = Date.parse('2026-12-11T13:36:03.000Z')
    const first = dispatch({ now: t0, conversationKey: 'conv-a', readMaterial: () => material(), question: '测试一：这条对持币的人意味着什么？' })
    expect(first).toMatchObject({ ok: true })
    if (first === null || !first.ok) throw new Error('first dispatch should succeed')
    first.release()
    expect(first.goal).toContain(ASK_BOT_MATERIAL_BLOCK_HEADER)
    expect(first.goal).not.toContain('素材来自本会话上一轮')

    // 读者这一轮没引用（真机 hasReplyTo:false），但同一会话 51 秒前刚用过素材。
    const second = dispatch({
      now: t0 + 51_000,
      conversationKey: 'conv-a',
      readMaterial: () => null,
      // 真机里读者第二次说的是另一句话（「你现在再让巳蛇试试看」）；问题原样相同仍会被去重挡回，
      // 那是「同一单不许重复派」的口径，不归这笔改。
      question: '测试一：再让巳蛇试一次，这条对持币的人意味着什么？'
    })
    expect(second).toMatchObject({ ok: true })
    if (second === null || !second.ok) throw new Error('second dispatch should reuse the cached material')
    expect(second.goal).toContain(ASK_BOT_MATERIAL_BLOCK_HEADER)
    expect(second.goal).toContain(TEXT)
    expect(second.goal).toContain('（素材来自本会话上一轮，时间 ')
    expect(second.materialTitle).toBe('美国11月CPI公布')
  })

  it('② 超过 10 分钟（TTL）再重派 → 仍 material-missing', () => {
    const t0 = Date.parse('2026-12-11T13:36:03.000Z')
    const first = dispatch({ now: t0, conversationKey: 'conv-a', readMaterial: () => material(), question: '测试二：这条对持币的人意味着什么？' })
    if (first === null || !first.ok) throw new Error('first dispatch should succeed')
    first.release()
    // 11 分钟：比 TTL 多一分钟。
    const stale = dispatch({
      now: t0 + POST_MATERIAL_CACHE_TTL_MS + 60_000,
      conversationKey: 'conv-a',
      readMaterial: () => null,
      question: '测试二：这条对持币的人意味着什么？'
    })
    expect(stale).toMatchObject({ ok: false, failure: { code: 'material-missing' } })
  })

  it('③ 换一个会话 → 不带上次素材，照旧 material-missing', () => {
    const t0 = Date.parse('2026-12-11T13:36:03.000Z')
    const first = dispatch({ now: t0, conversationKey: 'conv-a', readMaterial: () => material(), question: '测试三：这条对持币的人意味着什么？' })
    if (first === null || !first.ok) throw new Error('first dispatch should succeed')
    first.release()
    const other = dispatch({ now: t0 + 30_000, conversationKey: 'conv-b', readMaterial: () => null, question: '测试三：这条对持币的人意味着什么？' })
    expect(other).toMatchObject({ ok: false, failure: { code: 'material-missing' } })
  })

  it('沿用说明只写钟点：一行、带 HH:MM，不写 UTC 日期串', () => {
    const note = postMaterialReuseNote(Date.parse('2026-12-11T13:36:00.000Z'))
    expect(note).toMatch(/^（素材来自本会话上一轮，时间 \d{2}:\d{2}）$/)
    expect(note).not.toContain('T')
    expect(note).not.toContain('Z')
  })
})
