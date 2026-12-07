import { marketAnalysisTimelineEntryFields } from './marketAnalysisTimelineEntryFields'
import { marketAnalysisTimelinePageFields } from './marketAnalysisTimelinePageFields'

/**
 * 校验器把一页判死时，说清**是哪一段**不认（只写键名与位置，不打内容）。
 *
 * 为什么要它：整页判死的表现是界面一句「读取失败」，而 `app.log` 以前什么都不留——事后只能猜
 * 是主进程抛的、还是校验器不认。2026-12-07 16:0x 那次就是后者：服务端答了一页正常形状，
 * 渲染侧的键表少登记两个键，整页被判死，一行诊断都没有。
 *
 * 分类（给查日志的人看）：`page-unknown-keys` / `page-missing-keys` / `entry[i]:extra=…;missing=…` /
 * `values:rejected`（键集对得上，是某个**值**没过校验）。
 */
export function pageRejectionDetail(value: unknown): string {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return `page:not-an-object:${Array.isArray(value) ? 'array' : typeof value}`
  }
  const page = value as Record<string, unknown>
  const pageRequired = marketAnalysisTimelinePageFields.required as readonly string[]
  const pageOptional = marketAnalysisTimelinePageFields.optional as readonly string[]
  const pageExtra = Object.keys(page).filter(key => !pageRequired.includes(key) && !pageOptional.includes(key))
  if (pageExtra.length > 0) return `page-unknown-keys:${pageExtra.join(',')}`
  const pageMissing = pageRequired.filter(key => !(key in page))
  if (pageMissing.length > 0) return `page-missing-keys:${pageMissing.join(',')}`
  if (!Array.isArray(page.items)) return 'items:not-array'
  if (page.items.length === 0) return 'values:rejected'
  const entryRequired = marketAnalysisTimelineEntryFields.required as readonly string[]
  const entryOptional = marketAnalysisTimelineEntryFields.optional as readonly string[]
  for (const [index, item] of (page.items as readonly unknown[]).entries()) {
    if (item === null || typeof item !== 'object') return `entry[${index}]:not-an-object`
    const entry = item as Record<string, unknown>
    const extra = Object.keys(entry).filter(key => !entryRequired.includes(key) && !entryOptional.includes(key))
    const missing = entryRequired.filter(key => !(key in entry))
    if (extra.length === 0 && missing.length === 0) continue
    return `entry[${index}]:extra=${extra.join('|') || '-'};missing=${missing.join('|') || '-'}`
  }
  // 键集都对得上：是某个值没过校验（枚举 / 时刻格式 / 数组超限…），把这一行的身份念出来便于定位。
  const first = page.items[0] as Record<string, unknown>
  const sample = ['kind', 'status', 'triggerKey', 'direction']
    .filter(key => key in first)
    .map(key => `${key}=${String(first[key])}`)
    .join(' ')
  return `values:rejected;${sample}`
}
