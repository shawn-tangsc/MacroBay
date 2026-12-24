import { afterEach, describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => ({
  fresh: [] as Array<{ botId: string; runId: string; roleId?: string }>,
  invoked: [] as Array<{ botId: string; key: string; sessionId?: string }>
}))

vi.mock('../../../../network/platformFetch', () => ({ getPlatformFetch: () => fetch }))

vi.mock('@platform/ai/agent/capabilities/runtime', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@platform/ai/agent/capabilities/runtime')>()
  return {
    ...actual,
    dshProcessAccess: () => ({ dshHome: '/tmp/fake-dsh-home' }) as never,
    ensureDshReady: async () => 'http://127.0.0.1:1/?token=x',
    startFreshPartBeforeTask: async (input: { botId: string; runId: string; roleId?: string }) => {
      calls.fresh.push({ botId: input.botId, runId: input.runId, ...(input.roleId === undefined ? {} : { roleId: input.roleId }) })
      return { claim: 'claim', sessionId: 'session-fresh' }
    }
  }
})

vi.mock('@platform/ai/agent/capabilities/roster', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@platform/ai/agent/capabilities/roster')>()
  return {
    ...actual,
    readGeneratedDshRoles: () => [{ id: 'zodiac-dragon', name: '辰龙 · 宏观发布' }],
    readBotsForRoster: () => [
      { id: 'session-dragon', name: '辰龙 · 宏观发布' },
      { id: 'session-chief', name: '小道童一卦' },
      { id: 'session-founder', name: '祖师爷' }
    ],
    readRosterMap: () => ({ 'zodiac-dragon': 'session-dragon' })
  }
})

vi.mock('@platform/ai/agent/capabilities/invocation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@platform/ai/agent/capabilities/invocation')>()
  return {
    ...actual,
    createDshHttpTransport: () => ({}) as never,
    createDshInvocationPort: () => ({
      invoke: async (input: { botId: string; idempotencyKey: string; sessionId?: string }) => {
        calls.invoked.push({
          botId: input.botId, key: input.idempotencyKey,
          ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId })
        })
        return {
          outcome: { state: 'completed', text: '收到了' },
          runId: 'run-1', replayed: false, mode: 'terminal', fieldNames: []
        }
      }
    }) as never
  }
})

import { askBotTaskKeyOf, createAskBotPlatformTool } from './askBotPlatformTool'
import { registerAskBotWorkflow, resetAskBotWorkflowsForTest } from '@platform/ai/agent/capabilities/askBot'
import { runInBotLane } from '@platform/ai/agent/frameworks/dsh/dshBotLane'
import { beginChannelTurn, forgetInFlightChannelTurns } from '../../../../channels/currentChannelTurn'

afterEach(() => {
  resetAskBotWorkflowsForTest()
  forgetInFlightChannelTurns()
})

describe('ask_bot 换段任务边界', () => {
  it('同一单主问题与追问（:ask）归同一任务键；下一单换新键', () => {
    expect(askBotTaskKeyOf('post-x-20261224')).toBe('post-x-20261224')
    expect(askBotTaskKeyOf('post-x-20261224:ask')).toBe('post-x-20261224')
    expect(askBotTaskKeyOf('post-y-20261224:ask')).not.toBe(askBotTaskKeyOf('post-x-20261224:ask'))
  })

  it('跨 bot 点名时先按任务键换段，再发消息；同一单里的追问共用这一段', async () => {
    calls.fresh.length = 0
    calls.invoked.length = 0
    registerAskBotWorkflow('test-workflow', async (context) => {
      await context.ask('第一问')
      await context.ask('第二问')
      return '完成'
    })
    beginChannelTurn({ dispatchId: 'd1', conversationKey: 'tg:1', sessionId: 's1' })
    const tool = createAskBotPlatformTool({ log: () => undefined })
    const result = await tool.call({
      botName: '辰龙 · 宏观发布',
      goal: '今天有什么',
      workflow: 'test-workflow',
      requestKey: 'ask-task-1'
    })
    expect(result.isError).not.toBe(true)
    await vi.waitFor(() => expect(calls.fresh.length).toBeGreaterThanOrEqual(2))
    // 主问题与两条追问都属于同一任务（runId 相同），真实 startFreshPartBeforeTask 只会在第一次换段。
    expect(calls.fresh).toEqual([
      { botId: 'session-dragon', runId: 'ask-task-1', roleId: 'zodiac-dragon' },
      { botId: 'session-dragon', runId: 'ask-task-1', roleId: 'zodiac-dragon' }
    ])
    await vi.waitFor(() => expect(calls.invoked.length).toBeGreaterThanOrEqual(2))
    // 换段成功后第一问显式发到新 sessionId，不再让服务端猜当前 part。
    expect(calls.invoked.every((call) => call.sessionId === 'session-fresh')).toBe(true)
  })

  it('固定角色按 roleId 传给通用层：小道童（chief）/ 祖师爷（channel-bot）不换段，生肖照常', async () => {
    calls.fresh.length = 0
    calls.invoked.length = 0
    registerAskBotWorkflow('role-workflow', async (context) => {
      await context.ask('在吗')
      return '完成'
    })
    beginChannelTurn({ dispatchId: 'd-role', conversationKey: 'tg:1', sessionId: 's1' })
    const tool = createAskBotPlatformTool({ log: () => undefined })
    for (const [botName, roleId] of [['小道童一卦', 'chief'], ['祖师爷', 'channel-bot']] as const) {
      const result = await tool.call({ botName, goal: '在吗', workflow: 'role-workflow', requestKey: `role-${roleId}` })
      expect(result.isError).not.toBe(true)
    }
    await vi.waitFor(() => expect(calls.fresh.length).toBeGreaterThanOrEqual(2))
    expect(calls.fresh).toEqual([
      { botId: 'session-chief', runId: 'role-chief', roleId: 'chief' },
      { botId: 'session-founder', runId: 'role-channel-bot', roleId: 'channel-bot' }
    ])
  })

  it('跨入口排队：同一 bot 的分析任务在跑时，ask_bot 等它结束再换段', async () => {
    calls.fresh.length = 0
    calls.invoked.length = 0
    registerAskBotWorkflow('queue-workflow', async (context) => {
      await context.ask('在吗')
      return '完成'
    })
    beginChannelTurn({ dispatchId: 'd-queue', conversationKey: 'tg:1', sessionId: 's1' })
    let release!: () => void
    const held = new Promise<void>((resolve) => { release = resolve })
    const analysis = runInBotLane({ botId: 'session-dragon', workKey: 'analysis-run' }, async () => {
      await held
    })
    const tool = createAskBotPlatformTool({ log: () => undefined })
    const result = await tool.call({
      botName: '辰龙 · 宏观发布', goal: '排队', workflow: 'queue-workflow', requestKey: 'ask-queued'
    })
    expect(result.isError).not.toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(calls.fresh).toEqual([])
    release()
    await analysis
    await vi.waitFor(() => expect(calls.fresh.length).toBeGreaterThanOrEqual(1))
    expect(calls.fresh[0]).toMatchObject({ botId: 'session-dragon', runId: 'ask-queued' })
  })
})
