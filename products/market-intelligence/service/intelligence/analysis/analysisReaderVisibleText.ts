import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '../../../contracts/marketAnalysisContracts'

/**
 * 读者可见正文里**不许出现**的三类机器写法（用户 2026-12-05 真机）。
 *
 * 昨天正文里出现过 `<details><summary>`、`option-skew-query-unavailable`、
 * `立（日线，12-04T00:00Z）` 三种字样。它们的共同点不是「写得不好」，而是**模型在替界面做事**：
 * 排版（折叠）、翻译（内部码）、格式化（时刻）。所以判据只有形状，不读句子：
 *
 * - **HTML 标签**：折叠由渲染层的 `CollapsibleGroup` 按标题生成（`docs/development/collapsible-group.md`
 *   写明调用方不许写 `<details>`）；正文里出现标签形态就是模型越界，一个都不该接受。
 * - **原始机器时刻**：读者看到的时刻一律走统一格式化；正文里出现 ISO 瞬时说明这一格没人格式化。
 * - **内部原因码**：码是闭集（下面这张表就是），读者可见正文里出现即拒——它该被翻成
 *   「这次没拿到」这类人话。
 *
 * 三条都不匹配「句式」：没有任何词表、没有「不许出现某某说法」。
 */

/**
 * 内部原因码的闭集：数据这一路读不到时，系统自己用的码。
 *
 * 两种来源：查询契约里每个数据源自己的 `*-query-unavailable`（七条），以及上下文缺口码
 * （`MARKET_ANALYSIS_CONTEXT_CAVEATS`，模型真的会在输入里看到它们）。加新码时这里也要加——
 * 守卫 `analysisReaderVisibleText.test.ts` 会扫契约里的码字面量，少一条即红。
 */
export const analysisInternalReasonCodes: readonly string[] = Object.freeze([
  'calendar-query-unavailable',
  'capital-conditions-query-unavailable',
  'fear-greed-query-unavailable',
  'footprint-density-query-unavailable',
  'dvol-query-unavailable',
  'btc-price-query-unavailable',
  'liquidation-map-reference-query-unavailable',
  'long-short-ratio-query-unavailable',
  'vix-query-unavailable',
  'funding-rate-history-query-unavailable',
  'market-divergence-query-unavailable',
  'open-interest-history-query-unavailable',
  'option-skew-query-unavailable',
  ...Object.values(MARKET_ANALYSIS_CONTEXT_CAVEATS)
])

export type ReaderVisibleTextDefect =
  | Readonly<{ kind: 'markup'; value: string; path: string }>
  | Readonly<{ kind: 'internal-code'; value: string; path: string }>
  | Readonly<{ kind: 'raw-instant'; value: string; path: string }>

/** 任何 HTML 标签形态（开/闭/自闭合）。`a < b` 这类比较式不会命中：标签名后面必须跟 `>` 或属性。 */
const MARKUP_TAG = /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>\n]{0,200})?\/?>/u
/**
 * 机器时刻：带年份的 `2026-12-04T00:00:00.000Z` 与读者真机里那种省掉年份的 `12-04T00:00Z`
 * 都要抓——长什么样不重要，「正文里出现 T…Z 这种机器形态」才是缺陷。
 */
const RAW_INSTANT = /(?:\d{4}-)?\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?Z/u
/** 连字符 token：码的长相（`looksLikeReasonCode` 同一条形状，但这里只认闭集里的那几个）。 */
const CODE_TOKEN = /[a-z0-9]+(?:-[a-z0-9]+)+/gu

/**
 * 不参与「读者可见正文」判定的键：它们的值是**身份**，不是给读者读的句子。
 *
 * 在 id 里出现 ISO 是正常的（`macro-calendar:official:2026-12-04T13:30:00.000Z`），拿它当
 * 「正文没格式化」就误伤了；方向/周期/状态/资产都是闭集 token，也不是句子。
 */
const IDENTITY_KEYS = new Set(['calendarEventKey', 'direction', 'horizon', 'status', 'asset', 'stance'])

/**
 * 值是**时刻/日期**的结构字段：它们不是给读者读的句子，带 ISO 是正常的。
 *
 * 2026-12-06 的真机误拒：模型把失效条件写成 `{"kind":"instant","at":"2026-12-06T05:19:00.000Z"}`
 * 是契约要求的形状，却被「正文里出现机器时刻」拒掉——判据只有「键是不是正文」这一层，
 * 不看这个键装的是不是一个时刻。
 */
