import type { ReactElement } from 'react'

import type { WorkLogDetail } from '../../../../service/intelligence/store/workLogStore'
import { levelText, percentInText, percentShort } from './zodiacHallPercent'

/**
 * 殿详情「子鼠 · 市场状态」那一单的内容（用户 2026-12-12 点头的原型）。
 *
 * 顺序就是原型定的那一套：
 * 结论行（方向 + 强度词）→ 分析正文（四段原文、段间空一行、无小标题）→ 触发条件 →
 * 对象 → 读数与依据 → 失效条件。
 *
 * 五条边界（用户与产品经理一起定的，别在这里加花）：
 * 1. **空的块不画**：方向/强度/触发/对象/失效条件任一项读不到，就整块不出现——不写「暂无」「未抓到」；
 * 2. **正文原样**：段落来自 `detail.analysisBody`（分析库的读口按读者顺序给），这里不改写、不截断，
 *    只把百分数按显示口径收到两位（展示用截断，允许）；段间空一行，不加小标题；
 * 3. **不加可见元素**：没有小字说明、图标行、分隔标题；
 * 4. **触发句能独立读懂**：收盘价、破了哪一端、越了多少、门槛多少，四个数都来自那一行的账本证据；
 *    方向按 `observedPercent` 的符号定（负取下沿、正取上沿），不写死、不并列；
 * 5. **不印内部分数**：强度 1–5 换成词（1–2 证据弱 / 3 中等 / 4–5 强），词表在 `workLog` 文案表里。
 */
const KEYS = {
  trigger: 'pages.intelligence.portal.dashboard.workLog.hall.detailTrigger',
  subject: 'pages.intelligence.portal.dashboard.workLog.hall.detailSubject',
  invalidation: 'pages.intelligence.portal.dashboard.workLog.hall.detailInvalidation',
  triggerLow: 'pages.intelligence.portal.dashboard.workLog.hall.triggerRangeBreakLow',
  triggerHigh: 'pages.intelligence.portal.dashboard.workLog.hall.triggerRangeBreakHigh',
  direction: {
    bullish: 'pages.intelligence.portal.dashboard.workLog.hall.direction.bullish',
    bearish: 'pages.intelligence.portal.dashboard.workLog.hall.direction.bearish',
    neutral: 'pages.intelligence.portal.dashboard.workLog.hall.direction.neutral',
    mixed: 'pages.intelligence.portal.dashboard.workLog.hall.direction.mixed'
  },
  strength: {
    weak: 'pages.intelligence.portal.dashboard.workLog.hall.strength.weak',
    medium: 'pages.intelligence.portal.dashboard.workLog.hall.strength.medium',
    strong: 'pages.intelligence.portal.dashboard.workLog.hall.strength.strong'
  }
} as const

type Resolve = (key: string, params?: Record<string, string | number>) => string

/** 内部 1–5 的强度换成词：1–2 弱、3 中等、4–5 强；超出范围就不给。 */
export function strengthWordKey(strength: number | undefined): string | undefined {
  if (strength === undefined || !Number.isFinite(strength)) return undefined
  if (strength >= 1 && strength <= 2) return KEYS.strength.weak
  if (strength === 3) return KEYS.strength.medium
  if (strength >= 4 && strength <= 5) return KEYS.strength.strong
  return undefined
}

/** 方向词：只认闭集里的四个，别的（或为空）不给，避免把内部码印上屏。 */
export function directionWordKey(direction: string | undefined): string | undefined {
  if (direction === undefined) return undefined
  return (KEYS.direction as Record<string, string | undefined>)[direction]
}

function row(label: string, value: string, key: string): ReactElement {
  return (
    <div key={key}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  )
}

export function marketStateDetailContent(detail: WorkLogDetail, resolveText: Resolve): ReactElement | null {
  const facts = detail.marketStateDetail
  const latest = detail.items.at(-1)
  const rawObject = (latest?.titleParams as Record<string, unknown> | undefined)?.object
  const object = typeof rawObject === 'string' ? rawObject.trim() : ''
  const paragraphs = (detail.analysisBody?.paragraphs ?? [])
    .map((paragraph) => percentInText(paragraph.trim()))
    .filter((paragraph) => paragraph !== '')
  const directionKey = directionWordKey(facts?.direction)
  const strengthKey = strengthWordKey(facts?.strength)
  const verdict = [directionKey, strengthKey]
    .filter((key): key is string => key !== undefined)
    .map((key) => resolveText(key))
    .filter((word) => word.trim() !== '')
    .join(' · ')
  const triggerLine = facts?.trigger === undefined || facts.leg === undefined
    ? ''
    : resolveText(facts.trigger.side === 'low' ? KEYS.triggerLow : KEYS.triggerHigh, {
        leg: facts.leg,
        minutes: String(Math.max(1, Math.round(facts.trigger.bucketMs / 60_000))),
        close: levelText(facts.trigger.close),
        bound: levelText(facts.trigger.bound),
        breached: percentShort(facts.trigger.breachedPercent),
        threshold: percentShort(facts.trigger.thresholdPercent)
      })
  const conditions = (facts?.conditions ?? []).map((condition) => percentInText(condition.trim())).filter((condition) => condition !== '')
  if (verdict === '' && paragraphs.length === 0 && triggerLine === '' && object === '' && conditions.length === 0) return null

  const triggerLabel = resolveText(KEYS.trigger)
  const subjectLabel = resolveText(KEYS.subject)
  const invalidationLabel = resolveText(KEYS.invalidation)
  return (
    <div className="zodiac-hall__detail-market-state">
      {verdict === '' ? null : <p className="zodiac-hall__detail-verdict">{verdict}</p>}
      {paragraphs.length === 0
        ? null
        : (
          <section className="zodiac-hall__analysis" data-market-state-body>
            {paragraphs.map((paragraph, index) => <p key={`${index}-${paragraph.slice(0, 12)}`}>{paragraph}</p>)}
          </section>
        )}
      {triggerLine === '' && object === '' && conditions.length === 0
        ? null
        : (
          <dl className="zodiac-hall__fields">
            {triggerLine === '' ? null : row(triggerLabel, triggerLine, 'trigger')}
            {object === '' ? null : row(subjectLabel, object, 'subject')}
            {conditions.length === 0 ? null : row(invalidationLabel, conditions.join('；'), 'invalidation')}
          </dl>
        )}
    </div>
  )
}
