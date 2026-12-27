/**
 * 「生成帖子」新线（2026-12-13）：另起一条走群任务运行时，不碰旧发帖链路。
 * 8 棒（§9.47.3）：初判 → 素材单 → 三候选 → 选观点 → 开工卡(14 项) → 大纲 → 正文（同次交成品正文+成品标题）→ 终审（唯一一次审：只审对错）→ 收口推手机。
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

import { postAgentIdByTitle } from '../agents/agentDirectory'
import { POST_WRITER_ID_BY_STYLE } from '../agents/writerStyles'
import { postWorkLogActorOf } from '../contracts/actorDeclaration'
import type { PostWorkLogAppendPort, PostWorkLogStorePort } from '../contracts/workLogPort'
import { goalOf, recentPublishedForPrompt, type RecentPublishedPromptPost } from './postGenerationGoal'
import { frozenAnalysisEvidenceOfRequest } from './postGenerationFrozenEvidence'
import { originSetupOf, postgenStepDeliverablesOf } from './postGenerationOriginSteps'
import { appendRunRevisionOf, settleFinishPushOf, type TerminalDeferState } from './postGenerationPublishAtFinish'
import { appendPostOutcomeStreamLineOf, streamNewStepsOf } from './postGenerationStepStream'
import { settleFailedPostOrderEffects } from '../candidates/candidateToolPorts'
import { channelMaterialOf, materialUsableOf, type PostGenerationMaterial } from './postGenerationMaterial'
import { refuseStaleOf } from './postGenerationStaleGate'
import { prepOfCardAndOutline } from './postGenerationTraceFields'
import { parsedDeliveryFieldsOf } from '../contracts/postGenerationDeliveryFields'
import { POSTGEN_HARD_LIMIT_SECONDS } from './postGenerationDeadline'
import { markerStepOf } from './postGenerationStepMarkers'
import {
  prepMissingOf,
  refusalReasonOf,
  type PrepItemName
} from '../contracts/postGenerationItems'
import { postSnapshotOfRunStepsOf } from './postGenerationPostOf'
import { draftBodyOfStep, postBodyMeetsMinOf, postTitleOf, titleMarkerOf } from '../contracts/postGenerationPost'
import { clockLabelOf, memberNameOf, sanitizeObject, textAtOf, textOfNamedOf } from './postGenerationNaming'
import { appendRunVersion, refreshTerminalTokensOf } from './postGenerationRecordWrite'
import { readyAtFinishOf } from './postGenerationReadyAtFinish'
import { finalAfterRunOf } from './postGenerationFinish'
import { recordAfterRunOf } from './postGenerationAfterRun'
import { postgenWakeNextStepHookOf } from './postStepHandoff'
import { postGenerationRecordPayloadOf } from './postGenerationRecordPayload'
import { flowVersionOfRequest, trialOfRequest, trialSourcePackOfRequest } from './postgenFlow'
import { THREE_STEP_MEMBER_AGENT_IDS, threeStepDeliverablesOf, threeStepGoalOf, threeStepLedgerOf } from './postGenerationThreeStep'
import { legacyPostgenLedgerOf } from './postGenerationLegacyLedger'

const SNAKE_ACTOR_KEY = 'zodiac-snake'
/** 群成员：巳蛇 + 苍鳞 + 固定写手墨鳞（2026-12-14：观点评论只由这一只写，青鳞金鳞这条流不出场）。 */
const MEMBER_AGENT_IDS = [
  'publish-material-canglin',
  POST_WRITER_ID_BY_STYLE.molin,
  SNAKE_ACTOR_KEY
] as const
/** 交稿判据：正文≥200 字、候选/开工卡≥20 字；只是「有没有东西」的下限，不是内容评判。 */
const MIN_DRAFT_CHARS = 200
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
    const flow = flowVersionOfRequest(request)
    const threeStep = flow === 'three-step'
    const trial = trialOfRequest(request)
    const frozenInitial = trial?.frozenInitialConclusion
    const trialSourcePack = trial === undefined ? undefined : trialSourcePackOfRequest(request)
    // 时效闸（2026-12-14）：跟频道入口共用同一处判据；超时直接 refused、零建群。
    // 时钟走 `input.now`（用例注入的那个）：时效判据与建群名上的时刻必须用同一个「现在」。
    // §9.60.4 A/B 试跑：对照记录冻结重放，不按「现在」再次拒时效、不写时效驳回记录。
    let staleDetail: string | undefined
    if (trial !== undefined) {
      input.log?.('info', 'post-generation-trial-skip-stale', { controlWorkKey: trial.controlWorkKey })
    } else {
      staleDetail = refuseStaleOf({ material, workLog: input.workLog, actorKey: SNAKE_ACTOR_KEY, titleKey: (postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys.find((key) => key.endsWith('.aiAction')) ?? postWorkLogActorOf(SNAKE_ACTOR_KEY).titleKeys[0])!, nowMs: (input.now ?? (() => new Date()))().getTime(), ...(input.log === undefined ? {} : { log: input.log }) })
    }
    if (staleDetail !== undefined) return { ok: true, detail: staleDetail, seconds: 0 }
    const materialNote = request?.materialNote?.trim() ?? '' // 来源说明（卡名当标题等）：只进记录与开场
    // 门槛只剩一条：正文与链接都没有才是真没料（2026-12-14：不引用申猴、只给一条 X 帖也得能跑）。
    if (!materialUsableOf(material)) {
      return { ok: false, detail: '没有可用的素材（正文与链接都空，不编素材，请给一条正文或一个链接）', seconds: 0 }
    }
    const memberAgentIds = threeStep ? THREE_STEP_MEMBER_AGENT_IDS : MEMBER_AGENT_IDS
    const mappedNames = memberAgentIds.map(memberNameOf)
    if (mappedNames.some((name) => name === undefined)) {
      input.log?.('warn', 'post-generation-member-unmapped', { agentIds: [...memberAgentIds] })
      return { ok: false, detail: '发帖成员有角色不在名册里，未建群', seconds: Math.round((Date.now() - started) / 1000) }
    }
    const snake = (threeStep ? mappedNames[0] : mappedNames[2]) as string
    const molin = mappedNames[1] as string
    const canglin = threeStep ? '' : (mappedNames[0] as string)
    /** §9.35 成品步保护：正文/标题已有有效成品后，只接受新的有效成品覆盖（结构判据，不判内容）。 */
    const validBodyStepOf = (step: Readonly<{ data: string; fields?: Readonly<Record<string, unknown>> }>): boolean =>
      postBodyMeetsMinOf(draftBodyOfStep(step))
    const validTitleStepOf = (step: Readonly<{ data: string; fields?: Readonly<Record<string, unknown>> }>): boolean => {
      const field = typeof step.fields?.title === 'string' ? postTitleOf(step.fields.title) : undefined
      return field !== undefined || titleMarkerOf(step.data) !== undefined
    }
    /** 第 ⓪ 步：取申猴已落库的判读；观点主内容走固定来源说明，不调 readJudgementOf。 */
    const origin = originSetupOf(request, input.dataDir, material)
    const { originPool, gatedOrigin: gateOriginated, judgement, initialDeliverable, topicDeliverable, prepDeliverable, materialDeliverable } = origin
    const gatedOrigin = gateOriginated || frozenInitial !== undefined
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
    const stepDeliverables = threeStep
      ? undefined
      : postgenStepDeliverablesOf({ initialDeliverable, topicDeliverable, prepDeliverable, writerSelfCheck, ...(materialDeliverable === undefined ? {} : { materialDeliverable }) })
    const threeStepDeliverables = threeStep ? threeStepDeliverablesOf() : undefined
    const recentPosts = recentPublishedForPrompt(input.recentPublished, input.log)
    const wakeContext = {
      material, judgement, originPool, recentPosts, now: nowDate,
      ...(request?.readerMessage === undefined ? {} : { readerMessage: request.readerMessage }),
      ...(request?.seedCandidates === undefined ? {} : { seedCandidates: request.seedCandidates }),
      frozenAnalysisEvidence: frozenAnalysisEvidenceOfRequest(request),
      ...(threeStep ? { flow: 'three-step' as const } : {}),
      ...(trialSourcePack === undefined ? {} : { trialSourcePack }),
      ...(frozenInitial === undefined ? {} : { frozenInitialConclusion: frozenInitial })
    }
    const cardSteps = threeStep
      ? [
          { actor: stepActor(snake), deliverable: threeStepDeliverables![0]!, minChars: 6 },
          { actor: writerSlot, deliverable: threeStepDeliverables![1]!, minChars: MIN_DRAFT_CHARS },
          { actor: stepActor(snake), deliverable: threeStepDeliverables![2]!, minChars: 4 }
        ]
      : [
          // 第 ⓪ 步（2026-12-13 用户纠正：先初判，再收集素材——否则苍鳞不知道该取什么）。
          { actor: stepActor(snake), deliverable: stepDeliverables![0]!, minChars: 6 },
          { actor: stepActor(canglin), deliverable: stepDeliverables![1]!, minChars: 40 },
          { actor: writerSlot, deliverable: stepDeliverables![2]!, minChars: 30 },
          { actor: stepActor(snake), deliverable: stepDeliverables![3]!, minChars: 4 },
          // 开工卡卡面 14 项由本单写手写；§9.32 起开工卡/大纲不单独审，写手按生成前规则自查后交。
          { actor: writerSlot, deliverable: stepDeliverables![4]!, minChars: 60 },
          { actor: writerSlot, deliverable: stepDeliverables![5]!, minChars: 30 },
          { actor: writerSlot, deliverable: stepDeliverables![6]!, minChars: MIN_DRAFT_CHARS },
          { actor: stepActor(snake), deliverable: stepDeliverables![7]!, minChars: 4 }
        ]
    const cardGoal = threeStep
      ? [
          materialNote === '' ? '' : `素材说明：${materialNote}`,
          threeStepGoalOf({
            material,
            names: { snake, writer: molin },
            judgement,
            ...(request?.readerMessage === undefined ? {} : { readerMessage: request.readerMessage }),
            nowIso: nowDate().toISOString(),
            ...(request?.seedCandidates === undefined ? {} : { seedCandidates: request.seedCandidates }),
            originPool,
            recentPosts,
            frozenAnalysisEvidence: frozenAnalysisEvidenceOfRequest(request),
            ...(trialSourcePack === undefined ? {} : { trialSourcePack }),
            ...(frozenInitial === undefined ? {} : { frozenInitialConclusion: frozenInitial })
          })
        ].filter((line) => line !== '').join('\n')
      : [
          materialNote === '' ? '' : `素材说明：${materialNote}`,
          goalOf(material, { canglin, snake, writer: molin }, judgement, request?.readerMessage, nowDate().toISOString(), request?.seedCandidates, originPool, recentPosts)
        ].filter((line) => line !== '').join('\n')
    /** 任务卡本体（暂不含「交付要求」那一项，见下面 workflow 的组装）。 */
    const card: GroupTaskWorkflow = {
      workKeyPrefix: 'postgen',
        name: `巳蛇 · 生成帖子 · ${sanitizeObject(material.title)} ${clockLabelOf(nowDate())}`,
      // R3a：建群时平台一次拉齐 8 棒流程成员；小道童不参与 8 棒，只在平台升级/收口时临时拉入。
      members: threeStep ? [stepActor(snake), writerSlot] : [stepActor(snake), stepActor(canglin), writerSlot],
      // 认步先认交付首行标记（路由，不是内容审查）；认不到回落 actor 顺序。
      markerStepOf,
      canReplaceStepOf: ({ spec, previous, next }) => {
        const stepName = (spec.deliverable.split('：')[0] ?? '').trim()
        if (stepName === '正文') {
          if (validBodyStepOf(previous) && !validBodyStepOf(next)) return false
          if (validTitleStepOf(previous) && !validTitleStepOf(next)) return false
        }
        return true
      },
      steps: cardSteps,
      wakeNextStep: postgenWakeNextStepHookOf(wakeContext),
      // 卡名当标题时开场词先说一句（不改写标题）；没有说明就只给开场词。
      goal: cardGoal,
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
    const textAt = textAtOf
    const textOfNamed = textOfNamedOf
    /** 这一步的结构化字段：显式提交带来的优先；回落按同一张表解析，取不到就是 undefined。 */
    const fieldsOf = (step: GroupTaskStep): Readonly<Record<string, unknown>> | undefined => {
      const base = step.fields ?? parsedDeliveryFieldsOf(step.name, step.data)
      // §9.60.4 A/B 试跑：初判的 sourcePack 冻结为对照记录的包（模型不重取/不改写包；brief 仍由初判生成）。
      if (threeStep && step.name === '初判' && trialSourcePack !== undefined) {
        return Object.freeze({ ...(base ?? { verdict: null, reason: null, aspects: null, form: null, brief: null, sourcePack: null }), sourcePack: trialSourcePack })
      }
      return base
    }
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
    let lastRevision = 0
    let settledFinish: GroupTaskFinish | undefined // 收口那一刻的结论（事后自动判据不许覆盖它）
    type RedoLedger = GroupTaskLedger & {
      redoPending?: (run: GroupTaskRun) => Readonly<{ stepIndex: number; stepName?: string; reason?: string }> | undefined
    }
    const legacyLedger: RedoLedger = legacyPostgenLedgerOf({
      snake, writer: molin, canglin, gatedOrigin, hardLimitSeconds, material, prepMissingOf: missingPrepOf,
      ...(input.log === undefined ? {} : { log: input.log }),
      onSettled: (settled) => { settledFinish = settled }
    })

    const ledger: RedoLedger = threeStep
      ? threeStepLedgerOf({
          snake, writer: molin, gatedOrigin, material, hardLimitSeconds,
          ...(trialSourcePack === undefined ? {} : { trialSourcePack }),
          ...(input.log === undefined ? {} : { log: input.log }),
          onSettled: (settled) => { settledFinish = settled }
        })
      : legacyLedger
    const payloadOf = (
      current: GroupTaskRun,
      extra: Readonly<Record<string, unknown>> = {},
      status: 'running' | 'succeeded' | 'failed' | 'refused' = 'running'
    ): Readonly<Record<string, unknown>> => postGenerationRecordPayloadOf({
      current,
      extra: {
        ...(trial === undefined ? {} : {
          trial: Object.freeze({
            controlWorkKey: trial.controlWorkKey,
            ...(frozenInitial === undefined ? {} : { frozenInitialConclusion: frozenInitial })
          }),
          trialControlWorkKey: trial.controlWorkKey
        }),
        ...extra
      },
      status, material, judgement, materialNote, workflow, molin, fieldsOf, prepOf,
      flow,
      ...(trialSourcePack === undefined ? {} : { trialSourcePack }),
      ...(request === undefined ? {} : { request })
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
    /** §9.60.4 试跑副作用关闭：不推手机（不传通知出口，不改写业务结论）。 */
    const notificationPush = trial === undefined ? input.submitNotification : undefined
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
          const settled = await settleFinishPushOf({ finish, run: finished, material, ...(notificationPush === undefined ? {} : { push: notificationPush }), ...(input.log === undefined ? {} : { log: input.log }) })
          if (settled.finish !== finish) settledFinish = settled.finish
          pushState = settled.pushState
        },
        ...(input.pollMs === undefined ? {} : { pollMs: input.pollMs })
      }
    })
    // 终态以收口那一刻的结论为准（early-exit 才回落自动判据），理由见 postGenerationFinish。
    const final = finalAfterRunOf({ settled: settledFinish, auto: ledger.finalOf(run) })
    /** §9.34：终审过、有效成品且尚未发布 → 成稿（ready），不自动发；候选同一步标 used。 */
    const settledReady = await readyAtFinishOf({ run, final, snake, material, ...(notificationPush === undefined ? {} : { push: notificationPush }), ...(trial === undefined ? {} : { trial: true }), workLog: input.workLog, ...(input.log === undefined ? {} : { log: input.log }) })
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
      ...(notificationPush === undefined ? {} : { pushNotification: notificationPush }),
      postMessage: async (message) => await rooms.postMessage(message),
      ...(input.log === undefined ? {} : { log: input.log }),
      ...(settledReady.readyPush === undefined ? {} : { readyPush: settledReady.readyPush })
    })
    appendPostOutcomeStreamLineOf({
      title: postSnapshotOfRunStepsOf(run.steps).title || material.title,
      status: recordedFinal.status,
      ready: readyNow && readyFinal.status === 'succeeded'
    })
    if (recordedFinal.status === 'failed' && trial === undefined) settleFailedPostOrderEffects(run.workKey)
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
