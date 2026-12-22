import { describe, expect, it } from 'vitest'

import { createWorkspaceClient } from '@renderer/shell/workspace/workspaceClient'

/**
 * Owner: platform/desktop/main/workspace。
 *
 * 渲染层工作区桥的订阅在 owner 迁移时释放干净，不泄漏、不提前释放。
 */
describe('stream continuity: renderer bridge listeners are released on migration', () => {
  function createCountingBridge() {
    const listeners = new Set<(event: unknown) => void>()
    return {
      activeListeners: () => listeners.size,
      bridge: {
        getHostContext: async () => ({
          windowInstanceId: 'main', hostEpoch: 1, role: 'main' as const, mounts: [], pendingTransfer: null,
          layoutRevision: 0, pageIds: [], preferences: { language: 'en-US' as const, theme: 'dark', timeZone: 'UTC' }
        }),
        getSnapshot: async () => ({
          status: 'ok',
          snapshot: {
            layoutRevision: 0, activeWorkspaceInstanceKey: null, panels: [], pageLayouts: [], tabs: [], persistenceState: 'saved'
          }
        }),
        command: async () => ({ status: 'rejected', errorCode: 'unsupported', snapshot: null }),
        onEvent: (listener: (event: unknown) => void) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        }
      }
    }
  }

  it('clears the old window listener before the new owner subscribes (no listener leak)', async () => {
    // 旧 owner（主窗）：挂载订阅
    const oldWindow = createCountingBridge()
    const oldClient = createWorkspaceClient(oldWindow.bridge)
    await oldClient.readHostContext()
    const stopOld = oldClient.observe(() => undefined)
    expect(oldWindow.activeListeners()).toBe(1)

    // 迁移：旧窗口卸载/dispose（页面离开主窗）
    stopOld()
    expect(oldWindow.activeListeners()).toBe(0)
    oldClient.dispose()
    expect(oldWindow.activeListeners()).toBe(0)

    // 新 owner（独立页窗）：恰好一条订阅
    const newWindow = createCountingBridge()
    const newClient = createWorkspaceClient(newWindow.bridge)
    await newClient.readHostContext()
    const received: unknown[] = []
    const stopNew = newClient.observe((snapshot) => received.push(snapshot))
    expect(newWindow.activeListeners()).toBe(1)

    // 同一窗口再挂一条订阅：两条并存，退订一条后仍有恰好一条在档（无泄漏、无提前释放）
    const stopSecond = newClient.observe(() => undefined)
    expect(newWindow.activeListeners()).toBe(1)
    stopSecond()
    expect(newWindow.activeListeners()).toBe(1)
    stopNew()
    expect(newWindow.activeListeners()).toBe(0)
    newClient.dispose()
    expect(newWindow.activeListeners()).toBe(0)
    void received
  })
})
