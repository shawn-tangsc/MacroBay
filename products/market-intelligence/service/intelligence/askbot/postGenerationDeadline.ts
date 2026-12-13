/**
 * 「这一单多久算认输」是**业务**的判断（用户 2026-12-14：守护是通用功能的事儿，触发是业务的事儿）。
 *
 * 运行时只管机制；这里给三条业务判断：
 * 1. 整单业务时限 `POSTGEN_TOTAL_LIMIT_SECONDS`（依据见常量注释）；
 * 2. 到点后卡在谁·哪一步（**中文步骤名**，不写「第 N 棒」这种内部编号）；
 * 3. 最后一次发言摘要（给手机推送与记录用，取真原文前 40 字，不编）。
 *
 * 认输走 `settled.giveUp`：运行时照办收口，不自己判断成败。
 */
import type { GroupTaskRun } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'

import { timeoutFailureOf } from './postGenerationFailure'

/**
 * 整单业务时限：**10 分钟**。
 * 依据：11 步里人真正干活 6 棒（初判／素材／候选＋卡／卡纲／正文／标题），每棒留约 90 秒，
 * 加建群、开场与收口余量 ≈ 10 分钟；比「每步 3 分钟 × 11 棒」短得多，不让读者干等半小时。
 */
export const POSTGEN_TOTAL_LIMIT_SECONDS = 600

/** 步骤序号 → 中文步骤名（给卡点用；不写「第 N 棒」）。 */
const STEP_LABELS: readonly (readonly [number, string])[] = [
  [0, '初判'], [1, '素材单'], [2, '三候选'], [3, '选观点'], [4, '开工卡'],
  [5, '逻辑大纲'], [6, '审卡与大纲'], [7, '正文'], [8, '审正文'], [9, '标题'], [10, '审标题']
]

/** 写手那五步的序号：停在这些步上时，写「等的是本单写手」。 */
const WRITER_STEP_INDEXES: ReadonlySet<number> = new Set([2, 4, 5, 7, 9])

/** 卡在哪一步：取「第一个没有原文的步」；都交了就是收尾。 */
export function stageOf(run: GroupTaskRun): Readonly<{ index: number; label: string }> {
  const missing = STEP_LABELS.find(([index]) => {
    const step = run.steps.find((entry) => entry.index === index)
    return (step?.data ?? '').trim() === ''
  })
  if (missing !== undefined) return { index: missing[0], label: missing[1] }
  return { index: STEP_LABELS.length, label: '收尾' }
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
}>): string {
  const stage = stageOf(input.run)
  // 在等谁交：写手那五步是写手本人，素材单是苍鳞，其余是巳蛇（只用来写「等的是谁」，不排序、不催办）。
  const waitingFor = WRITER_STEP_INDEXES.has(stage.index) ? input.writer : (stage.index === 1 ? input.canglin : input.snake)
  const last = input.run.steps.at(-1)
  return timeoutFailureOf({
    limitSeconds: input.limitSeconds,
    stage: stage.label,
    waitingFor,
    lastSaidBy: last === undefined ? '' : last.actor,
    ...(input.extra === undefined || input.extra === '' ? {} : { extra: input.extra })
  })
}
