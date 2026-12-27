/**
 * 生成帖子工作记录 payload 的唯一组装处（从 postGenerationWorkflow 抽出，保持 500 行门禁）。
 * 只做形状拼装：不判断成败，不改交付内容；steps/post/rounds/review 都按步名与平台 redoSteps 写。
 */
import type { GroupTaskRun, GroupTaskStep, GroupTaskWorkflow } from '@platform/ai/agent/capabilities/groupTask'
import type { PostGenerationRequest } from '@platform/ai/agent/capabilities/postGeneration'

import type { PrepItemName } from '../contracts/postGenerationItems'
import { parseReviewOf } from '../contracts/postGenerationItems'
import { sourcePackOfSteps } from '../contracts/postSourcePack'
import { currentStepPayloadOf } from './postGenerationCurrentStep'
import type { PostGenerationJudgement } from './postGenerationJudgement'
import { materialSourceOf, type PostGenerationMaterial } from './postGenerationMaterial'
import { seedCandidatesPayloadOf } from './postGenerationSeeds'
import { materialSheetOf, outlineOf, receiptSnapshotOfStep, reviewRecordOf, stepNamedOf } from './postGenerationTraceFields'
import { finalReviewRedoCountOf } from './postGenerationReview'
import { postSnapshotOfRunStepsOf } from './postGenerationPostOf'
import { judgementPayloadOf } from './postGenerationRunFields'
import { textOfNamedOf } from './postGenerationNaming'

export function postGenerationRecordPayloadOf(input: Readonly<{
  current: GroupTaskRun
  extra?: Readonly<Record<string, unknown>>
  status?: 'running' | 'succeeded' | 'failed' | 'refused'
  material: PostGenerationMaterial
  request?: PostGenerationRequest
  judgement: PostGenerationJudgement
  materialNote: string
  workflow: Pick<GroupTaskWorkflow, 'members' | 'steps'>
  molin: string
  fieldsOf: (step: GroupTaskStep) => Readonly<Record<string, unknown>> | undefined
  prepOf: (run: GroupTaskRun) => Readonly<Record<PrepItemName, string | null>>
}>): Readonly<Record<string, unknown>> {
  const { current, extra = {}, status = 'running', material, request, judgement, materialNote, workflow, molin, fieldsOf, prepOf } = input
  const textOfNamed = textOfNamedOf
  const finalText = textOfNamed(current, '终审')
  const finalStep = stepNamedOf(current.steps, '终审')
  const finalRecord = finalText === '' ? undefined : reviewRecordOf('final', finalText)
  const actualFinalRound = finalStep === undefined ? undefined : finalReviewRedoCountOf(current) + 1
  const parsedReviewBase = parseReviewOf(finalText)
  const parsedReview = Object.keys(parsedReviewBase).length === 0
    ? {}
    : { ...parsedReviewBase, ...(actualFinalRound === undefined ? {} : { rounds: actualFinalRound }) }
  const sourcePack = sourcePackOfSteps(current.steps)
  return {
    kind: 'post-generation',
    /** 当前棒：平台 cursor 已给才有；running 写 {index,name}，终态/无 cursor 写 null 清旧值（S1 收尾）。 */
    currentStep: currentStepPayloadOf(current, status),
    news: {
      itemId: judgement.itemId !== '' ? judgement.itemId : material.itemId, // 匹配出来的那条也要落记录
      title: material.title,
      // 引用的原文逐字落库（零处理）；读者原话单独一个键，见下面的 reader。
      body: material.body,
      publishedAt: material.publishedAt,
      ...(material.url === undefined ? {} : { url: material.url }),
      source: materialSourceOf(material, request?.source),
      ...(materialNote === '' ? {} : { note: materialNote }) // 卡名当标题时如实标一句
    },
    // 一单一份的留痕键（用户 2026-12-14）：完整单号、群 id、每次交付的原文与结构化字段。
    requestKey: current.workKey,
    roomId: current.roomId, roomName: current.roomName,
    steps: current.steps.map((step) => {
      // 结构化字段：显式提交带来的优先；回落认步的按同一张表解析（取不到 null）。
      const fields = fieldsOf(step)
      return {
        at: step.at, actor: step.actor, name: step.name, data: step.data, ms: step.ms, index: step.index,
        ...(fields === undefined ? {} : { fields }),
        // 这一棒交过几次（改稿、退回重交都留着）：谁来交的、什么时候、哪一轮。
        ...(step.submissions === undefined ? {} : { submissions: step.submissions })
      }
    }),
    // 开工前 15 项：键全在、没交为 null；从写手交卡那一棒按行首项名解析。
    prep: prepOf(current),
    schema: 4, // 记录形状：老行没有这个键 → 详情画「字段未落」；新单 8 棒（§9.47.3）
    /** 体裁与写手：稳定 key（不存中文名），旧行的「快讯／深度／盘口」由读侧映射，不改写历史。 */
    plan: textOfNamed(current, '初判') === '' ? null : { form: 'opinion-comment', writer: molin, defaulted: false },
    materialSheet: materialSheetOf(textOfNamed(current, '素材单')),
    // §9.36.2 原文/素材包：只从「素材单」步的 fields.sourcePack 取；旧单没有这个键，回退旧路径、不回写。
    ...(sourcePack === undefined ? {} : { sourcePack }),
    outline: outlineOf(textOfNamed(current, '逻辑大纲')),
    reviews: {
      // 旧 11 棒记录兼容；新 8 棒只写 final（rounds 用平台按 redoSteps 算的实际第 N 轮）。
      ...(textOfNamed(current, '审卡与大纲') === '' ? {} : { card: reviewRecordOf('card', textOfNamed(current, '审卡与大纲')) }),
      ...(textOfNamed(current, '审正文') === '' ? {} : { draft: reviewRecordOf('draft', textOfNamed(current, '审正文')) }),
      ...(textOfNamed(current, '审标题') === '' ? {} : { title: reviewRecordOf('title', textOfNamed(current, '审标题')) }),
      ...(finalRecord === undefined ? {} : {
        final: {
          ...finalRecord,
          rounds: actualFinalRound ?? null
        }
      })
    },
    // 回执六项快照（契约 §4.2）：按步名从「正文」棒取 fields.回执；没有正文步 null，没交六键全 null。
    receipt: receiptSnapshotOfStep(stepNamedOf(current.steps, '正文')),
    /** 第 ⓪ 步取到的申猴判读：冻进记录，下游只读（拿不到就是 unavailable + 四值原因码，不编）。 */
    judgement: judgementPayloadOf(judgement),
    ...(Object.keys(parsedReview).length === 0 ? {} : { review: parsedReview }),
    members: workflow.members.map((member) => member.name),
    // 读者自己说的话：单独一个键（2026-12-14「分开存」），不并进 news。
    ...(request?.readerMessage === undefined ? {} : { reader: Object.freeze({ message: request.readerMessage }) }),
    // 候选池来源（S4）：主素材/补充素材/观点与各自 userRequest 原话；旧入口没有这个键。
    ...seedCandidatesPayloadOf(request?.seedCandidates),
    // 交接按**步骤顺序**写（同一个人出现多步），不按成员表顺序；写手那几步写真名，不写占位。
    handover: (workflow.steps ?? []).map((step) => step.actor.name).join(' → '),
    // 成品快照（契约 §4.3）：只从结构化字段来，老记录回落旧解析（详见 postGenerationPostOf）。
    post: postSnapshotOfRunStepsOf(current.steps),
    ok: current.ok,
    detail: current.detail,
    seconds: current.seconds,
    nudges: current.nudges,
    ...extra
  }
}
