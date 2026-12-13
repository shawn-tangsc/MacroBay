/**
 * 「测试群能力」的接线（2026-12-13 改成**群任务运行时的第一个调用方**）。
 *
 * 这里只做三件胶水：
 * 1. 从宿主 state 取两只成员（能不能当成员由产品侧选择位判：启用 + 空闲）；
 * 2. 把工作流与留痕规格交给运行时；
 * 3. 把运行时的「写一版 / 推一条」转给产品侧注册的 sink。
 *
 * 运行时负责建群、设公告、点名、等、看门狗、收口——这里一行机制都不写。
 */
import { createHostRoomClient } from './bypassEmbedHostRooms'
import { setHostRoomIdResolver } from './bypassEmbedHostRoomAccess'
import { runGroupTask, type GroupTaskRun } from './bypassEmbedGroupTaskRuntime'
import { deliverGroupTaskEvent } from './bypassEmbedGroupTaskSink'
import { setGroupTaskRooms } from './bypassEmbedGroupTaskRooms'
import { SELF_TEST_WORK_KEY_PREFIX, selfTestLedger } from './bypassEmbedSelfTestLedger'
import { selfTestMemberSelector } from './bypassEmbedSelfTestMemberPolicy'
import { selfTestMembersOf } from './bypassEmbedSelfTestMembers'

const NOT_STARTED_WORKFLOW = Object.freeze({
  workKeyPrefix: SELF_TEST_WORK_KEY_PREFIX,
  name: `小道童 · 测试群能力 · 二人接龙 ${new Date().toISOString().slice(11, 16)}`,
  lead: Object.freeze({ id: '', name: '' }),
  members: Object.freeze([]) as readonly Readonly<{ id: string; name: string }>[],
  goal: '',
  each: Object.freeze({})
})

/** 没跑到建群那一步（成员挑不到、state 读不到）：如实回一句，不留痕、不假装开跑。 */
function notStarted(detail: string): GroupTaskRun {
  return Object.freeze({
    workKey: '',
    workflow: NOT_STARTED_WORKFLOW,
    roomId: '',
    roomName: '',
    steps: Object.freeze([]),
    ok: false,
    detail,
    seconds: 0,
    nudges: 0,
    stuckAt: null
  })
}

export function createGroupSelfTestRunner(deps: Readonly<{
  /** 与日报/频道共用同一个按需拉起；这里只把它翻成客户端要的形状。 */
  ensureRunning: () => Promise<{ state: string; url?: string }>
  fetchImpl: typeof fetch
  /** 用例注入小值；生产走运行时默认 60 秒一轮、1.5 秒一轮询。 */
  deadlineMs?: number
  pollMs?: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}>): () => Promise<GroupTaskRun> {
  const client = createHostRoomClient({
    ensureChild: async () => {
      const outcome = await deps.ensureRunning()
      if (outcome.state === 'ready' && outcome.url !== undefined) return { ok: true, url: outcome.url }
      return { ok: false, detail: outcome.state === 'not-ready' ? 'dsh-not-ready' : 'dsh-unavailable' }
    },
    fetchImpl: deps.fetchImpl
  })
  /**
   * 同一个宿主客户端顺带注册「按群名解析 roomId」（阶段 1）：
   * 发帖链路的群是模型建的，产品侧拿不到宿主，又没有第二个地方能造这个客户端
   * （组合根 `composition/bypassEmbed.ts` 贴着 500 行门禁，这里只多两行）。
   * 解析只读 `state.rooms`，不建群、不改群。
   */
  setGroupTaskRooms(client)
  setHostRoomIdResolver(async (name) => {
    const found = await client.roomIdByName(name)
    return found.ok ? found.value ?? undefined : undefined
  })

  return async () => {
    const state = await client.readState()
    if (!state.ok) return notStarted('成员读不到（宿主 state 不可读）')
    /**
     * 能不能当成员由产品侧判（enabled + 最近没有 running 行）；
     * 没注册选择位就报「挑不到」——不退回「任意两只」，那正是午马/亥猪那次的错。
     */
    const selector = selfTestMemberSelector()
    if (selector === undefined) return notStarted('没有空闲的已启用角色（成员选择位未注册）')
    const picked = selfTestMembersOf(state.value, { select: selector })
    if (!picked.ok) return notStarted(picked.detail)
    const [lead, second] = picked.members

    const run = await runGroupTask({
      workflow: {
        workKeyPrefix: SELF_TEST_WORK_KEY_PREFIX,
        // 第三段带本次时刻：三段格式不变，但宿主拒绝重名群（2026-12-13 真机：第二次跑就被拒）。
        name: `小道童 · 测试群能力 · 二人接龙 ${new Date().toISOString().slice(11, 16)}`,
        lead,
        members: [lead, second],
        // 开场只点第一个人，并写明交给谁——之后由成员自己接力（用户 2026-12-12 更正的工作流形状）。
        goal: `请交一个数据（随机数也行，一行写清），然后把活交给 @${second.name}，它也要交一个数据`,
        each: {
          [lead.name]: '一个数据（随机数也行，一行写清）',
          [second.name]: '一个数据（随机数也行，一行写清）'
        },
        ...(deps.deadlineMs === undefined ? {} : { deadlineMs: deps.deadlineMs })
      },
      ledger: selfTestLedger,
      deps: {
        rooms: client,
        record: (current, revision) => { void deliverGroupTaskEvent({ kind: 'record', run: current, revision }) },
        ...(deps.pollMs === undefined ? {} : { pollMs: deps.pollMs }),
        ...(deps.now === undefined ? {} : { now: deps.now }),
        ...(deps.sleep === undefined ? {} : { sleep: deps.sleep })
      }
    })
    /**
     * 推送归业务（用户 2026-12-13：推不推、推什么不由运行时定）：
     * 自测跑完（真跑过、有 workKey）由这里交一次「该推了」，产品 sink 负责发。
     */
    if (run.workKey !== '') void deliverGroupTaskEvent({ kind: 'notify', run })
    return run
  }
}
