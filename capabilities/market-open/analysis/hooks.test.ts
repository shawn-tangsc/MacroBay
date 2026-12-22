import { describe, expect, it } from 'vitest'

import type {
  AnalysisCapabilityHookContribution,
  AnalysisCapabilityHooks,
  AnalysisCapabilityHookSlots,
  AnalysisCapabilityPartialHookBase
} from '@platform/ai/analysis-run/contracts/hooks'
import {
  createAnalysisHookRegistry,
  mergeAnalysisHookSlots,
  selectAnalysisCapabilityHookBase
} from '@platform/ai/analysis-run/run/hookRegistry'

import { MARKET_OPEN_ROOSTER_AGENT_ID } from '../agents/roles'
import { marketOpenAnalysisHookContributions } from './hooks'
import { sessionOpenProfile } from './sessionOpenProfile'

/**
 * market-open 的能力分析钩子贡献（第 2 类交付契约）。
 *
 * 身份与产品 `analysisOrchestratorDeps.ts` 的 canonical 身份一致：
 * `market-open / market / session-open`；槽位经 `mergeAnalysisHookSlots` 并入同身份基础钩子后注册。
 */
const baseHook = (): AnalysisCapabilityHooks => ({
  capabilityId: 'market-open',
  analysisKind: 'market',
  analysisId: 'session-open',
  matchTrigger: () => undefined,
  buildPrompt: async () => ({ promptVersion: '09-session-open@1', outputSchemaVersion: 3, sections: [] }),
  buildSnapshot: async () => ({
    id: 'snapshot-1',
    schemaVersion: 3,
    eventGroupId: 'group-1',
    asOf: '2026-01-01T00:00:00.000Z',
    dataCutoff: '2026-01-01T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: 'session-open',
    facts: [],
    missingDomains: [],
    caveats: [],
    evidenceRefs: [],
    sourceHealth: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    policyVersion: 'v1'
  }),
  validateOutput: () => ({ ok: true, output: {} })
})

const SESSION_OPEN_KEYS = ['schedule.asia.open', 'schedule.europe.open', 'schedule.us.open'] as const

