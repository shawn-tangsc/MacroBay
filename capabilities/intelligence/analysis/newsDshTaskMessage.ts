import type { StructuredModelMessage } from '@platform/ai/invocation/structuredModelInvocationTypes'
import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { buildDshTaskMessage, type DshAnalysisTaskMessageInput } from '@platform/ai/analysis-run/prompt/dshTaskMessage'
import { buildAnalysisReferenceMap } from '@platform/ai/analysis-run/prompt/referenceHandles'
import type { AnalysisDomain } from '@capabilities/shared-contracts'

import { newsQualityCriteria } from '../contracts/newsQualityCriteria'
import { newsPromptSchemaExample } from './newsAnalysisPrompt'
import { logNewsFactSummaryFallback, newsFactSummaryContext, usableNewsFactSummary } from './newsFactSummary'
import { newsInterpretationShapeRule } from './newsInterpretationTemplate'
import { newsObservedAtText } from './newsTimeText'
import { logThinNewsPromptSlice, newsPromptMessageSize, selectNewsPromptFacts } from './newsPromptSlice'

/**
 * 舆情档（申猴）DSH 任务消息的内容：新闻线单发契约 + 五段顺序 + 身份行规则。
 *
 * 从产品 `analysis/analysisDshTaskMessage.ts` 的新闻分支迁入能力包；通用消息外壳在
 * `@platform/ai/analysis-run/prompt/dshTaskMessage`。人设仍归 bot 自己的 SKILL.md，这里没有系统消息。
 */
