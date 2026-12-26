// @vitest-environment happy-dom
/**
 * Owner: apps/desktop-shell renderer / shell/navigation。
 * 判据来源：`docs-private/10-development/home-menu-contract.md` §5（壳层改法）与口径 A。
 *
 * 这一层验的是**接线**，不是解析器（解析器在 `homeMenuKey.test.ts`）：
 *  - 首次打开 / 布局被重置 ⇒ 真的**打开**声明了 `home` 的那一页（不是只换个高亮）；
 *  - 有历史 ⇒ 一个字都不动（口径 A 的另一半：不许拿默认首页把「接着上次看」换掉）；
 *  - 用户自己关掉最后一页 ⇒ 不补开（补开就成「关掉立刻弹回来」）。
 *
 * 为什么必须挂真实 `AppShell`：`openTab` 只在壳层里发出。只测解析器的用例，即使壳层一行没接，
 * 也会全绿——那正是这类「字段能写、没人读」最容易混过去的形状。
 */
import { act, createElement } from 'react'
vi.mock('../bootModules', () => ({ loadRendererBootModules: async () => undefined }))
/**
 * 产品页换成一个轻组件：这条用例要验的是**壳层**把快照落成「带页签的宿主」，
 * 不是产品页内部长什么样。挂真实页面会把它变成两百个模块的加载时序测试——
 * 2026-11-08 它在 CI 上抛 `Cannot access '__vite_ssr_import_N__' before initialization`，
 * 本机与 CI 各自绿/红、改两次都没修死。菜单项本身仍用生成物里的真实数据（`home` 声明要真）。
 */
vi.mock('@products/generated/shellRegistry', async (importOriginal) => {
  const real = await importOriginal<typeof import('@products/generated/shellRegistry')>()
  const StubPage = (): ReturnType<typeof createElement> => createElement('div', { 'data-test-page': 'stub' })
  return {
    ...real,
    productMenuEntries: real.productMenuEntries.map((entry) => ({ ...entry, load: async () => ({ default: StubPage }) }))
  }
})
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'


const MAIN_WINDOW_ID = 'main'
const HOST_EPOCH = 1
/** 真实 AppShell 的模块图在 happy-dom 下要几秒（同 `workspaceTabCapabilityReadiness` 的量级）。 */
const APP_SHELL_CASE_TIMEOUT_MS = 30_000
const CONDITION_TIMEOUT_MS = 5_000
const FLUSH_TURNS = 16

/**
 * 生成物里声明了「我是首页」的那个菜单键。没有声明就立刻报错，别让用例静默退化成「谁也没声明」。
 *
 * 它必须在 `vi.resetModules()` **之后**才读：生成注册表在文件顶部静态 import 的话，得到的是
 * reset 之前那套模块图里的绑定，而下面的 `await import('../AppShell')` 拿的是 reset 之后的新图。
 * 两套图混用会在慢环境（CI 并行跑全量）里触发 `Cannot access '_vite_ssr_import_N_' before
 * initialization` —— 本机永远复现不出来。所以改成每个用例重置模块后再取。
 */
let declaredHomeKey: string | undefined
/**
 * 与注册表同理：设置工厂也必须在 `vi.resetModules()` **之后**再取。
 * 静态 import 会留下 reset 之前那套图里的绑定，而 `await import('../AppShell')` 拿的是新图；
 * 两套图混用会在慢环境（CI 并行跑全量）里抛
 * `Cannot access '__vite_ssr_import_N__' before initialization`——本机复现不出来。
 */
let freshDefaultSettings: (typeof import('@platform/settings/schema/appSettings'))['createDefaultAppSettings']

let root: Root | undefined
let container: HTMLDivElement | undefined

beforeEach(async () => {
  // 能力就绪是每个渲染进程一份的模块状态：每个用例都从干净模块图开始，绝不互相污染。
  vi.resetModules()
  // 重置之后再读生成注册表，保证与下面的 `await import('../AppShell')` 用同一套模块图。
  const { builtInWorkspacePages } = await import('@platform/workspace/registry/builtInWorkspacePages')
  // 同一套图里取设置工厂：不要用文件顶部静态 import 的那份（见上面的说明）。
  ;({ createDefaultAppSettings: freshDefaultSettings } = await import('@platform/settings/schema/appSettings'))
  // 首页由**内置页**声明（用户 2026-12-15：首页进通用层）；产品清单不再声明 home。
  declaredHomeKey = builtInWorkspacePages.find((page) => page.home === true)?.menuKey
})

