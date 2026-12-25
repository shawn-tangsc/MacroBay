import { afterEach, describe, expect, it } from 'vitest'

import type { AnalysisInvocationRuntime } from './invocation'
import {
  analysisAuthorFor,
  configureAnalysisAuthors,
  registerAnalysisAuthorForAgent,
  registerAnalysisAuthorForRole,
  resetAnalysisAuthors,
  type AnalysisAuthorDescriptor
} from './authors'

const runtime = { port: {} as never, botId: 'session-x' } as unknown as AnalysisInvocationRuntime
const resolveRuntime = async (): Promise<AnalysisInvocationRuntime | undefined> => runtime
const runOf = (overrides: Readonly<Record<string, unknown>> = {}) =>
  ({ analysisKind: 'news', triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment', ...overrides })

afterEach(() => {
  resetAnalysisAuthors()
  configureAnalysisAuthors(undefined)
})

function configurePool(overrides: Readonly<{ roleForAgentId?: (agentId: string) => AnalysisAuthorDescriptor | undefined }> = {}): void {
  configureAnalysisAuthors({
    roleForZodiacKey: (zodiacKey) => zodiacKey === 'news-sentiment'
      ? { zodiacKey: 'news-sentiment', agentId: 'zodiac-monkey' }
      : zodiacKey === 'scheduledOpen'
        ? { zodiacKey: 'scheduledOpen', agentId: 'zodiac-rooster' }
        : undefined,
    roleForAgentId: overrides.roleForAgentId ?? ((agentId) => (
      agentId === 'zodiac-monkey-news-a' ? { zodiacKey: 'deputy-monkey-news-a', agentId } : undefined
    )),
    roleForTrigger: (triggerKey) => {
      if (triggerKey?.startsWith('signal.news-sentiment.') === true) return { zodiacKey: 'news-sentiment', agentId: 'zodiac-monkey' }
      if (triggerKey === 'schedule.asia.open') return { zodiacKey: 'scheduledOpen', agentId: 'zodiac-rooster' }
      return undefined
    },
    allowedToolsFor: (key) => (key === 'news-sentiment' ? ['query_news_sentiment'] : undefined),
    buildTaskMessages: () => [],
    pooledRun: (run) => run.analysisKind === 'news' || run.moduleId === 'news-sentiment'
      || run.triggerKey === 'news.manual' || run.triggerKey?.startsWith('signal.news-sentiment.') === true
  })
}

describe('作者池：按 agentId 登记与 run 绑定解析', () => {
  it('按 agentId 登记：角色表里没有该 agent → 不登记；有则登记', () => {
    configurePool()
    expect(registerAnalysisAuthorForAgent({
      agentId: 'zodiac-monkey-news-a', analysisRoleKey: 'news-sentiment', timeoutMs: 1_000, resolveRuntime
    })).toBe(true)
    expect(registerAnalysisAuthorForAgent({
      agentId: 'not-in-roles', analysisRoleKey: 'news-sentiment', timeoutMs: 1_000, resolveRuntime
    })).toBe(false)
  })

  it('已绑定作者：只查这一位；回填给旧新闻行的 zodiac-monkey 解析回旧角色作者，未登记 agentId 不回落', () => {
    configurePool()
    registerAnalysisAuthorForRole({ zodiacKey: 'news-sentiment', timeoutMs: 1_000, resolveRuntime })
    registerAnalysisAuthorForAgent({
      agentId: 'zodiac-monkey-news-a', analysisRoleKey: 'news-sentiment', timeoutMs: 1_000, resolveRuntime
    })
    const roleAuthor = analysisAuthorFor(runOf({ assignedAuthorAgentId: undefined }))
    const assignedAuthor = analysisAuthorFor(runOf({ assignedAuthorAgentId: 'zodiac-monkey-news-a' }))
    expect(roleAuthor).toBeDefined()
    expect(assignedAuthor).toBeDefined()
    expect(assignedAuthor).not.toBe(roleAuthor)
    // 迁移回填给旧新闻 run 的旧作者：按 agentId 解析回申猴登记的那份作者（不是 undefined）
    expect(analysisAuthorFor(runOf({ assignedAuthorAgentId: 'zodiac-monkey' }))).toBe(roleAuthor)
  })

  it('绑定了未登记的作者 → undefined（引擎按作者未登记具名失败），不回退申猴', () => {
    configurePool()
    registerAnalysisAuthorForRole({ zodiacKey: 'news-sentiment', timeoutMs: 1_000, resolveRuntime })
    expect(analysisAuthorFor(runOf({ assignedAuthorAgentId: 'zodiac-monkey-news-z' }))).toBeUndefined()
  })

  it('绑定为 null（作者池没选到人）→ news run fail-closed undefined；非新闻 run 仍走旧映射', () => {
    configurePool()
    registerAnalysisAuthorForRole({ zodiacKey: 'news-sentiment', timeoutMs: 1_000, resolveRuntime })
    registerAnalysisAuthorForRole({ zodiacKey: 'scheduledOpen', timeoutMs: 1_000, resolveRuntime })
    expect(analysisAuthorFor(runOf({ assignedAuthorAgentId: null }))).toBeUndefined()
    // 非新闻：pooledRun false → 字段 null 与缺席一样走旧映射（盘口角色照旧解析到 zodiac-rooster）
    expect(analysisAuthorFor({ analysisKind: 'market', triggerKey: 'schedule.asia.open', moduleId: null, assignedAuthorAgentId: null })).toBeDefined()
  })

  it('字段缺席（旧新闻行）→ 沿用旧的角色映射（能解析到申猴，旧行兼容）', () => {
    configurePool()
    registerAnalysisAuthorForRole({ zodiacKey: 'news-sentiment', timeoutMs: 1_000, resolveRuntime })
    expect(analysisAuthorFor(runOf())).toBeDefined()
  })
})
