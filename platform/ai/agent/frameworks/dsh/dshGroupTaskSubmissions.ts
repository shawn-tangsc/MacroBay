/**
 * 显式交付提交处（用户 2026-12-14：「不能时候自己去聊天记录里面找啊」「也可以多次提交多次覆盖」）。
 *
 * 根因：一棒的交付原来是**从群里那段话认出来的**——先认首行标记，认不到就按 actor 顺序猜。
 * 猜错就是今晚那些活：选观点记成初判、正文永远等不到、整单不收口。现在改成角色**显式提交**：
 * 谁交的、什么时候、哪一步、原文与结构化字段，提交那一刻就写下。
 *
 * 五条边界：
 * ```
 * ① 只有一条提交通道：`submit_delivery` → 本模块；运行时只从这里读，不另开第二条。
 * ② 可覆盖、必留历史：同一步能交多次（改稿、退回重交是常态），当前版取最后一次，前面每条都留着。
 * ③ 只挡逐字相同的重试：同单同一步内容一字不差 → already-submitted，不新增历史、不刷版本。
 * ④ 乱序拒绝：只有**当前该交的那一步**能写（退回后光标指回那一步，自然也放行），其余 step-not-expected。
 * ⑤ 群消息降级为回落：没有提交时仍按首行标记认（过渡期不卡），那条也记一条 via:'group' 的历史。
 * ```
 *
 * 只放内存：与本进程的群任务同寿命（进程重启＝这一单已经没了，工具会如实回「认不出这单」）。
 */
import { advanceOf, stepNameOf } from './dshGroupTaskSteps.ts'
import type { GroupTaskStep, GroupTaskStepSpec } from './dshGroupTaskRuntime.ts'

/** 一次交付提交（改稿、退回重交都留一条；只挡逐字相同的重试）。 */
export type GroupTaskStepSubmission = Readonly<{
  who: string
  at: string
  content: string
  contentHash: string
  round: number | null
  /** 从哪来：显式工具提交，还是过渡期按群消息标记回落。 */
  via: 'submit' | 'group'
}>

/** 一步交过的东西：字段与历史（当前版＝历史最后一条）。 */
export type GroupTaskStepDelivery = Readonly<{
  step: string
  fields?: Readonly<Record<string, unknown>>
  history: readonly GroupTaskStepSubmission[]
}>

export type RunningGroupTaskOrder = Readonly<{
  workKey: string
  stepNames: readonly string[]
  /** 当前该交的那一步（光标指到的步骤名）；步骤都交了就是最后一步（改稿仍可交）。 */
  currentStep: string
  /** §9.42：实际参与的步骤执行者（去重；报 failed 的「全员/负责人」判据用）。 */
  actors?: readonly string[]
  /** §9.42：负责人（第 0 棒执行者，巳蛇）；由它直接报 failed 即收口。 */
  lead?: string
}>

/** §9.42 结构拒绝闭集（瞬时/网络/工具超时不在此列；unknown-order/duplicate 不计）。 */
export type SubmitRejectReason = 'step-not-expected' | 'content-empty' | 'invalid-shape'

/** 同一 running 单、同一当前等待棒的连续结构拒绝计数（内存，不落库；成功交付/换棒/redo 清）。 */
export type GroupTaskRejection = Readonly<{
  count: number
  step: string
  reason: SubmitRejectReason
  at: number
}>

/** §9.42 A126 第 4 条：平台可识别的确定性终态阻塞（不是人工 giveUp；不可重试才记）。 */
export type GroupTaskTerminalBlockCode = 'platform-not-wired'

export type GroupTaskTerminalBlock = Readonly<{
  code: GroupTaskTerminalBlockCode
  /** 人话原因；空时由自动失败查码表的固定文案。 */
  reason: string
  at: number
}>

type LogFn = (event: string, fields?: Record<string, unknown>) => void

type Running = {
  stepNames: readonly string[]
  whoOf: readonly string[]
  cursorOf: () => number
  deliveries: Map<string, { fields?: Readonly<Record<string, unknown>>; history: GroupTaskStepSubmission[] }>
  rejection?: GroupTaskRejection
  terminalBlock?: GroupTaskTerminalBlock
}

const running = new Map<string, Running>()

