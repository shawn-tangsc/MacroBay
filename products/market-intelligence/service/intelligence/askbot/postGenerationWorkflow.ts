/**
 * 「生成帖子」这条新线（2026-12-13，用户拍板）：**不碰巳蛇现有发帖链路**，另起一条走群任务运行时。
 *
 * 11 步（用户定稿；先初判再收素材，正文与标题分两次审）：
 * 0 巳蛇初判（能／不能 + 要看哪些方面 + 版面）/ 1 苍鳞素材单 / 2 本单写手 3 候选 / 3 巳蛇选 1 /
 * 4 本单写手开工卡 11 项 / 5 本单写手大纲六段 / 6 巳蛇审卡与大纲 / 7 本单写手正文 / 8 巳蛇审正文 /
 * 9 本单写手标题 / 10 巳蛇审标题 / 收口推手机。
 * 写手五步固定同一只（2026-12-14）：观点评论由墨鳞写，全程不换人；记录与公告都写真名。
 * 留痕（巳蛇名下）：actorKey zodiac-snake；steps 每步原文；final 成 / 驳回 / 卡在谁。
 */
export { publishedReceiptOf, reviewVerdictOf } from './postGenerationReview'

/**
 * 任务卡「交付要求」清单：**不绑人**（用户 2026-12-15 定四样：成员名单 / 任务说明 / 交付要求 / 群名）。
 *
 * 唯一来源是同一份步骤表——只取 `deliverable`，不带 actor、不带步序。
 * 另写一份文案必然与步骤表漂，所以这里只做投影。
 */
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

import { groupTaskRooms } from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRooms'
import {
  runGroupTask,
  type GroupTaskFinish,
  type GroupTaskLedger,
  type GroupTaskRun,
  type GroupTaskStep,
  type GroupTaskWorkflow
} from '@platform/desktop/main/bypassEmbed/bypassEmbedGroupTaskRuntime'
import type { PostGenerationRunner } from '@platform/desktop/main/bypassEmbed/bypassEmbedPostGenerationRunner'

import { WRITER_ID_BY_STYLE, allAgentRoles } from '../../../contracts/agentRoles'
import { workLogActorOf } from '../../../contracts/workLogActors'
import type { WorkLogStore } from '../store/workLogStore'
import { goalOf } from './postGenerationGoal'
import { readJudgementOf } from './postGenerationJudgement'
import { PUBLISH_VERDICT_PATTERN, draftReadyOf, publishedReceiptOf, reviewVerdictOf } from './postGenerationReview'
import { channelMaterialOf, materialSourceOf, materialUsableOf, type PostGenerationMaterial } from './postGenerationMaterial'
import { refuseStaleOf } from './postGenerationStaleGate'
import { materialSheetOf, outlineOf, prepOfCardAndOutline, receiptSnapshotOfStep, reviewRecordOf, stepNamedOf } from './postGenerationTraceFields'
import { parsedDeliveryFieldsOf } from '../../../contracts/postGenerationDeliveryFields'
import { deliveryPayloadOf, judgementPayloadOf } from './postGenerationRunFields'
import { POSTGEN_HARD_LIMIT_SECONDS, giveUpReasonOf } from './postGenerationDeadline'
import {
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
  recheckVerdictOf,
  refusalReasonOf,
  type PrepItemName
} from '../../../contracts/postGenerationItems'
import { postSnapshotOfRunStepsOf } from './postGenerationPostOf'
import { plainPhoneText, postGenerationNotificationOf } from './postGenerationNotifier'
import { CHIEF_NAME } from '@platform/desktop/main/bypassEmbed/bypassEmbedDsBotNames'
import { pushFinishOnce } from './postGenerationDelivery'
import { finalAfterRunOf, finishOf } from './postGenerationFinish'
import { recordAfterRunOf } from './postGenerationAfterRun'

const SNAKE_ACTOR_KEY = 'zodiac-snake'
/** 群成员：巳蛇 + 苍鳞 + 固定写手墨鳞（2026-12-14：观点评论只由这一只写，青鳞金鳞这条流不出场）。 */
const MEMBER_AGENT_IDS = [
  'publish-material-canglin',
  WRITER_ID_BY_STYLE.molin,
  SNAKE_ACTOR_KEY
] as const
/** 群名第三段（对象）上限：约 20 汉字以内，长了压对象。 */
const NAME_OBJECT_MAX = 24
/** 开场素材摘录上限：群消息不能把整篇正文都灌进去，超出标「[素材已截断]」。 */
const GOAL_MATERIAL_MAX = 600
/** 交稿判据：正文≥200 字、候选/开工卡≥20 字；只是「有没有东西」的下限，不是内容评判。 */
const MIN_DRAFT_CHARS = 200
const MIN_TOPIC_CHARS = 20

