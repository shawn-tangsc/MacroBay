import { describe, expect, it } from 'vitest'

import { CHIEF_NAME } from '@platform/ai/agent/roles/platformRoleNames.ts'
import {
  escalationDecisionOf,
  escalationMessageOf,
  groupTaskMonitorStates,
  judgeGroupTaskMonitor,
  monitorBlockOf,
  type GroupTaskMonitorJudgement,
  type GroupTaskMonitorSignal
} from './bypassEmbedGroupTaskMonitor.ts'

/**
 * 兜底监看：把「这一单到底停没停」收成**一个纯函数**（用户 2026-12-14「综合在一起判断」）。
 *
 * 现场教训直接钉进用例：
 * 1. 「等下一步（在等谁）」平台判不出来——状态只许 active/stalled/settled；
 * 2. 群聊刷屏不是进展（15:41 那单被人刷着「收到」拖了 49 分钟），但**有新内容的真消息**算在推进；
 * 3. 长稿写到一半不算停（speaking 非空即 active）；
 * 4. 有终态就是 settled，优先级最高——群里还在说话也不算没做完。
 */
const MIN = 60_000
const STALL = 10 * MIN
const at = (minutes: number): number => Date.UTC(2026, 11, 14, 8, 0, 0) + minutes * MIN
const iso = (minutes: number): string => new Date(at(minutes)).toISOString()

const signalOf = (input: Readonly<{
  status?: 'running' | 'succeeded' | 'refused' | 'failed'
  revisionAt?: number
  messages?: readonly Readonly<{ at: number; speaker: string; textLength?: number; deliveryMarked?: boolean }>[]
  statusRows?: number
  speaking?: readonly string[]
  now: number
}>): GroupTaskMonitorSignal => ({
  record: { status: input.status ?? 'running', latestRevisionAt: iso(input.revisionAt ?? 0) },
  messages: (input.messages ?? []).map((message) => ({
    at: iso(message.at),
    speaker: message.speaker,
    textLength: message.textLength ?? 0,
    deliveryMarked: message.deliveryMarked ?? false
  })),
  statusRows: input.statusRows ?? 0,
  speaking: input.speaking ?? [],
  now: input.now,
  stallMs: STALL
})

describe('监看状态只留平台判得出来的三态', () => {
  it('枚举里没有「等下一步」这类平台判不出来的状态', () => {
    expect([...groupTaskMonitorStates]).toEqual(['active', 'stalled', 'settled'])
    expect((groupTaskMonitorStates as readonly string[]).includes('waiting')).toBe(false)
    expect(groupTaskMonitorStates.join('|')).not.toContain('等')
  })
})

describe('信号组合表（同一份输入 → 同一个结论）', () => {
  it('① 有人在写 + 12 分钟无新版本 → active（长稿不算停）', () => {
    const verdict = judgeGroupTaskMonitor(signalOf({ revisionAt: 0, speaking: ['巳蛇 · 新闻编辑部'], now: at(12) }))
    expect(verdict.state).toBe('active')
    expect(verdict.reason).toContain('巳蛇 · 新闻编辑部')
  })

  it('② 无人在写 + 9 分钟无新版本（还没到阈值）→ active', () => {
    const verdict = judgeGroupTaskMonitor(signalOf({ revisionAt: 0, now: at(9) }))
    expect(verdict.state).toBe('active')
  })

  it('③ 无人在写 + 11 分钟无新版本 + 只有状态行 → stalled，reason 写清三条事实', () => {
    const verdict = judgeGroupTaskMonitor(signalOf({
      revisionAt: 0,
      statusRows: 7,
      messages: [{ at: 9, speaker: '墨鳞 · 观点评论', textLength: 4 }],
      now: at(11)
    }))
    expect(verdict.state).toBe('stalled')
    expect(verdict.reason).toContain('墨鳞 · 观点评论')
    expect(verdict.reason).toContain('11 分钟')
    expect(verdict.reason).toContain('没人在写')
  })

  it('④ 有终态 → settled（群里还在说话也算完了）', () => {
    const verdict = judgeGroupTaskMonitor(signalOf({
      status: 'succeeded',
      revisionAt: 0,
      messages: [{ at: 10, speaker: '巳蛇 · 新闻编辑部', textLength: 300 }],
      speaking: ['巳蛇 · 新闻编辑部'],
      now: at(11)
    }))
    expect(verdict.state).toBe('settled')
  })

  it('⑤ 纯函数：同输入同输出，不读全局', () => {
    const signal = signalOf({ revisionAt: 0, now: at(11) })
    expect(judgeGroupTaskMonitor(signal)).toEqual(judgeGroupTaskMonitor(signal))
  })
})

