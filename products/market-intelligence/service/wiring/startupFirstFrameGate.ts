import { waitForRendererFirstFrame } from '@platform/desktop/window/rendererFirstFrame'

/** 等首帧的上界：渲染层失败也照跑，绝不把启动链挂在这上面（2026-12-04）。 */
export const startupFirstFrameTimeoutMs = 20_000

export function waitForStartupFirstFrame(): Promise<'reached' | 'timeout'> {
  return waitForRendererFirstFrame({ timeoutMs: startupFirstFrameTimeoutMs })
}
