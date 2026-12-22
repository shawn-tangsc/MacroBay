
/**
 * 殿的活动内存（hall §7.3）：**日志是事实，内存是现在**。
 *
 * 进程内、不落库。条目从进入流程开始，到写出日志那一行才移除——顺序写死「先写库、再 finish」，
 * 反过来就是「活动条说干完了，但殿上还没有那一行」。
 *
 * 四条纪律：
 * 1. 按 `work_key` 列，**不按角色列**：同一只可以同时有多条（两场发布同时到点）。
 * 2. 冲突时**库赢**：内存里还活着、但运行行已终态的，读口移除它并记 `work-log-activity-drift`。
 * 3. 进程重启内存丢了，只从 `queued` 的运行行重建；`running` 的会被启动对账判死，不该出现在活动条。
 * 4. 卡住不从活动条消失：超过阈值标 `stalled`（界面说「疑似卡住」），消失等于说它干完了。
 */
export const workLogActivitySteps = ['queued', 'preparing', 'analyzing', 'persisting', 'notifying', 'recovering'] as const
export type WorkLogActivityStep = (typeof workLogActivitySteps)[number]

export type WorkLogActivityItem = Readonly<{
  actorKey: string
  workKey: string
  step: WorkLogActivityStep
  startedAt: string
  lastBeatAt: string
  /** 超过阈值没有心跳：界面说「疑似卡住，已 N 分钟无进展」，但**不从活动条消失**。 */
  stalled: boolean
}>

export type WorkLogActivitySnapshot = Readonly<{ revision: number; items: readonly WorkLogActivityItem[] }>

/** 一次的运行状态：活着 / 已终态 / 说不清（说不清就不动它，库赢需要证据）。 */
export type WorkLogRunState = 'active' | 'terminal' | 'unknown'

export type WorkLogActivity = Readonly<{
  enter: (input: Readonly<{ actorKey: string; workKey: string; step: WorkLogActivityStep; at?: string }>) => void
  beat: (workKey: string, step: WorkLogActivityStep, at?: string) => void
  /** **写出日志那一行之后**才调；调用方负责顺序。 */
  finish: (workKey: string) => void
  /** 读口：顺手做漂移清理（库赢），返回带 `revision` 的快照。 */
  snapshot: () => WorkLogActivitySnapshot
  /** 重启重建：只喂 `queued` 的运行行。 */
  rebuild: (entries: readonly Readonly<{ actorKey: string; workKey: string; step: WorkLogActivityStep; startedAt: string }>[]) => void
}>

export type WorkLogActivityOptions = Readonly<{
  now?: () => string
  /** 复用运行侧的同一个阈值（只一处）：超时说「疑似卡住」，不判死。 */
  stalledAfterMs?: number
  runStateOf?: (workKey: string) => WorkLogRunState
  emit?: (payload: Readonly<{ revision: number }>) => void
  /** 合并窗口：250ms 内多次变化只发一次事件（事件只带 revision）。 */
  schedule?: (run: () => void, ms: number) => void
  driftLog?: (event: string, fields: Readonly<Record<string, unknown>>) => void
}>

const EMIT_COALESCE_MS = 250

export function createWorkLogActivity(options: WorkLogActivityOptions = {}): WorkLogActivity {
  const now = options.now ?? (() => new Date().toISOString())
  // 阈值由调用方给（运行侧那份策略归产品/能力）；没给就永不判「疑似卡住」。
  const stalledAfterMs = options.stalledAfterMs ?? Number.POSITIVE_INFINITY
  const runStateOf = options.runStateOf ?? (() => 'unknown' as const)
  const schedule = options.schedule ?? ((run, ms) => { setTimeout(run, ms) })
  const driftLog = options.driftLog ?? ((event, fields) => { console.warn(event, fields) })
  const items = new Map<string, { actorKey: string; workKey: string; step: WorkLogActivityStep; startedAt: string; lastBeatAt: string }>()
  let revision = 0
  let emitScheduled = false

  function bump(): void {
    revision += 1
    if (emitScheduled || options.emit === undefined) return
    emitScheduled = true
    schedule(() => {
      emitScheduled = false
      options.emit?.({ revision })
    }, EMIT_COALESCE_MS)
  }

  function viewOf(item: Readonly<{ actorKey: string; workKey: string; step: WorkLogActivityStep; startedAt: string; lastBeatAt: string }>): WorkLogActivityItem {
    const idleMs = Date.parse(now()) - Date.parse(item.lastBeatAt)
    return Object.freeze({
      ...item,
      stalled: Number.isFinite(idleMs) && idleMs > stalledAfterMs
    })
  }

  return Object.freeze({
    enter(input) {
      const at = input.at ?? now()
      items.set(input.workKey, { actorKey: input.actorKey, workKey: input.workKey, step: input.step, startedAt: at, lastBeatAt: at })
      bump()
    },
    beat(workKey, step, at) {
      const item = items.get(workKey)
      if (item === undefined) return
      items.set(workKey, { ...item, step, lastBeatAt: at ?? now() })
      bump()
    },
    finish(workKey) {
      if (!items.delete(workKey)) return
      bump()
    },
    snapshot() {
      // 库赢：内存活着但运行行已终态的，读口移除并留一条具名日志。
      for (const item of [...items.values()]) {
        if (runStateOf(item.workKey) !== 'terminal') continue
        items.delete(item.workKey)
        driftLog('work-log-activity-drift', { workKey: item.workKey, actorKey: item.actorKey, step: item.step })
        revision += 1
      }
      return Object.freeze({
        revision,
        items: Object.freeze([...items.values()].map(viewOf))
      })
    },
    rebuild(entries) {
      items.clear()
      for (const entry of entries) {
        items.set(entry.workKey, { actorKey: entry.actorKey, workKey: entry.workKey, step: entry.step, startedAt: entry.startedAt, lastBeatAt: entry.startedAt })
      }
      revision += 1
    }
  })
}

/** 进程内的那一份：装配根注册一次，编排器与日报/播报都从它拿（没注册时整套打点静默）。 */
let registered: WorkLogActivity | undefined

export function registerWorkLogActivity(activity: WorkLogActivity): void {
  registered = activity
}

export function currentWorkLogActivity(): WorkLogActivity | undefined {
  return registered
}

/** 活动条的一行显示名：只给角色名，不露 bot 与模型。 */
export function workLogActivityActorName(actorKey: string, titleOf?: (actorKey: string) => string | undefined): string {
  if (titleOf === undefined) return actorKey
  try {
    const title = titleOf(actorKey)
    return title === undefined || title.trim() === '' ? actorKey : title
  } catch {
    return actorKey
  }
}
