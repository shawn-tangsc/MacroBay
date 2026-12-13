/**
 * 「群任务运行时」（2026-12-13，用户拍板）：建群 → 设公告 → 点第一个人 → 读进度 → 看门狗 → 收口。
 *
 * 分工（§12 接口）：
 * ```
 * 业务模块  只给 workflow（谁主事、谁参与、每棒交什么、多久、推不推）与 ledger（记在谁名下、
 *           对象写什么、每步记什么、终态怎么写）——不许自己建群、催办、写第二条记录
 * 运行时    只做机制：房间怎么建、公告怎么设、谁被点、等到哪、卡了催谁、何时收口、何时推
 * ```
 *
 * 三条硬规矩：
 * 1. **一次只点一个人**：开场只 @ 主事人；后续每一棒由成员自己交接（平台不替他们排队）；
 * 2. **必收口**：等不到就按「平台再催一次 → 兜底催两轮 → 报卡在谁」收口，不许一直转；
 * 3. **一条主记录**：`workKey` 固定，`revision` 递增；运行时自己不发通知的内容，只按 `push` 决定叫不叫 notify。
 *
 * 平台不写产品记录：`record` 是业务给的写入口（产品侧写 `mi_work_log`），这里只把「这一次运行」
 * 和「这一版该写什么」交过去——运行时不知道也是不该知道表结构。
 */
import type { HostRoomClient } from './bypassEmbedHostRooms'

export type GroupTaskMember = Readonly<{ id: string; name: string }>

export type GroupTaskWorkflow = Readonly<{
  /** 记录键前缀：`<前缀>:<群名>`。业务决定（自测是 `selftest`）。 */
  workKeyPrefix: string
  /** 群名前缀，实际群名 = `<name> · HH:MM`。 */
  name: string
  /** 第一个被点的人（主持人），必须在 members 里。 */
  lead: GroupTaskMember
  /** 全部参与者（含主事人）。 */
  members: readonly GroupTaskMember[]
  /** 开场那条话术：@ 主事人之后写什么。 */
  goal: string
  /** 每个参与者这一棒交什么（键是完整显示名）。 */
  each: Readonly<Record<string, string>>
  /** 每一棒最多等多久（生产 60 秒；用例注入小值）。 */
  deadlineMs?: number
  /** 推不推：`never` 不推；`on-failure` 只在失败推；`always` 都推。 */
  push: 'never' | 'on-failure' | 'always'
}>

export type GroupTaskStep = Readonly<{
  at: string
  actor: string
  data: string
  ms: number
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
  stuckAt: Readonly<{ who: string; step: string }> | null
}>

/** 业务的留痕规格：运行时只调它，不认识里面的字段。 */
export type GroupTaskLedger = Readonly<{
  actorKeyOf(run: GroupTaskRun): string
  objectOf(run: GroupTaskRun): string
  stepsOf(run: GroupTaskRun): readonly GroupTaskStep[]
  finalOf(run: GroupTaskRun): Readonly<{ status: 'succeeded' | 'failed'; summary: string }>
}>

/** 一次要写的版本（`revision` 递增，同一 `workKey` 折叠后只显示最新一版）。 */
export type GroupTaskRecordRevision = Readonly<{
  revision: number
  status: 'running' | 'succeeded' | 'failed'
  actorKey: string
  object: string
  summary: string
}>

export type GroupTaskDeps = Readonly<{
  rooms: HostRoomClient
  /** 写一行（产品侧 `mi_work_log`）。不传＝这次运行不留痕，运行仍照常。 */
  record?: (run: GroupTaskRun, revision: GroupTaskRecordRevision) => void
  /** 推送（产品的通知层）。只按 workflow.push 的时机叫，内容由业务组装。 */
  notify?: (run: GroupTaskRun) => void
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  pollMs?: number
  /**
   * 逐行落日志（2026-12-13 用户要求查「三个人为什么都说一句」）：把宿主 `room-progress`
   * 的原始行（who / kind / text / observedAt）原样记下来，排障只认这些行，不靠猜。
   */
  log?: (event: string, fields?: Record<string, unknown>) => void
}>

