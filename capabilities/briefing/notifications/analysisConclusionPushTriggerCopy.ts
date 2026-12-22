/**
 * 推送正文里那句「刚刚触发」的**文案与规则名**（服务端一份，推送专用）。
 *
 * 实现已迁入平台 `platform/ai/analysis-run/run/conclusionPushTriggerCopy`：平台只保留通用句子模板，
 * 规则名/读数名通过能力可读名词表（`readableNames` 形状）注入。本文件是能力侧绑定：
 * - 规则名取能力公开规则名表（`marketStateRuleNames`、`triggerRuleNames`），并入 `readableNames.rule`；
 * - 读数名补充表（推送会念到的 `netFlowUsd` / `thresholdPct`）并入 `readableNames.value`；
 * - 同时合并各能力钩子 `readableNames` 槽位的词表，并构造由能力 `triggerKeys`/`triggerOrigin`
 *   解析触发来源的 resolver。
 */
import type { AnalysisCapabilityHookContribution, AnalysisCapabilityHooks, AnalysisReadableNames, AnalysisRunContext } from '@platform/ai/analysis-run/contracts/hooks'
import { createAnalysisHookRegistry } from '@platform/ai/analysis-run/run/hookRegistry'
import {
  analysisConclusionPushTriggerSentences,
  composePushTriggerSentence as platformComposePushTriggerSentence,
  type AnalysisPushLanguage,
  type PushTriggerSentences
} from '@platform/ai/analysis-run/run/conclusionPushTriggerCopy'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import { triggerOriginOf as legacyTriggerOriginOf } from '@capabilities/briefing/browser'
import { marketStateRuleNames, triggerRuleNames, triggerLineOf } from '@capabilities/market-watch/browser'

export type { AnalysisPushLanguage, PushTriggerSentences }

type NamesByKey = Record<string, Record<string, string>>

const VALUE_COPY = Object.freeze({
  'zh-CN': Object.freeze({ netFlowUsd: '净流出', thresholdPct: '阈值' }),
  'en-US': Object.freeze({ netFlowUsd: 'Net flow', thresholdPct: 'Threshold' })
})

const ruleNamesByKey: NamesByKey = (() => {
  const names: NamesByKey = {}
  for (const [ruleId, name] of Object.entries(marketStateRuleNames)) {
    names[ruleId] = { 'zh-CN': name.zh, 'en-US': name.en }
  }
  for (const language of ['zh-CN', 'en-US'] as const) {
    for (const [ruleId, name] of Object.entries(triggerRuleNames[language].rule)) {
      names[ruleId] = { ...(names[ruleId] ?? {}), [language]: name }
    }
  }
  return names
})()

const valueNamesByKey: NamesByKey = (() => {
  const names: NamesByKey = {}
  for (const language of ['zh-CN', 'en-US'] as const) {
    for (const [key, name] of Object.entries(VALUE_COPY[language])) {
      names[key] = { ...(names[key] ?? {}), [language]: name }
    }
  }
  return names
})()

/**
 * 合并各能力钩子贡献的 `readableNames` 槽位（同步结果；异步实现不在同步推送路径里等）。
 *
 * 注意：这里**只能在第一次调用时**读生成物 `capabilityAnalysisHookContributions`，不能在模块求值期读。
 * 生成物会 import 各能力 hooks，其中 macro-research hooks 又经统一运行时 import 本包入口；
 * 模块求值期读会让这条环在生成物还没初始化时拿到 undefined（`...undefined` 报 not iterable）。
 */
function hookReadableNames(): AnalysisReadableNames {
  const merged: Record<string, Record<string, Record<string, string>>> = {}
  const context = {} as AnalysisRunContext
  for (const contribution of capabilityAnalysisHookContributions) {
    const slot = contribution.slots.readableNames
    if (slot === undefined) continue
    try {
      const result = slot(context)
      if (result instanceof Promise || result === undefined) continue
      for (const [category, entries] of Object.entries(result)) {
        merged[category] = { ...(merged[category] ?? {}), ...entries }
      }
    } catch {
      // 可读名读取失败不影响推送命名：还有本包规则名/读数名兜底。
    }
  }
  return merged as AnalysisReadableNames
}

let conclusionPushReadableNamesCache: AnalysisReadableNames | undefined

/** 能力 `readableNames` 形状的推送词表：`rule` 与 `value` 两类补齐钩子尚未提供的规则名/读数名。首次取值时才读生成表。 */
export function conclusionPushReadableNames(): AnalysisReadableNames {
  if (conclusionPushReadableNamesCache !== undefined) return conclusionPushReadableNamesCache
  const fromHooks = hookReadableNames()
  conclusionPushReadableNamesCache = Object.freeze({
    ...fromHooks,
    rule: Object.freeze({ ...(fromHooks.rule ?? {}), ...ruleNamesByKey }),
    value: Object.freeze({ ...(fromHooks.value ?? {}), ...valueNamesByKey })
  })
  return conclusionPushReadableNamesCache
}

