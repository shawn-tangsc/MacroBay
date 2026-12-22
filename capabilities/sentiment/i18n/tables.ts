import { sentimentTextEn } from './en-US'
import { sentimentTextZh } from './zh-CN'

/**
 * sentiment 能力包的两语码表（本批先放 fear-greed 设置文案）。
 *
 * 这里只有数据与纯查表，不碰 React；查不到返回空串、不回退成键名；参数 `{name}` 缺参时保留占位。
 */
export type SentimentTextLanguage = 'zh-CN' | 'en-US'

export type SentimentTextTables = typeof sentimentTextZh

export const sentimentText: Readonly<Record<SentimentTextLanguage, SentimentTextTables>> = Object.freeze({
  'zh-CN': sentimentTextZh,
  'en-US': sentimentTextEn
})

function flatten(node: unknown, prefix: string, into: Map<string, string>): void {
  if (typeof node === 'string') {
    into.set(prefix, node)
    return
  }
  if (node !== null && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      flatten(value, prefix === '' ? key : `${prefix}.${key}`, into)
    }
  }
}

function flattenLanguage(language: SentimentTextLanguage): ReadonlyMap<string, string> {
  const into = new Map<string, string>()
  flatten(sentimentText[language], '', into)
  return into
}

const TABLES: Record<SentimentTextLanguage, ReadonlyMap<string, string>> = {
  'zh-CN': flattenLanguage('zh-CN'),
  'en-US': flattenLanguage('en-US')
}

/** 已展平的键（两语键集相等守卫用）。 */
export function sentimentTextKeys(language: SentimentTextLanguage): ReadonlySet<string> {
  return new Set(TABLES[language].keys())
}

/** 参数替换：`{name}` 由调用方给；缺参数时保留占位（不静默吞字段）。 */
export function formatSentimentText(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

export function resolveSentimentText(
  language: SentimentTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const table = TABLES[language]
  if (!table) return ''
  const template = table.get(key) ?? ''
  if (template === '') return ''
  return formatSentimentText(template, params)
}
