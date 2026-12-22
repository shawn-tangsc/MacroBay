/**
 * S2 装配层私有适配（§4.1.15）：把产品现有的对象/函数交给平台 `createHooksAnalysisRunDriver`，
 * 不新造公共端口类型、不改能力公开契约。
 *
 * 本文件里的私有映射与适配都有到期点：
 * - `promptInputForHooks` 的 extras 拼装随旧提示词/编排器退役（S2 全切）消失；
 * - DSH 作者消息包装随旧产品驱动退役消失；
 * - `validationResultForLine` 的形状映射随旧线契约退场（B4-3）消失；
 * - `buildSwitchedAnalysisSnapshot` 的冻结路由随 `prepareMarketAnalysisSnapshot` 退场、平台冻结路径直接调
 *   `hooks.buildSnapshot` 后消失。
 */

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { EvidenceSnapshot, SnapshotChange } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import type { AnalysisOutputRedaction, AnalysisProseLanguage } from '@platform/ai/analysis-run/contracts/analysisOutput'
import type {
  AnalysisCapabilityHooks,
  AnalysisHookRegistry,
  AnalysisRunContext,
  AnalysisPromptSpec,
  AnalysisValidationVerdict
} from '@platform/ai/analysis-run/contracts/hooks'
import type { BuildAnalysisPromptInput } from '@platform/ai/analysis-run/prompt/buildPrompt'
import { describeSignificanceSignals as platformDescribeSignificanceSignals } from '@platform/ai/analysis-run/prompt/significanceSignalText'
import type { AnalysisValidationBase } from '@platform/ai/analysis-run/run/engine'
import { createAnalysisHookRegistry, assembleAnalysisCapabilityHooks } from '@platform/ai/analysis-run/run/hookRegistry'
import { createHooksAnalysisRunDriver } from '@platform/ai/analysis-run/run/hooksAnalysisDriver'
type HookDrivenRunDriver<
  TFrozen,
  TContext,
  TValidation extends AnalysisValidationBase
> = ReturnType<typeof createHooksAnalysisRunDriver<TFrozen, TContext, TValidation>>
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import { capabilityAnalysisHooksSwitches } from '@capabilities/generated/analysisHooksSwitches'
import { eventKeyOfEvidenceRef } from '@capabilities/macro-research/browser'
import {
  isCalendarFact,
  isMarketReading,
  newsObservedAtText,
  selectNewsPromptFacts,
  toSummaryParagraphs,
  withNewsIdentityLine
} from '@capabilities/intelligence'
import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID
} from '@capabilities/briefing/browser'
import type { AppLanguage } from '@platform/settings/schema/appSettings'

import {
  marketAnalysisValidationPolicy
} from '@capabilities/shared-contracts'
import {
  isMarketReactionFact,
  marketReactionFactCoverageIncomplete
} from '@capabilities/market-watch'
import type { AnalysisLineValidationResult as PlatformAnalysisLineValidationResult } from '@platform/ai/analysis-run/line/contracts'
import type { AnalysisContentNote } from '@platform/ai/analysis-run/run/contentNotes'
import type { AnalysisSessionInput } from '@platform/ai/analysis-run/contracts/sessionInput'
import type { MarketAnalysisReadableNames } from '@platform/ai/analysis-run/contracts/analysisReadableText'
import type { SignificanceSignal } from '@platform/ai/analysis-run/run/significanceChangeMatcher'
import type { AnalysisRuleNotApplicable } from '@platform/ai/analysis-run/validation/rules'

type AnalysisLineValidationResult = PlatformAnalysisLineValidationResult<
  unknown,
  Readonly<{ summary: string; change: string; causalChain: string }>,
  AnalysisOutputRedaction,
  AnalysisRuleNotApplicable,
  AnalysisContentNote
>

type SwitchedIdentity = Readonly<{ capabilityId: string; analysisId: string }>