describe('群里什么算「还在推进」（只按结构与时刻，不扫语义）', () => {
  it('复读式短句不算（「收到」这类长度极短的消息不刷新进度）', () => {
    const verdict = judgeGroupTaskMonitor(signalOf({
      revisionAt: 0,
      messages: [{ at: 10, speaker: '墨鳞 · 观点评论', textLength: 3 }],
      now: at(11)
    }))
    expect(verdict.state).toBe('stalled')
  })

  it('带交付标记的真消息算在推进', () => {
    const verdict = judgeGroupTaskMonitor(signalOf({
      revisionAt: 0,
      messages: [{ at: 10, speaker: '墨鳞 · 观点评论', textLength: 3, deliveryMarked: true }],
      now: at(11)
    }))
    expect(verdict.state).toBe('active')
  })

  it('群里说得再长（没有交付标记）也不算进展——否则「没交卡」的单永远判不成停', () => {
    // 用户 2026-12-15：缺项/没交卡不算进展、不刷新 lastProgressAt。
    const verdict = judgeGroupTaskMonitor(signalOf({
      revisionAt: 0,
      messages: [{ at: 9, speaker: '墨鳞 · 观点评论', textLength: 400 }],
      now: at(11)
    }))
    expect(verdict.state).toBe('stalled')
    // 有交付标记的那条才算进展。
    const delivered = judgeGroupTaskMonitor(signalOf({
      revisionAt: 0,
      messages: [{ at: 9, speaker: '墨鳞 · 观点评论', textLength: 400, deliveryMarked: true }],
      now: at(11)
    }))
    expect(delivered.state).toBe('active')
    expect(delivered.lastProgressAt).toBe(iso(9))
  })

  it('状态行不计入「有新消息」', () => {
    const verdict = judgeGroupTaskMonitor(signalOf({ revisionAt: 0, statusRows: 12, now: at(11) }))
    expect(verdict.state).toBe('stalled')
  })
})

describe('升级＝进群唤醒小道童一卦，只说事实', () => {
  const judgement = (state: GroupTaskMonitorJudgement['state']): GroupTaskMonitorJudgement => ({
    state,
    reason: '11 分钟没有新版本，没人在写',
    lastProgressAt: iso(0)
  })

  it('到阈值升级一次；同一时间窗不重复；有上限；已结算不升', () => {
    const first = escalationDecisionOf({ judgement: judgement('stalled'), escalationCount: 0, lastEscalatedAt: null, now: at(11) })
    expect(first.escalate).toBe(true)
    const inWindow = escalationDecisionOf({ judgement: judgement('stalled'), escalationCount: 1, lastEscalatedAt: iso(11), now: at(12) })
    expect(inWindow.escalate).toBe(false)
    expect(inWindow.reason).toBe('window')
    // 不再封顶（用户 2026-12-14「看门狗能一直推进下去」）：隔了时间窗就还能再升一次。
    const past = escalationDecisionOf({ judgement: judgement('stalled'), escalationCount: 12, lastEscalatedAt: iso(0), now: at(60) })
    expect(past.escalate).toBe(true)
    // 但同一时间窗里仍然不重复。
    const inWindowAfterMany = escalationDecisionOf({ judgement: judgement('stalled'), escalationCount: 12, lastEscalatedAt: iso(59), now: at(60) })
    expect(inWindowAfterMany.escalate).toBe(false)
    expect(inWindowAfterMany.reason).toBe('window')
    const settled = escalationDecisionOf({ judgement: judgement('settled'), escalationCount: 0, lastEscalatedAt: null, now: at(60) })
    expect(settled.escalate).toBe(false)
    expect(settled.reason).toBe('settled')
  })

  it('升级句 @小道童一卦，只带事实，不含平台猜的判断', () => {
    const text = escalationMessageOf({ roomName: '巳蛇 · 新闻编辑部 · 生成帖子 15:41:50', lastSpeaker: '墨鳞 · 观点评论', minutes: 11 })
    expect(text).toContain(`@${CHIEF_NAME}`)
    expect(text).toContain('墨鳞 · 观点评论')
    expect(text).toContain('11 分钟')
    expect(text).toContain('巳蛇 · 新闻编辑部 · 生成帖子 15:41:50')
    for (const forbidden of ['在等', '第 1 棒', '第 2 棒', '第 3 棒', '该你了', '没交']) {
      expect(text).not.toContain(forbidden)
    }
  })

  it('没人说过话时不编发言人', () => {
    const text = escalationMessageOf({ roomName: '某群 10:00:00', lastSpeaker: '', minutes: 10 })
    expect(text).not.toContain('最近一句是 说的')
    expect(text).toContain('还没人说过话')
  })

  it('落库形状：state/reason/lastProgressAt/lastCheckedAt/escalationCount/lastEscalatedAt 都在', () => {
    const block = monitorBlockOf({
      judgement: judgement('stalled'),
      previous: undefined,
      now: at(11),
      lastSpeaker: '墨鳞 · 观点评论'
    })
    expect(block.state).toBe('stalled')
    expect(block.reason).toBe('11 分钟没有新版本，没人在写')
    expect(block.lastProgressAt).toBe(iso(0))
    expect(block.lastCheckedAt).toBe(iso(11))
    expect(block.escalationCount).toBe(0)
    expect(block.lastEscalatedAt).toBeNull()
    expect(block.lastSpeaker).toBe('墨鳞 · 观点评论')
  })
})
