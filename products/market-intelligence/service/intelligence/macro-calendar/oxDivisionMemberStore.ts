import { createHash } from 'node:crypto'

import { deputyRoles } from '../../../contracts/agentRoles'
import {
  createOxDivisionMember, isOxDivisionMember, isOxDivisionMemberDispatchable, oxDivisionLastActionKeys,
  oxDivisionLifecyclePolicy, OX_DIVISION_LEAD_AGENT_ID, type OxDivisionMember
} from '../../../contracts/oxDivision'

/**
 * **小弟实体与它的生命周期**（Chief 2026-12-10 派，用户批准）：
 *
 * - 派任务时按需建一个小弟，**同一任务复用同一个**（`ensureTask`，判据⑤）；
 * - 全局同时最多 2 个在跑，第三个排队（`claimDue`，判据①）；
 * - 每条任务最多试 6 次，用满标「已放弃」、第 7 次不再派（`settle`，判据②）；
 * - 30 天没动作标「已归档」，留在组里折叠灰显、**不删**（`archiveStale`，判据④）；
 * - 60 秒超时在 runner 那一侧（`oxDivisionRunner.ts`，判据③）。
 *
 * 三个决定，都是为了让「谁在干什么」可复核：
 * 1. **成员 id 由任务键派生**（`ox-` + 任务键的 sha256 前 12 位）：进程重启、存储重建之后同一任务
 *    仍然落在同一个 id 上，不会出现「三个小弟干同一件事」。
 * 2. **状态只存闭集**（契约里的五档）；最近一次动作存**文案键 + 参数**，句子在 i18n 里
 *    （可见文案零字面量，服务层不写句子）。
 * 3. **归档不是删除**：只加 `archivedAt` 与 `archived` 状态；读者在组里折叠区还看得到灰行。
 */

export type OxDivisionMemberStorage = Readonly<{
  readAll: () => Promise<readonly OxDivisionMember[]>
  writeAll: (members: readonly OxDivisionMember[]) => Promise<void>
}>

export type OxDivisionTaskInput = Readonly<{
  /** 任务键（谁、对哪一条）：同一个键 = 同一件事。 */
  taskKey: string
  /** 小弟的名字（读者看到的那一项）。 */
  name: string
  /** 一句话职责。 */
  duty: string
}>

export type OxDivisionAttemptOutcome = 'done' | 'failed' | 'timeout'

export type OxDivisionMemberStore = Readonly<{
  list: () => Promise<readonly OxDivisionMember[]>
  /** 丑牛派任务时按需创建：同一任务复用同一小弟（判据⑤）。 */
  ensureTask: (task: OxDivisionTaskInput, nowMs: number) => Promise<OxDivisionMember>
  /** 取此刻能派的（受并发上限约束），并把它们标成干活中、次数 +1（判据①）。 */
  claimDue: (nowMs: number) => Promise<readonly OxDivisionMember[]>
  /** 一次尝试的结局：成功 / 失败 / 超时；用满 6 次标已放弃（判据②）。 */
  settle: (input: Readonly<{ memberId: string; outcome: OxDivisionAttemptOutcome }>, nowMs: number)
    => Promise<OxDivisionMember | undefined>
  /** 30 天没动作的标归档（不是删）。返回这一轮归档了几条（判据④）。 */
  archiveStale: (nowMs: number) => Promise<number>
}>

/** 任务键 → 稳定的小弟 id：重启后同一任务仍落在同一个 id 上。 */
export function oxDivisionMemberIdOf(taskKey: string): string {
  return `ox-${createHash('sha256').update(taskKey).digest('hex').slice(0, 12)}`
}