const TIMESTAMP_KEYS = new Set(['at', 'asOf', 'dataCutoff', 'timestamp', 'time', 'publishedAt', 'occurredAt', 'generatedAt', 'startedAt', 'completedAt', 'editionDate'])

const isIdentityKey = (key: string): boolean =>
  IDENTITY_KEYS.has(key) || TIMESTAMP_KEYS.has(key) || key.endsWith('Id') || key.endsWith('Ids') || key.endsWith('At')

/**
 * **只有这些键装的是读者要读的散文**（白名单）。2026-12-06 的真机事故：校验先把握手句柄解回
 * 真实 id，而真实 id 本身带 ISO 时刻（`query:…:2026-12-04T00:00:00.000Z:114`），它落在
 * `evidenceRefs` 这类引用键上，被「正文不许出现机器时刻」误判——那串 id 读者根本看不到。
 *
 * 白名单而不是黑名单：下一个人加新引用键时，不会因为忘了登记就把整份结论拒掉。
 */
const PROSE_KEYS = new Set([
  'summary', 'change', 'causalChain', 'conditions', 'statement', 'rationale', 'excerpt', 'text',
  'dataCaveats', 'dataGaps', 'invalidation', 'marketReaction', 'counterEvidence', 'supportingEvidence',
  'transmissionHypotheses', 'scenarios', 'directions', 'knownFacts', 'conclusion', 'nextCatalysts'
])

function collectVisibleStrings(value: unknown, into: { text: string; path: string }[], path = '$'): void {
  if (typeof value === 'string') {
    into.push({ text: value, path })
    return
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectVisibleStrings(item, into, `${path}[${index}]`))
    return
  }
  if (value === null || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (isIdentityKey(key)) continue
    // 散文白名单：其余键（引用、身份、状态、标记）一律不进「正文」判定。
    if (!PROSE_KEYS.has(key)) continue
    collectVisibleStrings(child, into, `${path}.${key}`)
  }
}

/**
 * 第一处违规（没有就 `undefined`）。顺序固定：排版 → 时刻 → 码，
 * 因为一个段落里三样都有时，先说「不该自己排版」最贴近读者看到的样子。
 */
export function readerVisibleTextDefect(value: unknown): ReaderVisibleTextDefect | undefined {
  const strings: { text: string; path: string }[] = []
  collectVisibleStrings(value, strings)
  for (const { text, path } of strings) {
    // 命中那一刻把**匹配到的原文片段**打出来（诊断用，只在进程日志里）：2026-12-06 真机出现
    // 「人话时刻被拒」，而事后从落盘输出里复现不到——没有这行就只能靠猜。
    const markup = MARKUP_TAG.exec(text)
    if (markup !== null) {
      console.log(JSON.stringify({ marker: 'MI_READER_TEXT_DEFECT', kind: 'markup', path, value: markup[0].slice(0, 160) }))
      return { kind: 'markup', value: markup[0], path }
    }
    const instant = RAW_INSTANT.exec(text)
    if (instant !== null) {
      console.log(JSON.stringify({ marker: 'MI_READER_TEXT_DEFECT', kind: 'raw-instant', path, value: instant[0].slice(0, 160) }))
      return { kind: 'raw-instant', value: instant[0], path }
    }
    for (const token of text.match(CODE_TOKEN) ?? []) {
      if (analysisInternalReasonCodes.includes(token)) {
        console.log(JSON.stringify({ marker: 'MI_READER_TEXT_DEFECT', kind: 'internal-code', path, value: token.slice(0, 160) }))
        return { kind: 'internal-code', value: token, path }
      }
    }
  }
  return undefined
}

/**
 * 命中时对应的**规则码**（与判据同一处实现）。
 *
 * 放在这里而不是调用方：三类机器写法各归哪个码，是这条判据自己的属性；写在调用方就会变成
 * 「判据说 markup、映射表说 raw-instant」这种漂移。
 */
export function readerVisibleTextRuleOf(
  value: unknown
): 'analysis-markup-in-body' | 'analysis-raw-instant-in-body' | 'analysis-internal-code-in-body' | undefined {
  const defect = readerVisibleTextDefect(value)
  if (defect === undefined) return undefined
  if (defect.kind === 'markup') return 'analysis-markup-in-body'
  return defect.kind === 'raw-instant' ? 'analysis-raw-instant-in-body' : 'analysis-internal-code-in-body'
}