type LogFn = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void

const memberNameOf = (agentId: string): string | undefined =>
  allAgentRoles.find((role) => role.agentId === agentId)?.title

/** 群名里不许出现内部标识，也不许因为标题自带「·」把三段撑成四段。 */
const sanitizeObject = (title: string): string => {
  const cleaned = title.replace(/[·\n\r]/g, ' ').replace(/\s+/g, ' ').trim()
  const clipped = cleaned.length > NAME_OBJECT_MAX ? `${cleaned.slice(0, NAME_OBJECT_MAX)}…` : cleaned
  return clipped === '' ? '未指定对象' : clipped
}

const objectOfMaterial = (material: PostGenerationMaterial): string => `关于〈${material.title}〉的帖子`

/** 群名末尾的时刻：本地 HH:MM:SS（带秒：同一分钟内连点两次也不撞名）。 */
const clockLabelOf = (at: Date): string => at.toTimeString().slice(0, 8)

/** 失败原话：去掉宿主内部码，只留人看得懂那句（不许把建群失败改写成「卡在第 1 棒」）。 */
const readableFailureOf = (detail: string): string => detail
  .replace(/create-room-refused:\s*/gu, '')
  .replace(/\bbot\/refused\b/gu, '')
  .replace(/\s{2,}/gu, ' ')
  .replace(/^\s*·\s*/u, '')
  .trim()

