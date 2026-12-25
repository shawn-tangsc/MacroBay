import type { PostGenerationRequest } from '@platform/ai/agent/capabilities/postGeneration'

import { readJudgementOf, viewOriginJudgementOf, type PostGenerationJudgement } from './postGenerationJudgement'
import type { PostGenerationMaterial } from './postGenerationMaterial'

/** 物料主路径逐字原文（2026-12-24 抽出以守住 workflow 500 行门禁）。 */
export const INITIAL_DELIVERABLE_TEXT =
  '初判：先算事件时间距今多久（普通素材默认 > 12 小时直接回「不能：事件已过时效（<事件日期> 距今 <N> 小时）」；已公布数据实际值类按公布/事件时刻起 3 小时，超过或算不出公布时刻直接回「不能：已公布实际值超过 3 小时」；政策／监管、财报预告/指引/前瞻、日程放宽到 7 天；已公布财报实际结果按 3 小时；算不出就写「算不出时效」并照常判）；再判能不能出帖——能 / 不能 + 一句为什么（依据申猴判读，不自己猜）；只有能给出未来预期（接下来会怎样/对哪类资产资金意味着什么/后面哪个时点可验证/失效条件）且不是炒冷饭/旧闻重发/已热透/无新变化的才可写，只复述已公布实际值或炒冷饭就写「不能：<原因>」；能就写清这篇要让读者带走什么：判断是什么、落到读者要不要动钱（要不要加／减／等、动哪一头），不能就写「不写：<原因>」'
/** §9.14 gatedOrigin 第 0 棒：接初判（不重判能不能写/时效/评分，只定角度）。 */
export const HANDOVER_INITIAL_DELIVERABLE_TEXT =
  '接初判：本单主素材已通过巳蛇初读（见开场「巳蛇初读结论」），不再重判能不能写、时效与评分；只写这一篇要让读者带走什么：判断是什么、落到读者要不要动钱（要不要加／减／等、动哪一头）；依据申猴判读与读者要求，不自己猜。'
export const TOPIC_DELIVERABLE_TEXT =
  '三候选：**动笔前先读 `plain-speech`（说人话）**；基于申猴判读出 3 个观点，每条写「观点一句 + 为什么成立」'
export const PREP_DELIVERABLE_TEXT =
  '开工卡：**动笔前先读 `plain-speech`（说人话）**；卡面 14 项（传导 / 关键读数 / 什么情况下会变 优先取申猴判读）：素材 / 问题 / 受众与标的 / 传导 / 关键读数 / 论证 / 简报 / 钱怎么办 / 身份 / 心情 / 体裁 / 痛点 / 痒点 / 爽点；每项一句结论，拿不到写「读不到：<原因>」，不许写待定；**痛点、痒点、爽点各一句**：读者此刻在痛／怕的那一下、一勾就动的那一下、想替他顺出的那口气——至少击穿一个，落在可核的量或时点；**三项都要写成读者听得懂的一句人话**——痛点写他此刻真在怕的那一下，不是复述条款，不许写成机制句'
/** §9.32 第 9 棒「终审」（唯一一次审）：只审对错；判过之后先发布再上报（发布是收口动作，不是第 10 棒）。 */
export const FINAL_REVIEW_DELIVERABLE_TEXT =
  '终审：**只审对错，不审风格/AI 味**；逐条查：事实、数字与单位/时点/来源、逻辑与传导、身份视角、合规、交付格式（结论行、正文六段齐、回执与正文分开、正文≥200）、标题是成品且与正文一致（非计划/交接话、非正文首句/新闻原标题/群名，`postTitleOf` 有效）；结论：过 / 不过：改正文第 N 处 或 改标题（只退一轮）/ 不发（成功收口不发布）；**过**：把定稿整篇（第一行标题、空一行、正文，逐字）先调 `publish_channel_post` 发出去（不传 requestKey 自动绑定本单）；返回 sent/unconfirmed 再调 `report_finished({status:\'succeeded\', detail:\'本单完成：<标题>\'})`；返回 failed/no-channel 则调 `report_finished({status:\'failed\', detail:\'没发出去：<原因>\'})`'

export type PostGenerationOriginSetup = Readonly<{
  originPool: 'material' | 'view'
  isViewOrigin: boolean
  /** §9.14 primary seed 带 gateConclusion → 第 0 棒接初判（不因首棒再判不写收口）。 */
  gatedOrigin: boolean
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
  const primarySeed = request?.seedCandidates?.find((seed) => seed.role === 'primary')
  const gatedOrigin = primarySeed?.gateConclusion !== undefined
  const initialDeliverable = gatedOrigin
    ? (isViewOrigin
        ? HANDOVER_INITIAL_DELIVERABLE_TEXT.replace('依据申猴判读与读者要求', '依据本单观点/争议素材与读者要求')
        : HANDOVER_INITIAL_DELIVERABLE_TEXT)
    : (isViewOrigin
        ? INITIAL_DELIVERABLE_TEXT.replace('依据申猴判读，不自己猜', '依据本单观点/争议素材与读者要求，不自己猜')
        : INITIAL_DELIVERABLE_TEXT)
  const topicDeliverable = isViewOrigin
    ? TOPIC_DELIVERABLE_TEXT.replace('基于申猴判读出 3 个观点', '基于本单观点/争议素材出 3 个观点')
    : TOPIC_DELIVERABLE_TEXT
  const prepDeliverable = isViewOrigin
    ? PREP_DELIVERABLE_TEXT.replace(
      '（传导 / 关键读数 / 什么情况下会变 优先取申猴判读）',
      '（传导 / 关键读数 / 什么情况下会变：关键读数/事实依据须能指回原帖或外部来源，观点不能当读数）'
    )
    : PREP_DELIVERABLE_TEXT
  return { originPool, isViewOrigin, gatedOrigin, judgement, initialDeliverable, topicDeliverable, prepDeliverable }
}
