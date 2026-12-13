import { describe, expect, it } from 'vitest'

import type { GroupTailResult } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupRead'

import { runPostTracesBackfill } from './backfillPostTraces'

/**
 * 启动补写（2026-12-13）：群原文只有应用进程读得到，所以由启动时自己补一次。
 * 三条必须钉住：只补 null、再跑改 0 行、解析不出就不动库。
 */
const REVIEW_LINE = '巳蛇 · 新闻编辑部 · 结论：过 | 大纲：1 开头：5.21% 是累计存量 | 2 事实：累计 52.05 百万枚 | 3 转折：读者以为供应被砍掉 5.21% | 4 观点：不是加仓理由 | 5 预判：盯日均销毁量 | 6 钩子：拿旧账当加仓理由 | 三拍：落=1 断=3 收=6 | 五段：标题／事实／观点／预判／钩子 | 轮次：第 3 轮'

function seeded(traces: Record<string, unknown>, tail: readonly string[] = [REVIEW_LINE]) {
  const written: Array<{ postId: string; version: number; traces: Record<string, unknown> }> = []
  const logs: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = []
  const reads: string[] = []
  const board = {
    listPosts: () => [{ postId: 'post-x-20261213', groupName: '发稿:02:15', groupRoomId: 'room-1', currentVersion: 1 }],
    getVersionTraces: () => traces,
    setVersionTraces: (postId: string, version: number, next: Readonly<Record<string, unknown>>) => { written.push({ postId, version, traces: { ...next } }) }
  }
  const readGroupTail = async (): Promise<GroupTailResult> => {
    reads.push('read')
    return {
      ok: true, roomId: 'room-1', roomName: '发稿:02:15',
      lines: tail.map((text, index) => ({ seq: index, who: '巳蛇 · 新闻编辑部', at: null, text, kind: 'bot' as const }))
    }
  }
  return { board, written, logs, reads, readGroupTail, log: (level: string, event: string, fields?: Record<string, unknown>) => { logs.push({ level, event, ...(fields === undefined ? {} : { fields }) }) } }
}

describe('启动补写留痕（2026-12-13）', () => {
  it('有 null 键且群可读 → 只补缺的那几个键，已有值一个不动', async () => {
    const { board, written, logs, readGroupTail, log } = seeded({
      chainSteps: null, beats: null, segments: null, material: { title: '已有素材' }, question: '已有问题'
    })
    await runPostTracesBackfill({ board, readGroupTail, log })
    expect(written).toHaveLength(1)
    // 补上解析得出的三项＋轮次；已有值不在这次写入里（不覆盖）。
    expect(Object.keys(written[0]!.traces).sort()).toEqual(['beats', 'chainSteps', 'reviewRounds', 'segmentNames'])
    expect(written[0]!.traces.chainSteps).toHaveLength(6)
    expect(written[0]!.traces.reviewRounds).toBe(3)
    expect(logs.some((entry) => entry.event === 'askbot-traces-backfilled')).toBe(true)
  })

  it('三项都已有值 → 不读群、不写库（再启动一次改 0 行）', async () => {
    const { board, written, reads, readGroupTail, log } = seeded({
      chainSteps: [{ n: 1, step: '开头', text: 'a' }], beats: { luo: 1, duan: 3, shou: 6 }, segments: { 标题: [0, 2] }
    })
    await runPostTracesBackfill({ board, readGroupTail, log })
    expect(written).toHaveLength(0)
    expect(reads).toHaveLength(0)
  })

  it('群读得到但解析不出大纲 → 不动库，并记 backfill-empty 说清原因', async () => {
    const { board, written, logs, log } = seeded({ chainSteps: null, beats: null, segments: null }, ['今天群里只聊了两句，没有回执'])
    const readGroupTail = async (): Promise<GroupTailResult> =>
      ({ ok: true, roomId: 'room-1', roomName: '发稿:02:15', lines: [{ seq: 0, who: '青鳞', at: null, text: '今天群里只聊了两句，没有回执', kind: 'bot' as const }] })
    await runPostTracesBackfill({ board, readGroupTail, log })
    expect(written).toHaveLength(0)
    const empty = logs.find((entry) => entry.event === 'askbot-traces-backfill-empty')
    expect(empty).toBeDefined()
    expect(empty!.fields!.reason).toBe('parse-empty')
    expect(Number(empty!.fields!.lines)).toBe(1)
  })

  it('读群失败 → 只记日志，不动库（读不到不等于没有）', async () => {
    const { board, written, logs, log } = seeded({ chainSteps: null, beats: null, segments: null })
    const readGroupTail = async (): Promise<GroupTailResult> => ({ ok: false, kind: 'child-not-running' })
    await runPostTracesBackfill({ board, readGroupTail, log })
    expect(written).toHaveLength(0)
    expect(logs.some((entry) => entry.event === 'askbot-traces-backfill-read-failed')).toBe(true)
  })
})
