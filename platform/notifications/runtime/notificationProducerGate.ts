/**
 * 生产者归属判定（契约 §14）：让渡 / 未登记 / 平台自有，三选一。
 *
 * 从 runtime 拆出来是为了体积门禁，也让判定本身可单独测：它只读归属表和「已经见过的
 * producerId」集合，不碰文件、不碰时钟。
 */
import type { NotificationDiagnosticsSink } from '../contracts/notificationContracts'
import type { NotificationProducerOwnership } from '../contracts/notificationProducerOwnership'

export type ProducerGateDecision =
  | { action: 'delegated'; ownerProductId: string }
  | { action: 'send' }

export function evaluateProducerGate(input: {
  producerId?: string
  eventTypeId: string
  ownership?: NotificationProducerOwnership
  /** 已登记的产品 productId：producerId 的前缀对得上，才进入「产品 vs 平台」判定。 */
  productIds?: readonly string[]
  diagnostics?: NotificationDiagnosticsSink
  seenUnclaimedProducers: Set<string>
  now: string
  /**
   * 事件分类：`anomaly` **不许让渡**（2026-12-11）。
   *
   * 由来：`platform.job.failed-terminal` 被判给产品后，平台就不再落库，而产品侧从没发过——
   * 实测 420 次 delegated、中心 0 条。异常是平台对读者的承诺，不能交给一个没人兑现的出口；
   * 常态事件仍可让渡（产品有更完整的正文）。
   */
  notificationClass?: 'anomaly' | 'normal'
}): ProducerGateDecision {
  const producerId = input.producerId
  if (producerId === undefined) return { action: 'send' }

  // 前缀对不上任何已登记产品 → 平台自有（含 `assistant.sessionRetention` 这类无前缀 handler），
  // 视为已登记，不记诊断。只有「带产品前缀、却没人 claim」才是真正的未登记，记一次。
  const productId = (input.productIds ?? []).find((id) => producerId.startsWith(`${id}.`))
  if (productId === undefined) return { action: 'send' }

  const owner = input.ownership?.[producerId]
  if (owner !== undefined) {
    if (owner === 'platform') return { action: 'send' }
    // 产品自有、平台照发：登记了归属，但**不让渡**——`platform.*` 事件（任务失败通知就在这里）
    // 必须照常投递。诊断只说「这个 handler 归产品、投递仍由平台做」，一次即可。
    if ('platformDelivers' in owner) {
      if (!input.seenUnclaimedProducers.has(producerId)) {
        input.seenUnclaimedProducers.add(producerId)
        input.diagnostics?.({
          code: 'platform-delivers-for-product',
          eventTypeId: input.eventTypeId,
          producerId,
          at: input.now
        })
      }
      return { action: 'send' }
    }
    // 让渡只吞**平台事件**：产品自己的 `<productId>.*` 提交照常走，claim 不能把
    // 产品自有事件整 handler 吞掉。
    if (input.eventTypeId.startsWith('platform.')) {
      // 异常不许让渡：让渡等于平台不落库，而「产品会发」没有任何机制保证（实测 420 次一条没发）。
      if (input.notificationClass === 'anomaly') return { action: 'send' }
      input.diagnostics?.({ code: 'delegated', eventTypeId: input.eventTypeId, producerId, at: input.now })
      return { action: 'delegated', ownerProductId: owner.productId }
    }
    return { action: 'send' }
  }

  if (!input.seenUnclaimedProducers.has(producerId)) {
    // 未声明：平台照发（漏发是安静的），但第一次见到时留一条诊断，别让新任务变成黑箱。
    input.seenUnclaimedProducers.add(producerId)
    input.diagnostics?.({ code: 'unclaimed-producer', eventTypeId: input.eventTypeId, producerId, at: input.now })
  }
  return { action: 'send' }
}
