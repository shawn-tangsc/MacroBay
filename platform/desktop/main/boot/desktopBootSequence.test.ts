import { describe, expect, it, vi } from 'vitest'

import { restoreChannelRuntimesAfterWindow } from './channelStartupRestore'
import { loadWindowThenRestoreInBackground } from './desktopBootSequence'

/**
 * 界面不等通道的网络恢复（2026-12-16 第二次安装包黑屏）。
 *
 * 判据只有一句：**通道恢复挂住（甚至永不返回）时，窗口仍然被加载。**
 * 这不是「跑起来是绿的」那种用例——把 `void restoreInBackground(...)` 改回 `await`，
 * 第一条就会挂死并超时（超时也是红）；去掉 catch，第二条会以未处理的 reject 失败。
 */

const silentLog = { log: (): void => {} }

describe('loadWindowThenRestoreInBackground', () => {
  it('loads the window even when channel restore never settles', async () => {
    const order: string[] = []
    const never = new Promise<void>(() => {})

    await loadWindowThenRestoreInBackground({
      log: silentLog,
      loadWindow: async () => {
        order.push('window')
      },
      restoreChannels: () => {
        order.push('restore-start')
        return never
      }
    })

    // 窗口先加载完；恢复在这之后才开始，而且它挂住不返回也不影响上面那句 await。
    expect(order).toEqual(['window', 'restore-start'])
  })

  it('reports a failing channel restore instead of failing the boot', async () => {
    const events: Array<{ event: string; fields: Record<string, unknown> | undefined }> = []

    await loadWindowThenRestoreInBackground({
      log: {
        log: (_level, event, fields) => {
          events.push({ event, fields })
        }
      },
      loadWindow: async () => {},
      restoreChannels: async () => {
        throw new Error('smoke timeout')
      }
    })

    await vi.waitFor(() => {
      expect(events).toEqual([
        { event: 'channels.startup-restore-failed', fields: { reason: 'smoke timeout' } }
      ])
    })
  })

  it('stays quiet even when the failure logger itself throws', async () => {
    let logged = false

    await expect(
      loadWindowThenRestoreInBackground({
        log: {
          log: () => {
            logged = true
            throw new Error('log sink is broken')
          }
        },
        loadWindow: async () => {},
        restoreChannels: async () => {
          throw new Error('start failed')
        }
      })
    ).resolves.toBeUndefined()

    await vi.waitFor(() => {
      expect(logged).toBe(true)
    })
  })
})

describe('restoreChannelRuntimesAfterWindow', () => {
  it('runs the resume self-check only after the runtimes have been booted', async () => {
    const calls: string[] = []
    await restoreChannelRuntimesAfterWindow({
      repository: {
        activeRuntimeChannels: () => {
          calls.push('boot')
          return []
        },
        channelType: () => null,
        fenceRuntimeGenerationKeepingIntent: () => true,
        disableRuntimeGeneration: () => true
      } as never,
      adapterRegistry: { canEnable: () => true },
      retainAcceptance: () => {},
      slackRuntimeRepository: { auditBootstrapFenced: () => {} } as never,
      telegramOffsetRepository: { auditBootstrapFenced: () => {} } as never,
      runtimeStarters: {
        slack: { start: async () => true },
        feishu: { start: async () => true },
        qq: { start: async () => true },
        discord: { start: async () => true },
        wechat: { start: async () => true },
        telegram: { start: async () => true }
      },
      resumeRequested: async () => {
        calls.push('resume')
      }
    })

    expect(calls).toEqual(['boot', 'resume'])
  })
})
