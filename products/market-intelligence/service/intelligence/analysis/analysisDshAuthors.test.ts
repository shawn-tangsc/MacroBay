import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { configureDshAuthors, dshAnalysisAuthorFor, registerDshAnalysisAuthor, registerDshAnalysisAuthorForRole, resetDshAnalysisAuthors } from '@platform/ai/analysis-run/run/dshAuthors'
import { DSH_AUTHOR_ZODIAC_KEYS, MODULE_ZODIAC, dshAnalysisRoleForTrigger, dshAnalysisRoleForZodiacKey } from '@products/market-intelligence/service/intelligence/analysis-runtime/analysisDshRoles'
import { analysisDshAllowedToolsFor } from '@capabilities/intelligence'
import { buildDshAnalysisTaskMessages } from '../analysis-runtime/analysisDshTaskMessage'
import { beginNewsAnalysisRun, endNewsAnalysisRun, resetNewsRunContextForTest } from '@platform/ai/agent/capabilities/runtime'

beforeEach(() => {
  configureDshAuthors({
    roleForZodiacKey: dshAnalysisRoleForZodiacKey,
    roleForTrigger: dshAnalysisRoleForTrigger,
    allowedToolsFor: analysisDshAllowedToolsFor,
    buildTaskMessages: buildDshAnalysisTaskMessages
  })
})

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
  afterEach(() => { vi.unstubAllEnvs(); resetNewsRunContextForTest() })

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
            // 随带平台的端口改动：`b5bb5d137` 把 `startFreshPart` 变成必填，这里的 mock 原来没有它。
            // 按旧能力给 `not-started`，调用方据此退回前台 part。
            startFreshPart: vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const })),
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

  it('只在新闻线换 part：申猴首问前换一次，酉鸡那档一次都不换', async () => {
    vi.stubEnv('MACROBAY_FRESH_PART_AFTER_NEWS', '1')
    const fresh = { news: vi.fn(async () => ({ state: 'started' as const, sessionId: 'session-fresh' })), scheduled: vi.fn(async () => ({ state: 'started' as const, sessionId: 'session-fresh' })) }
    const runtimeOf = (startFreshPart: typeof fresh.news) => ({
      botId: 'session-test',
      port: {
        startFreshPart,
        invoke: vi.fn(async () => ({
          outcome: { state: 'completed' as const, runId: 'run-1', text: '答案' },
          runId: 'run-1', mode: 'terminal' as const, fieldNames: [], replayed: false
        }))
      }
    })
    registerDshAnalysisAuthorForRole({ zodiacKey: 'news-sentiment', timeoutMs: 1_000, resolveRuntime: async () => runtimeOf(fresh.news) })
    registerDshAnalysisAuthorForRole({ zodiacKey: 'scheduledOpen', timeoutMs: 1_000, resolveRuntime: async () => runtimeOf(fresh.scheduled) })
    const news = dshAnalysisAuthorFor({ triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' }) as unknown as {
      invokeText: (request: { taskId: string; messages: readonly { role: 'user'; content: string }[] }) => Promise<unknown>
    }
    const scheduled = dshAnalysisAuthorFor({ triggerKey: 'schedule.asia.open', moduleId: undefined }) as unknown as {
      invokeText: (request: { taskId: string; messages: readonly { role: 'user'; content: string }[] }) => Promise<unknown>
    }

    beginNewsAnalysisRun('news-1')
    await news.invokeText({ taskId: 'news-1:q1', messages: [{ role: 'user', content: '问' }] })
    endNewsAnalysisRun('news-1')
    beginNewsAnalysisRun('open-1')
    await scheduled.invokeText({ taskId: 'open-1:q1', messages: [{ role: 'user', content: '问' }] })
    endNewsAnalysisRun('open-1')

    expect(fresh.news).toHaveBeenCalledTimes(1)
    expect(fresh.scheduled).not.toHaveBeenCalled()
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
  it('静态投影保持旧角色规则：宏观研究只认两条精确键，signal.ust-rates.curve 回 undefined', () => {
    expect(dshAnalysisRoleForTrigger('signal.ust-rates.curve-shift')?.zodiacKey).toBe('macro-calendar')
    expect(dshAnalysisRoleForTrigger('signal.ust-rates.policy-path-repricing')?.zodiacKey).toBe('macro-calendar')
    expect(dshAnalysisRoleForTrigger('schedule.macro.daily')?.zodiacKey).toBe('macro-calendar')
    expect(dshAnalysisRoleForTrigger('signal.ust-rates.curve')).toBeUndefined()
    expect(dshAnalysisRoleForTrigger('signal.ust-rates.curve', 'ust-rates')?.zodiacKey).toBe('macro-calendar')
    expect(dshAnalysisRoleForTrigger('calendar.refresh')).toBeUndefined()
    expect(dshAnalysisRoleForTrigger('calendar.refresh', 'macro-calendar')?.zodiacKey).toBe('calendarBroadcast')
    expect(dshAnalysisRoleForTrigger('news.manual')).toBeUndefined()
    expect(dshAnalysisRoleForTrigger('news.manual', 'news-sentiment')?.zodiacKey).toBe('news-sentiment')
    expect(Object.keys(MODULE_ZODIAC).sort()).toEqual([
      'capital', 'etf-flows', 'fear-greed', 'funding-rate',
      'macro-calendar', 'market-state', 'news-sentiment', 'open-interest'
    ])
  })

  /**
   * 2026-12-07 真机：寅虎那档报 `analysis-provider-not-ready / dialogue-previous:text-invoker-missing`。
   * 根因是这张表只登记了三档，子鼠/寅虎/未羊/戌狗没登记 → 回落产品侧作者 → 那个作者只有 `invoke`，
   * 没有 `invokeText`，对话引擎直接落 `text-invoker-missing`。
   *
   * 判据是**派生**的，不是手抄第二份清单：能路由到模块的每一枚生肖（`MODULE_ZODIAC` 的取值）
   * 加上定时盘口那一枚，都必须在这张表里。加模块忘了登记，就是这一条红，而不是一条安静的失败。
   */
  it('registers every zodiac a module can route to, plus the two trigger-only roles', () => {
    // 定时盘口与日历发布/国债是按**精确触发键**路由的（不在 `MODULE_ZODIAC` 里），所以这两枚
    // 单独列出来；其余每一枚都必须能从 `MODULE_ZODIAC` 的取值派生。
    const expected = [...new Set([...Object.values(MODULE_ZODIAC), 'scheduledOpen', 'macro-calendar'])].sort()
    expect([...DSH_AUTHOR_ZODIAC_KEYS].sort()).toEqual(expected)
  })

  it('names the four module roles that were missing, each to its own agent', () => {
    const agentByZodiacKey = {
      'market-state': 'zodiac-rat',
      'fear-greed': 'zodiac-tiger',
      capital: 'zodiac-goat',
      'open-interest': 'zodiac-dog'
    } as const
    for (const [zodiacKey, agentId] of Object.entries(agentByZodiacKey)) {
      expect(dshAnalysisRoleForZodiacKey(zodiacKey)?.agentId, zodiacKey).toBe(agentId)
    }
  })

  /**
   * 真机那一枪的回归：按这张表逐个登记后，**每个模块的运行时都必须找得到作者**。
   * 少登记一档时 `dshAnalysisAuthorFor` 返回 undefined，读者看到的就是那句
   * 「调用通路没接上」——所以这里断的是「有没有作者」，不是「登记循环跑过」。
   */
  it('never lets a module run fall back to the product-side author', async () => {
    for (const zodiacKey of DSH_AUTHOR_ZODIAC_KEYS) {
      registerDshAnalysisAuthorForRole({
        zodiacKey,
        timeoutMs: 1_000,
        resolveRuntime: async (role) => ({
          botId: role.agentId,
          port: {
            // 随带平台的端口改动：`b5bb5d137` 把 `startFreshPart` 变成必填，这里的 mock 原来没有它。
            // 按旧能力给 `not-started`，调用方据此退回前台 part。
            startFreshPart: vi.fn(async () => ({ state: 'not-started' as const, code: 'dsh-new-part-unsupported' as const })),
            invoke: vi.fn(async () => ({
              outcome: { state: 'completed' as const, runId: `run-${role.agentId}`, text: '这一问的答案' },
              runId: `run-${role.agentId}`, mode: 'terminal' as const, fieldNames: [], replayed: false
            }))
          }
        })
      })
    }
    const runs = [
      ...Object.keys(MODULE_ZODIAC).map((moduleId) => ({ triggerKey: `signal.${moduleId}.some-rule`, moduleId })),
      { triggerKey: 'schedule.asia.open', moduleId: undefined },
      // 「立即分析」的链路下拉（用户 2026-12-07 09:5x）：手动入口带模块时也必须找得到作者；
      // 不带模块的默认路径仍是酉鸡（盘口）。
      { triggerKey: 'manual.refresh', moduleId: 'market-state' },
      { triggerKey: 'manual.refresh', moduleId: 'fear-greed' },
      { triggerKey: 'manual.refresh', moduleId: 'capital' },
      { triggerKey: 'manual.refresh', moduleId: 'open-interest' },
      { triggerKey: 'manual.refresh', moduleId: undefined }
    ] as const
    for (const run of runs) {
      const author = dshAnalysisAuthorFor(run) as unknown as {
        invokeText: (request: { taskId: string; messages: readonly { role: 'user'; content: string }[] }) => Promise<{ ok: boolean; text?: string }>
      } | undefined
      expect(author, run.triggerKey).toBeDefined()
      const answer = await author!.invokeText({ taskId: 'task-1', messages: [{ role: 'user', content: '这一问' }] })
      // 产品侧作者没有 `invokeText`，落到这里会是 `text-invoker-missing`——所以断的是「答出来了」。
      expect(answer, run.triggerKey).toMatchObject({ ok: true, text: '这一问的答案' })
    }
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
