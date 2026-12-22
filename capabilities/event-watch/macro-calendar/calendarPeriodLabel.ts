/**
 * 期次的**读者写法**（唯一一处）：内部键 `2026-M11` 印成 `2026-11`（用户定过：期次写 `YYYY-MM 期`）。
 *
 * 三个读者都用它：解读推送首行、解读殿行对象、取证殿行摘要。日频期次（`2026-12-05`）
 * 不是「年-月」，原样返回——认不出来就照原文，不猜。
 */
export function readerPeriodLabelOf(periodKey: string | undefined): string | undefined {
  if (periodKey === undefined) return undefined
  const trimmed = periodKey.trim()
  if (trimmed === '') return undefined
  const monthly = /^(\d{4})-M(\d{2})$/u.exec(trimmed)
  return monthly === null ? trimmed : `${monthly[1]}-${monthly[2]}`
}
