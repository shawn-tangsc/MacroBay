import type {
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '@platform/notifications/contracts/notificationSubmitContracts'

import { MARKET_WATCH_NOTIFICATION_EVENT_IDS } from './marketWatchIdentity'
import { marketWatchConfiguredProductId } from '../public-query/marketWatchRuntimeAccess'
import { realMarketApiPolicy, type RealMarketApiFailureCode } from './realMarketApiPolicy'
import type { SourceRefusalRegistry } from './sourceRefusalRegistry'

/**
 * 「供应商不再提供这个品种」的通知（用户 2026-11-16：「出现这种情况，还要通知出来」）。
 *
 * 为什么和 `source.consecutive-failed` 分开：那条说的是「一直取不到数据，去查密钥或代理」，
 * 而套餐不含 / 品种下架是**永久**状态——查密钥没用，必须续费、换品种或换源。同一条正文
 * 说两件动作不同的事，读者会做错动作。
 *
 * 去重沿用平台注册的 `sourceIssue(sourceId)`：同一来源 24 小时内一条，多只品种合并进同一条。
 * 提交异常只吞掉、不改变采集结果：数据该不该存与通知成不成是两件事。
 */
export const PERMANENT_REFUSAL_CODES: readonly RealMarketApiFailureCode[] = Object.freeze(['symbol-not-supported'])

/**
 * 供应商在正文里的名字：集成数据（供应商的显示名），不是内部词汇。
 */
export const SOURCE_REFUSAL_SOURCE_NAME = 'RealMarketAPI' as const

export type SourceRefusalNotice = Readonly<{
  sourceId: string
  /** 被拒的品种，我们自己的请求码（如 `DXY`）；不是供应商的响应正文。 */
  symbols: readonly string[]
}>

/**
 * 动作落点（与产品「来源陈旧」那条同一个动作）：平台动作键闭集，不往动作位塞产品文案键。
 * 深链里的前端产品 id 必须用装配注入的当前产品身份（crypto），不能复用通知命名空间
 * （market-intelligence）：产品页按 `settingsDrawer.productId === 当前产品 id` 消费该事件，
 * 写旧命名空间会先切到产品页却打不开数据源抽屉。事件 id 仍走通知命名空间常量。
 */
export function sourceNoticeActions(sourceId: string, productId: string): NotificationSubmitRequest['actions'] {
  return [
    {
      id: 'open-source-settings',
      labelKey: 'notification.action.open-settings',
      kind: 'open',
      deeplink: {
        scope: 'product',
        productId,
        settingsDrawer: { productId, menuId: 'sources' },
        entityType: 'source',
        entityId: sourceId
      }
    }
  ]
}

/**
 * 永久拒绝的判据。参数收成 `string`：调用方各自的失败码闭集不同（跨资产那条还有 `disabled`
 * 这类非失败值），判据本身只认这几枚码，不需要把每个调用方的类型搬过来。
 */
export function isPermanentRefusal(code: string): boolean {
  return (PERMANENT_REFUSAL_CODES as readonly string[]).includes(code)
}

export function buildSourceRefusalRequest(
  notice: SourceRefusalNotice,
  occurredAt: string,
  productId: string
): NotificationSubmitRequest {
  return {
    eventTypeId: MARKET_WATCH_NOTIFICATION_EVENT_IDS.sourceSymbolRefused,
    producerId: realMarketApiPolicy.sourceId,
    bodyParams: { sourceName: SOURCE_REFUSAL_SOURCE_NAME, symbols: notice.symbols.join('、') },
    // 键由平台展开，与声明里的 `sourceIssue` 逐个同名；这里只给参数，不手拼键。
    dedupeVars: { builder: 'sourceIssue', sourceId: notice.sourceId },
    // 声明里这条事件是 `requiresUserAction`，**没有动作会被平台整条拒**（`missing-action`）：
    // 从前这里写 `actions: []`，于是这条「供应商不再提供这个品种」的通知一次都没送达过，只每 5 分钟
    // 在日志里留一条错误。读者要做的是去数据源设置里换源或续费——与来源陈旧那条同一个动作，
    // 所以共用 `sourceNoticeActions`，不在这里另写一份。
    actions: sourceNoticeActions(notice.sourceId, productId),
    occurredAt
  }
}

/**
 * 发一条：没有通知端口、没有品种时什么也不做；提交失败不把这一轮采集判成失败。
 *
 * 给了 `registry` 就先记账再读**并集**：同源的另一个运行期报过的品种也在正文里
 * （2026-12-05 那条只写了 DXY、USTEC 被 24 小时去重挡掉，就是因为没有这一步）。
 */
export async function notifySourceRefusal(
  submit: ((request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>) | undefined,
  notice: SourceRefusalNotice,
  occurredAt: string,
  registry?: SourceRefusalRegistry,
  /** 显式注入的当前产品 id；缺省取统一 configure 注入的产品身份（fail-closed，不回落旧名字）。 */
  productId?: string
): Promise<NotificationSubmitOutcome | null> {
  if (submit === undefined || notice.symbols.length === 0) return null
  const resolvedProductId = productId ?? marketWatchConfiguredProductId()
  if (resolvedProductId === undefined) return null
  try {
    const symbols = registry === undefined
      ? notice.symbols
      : registry.remember({ sourceId: notice.sourceId, symbols: notice.symbols, at: occurredAt })
    if (symbols.length === 0) return null
    return await submit(buildSourceRefusalRequest({ ...notice, symbols }, occurredAt, resolvedProductId))
  } catch {
    return null
  }
}
