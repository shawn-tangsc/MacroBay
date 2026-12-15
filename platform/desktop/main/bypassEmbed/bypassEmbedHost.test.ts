import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import type { BypassEmbedProcess, BypassEmbedState } from '@platform/ai/agent/frameworks/dsh/bypassEmbedProcess'
import { clearLoopbackCookies, createBypassEmbedHost, isUsableBoundsRect, isUsableRect, sanitizeUrlForLog } from './bypassEmbedHost'

/**
 * 「切走要收起、切回要挂上」的机械判据（2026-12-04 真机 bug）。
 *
 * 页签宿主不卸载非活动页，只把容器 `hidden` 起来 ⇒ 容器矩形的宽高变成 0。所以：
 *  - 0×0 必须能一路传到主进程（`isUsableBoundsRect` 放行，`isUsableRect` 仍只用于 attach）；
 *  - 收到 0×0 时视图要 `setVisible(false)`，而不是被挪到别处继续浮着；
 *  - 切回来时按**新**矩形重排，不是沿用旧边界；
 *  - 视图不销毁（进程与会话都不重启）。
 */
function fakeWindow(width = 1200, height = 800) {
  const children: unknown[] = []
  return {
    contentView: {
      addChildView: vi.fn((view: unknown) => { children.push(view) }),
      removeChildView: vi.fn((view: unknown) => {
        const index = children.indexOf(view)
        if (index >= 0) children.splice(index, 1)
      })
    },
    getContentBounds: () => ({ x: 0, y: 0, width, height }),
    children
  }
}

function fakeView() {
  const handlers = new Map<string, Array<(...args: never[]) => void>>()
  const completed = new Map<unknown, (details: { statusCode: number; url: string }) => void>()
  return {
    handlers,
    completed,
    webContents: {
      setWindowOpenHandler: vi.fn(),
      setBackgroundThrottling: vi.fn(),
      on: vi.fn((event: string, handler: (...args: never[]) => void) => {
        const list = handlers.get(event) ?? []
        list.push(handler)
        handlers.set(event, list)
      }),
      insertCSS: vi.fn(async (_css: string, _options?: { cssOrigin?: string }) => 'css-key'),
      removeInsertedCSS: vi.fn(async () => undefined),
      executeJavaScript: vi.fn(async (_code: string) => ({ title: 'DSH', htmlLength: 42, text: 'hello' })),
      getURL: vi.fn(() => 'http://127.0.0.1:5000/?token=t'),
      getZoomFactor: vi.fn(() => 1),
      capturePage: vi.fn(async () => ({ toPNG: () => Buffer.from('png') })),
      session: {
        cookies: {
          get: vi.fn(async () => [{ name: 'dsh-session', domain: '127.0.0.1', path: '/' }]),
          remove: vi.fn(async () => undefined)
        },
        webRequest: {
          onCompleted: vi.fn((_filter: { urls: string[] }, handler: (details: { statusCode: number; url: string }) => void) => {
            completed.set('completed', handler)
          })
        }
      },
      loadURL: vi.fn(async () => undefined),
      close: vi.fn()
    },
    setBounds: vi.fn(),
    setVisible: vi.fn(),
    getBounds: () => ({ x: 0, y: 0, width: 100, height: 100 })
  }
}

function readyProcess(): BypassEmbedProcess {
  const state: BypassEmbedState = { status: 'ready', url: 'http://127.0.0.1:5000/?token=t', port: 5000 }
  return {
    state: () => state,
    start: async () => state,
    restart: async () => state,
    stop: async () => undefined,
    dispose: () => undefined
  }
}

