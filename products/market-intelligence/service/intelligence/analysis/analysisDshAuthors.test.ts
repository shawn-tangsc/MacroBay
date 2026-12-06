import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DSH_AUTHOR_ZODIAC_KEYS, dshAnalysisAuthorFor, registerDshAnalysisAuthor, registerDshAnalysisAuthorForRole, resetDshAnalysisAuthors } from './analysisDshAuthors'
import { dshAnalysisRoleForTrigger, dshAnalysisRoleForZodiacKey } from '../../../contracts/analysisDshRoles'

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

/**
 * 已切生肖的档位清单（用户 2026-12-07：申猴补上）。
 *
 * 这条守卫挡的是「加了一只 bot，代码里却没这一行」——那种漏法不会报错，表现只是读者
 * 看到别人的署名，或者某档一直没换成自己的 agent。装配处读的就是这张表，表里少一只即红。
 */
describe('已切的生肖档位', () => {
  it('lists every switched role, including the news one', () => {
    expect([...DSH_AUTHOR_ZODIAC_KEYS]).toEqual(['scheduledOpen', 'macro-calendar', 'news-sentiment'])
  })

  it('every listed role resolves to a real zodiac agent', () => {
    for (const zodiacKey of DSH_AUTHOR_ZODIAC_KEYS) {
      const role = dshAnalysisRoleForZodiacKey(zodiacKey)
      expect(role, zodiacKey).toBeDefined()
      expect(role!.agentId.startsWith('zodiac-'), zodiacKey).toBe(true)
    }
    // 申猴这条单独点名：它是这一轮补的那一只。
    expect(dshAnalysisRoleForZodiacKey('news-sentiment')?.agentId).toBe('zodiac-monkey')
  })

  it('routes a strong-news run to the monkey, and never the other way round', () => {
    expect(dshAnalysisRoleForTrigger('signal.news-sentiment.strong-story', 'news-sentiment')?.zodiacKey).toBe('news-sentiment')
    // 按条解读也归申猴：读者右键解读一条新闻，署名不该是别人。
    expect(dshAnalysisRoleForTrigger('news.manual', 'news-sentiment')?.zodiacKey).toBe('news-sentiment')
    expect(dshAnalysisRoleForTrigger('schedule.asia.open', null)?.zodiacKey).toBe('scheduledOpen')
  })
})
