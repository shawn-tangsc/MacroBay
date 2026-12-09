import { describe, expect, it, vi } from 'vitest'

import {
  WINDOW_MEMORY_INTERVAL_MS,
  createWindowMemoryObservation,
  sanitizeWindowUrl,
  type WindowMemoryTarget,
  type WindowProcessMemory
} from './windowMemoryObservation'

type LoggedLine = { level: string; event: string; fields?: Record<string, unknown> }

const mainTarget: WindowMemoryTarget = {
  webContentsId: 7,
  url: 'http://127.0.0.1:3080/i/session',
  pid: 24505
}
const viewTarget: WindowMemoryTarget = { webContentsId: 11, url: 'file:///app/out/renderer/index.html', pid: 24600 }

function harness(
  memory: Record<number, WindowProcessMemory | Error | null>,
  targets: WindowMemoryTarget[],
  onSampleStart?: () => void
) {
  const lines: LoggedLine[] = []
  const observation = createWindowMemoryObservation({
    listTargets: () => targets,
    readProcessMemory: async (target) => {
      const value = memory[target.webContentsId]
      if (value instanceof Error) throw value
      return value ?? null
    },
    onSampleStart,
    log: (level, event, fields) => {
      lines.push({ level, event, fields })
    }
  })
  return { observation, lines }
}

function memoryLines(lines: LoggedLine[]): LoggedLine[] {
  return lines.filter((line) => line.event === 'window.memory')
}

describe('window memory observation', () => {
  it('logs one line per window with pid, webContentsId and MB figures', async () => {
    const { observation, lines } = harness(
      {
        7: { residentKb: 2_936_012, privateKb: 2_600_000, sharedKb: 336_012, cpuPercent: 54.92 },
        11: { residentKb: 357_376, privateKb: 300_000, sharedKb: 57_376, cpuPercent: 0.04 }
      },
      [mainTarget, viewTarget]
    )

    const samples = await observation.sampleOnce()

    expect(samples.map((sample) => sample.webContentsId)).toEqual([7, 11])
    expect(memoryLines(lines)).toEqual([
      {
        level: 'info',
        event: 'window.memory',
        fields: {
          webContentsId: 7,
          pid: 24505,
          url: 'http://127.0.0.1:3080/i/session',
          rssMB: 2867,
          privateMB: 2539,
          sharedMB: 328,
          cpuPercent: 54.9
        }
      },
      {
        level: 'info',
        event: 'window.memory',
        fields: {
          webContentsId: 11,
          pid: 24600,
          url: 'file:///app/out/renderer/index.html',
          rssMB: 349,
          privateMB: 293,
          sharedMB: 56,
          cpuPercent: 0
        }
      }
    ])
  })

  it('logs nothing when no window exists', async () => {
    const { observation, lines } = harness({}, [])

    expect(await observation.sampleOnce()).toEqual([])
    expect(lines).toEqual([])
  })

  it('keeps sampling the other windows when one read fails, and names the failure', async () => {
    const { observation, lines } = harness(
      { 7: new Error('renderer gone'), 11: { residentKb: 2048 } },
      [mainTarget, viewTarget]
    )

    const samples = await observation.sampleOnce()

    expect(samples.map((sample) => sample.webContentsId)).toEqual([11])
    expect(lines[0]).toEqual({
      level: 'warn',
      event: 'window.memory-failed',
      fields: { webContentsId: 7, reason: 'renderer gone' }
    })
    // 只有 residentSet 时只打 rssMB，不编 private/shared。
    expect(lines[1]?.fields).toEqual({
      webContentsId: 11,
      pid: 24600,
      url: 'file:///app/out/renderer/index.html',
      rssMB: 2
    })
  })

  it('takes the shared process table once per sample, not once per window', async () => {
    const onSampleStart = vi.fn()
    const { observation } = harness(
      { 7: { residentKb: 2048 }, 11: { residentKb: 4096 } },
      [mainTarget, viewTarget],
      onSampleStart
    )

    await observation.sampleOnce()

    expect(onSampleStart).toHaveBeenCalledTimes(1)
  })

  it('samples immediately on start, then every 60 seconds, and stop cancels once', async () => {
    let scheduled: { run: () => void; intervalMs: number } | null = null
    const cancelled: unknown[] = []
    const observed: string[] = []
    const observations = vi.fn(async (_target: WindowMemoryTarget): Promise<WindowProcessMemory> => ({
      residentKb: 4096
    }))
    const observation = createWindowMemoryObservation({
      listTargets: () => [mainTarget],
      readProcessMemory: observations,
      log: (_level, event) => {
        observed.push(event)
      },
      schedule: (run, intervalMs) => {
        scheduled = { run, intervalMs }
        return 'handle'
      },
      cancel: (handle) => {
        cancelled.push(handle)
      }
    })

    const stop = observation.start()
    await vi.waitFor(() => expect(observed).toEqual(['window.memory']))
    expect(scheduled).toEqual({ run: expect.any(Function), intervalMs: WINDOW_MEMORY_INTERVAL_MS })

    scheduled!.run()
    await vi.waitFor(() => expect(observed).toEqual(['window.memory', 'window.memory']))
    expect(observations).toHaveBeenCalledTimes(2)

    stop()
    stop()
    expect(cancelled).toEqual(['handle'])
  })
})

describe('sanitizeWindowUrl', () => {
  it('drops the query and hash so a token on the query never reaches the log', () => {
    expect(sanitizeWindowUrl('http://127.0.0.1:3080/i/abc?token=secret-value#section')).toBe(
      'http://127.0.0.1:3080/i/abc'
    )
    expect(sanitizeWindowUrl('http://127.0.0.1:3080/?token=secret-value')).toBe('http://127.0.0.1:3080/')
  })

  it('keeps local file paths distinguishable and returns an empty string when unknown', () => {
    expect(sanitizeWindowUrl('file:///app/out/renderer/index.html?x=1')).toBe('file:///app/out/renderer/index.html')
    expect(sanitizeWindowUrl('about:blank')).toBe('about:blank')
    expect(sanitizeWindowUrl('')).toBe('')
  })

  it('truncates a very long address instead of writing a whole line of noise', () => {
    const long = `http://127.0.0.1:3080/${'a'.repeat(400)}`
    const sanitized = sanitizeWindowUrl(long)
    expect(sanitized.length).toBe(181)
    expect(sanitized.endsWith('…')).toBe(true)
  })
})
