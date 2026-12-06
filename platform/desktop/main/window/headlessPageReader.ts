/**
 * 无头读页面：起一个不显示的窗口，等页面自己报「可以读了」，取回渲染后的 HTML 与求值结果。
 *
 * 平台侧**中立**：这里不认识任何具体来源、页面结构或挑战页特征。`waitFor.script` / `extractScript`
 * 都是调用方给的求值表达式，挑战页判定由产品拿 `html` 自己做。
 *
 * 三条硬约束写在这里，而不是写在使用处：
 * 1. **整条链一个总墙钟预算**（`waitFor.timeoutMs`），载入 + 轮询就绪 + 取值全算在内；不依赖
 *    页面自己报超时——它卡住就不会报。
 * 2. **失败按事件判，不按文案猜**：`did-fail-load` 的主帧错误码先分代理/隧道/解析（窗口是好的，
 *    路走不通），其余才算「页面没交出来」；`render-process-gone` 与建窗失败只归 `window-failed`，
 *    **不许让 `window-failed` 当兜底**，否则前几种会被它吞掉。
 * 3. **必然回收**：`finally` 拆窗口，成功、失败、抛错都拆；只放弃等待不拆窗口就是另一个泄漏。
 *
 * 代理/会话的落实由宿主（`headlessPageHost`）注入：本模块只认「这次会话是否就绪」这个结果，
 * 不 import electron，也不碰分区。
 */

export const HEADLESS_PAGE_DEFAULT_PARTITION = 'headless-fetch'

const DEFAULT_POLL_MS = 100

export type HeadlessPageFailureReason =
  | 'proxy-required'
  | 'proxy-unavailable'
  | 'render-timeout'
  | 'window-failed'

export type HeadlessPageReadInput = Readonly<{
  url: string
  /** 不带 `persist:` 的内存分区名；缺省 `headless-fetch`，不落盘、不带读者登录态。 */
  partition?: string
  /** 等什么：表达式求值为真即就绪；`timeoutMs` 是整条链的总墙钟预算。 */
  waitFor: Readonly<{ script: string; timeoutMs: number }>
  /** 就绪后取什么（求值表达式）；缺省不取值，`value` 为 `null`。 */
  extractScript?: string
}>

export type HeadlessPageReadOutcome =
  | Readonly<{ state: 'ok'; html: string; value: unknown }>
  /**
   * `html` 只在页面已经加载出来、但没等到就绪条件时给（`render-timeout`）：挑战页在真浏览器里
   * 就是「加载成功、只是等不到目标节点」；不给内容，产品就无法把「页面被挡住」与「真超时」
   * 分开判。平台不认识任何站点，只负责把页面交出来。
   */
  | Readonly<{ state: 'failed'; reason: HeadlessPageFailureReason; detail?: string; html?: string }>

export type PageLoadFailure = Readonly<{
  errorCode: number
  errorDescription: string
  isMainFrame: boolean
}>

/** 窗口的最小端口：事件只暴露「加载失败」与「渲染进程崩了」两件，别的由宿主自己处理。 */
export type HeadlessPageWindow = Readonly<{
  loadURL: (url: string) => Promise<void>
  executeJavaScript: <T>(code: string) => Promise<T>
  /** 返回取消订阅；`did-fail-load` 每帧都会来，只有主帧算数。 */
  onDidFailLoad: (listener: (failure: PageLoadFailure) => void) => () => void
  onRenderProcessGone: (listener: () => void) => () => void
  destroy: () => void
}>

/** 会话就绪：未配置代理 → `proxy-required`（去配）；配了但应用失败 → `proxy-unavailable`。 */
export type SessionProxyReadiness =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: 'proxy-required' | 'proxy-unavailable'; detail?: string }>

export type HeadlessPagePorts = Readonly<{
  prepareSession: (partition: string) => Promise<SessionProxyReadiness>
  createWindow: (partition: string) => HeadlessPageWindow
  /** 测试接缝：默认真等。 */
  wait?: (ms: number) => Promise<void>
  now?: () => number
  pollMs?: number
}>

/**
 * 属于「代理/隧道/解析」的 Chromium 错误码：窗口是好的，路走不通。其余 `did-fail-load`
 * 说明页面本身没交出来（证书、协议、被中断），按渲染层算，不冒充代理问题。
 */
const PROXY_PATH_ERROR_CODES: ReadonlySet<number> = new Set([
  -130, // ERR_PROXY_CONNECTION_FAILED
  -111, // ERR_TUNNEL_CONNECTION_FAILED
  -105 // ERR_NAME_NOT_RESOLVED
])

/** 取「超时那一刻的页面内容」也要有上界：渲染器卡死时 `executeJavaScript` 不会自己回来。 */
const HTML_SNAPSHOT_TIMEOUT_MS = 1000

