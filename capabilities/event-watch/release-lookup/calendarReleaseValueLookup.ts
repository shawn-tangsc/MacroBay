/**
 * 「去网上找某一期读数」的**检索这一侧**（用户 2026-12-07；Chief 2026-12-07 派给 AI 分析）。
 *
 * 它是一支只读的取数：给定国家、指标、期次、发布日、要补哪个测度，走平台的联网检索，把命中的
 * 原文读成一条可写回的证据；读不出、对不上、两个源打架，一律回答「不可得」并带理由。
 *
 * 五条边界，都是为了让「找回来的数」经得起人复核：
 * 1. **检索词由代码拼**（指标名 + 期次 + 发布日 + 测度词），不是模型自由发挥——同一期同一测度，
 *    今天搜与明天搜必须走同一句话，否则「怎么搜都搜不到」这种结论没法复现。
 * 2. **只认原文明确写了「实际值/公布值 = 一个数」**：转述、推断、图表读数一律不算。
 * 3. **期次必须由原文自己说出来**（`2026-10` / `10 月` / `October 2026`），并且等于这次要查的期次；
 *    原文没说期次就不收——那个数可能是任何一期。
 * 4. **两个来源两个数不替读者选**：报 `conflicting-sources`，让上游下一小时再试。
 * 5. **不调模型**：这条路要的是「网页上印着的那个数」；让模型转述一遍就多一层可能编的地方。
 *
 * 产出形状与写回列逐项对应（见 `releaseValueEvidence`），校验也只有那一处。
 */
import {
  releaseValueSnippetLimit,
  validateReleaseValueEvidence,
  type ReleaseValueEvidence,
  type ReleaseValueExpectation,
  type ReleaseValueLookupResult,
  type ReleaseValueMeasure,
  type ReleaseValueUnavailableReason
} from './releaseValueEvidence'
import { periodStatedForValue } from './releaseValuePeriodReading'

/** 期次读法住在 `releaseValuePeriodReading`：这里转出，读侧不必知道它搬过家。 */
export { periodMentions, periodStatedForValue, periodStatedIn } from './releaseValuePeriodReading'

/** 平台检索的注入点：只收关键词、只回结果，产品侧不自己发请求（网络规矩：走 platformFetch）。 */
export type ReleaseValueSearchPort = (
  request: Readonly<{ keywords: readonly string[] }>
) => Promise<Readonly<{ results: readonly Readonly<{ title?: string; url: string; content: string }>[] }>>

/** 把平台检索的口子收成这一支要的形状：平台入参是 `string[]`，这里不另造一套契约。 */
export function searchPortFromPlatform(
  searchWeb: (request: Readonly<{ keywords: string[] }>) => Promise<Readonly<{
    results: readonly Readonly<{ title: string; url: string; content: string }>[]
  }>>
): ReleaseValueSearchPort {
  return async (request) => searchWeb({ keywords: [...request.keywords] })
}

/** 正文抓取端口：只收 url 列表、只回结果（与检索同一个形状，不另造契约）。 */
export type ReleaseValueBodyFetchPort = (
  request: Readonly<{ urls: readonly string[] }>
) => Promise<Readonly<{ results: readonly Readonly<{ title?: string; url: string; content: string }>[] }>>

