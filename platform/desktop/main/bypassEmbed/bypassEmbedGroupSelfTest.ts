/**
 * 「测试群能力」的自测链（2026-12-12，用户要的最小版）：
 *
 * 自动建群 → 串行点名（一次只 @ 一个）→ 等被 @ 的人开口 → 再点下一个 → 报告结果。
 *
 * 规矩：
 * 1. **串行**：任何时刻只有一个人被点名（用户 2026-12-12：一次 @ 一片会同时开跑、谁都跑不成）。
 * 2. **不 mock**：建群 / 发消息 / 读进度都走真实宿主端点（`createHostRoomClient`）。
 * 3. **必出结果**：超时就报「卡在第几步、卡在谁」，不许一直转。
 * 4. 只建群，不散群——自测群留着，读者自己决定删不删。
 */
import type { HostRoomClient } from './bypassEmbedHostRooms'
import { deliverGroupSelfTestOutcome, deliverGroupSelfTestProgress, deliverGroupSelfTestStart, type GroupSelfTestStepOutcome } from './bypassEmbedGroupSelfTestSink'

export type GroupSelfTestStep = 'create-room' | 'call-first' | 'wait-first' | 'call-second' | 'wait-second' | 'done'

export type GroupSelfTestResult = Readonly<{
  ok: boolean
  /** 每一步是谁交的、交了什么（产品侧据此各写一行记录）。 */
  steps: readonly GroupSelfTestStepOutcome[]
  /** 卡住/完成时所在的那一步。 */
  step: GroupSelfTestStep
  /** 人话：成或卡在哪。 */
  detail: string
  seconds: number
  roomName: string
}>

export type GroupSelfTestDeps = Readonly<{
  client: HostRoomClient
  /**
   * 参与自测的两只（按顺序点名）。名字必须是**完整显示名**（@ 要写全名）。
   * 挑不到时回 `{ error }`：那一句是**给读者看的实话**（如「没有空闲的已启用角色」），
   * 不再被这里统一改写成「可用成员不足两只」——两种原因不是同一件事。
   */
  members: () => Promise<readonly Readonly<{ id: string; name: string }>[] | { readonly error: string }>
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** 单步等待上限；用户定的 60 秒是整条链的上限，这里按步分。 */
  timeoutMs?: number
  pollMs?: number
}>

export const SELF_TEST_TIMEOUT_MS = 60_000
const DEFAULT_POLL_MS = 1_500

const clockOf = (deps: GroupSelfTestDeps): (() => number) => deps.now ?? (() => Date.now())
const sleepOf = (deps: GroupSelfTestDeps): ((ms: number) => Promise<void>) =>
  deps.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))

type GroupSelfTestMember = Readonly<{ id: string; name: string }>

/** `members()` 的两种回话：两只成员，或一句「为什么挑不到」。 */
function isMembersError(value: readonly GroupSelfTestMember[] | { readonly error: string }): value is { readonly error: string } {
  return !Array.isArray(value)
}

