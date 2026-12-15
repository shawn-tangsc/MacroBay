import type { BootFailureDetail } from './failurePresentation'

/**
 * Owner: platform/desktop/main。引导链的兜底：`bootstrapDesktopApp` 任何一步抛出，都不许变成
 * 「未处理的 rejection + 停在 about:blank 的纯黑窗口」。
 *
 * 0.5.1 安装包就是这样黑的：内置技能同步在引导中途抛了 `SKILL.md not found in …/Skills/product`，
 * 入口写的是 `void bootstrapDesktopApp(...)`，没有人接住——窗口没有 `renderer-loaded`、
 * 也没有启动失败页，用户只看到一块黑。用户的要求很明确：**任何抛出都要留稳定错误码日志，
 * 界面给一句启动失败原因，不许黑屏**。
 *
 * 本模块只做判断与路由（纯函数、依赖全部注入）；Electron 那半在
 * `desktopBootstrapFailureWiring.ts`，用例在 `desktopBootstrapFailure.test.ts`。
 * 与 `product-bootstrap-failed` 分开：那是产品注册这一步自己拦下的失败（会正常返回、不抛）；
 * 这里的 `desktop-bootstrap-failed` 是整条引导链的兜底，两者不重复弹。
 */

/** 稳定错误码：日志里按它 grep，失败页也按它展示。 */
export const DESKTOP_BOOTSTRAP_FAILED_CODE = 'desktop-bootstrap-failed'

/** 日志事件名，沿用主进程 `app.*` 命名。 */
export const DESKTOP_BOOTSTRAP_FAILED_EVENT = 'app.desktop-bootstrap-failed'

/** 失败页上的阶段：整条引导链（具体断在哪一步由日志上下文决定，不猜）。 */
export const DESKTOP_BOOTSTRAP_STAGE = 'desktop-bootstrap'

/** 抛出来的不一定是 Error（字符串、对象、undefined 都见过），但日志与屏幕都要一句人能读的原因。 */
export function describeBootstrapReason(error: unknown): string {
  if (error instanceof Error) return error.message || error.name
  if (typeof error === 'string') return error
  if (error === undefined) return '引导失败，但没有携带任何错误信息'
  try {
    const json = JSON.stringify(error)
    return json === undefined ? String(error) : json
  } catch {
    return String(error)
  }
}

export function describeDesktopBootstrapFailure(error: unknown): BootFailureDetail {
  return {
    code: DESKTOP_BOOTSTRAP_FAILED_CODE,
    stage: DESKTOP_BOOTSTRAP_STAGE,
    // 引导链没走到产品注册，取不到也不猜是哪个产品失败了。
    productId: null,
    reason: describeBootstrapReason(error)
  }
}

/** 只需要「还活着吗」这一件事；真实的 `BrowserWindow` 天然满足。 */
export interface BootstrapWindowLike {
  isDestroyed: () => boolean
}

export interface DesktopBootstrapFailureDeps<TWindow extends BootstrapWindowLike = BootstrapWindowLike> {
  /** 平台日志写入器（`getPlatformLog()`）。不要再开第二个写入器。 */
  log: (level: 'error', event: string, fields?: Record<string, unknown>) => void
  /** 现有窗口，按创建顺序（主窗在前）。 */
  windows: () => readonly TWindow[]
  /** 把失败页显示在已有窗口上（`showBootFailurePage`）。 */
  showFailurePage: (window: TWindow, detail: BootFailureDetail) => void
  /** 一个窗口都没有（或那个窗口已经关掉）时，开一个只显示失败页的窗口。 */
  openFailureWindow: (detail: BootFailureDetail) => void
  /** 兜底路径自己的失败（写日志失败、开窗失败）：只记录，不再抛。 */
  reportSecondaryFailure?: (what: 'log' | 'show-page' | 'open-window', error: unknown) => void
}

function safeReport<TWindow extends BootstrapWindowLike>(
  deps: DesktopBootstrapFailureDeps<TWindow>,
  what: 'log' | 'show-page' | 'open-window',
  error: unknown
): void {
  try {
    deps.reportSecondaryFailure?.(what, error)
  } catch {
    // 兜底路径上的兜底：这里再抛就等于把黑屏换成崩溃。
  }
}

/**
 * 记一条稳定错误码日志，并把失败显示给用户。**绝不抛**：调用方是入口的 `.catch`，
 * 这里再抛回去就又是一个未处理的 rejection。
 *
 * 顺序不能反：先写日志再显示——反过来的话，显示失败会把「为什么失败」一起吞掉。
 */
export function reportDesktopBootstrapFailure<TWindow extends BootstrapWindowLike>(
  error: unknown,
  deps: DesktopBootstrapFailureDeps<TWindow>
): BootFailureDetail {
  const detail = describeDesktopBootstrapFailure(error)

  try {
    // `message` 是原文，脱敏由平台日志写入器负责（与 productBootstrap 同一条口径）：
    // 日志读原文，屏幕读 `presentBootFailure` 派生出的两行。
    deps.log('error', DESKTOP_BOOTSTRAP_FAILED_EVENT, {
      code: detail.code,
      stage: detail.stage,
      message: detail.reason
    })
  } catch (logError) {
    safeReport(deps, 'log', logError)
  }

  const alive = deps.windows().find((window) => !window.isDestroyed())
  if (alive !== undefined) {
    try {
      deps.showFailurePage(alive, detail)
      return detail
    } catch (showError) {
      // 窗口刚好被关掉（这一条在真机上出现过）：退到新开一个失败窗。
      safeReport(deps, 'show-page', showError)
    }
  }

  try {
    deps.openFailureWindow(detail)
  } catch (openError) {
    safeReport(deps, 'open-window', openError)
  }
  return detail
}
