import { beforeEach, describe, expect, it, vi } from 'vitest'

const composedRuntime = vi.fn()
const composedInstance: { current: unknown } = { current: undefined }

vi.mock('@platform/desktop/main/composition/bypassEmbed', () => ({
  getBypassEmbedComposition: () => composedInstance.current
}))

const accessorRuntime = vi.fn()
vi.mock('@platform/ai/agent/frameworks/dsh/dshProcessAccess', () => ({
  resolveDshBriefRuntime: (...args: unknown[]) => accessorRuntime(...args)
}))

const { createDailyBriefRunnerForRuntime } = await import('./dailyBriefRunnerWiring')

/**
 * 日报 runner 的运行时来源：先取旁路装配已经备好的那个（频道线那份 composition 已导出），
 * 拿不到再退回平台自己的访问口；两条都没有 → 生成落 dsh-unavailable。
 * 这条守卫的意义：别人哪天把 composition 那个函数删了，日报不会静默变回旧链路，而是能被这测出来。
 */
const port = { invoke: vi.fn(async () => ({ outcome: { state: 'completed', runId: 'session-1', text: 'ok' }, runId: 'session-1', replayed: false, mode: 'queued' as const, fieldNames: [] })) }

describe('日报 runner 的运行时来源', () => {
  beforeEach(() => {
    port.invoke.mockClear()
    composedRuntime.mockReset()
    accessorRuntime.mockReset()
    composedInstance.current = undefined
  })

  it('uses the runtime the bypass composition already prepared', async () => {
    composedInstance.current = { resolveDshBriefRuntime: composedRuntime }
    composedRuntime.mockResolvedValue({ port, botId: 'session-1' })
    const runner = createDailyBriefRunnerForRuntime()
    const result = await runner.start({ date: '2026-12-06', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    expect(result).toMatchObject({ assistantText: 'ok' })
    expect(composedRuntime).toHaveBeenCalledTimes(1)
    expect(accessorRuntime).not.toHaveBeenCalled()
  })

  it('falls back to the platform accessor when the composition has no runtime', async () => {
    accessorRuntime.mockResolvedValue({ port, botId: 'session-2' })
    const runner = createDailyBriefRunnerForRuntime()
    const result = await runner.start({ date: '2026-12-06', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    expect(result).toMatchObject({ assistantText: 'ok' })
    expect(accessorRuntime).toHaveBeenCalledWith({ botRoleKey: 'zodiac-rabbit' })
  })

  it('fails by name — not by silently running the old chain — when neither source has a runtime', async () => {
    accessorRuntime.mockResolvedValue(undefined)
    const runner = createDailyBriefRunnerForRuntime()
    const result = await runner.start({ date: '2026-12-06', periodId: 'default', locale: 'zh-CN', prompt: 'p' })
    expect(result).toMatchObject({ stopped: true, failureCode: 'dsh-unavailable', assistantText: '' })
    expect(port.invoke).not.toHaveBeenCalled()
  })
})
