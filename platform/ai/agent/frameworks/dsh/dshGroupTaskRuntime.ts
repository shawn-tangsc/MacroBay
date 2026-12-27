/**
 * 群任务运行时（2026-12-13）：建群→公告→点第一棒→读进度→看门狗→收口；业务给 workflow+ledger，运行时只做机制。
 * R2：wakeNextStep 钩子/按棒换段；R3a：lateJoiners 建群拉齐（2026-12-26）。平台不写产品记录。
 */
import type { HostRoomClient } from './dshHostRooms.ts'
import {
  isRealMessage,
  progressRowLogOf,
  resolveLateJoinerMembers,
  speakerOfRow,
  stepActorKnown,
  noticeOf,
  resolveMemberIds,
  textOf,
  uniqueMembers
} from './dshGroupTaskMembers.ts'
import { finishWithOf, mentionTargetOf, notStartedRunOf, settlementOf, speakingNamesOf, runningDetailOf, taskCardIssueOf, unsettledFailureOf, waitingDecisionOf } from './dshGroupTaskSettlement.ts'
import { CHIEF_NAME } from '@platform/ai/agent/roles/platformRoleNames.ts'
import { advanceOf, actorQueueOf, stepIndexFor, stepNameOf, stepOfRow, stepSpecsOf } from './dshGroupTaskSteps.ts'
import { replayStepsOf } from './dshGroupTaskReplay.ts'
import {
  escalationDecisionOf,
  escalationMessageOf,
  judgeGroupTaskMonitor,
  monitorBlockOf,
  type GroupTaskMonitor,
  type GroupTaskMonitorMessage
} from './dshGroupTaskMonitor.ts'
import { applyGroupTaskDeliveries, beginGroupTaskDeliveries, endGroupTaskDeliveries, forgetGroupTaskDeliveries, noteGroupDelivery, type GroupTaskStepSubmission } from './dshGroupTaskSubmissions.ts'
import { createRecordWithTokenRefresh } from './dshLateTokenRefresh.ts'
import { wakeNextStepOf } from './dshGroupTaskWake.ts'
import { groupTaskAutoFailOf } from './dshGroupTaskAutoFail.ts'
import { discardReportedFinishForRedo } from './dshPostGenerationFinishReports.ts'
import { pendingGroupTaskRunOf, registerGroupTaskRedoPending, unregisterGroupTaskRedoPending } from './dshGroupTaskRedo.ts'
/** 群名末尾的「本次时刻」（HH:MM:SS）：业务已带的，运行时不重复追加。 */
const NAME_CLOCK_SUFFIX = /\s\d{2}:\d{2}:\d{2}$/u
export type GroupTaskMember = Readonly<{ id: string; name: string }>
/** 一步：谁交、交什么、算交了的字数下限（缺省 0＝说了就算交）。 */
export type GroupTaskStepSpec = Readonly<{
  actor: GroupTaskMember
  deliverable: string
  minChars?: number
}>
export type GroupTaskWorkflow = Readonly<{
  /** 记录键前缀：`<前缀>:<群名>`。业务决定（自测是 `selftest`）。 */
  workKeyPrefix: string
  /** 群名前缀，实际群名 = `<name> · HH:MM`。 */
  name: string
  /** 全部参与者（含步骤里出现的人）。 */
  members: readonly GroupTaskMember[]
  /** 按步排队（有序，可同一 actor 多步）；开场只点第一步的人。 */
  steps?: readonly GroupTaskStepSpec[]
  /** 占位 actor 由业务按进度解析：返回 undefined 保持占位，返回 actor 即真名（解析一次冻结）。 */
  resolveActor?: (spec: GroupTaskStepSpec, run: GroupTaskRun) => GroupTaskMember | undefined
  lateJoiners?: readonly string[] // 后加进群的人（建群只拉两只）：启动校验放过，收口话术写「没被拉进群」
  /** R2：步骤交付被接受、cursor 推进到 stepIndex 后给下一棒的 seed（内容由业务定，平台只换段+发送）。 */
  wakeNextStep?: (input: Readonly<{ stepIndex: number; run: GroupTaskRun }>) => Readonly<{ text: string }> | undefined
  /** 交付首行标记 → 这一步：认到按标记落位，认不到回落 actor 顺序并记 `step-matched-by-order`。 */
  markerStepOf?: (data: string) => string | undefined
  /** §9.35 业务可选：已有交付是否允许被新交付覆盖；返回 false 保留旧步、只留历史。 */
  canReplaceStepOf?: (input: Readonly<{ spec: GroupTaskStepSpec; previous: GroupTaskStep; next: GroupTaskStep }>) => boolean
  lead?: GroupTaskMember // @deprecated 旧式输入（没给 steps 时按成员表转成每人一步）
  deliverables?: readonly string[] // 交付要求清单（不绑人）：只写交什么、什么样算交到
  each?: Readonly<Record<string, string>> // @deprecated 旧式按人绑定；只为兼容保留，判定与催办都不用
  /** 开场那条话术：@ 第一个人之后写什么。 */
  goal: string
  /** 每一步最多等多久（生产 60 秒；用例注入小值）。 */
  deadlineMs?: number
  /** 通用静默上限（默认 GROUP_TASK_STALL_MS）；业务自己的时限走 `settled.giveUp`。 */
  stallMs?: number
  /**
   * 兜底上限（毫秒）：**唯一**按总时长收口的地方，默认 `GROUP_TASK_HARD_LIMIT_MS`（60 分钟）。
   * 判「停」看的是多久没有新消息（`stallMs`），不是整单跑了多久（用户 2026-12-14）。
   */
  hardLimitMs?: number
}>
export type GroupTaskStep = Readonly<{
  at: string
  actor: string
  /** 该步的步骤名（交付说明冒号前那段，如「初判」「正文」）。 */
  name: string
  data: string
  ms: number
  /** 步骤序号（0 起）：同一个人多步时，业务按它取「第几步」，不会混。 */
  index: number
  /**
   * 这一棒的结构化字段（用户 2026-12-14「生成的所有要留痕的字段呢」）：
   * 显式 `submit_delivery` 带的原样落在这里；回落认步的由业务按原文解析后补（键全在、缺为 null）。
   */
  fields?: Readonly<Record<string, unknown>>
  /** 这一棒交过几次（用户 2026-12-14：可覆盖、必留历史）：最后一次是当前版，前面都留着。 */
  submissions?: readonly GroupTaskStepSubmission[]
}>
export type GroupTaskRun = Readonly<{
  workKey: string
  workflow: GroupTaskWorkflow
  roomId: string
  roomName: string
  steps: readonly GroupTaskStep[]
  ok: boolean
  detail: string
  seconds: number
  /** 催过几次（1=平台再点一次，2/3=兜底催第一/二轮）。 */
  nudges: number
  /** 业务让「回第 N 步重来」执行过几次（审稿打回、复核不过都靠它；超轮由业务判失败）。 */
  redos: number
  /** 每次重来回到的步号（按发生顺序）：业务按步数「这一步退了几次」（如标题最多 3 次）。 */
  redoSteps?: readonly number[]
  /** 当前在等的那一棒（0 起）；只在还有下一棒在等时带，待结算/终态不带（业务写 currentStep 只读它）。 */
  cursor?: number
  stuckAt: Readonly<{ who: string; step: string }> | null
}>
/** 业务唯一收口出口：状态/理由/推送内容全由业务给，运行时照办（同一单只执行一次）。 */
export type GroupTaskFinish = Readonly<{
  status: 'succeeded' | 'failed' | 'refused'
  detail: string
  push?: Readonly<{ title: string; body: string }>
}>
/** §9.50：终审不过待改稿/复审的纯查询结果（redo 目标步 + 原因）。 */
export type GroupTaskRedoPending = Readonly<{ stepIndex: number; stepName?: string; reason?: string }>
/** 业务的留痕规格：运行时只调它，不认识里面的字段。 */
export type GroupTaskLedger = Readonly<{
  actorKeyOf(run: GroupTaskRun): string
  objectOf(run: GroupTaskRun): string
  stepsOf(run: GroupTaskRun): readonly GroupTaskStep[]
  finalOf(run: GroupTaskRun): Readonly<{ status: 'succeeded' | 'failed' | 'refused'; summary: string }>
  /** 业务终态判据：这一单结算了吗；返回 false 就不收口、不推，继续等下一版。 */
  settled?(run: GroupTaskRun): Readonly<{ settled: boolean; reason?: string; redo?: number; giveUp?: boolean }>
  /** 业务显式收口（唯一出口）：返回即「这一单结束了」，运行时不再判、不再等、不看不说话。 */
  finish?(run: GroupTaskRun): GroupTaskFinish | undefined
  /** 提前结束：返回 true 立刻收口（只做提前结束，不参与 redo）。 */
  settledEarly?(run: GroupTaskRun): boolean
  /** §9.50：终审「不过」待改稿/复审的纯查询（与 settled 共用同一判定；已结算/已发布/giveUp/等待不返回）。 */
  redoPending?(run: GroupTaskRun): GroupTaskRedoPending | undefined
}>
/** 一次要写的版本（`revision` 递增，同一 `workKey` 折叠后只显示最新一版）。 */
export type GroupTaskRecordRevision = Readonly<{
  revision: number
  status: 'running' | 'succeeded' | 'failed' | 'refused'
  actorKey: string
  object: string
  summary: string
  /**
   * 兜底监看状态（用户 2026-12-14）：三态 + 理由 + 最后进展时刻 + 升级次数。
   * 与业务字段并列落库，**不混进业务 payload**；殿列表与详情读同一份。
   */
  monitor?: GroupTaskMonitor
}>
export type GroupTaskDeps = Readonly<{
  rooms: HostRoomClient
  /** 写一行（产品侧 `mi_work_log`）。不传＝这次运行不留痕，运行仍照常。 */
  record?: (run: GroupTaskRun, revision: GroupTaskRecordRevision) => void
  /** 单号在写第一条记录之前交出去（只做通知，不参与判定）。 */
  onWorkKey?: (workKey: string) => void
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
  refreshTokens?: (run: GroupTaskRun) => void // 收口后 120s 的一次 token 补写（只改 tokens）
  /** 逐行落日志：宿主的原始行原样记下，排障只认这些行。 */
  log?: (event: string, fields?: Record<string, unknown>) => void
  /** 业务注入的一次性推送：`finish` 时运行时按业务给的内容原样发一次（不拼文案、不发第二次）。 */
  push?: (input: Readonly<{ finish: GroupTaskFinish; run: GroupTaskRun }>) => Promise<void> | void
}>
export const GROUP_TASK_DEADLINE_MS = 60_000
const DEFAULT_POLL_MS = 1_500
/** 通用静默上限 3 分钟：没有新消息、也没人在写才按机制收口；只判「多久没进展」。 */
export const GROUP_TASK_STALL_MS = 3 * 60_000
/** 兜底上限（60 分钟）：只有这一个用「总时长」收口，detail 必须写明是兜底上限。 */
export const GROUP_TASK_HARD_LIMIT_MS = 60 * 60_000
export async function runGroupTask(input: Readonly<{
  workflow: GroupTaskWorkflow
  ledger: GroupTaskLedger
  deps: GroupTaskDeps
}>): Promise<GroupTaskRun> {
  const { workflow, ledger, deps } = input
  const now = deps.now ?? (() => Date.now())
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const deadlineMs = workflow.deadlineMs ?? GROUP_TASK_DEADLINE_MS
  const stallLimitMs = workflow.stallMs ?? GROUP_TASK_STALL_MS
  const hardLimitMs = workflow.hardLimitMs ?? GROUP_TASK_HARD_LIMIT_MS
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS
  const started = now()
  const elapsed = (): number => Math.max(0, Math.round((now() - started) / 1000))
  const members = uniqueMembers(workflow)
  const specs = stepSpecsOf(workflow, members) // 给了 steps 用它；旧式 each 按成员转成每人一步
  /**
   * 占位 actor（如「本单写手」）：业务钩子按进度解析成真名，解析一条冻结一条（同一单不许换人）。
   * 成员表里写的是真人的步骤不走钩子——钩子只负责占位。
   */
  const actors = actorQueueOf(workflow, specs, members.map((member) => member.name), deps.log)
  const lead = specs[0]?.actor ?? workflow.lead ?? { id: '', name: '' }
  // 群名 = 业务三段 + 本次时刻（到秒，幂等：末尾已有时刻不再追加）；校验仍按业务给的三段。
  const roomName = NAME_CLOCK_SUFFIX.test(workflow.name)
    ? workflow.name
    : `${workflow.name} ${new Date(now()).toTimeString().slice(0, 8)}`
  const workKey = `${workflow.workKeyPrefix}:${roomName}@${new Date(now()).toISOString()}`
  deps.onWorkKey?.(workKey)
  // 显式提交通道（2026-12-14）：先登记这一单的步骤名，`submit_delivery` 才能判「有没有这一步」。
  /** 每步一条（下标＝步骤序号）：同一个人后来再说一句，覆盖它自己那一步，不另开一行。 */
  const slots: (GroupTaskStep | undefined)[] = new Array<GroupTaskStep | undefined>(specs.length).fill(undefined)
  /** 当前等第几步；推进到 `specs.length` 即「步骤都交齐了」，交给业务判结算。 */
  let cursor = 0
  let lastSeenAt = now()
  const seedTexts = new Set<string>()
  let supervisorAdded = false
  /** 最近一次已经叫过的下一棒序号（普通推进只叫一次；redo 显式叫目标步）。 */
  let wokenCursor = 0
  let wakeAtRef: ((target: number) => Promise<void>) | undefined
  // 显式提交（2026-12-14）：登记步骤表与光标只读钩子；工具据此拒乱序，运行时不维护第二份进度。
  beginGroupTaskDeliveries(workKey, specs, () => cursor)
  const compact = (): readonly GroupTaskStep[] => slots.filter((slot): slot is GroupTaskStep => slot !== undefined)
  let recordedVersions = 0
  let nudges = 0
  /** 业务让「回第 N 步重来」执行过几次（复核不过、审稿打回都靠它）。 */
  let redos = 0
  /** 每次重来回到的步号（业务按步数「标题退了几次」这类判断要用）。 */
  const redoSteps: number[] = []
  const applyRedoOf = async (target: number, reason?: string): Promise<void> => {
    const discardedFailed = discardReportedFinishForRedo(workKey); if (discardedFailed !== undefined) deps.log?.('group-task-finish-ignored-redo-pending', { workKey, step: target, reason: discardedFailed })
    for (let index = target; index < specs.length; index += 1) slots[index] = undefined; forgetGroupTaskDeliveries(workKey, actors.specs.slice(target).map((spec) => stepNameOf(spec)))
    cursor = target; redos += 1; redoSteps.push(target); progressAtMs = now(); lastActivityAt = progressAtMs; lastSettleReason = ''
    noteRunning(`回到这一步重来${reason === undefined ? '' : `：${reason}`}`)
    wokenCursor = target
    if (wakeAtRef !== undefined) await wakeAtRef(target)
  }
  /**
   * 兜底监看的现场（用户 2026-12-14「综合在一起判断」）：
   * `progressAtMs` 只由**业务上报**推进（有人交付 / 显式提交 / 重来），群里刷屏不动它。
   */
  let progressAtMs = started, lastActivityAt = started
  /** 群里真消息（留最近 30 条，够判「有没有新内容」）；状态行（kind 有值）只计数。 */
  const monitorMessages: GroupTaskMonitorMessage[] = []
  let statusRowCount = 0
  let monitorBlock: GroupTaskMonitor | undefined
  /** 上一版写进记录的那句摘要：监看更新时沿用，不另造话术。 */
  let lastSummary = '进行中'
  /** 最近一句是谁说的（事实）：监看升级句与判停理由都用它。 */
  let lastSpeaker = ''
  /** 宿主 `room-progress` 的 speaking：有人在写就等于「还在跑」，不能收口（2026-12-13 真机）。 */
  let speakingNow: readonly string[] = []
  /** 一次判定：把记录 / 真消息 / 状态行 / 正在写的人 / 此刻 一次给全，出一个结论。 */
  const judgeNow = (status: 'running' | 'succeeded' | 'failed' | 'refused') =>
    judgeGroupTaskMonitor({
      record: { status, latestRevisionAt: new Date(progressAtMs).toISOString() },
      messages: monitorMessages,
      statusRows: statusRowCount,
      speaking: speakingNow,
      now: now(),
      stallMs: stallLimitMs
    })
  /**
   * 监看一步（用户 2026-12-14）：按事实更新三态；到阈值就**进群唤醒主理人**（@主理人）。
   *
   * 两条硬规矩：
   * 1. 只带事实（最近一句是谁、多久没有新进展、群名），不写「在等谁」「第 N 棒」「该你了」；
   * 2. 监看写的那一版记录**不算业务进展**（`progressAtMs` 不动），否则判定会自己把自己唤醒。
   */
  const pumpMonitor = async (): Promise<void> => {
    const judgement = judgeNow('running')
    const before = monitorBlock
    const block = monitorBlockOf({ judgement, ...(before === undefined ? {} : { previous: before }), now: now(), lastSpeaker })
    monitorBlock = block
    if (before?.state !== block.state) {
      deps.log?.('group-task-monitor', { workKey, state: block.state, reason: block.reason, lastProgressAt: block.lastProgressAt, escalationCount: block.escalationCount })
      const snapshot = snapshotOf(lastSummary)
      record(snapshot, { revision: recordedVersions + 1, status: 'running', actorKey: ledger.actorKeyOf(snapshot), object: ledger.objectOf(snapshot), summary: lastSummary, monitor: block })
      recordedVersions += 1
    }
    if (block.state !== 'stalled') return
    const decision = escalationDecisionOf({
      judgement, escalationCount: block.escalationCount, lastEscalatedAt: block.lastEscalatedAt, now: now()
    })
    if (!decision.escalate) {
      deps.log?.('group-task-escalation-skipped', { workKey, reason: decision.reason, escalationCount: block.escalationCount })
      return
    }
    const minutes = Math.max(1, Math.round((now() - progressAtMs) / 60_000))
    if (!supervisorAdded && supervisor.ok && deps.rooms.addMembers !== undefined) {
      supervisorAdded = true
      const added = await deps.rooms.addMembers({ roomId, memberIds: supervisor.members.map((member) => member.id) })
      if (!added.ok) deps.log?.('group-task-supervisor-add-failed', { workKey, reason: added.reason })
    }
    const posted = await deps.rooms.postMessage({ sessionId: roomId, text: escalationMessageOf({ roomName, lastSpeaker, minutes }) })
    /**
     * **没发出去就不算升级**（2026-12-14 真机：账面写「已升级 3 次」、群里 0 条）。
     * 失败只记原因（`lastEscalationError`），计数与时刻都不动，下一轮再试。
     */
    monitorBlock = posted.ok
      ? Object.freeze({ ...block, escalationCount: block.escalationCount + 1, lastEscalatedAt: new Date(now()).toISOString(), lastEscalationError: null })
      : Object.freeze({ ...block, lastEscalationError: posted.reason ?? 'escalation-post-failed' })
    deps.log?.('group-task-escalated', {
      workKey, count: monitorBlock.escalationCount, minutes, lastSpeaker, ok: posted.ok,
      ...(posted.ok ? {} : { reason: posted.reason ?? 'escalation-post-failed' })
    })
    const snapshot = snapshotOf(lastSummary)
    record(snapshot, { revision: recordedVersions + 1, status: 'running', actorKey: ledger.actorKeyOf(snapshot), object: ledger.objectOf(snapshot), summary: lastSummary, monitor: monitorBlock })
    recordedVersions += 1
  }
  const record = createRecordWithTokenRefresh({ record: deps.record, refresh: deps.refreshTokens })
  /** 还没开跑就失败（成员解析不到 / 步骤表不对）：如实回一句，不建群、不留痕。 */
  const notStarted = (detail: string): GroupTaskRun => notStartedRunOf(workflow, roomName, detail)
  /** 收口前回读整个房间重建 steps（证据在群里；规则与回落见 `dshGroupTaskReplay`）。 */
  const replaySteps = (roomId: string) =>
    replayStepsOf({ rooms: deps.rooms, roomId, specs: actors.specs, started, speakerOf, ...(workflow.markerStepOf === undefined ? {} : { markerStepOf: workflow.markerStepOf }) })
  /** 收口/结算判定前先落位已到的显式交付：同轮「终审提交 → 立即上报」快照也必须含终审。 */
  const applyPendingDeliveries = (): number => {
    const patch = applyGroupTaskDeliveries({ workKey, specs: actors.specs, slots, cursor, lastSeenAt, log: deps.log, ...(workflow.canReplaceStepOf === undefined ? {} : { canReplaceStepOf: workflow.canReplaceStepOf }) }); cursor = patch.cursor; if (patch.applied > 0) { progressAtMs = now(); lastActivityAt = progressAtMs }; return patch.applied }
  /** 收口：回读重建 steps → 写终态那条版本。失败也照样写，不装作没发生。 */
  const complete = async (partial: Readonly<{
    ok: boolean
    detail: string
    roomId: string
    stuckAt: GroupTaskRun['stuckAt']
    msFrom: number
  }>): Promise<GroupTaskRun> => {
    applyPendingDeliveries()
    if (partial.roomId !== '') {
      const replayed = await replaySteps(partial.roomId)
      if (replayed === null) {
        deps.log?.('group-task-progress-replay-failed', { workKey, roomId: partial.roomId })
      } else {
        // 回读只补现场空着的步、且只补到光标为止（重来与「退回还没重跑」都不许被回读盖成已跑过）。
        for (let index = 0; index < replayed.length; index += 1) {
          const step = replayed[index]
          if (step !== undefined && slots[index] === undefined && (redos === 0 || index <= cursor)) slots[index] = step
        }
      }
    }
    // 收口即注销：这一单结束后再来的提交回「认不出这单」，不写进已结束的记录。
    endGroupTaskDeliveries(workKey); unregisterGroupTaskRedoPending(workKey)
    const run: GroupTaskRun = Object.freeze({
      workKey,
      workflow,
      roomId: partial.roomId,
      roomName,
      steps: Object.freeze([...compact()]),
      ok: partial.ok,
      detail: partial.detail,
      seconds: elapsed(),
      nudges,
      redos,
      redoSteps: Object.freeze([...redoSteps]),
      stuckAt: partial.stuckAt
    })
    const final = ledger.finalOf(run)
    // 终态一写，监看就定格在 settled：此后不再扫、不再升级（用户 2026-12-14）。
    const settledMonitor = monitorBlockOf({
      judgement: judgeNow(final.status),
      ...(monitorBlock === undefined ? {} : { previous: monitorBlock }),
      now: now(),
      lastSpeaker
    })
    monitorBlock = settledMonitor
    record(run, {
      // 没写过 running（建群/点名就没成）时，这一条就是第 1 版。
      revision: recordedVersions + 1,
      status: final.status,
      actorKey: ledger.actorKeyOf(run),
      object: ledger.objectOf(run),
      summary: final.summary,
      monitor: settledMonitor
    })
    return run
  }
  const resolved = await resolveMemberIds(deps.rooms, members)
  if (!resolved.ok) return notStarted(resolved.detail)
  const late = await resolveLateJoinerMembers(deps.rooms, workflow)
  if (!late.ok) return notStarted(late.detail)
  // 步骤表为空/步骤里的人不在成员表：不建群不留痕直接说清。带 resolveActor 时占位不在成员表属正常。
  if (specs.length === 0) return notStarted('没有可执行的步骤（workflow.steps 为空）')
  // 步骤里的人要在成员表里（id 或名字命中其一即算）；后加进群的人放过——判据在 members 模块一处。
  const unknownActor = workflow.resolveActor === undefined ? specs.find((spec) => !stepActorKnown(workflow, resolved.members, spec.actor)) : undefined
  if (unknownActor !== undefined) return notStarted(`步骤里的成员不在成员表：${unknownActor.actor.name}`)
  const cardIssue = taskCardIssueOf(workflow); if (cardIssue !== null) return notStarted(cardIssue)
  /** 监工只在升级时临时拉群（R3a：不再建群就进）；不算任何一棒。 */
  const supervisor = await resolveMemberIds(deps.rooms, [{ id: '', name: CHIEF_NAME }])
  if (!supervisor.ok) deps.log?.('group-task-supervisor-not-found', { workKey, detail: supervisor.detail })
  const supervisorIds = new Set(supervisor.ok ? supervisor.members.map((member) => member.id) : [])
  const stepActors = actors.specs.map((spec) => spec.actor)
  const roomMembers = resolved.members.filter((member) => !supervisorIds.has(member.id)
    || stepActors.some((actor) => actor.name === member.name || (actor.id !== '' && actor.id === member.id)))
  const roomMemberIds = [...new Set([
    ...roomMembers.map((member) => member.id),
    ...late.members.map((member) => member.id),
  ])]
  const created = await deps.rooms.createRoom({ name: roomName, members: roomMemberIds })
  if (!created.ok) {
    return await complete({ ok: false, detail: `建群失败：${created.reason}`, roomId: '', stuckAt: { who: lead.name, step: '建群' }, msFrom: started })
  }
  const roomId = created.value.roomId
  /** 这一单此刻的样子（中间版本、解析钩子、等待判定都复用它）。 */
  const snapshotOf = (detail: string, ok = false, withCursor = true): GroupTaskRun => Object.freeze({
    workKey, workflow, roomId, roomName, steps: Object.freeze([...compact()]), ok, detail,
    seconds: elapsed(), nudges, redos, redoSteps: Object.freeze([...redoSteps]),
    ...(withCursor && cursor < specs.length ? { cursor } : {}),
    stuckAt: null
  })
  const pendingRunNow = (): GroupTaskRun => pendingGroupTaskRunOf({ workKey, workflow, roomId, roomName, specs: actors.specs, slots, cursor, lastSeenAt, elapsedSeconds: elapsed(), nudges, redos, redoSteps })
  const redoPendingNow = (): GroupTaskRedoPending | undefined => {
    if (ledger.redoPending === undefined) return undefined
    try { return ledger.redoPending(pendingRunNow()) } catch { return undefined }
  }
  registerGroupTaskRedoPending(workKey, redoPendingNow)
  /** §9.50：failed 上报与 redo pending 冲突时优先 redo（丢弃旧上报并退回改稿）；其他 finish 照常收口。 */
  const finishOrKeepRedo = async (finish: GroupTaskFinish): Promise<GroupTaskRun | undefined> => {
    const redo = finish.status === 'failed' ? redoPendingNow() : undefined
    if (redo === undefined) return await finishNow(finish)
    discardReportedFinishForRedo(workKey)
    deps.log?.('group-task-finish-ignored-redo-pending', { workKey, step: redo.stepIndex, reason: finish.detail })
    if (redo.stepIndex >= 0 && redo.stepIndex < specs.length && cursor > redo.stepIndex) await applyRedoOf(redo.stepIndex, redo.reason)
    return undefined
  }
  const wakeAt = async (target: number): Promise<void> => {
    if (workflow.wakeNextStep === undefined || target >= actors.specs.length) return
    const next = actors.specs[target]
    if (next === undefined) return
    const actor = next.actor
    const nextBotId = [...resolved.members, ...late.members].find((member) => (actor.id !== '' && member.id === actor.id) || member.name === actor.name)?.id ?? ''
    await wakeNextStepOf({ workflow, run: snapshotOf('进行中'), stepIndex: target, next, nextBotId, rooms: deps.rooms, seedTexts, ...(deps.log === undefined ? {} : { log: deps.log }) })
  }
  wakeAtRef = wakeAt
  const maybeWake = async (): Promise<void> => {
    if (cursor <= wokenCursor) return
    wokenCursor = cursor
    await wakeAt(cursor)
  }
  const noteRunning = (detail: string): void => {
    lastSummary = detail
    const snapshot = snapshotOf(detail)
    record(snapshot, {
      revision: recordedVersions + 1, status: 'running', actorKey: ledger.actorKeyOf(snapshot), object: ledger.objectOf(snapshot), summary: detail,
      ...(monitorBlock === undefined ? {} : { monitor: monitorBlock })
    })
    recordedVersions += 1
  }
  // 设公告：谁、交什么、怎么接力——公告只写任务卡，不写行为规矩（行为规矩在各自 instructions 里）。
  await deps.rooms.updateRoom({ roomId, notice: noticeOf(workflow, resolved.members) })
  /** 开场前先落一版「进行中」：读者点进去就能看见这一单已经开跑了；然后写「群已建好、已点名第一棒」。 */
  noteRunning('进行中')
  noteRunning(`群已建好，已点名 ${lead.name}`)
  const opener = await deps.rooms.postMessage({ sessionId: roomId, text: `@${lead.name} ${workflow.goal}` })
  if (!opener.ok) {
    return await complete({ ok: false, detail: `点名失败：${opener.reason}`, roomId, stuckAt: { who: lead.name, step: '点名' }, msFrom: started })
  }
  const memberById = new Map(resolved.members.map((member) => [member.id, member.name]))
  const order = resolved.members.map((member) => member.name)
  const seenRows = new Set<string>()
  const recentSaid: string[] = []
  let lastSaidAt = now(), assigned = '' // assigned：最近一次被 @ 的人（只有它能接走当前棒）
  /** `progress` 连续读失败次数（读不到群＝立刻收口，不怪 bot）。 */
  let failedPolls = 0
  const speakerOf = (row: unknown): string => speakerOfRow(row, memberById)
  let lastSettleReason = ''
  /** 上一轮「谁在写」的签名：变了才更新中间版本，别每 1.5 秒重写一行。 */
  let lastSpeakingKey = ''
  /** 第几轮：末步（审稿）第二次以后开口就进下一轮。 */
  let round = 1
  const finishNow = (finish: GroupTaskFinish): Promise<GroupTaskRun> => (applyPendingDeliveries(), unregisterGroupTaskRedoPending(workKey), endGroupTaskDeliveries(workKey), finishWithOf({ run: snapshotOf('进行中', false, false), finish, ledger, push: deps.push, record, revision: recordedVersions + 1, log: deps.log }))
  for (;;) {
    let pendingApplied = applyPendingDeliveries(); const businessFinish = ledger.finish?.(snapshotOf('进行中'))
    if (businessFinish !== undefined) { const finished = await finishOrKeepRedo(businessFinish); if (finished !== undefined) return finished }
    const waitEnd = now() + deadlineMs
    let progressed = false
    while (now() < waitEnd) {
      await sleep(pollMs)
      // 轮询窗口中间也看一次上报（2026-12-14 真机：19:27:43 已受理，却等到 19:30:43 窗口走完才收口）。
      pendingApplied += applyPendingDeliveries()
      const reportedFinish = ledger.finish?.(snapshotOf('进行中'))
      if (reportedFinish !== undefined) { const finished = await finishOrKeepRedo(reportedFinish); if (finished !== undefined) return finished }
      const progress = await deps.rooms.progress(roomId)
      if (!progress.ok) {
        // 读不到群：连续 3 次就收口写「读不到群」，不判 bot 没干。
        failedPolls += 1
        if (failedPolls >= 3) {
          return await complete({ ok: false, detail: `读不到群：${progress.reason}`, roomId, stuckAt: { who: '群', step: '读群' }, msFrom: started })
        }
        continue
      }
      failedPolls = 0
      // 占位写手：每轮先按当前进度解析一次（第 0 步交了就换真名；解析一条冻结一条，不许中途换人）。
      actors.resolve(snapshotOf('进行中'))
      // 显式提交优先：这一轮有人调了 submit_delivery，就直接落位推进，不等群里那句话。
      pendingApplied += applyPendingDeliveries()
      const submitted = pendingApplied; pendingApplied = 0
      await maybeWake()
      speakingNow = speakingNamesOf(progress.value.flatMap((entry) => entry.speaking), memberById, order)
      if (speakingNow.length > 0) { lastActivityAt = now()
        const speakingKey = speakingNow.join('|')
        if (speakingKey !== lastSpeakingKey) {
          lastSpeakingKey = speakingKey
          noteRunning(runningDetailOf(round, speakingNow))
        }
      } else {
        lastSpeakingKey = ''
      }
      const said = progress.value.flatMap((entry) => entry.replies)
      const observedAt = now()
      let fresh = 0
      for (const row of said) {
        if (seedTexts.has(textOf(row).trim())) continue
        const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
        const speaker = speakerOf(row)
        const progressRow = progressRowLogOf(row, speaker) // 同一行只打一次（见 progressRowLogOf）
        if (!seenRows.has(progressRow.key)) { lastActivityAt = observedAt; deps.log?.('group-task-progress-row', { workKey, ...progressRow.fields, observedAt: new Date(observedAt).toISOString() }) }
        // 状态行（kind 有值）不算消息：只计数，判「有人在推进」时不看它们（用户 2026-12-14）。
        if (!isRealMessage(row)) { seenRows.add(progressRow.key); statusRowCount += 1; continue }
        if (speaker === '') continue
        // 监看要的是结构与时刻：正文长度、有没有交付标记；写的是什么不看（零处理原则）。
        // 监工（主理人）的话不算交付，也不能算进展——它是被唤醒后去催人的，不是干活的。
        if (speaker !== CHIEF_NAME) {
          monitorMessages.push({
            at: new Date(observedAt).toISOString(),
            speaker,
            textLength: textOf(row).trim().length,
            deliveryMarked: workflow.markerStepOf?.(textOf(row)) !== undefined
          })
          if (monitorMessages.length > 30) monitorMessages.shift()
        }
        // 同一行被反复读到不算「有人发言」（否则静默永远不成立、循环永不收口）：与日志同一个键。
        const rowKey = progressRow.key
        if (seenRows.has(rowKey)) continue
        seenRows.add(rowKey)
        lastSpeaker = speaker
        lastSaidAt = observedAt
        const mentioned = mentionTargetOf(textOf(row)); if (mentioned !== '') assigned = mentioned
        recentSaid.push(`${speaker}：${textOf(row).slice(0, 80)}`)
        if (recentSaid.length > 3) recentSaid.shift()
        if (speaker === CHIEF_NAME) continue
        // 归哪一步由**步骤表**决定，不由谁先说话决定（2026-12-13 用户定）；别人插话不算任何一棒。
        // 认步：先认首行固定标记（按标记落位，允许落空位/前面的步），认不到才回落 actor 顺序。
        const marked = workflow.markerStepOf?.(textOf(row))
        const markedIndex = marked === undefined ? -1 : actors.specs.findIndex((spec) => stepNameOf(spec).startsWith(marked))
        const byOrder = markedIndex < 0
        if (workflow.wakeNextStep !== undefined) continue // §9.39.3：R2 群消息（含带标记）只进监看，只认显式 submit；marker/byOrder 只留给旧工作流
        const target = byOrder ? stepIndexFor(actors.specs, cursor, speaker, assigned) : markedIndex
        if (target < 0) continue
        if (!byOrder) {
          // §9.35：带标记的消息只归该棒执行者；主理人/别棒带错标记的派工、催交、交接话不写入/覆盖这一棒。
          const expectedActor = actors.specs[target]?.actor.name ?? ''
          if (speaker !== expectedActor) {
            deps.log?.('step-marked-speaker-mismatch', { workKey, step: target, actor: speaker, expected: expectedActor })
            continue
          }
        }
        if (byOrder && slots[target] !== undefined) { deps.log?.('step-matched-by-order-skipped', { workKey, step: target, actor: speaker }); continue }
        if (byOrder && workflow.markerStepOf !== undefined) deps.log?.('step-matched-by-order', { workKey, step: target, actor: speaker })
        const nextStep = stepOfRow(actors.specs, target, speaker, textOf(row), observedAt, observedAt - lastSeenAt)
        const previous = slots[target]
        if (previous !== undefined && workflow.canReplaceStepOf !== undefined
          && !workflow.canReplaceStepOf({ spec: actors.specs[target]!, previous, next: nextStep })) {
          const noted = noteGroupDelivery(workKey, { step: nextStep })
          slots[target] = Object.freeze({ ...previous, submissions: noted.submissions })
          deps.log?.('step-overwrite-skipped', { workKey, step: target, actor: speaker })
          continue
        }
        if (target === specs.length - 1 && slots[target] !== undefined) round += 1
        // 回落也记一条历史（via:'group'），与显式提交同一份，详情能看出这一棒交了几次。
        slots[target] = noteGroupDelivery(workKey, { step: nextStep })
        lastSeenAt = observedAt
        cursor = advanceOf(actors.specs, cursor, slots)
        await maybeWake()
        // 第 ⓪ 步一交就当场定写手（占位不匹配任何人）：同一批消息里的写手那一棒也能立刻认出来。
        if (cursor > 0) actors.resolve(snapshotOf('进行中'))
        fresh += 1
      }
      if (fresh > 0 || submitted > 0) {
        progressed = true
        progressAtMs = observedAt; lastActivityAt = observedAt
        // 提前结束（第 ① 步驳回）：业务判到此为止就立刻收口，不再等后面的步。
        if (cursor < specs.length) {
          const early: GroupTaskRun = snapshotOf('通过', true)
          if (ledger.settledEarly?.(early) === true) {
            return await complete({ ok: true, detail: '通过', roomId, stuckAt: null, msFrom: started })
          }
        }
        // 第一棒开口就更新一句，读者在殿里能看到记录自己往前走（不等收口）。
        if (cursor === 1) noteRunning(`${compact()[0]?.actor ?? ''} 已交，等它把活交给下一位`)
        break
      } else {
        const auto = groupTaskAutoFailOf({ workKey, lastActivityAt, now: observedAt, speaking: speakingNow.length > 0, waiting: actors.specs[cursor], ledger, snapshot: snapshotOf('进行中') })
        if (auto !== undefined) return auto.kind === 'finish' ? await finishNow(auto.finish) : await complete({ ok: false, detail: auto.detail, roomId, stuckAt: auto.stuckAt, msFrom: started })
      }
    }
    if (cursor >= specs.length) {
      /**
       * 走完一轮**不等于**做完（2026-12-13 真机：审稿打回三处、写手正在改，平台却判失败并推了手机）。
       * 先问业务「结算了吗」；没结算就继续等下一版——不收口、不推、不写终态。
       */
      applyPendingDeliveries()
      const snapshot: GroupTaskRun = snapshotOf('进行中')
      const settlement = settlementOf(ledger, snapshot)
      // 业务让「回第 N 步重来」：清空那步及之后、把光标拨回去（复核不过 / 审稿打回都走这条）。
      if (settlement.redo !== undefined && settlement.redo >= 0 && settlement.redo < specs.length) {
        await applyRedoOf(settlement.redo, settlement.reason)
        continue
      }
      /**
       * **业务说完了就是完了**（2026-12-14 用户：审过之后还有下文）：`settled === true` 立刻收口，
       * **不看** `speakingNow`——那是被旧催办叫醒的旁听者在说话，与这一单无关。
       * 结束与否由业务判据定（内容齐＋审稿结论＋回执口径），运行时只照办。
       * `speakingNow` 只用于「还没结算时别急着判失败」，不许否决已成立的业务结论。
       */
      if (settlement.settled) {
        return await complete({ ok: true, detail: '通过', roomId, stuckAt: null, msFrom: started })
      }
      const reason = settlement.reason ?? '业务判据还没满足'
      const lastActorName = actors.specs.map((spec) => spec.actor.name).at(-1) ?? '收尾'
      // 先查群再判：有人在写、或最近刚有新消息，就一律继续等，只更新中间版本。
      const writing = speakingNow.length > 0
      const quietMs = now() - lastSaidAt
      if (writing) {
        const speakingKey = speakingNow.join('|')
        if (speakingKey !== lastSpeakingKey) {
          lastSpeakingKey = speakingKey
          noteRunning(runningDetailOf(round, speakingNow, elapsed()))
        }
      } else if (reason !== lastSettleReason && quietMs < stallLimitMs) {
        lastSettleReason = reason
        const waitingName = actors.specs[cursor] === undefined ? '下一步' : stepNameOf(actors.specs[cursor])
        noteRunning(`还在跑：等 ${waitingName} 的下一步（还没结算：${reason}）`)
      }
      /**
       * 静默到阈值**不再直接判死**（用户 2026-12-14）：先按综合判定进 stalled，进群唤醒主理人；
       * 只有兜底上限才收口。判定函数是纯的（记录 / 真消息 / 状态行 / 谁在写 / 此刻一起喂）。
       */
      await pumpMonitor()
      // 兜底上限：唯一按总时长收口的地方，detail 明确写「兜底上限」。
      if (now() - started >= hardLimitMs) {
        return await complete({ ok: false, detail: `到了兜底上限 ${String(Math.round(hardLimitMs / 60_000))} 分钟，还没结算：${reason}（最后一句是 ${lastSpeaker}）`, roomId, stuckAt: { who: lastActorName, step: '未结算' }, msFrom: started })
      }
      continue
    }
    if (progressed) continue
    /**
     * 没人开口：运行时**不往群里发任何催办**（用户 2026-12-14：守护归通用那条线巡检，本层只暴露状态）。
     * 只做两件机制上的事：把只读状态写日志给巡检取；业务认输或通用静默到上限就收口（判定在 settlement）。
     */
    const waitingSpec = actors.specs[cursor]
    const who = waitingSpec?.actor.name ?? ''
    const stepCn = waitingSpec === undefined ? '收尾' : stepNameOf(waitingSpec)
    const quietMs = now() - lastSaidAt
    deps.log?.('group-task-waiting', { workKey, who, step: stepCn, quietMs, nudges, lastSpeaker, recent: recentSaid }); applyPendingDeliveries()
    const verdict = settlementOf(ledger, snapshotOf('进行中'))
    // §9.23 redo 在等待轮询里就要及时生效（缺项/审卡不过不必等下一棒交稿才退回）。
    if (verdict.redo !== undefined && verdict.redo >= 0 && verdict.redo < cursor) {
      await applyRedoOf(verdict.redo, verdict.reason)
      continue
    }
    // 静默到阈值**不再在运行时收口**（用户 2026-12-14）：进 stalled → 进群唤醒主理人；只有兜底上限才判失败。
    // 这里只留业务认输（giveUp）这一个当场收口的理由，所以把静默上限传成无穷。
    const decision = waitingDecisionOf({
      who, step: stepCn, quietMs, stallMs: Number.POSITIVE_INFINITY,
      speaking: speakingNow.length > 0,
      ...(verdict.giveUp === true && verdict.reason !== undefined ? { giveUpReason: verdict.reason } : {})
    })
    if (decision.kind === 'close') {
      return await complete({ ok: false, detail: decision.detail, roomId, stuckAt: { who: who === '' ? '收尾' : who, step: stepCn }, msFrom: started })
    }
    // 没人开口时也照样按事实更新监看：到阈值就进群唤醒主理人（它去看上下文决定催谁）。
    await pumpMonitor()
    /**
     * 唯一例外：等的人**根本不在群里**（后加进群的那位，初判后应由主理人拉进来）。
     * 平台 @ 他也唤不醒、等下去没有意义：升级已发（上面 pumpMonitor），这里按事实收口并写清原因。
     */
    // 兜底上限：静默到阈值先升级（上面 pumpMonitor 已进群唤醒主理人），只有总时长到上限才收口，且写明是兜底。
    if (now() - started >= hardLimitMs) {
      const quietDetail = waitingDecisionOf({ who, step: stepCn, quietMs, stallMs: stallLimitMs, speaking: false })
      const quietReason = quietDetail.kind === 'close'
        ? quietDetail.detail
        : `静默 ${String(Math.max(1, Math.round(quietMs / 60_000)))} 分钟没人接着交`
      const cap = `已经到了兜底上限 ${String(Math.round(hardLimitMs / 60_000))} 分钟`
      const detail = `${quietReason}；${cap}`
      return await complete({ ok: false, detail, roomId, stuckAt: { who: who === '' ? '收尾' : who, step: stepCn }, msFrom: started })
    }
    continue
  }
}