export type CalendarReleaseValueLookupDeps = Readonly<{
  /** 没接搜索（或没开）时一次都不发。 */
  searchWeb?: ReleaseValueSearchPort
  /**
   * **摘要里没有值时，对前几条候选页再读一次正文**（AI分析 2026-12-14 A 实验）：
   * 数据商日历页把「Actual 472 / 预期 469」印在**表格**里，摘要只给叙述句，抽不出「测度 + 数」，
   * 而正文里明明有。只对「摘要抽不出值」的前 `bodyFetchLimit` 条做，且**失败按旁路**——
   * 抓不到就当这一轮还是没找到，不许把已有判据弄坏，也不许把抓取失败写成「网上没有」。
   */
  fetchUrls?: ReleaseValueBodyFetchPort
  /** 开关 + 授权 + 供应商就绪，由调用方合成一个判断；每个期望都重判（长跑里可能被关掉）。 */
  enabled?: () => Promise<boolean>
  /** `enabled()` 为 false 时**具体是哪一档**（开关关 / 没授权 / 供应商没就绪 / 没接线）。 */
  disabledReason?: () => Promise<ReleaseValueUnavailableReason | undefined>
  now?: () => string
  /**
   * 一次检索的可查痕迹（用户 2026-12-11）：`not-found` 以前只有一个词，分不清是
   * 「没搜到」「搜到了但没有那个数」「数被判据否掉」。只记计数与摘要，不落全文。
   */
  log?: (line: Readonly<{
    marker: string
    measure: ReleaseValueMeasure
    stage: 'no-results' | 'results-without-value' | 'value-rejected-by-rule'
    results: number
    top: readonly string[]
    /** `value-rejected-by-rule` 时那些被判掉的具体原因（闭集里挑，去重后前三）。 */
    rejected?: readonly string[]
  }>) => void
}>

export type CalendarReleaseValueLookup = (
  expectation: ReleaseValueExpectation
) => Promise<ReleaseValueLookupResult>

/**
 * **同一指标的年率 / 月率 / 水平**（用户 2026-12-11）：真机证据是「要 CORE_CPI.NSA.YOY，回来的
 * 标题写着 October 2026、但讲的是月率 0.4%」——期次对上了，测度没对上。
 * 从指标码的最后一段读出来（`US.CORE_CPI.NSA.YOY` → 年率），不按标题猜。
 */
export type ReleaseValueQualifier = 'yoy' | 'mom' | 'level' | 'other'

export function releaseValueQualifierOf(metricKey: string): ReleaseValueQualifier {
  const tail = metricKey.split('.').at(-1)?.toUpperCase() ?? ''
  if (tail === 'YOY' || tail === 'ANNUAL') return 'yoy'
  if (tail === 'MOM' || tail === 'MOM_DIFF') return 'mom'
  if (tail === 'LEVEL' || tail === 'INDEX') return 'level'
  return 'other'
}

/** 检索词里的口径说法（英文检索才命中官方/媒体页）：与原文判据各用一份，但都在本文件里定义。 */
const qualifierSearchWords: Readonly<Record<ReleaseValueQualifier, readonly string[]>> = Object.freeze({
  yoy: ['year-over-year', 'YoY', 'annual'],
  mom: ['month-over-month', 'MoM', 'monthly'],
  level: ['index', 'level'],
  other: []
})

/** 原文里能说明「这是年率」/「这是月率」的说法（判据用；不收数字，只认措辞）。 */
const qualifierStatedWords: Readonly<Record<'yoy' | 'mom', readonly string[]>> = Object.freeze({
  yoy: ['year-over-year', 'year over year', 'yoy', 'annual', '同比', '年率'],
  mom: ['month-over-month', 'month over month', 'mom', 'monthly', '环比', '月率']
})

/** 测度词：检索词与原文读法共用一份，改一处两处都变。 */
const measureWords: Readonly<Record<ReleaseValueMeasure, readonly string[]>> = Object.freeze({
  actual: ['actual', '实际值', '实际', '公布值', '公布'],
  previous: ['previous', '前值', '上月', '上期'],
  consensus: ['consensus', 'forecast', '预期', '市场预期']
})

const measureWordOf = (measure: ReleaseValueMeasure): string => measureWords[measure][0]!

/**
 * 检索词只有这一处实现。带上发布日与期次，是因为「核心 PCE 年率 3.3%」这类短句会命中一堆别的月份。
 */
