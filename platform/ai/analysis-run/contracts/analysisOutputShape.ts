export type AnalysisSectionFields = Readonly<{
  /** 必须出现的键。 */
  required: readonly string[]
  /** 可以出现、也可以缺席的键。 */
  optional: readonly string[]
}>

type RequiredKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? never : K }[keyof T] & string
type OptionalKeys<T> = { [K in keyof T]-?: object extends Pick<T, K> ? K : never }[keyof T] & string

/** 从契约类型本身算出「必填键 / 可选键」两栏；类型改字段，表跟着编译器核账。 */
export function analysisSectionFieldsOf<T>(
  required: Readonly<Record<RequiredKeys<T>, true>>,
  optional: Readonly<Record<OptionalKeys<T>, true>>
): AnalysisSectionFields {
  return Object.freeze({
    required: Object.freeze(Object.keys(required)),
    optional: Object.freeze(Object.keys(optional))
  })
}
