import type {
  AnalysisCapabilityHookContribution,
  AnalysisContentCheckResult,
  AnalysisContextCaveat,
  AnalysisContextMetric,
  AnalysisReadableName,
  AnalysisReadableNames,
  AnalysisValidateContext
} from '@platform/ai/analysis-run/contracts/hooks'
import { analysisValidationRules } from '@platform/ai/analysis-run/validation/rules'

import { INTELLIGENCE_MONKEY_AGENT_ID } from '../agents/roles'
import { intelligenceAnalysisVocabulary } from './analysisVocabulary'
import {
  NEWS_ANALYSIS_PROMPT_VERSION,
  NEWS_ANALYSIS_SKILL_VERSION
} from './newsAnalysisLine'
import { newsSentimentTriggerFactVerdict } from './newsSentimentTriggerFactValidation'

/**
 * intelligence（申猴 · 情报黑市）的能力分析钩子贡献（第 2 类，身份 intelligence / news / news-sentiment）。
 *
 * 本文件只交付槽位：触发键声明、可读名词表、上下文缺口与读数指标、新闻领域内容校验、
 * 新闻档位与多轮对话档位、署名角色。完整基础钩子（matchTrigger/buildPrompt/buildSnapshot/
 * validateOutput）由后续平台接入批次补齐后，装配处用 `mergeAnalysisHookSlots` 把同身份的
 * 槽位并入基础钩子。
 *
 * 故意留空的槽位：
 * - `selfReview`：产品 `analysisSelfReview` 是寅虎（恐惧贪婪）六路 legs + 四段的自审，不是
 *   新闻领域；新闻侧没有独立自审回合，不造空规则。
 * - `decideRun` / 自定义 `triggerOrigin`：本批只交 `triggerKeys` 声明，触发门闸仍走现有链路。
 * - 对话引擎的 `dialogue.start` / `answer`：新闻多轮题面与回答解析在 `newsInterpretationRounds`
 *   / `newsInterpretationRoundsRun`，引擎接口定稿前不自定义返回形状。
 */

/** 新闻 / 判读相关触发前缀：自动信号键与手动按条解读键。 */
export const INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX = 'signal.news-sentiment.'
export const INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY = 'news.manual'

/** 新闻档位 id：与 analysisId / moduleId 同一枚，平台按它解析新闻档位与对话档。 */
export const INTELLIGENCE_NEWS_PROFILE_ID = 'news-sentiment'

type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

const intelligenceReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(intelligenceAnalysisVocabulary.metric),
  caveat: localizedZh(intelligenceAnalysisVocabulary.caveat)
})

const intelligenceContextCaveats: readonly AnalysisContextCaveat[] = Object.freeze(
  Object.keys(intelligenceAnalysisVocabulary.caveat).map(code => Object.freeze({ code }))
)

const intelligenceContextMetrics: readonly AnalysisContextMetric[] = Object.freeze(
  Object.keys(intelligenceAnalysisVocabulary.metric).map(code => Object.freeze({
    code,
    factIds: Object.freeze([code])
  }))
)

/** 市场输出形状的窄读法：只取新闻领域内容判据要读的论证区数组。 */
type NewsCheckOutput = Readonly<{
  knownFacts: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  transmissionHypotheses: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  marketReaction: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  supportingEvidence: readonly Readonly<{ evidenceRefId: string }>[]
  counterEvidence: readonly Readonly<{ evidenceRefId: string }>[]
  directions: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
  nextCatalysts: readonly Readonly<{ evidenceRefIds: readonly string[] }>[]
}>

function newsCheckOutputOf(output: unknown): NewsCheckOutput | undefined {
  if (typeof output !== 'object' || output === null) return undefined
  const record = output as Record<string, unknown>
  const arrays = [
    'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence',
    'counterEvidence', 'directions', 'nextCatalysts'
  ] as const
  return arrays.every(key => Array.isArray(record[key])) ? record as unknown as NewsCheckOutput : undefined
}

