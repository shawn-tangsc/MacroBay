import type { NotificationEventDeclaration } from '../notifications/contracts/notificationEventCatalog'
import { notificationEventReasonKey, notificationEventTitleKey } from '../notifications/contracts/platformNotificationEvents'
import type { ProductManifest } from '../product-manifest'
import { ProductRegistryValidationError } from './validationError'

/**
 * 产品 manifest 里**通知相关**的生成期校验（从 `validate.ts` 整块搬出，2026-12-09：
 * 那个文件被通知归属第三档推到 536 行，越过 500 线）。
 *
 * 纯搬家：语句、顺序、注释、错误文案逐字未动；`notificationEventsValidation.test.ts`
 * 里对抛出文案的断言一条没改。
 */
const EVENT_TOPIC_PATTERN = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/

const NOTIFICATION_NAMESPACE_PATTERN = /^[a-z0-9][a-z0-9-]*$/u

/**
 * 通知命名空间（2026-12-22）：缺省跟产品 id 走。生成器读不到的旧产物（没有这个字段）
 * 与运行时一样回落到 id，不写第二份默认值。
 */
export function notificationNamespaceOf(manifest: Pick<ProductManifest, 'id' | 'notificationNamespace'>): string {
  return manifest.notificationNamespace ?? manifest.id
}

/** 显式声明的通知命名空间必须是稳定的 `<前缀>` 形；空串或带点等形状在生成期就红。 */
export function assertNotificationNamespace(
  manifest: Pick<ProductManifest, 'notificationNamespace'>,
  productId: string
): string {
  const declared = manifest.notificationNamespace
  if (declared === undefined) return productId
  if (typeof declared !== 'string' || !NOTIFICATION_NAMESPACE_PATTERN.test(declared)) {
    throw new ProductRegistryValidationError(
      `product "${productId}" notificationNamespace must be a lowercase kebab-case namespace, got "${String(declared)}"`
    )
  }
  return declared
}

const NOTIFICATION_REQUESTED_LEVELS = new Set(['toast', 'popup', 'desktop', 'channel'])
const NOTIFICATION_DEDUPE_UNITS = new Set(['occurrence', 'condition'])
const NOTIFICATION_TEMPLATE_PLACEHOLDER = /\{[a-zA-Z][a-zA-Z0-9]*\}/

/**
 * 该产品**声明**的通知事件（契约 §3）。生成期校验五条，缺一条就是「建得成、永远不响」或
 * 「合并永远合不上」——这两类毛病在运行期都只表现为读者收不到、或者收两条，静默且难查。
 *
 * 批准值不在这里校验：生效表面只读平台批准表（契约 §4），产品改了申请、平台没批，行为不变。
 */