/** 内容指纹只用来判「一字不差的重试」，不做去重语义（真重交是不同的字）。 */
function contentHashOf(text: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/** 开跑时登记：步骤名、每步的真名、以及**光标只读钩子**（工具据此拒乱序，运行时不维护第二份进度）。 */
export function beginGroupTaskDeliveries(
  workKey: string,
  specs: readonly GroupTaskStepSpec[],
  cursorOf: () => number
): void {
  running.set(workKey, {
    stepNames: specs.map((spec) => stepNameOf(spec)),
    whoOf: specs.map((spec) => spec.actor.name),
    cursorOf,
    deliveries: new Map()
  })
}

/** 收口时注销：之后再来提交就回「认不出这单」（不写进一单已经结束的记录）。 */
export function endGroupTaskDeliveries(workKey: string): void {
  running.delete(workKey)
}

/** §9.42：记一次结构拒绝（同一棒连续累加，换棒重新计 1；只记内存）。 */
export function noteSubmitRejected(input: Readonly<{ workKey: string; reason: SubmitRejectReason; at?: number }>): GroupTaskRejection | undefined {
  const order = running.get(input.workKey)
  if (order === undefined) return undefined
  const step = currentStepOf(order)
  const previous = order.rejection
  const count = previous !== undefined && previous.step === step ? previous.count + 1 : 1
  const next: GroupTaskRejection = Object.freeze({ count, step, reason: input.reason, at: input.at ?? Date.now() })
  order.rejection = next
  return next
}

/** §9.42：当前连续拒绝计数（自动判失败只看这一份；没有返回 undefined）。 */
export function groupTaskRejectionOf(workKey: string): GroupTaskRejection | undefined {
  const rejection = running.get(workKey)?.rejection
  return rejection === undefined ? undefined : Object.freeze({ ...rejection })
}

/** §9.42：成功交付/换棒/redo 清零。 */
export function resetGroupTaskRejection(workKey: string): void {
  const order = running.get(workKey)
  if (order !== undefined) { order.rejection = undefined; order.terminalBlock = undefined }
}

/** §9.42 A126 #4：记一次平台确定性终态阻塞（只能由平台/校验终态错误调用；瞬时/可重试不记）。 */
export function noteGroupTaskTerminalBlock(input: Readonly<{ workKey: string; code: GroupTaskTerminalBlockCode; reason?: string; at?: number }>): GroupTaskTerminalBlock | undefined {
  const order = running.get(input.workKey)
  if (order === undefined) return undefined
  const block: GroupTaskTerminalBlock = Object.freeze({
    code: input.code,
    reason: (input.reason ?? '').trim(),
    at: input.at ?? Date.now()
  })
  order.terminalBlock = block
  return block
}

/** §9.42 A126 #4：当前单是否已有平台确定性终态阻塞信号。 */
export function groupTaskTerminalBlockOf(workKey: string): GroupTaskTerminalBlock | undefined {
  const block = running.get(workKey)?.terminalBlock
  return block === undefined ? undefined : Object.freeze({ ...block })
}

/** 当前该交的那一步（光标越界时取最后一步：收口前那一棒仍能改稿重交）。 */
export function currentStepOf(order: Running): string {
  const index = Math.min(Math.max(order.cursorOf(), 0), order.stepNames.length - 1)
  return order.stepNames[index] ?? ''
}

/** 现在还在跑的单（工具解析单号用；不收口不消失）。 */
export function runningGroupTaskOrders(): readonly RunningGroupTaskOrder[] {
  return [...running.entries()].map(([workKey, order]) => ({
    workKey,
    stepNames: order.stepNames,
    currentStep: currentStepOf(order),
    actors: Object.freeze([...new Set(order.whoOf.filter((name) => name.trim() !== ''))]),
    lead: order.whoOf[0] ?? ''
  }))
}

/** 这一步的真名（「谁交的」；显式提交拿不到调用者身份，取该步应交付的人，不编第三方）。 */
export function stepActorNameOf(workKey: string, step: string): string | undefined {
  const order = running.get(workKey)
  const index = order?.stepNames.indexOf(step) ?? -1
  return index < 0 ? undefined : order!.whoOf[index]
}

export type SubmitDeliveryResult =
  | Readonly<{ ok: true; duplicate: false; step: string; who: string; at: number; attempt: number }>
  | Readonly<{ ok: true; duplicate: true; step: string; who: string; at: number; attempt: number }>
  | Readonly<{
    ok: false
    reason: 'unknown-order' | 'step-not-expected' | 'already-submitted' | 'content-empty'
    /** 现在该交哪一步（step-not-expected 时给模型看，不猜）。 */
    expected?: string
  }>

/**
 * 提交一棒的交付。规则：可覆盖（后交覆盖前交）、必留历史、只挡逐字相同的重试、乱序拒绝。
 */
export function submitGroupTaskDelivery(input: Readonly<{
  workKey: string
  step: string
  content: string
  fields?: Readonly<Record<string, unknown>>
  at?: number
}>): SubmitDeliveryResult {
  const order = running.get(input.workKey)
  if (order === undefined) return { ok: false, reason: 'unknown-order' }
  const content = input.content.trim()
  if (content === '') {
    noteSubmitRejected({ workKey: input.workKey, reason: 'content-empty' })
    return { ok: false, reason: 'content-empty' }
  }
  const index = order.stepNames.indexOf(input.step)
  const expected = currentStepOf(order)
  if (index < 0) {
    noteSubmitRejected({ workKey: input.workKey, reason: 'step-not-expected' })
    return { ok: false, reason: 'step-not-expected', expected }
  }
  /**
   * 窗口规则只有一条（用户 2026-12-14 真机：标题那一槽先被「三候选」占掉，成品行 `【标题】` 迟到，
   * 被当成跳步拒了，标题因此没进记录）：**过去的步可以补、可以覆盖，未来的步不许抢。**
   * 光标不在这里动——推进仍由 `advanceOf` 按步骤表算，补交只换内容。
   */
  const cursor = Math.max(0, Math.min(order.cursorOf(), order.stepNames.length - 1))
  if (index > cursor) {
    noteSubmitRejected({ workKey: input.workKey, reason: 'step-not-expected' })
    return { ok: false, reason: 'step-not-expected', expected }
  }
  const who = order.whoOf[index] ?? ''
  const hash = contentHashOf(content)
  const delivery = order.deliveries.get(input.step)
  const last = delivery?.history.at(-1)
  if (last !== undefined && last.contentHash === hash) {
    // 一字不差的重复调用：回既有结果，不新增历史、不刷版本（模型重试刷不出新版本）。
    return { ok: true, duplicate: true, step: input.step, who: last.who, at: Date.parse(last.at), attempt: delivery!.history.length }
  }
  const at = input.at ?? Date.now()
  const fields = input.fields === undefined ? undefined : Object.freeze({ ...input.fields })
  const round = typeof fields?.round === 'number' ? fields.round : null
  const entry: GroupTaskStepSubmission = Object.freeze({
    who,
    at: new Date(at).toISOString(),
    content,
    contentHash: hash,
    round,
    via: 'submit'
  })
  const history = [...(delivery?.history ?? []), entry]
  order.deliveries.set(input.step, {
    ...(fields === undefined ? (delivery?.fields === undefined ? {} : { fields: delivery.fields }) : { fields }),
    history
  })
  order.rejection = undefined
  order.terminalBlock = undefined
  return { ok: true, duplicate: false, step: input.step, who, at, attempt: history.length }
}

/** 过渡期回落认步：群里那句话也算一条历史（via:'group'），与显式提交同一份历史里排队。 */
export function noteGroupDelivery(
  workKey: string,
  step: Readonly<{ step: GroupTaskStep; }>
): GroupTaskStep {
  const order = running.get(workKey)
  const index = order?.stepNames.indexOf(step.step.name) ?? -1
  if (index < 0) return step.step
  const hash = contentHashOf(step.step.data.trim())
  const delivery = order!.deliveries.get(step.step.name)
  const last = delivery?.history.at(-1)
  // 同内容已有 submit（R2：交付只走 submit_delivery，群里可能还发一条同文回声）或连续同文群消息：
  // 不追加第二笔历史，`subs` 才是真交付次数。
  if (last !== undefined && last.contentHash === hash) {
    return Object.freeze({ ...step.step, submissions: Object.freeze([...delivery!.history]) })
  }
  const entry: GroupTaskStepSubmission = Object.freeze({
    who: step.step.actor,
    at: step.step.at,
    content: step.step.data.trim(),
    contentHash: hash,
    round: null,
    via: 'group' as const
  })
  const history = [...(delivery?.history ?? []), entry]
  order!.deliveries.set(step.step.name, {
    ...(delivery?.fields === undefined ? {} : { fields: delivery.fields }),
    history
  })
  return Object.freeze({ ...step.step, submissions: Object.freeze([...history]) })
}

/** 这一单每步现在的样子（当前版＝历史最后一条）。 */
export function groupTaskDeliveriesOf(workKey: string): readonly GroupTaskStepDelivery[] {
  const order = running.get(workKey)
  if (order === undefined) return []
  return [...order.deliveries.entries()].map(([step, value]) => ({
    step,
    ...(value.fields === undefined ? {} : { fields: value.fields }),
    history: Object.freeze([...value.history])
  }))
}

/** 业务让「回第 N 步重来」：那几步的旧交付要一起撤掉，否则旧交付会立刻把空位填回去。 */
export function forgetGroupTaskDeliveries(workKey: string, stepNames: readonly string[]): void {
  const order = running.get(workKey)
  if (order === undefined) return
  for (const name of stepNames) order.deliveries.delete(name)
  order.rejection = undefined
  order.terminalBlock = undefined
}

/**
 * 把这一单的显式交付落进步骤表（运行时每轮调一次）：认步只按**步骤名**（路由，不是内容审查），
 * 落位允许落空位，落完按同一套 `advanceOf` 推进光标。已经落过的同一步不再算新进展。
 */
export function applyGroupTaskDeliveries(input: Readonly<{
  workKey: string
  specs: readonly GroupTaskStepSpec[]
  slots: (GroupTaskStep | undefined)[]
  cursor: number
  lastSeenAt: number
  canReplaceStepOf?: (input: Readonly<{ spec: GroupTaskStepSpec; previous: GroupTaskStep; next: GroupTaskStep }>) => boolean
  log?: LogFn | undefined
  /** §9.50：只读快照（克隆 slots 调用）——不推进/不清拒绝计数/不清终态阻塞。 */
  readOnly?: boolean
}>): Readonly<{ cursor: number; applied: number }> {
  let applied = 0
  for (const delivery of groupTaskDeliveriesOf(input.workKey)) {
    const latest = delivery.history.at(-1)
    if (latest === undefined || latest.via !== 'submit') continue
    const index = input.specs.findIndex((spec) => stepNameOf(spec) === delivery.step)
    if (index < 0) continue
    const existed = input.slots[index]
    if (existed !== undefined && existed.data === latest.content && existed.at === latest.at) continue
    const nextStep = Object.freeze({
      at: latest.at,
      actor: input.specs[index]!.actor.name,
      name: delivery.step,
      data: latest.content,
      ms: Math.max(0, Date.parse(latest.at) - input.lastSeenAt),
      index,
      ...(delivery.fields === undefined ? {} : { fields: delivery.fields }),
      submissions: Object.freeze([...delivery.history])
    })
    if (existed !== undefined && existed.submissions?.some((entry) => entry.via === 'submit'
      && entry.at === latest.at && entry.who === latest.who && entry.content === latest.content)) continue
    if (existed !== undefined && input.canReplaceStepOf !== undefined
      && !input.canReplaceStepOf({ spec: input.specs[index]!, previous: existed, next: nextStep })) {
      input.slots[index] = Object.freeze({ ...existed, submissions: Object.freeze([...delivery.history]) })
      input.log?.('group-task-delivery-overwrite-skipped', { workKey: input.workKey, step: index, name: delivery.step })
      continue
    }
    input.slots[index] = nextStep
    input.log?.('group-task-delivery-submitted', { workKey: input.workKey, step: index, name: delivery.step, attempt: delivery.history.length })
    applied += 1
  }
  if (applied > 0 && input.readOnly !== true) resetGroupTaskRejection(input.workKey)
  return {
    cursor: applied === 0 ? input.cursor : advanceOf(input.specs, input.cursor, input.slots),
    applied
  }
}

/** 用例用：清空注册。 */
export function forgetGroupTaskSubmissionsForTest(): void {
  running.clear()
}

/**
 * 按**群名**认单（用户 2026-12-14：群名就是这一单的身份）。
 * workKey 形如 `postgen:<群名>@<时刻>`，群名在中间；这里只做字符串比对，不猜。
 */
export function ordersOfRoom(
  orders: readonly RunningGroupTaskOrder[],
  room: string
): readonly RunningGroupTaskOrder[] {
  const wanted = room.trim()
  if (wanted === '') return []
  return orders.filter((order) => {
    const body = order.workKey.includes(':') ? order.workKey.slice(order.workKey.indexOf(':') + 1) : order.workKey
    const name = body.includes('@') ? body.slice(0, body.lastIndexOf('@')) : body
    return name === wanted || order.workKey === wanted
  })
}
