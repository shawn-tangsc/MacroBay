import { describe, expect, it, vi } from 'vitest'

import { pinAgentWindowTitle, wireAgentWindowNavigation, type AgentWindowNavigationContents, type AgentWindowTitleContents } from './agentWindow'

const ALLOWED = 'http://127.0.0.1:4310/chat'

function fakeContents() {
  let openHandler: ((details: { url: string }) => { action: 'deny' }) | null = null
  const navigateListeners: Array<(event: { preventDefault: () => void }, url: string) => void> = []
  const contents: AgentWindowNavigationContents = {
    setWindowOpenHandler: (handler) => { openHandler = handler },
    on: (_event, listener) => { navigateListeners.push(listener) }
  }
  return {
    contents,
    open: (url: string) => openHandler?.({ url }),
    navigate: (url: string) => {
      const preventDefault = vi.fn()
      for (const listener of navigateListeners) listener({ preventDefault }, url)
      return preventDefault
    }
  }
}

describe('独立 Agent 窗口的导航与外链策略', () => {
  it('外部 http(s) 链接交给系统浏览器：window.open 一律 deny、不新开窗', () => {
    const openExternal = vi.fn()
    const f = fakeContents()
    wireAgentWindowNavigation(f.contents, { isAllowedUrl: (url) => url === ALLOWED, openExternal })

    expect(f.open('https://www.coinglass.com/zh')).toEqual({ action: 'deny' })
    expect(openExternal).toHaveBeenCalledWith('https://www.coinglass.com/zh')
  })

  it('白名单内的 window.open 只拒绝，不交给系统浏览器', () => {
    const openExternal = vi.fn()
    const f = fakeContents()
    wireAgentWindowNavigation(f.contents, { isAllowedUrl: (url) => url === ALLOWED, openExternal })

    expect(f.open(ALLOWED)).toEqual({ action: 'deny' })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('页面内直接点外链（will-navigate）：拦下不跳走，同时交给系统浏览器', () => {
    const openExternal = vi.fn()
    const f = fakeContents()
    wireAgentWindowNavigation(f.contents, { isAllowedUrl: (url) => url === ALLOWED, openExternal })

    const preventDefault = f.navigate('https://www.coinglass.com')
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith('https://www.coinglass.com')
  })

  it('回环同源导航放行，不触发外链出口', () => {
    const openExternal = vi.fn()
    const f = fakeContents()
    wireAgentWindowNavigation(f.contents, { isAllowedUrl: (url) => url === ALLOWED, openExternal })

    const preventDefault = f.navigate(ALLOWED)
    expect(preventDefault).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('非 http(s) 导航（file:/javascript:）只拦不打开', () => {
    const openExternal = vi.fn()
    const f = fakeContents()
    wireAgentWindowNavigation(f.contents, { isAllowedUrl: (url) => url === ALLOWED, openExternal })

    expect(f.navigate('file:///etc/passwd')).toHaveBeenCalledTimes(1)
    expect(f.navigate('javascript:alert(1)')).toHaveBeenCalledTimes(1)
    expect(f.open('file:///etc/passwd')).toEqual({ action: 'deny' })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it('没有外链出口时仍拦住，只是不打开任何东西', () => {
    const f = fakeContents()
    wireAgentWindowNavigation(f.contents, { isAllowedUrl: (url) => url === ALLOWED })

    expect(f.navigate('https://example.com')).toHaveBeenCalledTimes(1)
    expect(f.open('https://example.com')).toEqual({ action: 'deny' })
  })
})

describe('独立 Agent 窗口标题收口', () => {
  it('DSH 页面改标题时阻止默认行为并强制回平台标题', () => {
    const listeners: Array<(event: { preventDefault: () => void }, title: string) => void> = []
    const contents: AgentWindowTitleContents = {
      on: (_event, next) => { listeners.push(next) }
    }
    const setTitle = vi.fn()
    pinAgentWindowTitle(contents, '小道童一卦', setTitle)

    const preventDefault = vi.fn()
    listeners[0]!({ preventDefault }, 'DS Bot')

    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(setTitle).toHaveBeenCalledWith('小道童一卦')
  })
})