export function assertNotificationEvents(
  manifest: Pick<ProductManifest, 'notificationEvents'>,
  productId: string
): void {
  const events = manifest.notificationEvents
  if (events === undefined) return
  if (!Array.isArray(events)) {
    throw new ProductRegistryValidationError(`product "${productId}" notificationEvents must be an array`)
  }

  const seen = new Set<string>()
  for (const event of events as readonly NotificationEventDeclaration[]) {
    const id = typeof event.id === 'string' ? event.id : ''
    if (!id.startsWith(`${productId}.`) || id !== id.trim()) {
      throw new ProductRegistryValidationError(
        `product "${productId}" notification event id must start with "${productId}.", got "${id}"`
      )
    }
    if (seen.has(id)) {
      throw new ProductRegistryValidationError(`product "${productId}" declares duplicate notification event: ${id}`)
    }
    seen.add(id)

    // 键名只有一个命名空间：`notification.event.<完整 id>.*`。手写的键在事件改名时不会有人同步，
    // 目录解析出来就落空——所以**生成期**就比对期望值与实际值，不靠记性，也不留到运行期。
    assertGeneratedEventKey(id, 'titleKey', event.titleKey, notificationEventTitleKey(id))
    assertGeneratedEventKey(id, 'reasonKey', event.reasonKey, notificationEventReasonKey(id))
    const bodyBase = `notification.event.${id}.body`
    if (event.bodyKey !== undefined) {
      assertGeneratedEventKey(id, 'bodyKey', event.bodyKey, bodyBase)
    }
    if (event.bodyKeyByVariant !== undefined) {
      if (!event.bodyKeyByVariant || typeof event.bodyKeyByVariant !== 'object' || Array.isArray(event.bodyKeyByVariant)) {
        throw new ProductRegistryValidationError(`notification event "${id}" bodyKeyByVariant must be an object`)
      }
      for (const [variant, key] of Object.entries(event.bodyKeyByVariant)) {
        // 变体键与主键同一前缀：`.body.<variant>`，不开第二个命名空间。
        assertGeneratedEventKey(id, `bodyKeyByVariant.${variant}`, key, `${bodyBase}.${variant}`)
      }
    }
    if (typeof event.requiresUserAction !== 'boolean') {
      throw new ProductRegistryValidationError(`notification event "${id}" must declare requiresUserAction as a boolean`)
    }
    // 类型标签：必填、只在四个值里取（契约 v2.37）。**不许实现时猜一个**。
    if (!['failure', 'needs-action', 'completed', 'reminder'].includes(event.category)) {
      throw new ProductRegistryValidationError(
        `notification event "${id}" must declare category as failure | needs-action | completed | reminder`
      )
    }

    const levels = event.requestedDisruptionLevels
    if (!Array.isArray(levels) || levels.some((level) => !NOTIFICATION_REQUESTED_LEVELS.has(level))) {
      throw new ProductRegistryValidationError(
        `notification event "${id}" requestedDisruptionLevels must be a subset of toast/popup/desktop/channel`
      )
    }
    if (new Set(levels).size !== levels.length) {
      throw new ProductRegistryValidationError(`notification event "${id}" repeats a requested disruption level`)
    }

    const hasTemplate = typeof event.dedupeKeyTemplate === 'string'
    const hasBuilder = typeof event.dedupeKeyBuilder === 'string'
    if (hasTemplate === hasBuilder) {
      throw new ProductRegistryValidationError(
        `notification event "${id}" must declare exactly one of dedupeKeyTemplate or dedupeKeyBuilder`
      )
    }
    if (hasTemplate && !NOTIFICATION_TEMPLATE_PLACEHOLDER.test(event.dedupeKeyTemplate ?? '')) {
      // 常量模板 = 这个事件永远只有一条：第二次发生会并进第一次，次数也不加。
      throw new ProductRegistryValidationError(
        `notification event "${id}" dedupeKeyTemplate must contain a variable placeholder`
      )
    }
    if (hasBuilder && event.dedupeKeyBuilder !== 'moduleSignal' && event.dedupeKeyBuilder !== 'sourceIssue') {
      throw new ProductRegistryValidationError(
        `notification event "${id}" dedupeKeyBuilder must be one of the registered builders`
      )
    }

    if (!NOTIFICATION_DEDUPE_UNITS.has(event.dedupeUnit)) {
      throw new ProductRegistryValidationError(
        `notification event "${id}" dedupeUnit must be "occurrence" or "condition"`
      )
    }
    const window = event.conditionWindowMs
    const hasWindow = window !== undefined
    if (event.dedupeUnit === 'condition') {
      if (!hasWindow || !Number.isInteger(window) || (window ?? 0) <= 0) {
        throw new ProductRegistryValidationError(
          `notification event "${id}" condition cadence needs a positive integer conditionWindowMs`
        )
      }
    } else if (hasWindow) {
      // occurrence 带窗口 = 「一天」被写成了毫秒：两个概念不许挤在一个字段里。
      throw new ProductRegistryValidationError(
        `notification event "${id}" occurrence cadence must not declare conditionWindowMs`
      )
    }
    if (event.dedupeKeyTemplate !== undefined && typeof event.dedupeKeyTemplate !== 'string') {
      throw new ProductRegistryValidationError(`notification event "${id}" dedupeKeyTemplate must be a string`)
    }
    if (event.requestedBypassQuietHours !== undefined && typeof event.requestedBypassQuietHours !== 'boolean') {
      throw new ProductRegistryValidationError(`notification event "${id}" requestedBypassQuietHours must be a boolean`)
    }
  }
}

/** 期望值与实际值都写进消息：红的时候唯一被读到的就是这句话。 */
function assertGeneratedEventKey(eventTypeId: string, field: string, actual: unknown, expected: string): void {
  if (actual === expected) return
  throw new ProductRegistryValidationError(
    `notification event "${eventTypeId}" ${field} must be "${expected}" (generated from the event id), got "${String(actual)}"`
  )
}

