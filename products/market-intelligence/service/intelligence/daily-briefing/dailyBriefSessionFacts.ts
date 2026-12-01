import type { DailyBriefingDocument, DailyBriefingLocale } from '../../../contracts/dailyBriefing'
import { dailyBriefSessionCopy, dailyBriefSessionCopyText } from './dailyBriefEditorSessionNaming'
import { selectMacroAnalysisCandidates } from './dailyBriefingDocumentMacro'

/**
 * 会话里那段「这次读了什么」的事实摘要（写作会话的 context）。
 *
 * 从 `dailyBriefAgentTurn.ts` 抽出来：那个文件顶在 499 行的基线上，只许变小。这段与「挑哪些事实、
 * 写成什么」无关——它只是把这一期已经冻结的候选写成人能读的一段，供会话标题与首条说明用。
 */
export function factSummary(document: DailyBriefingDocument, locale: DailyBriefingLocale): Readonly<{ kind: string; label: string; detail: string }> {
  const copy = dailyBriefSessionCopy(locale)
  const fill = dailyBriefSessionCopyText
  const short = (title: string) => title.length > 54 ? `${title.slice(0, 54)}…` : title
  // 这一份是模型读到的候选：无值事件不在里面（`A0.12` ⑤）——它们由版面按确定性规则显示，
  // 不需要模型挑，也不该让模型读到"没拿到"再写成判断。
  const macro = selectMacroAnalysisCandidates(document.news.macroCandidates ?? document.news.macro)
    .slice(0, 8).map((item) => short(item.title))
  const news = document.news.items.slice(0, 8).map((item) => short(item.translatedTitle ?? item.title))
  const next = (document.next.candidates ?? [document.next.focus, ...document.next.items]).filter((item): item is NonNullable<typeof item> => Boolean(item)).slice(0, 6).map((item) => short(item.title))
  const details = [
    fill(copy.window, { start: document.edition.windowStart, end: document.edition.windowEnd }),
    fill(copy.macroCandidates, { count: String(macro.length), items: macro.join(copy.listSeparator) || copy.empty }),
    fill(copy.newsCandidates, { count: String(news.length), items: news.join(copy.listSeparator) || copy.empty }),
    fill(copy.next, { items: next.join(copy.listSeparator) || copy.empty })
  ].join('\n')
  return Object.freeze({ kind: 'daily-briefing-facts', label: copy.factsLabel, detail: details.slice(0, 700) })
}
