import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  CHANNEL_DELIVERY_RECORD_TOOL_NAME,
  resolveChannelDeliveryRecordTools,
  setChannelDeliveryRecordQuery
} from './channelDeliveryRecordTools'
import { resolveBypassTools } from './bypassToolCatalog'
import { setProductMcpToolSource } from './productMcpTools'

/**
 * 投递记录工具的判据（2026-12-10）：
 * a 接口没接上 → isError + 原因码（「读不到」不许折成空数组）
 * b 查到 0 行 → state:'not-found'（≠ 读不到）
 * c 查到 → 原样交 records，参数（channelId/sourceId/limit）透传
 * d 它在旁路工具清单里（产品工具表为空时也在），名字稳定
 */
afterEach(() => {
  setChannelDeliveryRecordQuery(null)
  setProductMcpToolSource(null)
})

function tool() {
  const found = resolveChannelDeliveryRecordTools().find((entry) => entry.name === CHANNEL_DELIVERY_RECORD_TOOL_NAME)
  if (found === undefined) throw new Error('tool missing')
  return found
}

describe('channel_delivery_record 工具', () => {
  it('a 接口没接上 → isError，且明说读不到（不是「没有」）', async () => {
    const result = await tool().call({})
    expect(result.isError).toBe(true)
    expect(result.structuredContent).toMatchObject({ errorCode: 'channel-delivery-record-unavailable' })
    expect(JSON.stringify(result.content)).toContain('读不到')
  })

  it('b 查到 0 行 → not-found；c 查到 → found 且参数透传', async () => {
    const seen: unknown[] = []
    setChannelDeliveryRecordQuery((input) => {
      seen.push(input)
      return input.sourceId === 'nope' ? [] : [{ status: 'delivered', attemptCount: 1, sendRevision: 1, sourceType: 'agent-notify', sourceId: 'd1', completedAt: 'T' }]
    })
    const empty = await tool().call({ sourceId: 'nope' })
    expect(empty.structuredContent).toMatchObject({ state: 'not-found' })
    const found = await tool().call({ channelId: 'channel-a', sourceId: 'd1', limit: 3 })
    expect(found.structuredContent).toMatchObject({ state: 'found' })
    expect(seen).toEqual([
      { sourceId: 'nope', limit: undefined },
      { channelId: 'channel-a', sourceId: 'd1', limit: 3 }
    ])
  })

  it('d 它在旁路工具清单里：产品工具表为空时也在，且清单按名字排序', () => {
    setProductMcpToolSource(() => [])
    const names = resolveBypassTools().map((entry) => entry.name)
    expect(names).toContain(CHANNEL_DELIVERY_RECORD_TOOL_NAME)
    expect([...names].sort((left, right) => left.localeCompare(right))).toEqual(names)
  })

  it('d2 ask_bot 由调用方注入后就在同一份清单里（合并后只有这一处注册）', () => {
    setProductMcpToolSource(() => [])
    const askBot = { name: 'ask_bot', description: 'x', inputSchema: { type: 'object', properties: {} }, call: async () => ({ content: [] }) }
    const names = resolveBypassTools({}, [askBot as never]).map((entry) => entry.name)
    expect(names).toContain('ask_bot')
    expect(names).toContain(CHANNEL_DELIVERY_RECORD_TOOL_NAME)
  })

  it('e 工具说明里写清了三态怎么读（模型据此才敢说「不知道到没到」）', () => {
    const description = tool().description ?? ''
    expect(description).toContain('unknown-after-send')
    expect(description).toContain('不知道到没到')
    expect(description).toContain('空数组')
  })
})