afterEach(async () => {
  if (root !== undefined) {
    const current = root
    root = undefined
    await act(async () => { current.unmount() })
  }
  container = undefined
  document.body.replaceChildren()
  Reflect.deleteProperty(window, 'platform')
})

async function settle(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < FLUSH_TURNS; turn += 1) await Promise.resolve()
  })
}

interface TabRecord {
  workspaceInstanceKey: string
  pageId: string
  menuKey: string
  open: boolean
  order: number
  mode: 'main'
  bindingState: 'bound'
  windowInstanceId: string
  hostEpoch: number
}

function emptySnapshot() {
  return {
    layoutRevision: 1, activeWorkspaceInstanceKey: null, panels: [], pageLayouts: [], tabs: [] as TabRecord[],
    recentlyClosedCount: 0, persistenceState: 'saved' as const
  }
}

function tabSnapshot(input: { key: string; pageId: string; menuKey: string }, revision: number) {
  return {
    layoutRevision: revision,
    activeWorkspaceInstanceKey: input.key,
    recentlyClosedCount: 0,
    panels: [],
    pageLayouts: [],
    persistenceState: 'saved' as const,
    tabs: [{
      workspaceInstanceKey: input.key, pageId: input.pageId, menuKey: input.menuKey, open: true, order: 0,
      mode: 'main' as const, bindingState: 'bound' as const,
      windowInstanceId: MAIN_WINDOW_ID, hostEpoch: HOST_EPOCH
    }]
  }
}

type TabsSnapshot = ReturnType<typeof emptySnapshot> | ReturnType<typeof tabSnapshot>

function mainContext(): unknown {
  return {
    status: 'ok',
    context: {
      windowInstanceId: MAIN_WINDOW_ID, hostEpoch: HOST_EPOCH, role: 'main', mounts: [], pendingTransfer: null,
      layoutRevision: 1, pageIds: ['home', 'bypass', 'settings'],
      preferences: { language: 'en-US', theme: 'dark' }
    }
  }
}

/**
 * 受控面形状的 fake preload：与真 preload 逐方法同构。
 * `snapshot` 是 Main 侧的权威快照，用例可以随时换掉并发一条受控事件（模拟用户关掉最后一页）。
 */
