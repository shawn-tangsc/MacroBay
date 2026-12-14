import { describe, expect, it } from 'vitest'

import type { WorkLogListItem, WorkLogPage } from '../../../service/intelligence/store/workLogStore'
import { createWorkLogFeed, mergeWorkLogItems } from './workLogFeed'

/**
 * 用例把合并窗口收成「同步执行」：这些用例断的是拉取/合并/游标语义，不是时序。
 * 窗口本身的契约（250ms、尾事件必达、stop 清定时器）由 workLogFeedCoalesce.test.ts 单独钉。
 */
const immediateWindow = { schedule: (run: () => void) => { run(); return undefined }, cancel: () => undefined }


/**
 * 殿的增量时序（设计 §7.2）。这里守的是四条能反向变红的行为：
 * 1. 事件只拿来「叫醒」——`maxSeq` 不大于游标就不拉；
 * 2. 同一时刻只有一个拉取在飞，期间的事件合并成一次补拉；
 * 3. 新行按 `work_key` 就地替换，不新增行；
 * 4. 拉取失败＝错误态 + 重试（`pendingNewRecords`），不是「没有新记录」；游标失效＝整表重载 + 提示。
 */
function item(seq: number, workKey: string, revision = 1): WorkLogListItem {
  return {
    seq, workKey, revision, actorKey: 'zodiac-rat', moduleId: 'market-state',
    eventKind: 'ai-action', status: 'running', titleKey: 'k', titleParams: {},
    occurredAt: '2026-12-09T05:00:00.000Z', recordedAt: '2026-12-09T05:00:00.000Z',
    bodyState: 'ok', detailRef: {}
  }
}

