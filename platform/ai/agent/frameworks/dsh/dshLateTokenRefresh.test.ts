import { afterEach, describe, expect, it, vi } from 'vitest'

import { createRecordWithTokenRefresh } from './dshLateTokenRefresh'
import type { GroupTaskRecordRevision, GroupTaskRun } from './dshGroupTaskRuntime'

/** 收口后一次 120s 延迟 token 补写（§9.36.7）：只一次、不重试、running 不排。 */
const run = { workKey: 'postgen:x@1' } as GroupTaskRun
const rev = (status: GroupTaskRecordRevision['status']): GroupTaskRecordRevision => ({
  revision: 3, status, actorKey: 'zodiac-snake', object: 'x', summary: 's'
})

afterEach(() => { vi.useRealTimers() })

describe('收口后 token 延迟补写', () => {
  it('终态 record 写完后 120s 调一次 refresh；running 不排；无变化由业务侧不写', () => {
    vi.useFakeTimers()
    const recorded: GroupTaskRecordRevision[] = []
    let refreshes = 0
    const record = createRecordWithTokenRefresh({
      record: (_run, revision) => { recorded.push(revision) },
      refresh: () => { refreshes += 1 }
    })
    record(run, rev('running'))
    expect(vi.getTimerCount()).toBe(0)
    record(run, rev('succeeded'))
    expect(recorded).toHaveLength(2)
    expect(refreshes).toBe(0)
    vi.advanceTimersByTime(119_999)
    expect(refreshes).toBe(0)
    vi.advanceTimersByTime(1)
    expect(refreshes).toBe(1)
    // 只排一次：再写终态不会排第二个。
    record(run, rev('succeeded'))
    vi.advanceTimersByTime(120_000)
    expect(refreshes).toBe(1)
  })
})
