import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import type { NotificationCopyTableSet } from '../notifications/contracts/notificationCopyPort'
import type {
  NotificationEventDeclaration,
  NotificationEventPolicyEntry
} from '../notifications/contracts/notificationEventCatalog'
import type { ProductNotificationCatalog } from '../notifications/contracts/productNotificationCatalog'
import type { ProductManifest } from '../product-manifest'
import {
  assertNotificationEvents,
  assertNotificationProducerClaims,
  assertNotificationProducerPlatformDelivers
} from './notificationManifest'
import { ProductRegistryValidationError } from './validationError'

/**
 * 产品通知目录的生成期来源（§4.1.19）：
 * - 通知事件归各能力 manifest 的 `notifications.events`，按产品启用的能力（`kind: 'common'` 恒启用）汇总；
 * - 批准签署表、事件文案与生产者认领仍是产品数据，分别从产品 `catalogs/` 与 `desktop/` 读取；
 * - 生成器只读声明，不 import 能力实现；平台消费的是生成物 `products/generated/productNotificationCatalogs.ts`。
 */
export interface BuildProductNotificationCatalogInput {
  workspaceRoot: string
  productId: string
  /** 通知命名空间（2026-12-22 定）：缺省等于 productId；产品改名但旧通知签署表不动时显式不同。 */
  notificationNamespace?: string
  productDir: string
  enabledCapabilities: readonly string[]
}

type NotificationDeclaration = Readonly<{
  events?: readonly NotificationEventDeclaration[]
  approval?: Readonly<Record<string, NotificationEventPolicyEntry>>
  producerClaims?: readonly string[]
  producerPlatformDelivers?: readonly string[]
}>

export type DiscoveredNotificationDeclaration = Readonly<{
  capabilityId: string
  kind: 'domain' | 'common'
  notifications: NotificationDeclaration
}>

