import type {
  AnalysisCapabilityHookContribution,
  AnalysisContentCheckResult,
  AnalysisContextCaveat,
  AnalysisContextMetric,
  AnalysisDecisionContext,
  AnalysisRunDecision,
  AnalysisValidateContext
} from '@platform/ai/analysis-run/contracts/hooks'
import { analysisValidationRules } from '@platform/ai/analysis-run/validation/rules'

import { INTELLIGENCE_MONKEY_AGENT_ID } from '../agents/roles'
import { intelligenceAnalysisVocabulary } from './analysisVocabulary'
import {
  NEWS_ANALYSIS_PROMPT_VERSION,
  NEWS_ANALYSIS_SKILL_VERSION
} from './newsAnalysisLine'
import {
  INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY,
  INTELLIGENCE_NEWS_PROFILE_ID,
  INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX,
  buildNewsSentimentPrompt,
  matchNewsSentimentTrigger,
  newsSentimentReadableNames,
  validateNewsSentimentOutput
} from './newsSentimentBase'
import { buildNewsSentimentSnapshot } from './newsSentimentSnapshot'
import { buildNewsWorkRecord } from './newsWorkRecord'
import { newsSentimentTriggerFactVerdict } from './newsSentimentTriggerFactValidation'
import {
  decideNewsSentimentEscalation,
  decideNewsSentimentTrigger,
  newsSentimentEscalationTriggerKey,
  type NewsSentimentEscalationRow,
  type NewsSentimentTriggerInput
} from '../news-sentiment/newsSentimentTriggerPolicy'

/**
 * intelligence（申猴 · 情报黑市）的能力分析钩子贡献（第 2 类，身份 intelligence / news / news-sentiment）。
 *
 * 本文件交付槽位（触发键声明、可读名词表、上下文缺口与读数指标、新闻领域内容校验、
 * 新闻模块闸 `decideRun`、新闻档位与多轮对话档位、署名角色）与第 3 批 base 的全部四个方法：
 * `matchTrigger` / `buildPrompt` / `validateOutput`（`newsSentimentBase.ts`）与 `buildSnapshot`
 * （`newsSentimentSnapshot.ts`，§4.1.14 C：运行时经 `configureIntelligenceRuntime(ports)` 注入，
 * 未配置抛 `analysis-read-runtime-unconfigured`）。
 *
 * 故意留空的槽位：
 * - `selfReview`：复核产品 `analysisSelfReview` 后确认它只有寅虎（恐惧贪婪）六路 legs + 四段的
 *   自审，没有新闻领域部分；新闻侧没有独立自审回合，不造空规则。
 * - 自定义 `triggerOrigin`：触发键前缀已由 `triggerKeys` 声明，不再另写自定义分类。
 * - 对话引擎的 `dialogue.start` / `answer`：新闻多轮题面与回答解析在 `newsInterpretationRounds`
 *   / `newsInterpretationRoundsRun`，引擎接口定稿前不自定义返回形状。
 */

/** 新闻 / 判读相关触发前缀（定义在 `newsSentimentBase.ts`，这里转出保持既有入口不变）。 */
export {
  INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY,
  INTELLIGENCE_NEWS_PROFILE_ID,
  INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX
} from './newsSentimentBase'

const intelligenceContextCaveats: readonly AnalysisContextCaveat[] = Object.freeze(
  Object.keys(intelligenceAnalysisVocabulary.caveat).map(code => Object.freeze({ code }))
)

const intelligenceContextMetrics: readonly AnalysisContextMetric[] = Object.freeze(
  Object.keys(intelligenceAnalysisVocabulary.metric).map(code => Object.freeze({
    code,
    factIds: Object.freeze([code])
  }))
)

/**
 * 新闻模块闸的附加输入（产品 `analysisModuleGates` 的 `newsSentiment` / `escalation` /
 * `newsEnabledAt`）。`AnalysisDecisionContext` 目前只有 run/now/match，这三格以可选结构扩展传入；
 * 全部可选，因此 `decideNewsSentimentRun` 仍可直接挂到 `decideRun` 槽位，缺省时按产品原码 fail-closed。
 */
export type NewsSentimentDecisionInputs = Readonly<{
  newsSentiment?: NewsSentimentTriggerInput | 'missing'
  escalation?: NewsSentimentEscalationRow
  newsEnabledAt?: string
  /** 这次尝试的判定时刻；缺省用 run 上下文的 `now`（与产品 gate 的 asOf 同源）。 */
  newsAsOf?: string
}>

export type NewsSentimentDecisionContext = AnalysisDecisionContext & NewsSentimentDecisionInputs

/**
 * 重点舆情模块闸（原产品 `analysisModuleGates['news-sentiment']`）：只调本包策略，
 * 阈值/原因码不在这里复制。
 *
 * - 升级链（`newsSentimentEscalationTriggerKey`）：判升级行的时新与冷启动；没有升级行是装配错，
 *   直接抛出 `analysis-news-escalation-unavailable`（不许静默放掉一条升级）；
 * - 新闻判定链：库里查不到判定（`'missing'`）记 `sentiment-no-judgment`；没有判定输入是装配错，
 *   抛 `analysis-news-sentiment-unavailable`；
 * - 其余触发键（如手动 `news.manual`）不走这道模块闸，原样放行。
 */
export function decideNewsSentimentRun(input: NewsSentimentDecisionContext): AnalysisRunDecision {
  const triggerKey = input.run.triggerKey
  const asOf = input.newsAsOf ?? input.now
  if (triggerKey === newsSentimentEscalationTriggerKey) {
    if (input.escalation === undefined) throw new Error('analysis-news-escalation-unavailable')
    const verdict = decideNewsSentimentEscalation({
      row: input.escalation,
      asOf,
      enabledAt: input.newsEnabledAt
    })
    return verdict.decision === 'queued'
      ? Object.freeze({ kind: 'proceed' as const })
      : Object.freeze({ kind: 'skip' as const, reasonCode: verdict.reasonCode })
  }
  // 只有新闻信号键走这道模块闸；手动按条解读（`news.manual`）等其它键原样放行。
  if (!triggerKey.startsWith(INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX)) return Object.freeze({ kind: 'proceed' as const })
  if (input.newsSentiment === 'missing') {
    return Object.freeze({ kind: 'skip' as const, reasonCode: 'sentiment-no-judgment' })
  }
  if (input.newsSentiment === undefined) throw new Error('analysis-news-sentiment-unavailable')
  const verdict = decideNewsSentimentTrigger({
    record: input.newsSentiment,
    asOf,
    enabledAt: input.newsEnabledAt
  })
  return verdict.decision === 'queued'
    ? Object.freeze({ kind: 'proceed' as const })
    : Object.freeze({ kind: 'skip' as const, reasonCode: verdict.reasonCode })
}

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
      readableNames: () => newsSentimentReadableNames,
      caveats: () => intelligenceContextCaveats,
      contextMetrics: () => intelligenceContextMetrics,
      contentChecks: intelligenceContentChecks,
      decideRun: decideNewsSentimentRun,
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
    }),
    /** 第 3 批 base：四个基础钩子 + W2 `buildWorkRecord`（只产殿行内容，不写库）。 */
    base: Object.freeze({
      matchTrigger: matchNewsSentimentTrigger,
      buildPrompt: buildNewsSentimentPrompt,
      buildSnapshot: buildNewsSentimentSnapshot,
      buildWorkRecord: buildNewsWorkRecord,
      validateOutput: validateNewsSentimentOutput
    })
  })
] as const satisfies readonly AnalysisCapabilityHookContribution[])
