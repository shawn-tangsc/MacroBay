import { beforeEach, describe, expect, it, vi } from 'vitest'

import { dshAnalysisAuthorFor, registerDshAnalysisAuthor, registerDshAnalysisAuthorForRole, resetDshAnalysisAuthors } from './analysisDshAuthors'

/** 只有登记过的触发键族才换作者；没登记的模块必须回到产品侧，不猜。 */
describe('分析作者的登记点', () => {
  beforeEach(() => resetDshAnalysisAuthors())

  it('routes only the registered trigger family to the DSH author', () => {
    const author = { invoke: vi.fn() }
    registerDshAnalysisAuthor({ matches: (run) => (run.triggerKey ?? '').startsWith('schedule.'), author })
    expect(dshAnalysisAuthorFor({ triggerKey: 'schedule.asia.open' })).toBe(author)
    expect(dshAnalysisAuthorFor({ triggerKey: 'schedule.europe.open' })).toBe(author)
    expect(dshAnalysisAuthorFor({ triggerKey: 'signal.market-state.x' })).toBeUndefined()
    expect(dshAnalysisAuthorFor({})).toBeUndefined()
  })

  it('keeps the product-side author when nothing is registered', () => {
    expect(dshAnalysisAuthorFor({ triggerKey: 'schedule.asia.open' })).toBeUndefined()
  })
})

/**
 * 署名必须按**本次运行自己的**角色解析（2026-12-06 缺陷：登记点里写死 `schedule.asia.open`，
 * 于是一条 `signal.ust-rates.*` 的运行会被酉鸡的 bot 写、署酉鸡的名）。
 */
describe('按角色登记作者', () => {
  beforeEach(() => resetDshAnalysisAuthors())

  it('gives each role its own runtime instead of the rooster session', async () => {
    const seen: string[] = []
    registerDshAnalysisAuthorForRole({
      zodiacKey: 'macro-calendar',
      timeoutMs: 1_000,
      resolveRuntime: async (role) => {
        seen.push(role.agentId)
        return {
          botId: role.agentId,
          port: {
            invoke: vi.fn(async () => ({
              outcome: { state: 'completed' as const, runId: 'run-1', text: '这一问的答案' },
              runId: 'run-1', mode: 'terminal' as const, fieldNames: [], replayed: false
            }))
          }
        }
      }
    })
    const author = dshAnalysisAuthorFor({ triggerKey: 'signal.ust-rates.curve-shift', moduleId: 'ust-rates' })
    expect(author).toBeDefined()
    await (author as unknown as {
      invokeText: (request: { taskId: string; messages: readonly { role: 'user'; content: string }[] }) => Promise<unknown>
    }).invokeText({ taskId: 'task-1', messages: [{ role: 'user', content: '这一问' }] })
    expect(seen).toEqual(['zodiac-dragon'])
  })

  it('registers nothing for a role key the role table does not know', () => {
    registerDshAnalysisAuthorForRole({
      zodiacKey: 'not-a-role',
      timeoutMs: 1_000,
      resolveRuntime: async () => undefined
    })
    expect(dshAnalysisAuthorFor({ triggerKey: 'signal.ust-rates.curve-shift', moduleId: 'ust-rates' })).toBeUndefined()
  })
})
