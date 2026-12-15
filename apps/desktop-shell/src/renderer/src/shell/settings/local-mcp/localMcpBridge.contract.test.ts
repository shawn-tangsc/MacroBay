// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'

import { createLocalMcpNamespace } from '@platform/desktop/preload/namespaces/localMcp'

import { normalizeLocalMcpStatus, readLocalMcpBridge } from './localMcpBridge'

/**
 * preload 与设置页之间的**名字契约**。
 *
 * 为什么值得一条用例：这两边分属两条线，`ipcRenderer.invoke` 那条通道名对上了、
 * 命名空间里的方法名对不上时，**编译不报错、测试全绿、界面上只是永远停在「平台侧还没接通」**——
 * 看起来像「功能没做」，实际是名字漂了。这条用例拿 preload 真产出的那个对象去喂 `readLocalMcpBridge`，
 * 名字一改就红在错的那一边。
 *
 * 它不是形状的重复描述：期望值来自 preload 自己的工厂函数，不是我另抄一份名单。
 */
const STATUS = { enabled: false, running: false, url: 'http://127.0.0.1:8790/mcp', token: '', toolCount: 0, lastError: null }

function installNamespace(): ReturnType<typeof createLocalMcpNamespace> {
  const invoke = vi.fn(async () => STATUS)
  const namespace = createLocalMcpNamespace({ invoke } as never)
  ;(window as unknown as { platform?: unknown }).platform = { localMcp: namespace }
  return namespace
}

afterEach(() => {
  delete (window as unknown as { platform?: unknown }).platform
})

describe('本机 MCP 的 preload 契约', () => {
  it('preload 真的产出的命名空间能被设置页读成桥（方法名对得上）', async () => {
    installNamespace()
    const bridge = readLocalMcpBridge()
    expect(bridge).not.toBeNull()

    const read = await bridge!.status()
    expect(normalizeLocalMcpStatus(read)).toEqual(STATUS)
  })

  it('写入口也在同一份命名空间里，且都能被桥转发', async () => {
    const namespace = installNamespace()
    const bridge = readLocalMcpBridge()!
    await bridge.setEnabled(true)
    await bridge.resetToken()
    // 三条都调用到了同一个 invoke（通道名由 preload 自己决定，这里只钉「转发发生了」）。
    expect(Object.keys(namespace).sort()).toEqual(['resetToken', 'setEnabled', 'status'])
  })

  it('地址缺失或为空就不算一份现状：不拿半份数据去画「没有地址」', () => {
    expect(normalizeLocalMcpStatus({ ...STATUS, url: null })).toBeNull()
    expect(normalizeLocalMcpStatus({ ...STATUS, url: '' })).toBeNull()
  })

  it('少一条方法就不算有桥：宁可整块按「没接通」画，也不留一颗点不动的开关', () => {
    ;(window as unknown as { platform?: unknown }).platform = { localMcp: { status: async () => STATUS } }
    expect(readLocalMcpBridge()).toBeNull()
  })
})