/**
 * 新闻领域的内容校验（来自 `analysisContentChecks` 的两条新闻判据）：
 * - `sentimentNotWeighed`：快照带重点舆情事实时，论证区至少引用一条；
 * - `newsSentimentTriggerFact`：舆情档的输出必须引用触发这次运行的那条新闻。
 *
 * 只报规则与细节，不判成败；输出不是市场形状（例如新闻线自己的四块正文）时返回空，不误报。
 * 触发锚点取冻结快照的 `trigger.itemId`（新闻触发事实的同一枚）；没有触发指针时
 * `newsSentimentTriggerFactVerdict` 记「不适用」并带具名原因，不静默放过。
 */
function intelligenceContentChecks(input: AnalysisValidateContext): readonly AnalysisContentCheckResult[] {
  const output = newsCheckOutputOf(input.output)
  if (output === undefined) return Object.freeze([])
  const facts = input.snapshot.facts
  const checks: AnalysisContentCheckResult[] = []

  const sentimentRefs = new Set(facts
    .filter(fact => fact.metric === 'news-sentiment' && typeof fact.evidenceRefId === 'string')
    .map(fact => fact.evidenceRefId as string))
  const cited = new Set<string>([
    ...output.knownFacts.flatMap(claim => claim.evidenceRefIds),
    ...output.transmissionHypotheses.flatMap(claim => claim.evidenceRefIds),
    ...output.marketReaction.flatMap(claim => claim.evidenceRefIds),
    ...output.supportingEvidence.map(claim => claim.evidenceRefId),
    ...output.counterEvidence.map(claim => claim.evidenceRefId),
    ...output.directions.flatMap(entry => entry.evidenceRefIds),
    ...output.nextCatalysts.flatMap(claim => claim.evidenceRefIds)
  ])
  if (sentimentRefs.size > 0 && ![...sentimentRefs].some(ref => cited.has(ref))) {
    checks.push(Object.freeze({ rule: analysisValidationRules.sentimentNotWeighed }))
  }

  const triggerItemId = input.snapshot.trigger?.itemId
  const verdict = newsSentimentTriggerFactVerdict(output, facts, {
    moduleId: input.run.moduleId ?? null,
    triggerKey: input.run.triggerKey,
    ...(triggerItemId === undefined ? {} : { newsAnchor: { state: 'anchor' as const, itemId: triggerItemId } })
  })
  if (verdict.kind === 'missing') {
    checks.push(Object.freeze({
      rule: analysisValidationRules.newsSentimentTriggerFact,
      detail: `news-item:${verdict.itemId}`
    }))
  } else if (verdict.kind === 'not-applicable') {
    checks.push(Object.freeze({
      rule: analysisValidationRules.newsSentimentTriggerFact,
      notApplicable: Object.freeze([verdict.note])
    }))
  }
  return Object.freeze(checks)
}

export const intelligenceAnalysisHookContributions = Object.freeze([
  Object.freeze({
    capabilityId: 'intelligence',
    analysisKind: 'news',
    analysisId: 'news-sentiment',
    slots: Object.freeze({
      triggerKeys: Object.freeze([
        Object.freeze({
          prefix: INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX,
          category: 'keySentiment',
          moduleId: 'news-sentiment'
        }),
        Object.freeze({
          prefix: INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY,
          category: 'readerRerun',
          moduleId: 'news-sentiment'
        })
      ]),
      readableNames: () => intelligenceReadableNames,
      caveats: () => intelligenceContextCaveats,
      contextMetrics: () => intelligenceContextMetrics,
      contentChecks: intelligenceContentChecks,
      profiles: Object.freeze([
        Object.freeze({
          id: INTELLIGENCE_NEWS_PROFILE_ID,
          triggerKeys: Object.freeze([
            INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX,
            INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY
          ]),
          moduleIds: Object.freeze(['news-sentiment']),
          promptVersion: NEWS_ANALYSIS_PROMPT_VERSION,
          skillVersion: NEWS_ANALYSIS_SKILL_VERSION
        })
      ]),
      dialogue: Object.freeze({
        profiles: Object.freeze([INTELLIGENCE_NEWS_PROFILE_ID])
      }),
      agentRole: () => Object.freeze({
        agentId: INTELLIGENCE_MONKEY_AGENT_ID,
        roleKey: 'news-sentiment'
      })
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
