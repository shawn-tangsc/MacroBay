import { usePageVisibilityPaused } from '@platform/ui/shell/PageActivationContext'

/**
 * 图表在页签不可见时停工（壳层 2026-12-09 下发 `acb9daad6`）。
 *
 * 工作区页签全部常驻挂载，隐藏的那页照样随状态更新重渲染；图表的 effect 每跑一次都会
 * `echarts.init` + `setOption`（实测切到 AI 页时主窗仍 1237MB、11–23% CPU）。
 * 这里只回答「现在该不该干活」——不卸载、不清 state、不动 DOM。
 *
 * 单独一层的原因（体积门禁）：图表文件已经在 500 行上限附近，这段判据与说明抽出来，
 * 换文件也不许再抄一份。
 */
export function useChartVisibilityPause(): boolean {
  return usePageVisibilityPaused()
}
