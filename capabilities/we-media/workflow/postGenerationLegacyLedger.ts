/**
 * 旧 8 棒 ledger（§9.47/§9.50）：从 `postGenerationWorkflow.ts` 原样抽出（主文件贴 500 行门禁）。
 * 行为与抽出前逐条一致；三棒 ledger 在 `postGenerationThreeStep.ts`。
 */
import type { GroupTaskFinish, GroupTaskLedger, GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { initialVerdictOf, PREP_REQUIRED_NAMES, refusalReasonOf } from '../contracts/postGenerationItems'
import type { PostGenerationMaterial } from './postGenerationMaterial'
import { giveUpReasonOf } from './postGenerationDeadline'
import {
  finalNotReadyFailureOf,
  finalReviewRoundsFailureOf,
  reviewFailureOf,
  undeliveredFailureOf
} from './postGenerationFailure'
import { finishOf } from './postGenerationFinish'
import { objectOfMaterial, preBusinessFailureOf, textAtOf, textOfNamedOf } from './postGenerationNaming'
import { postTitleOfRunStepsOf } from './postGenerationPostOf'
import { publishedConfirmedOf, publishedOutcomeOf, writingStartedOf } from './postGenerationPublished'
import {
  FINAL_REVIEW_MAX_REDO_ROUNDS,
  PUBLISH_VERDICT_PATTERN,
  finalReadyOf,
  finalReviewRedoCountOf,
  finalReviewRedoPendingOf,
  publishedReceiptOf,
  reviewVerdictOf
} from './postGenerationReview'

export const LEGACY_MIN_DRAFT_CHARS = 200
export const LEGACY_MIN_TOPIC_CHARS = 20

export type LegacyRedoLedger = GroupTaskLedger & {
  redoPending?: (run: GroupTaskRun) => Readonly<{ stepIndex: number; stepName?: string; reason?: string }> | undefined
}

export function legacyPostgenLedgerOf(input: Readonly<{
  snake: string
  writer: string
  canglin: string
  gatedOrigin: boolean
  hardLimitSeconds: number
  material: PostGenerationMaterial
  prepMissingOf: (run: GroupTaskRun) => readonly string[]
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  onSettled: (finish: GroupTaskFinish) => void
}>): LegacyRedoLedger {
  const { snake, canglin, gatedOrigin, hardLimitSeconds, material } = input
  const textAt = textAtOf
  const textOfNamed = textOfNamedOf
  /** 本单写手（真名）：固定一只，不再按版面选。 */
  const writerOf = (_run: GroupTaskRun): string => input.writer
  /** 终态判据归业务：开工卡齐、大纲审过、正文审过、标题审过，缺一件都不算成；按步骤序号算。 */
  const finalOf = (run: GroupTaskRun): Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }> => {
    // §9.23 已发布（回执/发布结局/发帖库）直接成功，不因 steps 被清空/无成稿判 failed，也不推失败通知。
    if (publishedOutcomeOf(run)) {
      const receipt = publishedReceiptOf(run.steps)
      if (receipt === undefined) return { status: 'succeeded' as const, summary: '已完成 · 已发布（按发布结果收口）' }
      const at = new Date(receipt.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
      return { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒 · 稿在 ${at} 发出（回执：${receipt.line}）` }
    }
    // 建群/点名没成或运行时具名自动失败：只说真实原因（不按某步没交判，宿主内部码去掉）。
    const earlyFailure = preBusinessFailureOf(run)
    if (earlyFailure !== undefined) return earlyFailure
    // ① 判「不能出」是合法结论：不写、不推稿，记录照实写原因（不算失败）。
    const initial = textAt(run, 0)
    if (!gatedOrigin && initialVerdictOf(initial) === 'refused') {
      // ① 判「不能出」＝驳回（refused）：合格的「不写」决定，不是失败。
      return { status: 'refused' as const, summary: `第 ① 步驳回：不写（${refusalReasonOf(initial)}）` }
    }
    const writer = writerOf(run)
    // 兜底上限（唯一按总时长收口的地方；平时判「停」看多久没有新消息，由运行时判）。
    if (run.seconds >= hardLimitSeconds) {
      return { status: 'failed' as const, summary: giveUpReasonOf({ run, writer, canglin, snake, limitSeconds: hardLimitSeconds }) }
    }
    /**
     * 缺项不再在这里判失败（用户 2026-12-15）：只有兜底上限（上面那条）与真正的交付缺失才失败，
     * 缺项交给运行时继续等 + 看门狗催人补齐。
     */
    if (textAt(run, 5).length < LEGACY_MIN_TOPIC_CHARS) {
      return { status: 'failed' as const, summary: undeliveredFailureOf('逻辑大纲', writer) }
    }
    const bodyText = textOfNamed(run, '正文')
    if (bodyText.length < LEGACY_MIN_DRAFT_CHARS) {
      return { status: 'failed' as const, summary: undeliveredFailureOf('正文', writer) }
    }
    if (postTitleOfRunStepsOf(run.steps) === '') {
      return { status: 'failed' as const, summary: undeliveredFailureOf('标题', writer) }
    }
    const finalStep = run.steps.find((step) => step.name === '终审')
    const finalVerdict = reviewVerdictOf(finalStep?.data ?? '')
    if (!finalVerdict.final) {
      const rounds = finalReviewRedoCountOf(run)
      return {
        status: 'failed' as const,
        summary: /打回/u.test(finalVerdict.reason)
          ? finalReviewRoundsFailureOf(finalVerdict.reason, rounds, snake)
          : reviewFailureOf('终审', finalVerdict.reason, rounds + 1, snake)
      }
    }
    if (!PUBLISH_VERDICT_PATTERN.test(finalVerdict.reason)) {
      return { status: 'succeeded' as const, summary: `终审判不发（${finalVerdict.reason}），没有推稿` }
    }
    if (!finalReadyOf(run)) {
      return { status: 'failed' as const, summary: finalNotReadyFailureOf(snake) }
    }
    /**
     * §9.55：终审过、finalReadyOf 真（正文≥200 + 有效成品标题 + 终审不早于正文步）就是成功成稿。
     * 平台收口前用当前步骤快照调 ledger.finish 时传的是 running 快照（ok=false、detail='进行中'），
     * 那不是业务失败：不得据此判 failed / 推「进行中」失败手机。真正的失败走上面各分支与运行时早期失败。
     */
    return { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒（正文与标题都过了终审）` }
  }
  /** 结算判据（8 棒，§9.50）：正文、标题都出来后唯一一次终审；不过退回正文棒改稿（最多 3 轮）；结论没写清按等待。 */
  const settledOf = (run: GroupTaskRun): Readonly<{ settled: boolean; reason?: string; redo?: number; giveUp?: boolean }> => {
    if (publishedConfirmedOf(run)) return { settled: true }
    if (run.seconds >= hardLimitSeconds) { // 兜底上限：唯一按总时长认输的地方（不是 10 分钟判死）
      return { settled: false, giveUp: true, reason: giveUpReasonOf({ run, writer: writerOf(run), canglin, snake, limitSeconds: hardLimitSeconds }) }
    }
    const writer = writerOf(run)
    const initial = textAt(run, 0)
    if (initial.length === 0) return { settled: false, reason: gatedOrigin ? `${snake} 还没交接初判` : `${snake} 还没判能不能出帖` }
    if (!gatedOrigin && initialVerdictOf(initial) === 'unknown') return { settled: false, reason: `${snake} 还没写清「能 / 不能」` }
    if (!gatedOrigin && initialVerdictOf(initial) === 'refused') return { settled: true }
    if (textAt(run, 2).length < LEGACY_MIN_TOPIC_CHARS) return { settled: false, reason: `${writer} 还没交三个候选` }
    if (textAt(run, 3).length < 4) return { settled: false, reason: `${snake} 还没选观点` }
    if (textAt(run, 4).length < LEGACY_MIN_TOPIC_CHARS) return { settled: false, reason: `${writer} 还没交开工卡` }
    const missing = input.prepMissingOf(run)
    /**
     * 缺项不判死（用户 2026-12-15）：一项未解析＝还没交卡继续等；缺几项＝退回补一轮（仅写作前）；
     * 真交不上或停住归运行时/看门狗；§9.23 进入写作/成稿后不再退回开工卡。
     */
    if (missing.length > 0) {
      const noCard = missing.length >= PREP_REQUIRED_NAMES.length
      input.log?.('warn', 'prep-incomplete', { missing, redos: run.redos, noCard })
      if (noCard) return { settled: false, reason: `${writer} 还没交开工卡（这一棒还没到）` }
      // §9.23 写作/成稿/已发布后不再退回开工卡，也不卡在缺项上；未进入写作才 redo/等补齐。
      if (!writingStartedOf(run) && !publishedConfirmedOf(run)) return run.redos === 0 ? { settled: false, reason: `开工卡缺项：${missing.join('、')}`, redo: 4 } : { settled: false, reason: `开工卡缺项：${missing.join('、')}（等补齐）` }
    }
    if (textAt(run, 5).length < LEGACY_MIN_TOPIC_CHARS) return { settled: false, reason: `${writer} 还没交逻辑大纲` }
    if (textOfNamed(run, '正文').length < LEGACY_MIN_DRAFT_CHARS) return { settled: false, reason: `${writer} 还没交正文` }
    if (postTitleOfRunStepsOf(run.steps) === '') return { settled: false, reason: `${writer} 还没交标题` }
    const finalReview = run.steps.find((step) => step.name === '终审')
    if (finalReview === undefined) return { settled: false, reason: `${snake} 还没终审` }
    const finalVerdict = reviewVerdictOf(finalReview.data)
    if (!finalVerdict.final) {
      const pending = finalReviewRedoPendingOf(run)
      if (pending !== undefined) return { settled: false, reason: pending.reason, redo: pending.stepIndex }
      const rounds = finalReviewRedoCountOf(run)
      if (/打回/u.test(finalVerdict.reason) && rounds >= FINAL_REVIEW_MAX_REDO_ROUNDS) {
        return { settled: false, giveUp: true, reason: finalReviewRoundsFailureOf(finalVerdict.reason, rounds, snake) }
      }
      // 结论没写清/没落定：继续等（不 redo、不预扣轮次、不推失败）。
      return { settled: false, reason: finalVerdict.reason }
    }
    if (!PUBLISH_VERDICT_PATTERN.test(finalVerdict.reason)) return { settled: true }
    const bodyStep = run.steps.find((step) => step.name === '正文')
    if (bodyStep !== undefined && Date.parse(finalReview.at) < Date.parse(bodyStep.at)) {
      return { settled: false, reason: `${snake} 还没终审` }
    }
    if (!finalReadyOf(run)) return { settled: false, reason: `${writer} 还没交标题` }
    return { settled: true }
  }
  return {
    actorKeyOf: () => 'zodiac-snake',
    /** 第 ① 步判「不能出」＝驳回：立刻收口，不走第 ② 步（用户 2026-12-13）。 */
    settledEarly: (run) => !gatedOrigin && initialVerdictOf(textAt(run, 0)) === 'refused',
    objectOf: () => objectOfMaterial(material),
    stepsOf: (run) => run.steps,
    finalOf,
    /** 业务唯一收口出口：判据由业务给（见 postGenerationDelivery），运行时拿到就停轮询、写终态、推一次。 */
    finish: (run) => {
      const settled = finishOf({ run, final: finalOf(run), settled: settledOf(run), hasReceipt: publishedConfirmedOf(run), material })
      // 收口那一刻的结论要留住（2026-12-14 真机：上报 succeeded 后又被重算的自动判据写成 failed）。
      if (settled !== undefined) input.onSettled(settled)
      return settled
    },
    settled: settledOf,
    /** §9.50.2 平台防误报的结构钩子：终审退回/开工卡退回等改稿期间为 true（纯查询，与 settled 同一判定）。 */
    redoPending: (run) => {
      if (publishedConfirmedOf(run)) return undefined
      const finalPending = finalReviewRedoPendingOf(run)
      if (finalPending !== undefined) return finalPending
      const settlement = settledOf(run)
      if (settlement !== undefined && settlement.settled !== true && settlement.giveUp !== true
        && settlement.redo !== undefined) {
        const stepName = settlement.redo === 4 ? '开工卡' : settlement.redo === 6 ? '正文' : settlement.redo === 7 ? '标题' : undefined
        return {
          stepIndex: settlement.redo,
          ...(stepName === undefined ? {} : { stepName }),
          ...(settlement.reason === undefined ? {} : { reason: settlement.reason })
        }
      }
      return undefined
    }
  }
}