/*
 * S2 逐身份切换开关来自各能力自己的 `analysis/hooksSwitch.ts`，由生成物
 * `capabilities/generated/analysisHooksSwitches.ts` 聚合；打开/关闭某身份只改能力包
 * 自己的文件，不改本装配文件。`switchedIdentities` 仍可注入覆盖（测试/临时切）。
 */

function isSwitchedIdentity(hooks: Readonly<{ capabilityId: string; analysisId: string }>, identities: readonly SwitchedIdentity[]): boolean {
  return identities.some(identity => identity.capabilityId === hooks.capabilityId && identity.analysisId === hooks.analysisId)
}

function resolveHookOf(registry: AnalysisHookRegistry, trigger: Readonly<{
  triggerKey: string
  moduleId?: string | null
  triggerEventKey?: string | null
  analysisKind?: string
}>): Readonly<{ hooks: AnalysisCapabilityHooks }> | undefined {
  return registry.resolve({
    triggerKey: trigger.triggerKey,
    moduleId: trigger.moduleId ?? null,
    triggerEventKey: trigger.triggerEventKey ?? null,
    ...(trigger.analysisKind === undefined ? {} : { analysisKind: trigger.analysisKind })
  })
}

/** 产品已生成的 9 个能力身份注册表；`createProductAnalysisHookRegistry` 的公开兼容名仍从 orchestrator 转出。 */
export function createProductAnalysisHookRegistry(): AnalysisHookRegistry {
  const registry = createAnalysisHookRegistry()
  for (const hooks of assembleAnalysisCapabilityHooks(capabilityAnalysisHookContributions)) registry.register(hooks)
  return registry
}

/** 提示词渲染所需的证据快照（含 change 与正文语言）。 */
export type HooksPromptFrozen = Readonly<{
  withChange: EvidenceSnapshot & { change: SnapshotChange }
  proseLanguage?: AppLanguage | undefined
}>

/** `promptInputOf` 的 extras 组装：就是旧提示词构建的输入组装，原样内联搬来。 */
export function promptInputForHooks(input: Readonly<{
  frozen: HooksPromptFrozen
  context: Readonly<{
    profile?: Readonly<{ id: string; text: string }>
    session?: AnalysisSessionInput | undefined
    newsRule?: Readonly<{ rule: string; changeRule: string }> | undefined
  }>
  significanceSignals?: readonly unknown[]
  spec: AnalysisPromptSpec
  timeZone: string
  vocabulary: MarketAnalysisReadableNames
}>): Omit<BuildAnalysisPromptInput, 'spec'> {
  const { frozen, context } = input
  const snapshot = frozen.withChange
  const session = context.session
  const significanceSignals = input.significanceSignals ?? []
  const facts = snapshot.facts ?? []
  const caveats = snapshot.caveats ?? []
  const policyFacts = facts.filter(fact => fact.sourceId === MARKET_ANALYSIS_POLICY_PATH_SOURCE_ID)
  const afterChange = session === undefined && significanceSignals.length === 0
    ? undefined
    : {
      ...(session === undefined ? {} : {
        session: {
          open: `${session.brief.label}开盘（本机 ${session.brief.localTime}）`,
          openInstant: session.openInstant,
          analyzedAt: snapshot.asOf,
          delayed: Date.parse(snapshot.asOf) - Date.parse(session.openInstant) > 0,
          typical: {
            liquidity: session.brief.liquidity,
            volatility: session.brief.typicalVolatility,
            dominantDrivers: [...session.brief.dominantDrivers],
            tradingStyle: session.brief.typicalTradingStyle,
            checkpoints: [...session.brief.checkpoints]
          }
        }
      }),
      ...(significanceSignals.length > 0 ? {
        triggers: platformDescribeSignificanceSignals(significanceSignals as readonly SignificanceSignal[], input.vocabulary, {
          'provider-surprise': 'provider 日历的发布显著偏离市场预期（来源未验证，非官方值）'
        })
      } : {})
    }
  const language = (frozen.proseLanguage ?? 'zh-CN') as AnalysisProseLanguage
  return {
    snapshot,
    language,
    vocabulary: input.vocabulary,
    ...(input.spec.outputSchemaVersion === 1
      ? { news: newsPromptInputOf(snapshot, language, input.timeZone) }
      : {}),
    outputPolicy: marketAnalysisValidationPolicy,
    outputSchemaOptions: {
      assetPlaceholder: 'BTC 或 ETH',
      eventKeyDescription: '<可选：输入里那条日历事实的 calendarEventKey 原文；不指向具体某一场就删掉这个键>'
    },
    profileLabels: { triggerMacro: '宏观', triggerSentiment: '舆情', holdings: '持仓', funding: '费率' },
    ruleConditions: {
      positioning: facts.some(fact => fact.metric === 'positioning-state'),
      divergence: facts.some(fact => String(fact.metric).startsWith('divergence-')),
      readerEntered: caveats.includes(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue),
      newsSentiment: facts.some(fact => fact.metric === 'news-sentiment'),
      policy: policyFacts.length > 0,
      policyUnavailable: caveats.includes(MARKET_ANALYSIS_CONTEXT_CAVEATS.policyPathUnavailable)
        && policyFacts.length === 0,
      significance: significanceSignals.length > 0
    },
    ...(significanceSignals.length === 0 ? {} : { significanceSignals }),
    callbacks: {
      isMarketReactionFact: fact => isMarketReactionFact(fact),
      marketReactionFactCoverageIncomplete: fact => marketReactionFactCoverageIncomplete(fact),
      calendarEventKeyOfEvidenceRef: evidenceRefId =>
        evidenceRefId?.startsWith('macro-calendar:') === true ? eventKeyOfEvidenceRef(evidenceRefId) : null
    },
    extras: {
      ...(context.profile === undefined ? {} : { profile: context.profile }),
      ...(context.newsRule === undefined
        ? {}
        : { systemRules: [context.newsRule.rule], changeRule: context.newsRule.changeRule }),
      ...(afterChange === undefined ? {} : { afterChange })
    }
  }
}

