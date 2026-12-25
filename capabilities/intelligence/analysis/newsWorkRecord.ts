import type {
  AnalysisWorkRecordContext,
  AnalysisWorkRecordHook
} from '@platform/ai/analysis-run/contracts/hooks'

import {
  ensureIntelligenceDeputyActorDeclarations,
  intelligenceActorDeclaration,
  intelligenceDeputyActorDeclarations
} from '../contracts/workLogActorDeclaration'
import type { NewsWorkLogJudgement } from '../contracts/newsWorkLogContent'
import { newsWorkRecordFieldsOf } from '../store/workLogNewsContent'
import { configuredIntelligenceRuntime } from './intelligenceRuntime'
import { newsAnalysisSigningAuthor } from './newsAnalysisAuthors'
import {
  INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY,
  INTELLIGENCE_NEWS_PROFILE_ID,
  INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX
} from './newsSentimentBase'

/** 新闻线的运行（与 `newsAnalysisUsage` 按类别认，不按单个触发键猜；历史行两种都有）。 */
function isNewsRun(run: AnalysisWorkRecordContext['run']): boolean {
  return run.analysisKind === 'news'
    || run.triggerKey === INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY
    || run.triggerKey.startsWith(INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX)
}

/** 从这次运行自己的输出里取「影响落在哪」那句（`what.whyRelated`）；不是非空字符串当缺。 */
function interpretationMarketOf(output: unknown): string | undefined {
  if (output === null || typeof output !== 'object') return undefined
  const what = (output as Record<string, unknown>).what
  if (what === null || typeof what !== 'object') return undefined
  const whyRelated = (what as Record<string, unknown>).whyRelated
  return typeof whyRelated === 'string' && whyRelated.trim() !== '' ? whyRelated : undefined
}

/** 判定读口从运行时端口取；未注入或读失败都只当拿不到（不抛、不阻塞写点）。 */
function newsJudgementOf(itemId: string): NewsWorkLogJudgement | undefined {
  const lookup = configuredIntelligenceRuntime()?.reads.newsJudgementOf
  if (lookup === undefined) return undefined
  try {
    return lookup(itemId)
  } catch {
    return undefined
  }
}

/**
 * 能力侧 `base.buildWorkRecord`（§4.1.15 / W2）：只产内容，不写库。
 *
 * 与 DB 旧路 `newsWorkLogContentOfRun` 共用 `newsWorkRecordFieldsOf` 一份对象/摘要拼法：
 * - itemId 取冻结快照的触发指针（`snapshot.trigger.itemId`）；
 * - 「影响哪些市场」取本次输出的 `what.whyRelated`；
 * - 标题（`titleZh`/`title`）、受众与兜底句取装配经 `configureIntelligenceRuntime(ports)`
 *   注入的 `reads.newsJudgementOf`（产品用 `createWorkLogNewsJudgement` 接评分库）。
 *
 * 不属于新闻线、缺 itemId、缺判定都返回 `undefined`（拿不到就不写），不替别人的记录编内容；
 * 写库、W2/W3 写点、workKey/账本身份拼装仍由平台/装配负责。
 */
export function buildNewsWorkRecord(input: AnalysisWorkRecordContext): AnalysisWorkRecordHook | undefined {
  if (!isNewsRun(input.run)) return undefined
  ensureIntelligenceDeputyActorDeclarations()
  const author = newsAnalysisSigningAuthor(input.run)
  if (author === undefined) return undefined
  const itemId = input.snapshot.trigger?.itemId
  if (itemId === undefined || itemId.trim() === '') return undefined
  const interpretationMarket = interpretationMarketOf(input.output)
  const fields = newsWorkRecordFieldsOf({
    itemId,
    ...(interpretationMarket === undefined ? {} : { interpretationMarket }),
    judgement: newsJudgementOf(itemId)
  })
  if (fields === undefined) return undefined
  const declaration = author.agentId === intelligenceActorDeclaration.actorKey
    ? intelligenceActorDeclaration
    : intelligenceDeputyActorDeclarations.find((candidate) => candidate.actorKey === author.agentId)
  const titleKey = declaration?.titleKeys.find(key => key.endsWith('.aiAction'))
  if (titleKey === undefined) return undefined
  return Object.freeze({
    actorKey: declaration!.actorKey,
    workKey: `run:${input.run.id}`,
    titleKey,
    titleParams: fields.titleParams,
    moduleId: INTELLIGENCE_NEWS_PROFILE_ID,
    detailRef: Object.freeze({ runId: input.run.id }),
    payload: fields.payload
  })
}