describe('视图随可见性收起与挂回', () => {
  it('0×0 允许上报；宽高必须非负（attach 仍要求为正）', () => {
    expect(isUsableBoundsRect({ x: 0, y: 0, width: 0, height: 0 })).toBe(true)
    expect(isUsableBoundsRect({ x: 0, y: 0, width: -1, height: 10 })).toBe(false)
    expect(isUsableRect({ x: 0, y: 0, width: 0, height: 0 })).toBe(false)
  })

  it('拿到 0×0 → setVisible(false)（不是挪到屏幕外）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 10, y: 20, width: 900, height: 700 })
    expect(view.setVisible).toHaveBeenLastCalledWith(true)

    host.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    expect(view.setVisible).toHaveBeenLastCalledWith(false)
  })

  it('切回来按新矩形重排（不沿用旧边界），视图没被销毁', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 10, y: 20, width: 900, height: 700 })
    host.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    host.setBounds({ x: 5, y: 6, width: 640, height: 480 })

    expect(view.setVisible).toHaveBeenLastCalledWith(true)
    expect(view.setBounds).toHaveBeenLastCalledWith({ x: 5, y: 6, width: 640, height: 480 })
    // 切走摘掉、切回挂上：同一块视图（没有重建），一摘一挂各一次。
    expect(window.contentView.addChildView).toHaveBeenCalledTimes(2)
    expect(window.contentView.removeChildView).toHaveBeenCalledTimes(1)
    expect(view.webContents.close).not.toHaveBeenCalled()
  })

  it('尺寸超过窗口内容区时夹住（不会画到页头/侧栏上）', async () => {
    const window = fakeWindow(800, 600)
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 10, y: 10, width: 5000, height: 5000 })
    expect(view.setBounds).toHaveBeenLastCalledWith({ x: 10, y: 10, width: 790, height: 590 })
  })

  it('detach 才从窗口摘掉（离开页面时）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 0, y: 0, width: 100, height: 100 })
    host.detach()
    expect(window.contentView.removeChildView).toHaveBeenCalledTimes(1)
  })
})

/**
 * 覆盖注入的接线判据（2026-12-04 加账号菜单那两行时补）。
 *
 * 样式与探针分两条路：CSS 靠 `insertCSS`（命不中不报错），探针靠 `executeJavaScript`（把「结构变了」
 * 说出来）。两条都只在 `did-finish-load` 时上手，缺一条就等于那块没做，而界面上一句话都不会有。
 */
describe('覆盖注入的接线', () => {
  it('did-finish-load 时同时注入品牌与菜单两份样式，并跑一次结构探针', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({ window: window as never, process: readyProcess(), createView: () => view as never })
    await host.attach({ x: 0, y: 0, width: 100, height: 100 })

    for (const handler of view.handlers.get('did-finish-load') ?? []) handler()

    const css = view.webContents.insertCSS.mock.calls.at(-1)?.[0]
    // 两套壳的规则必须同时在：旧壳（dsBotEnabled 关）走 brandIdentity/signedOutMenu，新壳走 bt-*。
    expect(css).toContain('[class*="brandIdentity"]::before')
    expect(css).toContain('[class*="signedOutMenu"]')
    expect(css).toContain('.bt-side-top .bt-brand')
    expect(css).toContain('.bt-account-menu')
    // 2026-12-14：压空转那一段必须一起注进去，否则「隐藏即卸」之后它空转的 33.6% 一点都不会降。
    expect(css).toContain('animation-iteration-count: 1')
    // 2026-12-11：菜单那一路不再写 CSS（按 aria-label 前缀藏会误伤同名分组），
    // 改由探针 JS 按菜单项文本判；CSS 里不许再出现「藏所有 bt-danger」的宽泛规则。
    expect(css).not.toContain('button.bt-danger[role="menuitem"]')
    // 三段探针各管一套壳（旧菜单 / 团队壳 / 内置删除），缺一份就等于那套壳「命不中也不出声」；
    // +1 是白屏取证那一次 DOM 读取（只读，不改注入）。
    expect(view.webContents.executeJavaScript).toHaveBeenCalledTimes(4)
    const probes = view.webContents.executeJavaScript.mock.calls.map((call) => String(call[0]))
    expect(probes.some((probe) => probe.includes('menu-structure-unexpected'))).toBe(true)
    expect(probes.some((probe) => probe.includes('team-shell-'))).toBe(true)
    expect(probes.some((probe) => probe.includes('builtin-delete'))).toBe(true)
  })

  it('只转发带我们前缀的页面日志，它自己的 warning 不进观潮日志', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const host = createBypassEmbedHost({ window: window as never, process: readyProcess(), createView: () => view as never })
    await host.attach({ x: 0, y: 0, width: 100, height: 100 })

    const forward = view.handlers.get('console-message')?.[0]
    expect(forward).toBeDefined()
    forward!({ message: '[bypass-embed] menu-structure-unexpected items=4 expected=3' } as never)
    forward!({ message: 'it’s own warning' } as never)

    expect(warn).toHaveBeenCalledTimes(1)
    expect(String(warn.mock.calls[0]?.[0])).toContain('menu-structure-unexpected')
    warn.mockRestore()
  })
})

