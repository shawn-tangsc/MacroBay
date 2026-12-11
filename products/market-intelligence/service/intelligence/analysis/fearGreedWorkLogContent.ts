import { analysisModelVocabulary, readableFactValueName } from './analysisModelVocabulary'

/**
 * 殿上「寅虎 · 恐惧贪婪」那一行的内容：**一条记录一个读数**（用户 2026-12-11 定）。
 *
 * 补的是写侧：库里原来是 `title_params_json = {}` / `payload_json = {}`，殿上只剩一个打卡点，
 * 管理者读不出「这一轮情绪落在哪、比上次怎么变的」。
 *
 * - `title_params_json.object`：指数 + 档位（如「恐惧贪婪 62 · 贪婪档」）；
 * - `payload_json.summary`：≤2 行——先读数与跨档变化，再一句判断（取本次结论的原句）；
 *   没有判断就只报事实（走向 + 档内天数），**不拿规则拼一句像判断的话**。
 *
 * 两条口径（2026-12-11 产品与架构师定）：
 * 1. **`object` 只放对象本身**：指数读不到时对象与摘要都不写，只写 `completeness = 'no-reading'`
 *    （与辰龙、戌狗两支同一条口径，2026-12-11）；库里不许出现「这次没读到」这类具名占位串。
 * 2. **判断不是写点拼的**：只从本次运行的结论里**原样取一句**（`expectation` 的首句），
 *    取不到就不写这一段。
 *
 * 只用这次运行快照里的事实（`fear-greed-index` / `-band` / `-previous-band` /
 * `-change-points` / `-band-streak-days`），不另取数；不编。
 * 档位词只有一处来源（`analysisModelVocabulary` 的 `fearGreedBand`），不在这里另抄一份。
 */
export type FearGreedWorkLogFact = Readonly<{ metric: string; value: string | number | null }>

export type FearGreedWorkLogContent = Readonly<{
  titleParams: Readonly<Record<string, string>>
  payload: Readonly<Record<string, unknown>>
}>

const bandName = (key: string | undefined): string | undefined =>
  key === undefined ? undefined : readableFactValueName(analysisModelVocabulary, 'fear-greed-band', key)

export function fearGreedWorkLogContent(
  facts: readonly FearGreedWorkLogFact[],
  /** 本次结论里的一句判断（原样引用，调用方截到首句）；没有就不传。 */
  judgement?: string
): FearGreedWorkLogContent {
  const readNumber = (metric: string): number | undefined => {
    const fact = facts.find((entry) => entry.metric === metric)
    return fact !== undefined && typeof fact.value === 'number' && Number.isFinite(fact.value) ? fact.value : undefined
  }
  const readText = (metric: string): string | undefined => {
    const fact = facts.find((entry) => entry.metric === metric)
    return fact !== undefined && typeof fact.value === 'string' && fact.value !== '' ? fact.value : undefined
  }

  const index = readNumber('fear-greed-index')
  if (index === undefined) {
    return Object.freeze({
      titleParams: Object.freeze({}),
      payload: Object.freeze({ completeness: 'no-reading' })
    })
  }

  const bandKey = readText('fear-greed-band')
  const previousKey = readText('fear-greed-previous-band')
  const band = bandName(bandKey)
  const previous = bandName(previousKey)
  const change = readNumber('fear-greed-change-points')
  const streak = readNumber('fear-greed-band-streak-days')

  const bandText = band === undefined ? '档位未给' : `${band}档`
  const object = `恐惧贪婪 ${index} · ${bandText}`

  const first = [
    `读数 ${index}（${bandText}）`,
    change === undefined
      ? '这次没有与上一次发布的对比读数'
      : `较上次发布 ${change > 0 ? '+' : ''}${change} 点`,
    band !== undefined && previous !== undefined && band !== previous
      ? `跨档：${previous}→${band}`
      : band !== undefined && previous !== undefined ? '在档内' : ''
  ].filter((part) => part !== '')

  const judgementLine = judgement === undefined || judgement.trim() === '' ? '' : `判断：${judgement.trim()}`
  const second = judgementLine !== ''
    ? judgementLine
    : change === undefined
      ? ''
      : `走向：${change > 0 ? '情绪在走高' : change < 0 ? '情绪在走低' : '情绪与上次持平'}${streak === undefined ? '' : `，已连续 ${streak} 天在${bandText}`}。`

  const lines = [first.join('，'), second].filter((line) => line !== '')
  return Object.freeze({
    titleParams: Object.freeze({ object }),
    payload: Object.freeze({ summary: lines.join('\n') })
  })
}
