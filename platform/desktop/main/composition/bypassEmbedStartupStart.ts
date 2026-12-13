/**
 * Owner: platform/desktop/main/composition。
 *
 * 「启动即拉起旁路宿主」这道门：**等首帧之后再起**，不是不起。
 *
 * 为什么（2026-12-13 启动量测，同一台账 12:28:29.466→44.931）：
 * - `app.ready` 12:28:28.984 → `window-created` 29.096（0.11 秒），窗口这一步很快；
 * - 子进程 29.466 起，到 `status=ready` 44.931 **15.47 秒**（MCP 握手 `initialize` 41.777、
 *   `tools/list` 44.698 都在里面），整段压在 `window-created→renderer-loaded`(29.56 秒) 中间；
 * - 首帧之前没有任何东西需要它：频道应答、日报、自检都是「有人要才要」。
 *
 * 所以把它挪到首帧 + 2 秒（与启动迁移同一口径）。**等待有上界**：首帧打点丢了/渲染失败也照起，
 * 到点就起，不是「等不到就不起」。
 *
 * 反向判据：把这里换成直接 `start()`，用例里首帧前就会出现一次 startHost（见同名用例）。
 */
import { waitForRendererFirstFrame } from '../../window/rendererFirstFrame'
import { deferUntilAfterFirstFrame } from '../../window/startupDeferral'

/**
 * 等首帧的上界。**不能取 20 秒**：本机离群那次 `first-frame` 23.4 秒才到，
 * 短于真实首帧的上界会退化成「等到就放行」，子进程又回到首帧前面起。
 */
export const STARTUP_HOST_FIRST_FRAME_TIMEOUT_MS = 60_000

export type StartupHostStartInput = Readonly<{
  /** 真正拉起宿主（幂等）。 */
  start: () => void
  /** 退出期判据：窗口已经没了就不在退出链路上新起子进程。 */
  getMainWindow: () => unknown | null
  log: (event: string, fields?: Record<string, unknown>) => void
  /** 用例注入；不传就是等真实首帧。 */
  waitForFirstFrame?: () => Promise<'reached' | 'timeout'>
  /** 用例注入假时钟；不传用 `setTimeout`。 */
  schedule?: (delayMs: number, run: () => void) => void
}>

/** 排一次「首帧后起宿主」。**同步返回**，绝不 await——启动链不许被它拖住。 */
export function startBypassEmbedHostAfterFirstFrame(input: StartupHostStartInput): void {
  deferUntilAfterFirstFrame({
    waitForFirstFrame: input.waitForFirstFrame ?? (() => waitForRendererFirstFrame({ timeoutMs: STARTUP_HOST_FIRST_FRAME_TIMEOUT_MS })),
    task: () => {
      if (input.getMainWindow() === null) {
        input.log('start-deferred-skipped', { reason: 'no-window' })
        return
      }
      input.start()
    },
    onOutcome: (outcome, waitedMs) => input.log('start-deferred', { outcome, waitedMs }),
    onError: (error) => input.log('start-deferred-failed', { message: error instanceof Error ? error.message : String(error) }),
    ...(input.schedule === undefined ? {} : { schedule: input.schedule })
  })
}
