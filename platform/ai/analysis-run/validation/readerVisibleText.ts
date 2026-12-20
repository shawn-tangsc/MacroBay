/**
 * 读者可见正文里不许出现的三类机器写法：HTML 标签、原始机器时刻、内部原因码。
 *
 * 判据只看形状（标签形态 / 时刻形态 / 闭集 token），不读句子、不设词表。
 * 内部原因码闭集由调用方（产品/能力策略）传入——平台不内置任何领域码表。
 */
export type ReaderVisibleTextDefect =
  | Readonly<{ kind: 'markup'; value: string; path: string }>
  | Readonly<{ kind: 'internal-code'; value: string; path: string }>
  | Readonly<{ kind: 'raw-instant'; value: string; path: string }>

const MARKUP_TAG = /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^<>\n]{0,200})?\/?>/u
const RAW_INSTANT = /(?:\d{4}-)?\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d{1,3})?Z/u
const CODE_TOKEN = /[a-z0-9]+(?:-[a-z0-9]+)+/gu

const IDENTITY_KEYS = new Set(['calendarEventKey', 'direction', 'horizon', 'status', 'asset', 'stance'])
const TIMESTAMP_KEYS = new Set(['at', 'asOf', 'dataCutoff', 'timestamp', 'time', 'publishedAt', 'occurredAt', 'generatedAt', 'startedAt', 'completedAt', 'editionDate'])

const isIdentityKey = (key: string): boolean =>
  IDENTITY_KEYS.has(key) || TIMESTAMP_KEYS.has(key) || key.endsWith('Id') || key.endsWith('Ids') || key.endsWith('At')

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
    if (!PROSE_KEYS.has(key)) continue
    collectVisibleStrings(child, into, `${path}.${key}`)
  }
}

/**
 * 第一处违规（没有就 `undefined`）。顺序固定：排版 → 时刻 → 码，
 * 因为一个段落里三样都有时，先说「不该自己排版」最贴近读者看到的样子。
 */
export function readerVisibleTextDefect(
  value: unknown,
  internalReasonCodes: readonly string[]
): ReaderVisibleTextDefect | undefined {
  const strings: { text: string; path: string }[] = []
  collectVisibleStrings(value, strings)
  for (const { text, path } of strings) {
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
      if (internalReasonCodes.includes(token)) {
        console.log(JSON.stringify({ marker: 'MI_READER_TEXT_DEFECT', kind: 'internal-code', path, value: token.slice(0, 160) }))
        return { kind: 'internal-code', value: token, path }
      }
    }
  }
  return undefined
}

/** 命中时对应的规则码（与判据同一处实现）。 */
export function readerVisibleTextRuleOf(
  value: unknown,
  internalReasonCodes: readonly string[]
): 'analysis-markup-in-body' | 'analysis-raw-instant-in-body' | 'analysis-internal-code-in-body' | undefined {
  const defect = readerVisibleTextDefect(value, internalReasonCodes)
  if (defect === undefined) return undefined
  if (defect.kind === 'markup') return 'analysis-markup-in-body'
  return defect.kind === 'raw-instant' ? 'analysis-raw-instant-in-body' : 'analysis-internal-code-in-body'
}
