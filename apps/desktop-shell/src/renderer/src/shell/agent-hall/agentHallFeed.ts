import type { WorkLogListItem, WorkLogPage } from '@platform/agent-hall/read/workLogShapes'
import type { WorkLogActivitySnapshot } from '@platform/agent-hall/read/workLogActivity'
import type { AgentHallAppendedPayload } from '@platform/agent-hall/runtime/events'
import { parseAgentHallAppended } from '@platform/agent-hall/runtime/events'

/**
 * 殿的增量读（设计 §7.2）：**事件是叫醒，事实只从读口拉**。
 *
 * 这里只做渲染层那套时序，不碰 React、不碰 IPC——端口由调用方给，所以每一条都能用假端口断言：
 * 1. 挂载先 `list({ afterSeq: 0 })` 取首页，游标记 `nextAfterSeq`；
 * 2. 收到事件且 `maxSeq > 游标` 才拉；**同一时刻只允许一个拉取在飞**，期间再来事件合并成一次补拉；
 * 3. 新行按 `work_key` 就地替换，不新增行；
 * 4. 游标失效 → 整表重载，并置 `cursorReset` 让界面提示「记录已清理」；
 * 5. 拉取失败 → `status: 'error'` + `pendingNewRecords`，**不许**画成「没有新记录」。
 */
export type AgentHallFeedPorts = Readonly<{
  list: (input: Readonly<{
    afterSeq?: number; beforeSeq?: number; limit?: number; reportableOnly?: boolean; homeSentinels?: boolean
  }>) => Promise<WorkLogPage>
  subscribe: (handler: (payload: unknown) => void) => () => void
  /** 活动内存：事件只叫醒，内容从读口拉。不传 = 这一页不看活动条。 */
  subscribeActivity?: (handler: (payload: unknown) => void) => () => void
  activity?: () => Promise<WorkLogActivitySnapshot>
}>

export type AgentHallFeedState = Readonly<{
  items: readonly WorkLogListItem[]
  /** 已经读到哪儿；`null` = 还没成功读过一次。 */
  cursor: number | null
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** 读失败：错误态 + 重试，不是空数组。 */
  unreadable: boolean
  /** 事件到了但还没拉回来的条数（失败时浮条说「有新记录没拉到」）。 */
  pendingNewRecords: number
  /** 游标失效后整表重载过：界面要提示「记录已清理，正在重载」。 */
  cursorReset: boolean
  /** 活动条快照（现在谁在干活）；还没拉到或读不到时是 null，界面说「状态未知」。 */
  activity: WorkLogActivitySnapshot | null
  /** 还有没有更早的一页（读口 hasMore；按「给满一页」算，不看总数）。 */
  hasMore: boolean
  /** 向后翻的游标：保存读口给的 `nextBeforeSeq`，不拿合并后的 items 取 min(seq)（哨兵会更旧）。 */
  olderCursor: number | null
  /** 正在取更早那一页（滚到底自动加载时用来防重入）。 */
  loadingOlder: boolean
  /** 读口报的「被隐藏的固定角色行数」（只算固定角色这一条判据）；空态区分确实没有与按规则不列。 */
  hiddenFixedRoleCount?: number
}>

export type AgentHallFeed = Readonly<{
  getState: () => AgentHallFeedState
  start: () => Promise<void>
  stop: () => void
  /** 错误态里的重试：只重拉，不重订阅。 */
  retry: () => Promise<void>
  /** 取更早一页（殿滚到底 / 点「加载更早」都走这里）；到底了或正在取就什么都不做。 */
  loadOlder: () => Promise<void>
}>

const EMPTY: AgentHallFeedState = Object.freeze({
  items: Object.freeze([]),
  cursor: null,
  status: 'idle',
  unreadable: false,
  pendingNewRecords: 0,
  cursorReset: false,
  activity: null,
  hasMore: false,
  olderCursor: null,
  loadingOlder: false,
  hiddenFixedRoleCount: 0
})

/**
 * 按 `work_key` 就地替换（新行赢），整体**按发生时刻倒序**（同一时刻按 `seq` 倒序）——
 * 最近发生的在前。
 *
 * 为什么不是按 `seq`：`seq` 是写入顺序，不是发生顺序。2026-12-11 真机就是这一条被打破的：
 * 卯兔 20:00 那行是补记（写入晚，seq 更大），申猴 21:16 那批更早写进库——按 seq 排，20:00 会
 * 插到 21:16 上面。读者要的是时间轴，所以以 `occurredAt` 为第一键；同一时刻再用 seq 定先后
 * （补记与原始行同秒时，后写的那条在后）。
 */
