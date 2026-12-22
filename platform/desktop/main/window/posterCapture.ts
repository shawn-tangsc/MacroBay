import { MAIN_WINDOW_PRELOAD_PATH } from '../../window/createMainWindow'
import { captureOffscreenWindow, type OffscreenCaptureOutcome } from './offscreenCaptureWindow'
import { createHiddenWindow } from './hiddenWindow'

/**
 * 隐藏窗口画海报的**唯一实现**：入口 URL 与 preload 由组合根给，窗口纪律写死在 `createHiddenWindow`。
 *
 * 纪律（方案 §12.2）：`show:false`、不节流、新窗口与导航一律拒、用完即 `destroy()`
 * （`captureOffscreenWindow` 的 `finally` 保证，成功失败都拆）。
 *
 * 参数里的 `product` / `entry` 是产品自己声明的窗口入口身份——这里不认识任何产品名。
 */
export type PosterCaptureInput = Readonly<{
  product: string
  entry: string
  params: Readonly<Record<string, string>>
  /** 页面里要被截的那个元素的 CSS 选择器：由知道自家 DOM 的调用方传入，平台不给默认值。 */
  selector: string
}>

export type PosterCapture = (input: PosterCaptureInput) => Promise<OffscreenCaptureOutcome>

export const POSTER_SELECTOR_REQUIRED_CODE = 'poster-selector-required' as const

export class PosterSelectorRequiredError extends Error {
  readonly code = POSTER_SELECTOR_REQUIRED_CODE

  constructor() {
    super(POSTER_SELECTOR_REQUIRED_CODE)
    this.name = 'PosterSelectorRequiredError'
  }
}

/** 初始窗口尺寸：宽=印刷宽；高度先给够，真实高度由页面量出来再改（判定在 `captureOffscreenWindow`）。 */
const INITIAL_WIDTH = 1080
const INITIAL_HEIGHT = 1400

export function createPosterCapture(input: Readonly<{
  entryUrl: string
  preload: string
}>): PosterCapture {
  return (request) => {
    if (typeof request.selector !== 'string' || request.selector.trim() === '') {
      throw new PosterSelectorRequiredError()
    }
    return captureOffscreenWindow({
      createWindow: () => {
        // 隐藏窗口的构造统一走平台工厂：安全基线、拒弹窗/导航、不节流只有一份。
        const window = createHiddenWindow({
          preload: input.preload,
          width: INITIAL_WIDTH,
          height: INITIAL_HEIGHT,
          // 窗口不可见：底色只为避免截图出现透明孔洞，海报自己画纸。
          backgroundColor: '#ffffff'
        })
        return {
          loadURL: async (url: string) => { await window.loadURL(url) },
          executeJavaScript: <T>(code: string) => window.webContents.executeJavaScript(code) as Promise<T>,
          setContentSize: (width: number, height: number) => window.setContentSize(width, height),
          capturePage: async (rect) => {
            const image = await window.webContents.capturePage(rect)
            return { toPNG: () => image.toPNG() }
          },
          destroy: () => { if (!window.isDestroyed()) window.destroy() }
        }
      },
      entryUrl: input.entryUrl,
      query: { window: 'poster', product: request.product, entry: request.entry, ...request.params },
      stateAttribute: 'posterState',
      errorAttribute: 'posterError',
      selector: request.selector,
      expectedWidth: INITIAL_WIDTH
    })
  }
}

export { MAIN_WINDOW_PRELOAD_PATH }
