import { describe, expect, it, vi } from 'vitest'

import { syncPresetsWithRestart } from './bypassEmbedPresetSync.ts'

describe('预置写盘 + 需要时重启（启动期与运行期同一条判据）', () => {
  it('文件变了、它正在跑 → 重启一次并留日志', () => {
    const restart = vi.fn()
    const log = vi.fn()
    const result = syncPresetsWithRestart({
      apply: () => 'rewritten',
      isRunning: () => true,
      restart,
      log
    })
    expect(result).toBe('rewritten')
    expect(restart).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith('preset-updated → restart', { result: 'rewritten' })
  })

  it('文件变了、它没在跑 → 只写盘，不为了更新拉起用户没打开的进程', () => {
    const restart = vi.fn()
    const log = vi.fn()
    const result = syncPresetsWithRestart({
      apply: () => 'written',
      isRunning: () => false,
      restart,
      log
    })
    expect(result).toBe('written')
    expect(restart).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('preset-synced', { result: 'written' })
  })

  it('文件没变 → 不写（apply 已返回 already）、不重启、不刷日志噪音', () => {
    const restart = vi.fn()
    const log = vi.fn()
    const result = syncPresetsWithRestart({
      apply: () => 'already',
      isRunning: () => true,
      restart,
      log
    })
    expect(result).toBe('already')
    expect(restart).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('preset-unchanged')
  })

  it('写不进去 → 不重启（拿不到新内容时重启只会白抖一次）', () => {
    const restart = vi.fn()
    const log = vi.fn()
    const result = syncPresetsWithRestart({
      apply: () => 'failed: write EACCES',
      isRunning: () => true,
      restart,
      log
    })
    expect(result).toBe('failed: write EACCES')
    expect(restart).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith('presets-skip', { result: 'failed: write EACCES' })
  })
})
