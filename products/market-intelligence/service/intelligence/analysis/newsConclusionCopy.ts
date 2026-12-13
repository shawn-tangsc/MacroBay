import type { EvidenceSnapshot } from '../../../contracts/marketAnalysisContracts'
import type { NewsInterpretationBody } from '../../../contracts/newsInterpretationContracts'
import { sourceDisplayNameFor } from '../application/sourceDisplayNames'
import { formatShellInstant } from '@platform/ui/time/shellTimeFormat'

import { newsEventTimeText, newsPublicationTextOf, renderNewsInterpretationText } from './newsInterpretationTemplate'
import { newsInterpretationTemplateText } from '../../../contracts/newsInterpretationTemplateText'

/**
 * 一条新闻判读的**推送正文**：标题与五段都只在这里算一次（2026-12-13 用户截图后收口）。
 *
 * 抽成独立模块有两个理由：
 * 1. 它是读者唯一看得见的东西，值得能被单独跑一条真实数据来核对（验收就是这么做的）；
 * 2. 标题与来源的取法要和快照里的真实形状待在一起——**标题优先中文译文**（同一条新闻在
 *    快照里可能既有英文触发事实、又有一条带中文标题的同证据事实），来源名走注册表。
 *
 * 判断段只填**作废条件**（`outlook.invalidationText`）：方向与强度是内部标签，不进读者正文
 * （用户 2026-12-13 定）。作废条件缺席 → 整段不出现，绝不把方向单独留在那里。
 */
export function newsTitleOf(snapshot: EvidenceSnapshot): string | undefined {
  const trigger = snapshot.trigger
  const triggerFact = trigger === undefined
    ? undefined
    : snapshot.facts.find(fact => fact.factId === (trigger.factId ?? `triggered-news:${trigger.itemId}`))
  // 指针上没带证据 id 时用触发事实自己的那一个（老快照/窄夹具里常见）。
  const anchorRef = trigger?.evidenceRefId ?? triggerFact?.evidenceRefId
  const sameItem = anchorRef === undefined || anchorRef === null
    ? []
    : snapshot.facts.filter(fact => fact.evidenceRefId === anchorRef)
  const segmentOf = (fact: (typeof snapshot.facts)[number] | undefined): string | undefined => {
    const value = typeof fact?.value === 'string' ? fact.value : ''
    const segment = value.split('｜')[1]?.trim() ?? ''
    // 只认「看起来像标题」的那一段：夹具/老快照里这一位常是占位符（`title`）。
    return segment.length >= 8 ? segment : undefined
  }
  const candidates = [triggerFact, ...sameItem].map(segmentOf)
  // 中文标题优先（评分那次的译文就是它）：同一个证据在快照里两版都在时，别印英文原文。
  const chinese = candidates.find(title => title !== undefined && /\p{Script=Han}/u.test(title))
  if (chinese !== undefined) return chinese
  return segmentOf(triggerFact) ?? triggerFact?.subjectLabel?.trim()
}

/** 段 5 与来源行要的那条事实：触发指针找不到时退回「触发条目」那条事实。 */
function triggeredFactOf(snapshot: EvidenceSnapshot): (typeof snapshot.facts)[number] | undefined {
  const trigger = snapshot.trigger
  if (trigger === undefined) return undefined
  return snapshot.facts.find(fact => fact.factId === (trigger.factId ?? `triggered-news:${trigger.itemId}`))
}

export function newsPushBodyOf(input: Readonly<{
  snapshot: EvidenceSnapshot
  body: NewsInterpretationBody
  language: 'zh-CN' | 'en-US'
  timeZone?: string
}>): string {
  const { snapshot, body, language } = input
  const triggeredFact = triggeredFactOf(snapshot)
  const title = newsTitleOf(snapshot)
  const eventTimeText = newsEventTimeText(body.what.eventTime, { timeZone: input.timeZone ?? 'UTC', language })
  const sourceLabel = sourceDisplayNameFor(triggeredFact?.sourceId, language)
  // 发布时刻取**这条证据自己的** `publishedAt`（快照证据引用里就有，不是拿分析时刻顶）；
  // 按读者时区走平台统一格式化，本模块不手拼日期。
  const evidenceRef = snapshot.evidenceRefs.find(ref => ref.evidenceRefId === triggeredFact?.evidenceRefId)
  const publishedAt = evidenceRef?.publishedAt ?? null
  const publicationText = newsPublicationTextOf({
    ...(sourceLabel === undefined ? {} : { sourceLabel }),
    ...(publishedAt === null ? {} : { publishedAtText: formatShellInstant(publishedAt, { timeZone: input.timeZone ?? 'UTC' }) })
  }, language)
  const sourceUrl = triggeredFact?.sourceUrl
    ?? snapshot.evidenceRefs.find(ref => ref.evidenceRefId === triggeredFact?.evidenceRefId)?.sourceUrl
  return renderNewsInterpretationText({
    ...(title === undefined || title.length === 0 ? {} : { title }),
    ...(eventTimeText === undefined ? {} : { eventTimeText }),
    ...(sourceLabel === undefined ? {} : { sourceLabel }),
    ...(publicationText === undefined ? {} : { publicationText }),
    what: `${body.what.actor}${body.what.action}`.trim(),
    market: body.what.whyRelated.trim(),
    // 只放作废条件；方向与强度是内部标签，不进读者正文（用户 2026-12-13）。
    judgement: (body.outlook.invalidationText ?? '').trim(),
    ...(sourceUrl === undefined ? {} : { sourceUrl })
  }, language)
}

/**
 * 推送最末一行的素材 id（用户 2026-12-13）：巳蛇回头直接按这一行问结论。
 *
 * 取的是**这条判读自己的 `itemId`**（素材表的键），原样代入，不截断、不改格式；
 * 文案在 `contracts/newsInterpretationTemplateText.materialIdLine`（与五段标题同一份契约）。
 * 这一行只进推送（拼在理由句后面），卡片不印——卡片读的是正文五段，不含它。
 */
export function newsMaterialIdLineOf(itemId: string, language: 'zh-CN' | 'en-US'): string | undefined {
  const id = itemId.trim()
  if (id === '') return undefined
  return newsInterpretationTemplateText.materialIdLine[language].replace('{id}', id)
}
