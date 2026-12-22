/**
 * 「这一页说的是哪一期」的读法（从 `calendarReleaseValueLookup` 抽出，2026-12-14）。
 *
 * 抽出来是因为它有两种读法，而两者必须分开：
 * 1. `periodStatedIn`：这一页**提到了**哪些期次；
 * 2. `periodStatedForValue`：这个**数值旁边**说的是哪一期——校验要的是后者。
 *
 * 原实现取「全文第一个期次」，真机上踩了两处（证据见 2026-12-14 检索侧排查）：
 * - 数据商页把**发布时刻**写在最前面（`Planned 2026-12-10 08:30`），第一个匹配到的就是发布月，
 *   而数据期次是 `November 2026`。于是页面明明写着 `Actual 2.9%`，却被判成「期次不符」；
 * - 周度/日度发布（钻机数、失业金、资产负债表）的期次是**一整天**，原文写 `2026-12-11`
 *   也只读得出 `2026-12`，与期望的 `2026-12-11` 永远不相等——这类行 100% 判 period-mismatch。
 *
 * 两条修正都只改「读得对不对」，**不放松判据**：读出来的期次仍要与这次要查的那一期逐字相等，
 * 读不出、对不上，照旧拒。
 */

/** 一段原文提到的某个期次，`at` 是它在文本里的位置（用来找离数值最近的那一句）。 */
export type PeriodMention = Readonly<{ period: string; kind: 'month' | 'date' | 'quarter'; at: number }>

const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'] as const

/** 全名与三字母缩写（`september` 另有 `sept` 这种四字母缩写），长的在前。 */
const englishMonthTokens: readonly string[] = Object.freeze(
  [...monthNames, ...monthNames.map((name) => name.slice(0, 3)), 'sept']
    .sort((left, right) => right.length - left.length)
)

const pad = (value: string): string => value.padStart(2, '0')

const quarterWords: Readonly<Record<string, string>> = Object.freeze({
  first: '1', second: '2', third: '3', fourth: '4',
  '1st': '1', '2nd': '2', '3rd': '3', '4th': '4',
  一: '1', 二: '2', 三: '3', 四: '4'
})

const quarterOfWord = (word: string): string | undefined => quarterWords[word.toLowerCase()]

/**
 * 原文里所有期次提及，按出现位置排序。
 *
 * 认：`2026-10-11`（整天）、`2026-10`、`2026年10月`、`October 2026`、`October 11, 2026`、
 * `10 月`（同年，用发布日的年份补——补完仍要等于要查的期次）。
 */
