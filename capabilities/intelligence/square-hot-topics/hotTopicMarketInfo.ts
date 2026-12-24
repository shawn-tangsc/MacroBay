/**
 * 热点话题的 `marketInfo`（2026-12-24 §十九）：只认青尾分类写进 `classification_json` 的布尔值。
 * `true`=有市场信息；`false`=教程/活动/推广等已过滤；缺席/坏 JSON=未判（不猜有、也不猜无）。
 */
export function marketInfoOfState(state: Readonly<{ classificationJson?: string }>): boolean | undefined {
  if (state.classificationJson === undefined || state.classificationJson.trim().length === 0) return undefined
  try {
    const parsed = JSON.parse(state.classificationJson) as { marketInfo?: unknown }
    return typeof parsed.marketInfo === 'boolean' ? parsed.marketInfo : undefined
  } catch {
    return undefined
  }
}