export function releaseValueSearchKeyword(expectation: ReleaseValueExpectation): string {
  const name = expectation.metricName?.trim() || expectation.metricKey
  /**
   * 期次用**两种写法**一起给（用户 2026-12-11）：只写 `2026-11` 时，英文站点返回的全是
   * 「该指标历史/汇总页」，页面上不写这一期，于是被 `period-mismatch` 全拒
   * （真机 evidence：5 条结果、rejected 只有 period-mismatch）。
   * `November 2026` 是那种页面自己会写的写法；`release` 把「发布」这类页拉进来，
   * 测度词点明要的是哪一栏（consensus / actual / previous）。**判据不因此放松**。
   */
  const englishPeriod = englishPeriodOf(expectation.period)
  return [expectation.country, name, expectation.period, ...(englishPeriod === undefined ? [] : [englishPeriod]),
    expectation.releaseDate, 'release', measureWordOf(expectation.measure),
    /**
     * `economic calendar forecast`（2026-12-14 实测，B 实验）：**数据商行情日历页**才是把
     * 「Actual 472 / 预期 469 / 前值 470」分栏印出来的那一类页；只给指标名 + 期次时，
     * 检索回来的多是新闻与汇总页，正文是「rigs rose to 472」这种叙述句，抽不出「测度 + 数」。
     * 真机：钻机数那一期，原检索词 0/5 命中，加这两个词后 1/5 命中（energyexch 那页 Actual 472）。
     * 这只是**去哪里找**，判据一条没动：期次、测度、片段逐字含数照旧全过。
     */
    'economic calendar forecast',
    ...qualifierSearchWords[releaseValueQualifierOf(expectation.metricKey)]].join(' ')
}

/** `2026-11` → `November 2026`（说不出来的期次就不给这一项，不猜）。 */
export function englishMonthYearOf(period: string): string | undefined {
  const match = /^(\d{4})-(\d{2})$/u.exec(period)
  if (match === null) return undefined
  const month = monthNames[Number(match[2]) - 1]
  return month === undefined ? undefined : `${month[0]!.toUpperCase()}${month.slice(1)} ${match[1]}`
}

/**
 * 期次在英文页面上的另一种写法（检索词与排序用，判据只认 ISO 期次逐字相等）：
 * `2026-11` → `November 2026`；`2026-Q3` → `Q3 2026`；`2026-12-19` → `December 19, 2026`。
 */
export function englishPeriodOf(period: string): string | undefined {
  const monthYear = englishMonthYearOf(period)
  if (monthYear !== undefined) return monthYear
  const quarter = /^(\d{4})-Q([1-4])$/u.exec(period)
  if (quarter !== null) return `Q${quarter[2]} ${quarter[1]}`
  const date = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(period)
  if (date === null) return undefined
  const month = monthNames[Number(date[2]) - 1]
  return month === undefined ? undefined : `${month[0]!.toUpperCase()}${month.slice(1)} ${Number(date[3])}, ${date[1]}`
}

/**
 * **排序，不是判据**（用户 2026-12-11 B）：标题或摘要里点名了该期次的结果排前面。
 * 期次仍由 `period-mismatch` 判——这里只是让「点到期次的那一页」先被试，绝不把没说期次的页当可用。
 */
export function prioritizeByStatedPeriod<T extends Readonly<{ title?: string; url: string; content: string }>>(
  results: readonly T[], period: string
): readonly T[] {
  const english = englishPeriodOf(period) ?? ''
  const states = (result: T): boolean => {
    const text = `${result.title ?? ''} ${result.content}`
    return text.includes(period) || (english !== '' && text.includes(english))
  }
  return [...results.filter(states), ...results.filter((result) => !states(result))]
}

const monthNames = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'] as const

/** 一次最多读几页正文：每个候选 +1 次请求（实测约 2 秒），只补前几条。 */
export const releaseValueBodyFetchLimit = 3