export const GROUP_TASK_DEADLINE_MS = 60_000
const DEFAULT_POLL_MS = 1_500
/** 看门狗总轮数：平台再点一次 + 兜底两轮。 */
const MAX_NUDGES = 3

const textOf = (row: unknown): string => {
  const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
  const text = typeof record.text === 'string' ? record.text.trim() : ''
  return text === '' ? '（这一条没有正文）' : text
}

/**
 * 群名规矩（用户 2026-12-13）：`<谁> · <做什么> · <对象>` 三段齐，缺对象写「未指定对象」，
 * 不许省成两段；不许出现内部 id（requestKey / runId / 短号 / slug）——群名是给人读的。
 * 不合规**不建群**：先校验再 create-room，省得建出一个名字没人认得出的群。
 */
const INTERNAL_ID_PATTERNS: readonly RegExp[] = [
  /\brequest[_ -]?key\b/i,
  /\brun[_ -]?id\b/i,
  /\bshort[-_ ]?id\b/i,
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
  // slug：两段以上的小写连字符串（liuyao-post-miner-selli 这种）
  /(?:^|[^a-z0-9])[a-z0-9]+(?:-[a-z0-9]+){2,}(?![a-z0-9])/i
]

export type GroupTaskNameCheck = Readonly<{ ok: true }> | Readonly<{ ok: false; detail: string }>

export function groupTaskNameIssueOf(name: string): GroupTaskNameCheck {
  const parts = name.split('·').map((part) => part.trim())
  if (parts.length < 2 || parts[0] === '' || parts[1] === '') {
    return { ok: false, detail: '群名不合规：缺「谁 · 做什么」（写成「<谁> · <做什么> · <对象>」）' }
  }
  if (parts.length === 2) {
    return { ok: false, detail: '群名不合规：缺对象（缺就写「未指定对象」，不许省成两段）' }
  }
  if (parts.length > 3 || parts.some((part) => part === '')) {
    return { ok: false, detail: '群名不合规：段数不对（只允许「<谁> · <做什么> · <对象>」三段）' }
  }
  for (const pattern of INTERNAL_ID_PATTERNS) {
    if (pattern.test(name)) return { ok: false, detail: '群名不合规：含内部标识（requestKey / runId / 短号这类不许进群名）' }
  }
  return { ok: true }
}

const uniqueMembers = (workflow: GroupTaskWorkflow): readonly GroupTaskMember[] => {
  const seen = new Set<string>()
  const out: GroupTaskMember[] = []
  for (const member of [workflow.lead, ...workflow.members]) {
    // 只给了显示名（发帖成员来自角色表、没有 bot id）也照样收：去重键退化成名字，id 稍后统一解析。
    const key = member.id === '' ? `name:${member.name}` : `id:${member.id}`
    if (member.name.trim() === '' || seen.has(key)) continue
    seen.add(key)
    out.push(member)
  }
  return out
}

/**
 * 成员 id 补齐：业务只给显示名（发帖的成员来自角色表，没有 bot id），
 * 运行时按名字去宿主 `state.bots` 里**精确**找一次；找不到就报名字，不去建群。
 */
async function resolveMemberIds(
  rooms: HostRoomClient,
  members: readonly GroupTaskMember[]
): Promise<{ ok: true; members: readonly GroupTaskMember[] } | { ok: false; detail: string }> {
  const missing = members.filter((member) => member.id.trim() === '')
  if (missing.length === 0) return { ok: true, members }
  const state = await rooms.readState()
  if (!state.ok) return { ok: false, detail: `成员读不到：${state.reason}` }
  const bots = (state.value as { bots?: unknown } | null)?.bots
  if (!Array.isArray(bots)) return { ok: false, detail: '成员读不到（宿主 state 里没有 bots）' }
  const byName = new Map<string, string>()
  for (const entry of bots) {
    const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {}
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (id !== '' && name !== '') byName.set(name, id)
  }
  const resolved: GroupTaskMember[] = []
  for (const member of members) {
    if (member.id.trim() !== '') { resolved.push(member); continue }
    const id = byName.get(member.name)
    if (id === undefined) return { ok: false, detail: `成员不在宿主里：${member.name}` }
    resolved.push({ id, name: member.name })
  }
  return { ok: true, members: resolved }
}

