import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import {
  forgetPostDeliveryOnceForTest, markPostPublished, setPersistedPostPublishedLookup
} from '@platform/channels/channelPostDeliveryOnce'

import { registerPostAgentDirectory } from '../agents/agentDirectory'
import { readyAtFinishOf } from './postGenerationReadyAtFinish'
import { pushReadyPhoneOf } from './postGenerationReadyPush'
import { setPostReadyWriter } from './postGenerationReadyPort'
import { finalReadyOf } from './postGenerationReview'

const run = {
  workKey: 'postgen:ready-push@2026-12-26T00:00:00.000Z',
  workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
  roomId: 'room-1', roomName: '巳蛇 · 生成帖子 · 某新闻 12:00:00',
  steps: [
    { at: '2026-12-26T00:00:00.000Z', actor: '墨鳞 · 观点评论', name: '正文', data: '【标题】某成品标题\n【正文】\n正文第一段。', ms: 1, index: 6 }
  ],
  ok: true, detail: '成稿', seconds: 10, nudges: 0, redos: 0, stuckAt: null
} as unknown as GroupTaskRun
const material = { itemId: 'news-1', title: '素材标题', body: '素材正文', publishedAt: '2026-12-26T00:00:00.000Z' }

registerPostAgentDirectory([
  { agentId: 'zodiac-snake', title: '巳蛇 · 新闻编辑部', en: 'Snake', zh: '巳蛇', emoji: '🐍' }
])

afterEach(() => {
  forgetPostDeliveryOnceForTest()
  setPersistedPostPublishedLookup(undefined)
  resetHallStreamForTests()
  setPostReadyWriter(undefined)
})

