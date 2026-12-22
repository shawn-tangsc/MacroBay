import { fundsLedgerTextZh } from './zh-CN'
import { fundsLedgerTextEn } from './en-US'

/**
 * funds-ledger 的包内两语文案表（T1：资金卡文案随包）。
 *
 * 句子与产品 `productText` 的 capital 段逐字一致；键路径沿用产品点分键。
 * 查不到返回空串（与产品解析器同口径），不回退成键名；`{name}` 缺参时保留占位。
 */
export type FundsLedgerTextLanguage = 'zh-CN' | 'en-US'

export const fundsLedgerText = Object.freeze({
  'zh-CN': fundsLedgerTextZh,
  'en-US': fundsLedgerTextEn
})

/** 资金卡 `CapitalConditionsPanel` 的 `text` 对象（与产品 `capitalConditions` 块同形）。 */
export type FundsLedgerCardText =
  (typeof fundsLedgerTextZh)['pages']['intelligence']['portal']['dashboard']['capitalConditions']
  | (typeof fundsLedgerTextEn)['pages']['intelligence']['portal']['dashboard']['capitalConditions']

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

function flattenLanguage(language: FundsLedgerTextLanguage): ReadonlyMap<string, string> {
  const into = new Map<string, string>()
  flatten(fundsLedgerText[language], '', into)
  return into
}

const TABLES: Record<FundsLedgerTextLanguage, ReadonlyMap<string, string>> = {
  'zh-CN': flattenLanguage('zh-CN'),
  'en-US': flattenLanguage('en-US')
}

/** 已展平的键（两语键集守卫用；`a11yAmount*` 是语言专属的计价单位）。 */
export function fundsLedgerTextKeys(language: FundsLedgerTextLanguage): ReadonlySet<string> {
  return new Set(TABLES[language].keys())
}

function formatFundsLedgerText(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/gu, (match, key: string) => {
    const value = params[key]
    return value === undefined ? match : String(value)
  })
}

export function resolveFundsLedgerText(
  language: FundsLedgerTextLanguage,
  key: string,
  params?: Readonly<Record<string, string | number>>
): string {
  const table = TABLES[language]
  if (table === undefined) return ''
  const template = table.get(key) ?? ''
  if (template === '') return ''
  return formatFundsLedgerText(template, params)
}

/** 资金卡的面板文案对象（按语言取 `pages.intelligence.portal.dashboard.capitalConditions` 块）。 */
export function fundsLedgerCapitalConditionsText(language: FundsLedgerTextLanguage): FundsLedgerCardText {
  return fundsLedgerText[language].pages.intelligence.portal.dashboard.capitalConditions
}

