/**
 * §9.42：submit_delivery 被结构拒绝时要给群任务台账记信号（内存计数），未知标记早退也能定位唯一在跑单。
 */
import { afterEach, describe, expect, it } from 'vitest'

import type { GroupTaskStepSpec } from '@platform/ai/agent/capabilities/groupTask'
import {
  beginGroupTaskDeliveries,
  endGroupTaskDeliveries,
  forgetGroupTaskRoomsForTest,
  forgetGroupTaskSubmissionsForTest,
  groupTaskDeliveriesOf,
  groupTaskRejectionOf,
  groupTaskTerminalBlockOf,
  setGroupTaskRooms
} from '@platform/ai/agent/capabilities/groupTask'
import { createSubmitDeliveryTool, type SubmitDeliveryPorts } from '@platform/desktop/main/mcp/tools/submitDeliveryTool'

const specs: readonly GroupTaskStepSpec[] = [
  { actor: { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }, deliverable: '初判：能不能出帖', minChars: 2 },
  { actor: { id: 'bot-canglin', name: '苍鳞 · 素材' }, deliverable: '素材单：七项', minChars: 2 }
]
const WORK_KEY = 'postgen:结构拒绝测试 13:00:00@2026-12-26T05:00:00.000Z'

const ports: SubmitDeliveryPorts = {
  markers: ['【初判】', '【素材单】'],
  stepNameOfMarker: (marker) => marker === '【初判】' || marker === '初判' ? '初判' : marker === '【素材单】' || marker === '素材单' ? '素材单' : undefined,
  normalizeFields: () => ({}),
  fieldsFromContent: () => undefined,
  shortOrderId: () => '#TST0'
}

const call = async (tool: ReturnType<typeof createSubmitDeliveryTool>, args: Record<string, unknown>) => {
  const result = await tool.call(args)
  return {
    structured: (result.structuredContent ?? {}) as Record<string, unknown>,
    isError: result.isError === true
  }
}

afterEach(() => { forgetGroupTaskSubmissionsForTest(); forgetGroupTaskRoomsForTest() })

const begin = (): void => {
  beginGroupTaskDeliveries(WORK_KEY, specs, () => 0)
}

