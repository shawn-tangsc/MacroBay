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

import { plainPhoneText } from './postGenerationNotifier'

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

/** 写手那五步的序号：卡在这些步上时，卡点写本单写手的真名。 */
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
 * 到点认输时给读者与记录的那一句：卡在谁（中文步骤名）+ 最后一次发言摘要。
 * 谁只在两种情况下写具体名字：写手那几步写本单写手真名，其余步骤是巳蛇或苍鳞。
 */
export function giveUpReasonOf(input: Readonly<{
  run: GroupTaskRun
  writer: string
  canglin: string
  snake: string
  /** 业务另外想说的卡点细节（如「开工卡缺 版面」）；没有就空串。 */
  extra?: string
}>): string {
  const stage = stageOf(input.run)
  const who = WRITER_STEP_INDEXES.has(stage.index) ? input.writer : (stage.index === 1 ? input.canglin : input.snake)
  const last = input.run.steps.at(-1)
  const said = last === undefined ? '' : plainPhoneText(last.data).replace(/\s+/gu, ' ').trim().slice(0, 40)
  const minutes = Math.max(1, Math.round(POSTGEN_TOTAL_LIMIT_SECONDS / 60))
  return [
    `卡在 ${who}（${stage.label}）：整单超过 ${String(minutes)} 分钟还没走完，不再等`,
    ...(input.extra === undefined || input.extra === '' ? [] : [input.extra]),
    ...(said === '' ? [] : [`最后一次发言（${last?.actor ?? '未知'}）：${said}`])
  ].join('；')
}