/**
 * S2 news 身份（outputSchemaVersion 1）的 user 载荷材料：只用能力根入口导出的切片与判据，
 * 平台渲染 news/facts/marketFactRefs/calendarFactRefs/observedAtText。
 */
function newsPromptInputOf(
  snapshot: EvidenceSnapshot & { change: SnapshotChange },
  language: AnalysisProseLanguage,
  timeZone: string
): BuildAnalysisPromptInput['news'] {
  const slice = selectNewsPromptFacts({
    facts: (snapshot.facts ?? []) as Parameters<typeof selectNewsPromptFacts>[0]['facts'],
    asOf: snapshot.asOf,
    ...(snapshot.trigger === undefined ? {} : { trigger: snapshot.trigger }),
    citableEvidenceRefIds: (snapshot.evidenceRefs ?? []).map(ref => ref.evidenceRefId)
  })
  return {
    facts: slice.facts,
    isMarketFact: fact => isMarketReading(fact as Parameters<typeof isMarketReading>[0]),
    isCalendarFact,
    observedAtText: fact => newsObservedAtText(fact, { timeZone, language })
  }
}

/** 能力 `validateOutput` 的信封 → 产品线结果；保留旧 `finalizeValidation` 读取的 `rule`/`detail` 口径。 */
export function validationResultForLine(
  verdict: AnalysisValidationVerdict<unknown>,
  news?: Readonly<{ identityLine?: string; language?: AnalysisProseLanguage }>
): AnalysisLineValidationResult {
  if (verdict.ok) {
    const value = verdict.output
    const isNewsBody = typeof value === 'object' && value !== null
      && ['what', 'reading', 'outlook', 'gaps'].every(key => key in value)
    const newsParagraphs = isNewsBody
      ? toSummaryParagraphs(value as Parameters<typeof toSummaryParagraphs>[0], news?.language ?? 'zh-CN')
      : undefined
    const identityLine = news?.identityLine
    return {
      ok: true,
      value,
      redactions: verdict.redactions ?? [],
      ...(verdict.notApplicable === undefined
        ? {}
        : { notApplicable: verdict.notApplicable as readonly AnalysisRuleNotApplicable[] }),
      ...(verdict.contentNotes === undefined ? {} : { contentNotes: verdict.contentNotes }),
      ...(newsParagraphs === undefined
        ? {}
        : {
          ...(identityLine === undefined ? {} : { identityLine }),
          paragraphs: identityLine === undefined
            ? newsParagraphs
            : { ...newsParagraphs, summary: withNewsIdentityLine(newsParagraphs.summary, identityLine) }
        })
    }
  }
  return {
    ok: false,
    errorCode: verdict.errorCode,
    ...(verdict.rule === undefined ? {} : { rule: verdict.rule }),
    ...(verdict.detail === undefined ? {} : { detail: verdict.detail })
  }
}