describe('market-open 能力分析钩子贡献', () => {
  it('身份是 market-open / market / session-open，与 canonical 身份一致', () => {
    expect(marketOpenAnalysisHookContributions).toHaveLength(1)
    expect(marketOpenAnalysisHookContributions[0]).toMatchObject({
      capabilityId: 'market-open',
      analysisKind: 'market',
      analysisId: 'session-open'
    })
  })

  it('合并后平台能按三条开盘精确键解析触发来源，不认手动键与其他 schedule 键', () => {
    const contribution = marketOpenAnalysisHookContributions[0]!
    const registry = createAnalysisHookRegistry()
    registry.register(mergeAnalysisHookSlots(baseHook(), contribution))
    for (const slot of ['asia', 'europe', 'us'] as const) {
      expect(registry.triggerOriginOf({ triggerKey: `schedule.${slot}.open` })).toMatchObject({
        category: 'scheduledOpen',
        matchedPrefix: `schedule.${slot}.open`,
        moduleId: null
      })
    }
    // 手动键与其他 schedule 键不归本包声明：它们由产品映射或对应能力各自归类。
    expect(registry.triggerOriginOf({ triggerKey: 'manual.refresh' })).toBeUndefined()
    expect(registry.triggerOriginOf({ triggerKey: 'schedule.macro.daily' })).toBeUndefined()
    expect(contribution.slots.triggerKeys?.map(item => item.prefix)).toEqual([...SESSION_OPEN_KEYS])
  })

  it('可读名、缺口、读数指标、档位、对话档与署名角色都从能力内事实取出', async () => {
    const slots = marketOpenAnalysisHookContributions[0]!.slots
    const readable = await slots.readableNames?.()
    expect(readable?.term?.['asia']?.['zh-CN']).toBe('亚洲盘')
    expect(readable?.term?.['late-catch-up']?.['zh-CN']).toBe('迟到补跑')
    expect(readable?.caveat?.['session-history-missing']?.['zh-CN']).toBe('这一档没有该时段历史读数')

    expect((await slots.caveats?.())?.map(item => item.code)).toEqual([
      'session-open-summary-missing',
      'session-history-missing',
      'session-plan-gap'
    ])

    const profileMetrics = new Set(sessionOpenProfile.questions.flatMap(question => question.metrics))
    const contextMetrics = await slots.contextMetrics?.()
    expect(contextMetrics?.map(item => item.code).sort()).toEqual([...profileMetrics].sort())
    expect(contextMetrics?.every(item => Array.isArray(item.factIds))).toBe(true)

    expect(slots.profiles).toHaveLength(1)
    expect(slots.profiles?.[0]).toMatchObject({
      id: sessionOpenProfile.id,
      triggerKeys: [...SESSION_OPEN_KEYS],
      promptVersion: '09-session-open@1'
    })
    expect((slots.dialogue?.profiles ?? []).map(profile => typeof profile === 'string' ? profile : profile.id)).toEqual([sessionOpenProfile.id])
    expect(slots.agentRole?.()).toMatchObject({
      agentId: MARKET_OPEN_ROOSTER_AGENT_ID,
      roleKey: 'scheduledOpen'
    })
  })

  it('没有开盘专属内容检查/自审规则时不造空壳槽位', () => {
    const slots: AnalysisCapabilityHookSlots = marketOpenAnalysisHookContributions[0]!.slots
    expect(slots.contentChecks).toBeUndefined()
    expect(slots.selfReview).toBeUndefined()
  })

  it('base 四个基础钩子都从本能力公开入口提供', async () => {
    const base: AnalysisCapabilityPartialHookBase = marketOpenAnalysisHookContributions[0]!.base ?? {}
    expect(base).toMatchObject({
      matchTrigger: expect.any(Function),
      buildPrompt: expect.any(Function),
      buildSnapshot: expect.any(Function),
      validateOutput: expect.any(Function)
    })
    expect(base?.matchTrigger?.({ triggerKey: 'schedule.europe.open' })).toMatchObject({
      capabilityId: 'market-open',
      analysisKind: 'market',
      analysisId: 'session-open',
      profileId: sessionOpenProfile.id
    })
    const spec = await base?.buildPrompt?.({
      run: {
        id: 'mi-ar-1', analysisKind: 'market', triggerKey: 'schedule.asia.open',
        queuedAt: '2026-10-14T00:09:00.000Z', eventGroupId: 'mi-eg-1'
      } as never,
      now: '2026-10-14T00:09:00.000Z',
      timeZone: 'Asia/Shanghai',
      getLanguage: async () => 'zh-CN'
    })
    expect(spec?.profileId).toBe(sessionOpenProfile.id)
    expect(spec?.sections?.map(section => section.id)).toContain('slices')
  })

  it('只给两个方法时，合并后 buildSnapshot/validateOutput 仍是产品基座', () => {
    const fallback = baseHook()
    const full = marketOpenAnalysisHookContributions[0]!
    const partial: AnalysisCapabilityHookContribution = { ...full, base: { matchTrigger: full.base?.matchTrigger, buildPrompt: full.base?.buildPrompt } }
    const selected = selectAnalysisCapabilityHookBase(fallback, partial)
    expect(selected.buildSnapshot).toBe(fallback.buildSnapshot)
    expect(selected.validateOutput).toBe(fallback.validateOutput)
  })

  it('给了的四个方法都取代产品基座', () => {
    const fallback = baseHook()
    const contribution = marketOpenAnalysisHookContributions[0]!
    const selected = selectAnalysisCapabilityHookBase(fallback, contribution)
    expect(selected.matchTrigger).toBe(contribution.base?.matchTrigger)
    expect(selected.buildPrompt).toBe(contribution.base?.buildPrompt)
    expect(selected.buildSnapshot).toBe(contribution.base?.buildSnapshot)
    expect(selected.validateOutput).toBe(contribution.base?.validateOutput)
    expect(selected.matchTrigger({ triggerKey: 'schedule.asia.open' })).toMatchObject({
      capabilityId: 'market-open',
      analysisKind: 'market',
      analysisId: 'session-open'
    })
    expect(selected.buildPrompt).not.toBe(fallback.buildPrompt)
  })
})