describe('白屏可观测性与加载判据（2026-12-07）', () => {
  it('日志里的 url 必须脱敏：去掉 token 查询参数', () => {
    expect(sanitizeUrlForLog('http://127.0.0.1:62648/?token=abc123')).toBe('http://127.0.0.1:62648/')
    expect(sanitizeUrlForLog('')).toBe('')
  })

  it('首次 attach 会真的 loadURL，并落一条 bypass-embed.load（非 skipped）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never,
      log: (event, fields) => events.push({ event, fields })
    })
    await host.attach({ x: 0, y: 0, width: 900, height: 700 })
    expect(view.webContents.loadURL).toHaveBeenCalledOnce()
    const load = events.filter((entry) => entry.event === 'bypass-embed.load')
    expect(load[0]?.fields).toMatchObject({ skipped: false, url: 'http://127.0.0.1:5000/' })
  })

  it('同一视图同一 url 再 attach → 跳过 loadURL，但日志写明 skipped', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never,
      log: (event, fields) => events.push({ event, fields })
    })
    await host.attach({ x: 0, y: 0, width: 900, height: 700 })
    await host.attach({ x: 0, y: 0, width: 900, height: 700 })
    expect(view.webContents.loadURL).toHaveBeenCalledOnce()
    const last = events.filter((entry) => entry.event === 'bypass-embed.load').at(-1)
    expect(last?.fields).toMatchObject({ skipped: true })
  })

  it('did-fail-load / render-process-gone 都落具名日志（白屏不再无声）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never,
      log: (event, fields) => events.push({ event, fields })
    })
    await host.attach({ x: 0, y: 0, width: 900, height: 700 })
    const fire = (name: string, ...args: unknown[]): void => {
      for (const handler of view.handlers.get(name) ?? []) (handler as (...a: unknown[]) => void)(...args)
    }
    fire('did-fail-load', -3, 'ERR_ABORTED', 'http://127.0.0.1:5000/?token=abc')
    fire('render-process-gone', { reason: 'crashed', exitCode: 133 })
    const failed = events.filter((entry) => entry.event === 'bypass-embed.load-failed')
    expect(failed).toHaveLength(2)
    expect(failed[0]?.fields).toMatchObject({ event: 'did-fail-load', errorCode: -3 })
    expect(JSON.stringify(failed[0]?.fields)).not.toContain('token=abc')
    expect(failed[1]?.fields).toMatchObject({ event: 'render-process-gone', reason: 'crashed' })
  })
})

describe('白屏真根因：宿主没有 log + starting 被当失败（2026-12-07）', () => {
  it('start() 先返回 starting、再返回 ready → 仍然会建视图并 loadURL（不被当失败）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const starting: BypassEmbedState = { status: 'starting' }
    const ready: BypassEmbedState = { status: 'ready', url: 'http://127.0.0.1:5000/?token=t', port: 5000 }
    let calls = 0
    const process: BypassEmbedProcess = {
      state: () => ready,
      start: async () => {
        calls += 1
        return calls === 1 ? starting : ready
      },
      restart: async () => ready,
      stop: async () => undefined,
      dispose: () => undefined
    }
    const host = createBypassEmbedHost({ window: window as never, process, createView: () => view as never })
    const status = await host.attach({ x: 0, y: 0, width: 900, height: 700 })
    expect(status).toEqual({ status: 'ready' })
    expect(view.webContents.loadURL).toHaveBeenCalledOnce()
    expect(calls).toBeGreaterThanOrEqual(2)
  })

  it('装配层必须把 log 传给宿主（否则 load / load-failed 一行都打不出来）', () => {
    const source = readFileSync(join(__dirname, '..', 'composition', 'bypassEmbed.ts'), 'utf8')
    expect(source).toContain('createBypassEmbedHost({')
    expect(source).toMatch(/createBypassEmbedHost\(\{[\s\S]{0,400}?log:/)
  })
})

describe('白屏取证（2026-12-07：只取证不改逻辑）', () => {
  it('did-finish-load 后落 probe：url 脱敏、含 title/htmlLength/text/zoom', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never,
      log: (event, fields) => events.push({ event, fields })
    })
    await host.attach({ x: 0, y: 0, width: 900, height: 700 })
    for (const handler of view.handlers.get('did-finish-load') ?? []) (handler as () => void)()
    // 让 executeJavaScript 的 then 落下来
    await new Promise((resolve) => setTimeout(resolve, 0))
    const probes = events.filter((entry) => entry.event === 'probe')
    const base = probes.find((entry) => entry.fields?.stage === 'did-finish-load')
    expect(base?.fields).toMatchObject({ url: 'http://127.0.0.1:5000/', zoom: 1 })
    const dom = probes.find((entry) => entry.fields?.stage === 'did-finish-load:dom')
    expect(dom?.fields).toMatchObject({ title: 'DSH', htmlLength: 42, text: 'hello' })
    expect(JSON.stringify(probes)).not.toContain('token=t')
  })

  it('captureDir 给了 → 调用 capturePage 并写 last-view.png', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const dir = mkdtempSync(join(tmpdir(), 'mb-capture-'))
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never,
      captureDir: dir
    })
    await host.attach({ x: 0, y: 0, width: 900, height: 700 })
    for (const handler of view.handlers.get('did-finish-load') ?? []) (handler as () => void)()
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(view.webContents.capturePage).toHaveBeenCalled()
    expect(existsSync(join(dir, 'last-view.png'))).toBe(true)
  })
})

