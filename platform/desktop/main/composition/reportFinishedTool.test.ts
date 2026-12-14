/**
 * `report_finished` 的兜底收口（用户 2026-12-14 真机 + 两次改口后的最终形状）：
 *
 * · 小道童**自己总结好标题与正文**传进来 → 直接发出去，不去哪儿找（14:49 那条的定论）；
 * · 不传内容 → 按 产品记录 → 群消息 顺序找；
 * · 都没有 → 照样收口，正文标「未取到」，不假装有稿；
 * · 只有两处仍拒：一个定位信息都没有；已经收口过。
 */
import { afterEach, describe, expect, it } from 'vitest'

import {
  fallbackFinishOf,
  forgetReportedFinishesForTest,
  reportedFinishOf,
  setFallbackFinishPort,
  type FallbackFinishRequest
} from '../bypassEmbed/bypassEmbedPostGenerationFinishReports'
import {
  REPORT_FINISHED_ALREADY,
  REPORT_FINISHED_FALLBACK_DONE,
  REPORT_FINISHED_FALLBACK_NO_BODY,
  createReportFinishedTool
} from './reportFinishedTool'

afterEach(() => { forgetReportedFinishesForTest() })

const room = '巳蛇 · 生成帖子 · Bitcoin OG Wallet Moves 3,901 BTC 13:11:00'
const orderOf = (name: string) => ({ workKey: `postgen:${name}@2026-12-14T05:11:00.000Z`, stepNames: ['初判', '正文'], currentStep: '正文' })
const draft = '<稿> 北京时间 12 月 14 日 6:27，一个休眠了六年多的钱包把 3,901 枚 $BTC 挪进新地址。'

const call = async (tool: ReturnType<typeof createReportFinishedTool>, input: Record<string, unknown>) => {
  const raw = await tool.call(input)
  const structured = raw.structuredContent as Record<string, unknown>
  const text = (raw.content as Array<{ text: string }>)[0]?.text ?? ''
  return { raw, structured, text }
}

const recorder = () => {
  const seen: FallbackFinishRequest[] = []
  const fallback = (request: FallbackFinishRequest) => {
    seen.push(request)
    return { ok: true as const, order: `postgen:${request.roomName}@t`, duplicate: false }
  }
  return { seen, fallback }
}

describe('report_finished：显式成品优先，其余尽力而为', () => {
  it('① 显式传 title+body、平台无任何记录：直接按它发（正文逐字，标题用传入的）', async () => {
    const { seen, fallback } = recorder()
    const tool = createReportFinishedTool({ orders: () => [], fallback })
    const { structured } = await call(tool, {
      status: 'succeeded', detail: '稿已定稿', room,
      title: '醒醒吧，六年没动的 3,901 枚只是换了地址', body: draft
    })
    expect(structured.ok).toBe(true)
    expect(structured.bodySource).toBe('explicit')
    expect(seen).toHaveLength(1)
    expect(seen[0]!.body).toBe(draft)
    expect(seen[0]!.title).toBe('醒醒吧，六年没动的 3,901 枚只是换了地址')
  })

  it('② 显式传入 + 平台有在跑的单：写进上报里（由业务收口时按它发），不退回记录里的旧稿', async () => {
    const order = orderOf(room)
    const tool = createReportFinishedTool({ orders: () => [order], fallback: recorder().fallback })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', room, title: '新标题', body: draft })
    // 显式内容走兜底记录（不是把旧记录收口）：记录里写明由小道童兜底总结。
    expect(structured.ok).toBe(true)
    expect(structured.bodySource).toBe('explicit')
  })

  it('③ 不传内容、有在跑的单：按记录收口（内容来源=record）', async () => {
    const order = orderOf(room)
    const logs: Array<Record<string, unknown>> = []
    const tool = createReportFinishedTool({ orders: () => [order], log: (_event, fields) => { if (fields !== undefined) logs.push(fields) } })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', room })
    expect(structured.ok).toBe(true)
    expect(structured.fallback).toBeUndefined()
    expect(reportedFinishOf(order.workKey)?.status).toBe('succeeded')
    expect(logs.at(-1)?.bodySource).toBe('record')
  })

  it('④ 不传内容、无记录、群里有正文：取群消息（来源=group）', async () => {
    const { seen, fallback } = recorder()
    const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => draft, fallback })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', room })
    expect(structured.bodySource).toBe('group')
    expect(seen[0]!.body).toBe(draft)
  })

  it('⑤ 全都没有：照样收口，不推、正文标未取到（不假装有稿）', async () => {
    const { seen, fallback } = recorder()
    const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => undefined, fallback })
    const { structured, text } = await call(tool, { status: 'failed', detail: '没成', room })
    expect(structured.ok).toBe(true)
    expect(structured.bodySource).toBe('none')
    expect(text).toContain(REPORT_FINISHED_FALLBACK_NO_BODY.trim())
    expect(seen[0]!.body).toBe('')
  })

  it('⑥ 什么都不给：唯一该拒的形状 —— 要单号或群名', async () => {
    const tool = createReportFinishedTool({ orders: () => [] })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完' })
    expect(structured.ok).toBe(false)
    expect(structured.reason).toBe('no-locator')
  })

  it('⑦ 群名对不上模板/群不在名单：仍收口，疑问写进日志（不拒）', async () => {
    const { fallback } = recorder()
    const logs: Array<Record<string, unknown>> = []
    const tool = createReportFinishedTool({
      orders: () => [], lastPostOf: () => draft, fallback,
      log: (_event, fields) => { if (fields !== undefined) logs.push(fields) }
    })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', room: '不是一个标准群名' })
    expect(structured.ok).toBe(true)
    expect(logs.at(-1)?.source).toBe('fallback')
    expect(logs.at(-1)?.locate).toBe('room')
  })

  it('⑧ 同一群重复兜底：第二次「已经收口」，通道只被调一次', async () => {
    let calls = 0
    setFallbackFinishPort((request) => {
      calls += 1
      return { ok: true, order: `postgen:${request.roomName}@t`, duplicate: false }
    })
    expect(fallbackFinishOf({ roomName: '群甲', status: 'succeeded', detail: '完', body: draft, at: 1 })).toMatchObject({ ok: true, duplicate: false })
    expect(fallbackFinishOf({ roomName: '群甲', status: 'succeeded', detail: '完', body: draft, at: 2 })).toMatchObject({ ok: true, duplicate: true })
    expect(calls).toBe(1)
    const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => draft, fallback: () => ({ ok: true, order: 'postgen:群甲@t', duplicate: true }) })
    const { text } = await call(tool, { status: 'succeeded', detail: '完', room: '群甲' })
    expect(text).toContain(REPORT_FINISHED_ALREADY)
  })

  it('⑨ 兜底未接线：如实回未接线，不假装收口', async () => {
    const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => draft, fallback: () => ({ ok: false, reason: 'not-wired' }) })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', room })
    expect(structured.ok).toBe(false)
    expect(structured.reason).toBe('not-wired')
  })

  it('兜底成功那条提示文案照旧（不是未取到）', async () => {
    const { fallback } = recorder()
    const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => draft, fallback })
    const { text } = await call(tool, { status: 'succeeded', detail: '完', room })
    expect(text).toContain(REPORT_FINISHED_FALLBACK_DONE)
  })
})