describe('§9.42 submit_delivery 结构拒绝信号', () => {
  it('未知标记早退：能定位到在跑单时也计入连续拒绝（不写交付）；成功提交清零', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ ports, now: () => 1_000 })
    for (let index = 1; index <= 3; index += 1) {
      const rejected = await call(tool, { order: WORK_KEY, step: '快评', content: '能' })
      expect(rejected.isError).toBe(true)
      expect(rejected.structured.reason).toBe('step-not-expected')
      expect(groupTaskRejectionOf(WORK_KEY)).toMatchObject({ count: index, step: '初判', reason: 'step-not-expected' })
    }
    expect(groupTaskDeliveriesOf(WORK_KEY)).toHaveLength(0)

    const accepted = await call(tool, { order: WORK_KEY, step: '初判', content: '能' })
    expect(accepted.isError).toBe(false)
    expect(accepted.structured).toMatchObject({ ok: true, step: '初判' })
    expect(groupTaskRejectionOf(WORK_KEY)).toBeUndefined()
  })

  it('同棒乱序与空内容计入；duplicate 与 unknown-order 不计入，也不清零既有拒绝计数', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ ports, now: () => 1_000 })
    expect((await call(tool, { order: WORK_KEY, step: '素材单', content: '抢着交' })).structured.reason).toBe('step-not-expected')
    expect(groupTaskRejectionOf(WORK_KEY)).toMatchObject({ count: 1, reason: 'step-not-expected' })
    expect((await call(tool, { order: WORK_KEY, step: '初判', content: '   ' })).structured.reason).toBe('content-empty')
    expect(groupTaskRejectionOf(WORK_KEY)).toMatchObject({ count: 2, reason: 'content-empty' })

    expect((await call(tool, { order: WORK_KEY, step: '初判', content: '能' })).structured.ok).toBe(true)
    expect(groupTaskRejectionOf(WORK_KEY)).toBeUndefined()
    // 未知单号：认不出单就不计数；只有一单在跑时仍回 unknown-order。
    expect((await call(tool, { order: '不存在的单号', step: '初判', content: '能' })).structured.reason).toBe('unknown-order')
    expect(groupTaskRejectionOf(WORK_KEY)).toBeUndefined()
    // 逐字重复：既不算拒绝，也不当新成功清零既有计数。
    expect((await call(tool, { order: WORK_KEY, step: '素材单', content: '抢着交' })).structured.reason).toBe('step-not-expected')
    expect(groupTaskRejectionOf(WORK_KEY)).toMatchObject({ count: 1 })
    expect((await call(tool, { order: WORK_KEY, step: '初判', content: '能' })).structured).toMatchObject({ ok: true, duplicate: true })
    expect(groupTaskRejectionOf(WORK_KEY)).toMatchObject({ count: 1 })
  })

  it('§9.42 A126 #4 提交通道未接线是平台确定性阻塞：唯一在跑单记 platform-not-wired 信号', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    const rejected = await call(tool, { order: WORK_KEY, step: '初判', content: '能' })
    expect(rejected.isError).toBe(true)
    expect(rejected.structured.reason).toBe('not-wired')
    expect(groupTaskTerminalBlockOf(WORK_KEY)).toMatchObject({ code: 'platform-not-wired' })
  })

  it('§9.42 A126 #4 多单在跑：只有定位到唯一在跑单（room/roomId/order）才记 platform-not-wired，定位不到不记', async () => {
    const k1 = 'postgen:群一 13:00:00@2026-12-26T05:00:00.000Z'
    const k2 = 'postgen:群二 14:00:00@2026-12-26T06:00:00.000Z'
    const k3 = 'postgen:群三 15:00:00@2026-12-26T07:00:00.000Z'
    for (const key of [k1, k2, k3]) beginGroupTaskDeliveries(key, specs, () => 0)
    setGroupTaskRooms({
      createRoom: async () => ({ ok: false, reason: 'x' }),
      updateRoom: async () => ({ ok: false, reason: 'x' }),
      postMessage: async () => ({ ok: true, value: null }),
      roomIdByName: async () => ({ ok: true, value: null }),
      readState: async () => ({ ok: true, value: { rooms: [{ id: 'room-k1', name: '群一 13:00:00' }] } }),
      progress: async () => ({ ok: true, value: [] })
    } as never)
    const tool = createSubmitDeliveryTool({ now: () => 1_000 })
    // 多单且没给定位：不能猜，不记。
    await call(tool, { step: '初判', content: '能' })
    expect([k1, k2, k3].map((key) => groupTaskTerminalBlockOf(key))).toEqual([undefined, undefined, undefined])
    // room 唯一定位。
    await call(tool, { room: '群二 14:00:00', step: '初判', content: '能' })
    expect(groupTaskTerminalBlockOf(k2)).toMatchObject({ code: 'platform-not-wired' })
    expect([k1, k3].map((key) => groupTaskTerminalBlockOf(key))).toEqual([undefined, undefined])
    // order 唯一定位。
    await call(tool, { order: k3, step: '初判', content: '能' })
    expect(groupTaskTerminalBlockOf(k3)).toMatchObject({ code: 'platform-not-wired' })
    expect(groupTaskTerminalBlockOf(k1)).toBeUndefined()
    // roomId 唯一定位（经宿主房间表）。
    await call(tool, { roomId: 'room-k1', step: '初判', content: '能' })
    expect(groupTaskTerminalBlockOf(k1)).toMatchObject({ code: 'platform-not-wired' })
    // 给了对不上的 roomId：不瞎绑任何一单。
    const k4 = 'postgen:群四 16:00:00@2026-12-26T08:00:00.000Z'
    beginGroupTaskDeliveries(k4, specs, () => 0)
    await call(tool, { roomId: 'room-missing', step: '初判', content: '能' })
    expect(groupTaskTerminalBlockOf(k4)).toBeUndefined()
  })

  it('收口注销后不再记：没有可定位的在跑单就不计数', async () => {
    begin()
    const tool = createSubmitDeliveryTool({ ports, now: () => 1_000 })
    endGroupTaskDeliveries(WORK_KEY)
    const rejected = await call(tool, { order: WORK_KEY, step: '快评', content: '能' })
    expect(rejected.isError).toBe(true)
    expect(groupTaskRejectionOf(WORK_KEY)).toBeUndefined()
  })
})