function createSurface(input: { initial: TabsSnapshot; rejectCommands?: string }) {
  let snapshot: TabsSnapshot = input.initial
  const openTabRequests: { menuKey?: string }[] = []
  const listeners = new Set<(event: unknown) => void>()

  const workspace = {
    getHostContext: async () => mainContext(),
    getSnapshot: async () => ({ status: 'ok', snapshot: emptySnapshot() }),
    command: async () => ({ status: 'rejected', errorCode: 'invalid-request', snapshot: emptySnapshot() }),
    onEvent: (listener: (event: unknown) => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    tabsGetSnapshot: async () => ({ status: 'ok', snapshot }),
    tabsCommand: async (request: unknown) => {
      const record = request as { method?: string; menuKey?: string }
      if (record.method !== 'openTab') {
        return { status: 'rejected', errorCode: 'invalid-request', snapshot }
      }
      openTabRequests.push({ menuKey: record.menuKey })
      if (input.rejectCommands !== undefined) {
        // 真机上的拒绝形态：**返回值**（不是异常）+ 一份和当前状态无关的投影。这里故意给空投影 ——
        // 未授权 sender 的拒绝就是空的，采用它会把已经开着的页签从界面上抹掉。
        return { status: 'rejected', errorCode: input.rejectCommands, snapshot: emptySnapshot() }
      }
      // 应用后 Main 回的权威快照：这一页真的被打开（只换高亮的实现给不出这个快照）。
      snapshot = tabSnapshot(
        // 内置页的 pageId 与 menuKey 同值（首页就是 'home'）；产品页才需要两套身份。
        { key: 'workspace-tab-landing', pageId: record.menuKey ?? 'landing', menuKey: record.menuKey ?? '' },
        snapshot.layoutRevision + 1
      )
      return { status: 'applied', snapshot }
    },
    tabsHostLifecycle: async () => ({ accepted: true })
  }

  return {
    workspace,
    openTabRequests,
    /** 换掉权威快照并推一条受控事件（模拟 Main 侧变化，客户端会重新权威读取）。 */
    publish: (next: TabsSnapshot) => {
      snapshot = next
      for (const listener of [...listeners]) {
        listener({ type: 'close', layoutRevision: next.layoutRevision })
      }
    }
  }
}

function installShellPlatform(surface: ReturnType<typeof createSurface>): void {
  Reflect.set(window, 'platform', {
    app: {
      getInfo: vi.fn(async () => null),
      getProductSummaries: vi.fn(async () => []),
      openExternal: vi.fn(async () => undefined)
    },
    settings: { get: vi.fn(async () => ({ ...freshDefaultSettings(), language: 'en-US' })) },
    modelProviders: { list: vi.fn(async () => []), upsert: vi.fn(async () => undefined) },
    assistants: {
      list: vi.fn(async () => []),
      listTopics: vi.fn(async () => ({ topics: [] })),
      listTopicMessages: vi.fn(async () => ({ messages: [] })),
      streamAttach: vi.fn(async () => ({ snapshot: { topicId: '', status: 'idle', executions: [] } })),
      onStreamChunk: vi.fn(() => () => undefined),
      onStreamDone: vi.fn(() => () => undefined),
      onStreamError: vi.fn(() => () => undefined),
      onStreamStatusChanged: vi.fn(() => () => undefined)
    },
    // 首页真实模式走 agentHall 端口；这里给一份最小可用桥，让首页真的从加载态走到正文
    // （缺桥时读口 unavailable → 错误态，落点用例测不到首页渲染本身）。
    agentHall: {
      list: vi.fn(async () => ({
        state: 'available',
        page: { items: [], nextAfterSeq: null, nextBeforeSeq: null, oldestSeq: null, hasMore: false, cursorExpired: false }
      })),
      detail: vi.fn(async (workKey: string) => ({
        state: 'available',
        detail: { workKey, items: [], bodyState: 'ok' }
      })),
      activity: vi.fn(async () => ({ state: 'available', snapshot: { actors: [] } })),
      statusSummary: vi.fn(async () => ({ state: 'available', actors: [] })),
      completeness: vi.fn(async () => ({ state: 'available', report: { cutoff: '', historical: 0, byActor: [] } })),
      projection: vi.fn(async () => ({
        state: 'available',
        projection: { roster: [], fixedRoles: [], declarations: [], duty: null }
      })),
      stream: vi.fn(async () => ({ state: 'available', lines: [] })),
      copy: vi.fn(async () => ({ state: 'available', texts: [] })),
      onAppended: vi.fn(() => () => undefined),
      onActivity: vi.fn(() => () => undefined),
      onStream: vi.fn(() => () => undefined)
    },
    workspace: surface.workspace
  })
}

async function renderShell(surface: ReturnType<typeof createSurface>): Promise<void> {
  installShellPlatform(surface)
  const { AppShell } = await import('../AppShell')
  container = document.createElement('div')
  document.body.append(container)
  const current = createRoot(container)
  root = current
  await act(async () => { current.render(createElement(AppShell)) })
  await settle()
}

describe('默认首页接线（口径 A：只在没有历史时生效）', () => {
  it('生成物里确实有一处 home 声明（没有的话下面两条都会失去意义）', () => {
    expect(declaredHomeKey).toBeDefined()
    expect(declaredHomeKey).not.toBe('bypass')
  })

  it('自动落点开出的那一页必须**真的渲染出来**（不是只「调用过 openTab」）', { timeout: APP_SHELL_CASE_TIMEOUT_MS }, async () => {
    const surface = createSurface({ initial: emptySnapshot() })
    await renderShell(surface)

    // 判据在 DOM 上：宿主进入 tabs 形态且有一个页签。只断言「发过命令」的话，一个发出命令却不采用快照的
    // 实现也能过，而那种实现给用户的就是「当前没有打开的页面」。
    await vi.waitFor(() => {
      expect(container?.querySelector('[data-workspace-page-host="tabs"]')).not.toBeNull()
    }, { timeout: CONDITION_TIMEOUT_MS })
    expect(container?.querySelectorAll('[data-tab-item]').length).toBe(1)
    // 页签有了还不算「真的渲染」：路由到的页面组件必须真的被挂上（桩页面留了这个标记）。
    // 内置首页的正文根节点（壳层自己的页面，没有任何产品词）。
    await vi.waitFor(() => {
      expect(container?.querySelector('.mbh-root')).not.toBeNull()
    }, { timeout: CONDITION_TIMEOUT_MS })
  })

  it('首次打开（快照里没有活动页）⇒ 真的打开声明了 home 的那一页', { timeout: APP_SHELL_CASE_TIMEOUT_MS }, async () => {
    const surface = createSurface({ initial: emptySnapshot() })
    await renderShell(surface)

    await vi.waitFor(() => { expect(surface.openTabRequests.length).toBe(1) }, { timeout: CONDITION_TIMEOUT_MS })
    // 判据是**菜单键**：等于注册里声明首页的那一页，而不是壳层那个兜底常量。
    expect(surface.openTabRequests[0]).toEqual({ menuKey: declaredHomeKey })
    expect(surface.openTabRequests[0]?.menuKey).not.toBe('bypass')
  })

  it('有历史（快照里有活动页）⇒ 一次 openTab 都不发，接着上次看', { timeout: APP_SHELL_CASE_TIMEOUT_MS }, async () => {
    const surface = createSurface({
      initial: tabSnapshot({ key: 'workspace-tab-settings', pageId: 'settings', menuKey: 'settings' }, 2)
    })
    await renderShell(surface)
    // 给足时间：不是「还没来得及发」，而是这条路径上根本不该发。
    await new Promise((resolve) => setTimeout(resolve, 30))
    await settle()

    expect(surface.openTabRequests).toEqual([])
  })

  it('用户自己关掉最后一页 ⇒ 不补开（补开就成了「关掉立刻弹回首页」）', { timeout: APP_SHELL_CASE_TIMEOUT_MS }, async () => {
    const surface = createSurface({ initial: emptySnapshot() })
    await renderShell(surface)
    await vi.waitFor(() => { expect(surface.openTabRequests.length).toBe(1) }, { timeout: CONDITION_TIMEOUT_MS })

    // Main 侧权威快照变成「一页都没打开」（用户关掉了最后一页）。
    surface.publish({ ...emptySnapshot(), layoutRevision: 9 })
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 30))
    await settle()

    expect(surface.openTabRequests.length).toBe(1)
  })

  it('点菜单被拒 ⇒ error 级报出 errorCode，且原有页签不被抹掉', { timeout: APP_SHELL_CASE_TIMEOUT_MS }, async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const surface = createSurface({
        initial: tabSnapshot({ key: 'workspace-tab-settings', pageId: 'settings', menuKey: 'settings' }, 2),
        rejectCommands: 'registration-missing'
      })
      await renderShell(surface)
      await vi.waitFor(() => {
        expect(container?.querySelectorAll('[data-tab-item]').length).toBe(1)
      }, { timeout: CONDITION_TIMEOUT_MS })

      const navButton = container?.querySelector<HTMLButtonElement>(`[data-nav-key="${declaredHomeKey}"]`)
      expect(navButton).not.toBeNull()
      await act(async () => { navButton?.click() })
      await settle()

      // ① 诊断：拒绝必须留下 error 级证据，而且带 errorCode（应用日志只收 console.error）。
      await vi.waitFor(() => {
        expect(errorSpy.mock.calls.some((call) => String(call[0]).includes('[nav] openTab did not open a page'))).toBe(true)
      }, { timeout: CONDITION_TIMEOUT_MS })
      const reported = errorSpy.mock.calls.find((call) => String(call[0]).includes('[nav] openTab did not open a page'))
      expect(JSON.stringify(reported)).toContain('registration-missing')

      // ② 不许采用拒绝快照：拒绝投影是空的，采用它会把「设置」这一页从界面上抹掉（真机症状）。
      expect(container?.querySelectorAll('[data-tab-item]').length).toBe(1)
    } finally {
      errorSpy.mockRestore()
    }
  })
})
