import type { WorkLogAppendedPayload } from '../../../contracts/intelligenceWorkLogEvent'
import { parseWorkLogAppended } from '../../../contracts/intelligenceWorkLogEvent'
import type { WorkLogListItem, WorkLogPage } from '../../../service/intelligence/store/workLogStore'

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
export type WorkLogFeedPorts = Readonly<{
  list: (input: Readonly<{ afterSeq?: number; beforeSeq?: number; limit?: number }>) => Promise<WorkLogPage>
  subscribe: (handler: (payload: unknown) => void) => () => void
}>

export type WorkLogFeedState = Readonly<{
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
}>

export type WorkLogFeed = Readonly<{
  getState: () => WorkLogFeedState
  start: () => Promise<void>
  stop: () => void
  /** 错误态里的重试：只重拉，不重订阅。 */
  retry: () => Promise<void>
}>

const EMPTY: WorkLogFeedState = Object.freeze({
  items: Object.freeze([]),
  cursor: null,
  status: 'idle',
  unreadable: false,
  pendingNewRecords: 0,
  cursorReset: false
})

/** 按 `work_key` 就地替换（新行赢），整体按 `seq` 倒序——最近发生的在前。 */
export function mergeWorkLogItems(
  current: readonly WorkLogListItem[],
  incoming: readonly WorkLogListItem[]
): readonly WorkLogListItem[] {
  const byWorkKey = new Map<string, WorkLogListItem>()
  for (const item of current) byWorkKey.set(item.workKey, item)
  for (const item of incoming) byWorkKey.set(item.workKey, item)
  return Object.freeze([...byWorkKey.values()].sort((left, right) => right.seq - left.seq))
}

export function createWorkLogFeed(input: Readonly<{
  ports: WorkLogFeedPorts
  onChange?: (state: WorkLogFeedState) => void
  limit?: number
}>): WorkLogFeed {
  const { ports } = input
  const limit = input.limit ?? 50
  let state: WorkLogFeedState = EMPTY
  let unsubscribe: (() => void) | undefined
  let inFlight = false
  let queued = false
  let maxEventSeq = 0

  function setState(next: WorkLogFeedState): void {
    state = next
    input.onChange?.(state)
  }

  async function pull(reset: boolean): Promise<void> {
    if (inFlight) {
      queued = true
      return
    }
    inFlight = true
    setState({ ...state, status: 'loading', unreadable: false })
    try {
      // 首次与整表重载都从 0 起；增量从游标起。
      const afterSeq = reset || state.cursor === null ? 0 : state.cursor
      const page = await ports.list({ afterSeq, limit })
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
        cursor: page.nextAfterSeq ?? afterSeq,
        status: 'ready',
        unreadable: false,
        pendingNewRecords: 0,
        cursorReset: reset ? state.cursorReset : state.cursorReset
      })
    } catch {
      // 读失败 ≠ 没有新记录：保留已读到的行，标错误态，等读者点重试。
      setState({ ...state, status: 'error', unreadable: true })
    } finally {
      inFlight = false
      if (queued) {
        queued = false
        // 在飞期间又来了事件：合并成一次补拉。
        await pull(false)
      }
    }
  }

  function onEvent(raw: unknown): void {
    const payload: WorkLogAppendedPayload | undefined = parseWorkLogAppended(raw)
    if (payload === undefined) return
    if (state.cursor !== null && payload.maxSeq <= state.cursor) return
    maxEventSeq = Math.max(maxEventSeq, payload.maxSeq)
    if (inFlight) {
      queued = true
      setState({ ...state, pendingNewRecords: state.pendingNewRecords + 1 })
      return
    }
    void pull(false)
  }

  return Object.freeze({
    getState: () => state,
    async start() {
      unsubscribe?.()
      unsubscribe = ports.subscribe(onEvent)
      await pull(true)
    },
    stop() {
      unsubscribe?.()
      unsubscribe = undefined
    },
    async retry() {
      if (inFlight) return
      await pull(state.cursor === null)
    }
  })
}
