import type { PostGenerationRequest } from '@platform/ai/agent/capabilities/postGeneration'

import { readJudgementOf, viewOriginJudgementOf, type PostGenerationJudgement } from './postGenerationJudgement'
import type { PostGenerationMaterial } from './postGenerationMaterial'
import { postgenRulesHintOf as rulesHintOf } from './postgenStepRules'
import { isInternalAnalysisSeed, seedSourceFieldsOf } from '../contracts/postGenerationSeedSource'

export { postgenRulesHintOf } from './postgenStepRules'

/** 物料主路径逐字原文（2026-12-24 抽出以守住 workflow 500 行门禁）。 */
export const INITIAL_DELIVERABLE_TEXT =
  '初判：先算事件时间距今多久（普通素材默认 > 12 小时直接回「不能：事件已过时效（<事件日期> 距今 <N> 小时）」；已公布数据实际值类按公布/事件时刻起 3 小时，超过或算不出公布时刻直接回「不能：已公布实际值超过 3 小时」；政策／监管、财报预告/指引/前瞻、日程放宽到 7 天，其中「前瞻」只限公司正式财报预告/指引/展望、不含公司计划/分析师预测/个人观点；已公布财报实际结果按 3 小时；算不出就写「算不出时效」并照常判）；再判能不能出帖——能 / 不能 + 一句为什么（依据申猴判读，不自己猜）；只有能给出未来预期（接下来会怎样/对哪类资产资金意味着什么/后面哪个时点可验证/失效条件）且不是炒冷饭/旧闻重发/已热透/无新变化的才可写，只复述已公布实际值或炒冷饭就写「不能：<原因>」；能就写清这篇要让读者带走什么：判断是什么、落到读者要不要动钱（要不要加／减／等、动哪一头），不能就写「不写：<原因>」'
/** §9.14 gatedOrigin 第 0 棒：接初判（不重判能不能写/时效/评分，只定角度）。 */
export const HANDOVER_INITIAL_DELIVERABLE_TEXT =
  '初判：本单主素材已通过巳蛇初读（见开场「巳蛇初读结论」），接初判，不再重判能不能写、时效与评分；只写这一篇要让读者带走什么：判断是什么、落到读者要不要动钱（要不要加／减／等、动哪一头）；依据申猴判读与读者要求，不自己猜。'
export const TOPIC_DELIVERABLE_TEXT =
  '三候选：**按本条交接所附本棒规则（含 `plain-speech` 说人话规则）执行**；基于申猴判读出 3 个观点，每条写「观点一句 + 为什么成立」'
export const PREP_DELIVERABLE_TEXT =
  '开工卡：**按本条交接所附本棒规则（含 `plain-speech` 说人话规则）执行**；卡面 14 项（传导 / 关键读数 / 什么情况下会变 优先取申猴判读）：素材 / 问题 / 受众与标的 / 传导 / 关键读数 / 论证 / 简报 / 钱怎么办 / 身份 / 心情 / 体裁 / 痛点 / 痒点 / 爽点；每项一句结论，拿不到写「读不到：<原因>」，不许写待定；**痛点、痒点、爽点各一句**：读者此刻在痛／怕的那一下、一勾就动的那一下、想替他顺出的那口气——至少击穿一个，落在可核的量或时点；**三项都要写成读者听得懂的一句人话**——痛点写他此刻真在怕的那一下，不是复述条款，不许写成机制句'