const NON_CAPABILITY_DIRECTORIES = new Set(['generated', 'settings-hub', 'shared-skills', '_template'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isManifestLike(value: unknown): value is Record<string, unknown> {
  return isRecord(value)
    && typeof value.id === 'string'
    && typeof value.version === 'number'
    && isRecord(value.name)
}

function pickManifestExport(module: Record<string, unknown>, capabilityId: string): Record<string, unknown> | undefined {
  const named = module.capability ?? module.manifest
  if (isManifestLike(named)) return named
  const candidates = Object.values(module).filter(isManifestLike)
  const matching = candidates.filter((manifest) => manifest.id === capabilityId)
  if (matching.length === 1) return matching[0]
  if (candidates.length === 1) return candidates[0]
  return undefined
}

async function importModule(modulePath: string): Promise<Record<string, unknown>> {
  return (await import(pathToFileURL(modulePath).href)) as Record<string, unknown>
}

function readNotificationDeclaration(value: unknown): NotificationDeclaration {
  if (!isRecord(value)) return {}
  const events = Array.isArray(value.events) ? value.events as readonly NotificationEventDeclaration[] : undefined
  const approval = isRecord(value.approval)
    ? value.approval as Readonly<Record<string, NotificationEventPolicyEntry>>
    : undefined
  const producerClaims = Array.isArray(value.producerClaims)
    ? value.producerClaims.filter((item): item is string => typeof item === 'string')
    : undefined
  const producerPlatformDelivers = Array.isArray(value.producerPlatformDelivers)
    ? value.producerPlatformDelivers.filter((item): item is string => typeof item === 'string')
    : undefined
  return {
    ...(events === undefined ? {} : { events }),
    ...(approval === undefined ? {} : { approval }),
    ...(producerClaims === undefined ? {} : { producerClaims }),
    ...(producerPlatformDelivers === undefined ? {} : { producerPlatformDelivers })
  }
}

/** 发现能力包里在 manifest 声明的通知声明（common 能力同样参与，因为它们不占能力注册表）。 */
export async function discoverCapabilityNotificationDeclarations(
  workspaceRoot: string
): Promise<readonly DiscoveredNotificationDeclaration[]> {
  const capabilitiesRoot = resolve(workspaceRoot, 'capabilities')
  if (!existsSync(capabilitiesRoot)) return []
  const entries = readdirSync(capabilitiesRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NON_CAPABILITY_DIRECTORIES.has(entry.name))
    .sort((left, right) => left.name.localeCompare(right.name))
  const discovered: DiscoveredNotificationDeclaration[] = []
  for (const entry of entries) {
    const capabilityId = entry.name
    const manifestPath = resolve(capabilitiesRoot, capabilityId, 'capability.manifest.ts')
    if (!existsSync(manifestPath)) continue
    const module = await importModule(manifestPath)
    const manifest = pickManifestExport(module, capabilityId)
    if (manifest === undefined) continue
    discovered.push({
      capabilityId,
      kind: manifest.kind === 'common' ? 'common' : 'domain',
      notifications: readNotificationDeclaration(manifest.notifications)
    })
  }
  return discovered
}

function isApprovalMap(value: unknown, productId: string): value is Readonly<Record<string, NotificationEventPolicyEntry>> {
  if (!isRecord(value)) return false
  const entries = Object.entries(value)
  if (entries.length === 0) return false
  return entries.every(([key, entry]) =>
    key.startsWith(`${productId}.`)
    && isRecord(entry)
    && Array.isArray(entry.approvedDisruptionLevels)
    && typeof entry.approvedBypassQuietHours === 'boolean')
}

/** 产品签署过的批准表（`catalogs/notificationApprovals.ts`）：值由产品自己签，生成器只读取。 */
async function readProductApproval(
  productId: string,
  notificationNamespace: string,
  productDir: string
): Promise<Readonly<Record<string, NotificationEventPolicyEntry>> | undefined> {
  const modulePath = resolve(productDir, 'catalogs/notificationApprovals.ts')
  if (!existsSync(modulePath)) return undefined
  const module = await importModule(modulePath)
  const candidates = Object.values(module).filter((value) => isApprovalMap(value, notificationNamespace))
  if (candidates.length > 1) {
    throw new ProductRegistryValidationError(
      `product "${productId}" catalogs/notificationApprovals.ts exports more than one approval map`
    )
  }
  return candidates[0]
}

function isCopyTable(value: unknown): value is NotificationCopyTableSet {
  if (!isRecord(value)) return false
  const languages = Object.keys(value)
  if (languages.length === 0) return false
  return languages.every((language) => {
    const table = value[language]
    return isRecord(table) && Object.values(table).every((entry) => typeof entry === 'string')
  })
}

/** 产品通知文案表（`desktop/shared/i18n/text/notifications.ts`）：生成期注入目录。 */
async function readProductCopy(productDir: string): Promise<NotificationCopyTableSet | undefined> {
  const modulePath = resolve(productDir, 'desktop/shared/i18n/text/notifications.ts')
  if (!existsSync(modulePath)) return undefined
  const module = await importModule(modulePath)
  const candidates = Object.values(module).filter(isCopyTable)
  if (candidates.length > 1) {
    throw new ProductRegistryValidationError(
      'desktop/shared/i18n/text/notifications.ts exports more than one notification copy table'
    )
  }
  return candidates[0]
}

function isClaimList(value: unknown, productId: string): value is readonly string[] {
  return Array.isArray(value)
    && value.length > 0
    && value.every((item) => typeof item === 'string' && item.startsWith(`${productId}.`))
}

/** 过渡期的产品级生产者认领（`catalogs/notificationProducerClaims.ts`），能力 manifest 支持该声明后可移除。 */
async function readProductProducerClaims(
  productId: string,
  notificationNamespace: string,
  productDir: string
): Promise<readonly string[] | undefined> {
  const modulePath = resolve(productDir, 'catalogs/notificationProducerClaims.ts')
  if (!existsSync(modulePath)) return undefined
  const module = await importModule(modulePath)
  const candidates = Object.values(module).filter((value) => isClaimList(value, notificationNamespace))
  if (candidates.length > 1) {
    throw new ProductRegistryValidationError(
      `product "${productId}" catalogs/notificationProducerClaims.ts exports more than one claim list`
    )
  }
  return candidates[0]
}

function mergeApprovalMaps(
  productId: string,
  parts: readonly (Readonly<Record<string, NotificationEventPolicyEntry>> | undefined)[]
): Readonly<Record<string, NotificationEventPolicyEntry>> | undefined {
  const merged: Record<string, NotificationEventPolicyEntry> = {}
  for (const part of parts) {
    for (const [id, entry] of Object.entries(part ?? {})) {
      if (merged[id] !== undefined) {
        throw new ProductRegistryValidationError(
          `product "${productId}" notification approval declares duplicate approval for "${id}"`
        )
      }
      merged[id] = entry
    }
  }
  return Object.keys(merged).length === 0 ? undefined : Object.freeze(merged)
}

export async function buildProductNotificationCatalog(
  input: BuildProductNotificationCatalogInput
): Promise<ProductNotificationCatalog | undefined> {
  const notificationNamespace = input.notificationNamespace ?? input.productId
  const capabilities = await discoverCapabilityNotificationDeclarations(input.workspaceRoot)
  const enabled = new Set(input.enabledCapabilities)
  const selected = capabilities.filter((entry) => entry.kind === 'common' || enabled.has(entry.capabilityId))
  const events = selected.flatMap((entry) => entry.notifications.events ?? [])
  const capabilityApprovals = selected.map((entry) => entry.notifications.approval)
  const capabilityClaims = selected.flatMap((entry) => entry.notifications.producerClaims ?? [])
  const capabilityPlatformDelivers = selected.flatMap((entry) => entry.notifications.producerPlatformDelivers ?? [])
  const productApproval = await readProductApproval(input.productId, notificationNamespace, input.productDir)
  const approval = mergeApprovalMaps(input.productId, [...capabilityApprovals, productApproval])
  const productClaims = await readProductProducerClaims(input.productId, notificationNamespace, input.productDir)
  const producerClaims = [...capabilityClaims, ...(productClaims ?? [])]
  const copy = await readProductCopy(input.productDir)

  if (
    events.length === 0
    && approval === undefined
    && copy === undefined
    && producerClaims.length === 0
    && capabilityPlatformDelivers.length === 0
  ) {
    return undefined
  }

  const validationSource = {
    notificationEvents: events,
    notificationApproval: approval,
    notificationProducerClaims: producerClaims,
    notificationProducerPlatformDelivers: capabilityPlatformDelivers
  } as unknown as ProductManifest
  assertNotificationEvents(validationSource, notificationNamespace)
  assertNotificationProducerClaims(validationSource, notificationNamespace)
  assertNotificationProducerPlatformDelivers(validationSource, notificationNamespace)

  return Object.freeze({
    productId: notificationNamespace,
    events: Object.freeze(events),
    ...(approval === undefined ? {} : { approval }),
    copy: copy ?? { 'zh-CN': {}, 'en-US': {} },
    ...(producerClaims.length === 0 ? {} : { producerClaims: Object.freeze(producerClaims) }),
    ...(capabilityPlatformDelivers.length === 0
      ? {}
      : { producerPlatformDelivers: Object.freeze(capabilityPlatformDelivers) })
  })
}
