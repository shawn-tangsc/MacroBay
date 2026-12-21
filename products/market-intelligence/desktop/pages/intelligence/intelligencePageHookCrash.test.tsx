// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 页面级边界兜的是 **Body 自己的 hook 崩**——那时三块都还没渲染出来，块级边界够不着。
 * 2026-12-04 的白屏正是这一类：一个没有 `groups` 的信封被当合法视图，Body 投影时抛错，
 * 整棵 Body 卸载。旧选择页删除后，这里改由 Body 顶部必调的 `useShellLanguage` 模拟同类崩溃；
 * 去掉页面级边界，这条就红（整页空白）。
 */
vi.mock('@platform/ui/shell/ShellLanguageContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@platform/ui/shell/ShellLanguageContext')>()
  return {
    ...actual,
    useShellLanguage: () => {
      const stack = new Error().stack ?? ''
      // 错误面（StateView → useStateViewText）自己也要取界面语言；只让页面 Body 那一次崩。
      if (!stack.includes('StateView')) throw new TypeError('boom: page body hook crashed')
      return actual.useShellLanguage()
    }
  }
})

import { ShellLanguageProvider } from '@platform/ui/shell/ShellLanguageContext'

import IntelligencePage from './index'

let root: Root | null = null

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(async () => {
  await act(async () => root?.unmount())
  root = null
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('page boundary around the whole body', () => {
  it('keeps a named error state instead of a blank window', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => root?.render(
      <ShellLanguageProvider language="zh-CN"><IntelligencePage /></ShellLanguageProvider>
    ))
    expect(container.querySelector('[data-state="error"]')).not.toBeNull()
    // 兜住的是最外层：范围名是 intelligence-page，不是某一块。
    expect(container.textContent).toContain('intelligence-page')
  })
})
