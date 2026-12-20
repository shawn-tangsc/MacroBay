/**
 * ISO 时刻比较与有效性：从产品 `public-query/asOfVisibility` 移入（E2 闭包端口化）。
 * 标准表写入与渲染剪裁共用同一判据；产品 `asOfVisibility` 从本包再导出保调用方。
 */
function parseIsoTimeMs(value: string | undefined): number | null {
  if (!value?.trim()) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

export function isValidIsoTime(value: string | undefined): value is string {
  return parseIsoTimeMs(value) !== null
}

export function compareIsoTime(left: string | undefined, right: string | undefined): number {
  if (!left && !right) return 0
  if (!left) return -1
  if (!right) return 1
  const leftMs = parseIsoTimeMs(left)
  const rightMs = parseIsoTimeMs(right)
  if (leftMs === null && rightMs === null) return 0
  if (leftMs === null) return 1
  if (rightMs === null) return -1
  return leftMs - rightMs
}

export function isVisibleAsOf(visibleAt: string | undefined, asOf: string): boolean {
  if (!isValidIsoTime(visibleAt) || !isValidIsoTime(asOf)) return false
  return compareIsoTime(visibleAt, asOf) <= 0
}
