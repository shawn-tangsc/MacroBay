import { describe, expect, it, vi } from 'vitest'

import type { WindowProcessMemory } from '../../window/windowMemoryObservation'

/**
 * 取数侧的判据只有一条但要紧：**一轮采样只取一次进程表**。
 * `cpu.percentCPUUsage` 是「自上次调用以来」的平均，逐窗口各调一次会让后面的窗口拿到 ≈0，
 * 而「55% CPU 是哪个窗口」正是这行日志要回答的问题——所以这条在这里断，而不是靠 review。
 */
const electron = vi.hoisted(() => ({
  getAllWebContents: vi.fn(),
  getAppMetrics: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getAppMetrics: electron.getAppMetrics },
  webContents: { getAllWebContents: electron.getAllWebContents }
}))

const { createElectronWindowMemoryReader } = await import('./windowMemoryObserver')

function contents(input: { id: number; pid: number; url: string; destroyed?: boolean }) {
  return {
    id: input.id,
    isDestroyed: () => input.destroyed === true,
    getURL: () => input.url,
    getOSProcessId: () => input.pid
  }
}

describe('electron window memory reader', () => {
  it('takes the process table once per sample so every window gets a real CPU reading', async () => {
    electron.getAllWebContents.mockReturnValue([
      contents({ id: 7, pid: 24505, url: 'http://127.0.0.1:3080/i/abc?token=secret' }),
      contents({ id: 9, pid: 24600, url: 'http://127.0.0.1:3080/' })
    ])
    electron.getAppMetrics.mockReturnValue([
      { pid: 24505, memory: { workingSetSize: 2_936_012, peakWorkingSetSize: 3_000_000 }, cpu: { percentCPUUsage: 54.9 } },
      { pid: 24600, memory: { workingSetSize: 357_376, peakWorkingSetSize: 400_000 }, cpu: { percentCPUUsage: 0.4 } }
    ])

    const reader = createElectronWindowMemoryReader()
    reader.onSampleStart()
    const targets = reader.listTargets()
    const readings: Array<WindowProcessMemory | null> = []
    for (const target of targets) readings.push(await reader.readProcessMemory(target))

    expect(electron.getAppMetrics).toHaveBeenCalledTimes(1)
    expect(readings).toEqual([
      { residentKb: 2_936_012, cpuPercent: 54.9 },
      { residentKb: 357_376, cpuPercent: 0.4 }
    ])
    // 目标是脱敏后的地址：令牌不进日志。
    expect(targets.map((target) => target.url)).toEqual(['http://127.0.0.1:3080/i/abc', 'http://127.0.0.1:3080/'])
  })

  it('skips a window whose process already left instead of reporting a zero', async () => {
    electron.getAllWebContents.mockReturnValue([contents({ id: 9, pid: 24600, url: 'http://127.0.0.1:3080/' })])
    electron.getAppMetrics.mockReturnValue([])

    const reader = createElectronWindowMemoryReader()
    reader.onSampleStart()
    const [target] = reader.listTargets()

    await expect(reader.readProcessMemory(target)).resolves.toBeNull()
  })

  it('drops destroyed webContents and windows with no os process id', async () => {
    electron.getAllWebContents.mockReturnValue([
      contents({ id: 1, pid: 100, url: 'about:blank', destroyed: true }),
      contents({ id: 2, pid: 0, url: 'about:blank' })
    ])

    const reader = createElectronWindowMemoryReader()
    reader.onSampleStart()
    const targets = reader.listTargets()

    expect(targets).toHaveLength(1)
    expect(targets[0]?.webContentsId).toBe(2)
    await expect(reader.readProcessMemory(targets[0]!)).resolves.toBeNull()
  })
})
