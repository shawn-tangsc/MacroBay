/**
 * 「这一单多久算认输」是**业务**的判断（用户 2026-12-14：守护是通用功能的事儿，触发是业务的事儿）。
 *
 * 运行时只管机制；这里给三条业务判断：
 * 1. 兜底上限 `POSTGEN_HARD_LIMIT_SECONDS`（**唯一**按总时长收口的地方；平时判「停」看无进展情况）；
 * 2. 到点后卡在谁·哪一步（**中文步骤名**，不写「第 N 棒」这种内部编号）；
 * 3. 最后一次发言摘要（给手机推送与记录用，取真原文前 40 字，不编）。
 *
 * 认输走 `settled.giveUp`：运行时照办收口，不自己判断成败。
 */
import type { GroupTaskRun } from '@platform/ai/agent/capabilities/groupTask'

import { hardCapFailureOf } from './postGenerationFailure'
import { flowOfRun, type PostgenFlow } from './postgenFlow'

/**
 * 兜底上限：**60 分钟**。不是「到点就判死」的时限——用户 2026-12-14 真机：04:45 开跑、
 * 群里明明还在写，04:55 就被报「超时」并推了手机。判「停」看的是**多久没有新消息**（运行时判：
 * 没人写 + 距最后一条新消息 ≥ 静默上限），总时长只在这条兜底上限上收口，且 detail 必须写明是兜底。
 */
export const POSTGEN_HARD_LIMIT_SECONDS = 3600

/** 步骤序号 → 中文步骤名（给卡点用；不写「第 N 棒」）。 */
const STEP_LABELS: readonly (readonly [number, string])[] = [
  [0, '初判'], [1, '素材单'], [2, '三候选'], [3, '选观点'], [4, '开工卡'],
  [5, '逻辑大纲'], [6, '正文'], [7, '终审']
]

/** 标准 8 棒名（§9.47.3；失败四件 step 与卡点共用一处）。 */
export const POSTGEN_STEP_NAMES: readonly string[] = STEP_LABELS.map(([, label]) => label)

/** §9.60 三棒步骤名（初判/正文/终审；失败四件与卡点按 flow 取这一套）。 */
const THREE_STEP_LABELS: readonly (readonly [number, string])[] = [
  [0, '初判'], [1, '正文'], [2, '终审']
]
export const POSTGEN_STEP_NAMES_THREE_STEP: readonly string[] = THREE_STEP_LABELS.map(([, label]) => label)

export function postgenStepNamesOf(flow: PostgenFlow): readonly string[] {
  return flow === 'three-step' ? POSTGEN_STEP_NAMES_THREE_STEP : POSTGEN_STEP_NAMES
}

/** 写手那四步的序号（8 棒）：停在这些步上时，写「等的是本单写手」。 */
const WRITER_STEP_INDEXES: ReadonlySet<number> = new Set([2, 4, 5, 6])
/** 三棒写手只有第 2 棒正文（index 1）。 */
const THREE_STEP_WRITER_STEP_INDEXES: ReadonlySet<number> = new Set([1])

/** 卡在哪一步：取「第一个没有原文的步」；都交了就是收尾。 */
export function stageOf(run: GroupTaskRun, options?: Readonly<{ flow?: PostgenFlow }>): Readonly<{ index: number; label: string }> {
  const flow = options?.flow ?? flowOfRun(run)
  const labels = flow === 'three-step' ? THREE_STEP_LABELS : STEP_LABELS
  // 运行中优先认当前 cursor：短交付可能已记进 steps 但还没算交到（cursor 没前进），
  // 用「第一个缺原文的步」会把停住的这一棒报成下一棒（R3a 后晚到超时不再走旧「没被拉进群」分支）。
  if (typeof run.cursor === 'number' && Number.isInteger(run.cursor) && run.cursor >= 0) {
    const label = labels.find(([index]) => index === run.cursor)?.[1]
    if (label !== undefined) return { index: run.cursor, label }
    if (run.cursor >= labels.length) return { index: labels.length, label: '收尾' }
  }
  const missing = labels.find(([index]) => {
    const step = run.steps.find((entry) => entry.index === index)
    return (step?.data ?? '').trim() === ''
  })
  if (missing !== undefined) return { index: missing[0], label: missing[1] }
  return { index: labels.length, label: '收尾' }
}

/**
 * 到点认输时给读者与记录的那一句（用户 2026-12-14 真机：「卡在 巳蛇 · 新闻编辑部…」不是原因）。
 * 先说为什么没走完（有更直接的缺项就用它）、停在哪一步，最后一句是谁说的放括号里；
 * 不写「卡在 X」当原因，也不再摘一段原文进 detail（原文在 steps 里逐字可查）。
 */
export function giveUpReasonOf(input: Readonly<{
  run: GroupTaskRun
  writer: string
  canglin: string
  snake: string
  /** 这单实际用的时限（秒）：detail 要报真值，不写死常量。 */
  limitSeconds: number
  /** 业务另外想说的直接原因（如「开工卡缺 版面」）；没有就空串。 */
  extra?: string
  /** 流程版本（三棒/旧 8 棒步骤名与写手棒位不同）；缺省按运行快照认。 */
  flow?: PostgenFlow
}>): string {
  const flow = input.flow ?? flowOfRun(input.run)
  const stage = stageOf(input.run, { flow })
  // 在等谁交：写手那五步是写手本人，素材单是苍鳞，其余是巳蛇（只用来写「等的是谁」，不排序、不催办）。
  const writerSteps = flow === 'three-step' ? THREE_STEP_WRITER_STEP_INDEXES : WRITER_STEP_INDEXES
  const waitingFor = writerSteps.has(stage.index)
    ? input.writer
    : (flow === 'legacy-8' && stage.index === 1 ? input.canglin : input.snake)
  const last = input.run.steps.at(-1)
  void input.extra
  return hardCapFailureOf({
    limitSeconds: input.limitSeconds,
    stage: stage.label,
    waitingFor,
    lastSaidBy: last === undefined ? '' : last.actor
  })
}