const fallbackHookBase: AnalysisCapabilityHooks = {
  capabilityId: '',
  analysisKind: '',
  analysisId: '',
  matchTrigger: () => undefined,
  buildPrompt: async () => ({ promptVersion: 'v1', outputSchemaVersion: 1, sections: [] }),
  buildSnapshot: async () => { throw new Error('conclusion-push-hook-unavailable') },
  validateOutput: () => ({ ok: true, output: {} })
}

let hookRegistryCache: ReturnType<typeof createAnalysisHookRegistry> | undefined

/** 首次解析来源时才建注册表并读生成表（理由同 `hookReadableNames`：模块求值期读会撞循环依赖）。 */
function hookRegistry(): ReturnType<typeof createAnalysisHookRegistry> {
  if (hookRegistryCache !== undefined) return hookRegistryCache
  const registry = createAnalysisHookRegistry()
  for (const contribution of capabilityAnalysisHookContributions) {
    const base = (contribution as AnalysisCapabilityHookContribution).base ?? fallbackHookBase
    registry.register({
      ...fallbackHookBase,
      ...contribution.slots,
      ...base,
      capabilityId: contribution.capabilityId,
      analysisKind: contribution.analysisKind,
      analysisId: contribution.analysisId
    })
  }
  hookRegistryCache = registry
  return registry
}

/**
 * 推送文案的触发来源分类：优先由能力钩子声明（`triggerKeys`/`triggerOrigin`）解析；
 * 历史行 `signal.*` 缺 `moduleId` 时不按键前缀反推（落「来源未知」，与旧行为一致）。
 * 钩子未声明的旧键回落到既有 `triggerOriginOf`，保证零可见变化。
 */
export function conclusionPushTriggerOriginOf(
  input: Readonly<{ triggerKey: string; moduleId?: string | null }>
): Readonly<{ category: string }> | undefined {
  if (input.triggerKey.startsWith('signal.') && (input.moduleId === undefined || input.moduleId === null)) return undefined
  const origin = hookRegistry().triggerOriginOf({ triggerKey: input.triggerKey, moduleId: input.moduleId ?? null })
  if (origin !== undefined) {
    // 能力钩子的市场状态类别词是分析档 id；推送标题沿用产品分类词 `marketStatus`。
    const category = origin.category === 'market-state' ? 'marketStatus' : origin.category
    return Object.freeze({ category })
  }
  const legacy = legacyTriggerOriginOf({ triggerKey: input.triggerKey, moduleId: (input.moduleId ?? null) as never })
  return legacy === undefined ? undefined : Object.freeze({ category: legacy.category })
}

/** 能力给的触发句（市场状态等结构化句）：平台拿不到能力模块，由本壳注入。 */
export function conclusionPushTriggerLineOf(
  input: Readonly<{ ruleId: string; dataDay?: string; readings: readonly Readonly<{ key: string; value: number }>[] }>,
  language: AnalysisPushLanguage
): string | undefined {
  return triggerLineOf(input, language)
}

/** 兼容导出：推送触发句文案对象（句子来自平台，规则/读数名来自能力公开表与产品补充表）。 */
export const analysisConclusionPushTriggerCopy: Readonly<{
  sentences: Readonly<Record<AnalysisPushLanguage, PushTriggerSentences>>
  rule: Readonly<Record<AnalysisPushLanguage, Readonly<Record<string, string>>>>
  value: Readonly<Record<AnalysisPushLanguage, Readonly<Record<string, string>>>>
  ruleUnnamed: Readonly<Record<AnalysisPushLanguage, string>>
}> = Object.freeze({
  sentences: analysisConclusionPushTriggerSentences,
  rule: Object.freeze({
    'zh-CN': triggerRuleNames['zh-CN'].rule,
    'en-US': triggerRuleNames['en-US'].rule
  }),
  value: VALUE_COPY,
  ruleUnnamed: Object.freeze({
    'zh-CN': triggerRuleNames['zh-CN'].ruleUnnamed,
    'en-US': triggerRuleNames['en-US'].ruleUnnamed
  })
})

/** 拼一句「刚刚触发」；规则名/读数名来自注入的能力可读名词表。 */
export function composePushTriggerSentence(input: Readonly<{
  language: AnalysisPushLanguage
  ruleId: string
  dataDay?: string
  readings: readonly Readonly<{ key: string; value: number }>[]
  revision?: Readonly<{ key: string; previous: number; current: number }>
  retry?: boolean
}>): string | undefined {
  return platformComposePushTriggerSentence(input, { readableNames: conclusionPushReadableNames() })
}