export function buildNewsDshAnalysisTaskMessage(
  input: DshAnalysisTaskMessageInput
): readonly StructuredModelMessage[] {
  const { task } = input
  const allFacts = input.facts as readonly AgentFact<AnalysisDomain>[]
  const triggerFact = allFacts.find(fact =>
    typeof (fact as { factId?: unknown }).factId === 'string' && (fact.factId as string).startsWith('triggered-news:'))
  const slice = selectNewsPromptFacts({
    facts: allFacts,
    asOf: task.asOf,
    ...(triggerFact === undefined
      ? {}
      : { trigger: { factId: triggerFact.factId, ...(triggerFact.evidenceRefId === undefined ? {} : { evidenceRefId: triggerFact.evidenceRefId }) } }),
    citableEvidenceRefIds: (input.evidenceRefs as readonly Readonly<{ evidenceRefId?: unknown }>[])
      .flatMap(ref => typeof ref.evidenceRefId === 'string' ? [ref.evidenceRefId] : [])
  })
  const timeZone = task.timeZone ?? 'UTC'
  const slicedFacts = slice.facts.map(fact => {
    const text = newsObservedAtText(fact, { timeZone, language: task.language })
    return text.length === 0 ? fact : { ...fact, observedAtText: text }
  })
  const keptEvidence = new Set(slice.facts.flatMap(fact => fact.evidenceRefId === undefined ? [] : [fact.evidenceRefId]))
  const evidenceRefs = (input.evidenceRefs as readonly Readonly<{ evidenceRefId?: unknown }>[])
    .filter(ref => keptEvidence.has(String(ref.evidenceRefId)))
  const knownEvidence = new Set((input.evidenceRefs as readonly Readonly<{ evidenceRefId?: unknown }>[])
    .flatMap(ref => typeof ref.evidenceRefId === 'string' ? [ref.evidenceRefId] : []))
  const handledEvidence = allFacts.filter(fact =>
    fact.evidenceRefId !== undefined && fact.evidenceRefId !== null && knownEvidence.has(fact.evidenceRefId))
  const references = buildAnalysisReferenceMap({
    facts: handledEvidence,
    evidenceRefs: (input.evidenceRefs as readonly Readonly<{ evidenceRefId?: unknown }>[])
      .flatMap(ref => typeof ref.evidenceRefId === 'string' ? [{ evidenceRefId: ref.evidenceRefId }] : [])
  })
  const handleOfFact = (factId: string): string => references.factHandleById.get(factId) ?? factId
  const handleOfEvidence = (evidenceRefId: string | null | undefined): string | undefined =>
    evidenceRefId === null || evidenceRefId === undefined ? undefined : references.evidenceHandleById.get(evidenceRefId) ?? evidenceRefId
  const usableSummary = usableNewsFactSummary(input.factSummary, input.newsBodyText ?? '')
  if (usableSummary === undefined) {
    logNewsFactSummaryFallback(input.task.role === 'news-sentiment' ? triggerFact?.factId : undefined, input.factSummary === undefined ? 'absent' : 'unusable')
  }
  const factLines = slicedFacts.map(fact => ({
    ...(usableSummary !== undefined && (fact.factId.startsWith('triggered-news:') || fact.metric === 'event-excerpt')
      ? { value: undefined }
      : { value: fact.value }),
    factRef: handleOfFact(fact.factId),
    ...(fact.evidenceRefId === null || fact.evidenceRefId === undefined ? {} : { evidenceRef: handleOfEvidence(fact.evidenceRefId) }),
    metric: fact.metric,
    ...(fact.subject === undefined ? {} : { subject: fact.subject }),
    ...(fact.subjectLabel === undefined ? {} : { subjectLabel: fact.subjectLabel }),
    unit: fact.unit,
    ...(fact.observedAt === undefined ? {} : { observedAtText: newsObservedAtText(fact, { timeZone, language: task.language }) })
  }))
  const newsEvidenceRef = handleOfEvidence(triggerFact?.evidenceRefId)
  const marketFactRefs = slice.marketFacts.map(fact => handleOfFact(fact.factId))
  const calendarFactRefs = slice.calendarFacts.map(fact => handleOfFact(fact.factId))
  const bodyLines = [
    '## 你要交什么',
    '按你自己那份 skill 的写法，为**一条新闻**写解读，并且只输出一个 JSON 对象（不要 Markdown、不要额外顶层或嵌套字段）。',
    '字段结构如下（字符串说明是类型说明，不能原样复制）：',
    JSON.stringify(newsPromptSchemaExample()),
    '**顶层恰好是这四项**：`what`、`reading`、`outlook`、`gaps`。除此以外不增不减——多一个键、少一个键都会被整份拒收。',
    '',
    '五段顺序固定，由字段承载，模型没有调换段落的自由：',
    '1. **什么时间收到哪条新闻**：身份行（时间 + 来源 + 标题）由代码拼好、原样放在输出第一段开头，模型一个字都不改，也不重复来源。',
    '2. **大概发生了什么**：`what.actor` 写谁、`what.action` 写做了什么、`what.whyRelated` 写为什么与加密市场有关并说出偏向（偏多 / 偏空 / 中性）。',
    '3. **分析下来是什么**：`reading.checks` 是支撑或否证这条新闻的读数，每条 `statement` 必须逐字包含该事实的 `observedAtText` 原串；`verdict` 与 `contradiction` 按读数事实给。',
    '4. **会有什么影响**：`outlook.direction` + `outlook.mechanism` 写方向、传到哪个变量、多快。',
    '5. **什么情况下作废**：`outlook.invalidation` 与 `outlook.watchFor` 必须指得到本次证据里的事实；指不到就写进 `gaps`，不许编。',
    '',
    '**引用方式**：`what.evidenceRef` 填 `news.evidenceRef` 那个句柄；`checks[].evidenceRef` 填事实的 `evidenceRef` 句柄；`outlook.watchFor[].ref` 与 `outlook.invalidation.factRef` 填事实的 `factRef` 句柄（例如 f1、e1）。**只填句柄，不写长 id**——长 id 服务端还原不了，整份会被判「引用对不上」。',
    '**不许写的东西**：不写「没有读数」「信息增量来自…」这类过程话；不写时段名（亚洲盘 / 欧洲盘）；数字只能引用证据里已有的，不许自己算。',
    '**事件发生时间**：段 1 第二行说的是**新闻里那件事什么时候发生**，不是新闻发布时间（发布时间在原文链接里就有）。正文写明时点就照原文给 `what.eventTime.text`，能确定换算再给 `eventTime.instant`；正文没写就**不给这个键**，不许拿发布时间顶替。',
    '',
    ...newsQualityCriteria(task.language),
    '',
    newsInterpretationShapeRule(task.language),
    ...(input.taskRules === undefined ? [] : ['', ...input.taskRules])
  ]
  const content = buildDshTaskMessage({
    task,
    bodyLines,
    evidence: {
      asOf: task.asOf,
      news: {
        evidenceRef: newsEvidenceRef ?? null,
        ...(usableSummary === undefined ? {} : { factSummary: usableSummary, context: newsFactSummaryContext(input.newsBodyText) })
      },
      facts: factLines,
      marketFactRefs,
      calendarFactRefs
    }
  })
  const text = String(content[0]!.content)
  logThinNewsPromptSlice({ channel: 'dsh', asOf: task.asOf, marketFacts: slice.marketFacts.length, totalFacts: slice.totalFacts })
  const size = newsPromptMessageSize(text)
  console.log(JSON.stringify({
    marker: 'MI_NEWS_PROMPT_SLICE', channel: 'dsh', asOf: task.asOf,
    factsTotal: slice.totalFacts, factsSent: slice.facts.length, evidenceRefsSent: evidenceRefs.length,
    bytes: size.bytes, estimatedTokens: size.estimatedTokens
  }))
  return content
}
