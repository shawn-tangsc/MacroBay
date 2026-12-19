/**
 * 图表宿主的尺寸读取（从 `CrossAssetReturnChart` 抽出来，体积门禁）。
 *
 * 宽高**只从容器量**：写死一个数会在图框地板变化时把刻度压扁（2026-11-23 那次的病根）。
 * 容器当下没有布局（宽高 0：离屏首帧、隐藏页签、用例环境）就返回 `undefined`，由调用方兜底。
 */
export const OFFLINE_CHART_SIZE = { width: 640, height: 116 } as const

export function measureChartHost(element: Element | null): { width: number; height: number } | undefined {
  const width = element?.clientWidth ?? 0
  const height = element?.clientHeight ?? 0
  return width > 0 && height > 0 ? { width, height } : undefined
}