describe('§9.40 成稿即推手机：pushReadyPhoneOf', () => {
  it('成稿推一次成品（发送者头/标题/正文沿用）；成功记 sent+channel phone+at', async () => {
    const pushed: Array<Record<string, unknown>> = []
    const readyPush = await pushReadyPhoneOf({
      workKey: run.workKey,
      notification: { kind: 'run', run, material },
      push: async (draft) => { pushed.push(draft as unknown as Record<string, unknown>) },
      now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readyPush).toEqual({ state: 'sent', channel: 'phone', at: '2026-12-26T00:01:00.000Z' })
    expect(pushed).toHaveLength(1)
    const rendered = pushed[0]!.rendered as Record<string, { title: string; body: string }>
    expect(rendered['zh-CN']!.title).toContain('巳蛇')
    expect(rendered['zh-CN']!.body).toContain('某成品标题')
    expect(rendered['zh-CN']!.body).toContain('正文第一段')
  })

  it('推送失败：如实记 failed + reason，不抛出、不影响成稿结论', async () => {
    const readyPush = await pushReadyPhoneOf({
      workKey: run.workKey,
      notification: { kind: 'run', run, material },
      push: async () => { throw new Error('channel-down') },
      now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readyPush).toEqual({ state: 'failed', channel: 'phone', at: '2026-12-26T00:01:00.000Z', reason: 'channel-down' })
  })

  it('无推送配置：记 no-channel，不报错', async () => {
    const readyPush = await pushReadyPhoneOf({
      workKey: run.workKey,
      notification: { kind: 'run', run, material },
      now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readyPush).toEqual({ state: 'no-channel', channel: 'phone', at: '2026-12-26T00:01:00.000Z', reason: 'no-push-configured' })
  })

  it('已有 readyPush / 已发布：不重复推', async () => {
    let calls = 0
    const push = async () => { calls += 1 }
    expect(await pushReadyPhoneOf({
      workKey: run.workKey, notification: { kind: 'run', run, material }, push,
      latestPayload: { readyPush: { state: 'sent', channel: 'phone', at: '2026-12-26T00:00:00.000Z' } }
    })).toBeUndefined()
    expect(await pushReadyPhoneOf({
      workKey: run.workKey, notification: { kind: 'run', run, material }, push,
      latestPayload: { delivery: { state: 'sent', channel: 'confirm' } }
    })).toBeUndefined()
    markPostPublished(run.workKey)
    expect(await pushReadyPhoneOf({ workKey: run.workKey, notification: { kind: 'run', run, material }, push })).toBeUndefined()
    expect(calls).toBe(0)
  })

  it('兜底成稿用成品标题+正文（发送者头沿用）', async () => {
    const pushed: Array<Record<string, unknown>> = []
    const readyPush = await pushReadyPhoneOf({
      workKey: 'postgen:fallback@t',
      notification: { kind: 'post', title: '兜底成品标题', body: '兜底正文一整篇' },
      push: async (draft) => { pushed.push(draft as unknown as Record<string, unknown>) },
      now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readyPush).toMatchObject({ state: 'sent', channel: 'phone' })
    const rendered = pushed[0]!.rendered as Record<string, { title: string; body: string }>
    expect(rendered['zh-CN']!.title).toContain('巳蛇')
    expect(rendered['zh-CN']!.body).toContain('兜底成品标题')
    expect(rendered['zh-CN']!.body).toContain('兜底正文一整篇')
  })

  it('推送结果写一次流水（失败/无通道标红）；已有 readyPush/已发布跳过不写', async () => {
    resetHallStreamForTests()
    await pushReadyPhoneOf({
      workKey: run.workKey, notification: { kind: 'run', run, material },
      push: async () => undefined, now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readHallLines().map((line) => line.text)).toContain('巳蛇 · 新闻编辑部 · 推送手机：某成品标题 已推送手机')
    expect(readHallLines().find((line) => line.text.includes('已推送手机'))?.parts?.some((part) => part.kind === 'failure')).toBe(false)

    resetHallStreamForTests()
    await pushReadyPhoneOf({
      workKey: `${run.workKey}-failed`, notification: { kind: 'run', run, material },
      push: async () => { throw new Error('channel-down') }, now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readHallLines().map((line) => line.text)).toContain('巳蛇 · 新闻编辑部 · 推送手机：某成品标题 没推到手机：channel-down')
    expect(readHallLines()[0]?.parts?.some((part) => part.kind === 'failure')).toBe(true)

    resetHallStreamForTests()
    await pushReadyPhoneOf({
      workKey: `${run.workKey}-no-channel`, notification: { kind: 'run', run, material },
      now: () => '2026-12-26T00:01:00.000Z'
    })
    expect(readHallLines().map((line) => line.text)).toContain('巳蛇 · 新闻编辑部 · 推送手机：某成品标题 没推到手机：没有启用的通道')
    expect(readHallLines()[0]?.parts?.some((part) => part.kind === 'failure')).toBe(true)

    resetHallStreamForTests()
    await pushReadyPhoneOf({
      workKey: `${run.workKey}-skipped`, notification: { kind: 'run', run, material },
      latestPayload: { readyPush: { state: 'sent', channel: 'phone', at: '2026-12-26T00:00:00.000Z' } }
    })
    expect(readHallLines()).toHaveLength(0)
  })
})

const LIDO_TITLE = 'Lido 帮 Launchnodes 退 1,144 个验证者，stETH 年化收益少约 9 个基点'
const LIDO_BODY = [
  '12 月 23 日，节点运营商 Launchnodes 披露基础设施被入侵，启动调查后几分钟内关停了可能受影响的验证者设施；Lido 正协助它有序退出 1,144 个验证者（覆盖 259,600 ETH），其中 182,900 ETH 目前离线。',
  '离线规模看着吓人，可对你这种拿着 stETH 吃质押收益的人，怕的是兑付出事和罚没——这两样都没撞上：协议与智能合约未受影响，也没有密钥被访问或罚没风险上升的证据。真正挨的一刀在收益上：约 17 天迁移期里预计损失约 421 ETH 奖励，stETH 年化收益预计从约 2.3% 的基线被压低约 9 个基点，其它收益因素还可能部分抵消。',
  '所以这条不构成动 stETH 仓位的理由：不加、不减、不换——它成立靠的是协议与合约没受影响、罚没风险没有上升这两条。',
  '接下来这段迁移窗，倾向还是不动：盯迁移能否按期完成，以及这份拖累有没有被其它收益抵掉。',
  '最终损失核定后 Launchnodes 那笔补偿落没落袋，才是这笔收益账见分晓的时候。'
].join('\n\n')
const LIDO_FINAL_REVIEW = '结论：过\n\n八条检查（逐条）：\n1. 逻辑连贯：过。\n2. 交付与事实对错：过。'

function lidoFinishRun(withFinal: boolean): GroupTaskRun {
  const steps = [
    { at: '2026-12-27T02:25:57.285Z', actor: '巳蛇 · 新闻编辑部', name: '初判', data: '可写', ms: 1, index: 0 },
    { at: '2026-12-27T02:27:38.548Z', actor: '苍鳞 · 素材', name: '素材单', data: '素材单', ms: 1, index: 1 },
    { at: '2026-12-27T02:28:01.372Z', actor: '墨鳞 · 观点评论', name: '三候选', data: '三候选', ms: 1, index: 2 },
    { at: '2026-12-27T02:28:12.944Z', actor: '巳蛇 · 新闻编辑部', name: '选观点', data: '选第 1 条', ms: 1, index: 3 },
    { at: '2026-12-27T02:30:14.228Z', actor: '墨鳞 · 观点评论', name: '开工卡', data: '开工卡', ms: 1, index: 4 },
    { at: '2026-12-27T02:30:28.712Z', actor: '墨鳞 · 观点评论', name: '逻辑大纲', data: '逻辑大纲', ms: 1, index: 5 },
    {
      at: '2026-12-27T02:31:17.102Z', actor: '墨鳞 · 观点评论', name: '正文',
      data: `【正文】\n${LIDO_BODY}\n\n【标题】${LIDO_TITLE}`,
      fields: { 正文: LIDO_BODY, 回执: '爆点：离线规模吓人但收益代价有限', title: LIDO_TITLE },
      ms: 1, index: 6
    },
    ...(withFinal
      ? [{
          at: '2026-12-27T02:31:42.741Z', actor: '巳蛇 · 新闻编辑部', name: '终审',
          data: LIDO_FINAL_REVIEW,
          fields: { verdict: '过', reason: null, round: null },
          ms: 1, index: 7
        }]
      : [])
  ]
  return {
    workKey: 'postgen:lido-finish-snapshot@2026-12-27T02:25:35.092Z',
    workflow: { workKeyPrefix: 'postgen', name: 'x', members: [], goal: '' },
    roomId: 'room-lido', roomName: '巳蛇 · 生成帖子 · Lido Assists Launchnodes… 10:25:35',
    steps, ok: true, detail: '通过', seconds: 375, nudges: 0, redos: 0, redoSteps: [], stuckAt: null
  } as unknown as GroupTaskRun
}

describe('§9.34 收口成稿竞态回归：8 棒快照含终审 index 7 才 ready 并推一次', () => {
  it('同轮终审已提交的完整 8 棒快照 → 落 ready 且成稿手机只推一次', async () => {
    const run = lidoFinishRun(true)
    expect(run.steps.map((step) => step.name)).toEqual(['初判', '素材单', '三候选', '选观点', '开工卡', '逻辑大纲', '正文', '终审'])
    expect(run.steps.at(-1)).toMatchObject({ index: 7, name: '终审' })
    expect(finalReadyOf(run)).toBe(true)
    const writes: Array<{ workKey: string; title: string; body: string; at: number }> = []
    setPostReadyWriter((input) => { writes.push(input); return 'ready' })
    const pushed: Array<Record<string, unknown>> = []
    const result = await readyAtFinishOf({
      run,
      final: { status: 'succeeded', summary: '已完成' },
      snake: '巳蛇 · 新闻编辑部',
      material,
      push: async (draft) => { pushed.push(draft as unknown as Record<string, unknown>) }
    })
    expect(writes).toHaveLength(1)
    expect(writes[0]).toMatchObject({
      workKey: run.workKey, title: LIDO_TITLE, body: LIDO_BODY
    })
    expect(typeof writes[0]!.at).toBe('number')
    expect(pushed).toHaveLength(1)
    const rendered = pushed[0]!.rendered as Record<string, { body: string }>
    expect(rendered['zh-CN']!.body).toContain(LIDO_TITLE)
    expect(rendered['zh-CN']!.body).toContain('182,900 ETH')
    expect(result.readyNow).toBe(true)
    expect(result.final.summary).toBe('已完成 · 成稿（待发送）')
    expect(result.readyPush).toMatchObject({ state: 'sent', channel: 'phone' })
  })

  it('快照缺终审（只有 0–6）→ 不得 ready、不推手机', async () => {
    const run = lidoFinishRun(false)
    expect(finalReadyOf(run)).toBe(false)
    const writes: Array<{ workKey: string; title: string; body: string; at: number }> = []
    setPostReadyWriter((input) => { writes.push(input); return 'ready' })
    let pushes = 0
    const result = await readyAtFinishOf({
      run,
      final: { status: 'succeeded', summary: '已完成' },
      snake: '巳蛇 · 新闻编辑部',
      material,
      push: async () => { pushes += 1 }
    })
    expect(writes).toHaveLength(0)
    expect(pushes).toBe(0)
    expect(result.readyNow).toBe(false)
    expect(result.readyPush).toBeUndefined()
    expect(result.final.summary).toBe('已完成')
  })
})