export async function readHeadlessPage(
  input: HeadlessPageReadInput,
  ports: HeadlessPagePorts
): Promise<HeadlessPageReadOutcome> {
  const partition = input.partition ?? HEADLESS_PAGE_DEFAULT_PARTITION
  const now = ports.now ?? (() => Date.now())
  const wait = ports.wait
    ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) }))
  const pollMs = ports.pollMs ?? DEFAULT_POLL_MS

  let readiness: SessionProxyReadiness
  try {
    readiness = await ports.prepareSession(partition)
  } catch (error) {
    // 会话配不上就是代理层不可用；这里不建窗口，也不留半初始化状态。
    return failed('proxy-unavailable', describe(error))
  }
  if (!readiness.ok) return failed(readiness.reason, readiness.detail)

  // 预算从「会话就绪」之后开始算：代理配置本身不该吃掉页面的 25 秒。
  const deadline = now() + Math.max(0, input.waitFor.timeoutMs)

  let window: HeadlessPageWindow
  try {
    window = ports.createWindow(partition)
  } catch (error) {
    // 工厂契约：在 `new BrowserWindow()` 之后、返回之前抛错必须自行销毁，宿主拿不到窗口。
    return failed('window-failed', describe(error))
  }

  let loadFailure: PageLoadFailure | null = null
  let renderGone = false
  const stopFailLoad = window.onDidFailLoad((failure) => {
    if (failure.isMainFrame) loadFailure = failure
  })
  const stopGone = window.onRenderProcessGone(() => {
    renderGone = true
  })

  try {
    // 载入用「先挂回调、再轮询状态」而不是 await 到底：`loadURL` 卡住时它不会自己报超时。
    // 状态装在对象里：赋值发生在回调中，局部变量会被 TS 收窄成初始字面量。
    const loadState: { value: 'pending' | 'loaded' | 'failed' } = { value: 'pending' }
    let loadError: unknown = undefined
    void window.loadURL(input.url).then(
      () => { loadState.value = 'loaded' },
      (error: unknown) => { loadState.value = 'failed'; loadError = error }
    )

    for (;;) {
      if (renderGone) return failed('window-failed', 'render-process-gone')
      if (loadFailure !== null) return failed(classify(loadFailure), describeLoadFailure(loadFailure))
      if (loadState.value === 'failed') return failed('render-timeout', describe(loadError))
      if (loadState.value === 'loaded') break
      if (now() >= deadline) return failed('render-timeout', 'load-timeout')
      await wait(pollMs)
    }

    for (;;) {
      if (renderGone) return failed('window-failed', 'render-process-gone')
      if (loadFailure !== null) return failed(classify(loadFailure), describeLoadFailure(loadFailure))
      const ready = await window.executeJavaScript<unknown>(input.waitFor.script).catch(() => false)
      if (ready) break
      if (now() >= deadline) {
        const html = await readHtmlWithin(window, HTML_SNAPSHOT_TIMEOUT_MS)
        return failed('render-timeout', 'wait-timeout', html ?? undefined)
      }
      await wait(pollMs)
    }

    const html = await window.executeJavaScript<string>('document.documentElement.outerHTML').catch(() => null)
    if (typeof html !== 'string') {
      if (renderGone) return failed('window-failed', 'render-process-gone')
      return failed('render-timeout', 'html-unavailable')
    }
    if (input.extractScript === undefined) return { state: 'ok', html, value: null }

    try {
      const value = await window.executeJavaScript<unknown>(input.extractScript)
      return { state: 'ok', html, value }
    } catch (error) {
      // 取值失败不是「窗口建不起来」，也不是代理问题：渲染层没交出结果；页面内容仍然交回。
      if (renderGone) return failed('window-failed', 'render-process-gone')
      return failed('render-timeout', `extract-failed: ${describe(error)}`, html)
    }
  } finally {
    stopFailLoad()
    stopGone()
    try {
      window.destroy()
    } catch {
      // 回收失败不能盖住上面的结果（结果已经是事实，销毁只是清理）。
    }
  }
}

function classify(failure: PageLoadFailure): 'proxy-unavailable' | 'render-timeout' {
  return PROXY_PATH_ERROR_CODES.has(failure.errorCode) ? 'proxy-unavailable' : 'render-timeout'
}

function describeLoadFailure(failure: PageLoadFailure): string {
  const description = failure.errorDescription.trim()
  return description.length === 0
    ? `net-error(${failure.errorCode})`
    : `net::${description}(${failure.errorCode})`
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function failed(
  reason: HeadlessPageFailureReason,
  detail?: string,
  html?: string
): HeadlessPageReadOutcome {
  return {
    state: 'failed',
    reason,
    ...(detail === undefined ? {} : { detail }),
    ...(html === undefined ? {} : { html })
  }
}

async function readHtmlWithin(window: HeadlessPageWindow, timeoutMs: number): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const outcome = await Promise.race([
      window.executeJavaScript<string>('document.documentElement.outerHTML'),
      new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs) })
    ])
    return typeof outcome === 'string' ? outcome : null
  } catch {
    return null
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
