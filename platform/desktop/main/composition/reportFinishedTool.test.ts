/**
 * `report_finished` 的兜底收口（用户 2026-12-14 真机：稿子写完了，平台没挂上这单的记录，
 * 小道童调 report_finished 被拒「现在没有在跑的单，无从上报结束」）。
 *
 * 口径：能找到这单就正常收口；找不到就**代业务上报一次**——稿子取群里最后一版原文逐字，
 * 记录仍挂业务线属主，同一群只补一次（不写稿、不改稿、不换署名）。
 */
import { afterEach, describe, expect, it } from 'vitest'

import {
  fallbackFinishOf,
  forgetReportedFinishesForTest,
  reportedFinishOf,
  setFallbackFinishPort,
  type FallbackFinishRequest
} from '../bypassEmbed/bypassEmbedPostGenerationFinishReports'
import { REPORT_FINISHED_ALREADY, REPORT_FINISHED_FALLBACK_DONE, createReportFinishedTool } from './reportFinishedTool'

afterEach(() => { forgetReportedFinishesForTest() })

const orderOf = (room: string, minute: number) => ({
  workKey: `postgen:${room}@2026-12-14T05:${String(minute).padStart(2, '0')}:00.000Z`,
  stepNames: ['初判', '正文'],
  currentStep: '正文'
})

const call = async (tool: ReturnType<typeof createReportFinishedTool>, input: Record<string, unknown>) => {
  const raw = await tool.call(input)
  const structured = raw.structuredContent as Record<string, unknown>
  const text = (raw.content as Array<{ text: string }>)[0]?.text ?? ''
  return { raw, structured, text }
}

describe('report_finished：按群定位与兜底收口', () => {
  it('① 不传单号、群里有一单在跑：直接收口（按群名定位）', async () => {
    const order = orderOf('巳蛇 · 生成帖子 · 某新闻 13:11:00', 11)
    const tool = createReportFinishedTool({ orders: () => [order] })
    const { structured, text } = await call(tool, { status: 'succeeded', detail: '稿已定稿', room: '巳蛇 · 生成帖子 · 某新闻 13:11:00' })
    expect(structured.ok).toBe(true)
    expect(structured.order).toBe(order.workKey)
    expect(text).toContain(order.workKey)
    // 上报进了运行时收口通道（业务下一轮就能读到）。
    expect(reportedFinishOf(order.workKey)?.status).toBe('succeeded')
  })

  it('② 群里查不到这单：兜底代报一次，正文取群里最后一版原文（逐字）', async () => {
    const body = '<稿> 北京时间 12 月 14 日 6:27，一个休眠了六年多的钱包把 3,901 枚 $BTC 挪进新地址。'
    const seen: FallbackFinishRequest[] = []
    const tool = createReportFinishedTool({
      orders: () => [],
      lastPostOf: (room) => (room === '巳蛇 · 生成帖子 · 某新闻 13:11:00' ? body : undefined),
      fallback: (request) => {
        seen.push(request)
        return { ok: true, order: `postgen:${request.roomName}@now`, duplicate: false }
      }
    })
    const { structured, text } = await call(tool, { status: 'succeeded', detail: '稿已定稿', room: '巳蛇 · 生成帖子 · 某新闻 13:11:00' })
    expect(structured.ok).toBe(true)
    expect(structured.fallback).toBe(true)
    expect(text).toContain(REPORT_FINISHED_FALLBACK_DONE)
    // 交给兜底通道的正文与群里最后一版**逐字相等**（零处理）。
    expect(seen).toHaveLength(1)
    expect(seen[0]!.body).toBe(body)
  })

  it('②b 群里没有正文：如实回没找到，不假装收口', async () => {
    const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => undefined })
    const { structured } = await call(tool, { status: 'succeeded', detail: '稿已定稿', room: '空群 13:11:00' })
    expect(structured.ok).toBe(false)
    expect(structured.reason).toBe('no-post-in-room')
  })

  it('④ 同一群重复兜底：第二次回「已经收口」，兜底通道只被调一次', async () => {
    let calls = 0
    setFallbackFinishPort((request) => {
      calls += 1
      return { ok: true, order: `postgen:${request.roomName}@t`, duplicate: false }
    })
    const first = fallbackFinishOf({ roomName: '群甲', status: 'succeeded', detail: '完', body: '正文', at: 1 })
    const second = fallbackFinishOf({ roomName: '群甲', status: 'succeeded', detail: '完', body: '正文', at: 2 })
    expect(first).toMatchObject({ ok: true, duplicate: false })
    expect(second).toMatchObject({ ok: true, duplicate: true })
    expect(calls).toBe(1)
    // 工具那一侧回的就是这句。
    const tool = createReportFinishedTool({
      orders: () => [],
      lastPostOf: () => '正文',
      fallback: () => ({ ok: true, order: 'postgen:群甲@t', duplicate: true })
    })
    const { text } = await call(tool, { status: 'succeeded', detail: '完', room: '群甲' })
    expect(text).toContain(REPORT_FINISHED_ALREADY)
  })

  it('兜底未接线：如实回未接线，不假装收口', async () => {
    const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => '正文', fallback: () => ({ ok: false, reason: 'not-wired' }) })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', room: '群甲' })
    expect(structured.ok).toBe(false)
    expect(structured.reason).toBe('not-wired')
  })
})
