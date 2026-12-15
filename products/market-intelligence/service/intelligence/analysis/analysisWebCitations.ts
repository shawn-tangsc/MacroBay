/**
 * 联网取到的数字能不能进正文（架构师 2026-12-07 `8a75e4a`，Chief 转派）。
 *
 * 四条判据，全是事实比对，不看句式、不看模型自述：
 * 1. 同句必须带**来源名与取回时刻**，缺一个拒（`web-citation-missing-source`）；
 * 2. 引用值必须**真的出现在保存下来的页面正文里**，页面没有就拒（`web-number-not-on-page`）；
 * 3. 平台有该项时**必须用平台值**，web 值不同一律拒（`web-value-over-platform`）；
 * 4. 由平台读数**派生**的量（利差、合成隐含变动、任何变动/差/合成）不许用 web 值算（`web-derived-quantity`）。
 *
 * 这一层只做判定；证据的保存（来源名/URL/取回时刻/正文片段）与保留期归契约。
 */
export type WebCitation = Readonly<{
  sourceName: string
  url: string
  fetchedAt: string
  /** 保存下来的页面正文片段；判 2 只认它里面出现的值。 */
  excerpt: string
  /** 这条引用对应哪个 metric（可缺）：有它才能判「平台优先」与「派生量」。 */
  metric?: string
  /** 引用进正文的那些数（原样，不做单位换算）。 */
  values: readonly number[]
}>

export const webCitationRules = Object.freeze({
  missingSource: 'web-citation-missing-source',
  notOnPage: 'web-number-not-on-page',
  platformPreferred: 'web-value-over-platform',
  derived: 'web-derived-quantity',
  /** 由平台读数派生的量：其定义归本库，拿外部数套定义比缺着更坏。 */
  derivedMetrics: Object.freeze(['us-10y-2y-term-spread', 'policy-expectation-change-24h'])
})

export type WebCitationDefect = Readonly<{
  code: string
  citationIndex: number
  detail: string
}>

/** 页面正文里真的出现过的数：抽数字（含负号与小数），按数值等值比较。 */
export function numbersInText(text: string): readonly number[] {
  const found = text.match(/-?\d+(?:\.\d+)?/gu) ?? []
  return found.map(value => Number(value)).filter(value => Number.isFinite(value))
}

const sameValue = (left: number, right: number): boolean => Math.abs(left - right) < 1e-9

/**
 * 判一遍。`snapshotValues` 是本次快照里每个 metric 的值集合（平台读数）；`sentences` 是正文按句切开的句子，
 * 用来判「同句带来源与时刻」——不在这里重新分句，切法由调用方一处决定。
 */
export function webCitationDefects(input: Readonly<{
  citations: readonly WebCitation[]
  snapshotValues: ReadonlyMap<string, readonly number[]>
  sentences: readonly string[]
}>): readonly WebCitationDefect[] {
  const defects: WebCitationDefect[] = []
  input.citations.forEach((citation, index) => {
    const add = (code: string, detail: string): void => { defects.push({ code, citationIndex: index, detail }) }
    if (citation.sourceName.trim() === '' || citation.fetchedAt.trim() === '') add(webCitationRules.missingSource, 'sourceName/fetchedAt')
    if (citation.metric !== undefined && webCitationRules.derivedMetrics.includes(citation.metric)) add(webCitationRules.derived, citation.metric)
    const pageNumbers = numbersInText(citation.excerpt)
    for (const value of citation.values) {
      if (!pageNumbers.some(candidate => sameValue(candidate, value))) add(webCitationRules.notOnPage, String(value))
      // 同句必须带来源名与取回时刻：找提到这个数的那一句。
      const sentence = input.sentences.find(candidate => numbersInText(candidate).some(number => sameValue(number, value)))
      if (sentence !== undefined && (!sentence.includes(citation.sourceName) || !sentence.includes(citation.fetchedAt))) {
        add(webCitationRules.missingSource, String(value))
      }
      // 平台有这一项：web 值必须与平台值一致，否则拒（平台优先）。
      const platform = citation.metric === undefined ? undefined : input.snapshotValues.get(citation.metric)
      if (platform !== undefined && platform.length > 0 && !platform.some(candidate => sameValue(candidate, value))) {
        add(webCitationRules.platformPreferred, `${citation.metric}=${value}`)
      }
    }
  })
  return defects
}