/** 原文里「这个测度 = 一个数」的那一行；读不到返回 `undefined`。 */
export function statedMeasureValue(content: string, measure: ReleaseValueMeasure): string | undefined {
  const words = measureWords[measure].map((word) => word.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|')
  const match = new RegExp(`(?:${words})\\s*[:：=]?\\s*([-+]?\\d+(?:[.,]\\d+)?\\s*(?:%|K|M|B|千|万|亿|pp)?)`, 'iu')
  const found = match.exec(content.replace(/\s+/gu, ' '))
  return found?.[1]?.trim()
}

/**
 * 片段是否只说了**另一种口径**：要年率时出现月率措辞、而通篇没有年率措辞 → 这个数属于月率。
 * 反过来同理。两个口径都说到（同一页两段）→ 不在这里拒，交给期次/片段判据。
 */
function statesOtherQualifier(content: string, metricKey: string): boolean {
  const wanted = releaseValueQualifierOf(metricKey)
  if (wanted !== 'yoy' && wanted !== 'mom') return false
  const other = wanted === 'yoy' ? 'mom' : 'yoy'
  const text = content.toLowerCase()
  const has = (words: readonly string[]): boolean => words.some((word) => text.includes(word))
  return has(qualifierStatedWords[other]) && !has(qualifierStatedWords[wanted])
}

function excerptAround(content: string, value: string): string {
  const normalized = content.replace(/\s+/gu, ' ').trim()
  const at = normalized.indexOf(value)
  if (at < 0) return normalized.slice(0, releaseValueSnippetLimit)
  const start = Math.max(0, at - Math.floor(releaseValueSnippetLimit / 3))
  return normalized.slice(start, start + releaseValueSnippetLimit).trim()
}

/** 检索结果前三条的摘要：有标题用标题，没有就退回域名（只用于日志，不上屏）。 */
function titleOrHost(result: Readonly<{ title?: string; url: string; content: string }>): string {
  if (typeof result.title === 'string' && result.title.trim() !== '') return result.title.trim().slice(0, 80)
  try {
    return new URL(result.url).host
  } catch {
    return result.url.slice(0, 80)
  }
}

function isOfficialHost(domain: string): boolean {
  return /(?:^|\.)(?:gov|gov\.[a-z]{2}|europa\.eu|imf\.org|oecd\.org|bls\.gov)$/u.test(domain)
}

export function createCalendarReleaseValueLookup(
  deps: CalendarReleaseValueLookupDeps
): CalendarReleaseValueLookup {
  const now = deps.now ?? (() => new Date().toISOString())

  return async (expectation) => {
    if (deps.searchWeb === undefined) return unavailable('not-enabled')
    if (deps.enabled !== undefined && !(await deps.enabled())) {
      // 细分原因（2026-12-10）：以前四种处境全记 `not-enabled`，真机上分不清是没接线还是没授权。
      return unavailable((await deps.disabledReason?.()) ?? 'not-enabled')
    }

    const keyword = releaseValueSearchKeyword(expectation)
    let results: Readonly<{ title?: string; url: string; content: string }>[]
    try {
      const response = await deps.searchWeb({ keywords: [keyword] })
      // 点名了期次的页先试（排序，不是放宽判据）。
      results = [...prioritizeByStatedPeriod(response.results ?? [], expectation.period)]
    } catch {
      // 检索自己出错与「网上没有」分开：一个该重试，一个该等有新内容。
      return unavailable('search-error')
    }

    const fetchedAt = now()
    const evidence: ReleaseValueEvidence[] = []
    /** 记下每一条被否掉的判据名：`value-rejected-by-rule` 要能说清是「期次不符」还是「片段没数」。 */
    const rejected: string[] = []
    /**
     * **摘要与正文走同一条判据**：抽数、测度对齐、期次与片段校验只写这一次。
     * 两处各写一套的话，正文那条早晚与摘要那条分叉（这正是「同一事实两处各算一遍」那一族）。
     */
    const tryContent = (content: string, url: string): 'no-value' | 'rejected' | 'ok' => {
      const text = content.replace(/\s+/gu, ' ')
      const value = statedMeasureValue(text, expectation.measure)
      /**
       * **测度对齐，不是猜数**（用户 2026-12-11）：要年率、片段只说月率时，那个数是另一件事，
       * 取它就是把月率写成年率。只在「片段明确说了另一种口径、且没说到要这一种」时拒。
       */
      if (value !== undefined && statesOtherQualifier(text, expectation.metricKey)) {
        rejected.push('metric-mismatch')
        return 'rejected'
      }
      if (value === undefined) return 'no-value'
      const validation = validateReleaseValueEvidence({
        value,
        url,
        fetchedAt,
        snippet: excerptAround(text, value),
        /**
         * 期次与指标由**原文**给：原文没说期次就是没确认，交给校验判 period-mismatch。
         * 取的是**这个数值旁边**那一处期次，不是全文第一个（2026-12-14 真机：数据商页把发布时刻
         * 写在最前面，取第一个就把发布月当成了数据期次，页面明明写着实际值也被判 period-mismatch）。
         */
        period: periodStatedForValue(text, value, expectation.releaseDate, expectation.period) ?? '',
        metricKey: expectation.metricKey
      }, expectation)
      if (validation.ok) { evidence.push(validation.evidence); return 'ok' }
      rejected.push(validation.reason)
      return 'rejected'
    }
    /** 摘要抽不出值的那几条（按现有排序，前几条才算）：正文那一跳只补它们。 */
    const withoutValue: Array<Readonly<{ title?: string; url: string }>> = []
    for (const result of results) {
      const outcome = tryContent(typeof result.content === 'string' ? result.content : '', result.url)
      if (outcome === 'no-value') withoutValue.push({ ...(result.title === undefined ? {} : { title: result.title }), url: result.url })
    }
    /**
     * **正文那一跳**（2026-12-14）：只对摘要没有值的候选、只前几条、只在注入时做。
     * 抓取失败按旁路：记一行具名日志，这一轮仍是 `not-found`，绝不把「抓不到」写成「网上没有」，
     * 也不回退成别的理由（`not-found` 本来就该由下一小时再试）。
     */
    if (evidence.length === 0 && deps.fetchUrls !== undefined && withoutValue.length > 0) {
      const urls = withoutValue.slice(0, releaseValueBodyFetchLimit).map((entry) => entry.url)
      try {
        const bodies = await deps.fetchUrls({ urls })
        for (const body of bodies.results ?? []) {
          if (typeof body.url !== 'string' || body.url === '') continue
          tryContent(typeof body.content === 'string' ? body.content : '', body.url)
        }
      } catch (error) {
        // 抓取这一跳自己出错：与「网上没有」分开记，但结论不变（这一轮没找到）。
        deps.log?.({
          marker: 'macro-calendar.web-backfill.body-fetch-failed',
          measure: expectation.measure,
          stage: 'results-without-value',
          results: urls.length,
          top: [error instanceof Error ? error.message.slice(0, 60) : 'threw']
        })
      }
    }

    if (evidence.length === 0) {
      /**
       * 三档分开记（用户 2026-12-11）：`not-found` 这个词本身说不出该改什么——
       * `no-results` 要改检索词，`results-without-value` 要放宽抽取，`value-rejected-by-rule`
       * 要看是哪条判据把真值挡了。只记条数与前三条的域名/标题，不落正文。
       */
      const stage = results.length === 0
        ? 'no-results' as const
        : rejected.length === 0 ? 'results-without-value' as const : 'value-rejected-by-rule' as const
      deps.log?.({
        marker: 'macro-calendar.web-backfill.search-explain',
        measure: expectation.measure, stage, results: results.length,
        top: results.slice(0, 3).map((result) => titleOrHost(result)),
        ...(rejected.length === 0 ? {} : { rejected: [...new Set(rejected)].slice(0, 3) })
      })
      return unavailable('not-found')
    }
    // 两个来源两个数：不替读者选，报冲突。
    const distinct = [...new Set(evidence.map((entry) => entry.value))]
    if (distinct.length > 1) return unavailable('conflicting-sources')
    // 同值多条时官方站优先：读者点开要看到最权威的那一页。
    const best = [...evidence].sort((left, right) =>
      (isOfficialHost(left.domain) === isOfficialHost(right.domain) ? 0 : isOfficialHost(left.domain) ? -1 : 1))[0]!
    return Object.freeze({ state: 'found', evidence: best })
  }
}

function unavailable(reason: ReleaseValueUnavailableReason): ReleaseValueLookupResult {
  return Object.freeze({ state: 'unavailable', reason })
}