describe('白屏真因：cookie 叠加到 431（2026-12-07）', () => {
  it('b 视图必须用独立内存分区（不是 default session，也不带 persist:）', () => {
    const source = readFileSync(join(__dirname, 'bypassEmbedHost.ts'), 'utf8')
    expect(source).toContain("partition: BYPASS_EMBED_PARTITION")
    expect(source).toContain("BYPASS_EMBED_PARTITION = 'bypass-embed'")
    expect(source).not.toContain("partition: 'persist:")
  })

  it('a 每次 loadURL 之前都清一次回环 cookie（重启多少次都只有本次那一枚）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 0, y: 0, width: 900, height: 700 })
    expect(view.webContents.session.cookies.remove).toHaveBeenCalledWith('http://127.0.0.1/', 'dsh-session')
    // retry 会重新加载 → 再清一次
    await host.retry({ x: 0, y: 0, width: 900, height: 700 })
    expect(view.webContents.session.cookies.remove.mock.calls.length).toBeGreaterThanOrEqual(2)
  })

  /**
   * 2026-12-08 06:0x：同一份清理只对**内存分区**做过，主进程 `getPlatformFetch()` 用的**持久**会话
   * 还留着 71 张票（16 KB）→ 端口、花名册、频道应答全部 431。所以这个函数要能直接用在任意会话上，
   * 而且**只碰回环地址**：别的站点登录态一枚都不许动。
   */
  it('clears only loopback tickets, on whatever session it is given', async () => {
    const removed: string[] = []
    const jars: Record<string, Array<{ name: string; domain?: string; path?: string }>> = {
      '127.0.0.1': [
        { name: 'dsh-auth-a', domain: '127.0.0.1', path: '/' },
        { name: 'dsh-auth-b', domain: '.127.0.0.1', path: '/' }
      ],
      localhost: [{ name: 'dsh-auth-c', domain: 'localhost', path: '/' }],
      'www.okx.com': [{ name: 'okx-login', domain: 'www.okx.com', path: '/' }]
    }
    const fake = {
      session: {
        cookies: {
          get: async (filter: { domain: string }) => jars[filter.domain] ?? [],
          remove: async (url: string, name: string) => { removed.push(`${url} ${name}`) }
        }
      }
    }

    await expect(clearLoopbackCookies(fake)).resolves.toBe(3)

    expect(removed).toEqual([
      'http://127.0.0.1/ dsh-auth-a',
      'http://127.0.0.1/ dsh-auth-b',
      'http://localhost/ dsh-auth-c'
    ])
    // 别的站点（okx 这类登录态）连查都不查——它不在目标域名里。
    expect(removed.some((entry) => entry.includes('okx'))).toBe(false)
  })

  /**
   * 装配层守卫（棘轮）：拉起 DSH 之前必须先清一次持久会话的票，且**只清一次**。
   * 行为证据在真机那一行 `bypass-embed.dsh-cookie-sweep {removed}`；这里只防「接线被删掉」。
   */
  it('the DSH start path sweeps the persistent session once before starting', () => {
    const assembly = readFileSync(join(__dirname, '../composition/bypassEmbed.ts'), 'utf8')
    const port = readFileSync(join(__dirname, '../composition/bypassEmbedDshPort.ts'), 'utf8')
    // 拉起进程走的是「先清一次、再 start」那个入口，清的是**持久**会话（不是内嵌视图的内存分区）。
    expect(assembly).toContain('createDshStarter(')
    expect(assembly).toContain('clearLoopbackCookies({ session: session.defaultSession })')
    // 一次就够：每次都清会把当前实例正在用的那张票一起删掉。
    expect(port).toContain('swept ??=')
    expect(port).toContain('await input.sweep()')
  })

  it('c 431 响应落具名日志（不再只活在控制台截图里）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never,
      log: (event, fields) => events.push({ event, fields })
    })
    await host.attach({ x: 0, y: 0, width: 900, height: 700 })
    const handler = [...view.completed.values()][0]
    handler?.({ statusCode: 431, url: 'http://127.0.0.1:58374/?token=ijUZ' })
    const logged = events.find((entry) => entry.event === 'load-http-431')
    expect(logged?.fields).toMatchObject({ status: 431, url: 'http://127.0.0.1:58374/' })
    expect(JSON.stringify(logged?.fields)).not.toContain('ijUZ')
  })
})

