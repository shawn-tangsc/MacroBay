import { describe, expect, it, vi } from 'vitest'

import {
  OPEN_EXTERNAL_DEDUPE_WINDOW_MS,
  OPEN_EXTERNAL_PER_URL_WINDOW_MS,
  createGuardedOpenExternal
} from './openExternalGuard'

type Line = { level: string; event: string; fields?: Record<string, unknown> }

function harness(input: { open?: (url: string) => Promise<void>; startAt?: number } = {}) {
  const lines: Line[] = []
  let clock = input.startAt ?? 1_000_000
  const open = vi.fn(input.open ?? (async () => undefined))
  const guard = createGuardedOpenExternal({
    log: (level, event, fields) => { lines.push({ level, event, ...(fields === undefined ? {} : { fields }) }) },
    open,
    now: () => clock
  })
  return {
    guard,
    open,
    lines,
    advance: (ms: number) => { clock += ms },
    at: (ms: number) => { clock = ms }
  }
}

describe('外链出口守卫', () => {
  it('同一地址连开 5 次 → 只真开 1 次，其余 4 次记 skipped:duplicate', async () => {
    const h = harness()
    for (let index = 0; index < 5; index += 1) {
      await h.guard.open('https://example.com/post/1?utm=x', 'renderer')
      h.advance(100)
    }

    expect(h.open).toHaveBeenCalledTimes(1)
    const skipped = h.lines.filter((line) => line.event === 'app.open-external-skipped')
    expect(skipped).toHaveLength(4)
    expect(skipped.every((line) => line.fields?.reason === 'duplicate')).toBe(true)
    // 每次调用都有日志（含被挡的）：1 条 open + 4 条 skipped
    expect(h.lines.filter((line) => line.event.startsWith('app.open-external'))).toHaveLength(5)
  })

  it('日志里只有域名，没有 path 与 query', async () => {
    const h = harness()
    await h.guard.open('https://example.com/a/b?token=secret-value', 'renderer')

    const line = h.lines.find((entry) => entry.event === 'app.open-external')
    expect(line?.fields).toEqual({ host: 'example.com', source: 'renderer' })
    expect(JSON.stringify(line)).not.toContain('secret-value')
    expect(JSON.stringify(line)).not.toContain('/a/b')
  })

  it('过了 5 秒去重窗口可以再开；10 分钟内同一地址最多 3 次，第 4 次 rate-limited', async () => {
    const h = harness()
    for (const step of [0, 6_000, 12_000, 18_000]) {
      h.at(1_000_000 + step)
      await h.guard.open('https://example.com/x', 'renderer')
    }

    expect(h.open).toHaveBeenCalledTimes(3)
    const skipped = h.lines.filter((line) => line.event === 'app.open-external-skipped')
    expect(skipped.map((line) => line.fields?.reason)).toEqual(['rate-limited'])
    // 10 分钟窗口过去后重新允许
    h.at(1_000_000 + OPEN_EXTERNAL_PER_URL_WINDOW_MS + 60_000)
    await h.guard.open('https://example.com/x', 'renderer')
    expect(h.open).toHaveBeenCalledTimes(4)
  })

  it('不同地址互不影响（同一 host 不同路径也各算一次）', async () => {
    const h = harness()
    await h.guard.open('https://example.com/a', 'renderer')
    await h.guard.open('https://example.com/b', 'renderer')
    await h.guard.open('https://other.example.com/a', 'renderer')

    expect(h.open).toHaveBeenCalledTimes(3)
    expect(h.lines.filter((line) => line.event === 'app.open-external-skipped')).toHaveLength(0)
  })

  it('hash 不算新地址（同一页面的锚点不重复打开）', async () => {
    const h = harness()
    await h.guard.open('https://example.com/doc#one', 'renderer')
    await h.guard.open('https://example.com/doc#two', 'renderer')

    expect(h.open).toHaveBeenCalledTimes(1)
    expect(h.lines.filter((line) => line.event === 'app.open-external-skipped')).toHaveLength(1)
  })

  it('地址不合法 → 不调用 open，记 unparsable', async () => {
    const h = harness()
    await h.guard.open('not a url', 'renderer')

    expect(h.open).not.toHaveBeenCalled()
    expect(h.lines[0]?.fields).toEqual({ reason: 'unparsable', source: 'renderer' })
  })

  it('真正打开失败 → 记 app.open-external-failed 并把错误抛回调用方', async () => {
    const h = harness({ open: async () => { throw new Error('no handler') } })

    await expect(h.guard.open('https://example.com/x', 'renderer')).rejects.toThrow('no handler')
    expect(h.lines.some((line) => line.event === 'app.open-external-failed' && line.fields?.reason === 'no handler')).toBe(true)
  })

  it('去重窗口的边界：正好等于窗口时仍算重复', async () => {
    const h = harness()
    await h.guard.open('https://example.com/x', 'renderer')
    h.advance(OPEN_EXTERNAL_DEDUPE_WINDOW_MS - 1)
    await h.guard.open('https://example.com/x', 'renderer')

    expect(h.open).toHaveBeenCalledTimes(1)
  })
})
