/**
 * 产品文案表的**纯查表**实现（不依赖 React / 壳上下文）：渲染层的 `resolveProductTextKey`
 * 与主进程的 `agentHall.copy` 文案端口共用这一份展平表与参数替换，不各造一份。
 *
 * 未知键返回空串，不回退成键名（全产品同一口径）。
 */
import { resolveSentimentText } from '@capabilities/sentiment/browser'
import { resolveNewsSentimentText } from '@capabilities/intelligence/browser'

import { productText } from './productText'

export type ProductTextLanguage = keyof typeof productText

function flatten(node: unknown, prefix: string, into: Map<string, string>): void {
  if (typeof node === 'string') {
    into.set(prefix, node)
    return
  }
  if (Array.isArray(node)) {
    node.forEach((item, index) => flatten(item, `${prefix}.${index}`, into))
    return
  }
  if (node !== null && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      flatten(value, prefix === '' ? key : `${prefix}.${key}`, into)
    }
  }
}

function flattenLanguage(language: ProductTextLanguage): ReadonlyMap<string, string> {
  const into = new Map<string, string>()
  flatten(productText[language], '', into)
  return into
}

const TABLES: Record<ProductTextLanguage, ReadonlyMap<string, string>> = {
  'zh-CN': flattenLanguage('zh-CN'),
  'en-US': flattenLanguage('en-US')
}

/** 已展平的键（测试与守卫用；生产代码按需查 `resolveProductTextKey`）。 */
export function productTextKeys(language: ProductTextLanguage): ReadonlySet<string> {
  return new Set(TABLES[language].keys())
}

/** 参数替换：`{name}` 由调用方给；缺参数时保留占位（不静默吞字段）。 */
export function formatProductText(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

export function resolveProductTextKey(
  language: ProductTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const table = TABLES[language]
  if (!table) return ''
  const template = table.get(key) ?? ''
  if (template === '') return ''
  return formatProductText(template, params)
}

/**
 * 产品文案优先；sentiment 专属键已随能力包搬走，产品表删键后落到包内同一份码表。
 * 渲染层 hook 与主进程文案端口共用这一份回退规则，避免两处各写一套。
 */
export function resolveProductOrSentimentTextKey(
  language: ProductTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const product = resolveProductTextKey(language, key, params)
  if (product !== '') return product
  return resolveSentimentText(language, key, params) || resolveNewsSentimentText(language, key, params)
}