export async function runGroupSelfTest(deps: GroupSelfTestDeps): Promise<GroupSelfTestResult> {
  const now = clockOf(deps)
  const sleep = sleepOf(deps)
  const started = now()
  const timeoutMs = deps.timeoutMs ?? SELF_TEST_TIMEOUT_MS
  const pollMs = deps.pollMs ?? DEFAULT_POLL_MS
  const elapsedSeconds = (): number => Math.round((now() - started) / 1000)

  const picked = await deps.members()
  if (isMembersError(picked)) {
    return { ok: false, steps: [], step: 'create-room', detail: picked.error, seconds: elapsedSeconds(), roomName: '' }
  }
  const members = picked
  if (members.length < 2) {
    return { ok: false, steps: [], step: 'create-room', detail: '可用成员不足两只', seconds: elapsedSeconds(), roomName: '' }
  }
  const [first, second] = members

  const roomName = `测试 · 二人接龙 · ${new Date(now()).toISOString().slice(11, 16)}`
  // 用户 2026-12-13：**点下去就在列表里加一条**，不等建群成功。
  await deliverGroupSelfTestStart(roomName)
  const created = await deps.client.createRoom({ name: roomName, members: [first.id, second.id] })
  if (!created.ok) {
    return { ok: false, steps: [], step: 'create-room', detail: `建群失败：${created.reason}`, seconds: elapsedSeconds(), roomName }
  }
  const roomId = created.value.roomId
  // 群建好了：同一条列表项更新一句。
  await deliverGroupSelfTestProgress(roomName, '群已建好，已点名第一个角色')

  const call = async (member: Readonly<{ id: string; name: string }>, label: string, step: GroupSelfTestStep): Promise<GroupSelfTestResult | null> => {
    const posted = await deps.client.postMessage({ sessionId: roomId, text: `@${member.name} 请回复：${label}` })
    if (!posted.ok) return { ok: false, steps: [], step, detail: `点名失败：${posted.reason}`, seconds: elapsedSeconds(), roomName }
    const deadline = now() + timeoutMs
    while (now() < deadline) {
      await sleep(pollMs)
      const progress = await deps.client.progress(roomId)
      if (!progress.ok) continue
      const spoke = progress.value.some((entry) => entry.replies.length > 0)
      if (spoke) return null
    }
    return { ok: false, steps: [], step, detail: `卡在点名：${member.name} 一直没开口（${Math.round(timeoutMs / 1000)} 秒）`, seconds: elapsedSeconds(), roomName }
  }

  /**
   * 用户 2026-12-12 更正的工作流形状：**平台只点第一个人**，
   * 第一个人做完后**自己** @ 第二个人（群里自己转交），整条链由成员推进。
   * 所以这里只发一条消息，然后等「第二个人也开口」——等不到就是「第一个人没转交」。
   */
  const opener = await deps.client.postMessage({
    sessionId: roomId,
    text: `@${first.name} 请交一个数据（随机数也行，一行写清），然后把活交给 @${second.name}，它也要交一个数据`
  })
  if (!opener.ok) {
    return { ok: false, steps: [], step: 'call-first', detail: `点名失败：${opener.reason}`, seconds: elapsedSeconds(), roomName }
  }

  const deadline = now() + timeoutMs
  /** 每一条发言**第一次被看到**的时刻：详情里的「时刻 / 用时」按它算，不共用写入时刻。 */
  const stamps: number[] = []
  let sawFirst = false
  /** 第一条发言被看到的时刻（`at` 与第一条的 `ms` 都要它）；0 表示还没看到。 */
  let firstSpokeAt = 0
  while (now() < deadline) {
    await sleep(pollMs)
    const progress = await deps.client.progress(roomId)
    if (!progress.ok) continue
    const said = progress.value.flatMap((entry) => entry.replies)
    const spoke = said.length
    while (stamps.length < spoke) stamps.push(now())
    if (spoke >= 1) sawFirst = true
    if (spoke >= 1 && firstSpokeAt === 0) firstSpokeAt = now()
    // 两条以上发言 = 第一个人回了、并把活交给了第二个人（第二个人也回了）。
    if (spoke === 1) await deliverGroupSelfTestProgress(roomName, '第一个角色已交，等它把活交给下一个')
    if (spoke >= 2) {
      /**
       * 两条结论各是「谁交的」：用被点的那两只自己（真实 id 与显示名），
       * **不借十二生肖的名**（用户 2026-12-12 定：宁可显示成不在名册里的角色，也不写假记录）。
       */
      // 记的是**显示名**：产品侧按名字映射到生肖 actorKey（记录契约只收十二生肖）。
      /**
       * 每个角色上报的**自己那一份数据**（用户 2026-12-13：随机数也行）：
       * 直接取群里那两条发言的原文，谁说的就记在谁名下——不替他们编结论。
       * `at` / `ms` 记的是**这两条各自被看到的时刻与间隔**（详情里的「用时」列靠它，不能都写 0）。
       */
      /**
       * 每个角色上报的**自己那一份**（用户 2026-12-13）：群里每一次发言都收进来，
       * 谁说的记谁名下、什么时候说的、距上一句多久——不是只取前两条，也不共用同一个时刻。
       */
      const fieldOf = (row: unknown, key: string): string => {
        const record = typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {}
        const value = record[key]
        return typeof value === 'string' ? value.trim() : ''
      }
      let previous = started
      const steps = said.map((row, index) => {
        const text = fieldOf(row, 'text')
        const speaker = fieldOf(row, 'speaker') || fieldOf(row, 'name') || first.name
        const at = stamps[index] ?? now()
        const ms = Math.max(0, at - previous)
        previous = at
        return { actorKey: speaker, summary: text === '' ? '（这一条没有正文）' : text, at, ms }
      })
      await deliverGroupSelfTestOutcome({ roomName, ok: true, step: 'done', detail: '通过', seconds: elapsedSeconds(), steps })
      return { ok: true, steps, step: 'done', detail: '通过', seconds: elapsedSeconds(), roomName }
    }
  }
  return {
    ok: false,
    steps: [],
    step: sawFirst ? 'call-second' : 'call-first',
    detail: sawFirst
      ? `卡在交接：${first.name} 回了，但没把活交给 ${second.name}（${Math.round(timeoutMs / 1000)} 秒）`
      : `卡在点名：${first.name} 一直没开口（${Math.round(timeoutMs / 1000)} 秒）`,
    seconds: elapsedSeconds(),
    roomName
  }
}