export function periodMentions(content: string, releaseDate: string): readonly PeriodMention[] {
  const text = content.replace(/\s+/gu, ' ')
  const releaseYear = releaseDate.slice(0, 4)
  const mentions: PeriodMention[] = []
  const push = (period: string, kind: PeriodMention['kind'], at: number): void => {
    if (!mentions.some((mention) => mention.period === period && mention.kind === kind)) {
      mentions.push({ period, kind, at })
    }
  }

  /** `2026-10-11`：整天。`2026-10`：月份。两者分开认，避免把整天截成月份。 */
  const iso = /(\d{4})-(\d{2})(?:-(\d{2}))?(?!\d)/gu
  for (let match = iso.exec(text); match !== null; match = iso.exec(text)) {
    const year = match[1]!
    const month = match[2]!
    const day = match[3]
    if (day === undefined) push(`${year}-${month}`, 'month', match.index)
    else push(`${year}-${month}-${pad(day)}`, 'date', match.index)
  }

  /**
   * 季度期次：`2026-Q3` / `2026 Q3` / `Q3 2026` / `third quarter 2026` / `2026年第三季度`。
   * 以前只认月与日，于是 GDP 这类季度指标的期次永远是 `2026-Q3`，页面上明明写着
   * `Q3 2026` 也被判 period-mismatch（2026-12-22 真机四条共识取证全是这一条）。
   */
  const isoQuarter = /(?<!\d)(\d{4})\s*[-/ ]?\s*Q\s*([1-4])(?!\d)/giu
  for (let match = isoQuarter.exec(text); match !== null; match = isoQuarter.exec(text)) {
    push(`${match[1]!}-Q${match[2]!}`, 'quarter', match.index)
  }
  const quarterFirst = /(?<![A-Za-z0-9])Q\s*([1-4])\s*[-/ ]?\s*(\d{4})(?!\d)/giu
  for (let match = quarterFirst.exec(text); match !== null; match = quarterFirst.exec(text)) {
    push(`${match[2]!}-Q${match[1]!}`, 'quarter', match.index)
  }
  const englishQuarter = /\b(first|second|third|fourth|1st|2nd|3rd|4th)\s+quarter(?:\s+of)?\s+(\d{4})\b/giu
  for (let match = englishQuarter.exec(text); match !== null; match = englishQuarter.exec(text)) {
    const quarter = quarterOfWord(match[1]!)
    if (quarter === undefined) continue
    push(`${match[2]!}-Q${quarter}`, 'quarter', match.index)
  }
  const cnQuarter = /(\d{4})\s*年\s*第?\s*([1-4一二三四])\s*季度/gu
  for (let match = cnQuarter.exec(text); match !== null; match = cnQuarter.exec(text)) {
    const quarter = quarterOfWord(match[2]!)
    if (quarter === undefined) continue
    push(`${match[1]!}-Q${quarter}`, 'quarter', match.index)
  }

  const cn = /(\d{4})\s*年\s*(\d{1,2})\s*月(?:\s*(\d{1,2})\s*日)?/gu
  for (let match = cn.exec(text); match !== null; match = cn.exec(text)) {
    const year = match[1]!
    const month = pad(match[2]!)
    const day = match[3]
    if (day === undefined) push(`${year}-${month}`, 'month', match.index)
    else push(`${year}-${month}-${pad(day)}`, 'date', match.index)
  }

  /**
   * 英文月份：全名与三字母缩写都认（数据商页写 `Dec 11 2026`，官方页写 `December 11, 2026`，
   * 是同一天的两种写法，不是两条规则）。比长度降序，避免 `dec` 先吃掉 `december` 的前三个字母。
   */
  const en = new RegExp(`\\b(${englishMonthTokens.join('|')})\\.?\\s+(?:(\\d{1,2}),?\\s+)?(\\d{4})\\b`, 'giu')
  for (let match = en.exec(text); match !== null; match = en.exec(text)) {
    const token = match[1]!.toLowerCase()
    const month = monthNames.findIndex((name) => name.startsWith(token.slice(0, 3))) + 1
    if (month <= 0) continue
    const year = match[3]!
    const day = match[2]
    if (day === undefined) push(`${year}-${pad(String(month))}`, 'month', match.index)
    else push(`${year}-${pad(String(month))}-${pad(day)}`, 'date', match.index)
  }

  /** 日在前：`11 December 2026`（官方与数据商页的另一种标准写法，同一天）。 */
  const enDayFirst = new RegExp(`\\b(\\d{1,2})\\s+(${englishMonthTokens.join('|')})\\.?,?\\s+(\\d{4})\\b`, 'giu')
  for (let match = enDayFirst.exec(text); match !== null; match = enDayFirst.exec(text)) {
    const token = match[2]!.toLowerCase()
    const month = monthNames.findIndex((name) => name.startsWith(token.slice(0, 3))) + 1
    if (month <= 0) continue
    push(`${match[3]}-${pad(String(month))}-${pad(match[1]!)}`, 'date', match.index)
  }

  // 只写「10 月」：年份用发布日的年份补，补完仍要等于要查的期次才可能通过。
  const monthOnly = /(?<![\d年])(\d{1,2})\s*月(?!\s*\d)/gu
  for (let match = monthOnly.exec(text); match !== null; match = monthOnly.exec(text)) {
    const month = Number(match[1])
    if (month < 1 || month > 12) continue
    push(`${releaseYear}-${pad(String(month))}`, 'month', match.index)
  }

  return mentions.sort((left, right) => left.at - right.at)
}

/** 这一页提到了哪些期次（第一个）。保留旧读法给「有没有说期次」这类判断用。 */
export function periodStatedIn(content: string, releaseDate: string): string | undefined {
  return periodMentions(content, releaseDate)[0]?.period
}

/**
 * **这个数值旁边**说的是哪一期：取离该数值最近的那一处提及。
 *
 * 期望期次是一整天时，只认整天（`2026-12-11` / `December 11, 2026`）——周度、日度发布的期次
 * 就是那一天，把 `2026-12` 当它等于那一天是把两件事混成一件。
 */
export function periodStatedForValue(
  content: string,
  value: string,
  releaseDate: string,
  expectedPeriod: string
): string | undefined {
  const mentions = periodMentions(content, releaseDate)
  /**
   * 期望期次的形状决定**只认哪一种提及**：整天只认整天、月份只认月份、季度只认季度。
   * 混在一起取最近的那一处，会让发布日（`December 23, 2026`）抢走数据期次 `November 2026`。
   * 认不出形状（非标准期次）才退回全部提及。
   */
  const expectedKind: PeriodMention['kind'] | undefined =
    /^\d{4}-\d{2}-\d{2}$/u.test(expectedPeriod) ? 'date'
      : /^\d{4}-\d{2}$/u.test(expectedPeriod) ? 'month'
        : /^\d{4}-Q[1-4]$/u.test(expectedPeriod) ? 'quarter' : undefined
  const usable = expectedKind === undefined
    ? mentions
    : mentions.filter((mention) => mention.kind === expectedKind)
  if (usable.length === 0) return undefined
  if (expectedKind === 'date') {
    // 整天期次：只有原文点名那一天才算说出来（与期望期次相等由调用方逐字比）。
    return usable.find((mention) => mention.period === expectedPeriod)?.period
      ?? usable.reduce((best, mention) => (mention.at < best.at ? mention : best)).period
  }
  const text = content.replace(/\s+/gu, ' ')
  const valueAt = text.indexOf(value)
  if (valueAt < 0) return usable[0]!.period
  return usable.reduce((best, mention) =>
    Math.abs(mention.at - valueAt) < Math.abs(best.at - valueAt) ? mention : best).period
}
