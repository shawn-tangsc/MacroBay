import type { SignalWithWindow, ModuleSignalReadFailureCode } from './moduleSignalRead'

/**
 * 「这条信号的分析走到哪一步」——牌子上的字段。
 *
 * 两件事必须分开，因为它们对应两种不同的读者动作：**你关掉了**（去设置打开）、**系统跑出来的
 * 结果**（等它跑完，或者看它为什么没成）。合成一句，读者就不知道该开还是该等。
 *
 * 曾经还有第三个字段「能力是否上线」。扫描接上之后它恒为真，而恒真的字段就是那句永远不会出现
 * 的文案——和「永远不会触发的重试码」「永远为 0 的计数格子」同一种东西，所以连同那句
 * 「自动分析还没上线」一起删掉，不留占位。
 *
 * 状态只从账本来，且只取该 `changeHash` 的最新一行：先被冷却挡下、后来分析成功，显示的是成功
 * 那次，不回退。没有行不等于「没分析」——低档信号按设计永不写行（每个 tick 一行会把读口淹掉），
 * 它必须判成 `skipped` 并给一个固定原因，否则读者会一直等一条永远不会来的分析。
 */
export type SignalAnalysisStateView = Readonly<{
  /** 读者自己在设置里关了自动分析。读设置，不读账本——账本清空后它也不能变。 */
  analysisOffByReader: boolean
  analysisState: 'not-triggered' | 'queued' | 'published' | 'skipped' | 'failed' | 'stopped'
  /**
   * `skipped` / `failed` / `stopped` 必填。
   *
   * 停下来的运行不是失败：读者关窗、被更新的一次取代，都不是「它坏了」。第六态只加一个，
   * 原因分四句：`run-cancelled` / `run-superseded` / `run-unrecognized` / `run-expired`
   *（最后一句是「跑过但超过保存期」，别再按三句写）。
   */
  analysisReason?: string
}>

/**
 * 一屏的信号，连同各自的「分析到哪一步」。
 *
 * 状态与信号**并列**，不塞进信号对象：信号是规则的产物，分析状态是运行的产物；嵌套进去以后，
 * 信号一变读通道就得跟着变，两个人各改一半就会对不上。
 *
 * 三种「没有」在这里就被分开，界面不用猜：
 * - 一条信号都没有 → `available`，空列表（今天真的没事）；
 * - 信号读失败 → `unavailable`（记录没拿到，能重试）；
 * - 某条信号没有账本行 → 它自己那格是 `not-triggered`（还没轮到），不是整批报错。
 */
export type ModuleSignalAnalysisRead<ModuleId extends string = string> =
  | Readonly<{
    state: 'available'
    signals: readonly SignalWithWindow<ModuleId>[]
    analysis: Readonly<Record<string, SignalAnalysisStateView>>
    droppedInvalid: number
  }>
  | Readonly<{ state: 'unavailable'; failureCode: ModuleSignalReadFailureCode }>