/**
 * L1：不可见就真停（用户 12-13 拍板：隐藏即从窗口摘掉视图，不许只 setVisible(false)）。
 *
 * 判据是**视图还在不在窗口的 contentView 子视图里**——不是 setVisible 的入参。
 * 反向判据：去掉 `removeChildView`，第一条就红（视图仍在 children 里）。
 */
describe('不可见就真停：隐藏即从 window 摘掉视图（2026-12-13 L1）', () => {
  it('0×0 → 视图从 contentView 里摘掉（不只是 setVisible(false)）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never,
      log: (event, fields) => events.push({ event, fields })
    })
    await host.attach({ x: 10, y: 20, width: 900, height: 700 })
    expect(window.children).toContain(view)

    host.setBounds({ x: 0, y: 0, width: 0, height: 0 })

    expect(window.children).not.toContain(view)
    expect(window.contentView.removeChildView).toHaveBeenCalledWith(view)
    expect(view.setVisible).toHaveBeenLastCalledWith(false)
    expect(events.map((entry) => entry.event)).toContain('view-unmounted')
    // 摘视图不是关视图：webContents 不许关，子进程与会话都不动。
    expect(view.webContents.close).not.toHaveBeenCalled()
  })

  it('切回可见 → 只重新挂一次，bounds 等于传入矩形（不能先报 bounds 后挂）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 10, y: 20, width: 900, height: 700 })
    host.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    expect(window.children).toHaveLength(0)

    host.setBounds({ x: 7, y: 8, width: 620, height: 460 })
    expect(window.children).toEqual([view])
    expect(window.contentView.addChildView).toHaveBeenCalledTimes(2)
    expect(view.setBounds).toHaveBeenLastCalledWith({ x: 7, y: 8, width: 620, height: 460 })

    // 同一矩形重复上报不许重复挂（重复挂会让同一视图叠两层，点一次触发两次）。
    host.setBounds({ x: 7, y: 8, width: 620, height: 460 })
    host.setBounds({ x: 7, y: 8, width: 620, height: 460 })
    expect(window.contentView.addChildView).toHaveBeenCalledTimes(2)
  })

  it('离开页面（detach）之后，迟到的 setBounds 不会把视图又挂回去', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 10, y: 20, width: 900, height: 700 })
    host.detach()
    host.setBounds({ x: 10, y: 20, width: 900, height: 700 })
    expect(window.children).toHaveLength(0)
    expect(window.contentView.addChildView).toHaveBeenCalledTimes(1)
  })

  it('建视图时打开后台节流（双保险：摘掉之外再让 Chromium 自己降频）', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never
    })
    await host.attach({ x: 0, y: 0, width: 100, height: 100 })
    expect(view.webContents.setBackgroundThrottling).toHaveBeenCalledWith(true)
  })
})