function page(items: readonly WorkLogListItem[], input: Readonly<{
  nextAfterSeq?: number | null
  cursorExpired?: boolean
}> = {}): WorkLogPage {
  return {
    items,
    nextAfterSeq: input.nextAfterSeq ?? (items.length === 0 ? 0 : Math.max(...items.map((entry) => entry.seq))),
    nextBeforeSeq: null,
    oldestSeq: 1,
    hasMore: false,
    cursorExpired: input.cursorExpired ?? false
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((resolveFn, rejectFn) => { resolve = resolveFn; reject = rejectFn })
  return { promise, resolve, reject }
}

function harness(responses: Array<() => Promise<WorkLogPage>>) {
  const calls: Array<{ afterSeq?: number; beforeSeq?: number; limit?: number; reportableOnly?: boolean }> = []
  let handler: ((payload: unknown) => void) | undefined
  const ports = {
    list: async (input: { afterSeq?: number; beforeSeq?: number; limit?: number; reportableOnly?: boolean }) => {
      calls.push(input)
      const next = responses.shift()
      if (next === undefined) throw new Error('no-scripted-response')
      return next()
    },
    subscribe: (next: (payload: unknown) => void) => { handler = next; return () => { handler = undefined } }
  }
  return { ports, calls, emit: (payload: unknown) => handler?.(payload) }
}

describe('workLogFeed：事件是叫醒，事实从读口拉', () => {
  it('挂载取**最新一页**（不带 afterSeq），游标记最新 seq（2026-12-11：首屏不再取最老页）', async () => {
    const { ports, calls } = harness([async () => page([item(3, 'run:a'), item(2, 'run:b')])])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()

    expect(calls).toEqual([{ limit: 10, reportableOnly: true }])
    expect(feed.getState().cursor).toBe(3)
    expect(feed.getState().items.map((entry) => entry.workKey)).toEqual(['run:a', 'run:b'])
  })

  it('首屏第一条必须是最新那条，且能同时看到多个 actor（2026-12-11：之前取的是最老一页，几乎全丑牛）', async () => {
    const latestRat = { ...item(9, 'run:rat-latest'), occurredAt: '2026-12-11T08:15:00.000Z' }
    const monkey = { ...item(8, 'run:monkey'), actorKey: 'zodiac-monkey' as const, occurredAt: '2026-12-11T08:00:00.000Z' }
    const ox = { ...item(7, 'run:ox-old'), actorKey: 'zodiac-ox' as const, occurredAt: '2026-12-08T15:01:00.000Z' }
    const { ports, calls } = harness([async () => page([latestRat, monkey, ox])])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()
    // 首屏不带 afterSeq = 走读口「最新在前」的默认分支
    expect(calls).toEqual([{ limit: 10, reportableOnly: true }])
    expect(feed.getState().items[0]!.seq).toBe(9)
    expect(new Set(feed.getState().items.map((entry) => entry.actorKey)).size).toBeGreaterThan(1)
    expect(feed.getState().cursor).toBe(9)
  })

  it('maxSeq 不大于游标不拉；大于才拉一次，且用游标做 afterSeq', async () => {
    const { ports, calls, emit } = harness([
      async () => page([item(3, 'run:a')]),
      async () => page([item(4, 'run:c')])
    ])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()

    emit({ maxSeq: 3 })
    emit({ maxSeq: 2 })
    await Promise.resolve()
    expect(calls).toHaveLength(1)

    emit({ maxSeq: 4 })
    await Promise.resolve()
    await Promise.resolve()
    expect(calls[1]).toEqual({ afterSeq: 3, limit: 10, reportableOnly: true })
  })

  it('一次拉取在飞时再来两个事件：合并成一次补拉', async () => {
    const slow = deferred<WorkLogPage>()
    const { ports, calls, emit } = harness([
      async () => page([item(3, 'run:a')]),
      () => slow.promise,
      async () => page([item(5, 'run:c')])
    ])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()

    emit({ maxSeq: 4 })
    emit({ maxSeq: 5 })
    emit({ maxSeq: 6 })
    // 窗口化后语义发生变化：事件在窗口内一律计为「还没拉回来的新记录」，
    // 所以 3 条事件都在等，浮条说 3 条（以前第一条立刻拉走，只剩 2）。
    expect(feed.getState().pendingNewRecords).toBe(3)

    slow.resolve(page([item(4, 'run:b')]))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(calls).toHaveLength(3)
    expect(feed.getState().cursor).toBe(5)
    expect(feed.getState().pendingNewRecords).toBe(0)
  })

  it('新行按 work_key 就地替换：同一条链从 running 到 succeeded 只是同一行换状态', () => {
    const running = item(2, 'run:a', 1)
    const succeeded = { ...item(3, 'run:a', 2), status: 'succeeded' as const }
    const merged = mergeWorkLogItems([running, item(1, 'run:b')], [succeeded])
    expect(merged).toHaveLength(2)
    expect(merged[0]!.status).toBe('succeeded')
  })

  it('游标失效：整表重载，并置 cursorReset 让界面提示', async () => {
    const { ports, calls, emit } = harness([
      async () => page([item(3, 'run:a')]),
      async () => page([], { cursorExpired: true }),
      async () => page([item(20, 'run:z')], { nextAfterSeq: 20 })
    ])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()

    emit({ maxSeq: 10 })
    await new Promise((resolve) => setTimeout(resolve, 0))

    // 增量那一拉说游标失效 → 重新取最新一页（不带 afterSeq），并让界面提示「记录已清理」。
    expect(calls.map((call) => call.afterSeq)).toEqual([undefined, 3, undefined])
    expect(feed.getState().cursorReset).toBe(true)
    expect(feed.getState().items.map((entry) => entry.workKey)).toEqual(['run:z'])
  })

  it('「记录已清理」是一次性提示：下一次增量拉到东西就收起来', async () => {
    const { ports, emit } = harness([
      async () => page([item(3, 'run:a')]),
      async () => page([], { cursorExpired: true }),
      async () => page([item(20, 'run:z')], { nextAfterSeq: 20 }),
      async () => page([item(21, 'run:y')], { nextAfterSeq: 21 })
    ])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()

    emit({ maxSeq: 10 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(feed.getState().cursorReset).toBe(true)

    // 又来了新行：这次不是重载，提示应当收起（它只在「刚清理完」那一刻有意义）。
    emit({ maxSeq: 21 })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(feed.getState().cursorReset).toBe(false)
  })

  it('拉取失败：错误态 + 保留已读到的行；重试成功后恢复', async () => {
    const failing = deferred<WorkLogPage>()
    const { ports, emit } = harness([
      async () => page([item(3, 'run:a')]),
      () => failing.promise,
      async () => page([item(4, 'run:b')])
    ])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()

    emit({ maxSeq: 9 })
    await Promise.resolve()
    failing.reject(new Error('read-failed'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(feed.getState().status).toBe('error')
    expect(feed.getState().unreadable).toBe(true)
    expect(feed.getState().items).toHaveLength(1)

    await feed.retry()
    expect(feed.getState().status).toBe('ready')
    expect(feed.getState().items).toHaveLength(2)
  })

  it('畸形的叫醒载荷整条丢掉，不去全量重读', async () => {
    const { ports, calls, emit } = harness([async () => page([item(3, 'run:a')])])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()
    emit({ maxSeq: 0 })
    emit({ maxSeq: 'x' })
    emit(null)
    await Promise.resolve()
    expect(calls).toHaveLength(1)
  })
})

/**
 * 滚到底加载更早（用户 2026-12-14）：读口每批 10 条可汇报行，`hasMore` 按「给满一页」算——
 * 最后一页恰好 10 条时会多要一次空页，那一次才是真到底。这里断的是**调用次数**，不是界面。
 */
describe('workLogFeed：加载更早（每批 10 条可汇报行）', () => {
  it('首屏 10 条 hasMore=true；滚到底取下一批 10 条，不重不漏', async () => {
    const first = Array.from({ length: 10 }, (_, index) => item(100 - index, `run:a${String(index)}`))
    const older = Array.from({ length: 10 }, (_, index) => item(90 - index, `run:b${String(index)}`))
    const { ports, calls } = harness([
      async () => ({ ...page(first), hasMore: true }),
      async () => ({ ...page(older), hasMore: true })
    ])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()
    expect(feed.getState().items).toHaveLength(10)
    expect(feed.getState().hasMore).toBe(true)
    await feed.loadOlder()
    const state = feed.getState()
    expect(state.items).toHaveLength(20)
    // 不重不漏：20 条 workKey 互不相同，最旧那条 81 在页尾。
    expect(new Set(state.items.map((entry) => entry.workKey)).size).toBe(20)
    expect(Math.min(...state.items.map((entry) => entry.seq))).toBe(81)
    // 第二批的游标是本屏最旧那条（81），不是第一批的。
    expect(calls[1]).toEqual({ beforeSeq: 91, limit: 10, reportableOnly: true })
  })

  it('最后一页恰好 10 条：会多请求一次空页，之后不再请求（断 list 调用次数）', async () => {
    const first = Array.from({ length: 10 }, (_, index) => item(100 - index, `run:a${String(index)}`))
    const last = Array.from({ length: 10 }, (_, index) => item(90 - index, `run:b${String(index)}`))
    const { ports, calls } = harness([
      async () => ({ ...page(first), hasMore: true }),
      async () => ({ ...page(last), hasMore: true }),
      async () => ({ ...page([]), hasMore: false })
    ])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()
    await feed.loadOlder()
    expect(feed.getState().items).toHaveLength(20)
    expect(feed.getState().hasMore).toBe(true)
    // 最后那批给满 10 条 → 还会再要一次；这次是空页，才算到底。
    await feed.loadOlder()
    expect(calls).toHaveLength(3)
    expect(feed.getState().hasMore).toBe(false)
    expect(feed.getState().items).toHaveLength(20)
    // 到底以后再滚、再点，都不再请求读口。
    await feed.loadOlder()
    await feed.loadOlder()
    expect(calls).toHaveLength(3)
  })

  it('取更早失败：保留已读到的行、进错误态、可以再试（不当成「没有更早的了」）', async () => {
    const first = Array.from({ length: 10 }, (_, index) => item(100 - index, `run:a${String(index)}`))
    const { ports } = harness([
      async () => ({ ...page(first), hasMore: true }),
      async () => { throw new Error('ipc-down') }
    ])
    const feed = createWorkLogFeed({ ports, ...immediateWindow })
    await feed.start()
    await feed.loadOlder()
    expect(feed.getState().unreadable).toBe(true)
    expect(feed.getState().items).toHaveLength(10)
    expect(feed.getState().hasMore).toBe(true)
  })
})
