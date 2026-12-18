import { derivativesTextEn } from './en-US'
import { derivativesTextZh } from './zh-CN'

/**
 * derivatives 能力包的**两语码表**（2026-12-19，T1）。
 *
 * 这里只有数据与纯查表，不碰 React：主进程入口可以转出它，渲染层的 `useDerivativesText()`
 * 在 `./index.ts` 里按当前壳层语言读同一张表。键空间是包内自己的四个界面域加两张原因码表，
 * 不再经过产品 `productText`（产品侧要读时从能力包公开入口取，产品→能力方向合法）。
 *
 * 查不到返回空串、不回退成键名（与 `ui.state.*` 同口径）；参数替换 `{name}` 缺参时保留占位。
 */
export type DerivativesTextLanguage = 'zh-CN' | 'en-US'

export type DerivativesTextTables = typeof derivativesTextZh

export const derivativesText: Readonly<Record<DerivativesTextLanguage, DerivativesTextTables>> = Object.freeze({
  'zh-CN': derivativesTextZh,
  'en-US': derivativesTextEn
})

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

function flattenLanguage(language: DerivativesTextLanguage): ReadonlyMap<string, string> {
  const into = new Map<string, string>()
  flatten(derivativesText[language], '', into)
  return into
}

const TABLES: Record<DerivativesTextLanguage, ReadonlyMap<string, string>> = {
  'zh-CN': flattenLanguage('zh-CN'),
  'en-US': flattenLanguage('en-US')
}

/** 已展平的键（两语键集相等、码闭集×两语都有的守卫用）。 */
export function derivativesTextKeys(language: DerivativesTextLanguage): ReadonlySet<string> {
  return new Set(TABLES[language].keys())
}

/** 参数替换：`{name}` 由调用方给；缺参数时保留占位（不静默吞字段）。 */
export function formatDerivativesText(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

export function resolveDerivativesText(
  language: DerivativesTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const table = TABLES[language]
  if (!table) return ''
  const template = table.get(key) ?? ''
  if (template === '') return ''
  return formatDerivativesText(template, params)
}