/**
 * 该产品**发布**的话题声明（`MI-11-R22` A1）。任务的订阅校验以这份声明为目录，
 * 所以形状错误必须在生成期就报出来，而不是等到读者建任务时才发现订阅永远不命中。
 */
/**
 * 通知生产者 claim（契约 §14.1/§14.4）：只能做格式校验，做不到「声明的 id 一定存在」——
 * job 定义是运行时注册的，manifest 里没有静态清单。存在性靠 `claim-never-registered` 诊断。
 */
export function assertNotificationProducerClaims(
  manifest: Pick<ProductManifest, 'notificationProducerClaims'>,
  productId: string
): void {
  const claims = manifest.notificationProducerClaims
  if (claims === undefined) return
  if (!Array.isArray(claims)) {
    throw new ProductRegistryValidationError(`product "${productId}" notificationProducerClaims must be an array`)
  }
  const seen = new Set<string>()
  for (const claim of claims) {
    if (typeof claim !== 'string' || claim.trim() === '' || claim !== claim.trim()) {
      throw new ProductRegistryValidationError(
        `product "${productId}" notificationProducerClaims must contain non-empty trimmed strings`
      )
    }
    if (!claim.startsWith(`${productId}.`)) {
      throw new ProductRegistryValidationError(
        `product "${productId}" notificationProducerClaim must start with "${productId}.", got "${claim}"`
      )
    }
    if (seen.has(claim)) {
      throw new ProductRegistryValidationError(`product "${productId}" declares duplicate notification producer: ${claim}`)
    }
    seen.add(claim)
  }
}

/**
 * 「产品自有、平台照发」的 producerId（契约 §14.1）：格式规则与 claim 相同，另加一条——
 * 同一个 producerId 不能既 claim 又走这一档，那是「既让渡又不让渡」。
 */
export function assertNotificationProducerPlatformDelivers(
  manifest: Pick<ProductManifest, 'notificationProducerPlatformDelivers' | 'notificationProducerClaims'>,
  productId: string
): void {
  const declares = manifest.notificationProducerPlatformDelivers
  if (declares === undefined) return
  if (!Array.isArray(declares)) {
    throw new ProductRegistryValidationError(
      `product "${productId}" notificationProducerPlatformDelivers must be an array`
    )
  }
  const claims = new Set(manifest.notificationProducerClaims ?? [])
  const seen = new Set<string>()
  for (const id of declares) {
    if (typeof id !== 'string' || id.trim() === '' || id !== id.trim()) {
      throw new ProductRegistryValidationError(
        `product "${productId}" notificationProducerPlatformDelivers must contain non-empty trimmed strings`
      )
    }
    if (!id.startsWith(`${productId}.`)) {
      throw new ProductRegistryValidationError(
        `product "${productId}" notificationProducerPlatformDelivers must start with "${productId}.", got "${id}"`
      )
    }
    if (seen.has(id)) {
      throw new ProductRegistryValidationError(
        `product "${productId}" declares duplicate platform-delivered producer: ${id}`
      )
    }
    if (claims.has(id)) {
      throw new ProductRegistryValidationError(
        `product "${productId}" declares the same producer as claimed and platform-delivered: ${id}`
      )
    }
    seen.add(id)
  }
}

export function assertPublishableEventTopics(manifest: ProductManifest, productId: string): void {
  const topics = manifest.eventTopics
  if (topics === undefined) return
  if (!Array.isArray(topics)) {
    throw new ProductRegistryValidationError(`product "${productId}" eventTopics must be an array`)
  }

  const seen = new Set<string>()
  for (const topic of topics) {
    if (typeof topic !== 'string' || topic.trim() === '' || topic !== topic.trim()) {
      throw new ProductRegistryValidationError(
        `product "${productId}" eventTopics must contain non-empty trimmed strings`
      )
    }
    if (!EVENT_TOPIC_PATTERN.test(topic)) {
      throw new ProductRegistryValidationError(
        `product "${productId}" event topic must be lowercase dot or dash separated: ${topic}`
      )
    }
    if (seen.has(topic)) {
      throw new ProductRegistryValidationError(`product "${productId}" declares duplicate event topic: ${topic}`)
    }
    seen.add(topic)
  }
}