/**
 * **丑牛小弟的名字**（用户 2026-12-11 定的命名规范，见
 * `docs-private/10-development/zodiac-hall-work-log-2026-12-09.md` §4.5）：
 * 姓＝本相最醒目的特征（丑牛是「角」），名＝一个字，合计两个字；不许指向任何真人。
 *
 * 取名规则（确定性，不随机）：
 * - **字序**：先取名那个单字，再拼本相特征字「角」——`铁角`、`弯角`（与 §4.5 的例子一致：
 *   子鼠「银须」、辰龙「青云」，特征字都在第二个字）。2026-12-11 之前写成「角X」，已改。
 * - 单字从下面这张**固定字表**里取，按 `sha256(taskKey)` 头两字节取模；
 * - 撞了（同一时刻已有在用小弟弟位同名）就按表顺延取下一个字，直到不撞——顺序固定，可复现；
 * - 表里只有单字，不带数字、分隔符或真人姓名，所以名字不可能被塞进任意串。
 */
export const oxDivisionNameTable = Object.freeze([
  // 「铁」「弯」已让给固定角色（铁角=取证、弯角=校验，2026-12-11），动态实例不许再生成同名。
  '铜', '石', '岩', '锋', '砺', '锐', '铮', '铄',
  '垣', '斗', '量', '衡', '牧', '野', '耕', '拓', '岿', '奔',
  '稳', '韧', '钝', '磐'
] as const)

/**
 * **保留名**（2026-12-11）：丑牛名下已注册的固定角色（`agentRoles.deputyRoles` 里跟随丑牛的那些）
 * 占着的显示名——`铁角`（取证）、`弯角`（校验）。动态实例不许与它们同名，否则同一个「铁角」
 * 会有两个身份。
 *
 * 只从注册角色表派生，不在这里另写一份名单：角色改名，这里跟着改。
 */
export const oxDivisionReservedNames: ReadonlySet<string> = new Set(
  deputyRoles.filter((role) => role.ownerAgentId === OX_DIVISION_LEAD_AGENT_ID).map((role) => role.zh)
)

/** 名字 = 名单字 + 姓「角」：`铁角`、`弯角`……同一 `taskKey` 永远同一个名字。 */
export function oxDivisionMemberNameOf(taskKey: string, taken: ReadonlySet<string> = new Set()): string {
  const digest = createHash('sha256').update(taskKey).digest()
  const start = ((digest[0] ?? 0) << 8 | (digest[1] ?? 0)) % oxDivisionNameTable.length
  for (let step = 0; step < oxDivisionNameTable.length; step += 1) {
    const name = `${oxDivisionNameTable[(start + step) % oxDivisionNameTable.length]!}角`
    if (!taken.has(name)) return name
  }
  // 表就这么大：全部撞上了也要给两个字的名字，不加数字（数字不许进名字）。
  return `${oxDivisionNameTable[start]!}角`
}

/** 在用小弟弟位占着的名字（已归档的不占位，名字可以回收）。 */
function takenNamesOf(members: readonly OxDivisionMember[], exceptMemberId?: string): Set<string> {
  // 保留名（固定角色的显示名）永远算占用：动态实例不许取名「铁角」「弯角」。
  return new Set([...oxDivisionReservedNames, ...members
    .filter((member) => member.status !== 'archived' && member.memberId !== exceptMemberId)
    .map((member) => member.name)])
}

function iso(ms: number): string {
  return new Date(ms).toISOString()
}

/** 最近一次「有动静」的时刻：动作时间优先，没有就看建仓时刻。 */
function lastActivityMsOf(member: OxDivisionMember): number {
  const parsed = Date.parse(member.lastActionAt ?? member.createdAt)
  return Number.isNaN(parsed) ? 0 : parsed
}

