/**
 * 「生成帖子」新线（2026-12-13）：另起一条走群任务运行时，不碰旧发帖链路。
 * 9 棒（§9.32）：初判 → 素材单 → 三候选 → 选观点 → 开工卡(14 项) → 大纲 → 正文 → 标题 → 终审（唯一一次审：只审对错）→ 收口推手机。
 * 写手五步固定同一只（墨鳞）；留痕挂巳蛇名下（zodiac-snake），steps 存每步原文。
 */
export { publishedReceiptOf, reviewVerdictOf } from './postGenerationReview'

/** 任务卡「交付要求」清单（不绑人）：唯一来源是同一份步骤表，只取 deliverable，不另写文案。 */
export function postGenerationDeliverableListOf(
  steps: readonly { deliverable?: string }[]
): readonly string[] {
  const out: string[] = []
  for (const step of steps) {
    const text = (step.deliverable ?? '').trim()
    if (text === '' || out.includes(text)) continue
    out.push(text)
  }
  return Object.freeze(out)
}

import type { DatabaseSync } from 'node:sqlite'

import { groupTaskRooms } from '@platform/ai/agent/capabilities/groupTask'
import {
  runGroupTask,
  type GroupTaskFinish,
  type GroupTaskLedger,
  type GroupTaskRun,
  type GroupTaskStep,
  type GroupTaskWorkflow
} from '@platform/ai/agent/capabilities/groupTask'
import type { PostGenerationRunner } from '@platform/ai/agent/capabilities/postGeneration'

import { postAgentIdByTitle, postAgentInfoOf } from '../agents/agentDirectory'
import { POST_WRITER_ID_BY_STYLE } from '../agents/writerStyles'
import { postWorkLogActorOf } from '../contracts/actorDeclaration'
import type { PostWorkLogAppendPort, PostWorkLogStorePort } from '../contracts/workLogPort'
import { goalOf, recentPublishedForPrompt, type RecentPublishedPromptPost } from './postGenerationGoal'
import { seedCandidatesPayloadOf } from './postGenerationSeeds'
import { FINAL_REVIEW_DELIVERABLE_TEXT, originSetupOf, postgenRulesHintOf } from './postGenerationOriginSteps'
import { appendRunRevisionOf, settleFinishPushOf, type TerminalDeferState } from './postGenerationPublishAtFinish'
import { appendPostOutcomeStreamLineOf, streamNewStepsOf } from './postGenerationStepStream'
import { PUBLISH_VERDICT_PATTERN, finalReadyOf, finalReviewRedoTargetOf, publishedReceiptOf, reviewVerdictOf } from './postGenerationReview'
import { channelMaterialOf, materialSourceOf, materialUsableOf, type PostGenerationMaterial } from './postGenerationMaterial'
import { refuseStaleOf } from './postGenerationStaleGate'
import { materialSheetOf, outlineOf, prepOfCardAndOutline, receiptSnapshotOfStep, reviewRecordOf, stepNamedOf } from './postGenerationTraceFields'
import { parsedDeliveryFieldsOf } from '../contracts/postGenerationDeliveryFields'
import { PREP_REQUIRED_NAMES } from '../contracts/postGenerationItems'
import { deliveryPayloadOf, judgementPayloadOf } from './postGenerationRunFields'
import { sourcePackOfSteps } from '../contracts/postSourcePack'
import { POSTGEN_HARD_LIMIT_SECONDS, giveUpReasonOf } from './postGenerationDeadline'
import {
  finalNotReadyFailureOf,
  noReasonFailureOf,
  prepMissingFailureOf,
  reviewFailureOf,
  reviewRejectFailureOf,
  undeliveredFailureOf
} from './postGenerationFailure'
import { markerStepOf } from './postGenerationStepMarkers'
import {
  initialVerdictOf,
  parseReviewOf,
  prepMissingOf,
  refusalReasonOf,
  type PrepItemName
} from '../contracts/postGenerationItems'
import { postSnapshotOfRunStepsOf } from './postGenerationPostOf'
import { deliveredTitleOf, draftBodyOfStep, postBodyMeetsMinOf, postTitleOf } from '../contracts/postGenerationPost'
import { clockLabelOf, memberNameOf, objectOfMaterial, readableFailureOf, sanitizeObject, stepAtOf, textAtOf, textOfNamedOf } from './postGenerationNaming'
import { appendRunVersion, refreshTerminalTokensOf } from './postGenerationRecordWrite'
import { readyAtFinishOf } from './postGenerationReadyAtFinish'
import { plainPhoneText, postGenerationNotificationOf } from './postGenerationNotifier'
import { finalAfterRunOf, finishOf } from './postGenerationFinish'
import { recordAfterRunOf } from './postGenerationAfterRun'
import { currentStepPayloadOf } from './postGenerationCurrentStep'
import { publishedConfirmedOf, publishedOutcomeOf, writingStartedOf } from './postGenerationPublished'
import { postgenWakeNextStepHookOf } from './postStepHandoff'

