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
  forgetPostLookupForTest,
  forgetReportedFinishesForTest,
  reportedFinishOf,
  setFallbackFinishPort,
  setFinishStateProbe,
  setPostLookup,
  type ExistingFinishState,
  type FallbackFinishRequest
} from '@platform/ai/agent/capabilities/postGeneration'
import { beginGroupTaskDeliveries, endGroupTaskDeliveries, forgetGroupTaskRoomsForTest, forgetGroupTaskSubmissionsForTest, setGroupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import {
  REPORT_FINISHED_ALREADY,
  REPORT_FINISHED_FALLBACK_DONE,
  REPORT_FINISHED_FALLBACK_NO_BODY,
  createReportFinishedTool
} from './reportFinishedTool'

afterEach(() => { forgetReportedFinishesForTest(); forgetPostLookupForTest(); forgetGroupTaskRoomsForTest(); forgetGroupTaskSubmissionsForTest(); setFinishStateProbe(null) })

const room = '巳蛇 · 生成帖子 · Bitcoin OG Wallet Moves 3,901 BTC 13:11:00'
const orderOf = (name: string) => ({ workKey: `postgen:${name}@2026-12-14T05:11:00.000Z`, stepNames: ['初判', '正文'], currentStep: '正文' })
const draft = '<稿> 北京时间 12 月 14 日 6:27，一个休眠了六年多的钱包把 3,901 枚 $BTC 挪进新地址。'

const call = async (tool: ReturnType<typeof createReportFinishedTool>, input: Record<string, unknown>) => {
  const raw = await tool.call(input)
  const structured = raw.structuredContent as Record<string, unknown>
  const text = (raw.content as Array<{ text: string }>)[0]?.text ?? ''
  return { raw, structured, text }
}

let lastSeenBody = ''
const seenBody = (): string => lastSeenBody
let lastSeenMessages: readonly string[] | undefined
const seenGroupMessages = (): readonly string[] | undefined => lastSeenMessages

const recorder = () => {
  const seen: FallbackFinishRequest[] = []
  const fallback = (request: FallbackFinishRequest) => {
    seen.push(request)
    lastSeenBody = request.body
    lastSeenMessages = request.groupMessages
    return { ok: true as const, order: `postgen:${request.roomName}@t`, duplicate: false }
  }
  return { seen, fallback }
}

/** §102：宿主房间表（roomId → 群名）的测试接线。 */
const installRooms = (rooms: readonly { id: string; name: string }[]): void => {
  setGroupTaskRooms({
    createRoom: async () => ({ ok: false, reason: 'x' }),
    updateRoom: async () => ({ ok: false, reason: 'x' }),
    postMessage: async () => ({ ok: true, value: null }),
    roomIdByName: async () => ({ ok: true, value: null }),
    readState: async () => ({ ok: true, value: { rooms } }),
    progress: async () => ({ ok: true, value: [] })
  } as never)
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

  it('② 显式传入 + 平台有在跑的单：绑定在跑单（无 room 也走同一绑定顺序），不建合成兜底记录', async () => {
    const order = orderOf(room)
    const { seen, fallback } = recorder()
    const tool = createReportFinishedTool({ orders: () => [order], fallback })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', title: '新标题', body: draft })
    expect(structured.ok).toBe(true)
    expect(structured.bodySource).toBe('explicit')
    expect(structured.order).toBe(order.workKey)
    expect(reportedFinishOf(order.workKey)).toMatchObject({
      status: 'succeeded', detail: '完', post: { title: '新标题', body: draft }
    })
    // 绑定到在跑单，不再走兜底补一条合成群记录。
    expect(seen).toHaveLength(0)
  })

  it('②b 显式传入 + 无在跑单但有可查工作记录：用记录的真实群名写兜底，不造合成群', async () => {
    const { seen, fallback } = recorder()
    const realKey = `postgen:${room}@2026-12-14T05:11:00.000Z`
    setPostLookup({
      latest: () => realKey,
      byGroup: () => [{ workKey: realKey, groupName: room, at: '2026-12-14T05:11:00.000Z' }],
      recentGroups: () => [{ workKey: realKey, groupName: room, at: '2026-12-14T05:11:00.000Z' }]
    })
    setFinishStateProbe(() => 'running')
    const tool = createReportFinishedTool({ orders: () => [], ticketOf: () => undefined, fallback })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', title: '新标题', body: draft })
    expect(structured.ok).toBe(true)
    expect(structured.syntheticGroup).toBeUndefined()
    expect(seen).toHaveLength(1)
    expect(seen[0]!.roomName).toBe(room)
    expect(seen[0]!.syntheticGroup).toBeUndefined()
  })

  it('②c 显式传入 + 无在跑单且无记录：合成名只作最后兜底不可删标识，并明确标记 syntheticGroup', async () => {
    const { seen, fallback } = recorder()
    const tool = createReportFinishedTool({ orders: () => [], fallback })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', title: '新标题', body: draft })
    expect(structured.ok).toBe(true)
    expect(structured.syntheticGroup).toBe(true)
    expect(seen).toHaveLength(1)
    expect(seen[0]!.syntheticGroup).toBe(true)
    expect(seen[0]!.roomName.startsWith('小道童兜底 · ')).toBe(true)
  })

  it('②d 只给 roomId、有多条历史 postgen 记录：按 roomId 绑定对应真实群名/单，不落到最近记录', async () => {
    const other = '巳蛇 · 生成帖子 · 另一条历史 12:00:00'
    const target = '巳蛇 · 生成帖子 · roomId 指向的这条 13:27:21'
    const targetKey = `postgen:${target}@2026-12-26T05:27:21.000Z`
    const otherKey = `postgen:${other}@2026-12-26T04:00:00.000Z`
    installRooms([{ id: 'room-target', name: target }, { id: 'room-other', name: other }])
    setPostLookup({
      latest: () => otherKey,
      byGroup: () => [],
      recentGroups: () => [
        { workKey: otherKey, groupName: other, at: '2026-12-26T04:00:00.000Z' },
        { workKey: targetKey, groupName: target, at: '2026-12-26T05:27:21.000Z' }
      ]
    })
    const probed: string[] = []
    setFinishStateProbe((input) => { probed.push(input.roomName); return 'running' })
    const { seen, fallback } = recorder()
    const tool = createReportFinishedTool({ orders: () => [], fallback })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', roomId: 'room-target', title: '新标题', body: draft })
    expect(structured.ok).toBe(true)
    expect(seen).toHaveLength(1)
    expect(seen[0]!.roomName).toBe(target)
    expect(seen[0]!.roomId).toBe('room-target')
    expect(seen[0]!.syntheticGroup).toBeUndefined()
    expect(probed).toContain(target)
    expect(probed).not.toContain(other)
  })

  it('②e roomId 对不上/不存在：不瞎绑最近的记录或在跑单，转合成不可删标识并按 synthetic-group 失败', async () => {
    const other = '巳蛇 · 生成帖子 · 另一条历史 12:00:00'
    const otherKey = `postgen:${other}@2026-12-26T04:00:00.000Z`
    installRooms([{ id: 'room-other', name: other }])
    setPostLookup({
      latest: () => otherKey,
      byGroup: () => [],
      recentGroups: () => [{ workKey: otherKey, groupName: other, at: '2026-12-26T04:00:00.000Z' }]
    })
    const seen: FallbackFinishRequest[] = []
    const fallback = (request: FallbackFinishRequest) => {
      seen.push(request)
      return { ok: false as const, reason: 'synthetic-group' }
    }
    // 另有一条在跑单（别的群）：roomId 对不上时不能绑它。
    const tool = createReportFinishedTool({ orders: () => [orderOf(other)], fallback })
    const { structured, text } = await call(tool, { status: 'succeeded', detail: '完', roomId: 'room-missing', title: '新标题', body: draft })
    expect(structured.ok).toBe(false)
    expect(structured.reason).toBe('synthetic-group')
    expect(reportedFinishOf(`postgen:${other}@2026-12-14T05:11:00.000Z`)).toBeUndefined()
    expect(seen).toHaveLength(1)
    expect(seen[0]!.roomName.startsWith('小道童兜底 · ')).toBe(true)
    expect(seen[0]!.roomName).not.toBe(other)
    expect(seen[0]!.syntheticGroup).toBe(true)
    expect(seen[0]!.roomId).toBe('room-missing')
    expect(text).toContain('兜底收口没成：synthetic-group')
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

  it('⑤ 全都没有：照样收口，正文标未取到；成功但不推、失败推那一句原话', async () => {
    const { seen, fallback } = recorder()
    const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => undefined, fallback })
    // 上报成功却拼不出正文：记录标未取到，不推空稿。
    const ok = await call(tool, { status: 'succeeded', detail: '完', room })
    expect(ok.structured.ok).toBe(true)
    expect(ok.structured.bodySource).toBe('none')
    expect(ok.text).toContain(REPORT_FINISHED_FALLBACK_NO_BODY.trim())
    expect(seen[0]!.body).toBe('')
    // 上报失败：那一句原话本身就是要给读者的内容（照推），不再是「没有推送」。
    forgetReportedFinishesForTest()
    const failed = await call(tool, { status: 'failed', detail: '没成', room: `${room} 2`, reportedBy: '巳蛇 · 新闻编辑部' })
    expect(failed.structured.bodySource).toBe('none')
    expect(failed.text).toContain(REPORT_FINISHED_FALLBACK_DONE.trim().slice(0, 10))
  })

  it('⑥ 业务已收口：什么都不做（不建记录、不推送、不改状态），回「业务已收口」', async () => {
    const { seen, fallback } = recorder()
    setFinishStateProbe(() => 'business-done')
    const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => draft, fallback })
    const { structured, text } = await call(tool, { status: 'succeeded', detail: '完', room })
    expect(structured.ok).toBe(true)
    expect(structured.skipped).toBe(true)
    expect(text).toContain('业务已收口')
    expect(seen).toHaveLength(0)
  })

  it('⑥b 稿已发出 / 已兜底过：同样什么都不做', async () => {
    for (const [state, expectText] of [['delivered', '稿已发出'], ['fallback-done', '已由小道童兜底收口']] as const) {
      const { seen, fallback } = recorder()
      setFinishStateProbe(() => state as ExistingFinishState)
      const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => draft, fallback })
      const { structured, text } = await call(tool, { status: 'succeeded', detail: '完', room })
      expect(structured.skipped).toBe(true)
      expect(text).toContain(expectText)
      expect(seen).toHaveLength(0)
    }
  })

  it('⑥c 业务还在跑（或没记录）：允许兜底，且只发生一次', async () => {
    const { seen, fallback } = recorder()
    setFinishStateProbe(() => 'running')
    const tool = createReportFinishedTool({ orders: () => [], lastPostOf: () => draft, fallback })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', room })
    expect(structured.ok).toBe(true)
    expect(structured.bodySource).toBe('group')
    expect(seen).toHaveLength(1)
    expect(seen[0]!.reason).toContain('running')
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

  it('⑨b 重启丢单（记录标了 restartInterrupted）：仍可接手兜底收口，不算业务已收口', async () => {
    const { seen, fallback } = recorder()
    // 产品探测口：这一单是启动清扫标出来的，不是业务结论。
    setFinishStateProbe(() => 'restart-orphaned')
    const tool = createReportFinishedTool({ orders: () => [], roomMessagesOf: () => ['【正文】\n重启之前已经写好的正文。'], fallback })
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', room })
    expect(structured.ok).toBe(true)
    expect(structured.skipped).toBeUndefined()
    expect(seen).toHaveLength(1)
    expect(seen[0]!.groupMessages).toEqual(['【正文】\n重启之前已经写好的正文。'])
  })

  it('⑩ 群名少给了末尾时刻：仍能从宿主群消息里读到正文（按结构再认一次）', async () => {
    const body = '<稿> 北京时间 12 月 14 日 6:27，一个休眠了六年多的钱包把 3,901 枚 $BTC 挪进新地址。'
    const { fallback } = recorder()
    setGroupTaskRooms({
      createRoom: async () => ({ ok: false, reason: 'x' }),
      updateRoom: async () => ({ ok: false, reason: 'x' }),
      postMessage: async () => ({ ok: true, value: null }),
      roomIdByName: async (name: string) => ({ ok: true as const, value: name.endsWith('13:11:00') ? 'room-1' : null }),
      readState: async () => ({
        ok: true,
        value: { rooms: [{ id: 'room-1', name: '巳蛇 · 生成帖子 · Bitcoin OG Wallet Moves 3,901 BTC 13:11:00' }] }
      }),
      progress: async (roomId: string) => ({
        ok: true,
        value: roomId === 'room-1'
          ? [{ callId: 'c1', speaking: [], replies: [{ botId: 'bot-1', name: '墨鳞 · 观点评论', text: body, time: '2026-12-14T06:11:00.000Z' }] }]
          : []
      })
    } as never)
    const tool = createReportFinishedTool({ orders: () => [], fallback })
    // 只给「谁 · 做什么 · 对象」，不带末尾时刻。
    const { structured } = await call(tool, { status: 'succeeded', detail: '完', room: '巳蛇 · 生成帖子 · Bitcoin OG Wallet Moves 3,901 BTC' })
    expect(structured.ok).toBe(true)
    expect(structured.bodySource).toBe('group')
    // 2026-12-14：不再把「最后一条消息」当正文，整段群消息交给产品侧按交付标记取。
    expect(seenGroupMessages()).toContain(body)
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

  it('§9.42 报告人短名/全名归一：短名「苍鳞」「墨鳞」记为全名参与人；短名「巳蛇」命中负责人直报即收口', async () => {
    const key = 'postgen:名字归一测试 16:10:00@2026-12-26T08:10:00.000Z'
    const specs = [
      { actor: { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }, deliverable: '初判：能不能出帖', minChars: 2 },
      { actor: { id: 'bot-canglin', name: '苍鳞 · 素材' }, deliverable: '素材单：七项', minChars: 2 },
      { actor: { id: 'bot-molin', name: '墨鳞 · 观点评论' }, deliverable: '正文：整篇', minChars: 2 }
    ]
    beginGroupTaskDeliveries(key, specs, () => 0)
    try {
      const tool = createReportFinishedTool({})
      const first = await call(tool, { status: 'failed', detail: '配额用尽', order: key, reportedBy: '苍鳞' })
      expect(first.structured).toMatchObject({ ok: true, pending: true, order: key })
      expect((first.structured.missing as string[])).toEqual(['巳蛇 · 新闻编辑部', '墨鳞 · 观点评论'])
      const second = await call(tool, { status: 'failed', detail: '配额用尽', order: key, reportedBy: '墨鳞' })
      expect(second.structured).toMatchObject({ ok: true, pending: true })
      expect((second.structured.missing as string[])).toEqual(['巳蛇 · 新闻编辑部'])
      const third = await call(tool, { status: 'failed', detail: '配额用尽', order: key, reportedBy: '巳蛇' })
      expect(third.structured).toMatchObject({ ok: true, order: key, status: 'failed', reportedBy: '巳蛇' })
      expect(reportedFinishOf(key)).toMatchObject({
        status: 'failed', reportedBy: '巳蛇', detail: '配额用尽（报告人：巳蛇）'
      })
    } finally {
      endGroupTaskDeliveries(key)
    }
  })

  it('§9.42 failed 报 failed 必须声明谁报：负责人（第 0 棒）直报即收口；非负责人要所有实际参与角色报齐', async () => {
    const key = 'postgen:失败上报测试 16:00:00@2026-12-26T08:00:00.000Z'
    const specs = [
      { actor: { id: 'bot-snake', name: '巳蛇 · 新闻编辑部' }, deliverable: '初判：能不能出帖', minChars: 2 },
      { actor: { id: 'bot-canglin', name: '苍鳞 · 素材' }, deliverable: '素材单：七项', minChars: 2 },
      { actor: { id: 'bot-molin', name: '墨鳞 · 观点评论' }, deliverable: '正文：整篇', minChars: 2 }
    ]
    beginGroupTaskDeliveries(key, specs, () => 0)
    try {
      const tool = createReportFinishedTool({})
      const noReporter = await call(tool, { status: 'failed', detail: '工具预算被拒且重试仍拒' })
      expect(noReporter.structured).toMatchObject({ ok: false, reason: 'reporter-missing' })
      expect(reportedFinishOf(key)).toBeUndefined()

      const canglin = await call(tool, { status: 'failed', detail: '配额用尽', order: key, reportedBy: '苍鳞 · 素材' })
      expect(canglin.structured).toMatchObject({ ok: true, pending: true, order: key, reportedBy: '苍鳞 · 素材' })
      expect((canglin.structured.missing as string[])).toEqual(expect.arrayContaining(['巳蛇 · 新闻编辑部', '墨鳞 · 观点评论']))
      expect(reportedFinishOf(key)).toBeUndefined()

      const molin = await call(tool, { status: 'failed', detail: '配额用尽', order: key, reportedBy: '墨鳞 · 观点评论' })
      expect(molin.structured).toMatchObject({ ok: true, pending: true })
      expect((molin.structured.missing as string[])).toEqual(['巳蛇 · 新闻编辑部'])
      expect(reportedFinishOf(key)).toBeUndefined()

      const snake = await call(tool, { status: 'failed', detail: '配额用尽', order: key, reportedBy: '巳蛇 · 新闻编辑部' })
      expect(snake.structured).toMatchObject({ ok: true, order: key, status: 'failed', reportedBy: '巳蛇 · 新闻编辑部' })
      expect(reportedFinishOf(key)).toMatchObject({
        status: 'failed',
        reportedBy: '巳蛇 · 新闻编辑部',
        detail: '配额用尽（报告人：巳蛇 · 新闻编辑部）'
      })
    } finally {
      endGroupTaskDeliveries(key)
    }
  })
})