export function createOxDivisionMemberStore(storage: OxDivisionMemberStorage): OxDivisionMemberStore {
  let members: OxDivisionMember[] | undefined
  let queue: Promise<unknown> = Promise.resolve()

  /** 写穿：状态先改在内存里，落盘串成一条链，避免两拍交错写出半份状态。 */
  function persist(next: readonly OxDivisionMember[]): Promise<void> {
    members = [...next]
    const write = queue.then(() => storage.writeAll(Object.freeze([...next])))
    queue = write.catch(() => undefined)
    return write
  }

  /**
   * 第一次用之前先把盘上的读进来；读失败就抛（读不到 ≠ 没有小弟）。
   *
   * **顺带收口「超时仍然 working」的成员**（2026-12-10 真事故：一条小弟从 15:28 起一直显示
   * 干活中，进程重启后没有任何人收它）。判据只有一条：`lastActionAt` 离现在超过单次任务超时
   * 就算超时——按超时口径回待命、排到一小时后重试，次数不加（领活时已经加过）。
   */
  async function loaded(): Promise<OxDivisionMember[]> {
    if (members !== undefined) return members
    const read = await storage.readAll()
    const nowMs = Date.now()
    let reconciled = false
    const next = read.filter((member) => isOxDivisionMember(member)).map((member) => {
      if (member.status !== 'working') return Object.freeze({ ...member })
      const startedMs = Date.parse(member.lastActionAt ?? member.createdAt)
      if (Number.isFinite(startedMs) && nowMs - startedMs < oxDivisionLifecyclePolicy.taskTimeoutMs) {
        return Object.freeze({ ...member })
      }
      reconciled = true
      return createOxDivisionMember({
        ...member, status: 'idle', lastActionAt: iso(nowMs),
        nextAttemptAt: iso(nowMs + oxDivisionLifecyclePolicy.retryIntervalMs),
        lastActionKey: oxDivisionLastActionKeys.timeout,
        lastActionParams: { minutes: String(oxDivisionLifecyclePolicy.retryIntervalMs / 60_000) }
      })
    })
    /**
     * **存量改名**（用户 2026-12-11）：旧成员的名字曾是任务键，不是名字。这里按同一派生规则
     * 重算一遍——`memberId` 与 `taskKey` 一个字不动（否则会建出第二只小弟），已合规的不改，
     * 所以重复跑 0 改动。次序固定按 memberId，撞名顺延可复现。
     */
    const renamed: OxDivisionMember[] = []
    // 保留名先占住：旧实例若叫「铁角」，迁移时按表顺延换下一个字。
    const taken = new Set<string>(oxDivisionReservedNames)
    /**
     * **已合规的名字不动**（2026-12-11）：只有当名字是旧形状（任务键）、或与保留名冲突时才重算。
     * 重算按 hash 会因字表长度变化把所有人一起改名——那是噪声，不是迁移要的东西。
     * 合规 = 两个字、以「角」结尾、单字在字表里、且不是保留名。
     */
    const isConforming = (name: string): boolean => {
      const chars = [...name]
      return chars.length === 2 && chars[1] === '角'
        && (oxDivisionNameTable as readonly string[]).includes(chars[0]!)
        && !oxDivisionReservedNames.has(name)
    }
    for (const member of [...next].sort((left, right) => left.memberId.localeCompare(right.memberId))) {
      if (isConforming(member.name)) {
        if (member.status !== 'archived') taken.add(member.name)
        renamed.push(member)
        continue
      }
      const name = oxDivisionMemberNameOf(member.taskKey ?? member.memberId, taken)
      if (member.status !== 'archived') taken.add(name)
      reconciled = true
      renamed.push(createOxDivisionMember({ ...member, name }))
    }
    const ordered = next.map((member) => renamed.find((entry) => entry.memberId === member.memberId) ?? member)
    members = ordered
    if (reconciled) await storage.writeAll(Object.freeze([...ordered]))
    return members
  }

  function replace(memberId: string, update: (member: OxDivisionMember) => OxDivisionMember): Promise<void> {
    const current = members ?? []
    return persist(current.map((member) => member.memberId === memberId ? update(member) : member))
  }

  return Object.freeze({
    async list() {
      return Object.freeze([...(await loaded())])
    },

    async ensureTask(task, nowMs) {
      const current = await loaded()
      const memberId = oxDivisionMemberIdOf(task.taskKey)
      const existing = current.find((member) => member.taskKey === task.taskKey)
        ?? current.find((member) => member.memberId === memberId)
      const nameFor = (exceptMemberId?: string): string =>
        oxDivisionMemberNameOf(task.taskKey, takenNamesOf(current, exceptMemberId))
      if (existing === undefined) {
        const created = createOxDivisionMember({ memberId, name: nameFor(), duty: task.duty,
          createdAt: iso(nowMs), status: 'idle', taskKey: task.taskKey, attempts: 0 })
        await persist([...current, created])
        return created
      }
      /**
       * 复用：归档过的被叫醒；已放弃的只有丑牛重新派同一任务时才重开（次数清零）——
       * 「第 7 次不再派」说的是**自动**不再派，不是永远不许再试。
       */
      const revived = existing.status === 'archived' || existing.status === 'abandoned'
      const updated = createOxDivisionMember({
        ...existing,
        // 名字只由任务键派生（调用方传进来的 `name` 不再当名字用——那正是以前拿任务键当名字的原因）。
        name: nameFor(existing.memberId),
        duty: task.duty,
        status: revived || existing.status === 'done' ? 'idle' : existing.status,
        attempts: existing.status === 'abandoned' ? 0 : existing.attempts,
        ...(revived ? { archivedAt: undefined, nextAttemptAt: undefined, lastActionAt: iso(nowMs),
          lastActionKey: oxDivisionLastActionKeys.revived } : {})
      })
      await replace(updated.memberId, () => updated)
      return updated
    },

    async claimDue(nowMs) {
      const current = await loaded()
      const working = current.filter((member) => member.status === 'working').length
      const capacity = Math.max(0, oxDivisionLifecyclePolicy.maximumConcurrent - working)
      if (capacity === 0) return Object.freeze([])
      const claimable = current
        .filter((member) => isOxDivisionMemberDispatchable(member, nowMs))
        .sort((left, right) => lastActivityMsOf(left) - lastActivityMsOf(right)
          || left.memberId.localeCompare(right.memberId))
        .slice(0, capacity)
      if (claimable.length === 0) return Object.freeze([])
      const at = iso(nowMs)
      const claimed = claimable.map((member) => createOxDivisionMember({ ...member, status: 'working',
        attempts: member.attempts + 1, lastActionAt: at }))
      await persist(current.map((member) => claimed.find((entry) => entry.memberId === member.memberId) ?? member))
      return Object.freeze(claimed)
    },

    async settle(input, nowMs) {
      const current = await loaded()
      const member = current.find((entry) => entry.memberId === input.memberId)
      if (member === undefined) return undefined
      const at = iso(nowMs)
      if (input.outcome === 'done') {
        const done = createOxDivisionMember({ ...member, status: 'done', lastActionAt: at,
          lastActionKey: oxDivisionLastActionKeys.done, lastActionParams: undefined })
        await replace(done.memberId, () => done)
        return done
      }
      if (member.attempts >= oxDivisionLifecyclePolicy.maximumAttempts) {
        const gaveUp = createOxDivisionMember({ ...member, status: 'abandoned', lastActionAt: at,
          nextAttemptAt: undefined, lastActionKey: oxDivisionLastActionKeys.gaveUp,
          lastActionParams: { attempts: String(member.attempts) } })
        await replace(gaveUp.memberId, () => gaveUp)
        return gaveUp
      }
      const retried = createOxDivisionMember({ ...member, status: 'idle', lastActionAt: at,
        lastActionKey: input.outcome === 'timeout'
          ? oxDivisionLastActionKeys.timeout : oxDivisionLastActionKeys.failed,
        lastActionParams: { minutes: String(oxDivisionLifecyclePolicy.retryIntervalMs / 60_000) },
        nextAttemptAt: iso(nowMs + oxDivisionLifecyclePolicy.retryIntervalMs) })
      await replace(retried.memberId, () => retried)
      return retried
    },

    async archiveStale(nowMs) {
      const current = await loaded()
      const stale = current.filter((member) => member.status !== 'archived' && member.status !== 'working'
        && nowMs - lastActivityMsOf(member) >= oxDivisionLifecyclePolicy.archiveAfterIdleMs)
      if (stale.length === 0) return 0
      const at = iso(nowMs)
      await persist(current.map((member) => stale.some((entry) => entry.memberId === member.memberId)
        ? createOxDivisionMember({ ...member, status: 'archived', archivedAt: at,
          lastActionKey: oxDivisionLastActionKeys.archived, lastActionParams: undefined })
        : member))
      return stale.length
    }
  })
}