/** §9.47/§9.50 终审（8 棒 index 7，唯一一次审）：只审对错；不过只交审稿结论等平台退回改稿；过才报 succeeded。 */
export const FINAL_REVIEW_DELIVERABLE_TEXT =
  '终审：**只审对错，不审风格/AI 味**；逐条查：事实、数字与单位/时点/来源、逻辑与传导、身份视角、合规、交付格式（结论行、正文六段齐、回执与正文分开、正文≥200）、标题是成品且与正文一致（非计划/交接话、非正文首句/新闻原标题/群名，`postTitleOf` 有效）；结论：过 / 不过：改正文第 N 处 或 改标题 / 不发（成功收口不发布）；**不过：改正文或改标题只交审稿结论，等平台退回正文棒改稿重审（最多退回改稿 3 轮，平台计数）；不要调 `report_finished(failed)`**；**过**：调 `report_finished({status:\'succeeded\', detail:\'成稿（待发送）：<标题>\'})` 收成稿——**不要调 `publish_channel_post`**（成稿等用户点发送才已发）；终审「不发」照旧成功收口不落成稿；只有真正走不下去/不可恢复故障才按 A126 调 `report_finished(failed)`（必带 `reportedBy`：规范全名 `巳蛇 · 新闻编辑部` / `苍鳞 · 素材` / `墨鳞 · 观点评论`，短名平台也认；各角色只报自己、不替别人报）'

/** §9.45.4 内部分析主内容：素材单不取数，把冻结证据原样写成 sourcePack。 */
export const INTERNAL_ANALYSIS_MATERIAL_DELIVERABLE_TEXT =
  '素材单：本单主内容来自内部分析，不取数、不上网、不重搜；把第 1 棒交接里的素材单专属冻结证据原样写进 `fields.sourcePack`（每项 kind=`analysis-evidence`、ref=交接里的 ref、content 原文全文不截断、data 读数/口径/缺口原样；失败项也保留 status/reason，不重试、不猜、不编），并照《梳理素材》整理 materialSheet 七项；缺的写「缺：哪项＋为什么」'

/**
 * 8 棒交付说明的唯一生成处（workflow 与步名守卫共用）：每条冒号前必须是标准步名之一，
 * 否则 `submit_delivery` 的【初判】等标记会与平台 `stepNameOf(spec)` 对不上。
 */
export function postgenStepDeliverablesOf(input: Readonly<{
  initialDeliverable: string
  topicDeliverable: string
  prepDeliverable: string
  writerSelfCheck: string
  materialDeliverable?: string
}>): readonly [string, string, string, string, string, string, string, string] {
  const { initialDeliverable, topicDeliverable, prepDeliverable, writerSelfCheck, materialDeliverable } = input
  return [
    initialDeliverable + rulesHintOf(0),
    (materialDeliverable ?? '素材单：照初判点的那几方面按《梳理素材》取数——事实句／原文引句／读数明细／来源与链接／发布时间／传导／失效条件；缺的写「缺：哪项＋为什么」，上网找的带链接与抓取时刻；`fields` 除 materialSheet 七项外必须带 `sourcePack`（v1：items[] 每项 ref/kind/title/url/publishedAt/fetchedAt/expiresAt/status/reason/content/data；同一 ref 只取一次、不重试；ok 的 content 原文全文不截断；取不到/超时/过期写 status 与固定 reason）') + rulesHintOf(1),
    topicDeliverable + writerSelfCheck + rulesHintOf(2),
    '选观点：选第 N 条 + 一句为什么（只选，不写开工卡）' + rulesHintOf(3),
    prepDeliverable + writerSelfCheck + rulesHintOf(4),
    '逻辑大纲：**按本条交接所附本棒规则（含 `plain-speech` 说人话规则）执行**；六段各一句（① 判断 ② 数据 ③ 换算 ④ 行动 ⑤ 成本与门槛 ⑥ 情绪落点）；**第 ⑥ 段写清「站在谁的位置说＋第一句」**——来不及了型＝第一句是死线或动作，看穿了型＝第一句是反差或事实' + writerSelfCheck + rulesHintOf(5),
    '正文：**按本条交接所附本棒规则（含 `plain-speech` 说人话规则）执行**；照开工卡与大纲写正文（用【正文】包住，不含标题、不留占位标题行；最后一段随正文一次成文、不单拆、不单独生成，结尾自然收住）；**同棒同次交成品标题**：在 `fields.title` 写成品标题，并在交付里另起一行写 `【标题】<成品>`（≤20 字、写清谁 + 做了什么 + 代价/冲突、给方向不把结论说死、不问句口号；不再拟三候选轮；必须是成品标题，不是交接/计划话、不是正文首句）' + writerSelfCheck + rulesHintOf(6),
    FINAL_REVIEW_DELIVERABLE_TEXT + rulesHintOf(7)
  ]
}