/**
 * 组装 hooks 驱动并按身份路由：已切身份走 hooks 驱动的 `buildMessages`/`validateOutput`，
 * 其余身份保留产品驱动；DSH 作者消息与 `tryEarlyDialogue` 等仍由产品驱动提供。
 */
export function createProductHooksRunDriver<
  TFrozen,
  TContext,
  TValidation extends AnalysisValidationBase
>(input: Readonly<{
  registry: AnalysisHookRegistry
  productDriver: HookDrivenRunDriver<TFrozen, TContext, TValidation>
  now: () => string
  timeZone: () => string
  getLanguage?: () => Promise<AnalysisProseLanguage>
  snapshotOf: (frozen: TFrozen) => EvidenceSnapshot
  promptInputOf: (input: Readonly<{
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    hooks: AnalysisCapabilityHooks
    spec: AnalysisPromptSpec
    significanceSignals?: readonly unknown[]
  }>) => Omit<BuildAnalysisPromptInput, 'spec'>
  validationResultOf: (input: Readonly<{
    run: AnalysisRun
    frozen: TFrozen
    context: TContext
    hooks: AnalysisCapabilityHooks
    raw: string
    verdict: AnalysisValidationVerdict<unknown>
  }>) => TValidation
  switchedIdentities?: readonly SwitchedIdentity[]
}>): HookDrivenRunDriver<TFrozen, TContext, TValidation> {
  const switchedIdentities = input.switchedIdentities ?? capabilityAnalysisHooksSwitches
  const pendingSignificance = new Map<string, readonly unknown[]>()
  const hooksDriver = createHooksAnalysisRunDriver<TFrozen, TContext, TValidation>(input.registry, {
    now: input.now,
    timeZone: input.timeZone,
    ...(input.getLanguage === undefined ? {} : { getLanguage: input.getLanguage }),
    resolveModelGate: entry => input.productDriver.resolveModelGate(entry),
    freezeEvidence: entry => input.productDriver.freezeEvidence(entry),
    prepareContext: entry => input.productDriver.prepareContext(entry),
    snapshotOf: input.snapshotOf,
    promptInputOf: ({ run, frozen, context, hooks, spec }) => input.promptInputOf({
      run,
      frozen,
      context,
      hooks,
      spec,
      ...(pendingSignificance.has(run.id) ? { significanceSignals: pendingSignificance.get(run.id)! } : {})
    }),
    validationResultOf: ({ run, frozen, context, hooks, raw, verdict }) => input.validationResultOf({
      run, frozen, context, hooks, raw, verdict
    }),
    isRepairable: (errorCode, context) => input.productDriver.isRepairable(errorCode, context),
    isContentRule: rule => input.productDriver.isContentRule(rule),
    repairMessages: entry => input.productDriver.repairMessages(entry),
    finalizeValidation: entry => input.productDriver.finalizeValidation(entry),
    persist: entry => input.productDriver.persist(entry),
    ...(input.productDriver.tryEarlyDialogue === undefined
      ? {}
      : { tryEarlyDialogue: entry => input.productDriver.tryEarlyDialogue!(entry) })
  })
  const hooksFor = (run: AnalysisRun): AnalysisCapabilityHooks | undefined => {
    const resolved = input.registry.resolve({
      triggerKey: run.triggerKey,
      moduleId: run.moduleId ?? null,
      triggerEventKey: run.triggerEventKey ?? null,
      analysisKind: run.analysisKind
    })
    return resolved !== undefined && isSwitchedIdentity(resolved.hooks, switchedIdentities)
      ? resolved.hooks
      : undefined
  }
  return {
    ...input.productDriver,
    async buildMessages(entry) {
      if (hooksFor(entry.run) === undefined) return input.productDriver.buildMessages(entry)
      // DSH 作者消息仍由旧产品驱动产出（它只在有 authorInvocation.buildMessages 时走 DSH 分支）。
      if ((entry.authorInvocation as { buildMessages?: unknown } | undefined)?.buildMessages !== undefined) {
        return input.productDriver.buildMessages(entry)
      }
      if (entry.significanceSignals !== undefined) pendingSignificance.set(entry.run.id, entry.significanceSignals)
      else pendingSignificance.delete(entry.run.id)
      try {
        return await hooksDriver.buildMessages(entry)
      } finally {
        pendingSignificance.delete(entry.run.id)
      }
    },
    validateOutput(entry) {
      return hooksFor(entry.run) === undefined
        ? input.productDriver.validateOutput(entry)
        : hooksDriver.validateOutput(entry)
    }
  }
}