/**
 * 计数器：只诊断，正式版不许留。
 *
 * 判据：开着时 did-finish-load 注入一段 `[perf-probe]` 脚本，页面每 5 秒打一行，
 * 主进程把它记成 `view-console`（不走 console.warn，免得和结构探针的告警混在一起）。
 * 关着（默认、打包版）时一条都不注——反向判据：去掉开关，第二条就红。
 */
describe('计数器 perf-probe（量完就撤）', () => {
  it('打开时注入探针，并把 [perf-probe] 行记成 view-console', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never,
      perfProbe: true,
      log: (event, fields) => events.push({ event, fields })
    })
    await host.attach({ x: 0, y: 0, width: 100, height: 100 })
    expect(events.map((entry) => entry.event)).toContain('perf-probe-enabled')

    for (const handler of view.handlers.get('did-finish-load') ?? []) (handler as () => void)()
    const injected = view.webContents.executeJavaScript.mock.calls.map((call) => String(call[0]))
    const probe = injected.find((code) => code.includes('[perf-probe]'))
    expect(probe).toBeDefined()
    // 2026-12-14：`raf` 被误读成「100+ 回调/秒」。字段必须成套上，一个字段只回答一件事。
    for (const field of ['frames=', 'pageRaf=', 'mut=', 'ltmax=', 'anim=']) {
      expect(probe).toContain(field)
    }
    expect(probe).not.toContain("' raf='")

    const forward = view.handlers.get('console-message')?.[0]
    forward!({ message: '[perf-probe] frames=300 pageRaf=60 timer=2 mut=41 long=3 ltmax=180 anim=2/1/bt-spin dom=810' } as never)
    const line = events.find((entry) => entry.event === 'view-console')
    expect(String(line?.fields?.message)).toContain('pageRaf=60')
  })

  it('默认关（打包版）→ 一条探针都不注，也没有 [perf-probe] 转发', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const events: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView: () => view as never,
      log: (event, fields) => events.push({ event, fields })
    })
    await host.attach({ x: 0, y: 0, width: 100, height: 100 })
    for (const handler of view.handlers.get('did-finish-load') ?? []) (handler as () => void)()
    const injected = view.webContents.executeJavaScript.mock.calls.map((call) => String(call[0]))
    expect(injected.some((code) => code.includes('[perf-probe]'))).toBe(false)

    const forward = view.handlers.get('console-message')?.[0]
    forward!({ message: '[perf-probe] raf=0 timer=12 long=3 dom=810' } as never)
    expect(events.some((entry) => entry.event === 'view-console')).toBe(false)
  })
})

describe('perfProbe 开关：开发期默认开、打包版默认关、env 可强开强关', () => {
  it('三档', async () => {
    const { perfProbeEnabled } = await import('@platform/ai/agent/frameworks/dsh/bypassEmbedPerfProbe')
    expect(perfProbeEnabled({}, false)).toBe(true)
    expect(perfProbeEnabled({}, true)).toBe(false)
    expect(perfProbeEnabled({ MACROBAY_BYPASS_PERF_PROBE: '1' }, true)).toBe(true)
    expect(perfProbeEnabled({ MACROBAY_BYPASS_PERF_PROBE: '0' }, false)).toBe(false)
  })
})

describe('没配模型时不允许打开嵌入页', () => {
  it('attach / retry 都返回 model-credential-missing，且不创建视图', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const createView = vi.fn(() => view as never)
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView,
      modelReady: async () => false
    })

    await expect(host.attach({ x: 0, y: 0, width: 800, height: 600 })).resolves.toEqual({
      status: 'failed',
      reason: 'model-credential-missing'
    })
    await expect(host.retry({ x: 0, y: 0, width: 800, height: 600 })).resolves.toEqual({
      status: 'failed',
      reason: 'model-credential-missing'
    })
    expect(createView).not.toHaveBeenCalled()
    expect(view.webContents.loadURL).not.toHaveBeenCalled()
  })

  it('配好模型后 attach 正常打开', async () => {
    const window = fakeWindow()
    const view = fakeView()
    const createView = vi.fn(() => view as never)
    const host = createBypassEmbedHost({
      window: window as never,
      process: readyProcess(),
      createView,
      modelReady: async () => true
    })

    await expect(host.attach({ x: 0, y: 0, width: 800, height: 600 })).resolves.toEqual({ status: 'ready' })
    expect(createView).toHaveBeenCalledTimes(1)
    expect(view.webContents.loadURL).toHaveBeenCalled()
  })
})
