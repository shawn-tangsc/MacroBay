/**
 * §9.42 群任务走不下去自动判失败（PRD v67/A126；结构性信号，不判内容、不改 9 棒/终审/发布语义）。
 *
 * 判据只有两条平台结构信号：
 * 1. 同一 running 单、同一当前等待棒 submit_delivery 连续被结构性拒绝 ≥3 次（计数在提交台账内存里）；
 * 2. 自上次业务进展（显式 submit 成功/步骤推进/redo）起满 20 分钟，且没人在写（speaking 为空）。
 *
 * 业务已有终态/成稿/已发布优先：先问业务 finish；业务已 settled/giveUp/待定 redo 或提前结束时不判失败。
 */
import type { GroupTaskFinish, GroupTaskLedger, GroupTaskRun, GroupTaskStepSpec } from './dshGroupTaskRuntime.ts'
import { groupTaskRejectionOf, groupTaskTerminalBlockOf, type GroupTaskTerminalBlockCode, type SubmitRejectReason } from './dshGroupTaskSubmissions.ts'
import { stepNameOf } from './dshGroupTaskSteps.ts'

/** 无新交付/步骤推进/真实活动的自动失败阈值（PRD v67：20 分钟，短于 25 分钟 stall 与 60 分钟硬上限）。 */
export const GROUP_TASK_NO_PROGRESS_AUTO_FAIL_MS = 20 * 60_000
/** 同一棒连续结构拒绝的自动失败阈值（PRD v67：3 次）。 */
export const GROUP_TASK_REJECT_AUTO_FAIL_COUNT = 3

const REJECT_REASON_TEXT: Readonly<Record<SubmitRejectReason, string>> = Object.freeze({
  'step-not-expected': '提交步骤名不被认可',
  'content-empty': '交付原文是空的',
  'invalid-shape': '交付格式不被认可'
})

/** §9.42 A126 #4：平台确定性终态阻塞的固定文案（不在模型侧临场编）。 */
export const GROUP_TASK_TERMINAL_BLOCK_TEXT: Readonly<Record<GroupTaskTerminalBlockCode, string>> = Object.freeze({
  'quota-exhausted': '名额/配额已用尽',
  'tool-budget-refused': '工具预算被拒且重试仍拒',
  'validation-nonretryable': '校验失败且不可重试',
  'platform-not-wired': '平台通道未接线'
})

export type GroupTaskAutoFailDecision =
  | Readonly<{ kind: 'finish'; finish: GroupTaskFinish }>
  | Readonly<{ kind: 'failed'; detail: string; stuckAt: Readonly<{ who: string; step: string }> }>

/**
 * 每次轮询的自动失败检查：没有结构信号/没到阈值/业务已优先收口时返回 undefined。
 * `speaking` 为真（有人在写/调用）时无进展不杀；连续拒绝仍按结构计数判。
 */
export function groupTaskAutoFailOf(input: Readonly<{
  workKey: string
  /** 最后一次真实活动时刻（submit 成功/步骤推进/redo/新消息/状态行/在途 speaking 刷新）。 */
  lastActivityAt: number
  now: number
  speaking: boolean
  waiting: GroupTaskStepSpec | undefined
  ledger: GroupTaskLedger
  snapshot: GroupTaskRun
}>): GroupTaskAutoFailDecision | undefined {
  // 只在还等某一棒交付时判：步骤已交齐、等业务结算的那一段归业务判据与既有 stall/硬上限兜底。
  if (input.waiting === undefined) return undefined
  const step = stepNameOf(input.waiting)
  const who = input.waiting.actor.name
  const stuckAt = Object.freeze({ who, step })

  const rejection = groupTaskRejectionOf(input.workKey)
  const block = groupTaskTerminalBlockOf(input.workKey)
  let failed: string | undefined
  if (block !== undefined) {
    failed = `卡在${step}：${block.reason === '' ? GROUP_TASK_TERMINAL_BLOCK_TEXT[block.code] : block.reason}`
  } else if (rejection !== undefined && rejection.count >= GROUP_TASK_REJECT_AUTO_FAIL_COUNT && rejection.step === step) {
    failed = `卡在${step}：${REJECT_REASON_TEXT[rejection.reason]}（连续 ${String(rejection.count)} 次被拒）`
  } else if (!input.speaking && input.now - input.lastActivityAt >= GROUP_TASK_NO_PROGRESS_AUTO_FAIL_MS) {
    failed = `卡在${step}：${String(GROUP_TASK_NO_PROGRESS_AUTO_FAIL_MS / 60_000)} 分钟无新交付，没人在写`
  }
  if (failed === undefined) return undefined

  // 业务优先：已有终态/成稿/已发布，按业务结论收口（绝不改成 failed）。
  const finish = input.ledger.finish?.(input.snapshot)
  if (finish !== undefined) return { kind: 'finish', finish }
  // 只认业务显式给的判据；没实现 settled 的旧线（缺省「说过就算交」）不因此挡住自动失败。
  const verdict = input.ledger.settled?.(input.snapshot)
  if (verdict !== undefined && (verdict.settled === true || verdict.giveUp === true || verdict.redo !== undefined)) return undefined
  if (input.ledger.settledEarly?.(input.snapshot) === true) return undefined
  return { kind: 'failed', detail: failed, stuckAt }
}
