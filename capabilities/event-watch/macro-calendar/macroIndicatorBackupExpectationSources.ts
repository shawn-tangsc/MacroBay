import type { UsMetricCode } from '@capabilities/event-watch/browser'

/**
 * **卡片可以借哪一行的「问卷预期」**（用户 2026-11 拍板，Chief 2026-11-27 落地）。
 *
 * 这**不是指标映射**。登记的不是「这个 0xRouter id 属于哪个测度」，而是「允许把这一行的预期借给
 * 哪个卡片格」。两者的区别是实质的：0xRouter 那几个 PCE id 的身份是**未季调**
 * （`..._PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.*`，见
 * `marketCalendarCountrySourceMappings-byCountry/us.ts`），而卡片用的是**季调**码
 * （`US.*_PCE.SA.*`）——两条序列不一样。写成 `9312 → US.CORE_PCE.SA.YOY` 那种指标映射，
 * 就等于在表里断言「这个源发的是季调数据」，与运行时的现场比对自相矛盾，下一个人读到也会当真。
 *
 * 所以：**借的是预期，不认它是季调；每次出标记前先比实际值**（判据在
 * `macroIndicatorCardFacts.ts` 的 `applyBackupExpectation`）。备源那一行自己的实际值与卡片显示
 * 的实际值，同期同测度、按卡片显示精度（`formatIndicatorCardValue`，一位小数）四舍五入后
 * 完全相等才借；对不上就不借、不出标记，只记一条日志（理由用闭集枚举，不写自由文本）。
 *
 * 为什么不要求先证明两条序列等值：两期样本证明不了，而「实际值先对上」这条比对把风险交给数值去挡——
 * 万一未季调与季调真的不一样，两条实际值会先打架，标记自动不出现。
 */
export type MacroIndicatorBackupExpectationSource = Readonly<{
  /** 卡片格的规范码（借给谁）。 */
  metricKey: UsMetricCode
  /** 0xRouter 的 `indicator_id`（借谁的预期）。身份仍是未季调，这里不改、也不假装。 */
  indicatorId: string
  /** 这一行在源里的名字：只用于人工复核，**不参与匹配**（名字绝不参与身份判定）。 */
  sourceLabel: string
  /** 为什么这一格允许借：写清「预期」与「实际值必须现场对上」，不留「等值」的断言。 */
  basis: string
}>

export const macroIndicatorBackupExpectationSources: readonly MacroIndicatorBackupExpectationSource[] =
  Object.freeze([
    Object.freeze({
      metricKey: 'US.PCE.SA.YOY',
      indicatorId: '9310',
      sourceLabel: '个人消费支出物价指数(年率)',
      basis: '0xRouter 的 PCE 物价指数是未季调口径；只借它的问卷预期，出标记前先比实际值'
    }),
    Object.freeze({
      metricKey: 'US.PCE.SA.MOM',
      indicatorId: '9311',
      sourceLabel: '个人消费支出物价指数(月率)',
      basis: '同上：借预期不认口径，实际值现场比对'
    }),
    Object.freeze({
      metricKey: 'US.CORE_PCE.SA.YOY',
      indicatorId: '9312',
      sourceLabel: '核心个人消费支出物价指数(年率)',
      basis: '同上：借预期不认口径，实际值现场比对'
    }),
    Object.freeze({
      metricKey: 'US.CORE_PCE.SA.MOM',
      indicatorId: '9313',
      sourceLabel: '核心个人消费支出物价指数(月率)',
      basis: '同上：借预期不认口径，实际值现场比对'
    })
  ] as const)

/** 这一格登记的备源 id；没登记（或登记了空串）就是「这一格不借」。 */
export function backupExpectationIndicatorIdOf(metricKey: string): string | undefined {
  const entry = macroIndicatorBackupExpectationSources.find((source) => source.metricKey === metricKey)
  return entry === undefined || entry.indicatorId.trim() === '' ? undefined : entry.indicatorId
}
