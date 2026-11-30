import type { BriefingConclusionSynthesis, DailyBriefingDocument } from '../../../contracts/dailyBriefing'
import { buildNumericFactWhitelist, findUnknownNumber } from './dailyBriefingNumericFacts'
import { missingTradingDayDate, staleTradingDayFacts } from './dailyBriefingTradingDayFacts'
import { editorialProse } from './dailyBriefingValidationProse'

/**
 * 读者能看到的正文，一次扫完。
 *
 * 这些判据必须扫**同一份文本、同一批位置**：分成两处组装，早晚一处扫到、一处漏掉——交易日日期那条
 * 一开始只覆盖导语，别的正文位置照样能引用上一场的数字而不交代是哪一天（用户 2026-11-30 抓的
 * 就是这个形状：同一个洞换个位置）。
 *
 * 正文位置的清单只有这里一处（`readerProseFields`）；判据本身不复制，还是
 * `dailyBriefingTradingDayFacts` 里那一份。
 *
 * 从 `dailyBriefingValidation.ts` 抽出来：那个文件顶在 498 行的基线上，加一个位置都加不进去。
 */

export type EditorialProseDefectCode = 'forbidden-content' | 'unknown-number' | 'missing-trading-day-date'
export type EditorialProseDefect = Readonly<{ code: EditorialProseDefectCode; detail: string }>

/** 写作那一步的正文（与 `editorialProse` 的入参同形，另加 document 与隐去条目的 id）。 */
type EditorialProseInput = Readonly<{
  document: DailyBriefingDocument
  lede: string
  items: readonly Readonly<{ why: string }>[]
  hidden: readonly Readonly<{ factId: string }>[]
  importance: readonly Readonly<{ reasonText?: string }>[]
  nextFocus?: Readonly<{ why: string; watch: readonly Readonly<{ condition: string; implication: string }>[] }>
  dataNote?: string | false
  invalidationNote?: string | false
  conclusionTranslation?: string | false
  conclusionSynthesis?: BriefingConclusionSynthesis
}>

export function checkEditorialProse(input: EditorialProseInput): Readonly<{
  /** 被隐去的候选标题出现在正文里：整条回复形状不对，调用方按 `failShape('prose')` 处理。 */
  hiddenTitleInProse: boolean
  defects: readonly EditorialProseDefect[]
}> {
  const { document } = input
  const prose = editorialProse(input)
  const proseLower = prose.toLowerCase()
  const hiddenTitleInProse = hiddenTitlesOf(document, input.hidden)
    .some((title) => proseLower.includes(title.trim().toLowerCase()))
  const defects: EditorialProseDefect[] = []
  const forbidden = forbiddenContent(prose)
  if (forbidden) defects.push({ code: 'forbidden-content', detail: forbidden })
  // Times are facts from calendar timestamps but are written as HH:mm, not as a bare number; do
  // not let a legitimate "20:30" fail the numeric whitelist. Counts of the shown candidate set are
  // also safe and are not stored as string tokens in the document.
  const numericProse = prose.replace(/\b\d{1,2}:\d{2}\b/g, ' ')
  const unknown = findUnknownNumber(numericProse, buildNumericFactWhitelist(document))
  if (unknown) defects.push({ code: 'unknown-number', detail: unknown })
  // 交易日窗口的事实被引用时，必须交代它属于哪一个交易日——**每个位置各自判**：
  // 段首说过一次、后面再引用另一场的数字，读者还是不知道。
  const staleTradingDay = staleTradingDayFacts(document)
  for (const entry of readerProseFields(input)) {
    const detail = missingTradingDayDate(entry.field, entry.text, staleTradingDay)
    if (detail !== undefined) defects.push({ code: 'missing-trading-day-date', detail })
  }
  return Object.freeze({ hiddenTitleInProse, defects: Object.freeze(defects) })
}

/**
 * 读者能看到的正文位置。**加一个位置只改这里**——它同时决定禁词、数字出处与交易日日期三条判据
 * 扫到哪些句子，三处不会各扫各的。
 */
function readerProseFields(input: EditorialProseInput): readonly Readonly<{ field: string; text: string }>[] {
  const fields: Array<{ field: string; text: string }> = [{ field: 'lede', text: input.lede }]
  // 这四处（Chief 2026-11-30 批）以前不扫：段首说了日期、段尾再引用另一场的数字，读者照样不知道。
  if (typeof input.dataNote === 'string') fields.push({ field: 'dataNote', text: input.dataNote })
  if (typeof input.invalidationNote === 'string') fields.push({ field: 'invalidationNote', text: input.invalidationNote })
  input.items.forEach((item, index) => fields.push({ field: `items[${index}].why`, text: item.why }))
  if (input.nextFocus !== undefined) {
    // 一句一句点名：`nextFocus.watch[0].implication` 比「nextFocus 里某处」更能让修复轮定位。
    fields.push({ field: 'nextFocus.why', text: input.nextFocus.why })
    input.nextFocus.watch.forEach((entry, index) => {
      fields.push({ field: `nextFocus.watch[${index}].condition`, text: entry.condition })
      fields.push({ field: `nextFocus.watch[${index}].implication`, text: entry.implication })
    })
  }
  return fields
}

/** 被隐去的候选标题：正文里出现它，等于把没选上的条目又写了一遍。 */
function hiddenTitlesOf(document: DailyBriefingDocument, hidden: readonly Readonly<{ factId: string }>[]): readonly string[] {
  return [
    ...document.news.items
      .filter((item) => hidden.some((entry) => entry.factId === `news:${item.itemId}`))
      .map((item) => item.translatedTitle ?? item.title),
    ...document.news.macro
      .filter((item) => hidden.some((entry) => entry.factId === `macro:${item.eventKey}`))
      .map((item) => item.title)
  ].filter((title) => title.trim().length >= 8)
}

function forbiddenContent(text: string): string | undefined {
  return /https?:\/\/\S*|www\.\S*|```|<script|建议\s*(?:买入|卖出|做多|做空)|目标价|必涨|必跌|price target|buy now|sell now|go long|go short/i.exec(text)?.[0]
}