const SNAKE_ACTOR_KEY = 'zodiac-snake'
/** 群成员：巳蛇 + 苍鳞 + 固定写手墨鳞（2026-12-14：观点评论只由这一只写，青鳞金鳞这条流不出场）。 */
const MEMBER_AGENT_IDS = [
  'publish-material-canglin',
  POST_WRITER_ID_BY_STYLE.molin,
  SNAKE_ACTOR_KEY
] as const
const GOAL_MATERIAL_MAX = 600 // 开场素材摘录上限；超出标「[素材已截断]」
/** 交稿判据：正文≥200 字、候选/开工卡≥20 字；只是「有没有东西」的下限，不是内容评判。 */
const MIN_DRAFT_CHARS = 200
const MIN_TOPIC_CHARS = 20
type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
export function createPostGenerationRunner(input: Readonly<{
  workLog: PostWorkLogAppendPort & Partial<Pick<PostWorkLogStorePort, 'detail'>>
  dataDir: string
  log?: LogFn
  /** 用例注入：直接给素材与数据库，跳过开库。 */
  material?: PostGenerationMaterial
  database?: DatabaseSync
  /** 用例注入：群名第三段的时刻从这里取（默认系统时间）。 */
  now?: () => Date
  /** 用例注入：一棒预算与轮询间隔（缺省仍是生产值；不新增常量）。 */
  deadlineMs?: number
  /** 用例注入：整单业务时限（生产 600 秒，见 postGenerationDeadline；用例注入小值）。 */
  hardLimitSeconds?: number
  /** 用例注入：静默上限（多久没有新消息才判停）；生产 25 分钟（真机一单 12–18 分钟）。 */
  stallMs?: number
  pollMs?: number
  /** §9.27 开单取一次最近已发实样（生产注入发帖库只读；缺省空，不阻断）。 */
  recentPublished?: (limit: number) => readonly RecentPublishedPromptPost[]
  /** 推手机：走平台通知系统；没传就只写记录（不假装推过）。 */
  submitNotification?: (draft: import('./postGenerationNotifier').PostNotificationDraft) => Promise<unknown>
}>): PostGenerationRunner {
  return async (request) => {
    const started = Date.now()
    const rooms = groupTaskRooms()
    if (rooms === undefined) return { ok: false, detail: '生成帖子未接线（宿主房间客户端未注册）', seconds: 0 }
    const material = channelMaterialOf({
      ...(request === undefined ? {} : { request }),
      ...(input.material === undefined ? {} : { injected: input.material }),
      ...(input.database === undefined ? {} : { database: input.database }),
      dataDir: input.dataDir
    })
    // 时效闸（2026-12-14）：跟频道入口共用同一处判据；超时直接 refused、零建群。
    // 时钟走 `input.now`（用例注入的那个）：时效判据与建群名上的时刻必须用同一个「现在」。
    const staleDetail = refuseStaleOf({ material, workLog: input.workLog, actorKey: SNAKE_ACTOR_KEY, titleKey: (postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction')) ?? postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0])!, nowMs: (input.now ?? (() => new Date()))().getTime(), ...(input.log === undefined ? {} : { log: input.log }) })
    if (staleDetail !== undefined) return { ok: true, detail: staleDetail, seconds: 0 }
    const materialNote = request?.materialNote?.trim() ?? '' // 来源说明（卡名当标题等）：只进记录与开场
    // 门槛只剩一条：正文与链接都没有才是真没料（2026-12-14：不引用申猴、只给一条 X 帖也得能跑）。
    if (!materialUsableOf(material)) {
      return { ok: false, detail: '没有可用的素材（正文与链接都空，不编素材，请给一条正文或一个链接）', seconds: 0 }
    }
    const names = MEMBER_AGENT_IDS.map(memberNameOf)
    if (names.some((name) => name === undefined)) {
      input.log?.('warn', 'post-generation-member-unmapped', { agentIds: [...MEMBER_AGENT_IDS] })
      return { ok: false, detail: '发帖成员有角色不在名册里，未建群', seconds: Math.round((Date.now() - started) / 1000) }
    }
    const [canglin, molin, snake] = names as [string, string, string]
    /** §9.35 成品步保护：正文/标题已有有效成品后，只接受新的有效成品覆盖（结构判据，不判内容）。 */
    const validBodyStepOf = (step: Readonly<{ data: string; fields?: Readonly<Record<string, unknown>> }>): boolean =>
      postBodyMeetsMinOf(draftBodyOfStep(step))
    const validTitleStepOf = (step: Readonly<{ data: string; fields?: Readonly<Record<string, unknown>> }>): boolean => {
      const field = typeof step.fields?.title === 'string' ? postTitleOf(step.fields.title) : undefined
      return field !== undefined || deliveredTitleOf(step.data) !== undefined
    }
    /** 第 ⓪ 步：取申猴已落库的判读；观点主内容走固定来源说明，不调 readJudgementOf。 */
    const origin = originSetupOf(request, input.dataDir, material)
    const { originPool, gatedOrigin, judgement, initialDeliverable, topicDeliverable, prepDeliverable } = origin
    if (!origin.isViewOrigin && judgement.state !== 'available') input.log?.('warn', 'post-generation-judgement-missing', { itemId: judgement.itemId, message: judgement.message })
    const nowDate = input.now ?? (() => new Date())
    const hardLimitSeconds = input.hardLimitSeconds ?? POSTGEN_HARD_LIMIT_SECONDS

    /** 步骤表（2026-12-13 用户定）：同一人可以出现多步——巳蛇在初判 / 选观点 / 审稿出现四次。 */
    // 成员带**稳定 agentId**：建群校验按 id 判，改名（墨鳞 · 深度 → 观点评论）不再判「不在宿主里」。
    const stepActor = (name: string) => ({ id: postAgentIdByTitle(name) ?? '', name })
    /** 写手五步固定同一只（用户 2026-12-14：观点评论专门给一个人写，不再按版面选人）。 */
    const writerSlot = stepActor(molin)
    /** §9.32 写手风格规则前移到生成前：每棒都提醒先看什么能写、什么不能写并自查。 */
    const writerSelfCheck = '；**按本条交接所附常驻核心的「生成前先看：什么能写、什么不能写」逐条自查**（风格/AI 味/模板腔/对仗/改稿腔/固定感叹/金句结尾/假想读者/粗话/表情/口头禅/情绪都在写前守；终审只审对错）'
    const recentPosts = recentPublishedForPrompt(input.recentPublished, input.log)
    /** 任务卡本体（暂不含「交付要求」那一项，见下面 workflow 的组装）。 */
    const card: GroupTaskWorkflow = {
      workKeyPrefix: 'postgen',
        name: `巳蛇 · 生成帖子 · ${sanitizeObject(material.title)} ${clockLabelOf(nowDate())}`,
      // R3a：建群时平台一次拉齐 9 棒流程成员；小道童不参与 9 棒，只在平台升级/收口时临时拉入。
      members: [stepActor(snake), stepActor(canglin), stepActor(molin)],
      // 认步先认交付首行标记（路由，不是内容审查）；认不到回落 actor 顺序。
      markerStepOf,
      canReplaceStepOf: ({ spec, previous, next }) => {
        const stepName = (spec.deliverable.split('：')[0] ?? '').trim()
        if (stepName === '正文' && validBodyStepOf(previous) && !validBodyStepOf(next)) return false
        if (stepName === '标题' && validTitleStepOf(previous) && !validTitleStepOf(next)) return false
        return true
      },
      steps: [
        // 第 ⓪ 步（2026-12-13 用户纠正：先初判，再收集素材——否则苍鳞不知道该取什么）。
        { actor: stepActor(snake), deliverable: initialDeliverable + postgenRulesHintOf(0), minChars: 6 },
        { actor: stepActor(canglin), deliverable: '素材单：照初判点的那几方面按《梳理素材》取数——事实句／原文引句／读数明细／来源与链接／发布时间／传导／失效条件；缺的写「缺：哪项＋为什么」，上网找的带链接与抓取时刻；`fields` 除 materialSheet 七项外必须带 `sourcePack`（v1：items[] 每项 ref/kind/title/url/publishedAt/fetchedAt/expiresAt/status/reason/content/data；同一 ref 只取一次、不重试；ok 的 content 原文全文不截断；取不到/超时/过期写 status 与固定 reason）' + postgenRulesHintOf(1), minChars: 40 },
        { actor: writerSlot, deliverable: topicDeliverable + writerSelfCheck + postgenRulesHintOf(2), minChars: 30 },
        { actor: stepActor(snake), deliverable: '选观点：选第 N 条 + 一句为什么（只选，不写开工卡）' + postgenRulesHintOf(3), minChars: 4 },
        // 开工卡卡面 14 项由本单写手写；§9.32 起开工卡/大纲不单独审，写手按生成前规则自查后交。
        {
          actor: writerSlot,
          deliverable: prepDeliverable + writerSelfCheck + postgenRulesHintOf(4),
          minChars: 60
        },
        { actor: writerSlot, deliverable: '逻辑大纲：**按本条交接所附本棒规则（含 `plain-speech` 说人话规则）执行**；六段各一句（① 判断 ② 数据 ③ 换算 ④ 行动 ⑤ 成本与门槛 ⑥ 情绪落点）；**第 ⑥ 段写清「站在谁的位置说＋第一句」**——来不及了型＝第一句是死线或动作，看穿了型＝第一句是反差或事实' + writerSelfCheck + postgenRulesHintOf(5), minChars: 30 },
        { actor: writerSlot, deliverable: '正文：**按本条交接所附本棒规则（含 `plain-speech` 说人话规则）执行**；照开工卡与大纲写正文（用【正文】包住，不含标题、不留占位标题行）' + writerSelfCheck + postgenRulesHintOf(6), minChars: MIN_DRAFT_CHARS },
        { actor: writerSlot, deliverable: '标题：**按本条交接所附本棒规则（含 `plain-speech` 说人话规则）执行**；先交 3 个候选（每个单独一行，标「候选1／候选2／候选3」，每条 ≤20 字、写清谁 + 做了什么 + 代价/冲突、给方向不把结论说死、不许问句口号；不强制情绪词/感叹）；再自选一条当本次标题，写清选了哪条、为什么；最后**另起一行写 `【标题】<最终那句>`**——这一行就是本次标题的唯一来源（必须是成品标题，不是交接/计划话、不是正文首句）' + writerSelfCheck + postgenRulesHintOf(7), minChars: 30 },
        { actor: stepActor(snake), deliverable: FINAL_REVIEW_DELIVERABLE_TEXT + postgenRulesHintOf(8), minChars: 4 }
      ],
      wakeNextStep: postgenWakeNextStepHookOf({ material, judgement, originPool, recentPosts, now: nowDate, ...(request?.readerMessage === undefined ? {} : { readerMessage: request.readerMessage }), ...(request?.seedCandidates === undefined ? {} : { seedCandidates: request.seedCandidates }) }),
      // 卡名当标题时开场词先说一句（不改写标题）；没有说明就只给开场词。
      goal: [materialNote === '' ? '' : `素材说明：${materialNote}`, goalOf(material, { canglin, snake, writer: molin }, judgement, request?.readerMessage, nowDate().toISOString(), request?.seedCandidates, originPool, recentPosts)].filter((line) => line !== '').join('\n'),
      // 一步 3 分钟；推送由本文件跑完后自己发（运行时不再认识推送）。
      deadlineMs: input.deadlineMs ?? 180_000,
      stallMs: input.stallMs ?? 25 * 60_000, // 静默上限（2026-12-14 真机：稿写完了却被 10 分钟判超时）,
      // 判「停」看的是多久没有新消息（运行时判）；用例注入小值，生产用运行时默认 10 分钟。
    }
    /**
     * 任务卡四样之一：**交付要求不绑人**（用户 2026-12-15 定「四样」）。
     * 由同一份步骤表派生（只取交付要求、去掉 actor），不另写一份文案——两处各写必然漂。
     * 步骤表仍保留：棒次顺序靠它，运行时的推步逻辑一行不动。
     */
    const workflow: GroupTaskWorkflow = { ...card, deliverables: postGenerationDeliverableListOf(card.steps ?? []) }
    const titleKey = postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction')) ?? postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0]!
    // 认步与字段取值一律按步名（见 postGenerationNaming）。
    const stepAt = stepAtOf
    const textAt = textAtOf
    const textOfNamed = textOfNamedOf
    /** 本单写手（真名）：固定一只，不再按版面选。 */
    const writerOf = (_run: GroupTaskRun): string => molin
    /** 这一步的结构化字段：显式提交带来的优先；回落按同一张表解析，取不到就是 undefined。 */
    const fieldsOf = (step: GroupTaskStep): Readonly<Record<string, unknown>> | undefined =>
      step.fields ?? parsedDeliveryFieldsOf(step.name, step.data)
    /** 开工卡 15 项（卡面 14 项＋单独一棒的大纲）：按行首项名收；键全在、没交为 null（不拿正文反推）。 */
    let outlineCardIgnoredLogged = false
    const prepOf = (run: GroupTaskRun): Readonly<Record<PrepItemName, string | null>> => {
      // 卡里的「逻辑大纲」一律不认（2026-12-14 Chief）：大纲只取大纲那一步，卡里那句常是「见第 5 步」占位。
      const { prep, cardOutlineIgnored } = prepOfCardAndOutline(textOfNamed(run, '开工卡'), textOfNamed(run, '逻辑大纲'))
      if (cardOutlineIgnored !== null && !outlineCardIgnoredLogged) {
        outlineCardIgnoredLogged = true
        input.log?.('warn', 'prep-outline-from-card-ignored', { value: cardOutlineIgnored.slice(0, 120) })
      }
      return prep
    }
    /** 关键项（除心情）缺了哪些：缺就不许进写手那一步。 */
    const missingPrepOf = (run: GroupTaskRun): readonly string[] => prepMissingOf(prepOf(run))
    const ledger: GroupTaskLedger = {
      actorKeyOf: () => SNAKE_ACTOR_KEY,
      /** 第 ① 步判「不能出」＝驳回：立刻收口，不走第 ② 步（用户 2026-12-13）。 */
      settledEarly: (run) => !gatedOrigin && initialVerdictOf(textAt(run, 0)) === 'refused',
      objectOf: () => objectOfMaterial(material),
      stepsOf: (run) => run.steps,
      /** 终态判据归业务：开工卡齐、大纲审过、正文审过、标题审过，缺一件都不算成；按步骤序号算。 */
      finalOf: (run) => {
        // §9.23 已发布（回执/发布结局/发帖库）直接成功，不因 steps 被清空/无成稿判 failed，也不推失败通知。
        if (publishedOutcomeOf(run)) {
          const receipt = publishedReceiptOf(run.steps)
          if (receipt === undefined) return { status: 'succeeded' as const, summary: '已完成 · 已发布（按发布结果收口）' }
          const at = new Date(receipt.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
          return { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒 · 稿在 ${at} 发出（回执：${receipt.line}）` }
        }
        // 建群/点名就没成：不许按「某步没交」判，只说真实原因（宿主原话去掉内部码）。
        if (run.steps.length === 0) {
          const reason = readableFailureOf(run.detail)
          return { status: 'failed' as const, summary: reason === '' ? '未开跑就失败（原因未记录）' : reason }
        }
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
        if (textAt(run, 5).length < MIN_TOPIC_CHARS) {
          return { status: 'failed' as const, summary: undeliveredFailureOf('逻辑大纲', writer) }
        }
        if (textAt(run, 6).length < MIN_DRAFT_CHARS) {
          return { status: 'failed' as const, summary: undeliveredFailureOf('正文', writer) }
        }
        if (deliveredTitleOf(textAt(run, 7)) === undefined) {
          return { status: 'failed' as const, summary: undeliveredFailureOf('标题', writer) }
        }
        const finalVerdict = reviewVerdictOf(textAt(run, 8))
        if (!finalVerdict.final) {
          return { status: 'failed' as const, summary: reviewFailureOf('终审', finalVerdict.reason, run.redos + 1, snake) }
        }
        if (!PUBLISH_VERDICT_PATTERN.test(finalVerdict.reason)) {
          return { status: 'succeeded' as const, summary: `终审判不发（${finalVerdict.reason}），没有推稿` }
        }
        if (!finalReadyOf(run)) {
          return { status: 'failed' as const, summary: finalNotReadyFailureOf(snake) }
        }
        const runtimeReason = readableFailureOf(run.detail)
        return run.ok
          ? { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒（正文与标题都过了终审）` }
          : { status: 'failed' as const, summary: runtimeReason === '' ? noReasonFailureOf(writer) : runtimeReason }
      },
      /** 业务唯一收口出口：判据由业务给（见 postGenerationDelivery），运行时拿到就停轮询、写终态、推一次。 */
      finish: (run) => {
        const settled = finishOf({ run, final: ledger.finalOf(run), settled: ledger.settled?.(run), hasReceipt: publishedConfirmedOf(run), material })
        // 收口那一刻的结论要留住（2026-12-14 真机：上报 succeeded 后又被重算的自动判据写成 failed）。
        if (settled !== undefined) settledFinish = settled
        return settled
      },
      /** 结算判据（9 棒）：正文、标题都出来后唯一一次终审；不过按问题退回 6/7，最多一轮。 */
      settled: (run) => {
        if (publishedConfirmedOf(run)) return { settled: true }
        if (run.seconds >= hardLimitSeconds) { // 兜底上限：唯一按总时长认输的地方（不是 10 分钟判死）
          return { settled: false, giveUp: true, reason: giveUpReasonOf({ run, writer: writerOf(run), canglin, snake, limitSeconds: hardLimitSeconds }) }
        }
        const writer = writerOf(run)
        const initial = textAt(run, 0)
        if (initial.length === 0) return { settled: false, reason: gatedOrigin ? `${snake} 还没交接初判` : `${snake} 还没判能不能出帖` }
        if (!gatedOrigin && initialVerdictOf(initial) === 'unknown') return { settled: false, reason: `${snake} 还没写清「能 / 不能」` }
        if (!gatedOrigin && initialVerdictOf(initial) === 'refused') return { settled: true }
        if (textAt(run, 2).length < MIN_TOPIC_CHARS) return { settled: false, reason: `${writer} 还没交三个候选` }
        if (textAt(run, 3).length < 4) return { settled: false, reason: `${snake} 还没选观点` }
        if (textAt(run, 4).length < MIN_TOPIC_CHARS) return { settled: false, reason: `${writer} 还没交开工卡` }
        const missing = missingPrepOf(run)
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
        if (textAt(run, 5).length < MIN_TOPIC_CHARS) return { settled: false, reason: `${writer} 还没交逻辑大纲` }
        if (textAt(run, 6).length < MIN_DRAFT_CHARS) return { settled: false, reason: `${writer} 还没交正文` }
        if (deliveredTitleOf(textAt(run, 7)) === undefined) return { settled: false, reason: `${writer} 还没交标题` }
        const finalReview = stepAt(run, 8)
        if (finalReview === undefined) return { settled: false, reason: `${snake} 还没终审` }
        const finalVerdict = reviewVerdictOf(finalReview.data)
        if (!finalVerdict.final) {
          if (run.redos === 0) return { settled: false, reason: finalVerdict.reason, redo: finalReviewRedoTargetOf(finalReview.data) }
          return /打回/u.test(finalVerdict.reason)
            ? { settled: false, giveUp: true, reason: reviewRejectFailureOf('终审', run.redos + 1, snake) }
            : { settled: false, reason: `终审改了一轮仍不过：${finalVerdict.reason}` }
        }
        if (!PUBLISH_VERDICT_PATTERN.test(finalVerdict.reason)) return { settled: true }
        const bodyStep = stepAt(run, 6)
        const titleStep = stepAt(run, 7)
        for (const earlier of [bodyStep, titleStep]) {
          if (earlier !== undefined && Date.parse(finalReview.at) < Date.parse(earlier.at)) {
            return { settled: false, reason: `${snake} 还没终审` }
          }
        }
        if (!finalReadyOf(run)) return { settled: false, reason: `${writer} 还没交标题` }
        return { settled: true }
      }
    }
    let lastRevision = 0
    const payloadOf = (
      current: GroupTaskRun,
      extra: Readonly<Record<string, unknown>> = {},
      status: 'running' | 'succeeded' | 'failed' | 'refused' = 'running'
    ): Readonly<Record<string, unknown>> => ({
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
      schema: 3, // 记录形状：老行没有这个键 → 详情画「字段未落」；新单 9 棒
      /** 体裁与写手：稳定 key（不存中文名），旧行的「快讯／深度／盘口」由读侧映射，不改写历史。 */
      plan: textOfNamed(current, '初判') === '' ? null : { form: 'opinion-comment', writer: molin, defaulted: false },
      materialSheet: materialSheetOf(textOfNamed(current, '素材单')),
      // §9.36.2 原文/素材包：只从「素材单」步的 fields.sourcePack 取；旧单没有这个键，回退旧路径、不回写。
      ...(() => {
        const sourcePack = sourcePackOfSteps(current.steps)
        return sourcePack === undefined ? {} : { sourcePack }
      })(),
      outline: outlineOf(textOfNamed(current, '逻辑大纲')),
      reviews: {
        // 旧 11 棒记录兼容；新 9 棒只写 final。
        ...(textOfNamed(current, '审卡与大纲') === '' ? {} : { card: reviewRecordOf('card', textOfNamed(current, '审卡与大纲')) }),
        ...(textOfNamed(current, '审正文') === '' ? {} : { draft: reviewRecordOf('draft', textOfNamed(current, '审正文')) }),
        ...(textOfNamed(current, '审标题') === '' ? {} : { title: reviewRecordOf('title', textOfNamed(current, '审标题')) }),
        ...(textOfNamed(current, '终审') === '' ? {} : { final: reviewRecordOf('final', textOfNamed(current, '终审')) })
      },
      // 回执六项快照（契约 §4.2）：按步名从「正文」棒取 fields.回执；没有正文步 null，没交六键全 null。
      receipt: receiptSnapshotOfStep(stepNamedOf(current.steps, '正文')),
      /** 第 ⓪ 步取到的申猴判读：冻进记录，下游只读（拿不到就是 unavailable + 四值原因码，不编）。 */
      judgement: judgementPayloadOf(judgement),
      ...((parsedReview) => (Object.keys(parsedReview).length === 0 ? {} : { review: parsedReview }))(parseReviewOf(stepAt(current, 8)?.data ?? '')),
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
    })
    /**
     * 逐版落记录。**写这一刻**读库里最新一版为底合并（不是内存 run 快照重拼）：
     * 同一份 work_key 还有改版／监看／投递几个写者，冲掉别人的键会让改版发不回频道（2026-12-15 真机）。
     */
    const append = (current: GroupTaskRun, revision: number, status: 'running' | 'succeeded' | 'failed' | 'refused', object: string, extra: Readonly<Record<string, unknown>> = {}, summary?: string, postAuthority?: 'ready'): void => {
      const written = appendRunVersion({
        workLog: input.workLog,
        run: current,
        revision,
        status,
        object,
        newsItemId: material.itemId,
        actorKey: SNAKE_ACTOR_KEY,
        titleKey,
        // 收口时被发布兜底改判 failed：payload 的 ok/detail 也跟着改判，不留下 succeeded 的旧结论。
        payload: payloadOf(current, status === 'failed' && current.ok && summary !== undefined ? { ...extra, ok: false, detail: summary } : extra, status),
        ...(postAuthority === undefined ? {} : { postAuthority }),
        ...(input.log === undefined ? {} : { log: input.log })
      })
      lastRevision = written ?? revision
    }

    let pushState: Readonly<Record<string, unknown>> | undefined // 收口那次推送的结果；早退时 undefined
    let settledFinish: GroupTaskFinish | undefined // 收口那一刻的结论（事后自动判据不许覆盖它）
    const terminalState: TerminalDeferState = { pushCalled: false }
    const run: GroupTaskRun = await runGroupTask({
      workflow,
      ledger,
      deps: {
        rooms,
        // 单号在写第一条记录之前交给调用方（频道那条路拿它建票据 → 进度可查）。
        ...(request?.onStart === undefined ? {} : { onWorkKey: request.onStart }),
        // 兜底监看状态与终态版：complete 的终态版先暂存，由 recordAfterRunOf 在发布兜底后写唯一终态版。
        record: (current, revision) => { streamNewStepsOf(current); appendRunRevisionOf({ state: terminalState, current, revision, append }) },
        refreshTokens: (current) => { refreshTerminalTokensOf({ workLog: input.workLog, run: current, ...(input.log === undefined ? {} : { log: input.log }) }) },
        // 逐行落日志：查「三只为什么都只说一句」只认这些行。
        log: (event, fields) => input.log?.('info', event, fields),
        // 唯一推送出口：finish 时按业务给的标题/正文推一次；失败只留痕，不改写业务结论。
        push: async ({ finish, run: finished }) => {
          terminalState.pushCalled = true
          const settled = await settleFinishPushOf({ finish, run: finished, material, ...(input.submitNotification === undefined ? {} : { push: input.submitNotification }), ...(input.log === undefined ? {} : { log: input.log }) })
          if (settled.finish !== finish) settledFinish = settled.finish
          pushState = settled.pushState
        },
        ...(input.pollMs === undefined ? {} : { pollMs: input.pollMs })
      }
    })
    // 终态以收口那一刻的结论为准（early-exit 才回落自动判据），理由见 postGenerationFinish。
    const final = finalAfterRunOf({ settled: settledFinish, auto: ledger.finalOf(run) })
    /** §9.34：终审过、有效成品且尚未发布 → 成稿（ready），不自动发；候选同一步标 used。 */
    const settledReady = await readyAtFinishOf({ run, final, snake, material, ...(input.submitNotification === undefined ? {} : { push: input.submitNotification }), workLog: input.workLog, ...(input.log === undefined ? {} : { log: input.log }) })
    const readyNow = settledReady.readyNow
    const readyFinal = settledReady.final
    // 驳回那句 + 送达状态那一版（推送已在收口时发过，这里只记账）；细节见 postGenerationAfterRun。
    const recordedFinal = await recordAfterRunOf({
      run,
      final: readyFinal,
      pushState,
      postReady: readyNow && readyFinal.status === 'succeeded',
      ...(terminalState.deferredTerminal === undefined ? {} : { terminal: terminalState.deferredTerminal }),
      material,
      refusalText: `不写：${refusalReasonOf(textAt(run, 0))}`,
      append,
      objectOf: (current) => ledger.objectOf(current),
      lastRevision,
      ...(input.submitNotification === undefined ? {} : { pushNotification: input.submitNotification }),
      postMessage: async (message) => await rooms.postMessage(message),
      ...(input.log === undefined ? {} : { log: input.log }),
      ...(settledReady.readyPush === undefined ? {} : { readyPush: settledReady.readyPush })
    })
    appendPostOutcomeStreamLineOf({
      title: postSnapshotOfRunStepsOf(run.steps).title || material.title,
      status: recordedFinal.status,
      ready: readyNow && readyFinal.status === 'succeeded'
    })
    // 驳回也是合格决定：不算失败（ok=true），detail 给业务那句；真失败才 ok=false。
    input.log?.('info', 'post-generation-finished', { ok: recordedFinal.status !== 'failed', status: recordedFinal.status, roomName: run.roomName, seconds: run.seconds })
    return {
      ok: recordedFinal.status !== 'failed',
      detail: recordedFinal.status === 'succeeded'
        ? (readyNow && readyFinal.status === 'succeeded' ? '成稿（待发送）' : run.detail)
        : recordedFinal.summary,
      seconds: run.seconds
    }
  }
}
