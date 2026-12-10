import { createHash } from 'node:crypto'

import {
  createOxDivisionMember, isOxDivisionMember, isOxDivisionMemberDispatchable, oxDivisionLastActionKeys,
  oxDivisionLifecyclePolicy, type OxDivisionMember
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
    members = next
    if (reconciled) await storage.writeAll(Object.freeze([...next]))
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
      if (existing === undefined) {
        const created = createOxDivisionMember({ memberId, name: task.name, duty: task.duty,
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
        name: task.name,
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
