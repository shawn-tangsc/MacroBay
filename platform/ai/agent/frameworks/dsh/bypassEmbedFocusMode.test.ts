import { describe, expect, it, vi } from 'vitest'

import { BYPASS_EMBED_FOCUS_CSS, createFocusModeController } from './bypassEmbedFocusMode.ts'

/** 聚焦模式：藏侧栏那份 CSS 的注入/撤销，判据是「开一次、关一次、幂等、失败留痕」。 */

function fakeHost() {
  const inserted: string[] = []
  const removed: string[] = []
  return {
    inserted,
    removed,
    host: {
      insertCSS: vi.fn(async (css: string) => {
        inserted.push(css)
        return `key-${inserted.length}`
      }),
      removeInsertedCSS: vi.fn(async (key: string) => {
        removed.push(key)
      })
    }
  }
}

describe('聚焦模式：只藏侧栏，且只用稳定类名', () => {
  it('样式只针对 .bt-side，不含样式表哈希选择器', () => {
    expect(BYPASS_EMBED_FOCUS_CSS).toContain('.bt-side')
    expect(BYPASS_EMBED_FOCUS_CSS).not.toMatch(/\[class\*=/)
  })
})

describe('聚焦模式：打开注入一次、关闭撤销一次', () => {
  it('打开 → enabled；再打开 → already（不叠加第二份）', async () => {
    const { host, inserted } = fakeHost()
    const mode = createFocusModeController({ host: () => host })
    expect(await mode.enable()).toBe('enabled')
    expect(await mode.enable()).toBe('already')
    expect(inserted).toHaveLength(1)
    expect(mode.isEnabled()).toBe(true)
  })

  it('关闭 → disabled 且把那个 key 撤掉；再关 → already', async () => {
    const { host, removed } = fakeHost()
    const mode = createFocusModeController({ host: () => host })
    await mode.enable()
    expect(await mode.disable()).toBe('disabled')
    expect(removed).toEqual(['key-1'])
    expect(await mode.disable()).toBe('already')
    expect(mode.isEnabled()).toBe(false)
  })

  it('撤销失败 → 具名日志，且状态已清掉（不会卡在“以为还开着”）', async () => {
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const host = {
      insertCSS: async () => 'key-1',
      removeInsertedCSS: async () => {
        throw new Error('no such key')
      }
    }
    const mode = createFocusModeController({ host: () => host, log: (event, fields) => logs.push({ event, fields }) })
    await mode.enable()
    const result = await mode.disable()
    expect(result.startsWith('failed: ')).toBe(true)
    expect(mode.isEnabled()).toBe(false)
    expect(logs[0]?.event).toBe('bypass-embed.focus-revoke-failed')
  })

  it('视图不在（host 返回 null）→ 打开失败具名，不假装成功', async () => {
    const mode = createFocusModeController({ host: () => null })
    expect(await mode.enable()).toBe('failed: web-contents-unavailable')
    expect(mode.isEnabled()).toBe(false)
  })
})