function noticeOf(workflow: GroupTaskWorkflow, members: readonly GroupTaskMember[]): string {
  const lines = [`任务：${workflow.goal}`]
  for (const member of members) {
    const deliverable = workflow.each[member.name]
    if (deliverable !== undefined && deliverable.trim() !== '') lines.push(`${member.name}：交 ${deliverable}`)
  }
  lines.push('接力：交完自己那一棒，@ 下一位（写全名），最后一位报整单结论。')
  return lines.join('\n')
}

export async function runGroupTask(input: Readonly<{
  workflow: GroupTaskWorkflow
  ledger: GroupTaskLedger
  deps: GroupTaskDeps
}>): Promise<GroupTaskRun> {
  const { workflow, ledger, deps } = input
  const now = deps.now ?? (() => Date.now())
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const deadlineMs = workflow.deadlineMs ?? GROUP_TASK_DEADLINE_MS
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS
  const started = now()
  const elapsed = (): number => Math.max(0, Math.round((now() - started) / 1000))
  const members = uniqueMembers(workflow)
  /**
   * 群名**就是 workflow.name**（建群那一刻定死、不改名，用户 2026-12-13）；
   * 同一名字跑第二遍时靠 workKey 里的运行时刻区分（workKey 是内部键，不上屏）。
   */
  const roomName = workflow.name
  const workKey = `${workflow.workKeyPrefix}:${roomName}@${new Date(now()).toISOString()}`
  const steps: GroupTaskStep[] = []
  /** 已经写过几版（`revision` 只增不改，折叠后殿里只显示最新一版）。 */
  let recordedVersions = 0
  let nudges = 0

  const record = (run: GroupTaskRun, revision: GroupTaskRecordRevision): void => {
    deps.record?.(run, revision)
  }

  /** 收口：写终态那条版本；该推就推。失败也照样写，不装作没发生。 */
  const complete = (partial: Readonly<{
    ok: boolean
    detail: string
    roomId: string
    stuckAt: GroupTaskRun['stuckAt']
    msFrom: number
  }>): GroupTaskRun => {
    const run: GroupTaskRun = Object.freeze({
      workKey,
      workflow,
      roomId: partial.roomId,
      roomName,
      steps: Object.freeze([...steps]),
      ok: partial.ok,
      detail: partial.detail,
      seconds: elapsed(),
      nudges,
      stuckAt: partial.stuckAt
    })
    const final = ledger.finalOf(run)
    record(run, {
      // 没写过 running（建群/点名就没成）时，这一条就是第 1 版。
      revision: recordedVersions + 1,
      status: final.status,
      actorKey: ledger.actorKeyOf(run),
      object: ledger.objectOf(run),
      summary: final.summary
    })
    if (workflow.push === 'always' || (workflow.push === 'on-failure' && !run.ok)) deps.notify?.(run)
    return run
  }

  const resolved = await resolveMemberIds(deps.rooms, members)
  if (!resolved.ok) {
    return Object.freeze({
      workKey: '',
      workflow,
      roomId: '',
      roomName,
      steps: Object.freeze([]),
      ok: false,
      detail: resolved.detail,
      seconds: 0,
      nudges: 0,
      stuckAt: null
    })
  }

  const nameCheck = groupTaskNameIssueOf(workflow.name)
  if (!nameCheck.ok) {
    // 不合规不建群、不留记录：还没开跑，写了反而让殿里多一条读不懂的行。
    return Object.freeze({
      workKey: '',
      workflow,
      roomId: '',
      roomName,
      steps: Object.freeze([]),
      ok: false,
      detail: nameCheck.detail,
      seconds: 0,
      nudges: 0,
      stuckAt: null
    })
  }

  const created = await deps.rooms.createRoom({ name: roomName, members: resolved.members.map((member) => member.id) })
  if (!created.ok) {
    return complete({ ok: false, detail: `建群失败：${created.reason}`, roomId: '', stuckAt: { who: workflow.lead.name, step: '建群' }, msFrom: started })
  }
  const roomId = created.value.roomId

  // 设公告：谁、交什么、怎么接力——公告只写任务卡，不写行为规矩（行为规矩在各自 instructions 里）。
  await deps.rooms.updateRoom({ roomId, notice: noticeOf(workflow, resolved.members) })

  /** 开场前先落一版「进行中」：读者点进去就能看见这一单已经开跑了。 */
  const runningRun: GroupTaskRun = Object.freeze({
    workKey, workflow, roomId, roomName, steps: Object.freeze([]), ok: false, detail: '进行中', seconds: 0, nudges: 0, stuckAt: null
  })
  record(runningRun, {
    revision: recordedVersions + 1,
    status: 'running',
    actorKey: ledger.actorKeyOf(runningRun),
    object: ledger.objectOf(runningRun),
    summary: '进行中'
  })
  recordedVersions += 1

  /** 第 2 版（用户 2026-12-13：过程要一句句写在同一条里）：群建好、公告设上、已点名第一棒。 */
  const readyRun: GroupTaskRun = Object.freeze({
    workKey, workflow, roomId, roomName, steps: Object.freeze([]), ok: false,
    detail: `群已建好，已点名 ${workflow.lead.name}`, seconds: elapsed(), nudges: 0, stuckAt: null
  })
  record(readyRun, {
    revision: recordedVersions + 1,
    status: 'running',
    actorKey: ledger.actorKeyOf(readyRun),
    object: ledger.objectOf(readyRun),
    summary: readyRun.detail
  })
  recordedVersions += 1

  const opener = await deps.rooms.postMessage({ sessionId: roomId, text: `@${workflow.lead.name} ${workflow.goal}` })
  if (!opener.ok) {
    return complete({ ok: false, detail: `点名失败：${opener.reason}`, roomId, stuckAt: { who: workflow.lead.name, step: '点名' }, msFrom: started })
  }

  /**
   * 认人只用两种**宿主真有**的字段（2026-12-13 真机第二次）：
   * ① `botId` 与我们解析出的成员 id 精确比（最稳：名字可改、id 不变）；
   * ② 回落 `name` 与成员显示名精确比。
   * 宿主行里**没有 `who`**（`groups.js:747` 的 rowOf：机器人行是 { botId, name, text, time }），
   * 之前读 `who` 恒为空串，于是谁的话都不算——整轮永远收不了口。
   */
  const memberById = new Map(resolved.members.map((member) => [member.id, member.name]))
  const order = resolved.members.map((member) => member.name)
  /**
   * 收口判据：**按不同发言人数**，不按发言条数（2026-12-13 真机纠正）。
   * 一个人连发三条仍然只算一棒；凑齐「每个成员至少说过一次」才算走完。
   * 发言人是宿主行里的 `who`（完整显示名），不是我们自己排的队——拿名字与成员表比对，对不上（User/DS Bot）一律不算。
   */
  const spoken = new Map<string, GroupTaskStep>()
  let lastSeenAt = now()
  let platformNudged = false
  const speakerOf = (row: unknown): string => {
    const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
    const botId = typeof record.botId === 'string' ? record.botId.trim() : ''
    const byId = botId === '' ? undefined : memberById.get(botId)
    if (byId !== undefined) return byId
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    return name !== '' && order.includes(name) ? name : ''
  }
  /**
   * 只有**真的说了话**的一行才算一棒（2026-12-13 真机：群里每只发言后都有「开始做了」这类
   * 状态行，`who` 是成员名、`text` 为空，却被当成「这一棒交了」）。宿主行里 `kind` 缺席＝真消息，
   * 有 `kind`＝状态/通知行，一律不算；正文空也不算。
   */
  const isRealMessage = (row: unknown): boolean => {
    const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
    return record.kind === undefined && textOf(row) !== '（这一条没有正文）'
  }
  const nextExpected = (): string => order.find((name) => !spoken.has(name)) ?? workflow.lead.name

  for (;;) {
    const waitEnd = now() + deadlineMs
    let progressed = false
    while (now() < waitEnd) {
      await sleep(pollMs)
      const progress = await deps.rooms.progress(roomId)
      if (!progress.ok) continue
      const said = progress.value.flatMap((entry) => entry.replies)
      const observedAt = now()
      let fresh = 0
      for (const row of said) {
        const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
        deps.log?.('group-task-progress-row', {
          workKey,
          botId: typeof record.botId === 'string' ? record.botId : null,
          name: typeof record.name === 'string' ? record.name : null,
          kind: typeof record.kind === 'string' ? record.kind : null,
          text: textOf(row),
          observedAt: new Date(observedAt).toISOString()
        })
        if (!isRealMessage(row)) continue
        const speaker = speakerOf(row)
        if (speaker === '' || !order.includes(speaker) || spoken.has(speaker)) continue
        spoken.set(speaker, Object.freeze({
          at: new Date(observedAt).toISOString(),
          actor: speaker,
          data: textOf(row),
          ms: Math.max(0, observedAt - lastSeenAt)
        }))
        lastSeenAt = observedAt
        fresh += 1
      }
      if (fresh > 0) {
        // steps 按成员表的顺序排（不是按谁先说话），最后一棒就是最后一位成员那一棒。
        steps.length = 0
        for (const name of order) {
          const step = spoken.get(name)
          if (step !== undefined) steps.push(step)
        }
        progressed = true
        /**
         * 第 3 版（用户 2026-12-13「我希望能实时看到变化」）：第一棒开口了就更新一句，
         * 不等收口——读者在殿里能看到这条记录自己往前走。
         */
        if (spoken.size === 1) {
          const stepRun: GroupTaskRun = Object.freeze({
            workKey, workflow, roomId, roomName, steps: Object.freeze([...steps]), ok: false,
            detail: `${steps[0]?.actor ?? ''} 已交，等它把活交给下一位`, seconds: elapsed(), nudges, stuckAt: null
          })
          record(stepRun, {
            revision: recordedVersions + 1,
            status: 'running',
            actorKey: ledger.actorKeyOf(stepRun),
            object: ledger.objectOf(stepRun),
            summary: stepRun.detail
          })
          recordedVersions += 1
        }
        break
      }
    }
    if (spoken.size >= members.length) {
      return complete({ ok: true, detail: '通过', roomId, stuckAt: null, msFrom: started })
    }
    if (progressed) continue

    // 到点没人开口：先平台自己再点一次（还是找同一个人），再交给兜底去催「下一个该干活的人」。
    const who = nextExpected()
    const missing = [...order].filter((name) => !spoken.has(name)).length
    if (!platformNudged) {
      platformNudged = true
      nudges = 1
      await deps.rooms.postMessage({ sessionId: roomId, text: `@${who} 还在等你这一棒，做完交一声。` })
      continue
    }
    if (nudges < MAX_NUDGES) {
      nudges += 1
      await deps.rooms.postMessage({ sessionId: roomId, text: `@${who} 轮到你这一棒了（第 ${String(nudges - 1)} 次催）` })
      continue
    }
    const stepIndex = order.indexOf(who)
    return complete({
      ok: false,
      detail: `卡在${spoken.size >= 1 ? '交接' : '点名'}：${who} 一直没开口（${String(Math.round(deadlineMs / 1000))} 秒 × ${String(nudges)} 次，还差 ${String(missing)} 棒）`,
      roomId,
      stuckAt: { who, step: `第 ${String(stepIndex + 1)} 棒` },
      msFrom: started
    })
  }
}
