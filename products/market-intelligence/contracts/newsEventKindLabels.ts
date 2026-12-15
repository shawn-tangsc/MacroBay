import type { NewsSentimentEventKind } from '../service/intelligence/schema/newsSentiment'

/**
 * 事件类的**人话名**（用户 2026-12-13：详情页不上屏内部码）。
 *
 * 为什么单独一份：评分、判读、详情投影都要把 `exploit` 这种闭集码翻成人话，
 * 各写一套迟早漂；这里一处定义，谁要显示就来取。
 */
export const NEWS_EVENT_KIND_LABELS: Readonly<Record<NewsSentimentEventKind, Readonly<{ zh: string; en: string }>>> = Object.freeze({
  exploit: { zh: '漏洞利用', en: 'Exploit' },
  halt: { zh: '暂停交易/提现', en: 'Trading halt' },
  listing: { zh: '上币/上线', en: 'Listing' },
  delisting: { zh: '下架/停止交易', en: 'Delisting' },
  'etf-approval': { zh: 'ETF 审批', en: 'ETF approval' },
  enforcement: { zh: '执法/处罚', en: 'Enforcement' },
  'macro-release': { zh: '宏观数据发布', en: 'Macro release' },
  policy: { zh: '政策/监管规则', en: 'Policy' },
  'market-move': { zh: '行情波动', en: 'Market move' },
  'etf-flow': { zh: 'ETF 资金流', en: 'ETF flow' },
  'capital-flow': { zh: '资金流', en: 'Capital flow' },
  corporate: { zh: '公司动态', en: 'Corporate' },
  other: { zh: '其他', en: 'Other' }
})

/** 闭集码 → 人话；不认识的码返回 `undefined`（不回落原码上屏）。 */
export function newsEventKindLabelOf(
  kind: string | undefined,
  language: 'zh-CN' | 'en-US' = 'zh-CN'
): string | undefined {
  if (kind === undefined || kind.trim() === '') return undefined
  const label = NEWS_EVENT_KIND_LABELS[kind as NewsSentimentEventKind]
  if (label === undefined) return undefined
  return language === 'en-US' ? label.en : label.zh
}
