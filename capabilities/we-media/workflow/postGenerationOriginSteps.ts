import type { PostGenerationRequest } from '@platform/ai/agent/capabilities/postGeneration'

import { readJudgementOf, viewOriginJudgementOf, type PostGenerationJudgement } from './postGenerationJudgement'
import type { PostGenerationMaterial } from './postGenerationMaterial'

/** 物料主路径逐字原文（2026-12-24 抽出以守住 workflow 500 行门禁）。 */
export const INITIAL_DELIVERABLE_TEXT =
  '初判：先算事件时间距今多久（> 72 小时直接回「不能：事件已过时效（<事件日期> 距今 <N> 天）」；政策／财报类放宽到 7 天；算不出就写「算不出时效」并照常判）；再判能不能出帖——能 / 不能 + 一句为什么（依据申猴判读，不自己猜）；能就写清这篇要让读者带走什么：判断是什么、落到读者要不要动钱（要不要加／减／等、动哪一头），不能就写「不写：<原因>」'
export const TOPIC_DELIVERABLE_TEXT =
  '三候选：**动笔前先读 `plain-speech`（说人话）**；基于申猴判读出 3 个观点，每条写「观点一句 + 为什么成立」'
export const PREP_DELIVERABLE_TEXT =
  '开工卡：**动笔前先读 `plain-speech`（说人话）**；卡面 14 项（传导 / 关键读数 / 什么情况下会变 优先取申猴判读）：素材 / 问题 / 受众与标的 / 传导 / 关键读数 / 论证 / 简报 / 钱怎么办 / 身份 / 心情 / 体裁 / 痛点 / 痒点 / 爽点；每项一句结论，拿不到写「读不到：<原因>」，不许写待定；**痛点、痒点、爽点各一句**：读者此刻在痛／怕的那一下、一勾就动的那一下、想替他顺出的那口气——至少击穿一个，落在可核的量或时点；**三项都要写成读者听得懂的一句人话**——痛点写他此刻真在怕的那一下，不是复述条款，不许写成机制句'

export type PostGenerationOriginSetup = Readonly<{
  originPool: 'material' | 'view'
  isViewOrigin: boolean
  judgement: PostGenerationJudgement
  initialDeliverable: string
  topicDeliverable: string
  prepDeliverable: string
}>

/**
 * 主内容来源（§9.9 方案②）：view 主内容不读申猴判读（没有 news itemId），只用固定观点来源说明；
 * 仅替换初判/三候选/开工卡三处新闻专用措辞；material 主路径逐字不变。
 */
export function originSetupOf(
  request: PostGenerationRequest | undefined,
  dataDir: string,
  material: PostGenerationMaterial
): PostGenerationOriginSetup {
  const originPool: 'material' | 'view' = request?.originPool === 'view' ? 'view' : 'material'
  const isViewOrigin = originPool === 'view'
  const judgement = isViewOrigin ? viewOriginJudgementOf() : readJudgementOf(dataDir, material)
  const initialDeliverable = isViewOrigin
    ? INITIAL_DELIVERABLE_TEXT.replace('依据申猴判读，不自己猜', '依据本单观点/争议素材与读者要求，不自己猜')
    : INITIAL_DELIVERABLE_TEXT
  const topicDeliverable = isViewOrigin
    ? TOPIC_DELIVERABLE_TEXT.replace('基于申猴判读出 3 个观点', '基于本单观点/争议素材出 3 个观点')
    : TOPIC_DELIVERABLE_TEXT
  const prepDeliverable = isViewOrigin
    ? PREP_DELIVERABLE_TEXT.replace(
      '（传导 / 关键读数 / 什么情况下会变 优先取申猴判读）',
      '（传导 / 关键读数 / 什么情况下会变：关键读数/事实依据须能指回原帖或外部来源，观点不能当读数）'
    )
    : PREP_DELIVERABLE_TEXT
  return { originPool, isViewOrigin, judgement, initialDeliverable, topicDeliverable, prepDeliverable }
}
