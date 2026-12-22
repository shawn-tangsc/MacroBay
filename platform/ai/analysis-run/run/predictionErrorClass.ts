import {
  codeFillablePredictionErrorClasses,
  type PredictionErrorClass
} from '../contracts/analysisOutput'

/**
 * 错因归类的唯一一处。
 *
 * 铁律：代码只填拿得出观测证据的四档，`wrong-leg` 与 `judgement-wrong` 只许人工/复盘侧填。
 * 判定顺序（有证据的先说，避免把「窗口不够」误写成「腿缺了」）：
 * 1. 没被推翻（成立/无法核验）→ `unattributed`；
 * 2. 窗口短于条件自己的窗口 → `window-too-short`；
 * 3. 依赖的腿在窗口内缺读数、而当时没记缺口 → `leg-missing-unreported`；
 * 4. 窗口内有日历事件且被推翻发生在事件后一个窗口内 → `event-shock`；
 * 5. 其余 → `unattributed`。
 */
export type PredictionErrorEvidence = Readonly<{
  status: 'confirmed' | 'partially-confirmed' | 'invalidated' | 'insufficient-data'
  missingLegs?: readonly string[]
  windowTooShort?: boolean
  eventShock?: boolean
}>

export function predictionErrorClassOf(evidence: PredictionErrorEvidence): PredictionErrorClass {
  const overturned = evidence.status === 'invalidated' || evidence.status === 'partially-confirmed'
  if (!overturned) return 'unattributed'
  if (evidence.windowTooShort === true) return 'window-too-short'
  if ((evidence.missingLegs?.length ?? 0) > 0) return 'leg-missing-unreported'
  if (evidence.eventShock === true) return 'event-shock'
  return 'unattributed'
}

/** 这个值是不是代码能自己填的（守卫与读侧共用一处判断）。 */
export function isCodeFillableErrorClass(value: string): boolean {
  return (codeFillablePredictionErrorClasses as readonly string[]).includes(value)
}
