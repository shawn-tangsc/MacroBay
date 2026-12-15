import {
  codeFillablePredictionErrorClasses,
  type PredictionErrorClass
} from '../../../contracts/marketAnalysisContracts'

/**
 * 错因归类的**唯一一处**（需求稿 185 / 技术方案 186 §5）。
 *
 * 铁律：代码只填拿得出观测证据的四档，`wrong-leg` 与 `judgement-wrong` **只许人工/复盘侧填**。
 * 这里用类型与取值集合双重保证——返回值永远落在 `codeFillablePredictionErrorClasses` 里，
 * 谁想在这里返回「判据错」，用例当场红。
 *
 * 判定顺序（有证据的先说，避免把「窗口不够」误写成「腿缺了」）：
 * 1. 没被推翻（成立/无法核验）→ `unattributed`：没有错，谈不上错因；
 * 2. 窗口短于条件自己的窗口 → `window-too-short`（两个长度比大小，纯算术）；
 * 3. 依赖的腿在窗口内缺读数、而当时没记缺口 → `leg-missing-unreported`（腿状态表能证）；
 * 4. 窗口内有日历事件且被推翻发生在事件后一个窗口内 → `event-shock`（日历可查）；
 * 5. 其余 → `unattributed`（表示「没归因」，不是「没错」，更不是「判据错」）。
 */
export type PredictionErrorEvidence = Readonly<{
  /** 核验结论（现有四值）。 */
  status: 'confirmed' | 'partially-confirmed' | 'invalidated' | 'insufficient-data'
  /** 这份判断依赖、但窗口内没有读数的腿（腿状态表能证明）。 */
  missingLegs?: readonly string[]
  /** 核验窗口是否短于条件自身要求的窗口。 */
  windowTooShort?: boolean
  /** 窗口内是否有日历事件（议息、通胀这类），且被推翻发生在事件后一个窗口内。 */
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