export type PostGenerationOriginSetup = Readonly<{
  originPool: 'material' | 'view'
  isViewOrigin: boolean
  /** §9.14 primary seed 带 gateConclusion → 第 0 棒接初判（不因首棒再判不写收口）。 */
  gatedOrigin: boolean
  internalAnalysisOrigin: boolean
  judgement: PostGenerationJudgement
  initialDeliverable: string
  topicDeliverable: string
  prepDeliverable: string
  materialDeliverable?: string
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
  const primarySeed = request?.seedCandidates?.find((seed) => seed.role === 'primary')
  const internalAnalysisOrigin = primarySeed !== undefined && isInternalAnalysisSeed(primarySeed)
  const primarySource = primarySeed === undefined ? undefined : seedSourceFieldsOf(primarySeed)
  const judgement = internalAnalysisOrigin
    ? viewOriginJudgementOf({ internalAnalysis: true, ...(primarySource?.sourceLabel === undefined ? {} : { sourceLabel: primarySource.sourceLabel }) })
    : isViewOrigin
      ? viewOriginJudgementOf()
      : readJudgementOf(dataDir, material)
  const gatedOrigin = primarySeed?.gateConclusion !== undefined
  const initialDeliverable = gatedOrigin
    ? (internalAnalysisOrigin
        ? HANDOVER_INITIAL_DELIVERABLE_TEXT.replace('依据申猴判读与读者要求', '依据本单内部分析观点/冻结证据与读者要求')
        : isViewOrigin
          ? HANDOVER_INITIAL_DELIVERABLE_TEXT.replace('依据申猴判读与读者要求', '依据本单观点/争议素材与读者要求')
          : HANDOVER_INITIAL_DELIVERABLE_TEXT)
    : (internalAnalysisOrigin
        ? INITIAL_DELIVERABLE_TEXT.replace('依据申猴判读，不自己猜', '依据本单内部分析观点/冻结证据与读者要求，不自己猜')
        : isViewOrigin
          ? INITIAL_DELIVERABLE_TEXT.replace('依据申猴判读，不自己猜', '依据本单观点/争议素材与读者要求，不自己猜')
          : INITIAL_DELIVERABLE_TEXT)
  const topicDeliverable = internalAnalysisOrigin
    ? TOPIC_DELIVERABLE_TEXT.replace('基于申猴判读出 3 个观点', '基于本单内部分析观点/冻结证据出 3 个观点')
    : isViewOrigin
      ? TOPIC_DELIVERABLE_TEXT.replace('基于申猴判读出 3 个观点', '基于本单观点/争议素材出 3 个观点')
      : TOPIC_DELIVERABLE_TEXT
  const prepDeliverable = internalAnalysisOrigin
    ? PREP_DELIVERABLE_TEXT.replace(
      '（传导 / 关键读数 / 什么情况下会变 优先取申猴判读）',
      '（传导 / 关键读数 / 什么情况下会变：关键读数/事实依据须能指回素材单冻结证据，观点不能当读数）'
    )
    : isViewOrigin
      ? PREP_DELIVERABLE_TEXT.replace(
        '（传导 / 关键读数 / 什么情况下会变 优先取申猴判读）',
        '（传导 / 关键读数 / 什么情况下会变：关键读数/事实依据须能指回原帖或外部来源，观点不能当读数）'
      )
      : PREP_DELIVERABLE_TEXT
  return {
    originPool,
    isViewOrigin,
    gatedOrigin,
    internalAnalysisOrigin,
    judgement,
    initialDeliverable,
    topicDeliverable,
    prepDeliverable,
    ...(internalAnalysisOrigin ? { materialDeliverable: INTERNAL_ANALYSIS_MATERIAL_DELIVERABLE_TEXT } : {})
  }
}