/**
 * 冻结/入队处对已切身份走能力 `buildSnapshot`；未切身份返回 `undefined`，由产品旧
 * `prepareMarketAnalysisSnapshot` 继续处理。
 */
export async function buildSwitchedAnalysisSnapshot(input: Readonly<{
  trigger: Readonly<{
    triggerKey: string
    moduleId?: string | null
    triggerEventKey?: string | null
    analysisKind?: string
    triggeredItemId?: string
  }>
  eventGroupId: string
  asOf: string
  timeZone: () => string
  getLanguage?: () => Promise<AppLanguage>
  registry?: AnalysisHookRegistry
  switchedIdentities?: readonly SwitchedIdentity[]
}>): Promise<EvidenceSnapshot | undefined> {
  const identities = input.switchedIdentities ?? capabilityAnalysisHooksSwitches
  if (identities.length === 0) return undefined
  const registry = input.registry ?? createProductAnalysisHookRegistry()
  const resolved = resolveHookOf(registry, input.trigger)
  if (resolved === undefined) return undefined
  if (!isSwitchedIdentity(resolved.hooks, identities)) return undefined
  const analysisKind = (input.trigger.analysisKind ?? 'market') as AnalysisRun['analysisKind']
  const run: AnalysisRun & Readonly<{ triggeredItemId?: string }> = {
    id: `pending-snapshot-${input.eventGroupId}`,
    schemaVersion: 1,
    analysisKind,
    ...(input.trigger.moduleId === undefined ? {} : { moduleId: input.trigger.moduleId }),
    ...(input.trigger.triggerEventKey === undefined ? {} : { triggerEventKey: input.trigger.triggerEventKey }),
    eventGroupId: input.eventGroupId,
    snapshotId: '',
    snapshotHash: '',
    analysisPhase: 'initial',
    triggerKey: input.trigger.triggerKey,
    idempotencyKey: `pending-snapshot-${input.eventGroupId}`,
    status: 'queued',
    attempt: 1,
    retryOfRunId: null,
    modelProviderId: null,
    modelId: null,
    policyVersion: '',
    promptVersion: '',
    skillVersion: '',
    outputSchemaVersion: 1,
    jobRunId: null,
    traceId: null,
    failureCode: null,
    failureDetailCode: null,
    validationMode: null,
    queuedAt: input.asOf,
    startedAt: null,
    completedAt: null,
    ...(input.trigger.triggeredItemId === undefined ? {} : { triggeredItemId: input.trigger.triggeredItemId })
  }
  const context: AnalysisRunContext = {
    run,
    now: input.asOf,
    timeZone: input.timeZone(),
    ...(input.getLanguage === undefined ? {} : { getLanguage: input.getLanguage })
  }
  return resolved.hooks.buildSnapshot(context)
}
