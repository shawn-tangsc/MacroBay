/**
 * 跑一次「偏离预期」的专门分析并落行（契约见 `179-metric-deviation-analysis-design.md`）。
 *
 * 顺序有意，和舆情解读同一个思路：**先看有没有现成的，再判能不能跑，最后才花模型调用**。
 * - 同键已有 `analysed`：直接返回，不再调模型（读者看第二次不该再付费）；
 * - 同键已有 `fact-only`：自动路径**不重试**——一条每次都失败的调用会在每个采集周期重烧一遍，
 *   重试留给人点（`retry` 显式传）；
 * - 模型没就绪（开关关 / 没配模型）：不调用，落 `fact-only` + `not-enabled`。
 *
 * 校验不过给**一次**重写机会（与现有可修复码一致），仍不过就 `fact-only`，不无限重，也不拿上一次顶这次。
 */
import type { MacroIndicatorDeviationFact } from '@capabilities/event-watch'
import { containsUnsafeOutput, type UnsafeOutputPolicy } from '@platform/ai/analysis-run'
import {
  validateMetricDeviationAnalysis,
  type MetricDeviationAnalysis,
  type MetricDeviationFailureReason
} from './metricDeviationContract'
import {
  buildMetricDeviationAnalysisInput,
  buildMetricDeviationAnalysisPrompt,
  type MetricDeviationAnalysisInput
} from './metricDeviationPrompt'
import {
  metricDeviationAnalysisKey,
  type MetricDeviationAnalysisRow,
  type MetricDeviationAnalysisStore
} from './metricDeviationStore'

/** 与产品 `analysisConstants` 的 `marketAnalysisUnsafeOutputPolicy` 同值（待该策略下沉共享层后改共用）。 */
const METRIC_DEVIATION_UNSAFE_OUTPUT_POLICY: UnsafeOutputPolicy = Object.freeze({
  redactionToken: '[已移除]',
  prohibitedPatterns: [
    /(?:https?:\/\/|www\.)/iu,
    /(?:^|\s)(?:\/?[\w.-]+\/){2,}[\w.-]+/u,
    /\b(?:api[_\-\s]*key|authorization|bearer|token|secret|password|provider[_\-\s]*(?:body|error))\b/iu
  ]
})

export type MetricDeviationInvokeRequest = Readonly<{
  taskId: string
  messages: readonly Readonly<{ role: 'system' | 'user'; content: string }>[]
}>

/**
 * 模型端口。抛错按 `mapError` 归类；默认 `model-error`——超时由调用方映射成 `timeout`，
 * 本模块不自己起计时器（计时器在用例里最脆）。
 */
export type MetricDeviationInvoke = (request: MetricDeviationInvokeRequest) => Promise<Readonly<{ text: string; runId?: string }>>

export type MetricDeviationGenerationDeps = Readonly<{
  store: MetricDeviationAnalysisStore
  invoke: MetricDeviationInvoke
  now: () => string
  /** 模型是否就绪（开关 + 已配置）。不传按就绪处理，调用方漏传时最坏是一次失败调用，不会静默发假话。 */
  enabled?: () => boolean
  mapError?: (error: unknown) => MetricDeviationFailureReason
}>

export type MetricDeviationGenerationResult = Readonly<{
  state: 'analysed' | 'fact-only'
  row: MetricDeviationAnalysisRow
  /** 命中已有行、没有花模型调用。 */
  reused: boolean
}>

const REPAIR_HINT = '上一次的输出没通过校验。请只修这一点并重新输出完整 JSON：'

function parseJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?/u, '').replace(/```$/u, '').trim()
  try { return JSON.parse(trimmed) } catch { return undefined }
}

export function createMetricDeviationAnalysisService(deps: MetricDeviationGenerationDeps) {
  async function attempt(
    input: MetricDeviationAnalysisInput,
    fact: MacroIndicatorDeviationFact,
    repairNote: string | undefined
  ): Promise<
    | Readonly<{ ok: true; analysis: MetricDeviationAnalysis; runId?: string }>
    | Readonly<{ ok: false; reason: MetricDeviationFailureReason; detail?: string }>
  > {
    const prompt = buildMetricDeviationAnalysisPrompt(input)
    let text: string
    let runId: string | undefined
    try {
      const response = await deps.invoke({
        taskId: 'metric-deviation-analysis',
        messages: [
          { role: 'system', content: prompt.system },
          { role: 'user', content: repairNote === undefined ? prompt.user : `${prompt.user}\n\n${REPAIR_HINT}${repairNote}` }
        ]
      })
      text = response.text
      runId = response.runId
    } catch (error) {
      return { ok: false, reason: deps.mapError?.(error) ?? 'model-error' }
    }

    const parsed = parseJson(text)
    if (parsed === undefined) return { ok: false, reason: 'shape-invalid', detail: 'shape:malformed-json' }
    if (containsUnsafeOutput(parsed, METRIC_DEVIATION_UNSAFE_OUTPUT_POLICY)) return { ok: false, reason: 'unsafe-content' }
    const validation = validateMetricDeviationAnalysis(parsed, {
      actual: fact.actual,
      consensus: fact.consensus,
      deviation: fact.amountDisplay
    })
    if (!validation.ok) {
      return {
        ok: false,
        // 数字越界与形状错误都是模型能自己改的，重写一次；两者都落同一个降级理由。
        reason: validation.reason,
        detail: validation.detail
      }
    }
    return { ok: true, analysis: validation.value, ...(runId === undefined ? {} : { runId }) }
  }

  return {
    /**
     * 跑一次（或复用已有结论）。
     *
     * `retry: true` 给「读者点了重试」用：允许对 `fact-only` 行再试一次；自动路径不许。
     */
    async generate(input: Readonly<{
      fact: MacroIndicatorDeviationFact
      metricLabel: string
      retry?: boolean
    }>): Promise<MetricDeviationGenerationResult> {
      const keyInput = { metricKey: input.fact.metricKey, period: input.fact.period, direction: input.fact.direction }
      const key = metricDeviationAnalysisKey(keyInput)
      const existing = deps.store.get(keyInput)
      if (existing !== undefined && (existing.state === 'analysed' || input.retry !== true)) {
        return { state: existing.state, row: existing, reused: true }
      }

      const now = deps.now()
      const stamp = { createdAt: existing?.createdAt ?? now, updatedAt: now }
      const base = { key, metricKey: input.fact.metricKey, period: input.fact.period, direction: input.fact.direction, ...stamp }

      if (deps.enabled !== undefined && !deps.enabled()) {
        const row = deps.store.put({ ...base, state: 'fact-only', failureReason: 'not-enabled' })
        return { state: 'fact-only', row, reused: false }
      }

      const frozen = buildMetricDeviationAnalysisInput(input.fact, { metricLabel: input.metricLabel })
      const first = await attempt(frozen, input.fact, undefined)
      if (first.ok) {
        const row = deps.store.put({
          ...base,
          state: 'analysed',
          analysis: first.analysis,
          ...(first.runId === undefined ? {} : { runId: first.runId })
        })
        return { state: 'analysed', row, reused: false }
      }

      /**
       * 一次重写只给**形状**（用户 2026-12-09「Never Gate AI Output Behind A Rule」）：
       * 解析不出 JSON 是「没有输出」，重来一次合理；内容对不上不算失败、也不回问（回问是引导式提问），
       * 已经在上面按原文发布了。从前 `number-untraced` 也走这里，等于拿规则改模型的字。
       */
      if (first.reason === 'shape-invalid') {
        const second = await attempt(frozen, input.fact, first.detail)
        if (second.ok) {
          const row = deps.store.put({
            ...base,
            state: 'analysed',
            analysis: second.analysis,
            ...(second.runId === undefined ? {} : { runId: second.runId })
          })
          return { state: 'analysed', row, reused: false }
        }
        const row = deps.store.put({ ...base, state: 'fact-only', failureReason: second.reason })
        return { state: 'fact-only', row, reused: false }
      }

      const row = deps.store.put({ ...base, state: 'fact-only', failureReason: first.reason })
      return { state: 'fact-only', row, reused: false }
    }
  }
}

export type MetricDeviationAnalysisService = ReturnType<typeof createMetricDeviationAnalysisService>
