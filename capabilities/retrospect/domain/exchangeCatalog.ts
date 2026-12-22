/**
 * 交易所目录纯函数（技术设计 §3.1）：按分类取条目、写命令的交易所闸门、目录自检。
 *
 * 通用代码不出现交易所名；交易所名只在 `sources/exchanges/catalog.ts` 的数据注册表里。
 * `pending` 条目没有任何可配置面：写命令的唯一闸门 `resolveWriteTarget` 一律返回
 * `exchange-not-implemented`，同步/任务循环只遍历 `implementedExchanges`。
 */
import type {
  ExchangeCatalogEntry,
  ImplementedExchangeCatalogEntry,
  PendingExchangeCatalogEntry,
  WriteTargetResolution
} from '../contracts/exchangeCatalog'

/** 待接入条目绝不能带的字段（定义、凭据、能力集、探针、端点）。 */
export const PENDING_FORBIDDEN_KEYS = [
  'definition', 'credentialFields', 'capabilities', 'permissionProbe',
  'permissionChecks', 'sync', 'rateLimit', 'endpoints'
] as const

function byOrder(left: ExchangeCatalogEntry, right: ExchangeCatalogEntry): number {
  return left.order - right.order || left.exchangeId.localeCompare(right.exchangeId)
}

export function implementedExchanges(
  catalog: readonly ExchangeCatalogEntry[]
): readonly ImplementedExchangeCatalogEntry[] {
  return catalog.filter((entry): entry is ImplementedExchangeCatalogEntry => entry.listCategory === 'implemented')
    .sort(byOrder)
}

export function pendingExchanges(
  catalog: readonly ExchangeCatalogEntry[]
): readonly PendingExchangeCatalogEntry[] {
  return catalog.filter((entry): entry is PendingExchangeCatalogEntry => entry.listCategory === 'pending')
    .sort(byOrder)
}

/** 写命令（保存、写凭据、测试、启用、切换策略、同步）的唯一交易所闸门。 */
export function resolveWriteTarget(
  catalog: readonly ExchangeCatalogEntry[],
  exchangeId: string
): WriteTargetResolution {
  const entry = catalog.find((candidate) => candidate.exchangeId === exchangeId)
  if (entry === undefined || entry.listCategory !== 'implemented') {
    return Object.freeze({ ok: false, errorCode: 'exchange-not-implemented' } as const)
  }
  return Object.freeze({ ok: true, entry } as const)
}

/** 目录自检：重复 id、空展示名、非有限/重复顺序、待接入条目带可配置面都报出来。 */
export function exchangeCatalogViolations(catalog: readonly ExchangeCatalogEntry[]): readonly string[] {
  const violations: string[] = []
  const seenIds = new Set<string>()
  const seenOrders = new Set<number>()
  for (const entry of catalog) {
    if (seenIds.has(entry.exchangeId)) violations.push(`交易所目录重复 id：${entry.exchangeId}`)
    seenIds.add(entry.exchangeId)
    if (entry.displayName['zh-CN'].trim() === '' || entry.displayName['en-US'].trim() === '') {
      violations.push(`交易所 ${entry.exchangeId} 展示名不完整`)
    }
    if (!Number.isFinite(entry.order)) violations.push(`交易所 ${entry.exchangeId} order 非有限数`)
    else if (seenOrders.has(entry.order)) violations.push(`交易所目录重复 order：${entry.order}`)
    else seenOrders.add(entry.order)
    if (entry.listCategory === 'pending') {
      for (const key of PENDING_FORBIDDEN_KEYS) {
        if (Object.prototype.hasOwnProperty.call(entry, key)) {
          violations.push(`待接入交易所 ${entry.exchangeId} 携带可配置面字段 ${key}`)
        }
      }
    }
  }
  return violations
}