export function mergeWorkLogItems(
  current: readonly WorkLogListItem[],
  incoming: readonly WorkLogListItem[]
): readonly WorkLogListItem[] {
  const byWorkKey = new Map<string, WorkLogListItem>()
  for (const item of current) byWorkKey.set(item.workKey, item)
  for (const item of incoming) byWorkKey.set(item.workKey, item)
  return Object.freeze([...byWorkKey.values()].sort(compareByOccurrence))
}

/**
 * 时间轴顺序：发生时刻倒序，同一时刻按 `seq` 倒序。
 * 折叠在前、排序在后（`mergeWorkLogItems` 先按 workKey 合并再排），折叠不影响顺序。
 */
export function compareByOccurrence(left: WorkLogListItem, right: WorkLogListItem): number {
  const leftAt = Date.parse(left.occurredAt)
  const rightAt = Date.parse(right.occurredAt)
  if (Number.isFinite(leftAt) && Number.isFinite(rightAt) && leftAt !== rightAt) return rightAt - leftAt
  return right.seq - left.seq
}

/** 事件合并窗口（设计 §7.3.1）：窗口内只记 maxSeq，窗口结束才拉一次。 */
export const WORK_LOG_FEED_COALESCE_MS = 250

export function createAgentHallFeed(input: Readonly<{
  ports: AgentHallFeedPorts
  onChange?: (state: AgentHallFeedState) => void
  limit?: number
  /**
   * 殿首屏要「每只最近一条都在」（用户 2026-12-14）：首屏那一页带上读口的哨兵；
   * 增量与翻页不带，免得旧页里重复冒出别人的行。
   */
  homeSentinels?: boolean
  /** 合并窗口；测试传 0 或自定义调度器，生产用默认 250ms。 */
  coalesceMs?: number
  /** 定时器注入（只给用例用：让窗口可以被显式推进，不必等真实时间）。 */
  schedule?: (run: () => void, ms: number) => unknown
  cancel?: (handle: unknown) => void
}>): AgentHallFeed {
  const { ports } = input
  const limit = input.limit ?? 10
  const coalesceMs = input.coalesceMs ?? WORK_LOG_FEED_COALESCE_MS
  const schedule = input.schedule ?? ((run: () => void, ms: number) => setTimeout(run, ms))
  const cancel = input.cancel ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  let state: AgentHallFeedState = EMPTY
  let unsubscribe: (() => void) | undefined
  let unsubscribeActivity: (() => void) | undefined
  let inFlight = false
  let queued = false
  let maxEventSeq = 0
  let windowHandle: unknown
  let windowOpen = false
  let windowCount = 0

  function setState(next: AgentHallFeedState): void {
    state = next
    input.onChange?.(state)
  }

  async function pull(reset: boolean): Promise<void> {
    if (inFlight) {
      queued = true
      return
    }
    inFlight = true
    // 「记录已清理」是一次性提示：下一次真正往前拉的请求就该收起来，不常驻在页上。
    setState({ ...state, status: 'loading', unreadable: false, ...(reset ? {} : { cursorReset: false }) })
    try {
      // 首次/重载取**最新一页**（默认分支：seq 倒序）；只有增量才带 afterSeq。
      // 2026-12-11 真机：之前首次也用 afterSeq:0，拿到的是**最老的 50 行**（当时几乎全是丑牛），
      // 于是首屏看起来「只有丑牛」。
      const firstPage = reset || state.cursor === null
      const page = firstPage
        ? await ports.list({ limit, reportableOnly: true, ...(input.homeSentinels === true ? { homeSentinels: true } : {}) })
        : await ports.list({ afterSeq: state.cursor!, limit, reportableOnly: true })
      if (page.cursorExpired && !reset) {
        // 中间那段已经被保留期删了：整表重载，并让界面说一句「记录已清理」。
        inFlight = false
        setState({ ...state, status: 'loading', cursorReset: true })
        await pull(true)
        return
      }
      const items = reset ? page.items : mergeWorkLogItems(state.items, page.items)
      setState({
        items,
        cursor: firstPage ? (page.items[0]?.seq ?? null) : (page.nextAfterSeq ?? state.cursor),
        status: 'ready',
        unreadable: false,
        pendingNewRecords: 0,
        cursorReset: state.cursorReset,
        activity: state.activity,
        // 首屏那一页的 hasMore 决定「还有没有更早的」；增量只往新那头走，不动它。
        hasMore: firstPage ? page.hasMore : state.hasMore,
        olderCursor: firstPage ? page.nextBeforeSeq : state.olderCursor,
        loadingOlder: state.loadingOlder,
        hiddenFixedRoleCount: firstPage
          ? (page.hiddenFixedRoleCount ?? 0)
          : (state.hiddenFixedRoleCount ?? 0) + (page.hiddenFixedRoleCount ?? 0)
      })
    } catch {
      // 读失败 ≠ 没有新记录：保留已读到的行，标错误态，等读者点重试。
      setState({
        ...state,
        status: 'error',
        unreadable: true,
        activity: state.activity,
        hasMore: state.hasMore,
        olderCursor: state.olderCursor,
        loadingOlder: state.loadingOlder,
        hiddenFixedRoleCount: state.hiddenFixedRoleCount ?? 0
      })
    } finally {
      inFlight = false
      if (queued) {
        queued = false
        // 在飞期间又来了事件：合并成一次补拉。
        await pull(false)
      }
    }
  }

  async function pullActivity(): Promise<void> {
    if (ports.activity === undefined) return
    try {
      const snapshot = await ports.activity()
      setState({ ...state, activity: snapshot })
    } catch {
      // 活动读不到：保留上一次快照（没有就是 null），界面说「状态未知」，不许画成没人干活。
      setState({ ...state, activity: state.activity })
    }
  }

  function onActivityEvent(): void {
    void pullActivity()
  }

  /**
   * 事件只「叫醒」：窗口内进来的事件只推进 maxSeq 与计数，窗口结束才拉一次。
   * 这样一串工作记录（分析 running→succeeded、推送、采集）只换一次读口、一次渲染。
   */
  function onEvent(raw: unknown): void {
    const payload: AgentHallAppendedPayload | undefined = parseAgentHallAppended(raw)
    if (payload === undefined) return
    if (state.cursor !== null && payload.maxSeq <= state.cursor) return
    maxEventSeq = Math.max(maxEventSeq, payload.maxSeq)
    windowCount += 1
    if (windowOpen) return
    windowOpen = true
    windowHandle = schedule(closeWindow, coalesceMs)
  }

  /** 窗口结束：一次 setState（浮条计数）+ 一次拉取；在飞则只记排队。 */
  function closeWindow(): void {
    windowOpen = false
    const seen = windowCount
    windowCount = 0
    if (seen > 0) setState({ ...state, pendingNewRecords: state.pendingNewRecords + seen })
    if (inFlight) {
      queued = true
      return
    }
    void pull(false)
  }

  return Object.freeze({
    getState: () => state,
    async start() {
      unsubscribe?.()
      unsubscribe = ports.subscribe(onEvent)
      unsubscribeActivity?.()
      unsubscribeActivity = ports.subscribeActivity?.(onActivityEvent)
      // 恢复可见时也要「补差」而不是整表重载：游标在就拉增量，只有首挂/失效才从 0 起。
      await Promise.all([pull(state.cursor === null), pullActivity()])
    },
    stop() {
      unsubscribe?.()
      unsubscribe = undefined
      unsubscribeActivity?.()
      unsubscribeActivity = undefined
      // 停订阅必须把窗口也停掉：否则停了之后还会补拉一次。
      if (windowOpen) {
        cancel(windowHandle)
        windowOpen = false
        windowCount = 0
      }
    },
    async retry() {
      if (inFlight) return
      await pull(state.cursor === null)
    },
    /**
     * 更早一页（用户 2026-12-14：滚到底自动加载，按钮留作兜底）。
     * 游标用读口给的 `nextBeforeSeq`（已保存）；不拿合并后的 items 取 min(seq)，否则首屏哨兵
     * 比常规页最旧还旧时会把翻页游标拉回去、跳过中间整段。`hasMore` 以读口给的为准。
     */
    async loadOlder() {
      if (inFlight || state.loadingOlder || !state.hasMore || state.items.length === 0) return
      const oldest = state.olderCursor
      if (oldest === null) return
      setState({ ...state, loadingOlder: true })
      try {
        const page = await ports.list({ beforeSeq: oldest, limit, reportableOnly: true })
        setState({
          ...state,
          items: mergeWorkLogItems(state.items, page.items),
          hasMore: page.hasMore,
          olderCursor: page.nextBeforeSeq,
          loadingOlder: false,
          unreadable: false,
          status: 'ready',
          hiddenFixedRoleCount: (state.hiddenFixedRoleCount ?? 0) + (page.hiddenFixedRoleCount ?? 0)
        })
      } catch {
        // 取更早失败：保留已读到的行，标错误态、放开重入，读者可以再滚一次或点重试。
        setState({ ...state, loadingOlder: false, unreadable: true, status: 'error' })
      }
    }
  })
}
