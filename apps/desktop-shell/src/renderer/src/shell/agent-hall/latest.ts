/**
 * 这一行「当前是哪一版」的唯一判据（迁自产品 postRunOutcome 的通用部分）：
 * 按 revision 取最大，同 revision 取 seq 最大。抽屉头与内容、列表必须读同一版。
 */
export function latestWorkLogItemOf<T extends Readonly<{ revision: number; seq: number }>>(
  items: readonly T[]
): T | undefined {
  let latest: T | undefined
  for (const item of items) {
    if (latest === undefined || item.revision > latest.revision || (item.revision === latest.revision && item.seq > latest.seq)) latest = item
  }
  return latest
}