export function createPostGenerationRunner(input: Readonly<{
  workLog: Pick<WorkLogStore, 'appendWorkLog'>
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
  readyGraceSeconds?: number
  /** 推手机：走平台通知系统；没传就只写记录（不假装推过）。 */
  submitNotification?: (request: import('@platform/notifications/contracts/notificationSubmitContracts').NotificationSubmitRequest) => Promise<unknown>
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
    const staleDetail = refuseStaleOf({ material, workLog: input.workLog, actorKey: SNAKE_ACTOR_KEY, titleKey: (workLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction')) ?? workLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0])!, ...(input.log === undefined ? {} : { log: input.log }) })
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
    /** 第 ⓪ 步：取申猴已落库的判读（带 id 按 id；没 id 写清没查到）。拿不到不编、不阻塞。 */
    const judgement = readJudgementOf(input.dataDir, material)
    if (judgement.state !== 'available') input.log?.('warn', 'post-generation-judgement-missing', { itemId: judgement.itemId, message: judgement.message })
    const nowDate = input.now ?? (() => new Date())
    const hardLimitSeconds = input.hardLimitSeconds ?? POSTGEN_HARD_LIMIT_SECONDS
    const readyGrace = input.readyGraceSeconds ?? 180 // 稿齐后再等审标题这么久，没回就按成品收口

    /** 步骤表（2026-12-13 用户定）：同一人可以出现多步——巳蛇在初判 / 选观点 / 审稿出现四次。 */
    // 成员带**稳定 agentId**：建群校验按 id 判，改名（墨鳞 · 深度 → 观点评论）不再判「不在宿主里」。
    const actorIdByName = new Map(allAgentRoles.map((role) => [role.title, role.agentId]))
    const stepActor = (name: string) => ({ id: actorIdByName.get(name) ?? '', name })
    /** 写手五步固定同一只（用户 2026-12-14：观点评论专门给一个人写，不再按版面选人）。 */
    const writerSlot = stepActor(molin)
    /** 任务卡本体（暂不含「交付要求」那一项，见下面 workflow 的组装）。 */
    const card: GroupTaskWorkflow = {
      workKeyPrefix: 'postgen',
        name: `巳蛇 · 生成帖子 · ${sanitizeObject(material.title)} ${clockLabelOf(nowDate())}`,
      // 建群只拉两只（用户 2026-12-14）：小道童一卦 + 巳蛇；苍鳞与写手由巳蛇初判后通知小道童一卦加进来。
      members: [stepActor(CHIEF_NAME), stepActor(snake)],
      lateJoiners: [canglin, molin],
      // 认步先认交付首行标记（路由，不是内容审查）；认不到回落 actor 顺序。
      markerStepOf,
      steps: [
        // 第 ⓪ 步（2026-12-13 用户纠正：先初判，再收集素材——否则苍鳞不知道该取什么）。
        { actor: stepActor(snake), deliverable: '初判：先算事件时间距今多久（> 72 小时直接回「不能：事件已过时效（<事件日期> 距今 <N> 天）」；政策／财报类放宽到 7 天；算不出就写「算不出时效」并照常判）；再判能不能出帖——能 / 不能 + 一句为什么（依据申猴判读，不自己猜）；能就写清这篇要让读者带走什么：判断是什么、落到读者要不要动钱（要不要加／减／等、动哪一头），不能就写「不写：<原因>」', minChars: 6 },
        // 第 ① 步：照初判的指向取素材，下游都从它取。
        { actor: stepActor(canglin), deliverable: '素材单：照初判点的那几方面按《梳理素材》取数——事实句／原文引句／读数明细／来源与链接／发布时间／传导／失效条件；缺的写「缺：哪项＋为什么」，上网找的带链接与抓取时刻', minChars: 40 },
        { actor: writerSlot, deliverable: '三候选：基于申猴判读出 3 个观点，每条写「观点一句 + 为什么成立」', minChars: 30 },
        { actor: stepActor(snake), deliverable: '选观点：选第 N 条 + 一句为什么（只选，不写开工卡）', minChars: 4 },
        // 开工卡 11 项由本单写手写（逻辑大纲也归它，巳蛇只审、不代笔）；项名与详情那 12 行逐字一致。
        {
          actor: writerSlot,
          deliverable: '开工卡：11 项（传导 / 关键读数 / 什么情况下会变 优先取申猴判读），素材 / 问题 / 受众与标的 / 传导 / 关键读数 / 论证 / 简报 / 钱怎么办 / 身份 / 心情 / 版面；每项一句结论，拿不到写「读不到：<原因>」，不许写待定',
          minChars: 60
        },
        { actor: writerSlot, deliverable: '逻辑大纲：六段各一句（① 判断 ② 数据 ③ 换算 ④ 行动 ⑤ 成本与门槛 ⑥ 情绪落点）', minChars: 30 },
        { actor: stepActor(snake), deliverable: '审卡与大纲：逐项判有没有结论、逐段判合不合格；过 / 不过：改第几项或第几步 + 为什么（只审，不代笔）', minChars: 6 },
        { actor: writerSlot, deliverable: '正文：照审过的开工卡与大纲写正文（用【正文】包住，不含标题、不留占位标题行）', minChars: MIN_DRAFT_CHARS },
        { actor: stepActor(snake), deliverable: '审正文：发 / 不发 + 理由 + 改稿轮次；不过只点「改第几处」（只审，不代笔）', minChars: 4 },
        // 标题单独一步、看着已通过的正文起（用户 2026-12-13 定稿：正文与标题分两次审）。
        // 标题归写手、巳蛇只审（用户 2026-12-14 反转 12-13 的「编辑起标题」）；文案由产品经理定（f072b8a30）。
        { actor: writerSlot, deliverable: '标题：先交 3 个候选（每个单独一行，标「候选1／候选2／候选3」，每条 ≤20 字、含事件＋情绪、给方向不把结论说死、不许问句口号）；每条必须各带一个情绪词或语气词（7 类：痛／惊／怒／急／无奈／兴奋／悟，或语气词口袋常用栏），并逐条标「情绪：<类>｜词：<词>」，三条不许一个写法换词；再自选最狠的一条当本次标题，写清选了哪条、为什么；最后**另起一行写 `【标题】<最终那句>`**——这一行就是本次标题的唯一来源（候选是给人挑的，标题要一个成品值）', minChars: 30 },
        { actor: stepActor(snake), deliverable: '审标题：过 / 不过：改标题（只退标题，最多一轮）', minChars: 4 }
      ],
      // 卡名当标题时开场词先说一句（不改写标题）；没有说明就只给开场词。
      goal: [materialNote === '' ? '' : `素材说明：${materialNote}`, goalOf(material, { canglin, snake, writer: molin }, judgement, request?.readerMessage, nowDate().toISOString())].filter((line) => line !== '').join('\n'),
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
    const titleKey = workLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction')) ?? workLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0]!
    /** 步骤序号：0 初判/1 素材单/2 三候选/3 选观点/4 开工卡/5 大纲/6 审卡/7 正文/8 审正文/9 标题/10 审标题。 */
    const stepAt = (run: GroupTaskRun, index: number): GroupTaskRun['steps'][number] | undefined => run.steps.find((step) => step.index === index)
    const textAt = (run: GroupTaskRun, index: number): string => plainPhoneText(stepAt(run, index)?.data ?? '')
    /** 按**步名**取那一步的原文（2026-12-14：不再按序号，序号偏了也不串）。 */
    const textOfNamed = (run: GroupTaskRun, name: string): string => plainPhoneText(run.steps.find((step) => step.name === name)?.data ?? '')
    /** 本单写手（真名）：固定一只，不再按版面选。 */
    const writerOf = (_run: GroupTaskRun): string => molin
    /** 这一步的结构化字段：显式提交带来的优先；回落按同一张表解析，取不到就是 undefined。 */
    const fieldsOf = (step: GroupTaskStep): Readonly<Record<string, unknown>> | undefined =>
      step.fields ?? parsedDeliveryFieldsOf(step.name, step.data)
    /** 开工卡 12 项：11 项按行首项名收＋大纲原文；键全在、没交为 null（不拿正文反推）。 */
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
      settledEarly: (run) => initialVerdictOf(textAt(run, 0)) === 'refused',
      objectOf: () => objectOfMaterial(material),
      stepsOf: (run) => run.steps,
      /** 终态判据归业务：开工卡齐、大纲审过、正文审过、标题审过，缺一件都不算成；按步骤序号算。 */
      finalOf: (run) => {
        // 建群/点名就没成：不许按「某步没交」判，只说真实原因（宿主原话去掉内部码）。
        if (run.steps.length === 0) {
          const reason = readableFailureOf(run.detail)
          return { status: 'failed' as const, summary: reason === '' ? '未开跑就失败（原因未记录）' : reason }
        }
        const receipt = publishedReceiptOf(run.steps)
        if (receipt !== undefined) {
          const at = new Date(receipt.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
          // 群里发出去了就是成：判据是回执/账，不是运行时的「步骤交齐」（2026-12-13 用户口径）。
          return { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒 · 稿在 ${at} 发出（回执：${receipt.line}）` }
        }
        // ① 判「不能出」是合法结论：不写、不推稿，记录照实写原因（不算失败）。
        const initial = textAt(run, 0)
        if (initialVerdictOf(initial) === 'refused') {
          // ① 判「不能出」＝驳回（refused）：合格的「不写」决定，不是失败。
          return { status: 'refused' as const, summary: `第 ① 步驳回：不写（${refusalReasonOf(initial)}）` }
        }
        const writer = writerOf(run)
        // 兜底上限（唯一按总时长收口的地方；平时判「停」看多久没有新消息，由运行时判）。
        if (run.seconds >= hardLimitSeconds) {
          return { status: 'failed' as const, summary: giveUpReasonOf({ run, writer, canglin, snake, limitSeconds: hardLimitSeconds }) }
        }
        // 关键项缺结论：没进写手那一步（业务判据，不拿正文反推）。
        const missing = missingPrepOf(run)
        if (missing.length > 0) {
          return { status: 'failed' as const, summary: prepMissingFailureOf(missing, writer) }
        }
        if (textAt(run, 5).length < MIN_TOPIC_CHARS) {
          return { status: 'failed' as const, summary: undeliveredFailureOf('逻辑大纲', writer) }
        }
        if (recheckVerdictOf(textAt(run, 6)) === 'reject') {
          return { status: 'failed' as const, summary: reviewRejectFailureOf('卡与大纲', run.redos + 1, snake) }
        }
        if (textAt(run, 7).length < MIN_DRAFT_CHARS) {
          return { status: 'failed' as const, summary: undeliveredFailureOf('正文', writer) }
        }
        const draftVerdict = reviewVerdictOf(textAt(run, 8))
        if (!draftVerdict.final) {
          return { status: 'failed' as const, summary: reviewFailureOf('正文', draftVerdict.reason, run.redos + 1, snake) }
        }
        if (!PUBLISH_VERDICT_PATTERN.test(draftVerdict.reason)) {
          return { status: 'succeeded' as const, summary: `审稿判不发（${draftVerdict.reason}），没有推稿` }
        }
        if (textAt(run, 9).length < 4) {
          return { status: 'failed' as const, summary: undeliveredFailureOf('标题', writer) }
        }
        if (draftReadyOf({ draft: textAt(run, 7), draftReview: textAt(run, 8), title: textAt(run, 9) })) return { status: 'succeeded' as const, summary: '审标题没等到，稿已按已通过的正文与标题发出' }
        const titleVerdict = reviewVerdictOf(textAt(run, 10))
        if (!titleVerdict.final) {
          return { status: 'failed' as const, summary: reviewFailureOf('标题', titleVerdict.reason, run.redos + 1, snake) }
        }
        const runtimeReason = readableFailureOf(run.detail)
        return run.ok
          ? { status: 'succeeded' as const, summary: `已完成 · ${String(run.seconds)} 秒（正文与标题都已过审）` }
          : { status: 'failed' as const, summary: runtimeReason === '' ? noReasonFailureOf(writer) : runtimeReason }
      },
      /** 业务唯一收口出口：判据由业务给（见 postGenerationDelivery），运行时拿到就停轮询、写终态、推一次。 */
      finish: (run) => {
        const settled = finishOf({ run, final: ledger.finalOf(run), settled: ledger.settled?.(run), hasReceipt: publishedReceiptOf(run.steps) !== undefined, material })
        // 收口那一刻的结论要留住（2026-12-14 真机：上报 succeeded 后又被重算的自动判据写成 failed）。
        if (settled !== undefined) settledFinish = settled
        return settled
      },
      /** 结算判据：正文审过才允许写标题，标题审过才收口；退回走 redo:N，最多一轮。 */
      settled: (run) => {
        if (publishedReceiptOf(run.steps) !== undefined) return { settled: true }
        if (run.seconds >= hardLimitSeconds) { // 兜底上限：唯一按总时长认输的地方（不是 10 分钟判死）
          return { settled: false, giveUp: true, reason: giveUpReasonOf({ run, writer: writerOf(run), canglin, snake, limitSeconds: hardLimitSeconds }) }
        }
        const writer = writerOf(run)
        const initial = textAt(run, 0)
        if (initial.length === 0) return { settled: false, reason: `${snake} 还没判能不能出帖` }
        const initialVerdict = initialVerdictOf(initial)
        if (initialVerdict === 'unknown') return { settled: false, reason: `${snake} 还没写清「能 / 不能」` }
        if (initialVerdict === 'refused') return { settled: true }
        if (textAt(run, 2).length < MIN_TOPIC_CHARS) return { settled: false, reason: `${writer} 还没交三个候选` }
        if (textAt(run, 3).length < 4) return { settled: false, reason: `${snake} 还没选观点` }
        if (textAt(run, 4).length < MIN_TOPIC_CHARS) return { settled: false, reason: `${writer} 还没交开工卡` }
        const missing = missingPrepOf(run)
        if (missing.length > 0) {
          // 关键项缺结论：记一条 prep-incomplete，退回开工卡那一步（最多一轮），不进写手。
          input.log?.('warn', 'prep-incomplete', { missing, redos: run.redos })
          return run.redos === 0
            ? { settled: false, reason: `开工卡缺项：${missing.join('、')}`, redo: 4 }
            // 改一轮仍缺 = 缺项不会补上：当场认输（与「打回轮次用尽」同一条口径），不干等到兜底上限。
            : { settled: false, giveUp: true, reason: prepMissingFailureOf(missing, writer) }
        }
        if (textAt(run, 5).length < MIN_TOPIC_CHARS) return { settled: false, reason: `${writer} 还没交逻辑大纲` }
        if (textAt(run, 6).length === 0) return { settled: false, reason: `${snake} 还没审开工卡与大纲` }
        const recheck = recheckVerdictOf(textAt(run, 6))
        if (recheck === 'unknown') return { settled: false, reason: `${snake} 审卡结论没写清「过 / 不过」` }
        if (recheck === 'reject') {
          const line = (textAt(run, 6).split('\n')[0] ?? '').trim()
          // 改「第几项」回开工卡那一步；改「第几步 / 第几段」回大纲那一步。
          const backToCard = /改第?\s*\d+\s*(?:项|格)/u.test(line)
          return run.redos === 0
            ? { settled: false, reason: `审卡与大纲不过：${line}`, redo: backToCard ? 4 : 5 }
            // 改一轮仍不过＝打回轮次用尽：不再干等到点，按「审稿连续 N 轮打回」认输（2026-12-14 用户）。
            : { settled: false, giveUp: true, reason: reviewRejectFailureOf('卡与大纲', run.redos + 1, snake) }
        }
        if (textAt(run, 7).length < MIN_DRAFT_CHARS) return { settled: false, reason: `${writer} 还没交正文` }
        const draftReview = stepAt(run, 8)
        if (draftReview === undefined) return { settled: false, reason: `${snake} 还没审正文` }
        const draftVerdict = reviewVerdictOf(draftReview.data)
        if (!draftVerdict.final) {
          // 正文不过：退回第 8 步（写手重交正文），最多一轮；不过就不往下走到标题。
          if (run.redos === 0) return { settled: false, reason: draftVerdict.reason, redo: 7 }
          return /打回/u.test(draftVerdict.reason)
            ? { settled: false, giveUp: true, reason: reviewRejectFailureOf('正文', run.redos + 1, snake) }
            : { settled: false, reason: `正文改了一轮仍不过：${draftVerdict.reason}` }
        }
        if (!PUBLISH_VERDICT_PATTERN.test(draftVerdict.reason)) return { settled: true }
        const draft = stepAt(run, 7)
        if (draft !== undefined && Date.parse(draftReview.at) < Date.parse(draft.at)) {
          return { settled: false, reason: `${writer} 改完正文还没等到 ${snake} 复审` }
        }
        // 正文过了才轮到标题：先要标题，再审标题。
        if (textAt(run, 9).length < 4) return { settled: false, reason: `${writer} 还没交标题` }
        const titleReview = stepAt(run, 10)
        if (titleReview === undefined) return run.redos === 0 && run.seconds >= readyGrace && draftReadyOf({ draft: textAt(run, 7), draftReview: textAt(run, 8), title: textAt(run, 9) })
          ? { settled: false, giveUp: true, reason: '审标题没等到，稿已按已通过的正文与标题发出' }
          : { settled: false, reason: `${snake} 还没审标题` }
        const titleVerdict = reviewVerdictOf(titleReview.data)
        if (!titleVerdict.final) {
          if (run.redos === 0) return { settled: false, reason: titleVerdict.reason, redo: 9 }
          return /打回/u.test(titleVerdict.reason)
            ? { settled: false, giveUp: true, reason: reviewRejectFailureOf('标题', run.redos + 1, snake) }
            : { settled: false, reason: `标题改了一轮仍不过：${titleVerdict.reason}` }
        }
        const titleStep = stepAt(run, 9)
        if (titleStep !== undefined && Date.parse(titleReview.at) < Date.parse(titleStep.at)) {
          return { settled: false, reason: `${writer} 改完标题还没等到 ${snake} 复审` }
        }
        return { settled: true }
      }
    }

    let lastRevision = 0
    const payloadOf = (current: GroupTaskRun, extra: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> => ({
      kind: 'post-generation',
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
      // 开工卡 12 项：键全在、没交为 null；从写手交卡那一棒按行首项名解析。
      prep: prepOf(current),
      schema: 2, // 记录形状：老行没有这个键 → 详情画「字段未落」
      /** 体裁与写手：稳定 key（不存中文名），旧行的「快讯／深度／盘口」由读侧映射，不改写历史。 */
      plan: textOfNamed(current, '初判') === '' ? null : { form: 'opinion-comment', writer: molin, defaulted: false },
      materialSheet: materialSheetOf(textOfNamed(current, '素材单')),
      outline: outlineOf(textOfNamed(current, '逻辑大纲')),
      reviews: {
        card: reviewRecordOf('card', textOfNamed(current, '审卡与大纲')),
        draft: reviewRecordOf('draft', textOfNamed(current, '审正文')),
        title: reviewRecordOf('title', textOfNamed(current, '审标题'))
      },
      // 回执六项快照（契约 §4.2）：按步名从「正文」棒取 fields.回执；没有正文步 null，没交六键全 null。
      receipt: receiptSnapshotOfStep(stepNamedOf(current.steps, '正文')),
      /** 第 ⓪ 步取到的申猴判读：冻进记录，下游只读（拿不到就是 unavailable + 四值原因码，不编）。 */
      judgement: judgementPayloadOf(judgement),
      ...((parsedReview) => (Object.keys(parsedReview).length === 0 ? {} : { review: parsedReview }))(parseReviewOf(stepAt(current, 10)?.data ?? '')),
      members: workflow.members.map((member) => member.name),
      // 读者自己说的话：单独一个键（2026-12-14「分开存」），不并进 news。
      ...(request?.readerMessage === undefined ? {} : { reader: Object.freeze({ message: request.readerMessage }) }),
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
    const append = (current: GroupTaskRun, revision: number, status: 'running' | 'succeeded' | 'failed' | 'refused', object: string, extra: Readonly<Record<string, unknown>> = {}): void => {
      const at = new Date().toISOString()
      try {
        input.workLog.appendWorkLog({
          workKey: current.workKey,
          revision,
          actorKey: SNAKE_ACTOR_KEY,
          eventKind: 'ai-action',
          status,
          occurredAt: at,
          recordedAt: at,
          titleKey,
          titleParams: { object },
          detailRef: {
            groupName: current.roomName,
            ...(current.roomId === '' ? {} : { roomId: current.roomId }),
            newsItemId: material.itemId
          },
          payload: payloadOf(current, extra)
        })
        lastRevision = revision
      } catch (error) {
        input.log?.('warn', 'post-generation-record-failed', { message: error instanceof Error ? error.message : String(error) })
      }
    }

    /** 推送结局（finish 回调写入；运行时早退没走 finish 时为 undefined）。 */
    let pushState: Readonly<Record<string, unknown>> | undefined
    /** 收口那一刻业务给的结论（运行时就是按它写终态的，事后不许拿重算的自动判据覆盖它）。 */
    let settledFinish: GroupTaskFinish | undefined
    const run: GroupTaskRun = await runGroupTask({
      workflow,
      ledger,
      deps: {
        rooms,
        // 单号在写第一条记录之前交给调用方（频道那条路拿它建票据 → 进度可查）。
        ...(request?.onStart === undefined ? {} : { onWorkKey: request.onStart }),
        record: (current, revision) => {
          // 兜底监看状态（用户 2026-12-14）：三态 + 理由 + 最后进展 + 升级次数，与业务字段并列不混用。
          append(current, revision.revision, revision.status, revision.object, revision.monitor === undefined ? {} : { monitor: revision.monitor })
        },
        // 逐行落日志：查「三只为什么都只说一句」只认这些行。
        log: (event, fields) => input.log?.('info', event, fields),
        // 唯一推送出口：finish 时按业务给的标题/正文推一次；失败只留痕，不改写业务结论。
        push: async ({ finish, run: finished }) => {
          pushState = await pushFinishOnce({
            finish, run: finished, material,
            ...(input.submitNotification === undefined ? {} : { submit: input.submitNotification }),
            log: (message) => input.log?.('warn', 'post-generation-push-failed', { message })
          })
        },
        ...(input.pollMs === undefined ? {} : { pollMs: input.pollMs })
      }
    })
    // 终态以收口那一刻的结论为准（early-exit 才回落自动判据），理由见 postGenerationFinish。
    const final = finalAfterRunOf({ settled: settledFinish, auto: ledger.finalOf(run) })
    // 驳回那句 + 送达状态那一版（推送已在收口时发过，这里只记账）；细节见 postGenerationAfterRun。
    await recordAfterRunOf({
      run,
      final,
      pushState,
      material,
      refusalText: `不写：${refusalReasonOf(textAt(run, 0))}`,
      append,
      objectOf: (current) => ledger.objectOf(current),
      lastRevision,
      ...(input.submitNotification === undefined ? {} : { submitNotification: input.submitNotification }),
      postMessage: async (message) => await rooms.postMessage(message),
      ...(input.log === undefined ? {} : { log: input.log })
    })
    // 驳回也是合格决定：不算失败（ok=true），detail 给业务那句；真失败才 ok=false。
    input.log?.('info', 'post-generation-finished', { ok: final.status !== 'failed', status: final.status, roomName: run.roomName, seconds: run.seconds })
    return {
      ok: final.status !== 'failed',
      detail: final.status === 'succeeded' ? run.detail : final.summary,
      seconds: run.seconds
    }
  }
}
