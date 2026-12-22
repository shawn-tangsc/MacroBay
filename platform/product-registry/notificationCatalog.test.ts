import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { buildProductNotificationCatalog, discoverCapabilityNotificationDeclarations } from './notificationCatalog'
import { ProductRegistryValidationError } from './validationError'

const roots: string[] = []

function writeFile(root: string, relativePath: string, content: string): void {
  const path = join(root, relativePath)
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, content, 'utf8')
}

function eventFor(id: string): string {
  return `{
      id: ${JSON.stringify(id)},
      titleKey: ${JSON.stringify(`notification.event.${id}.title`)},
      reasonKey: ${JSON.stringify(`notification.event.${id}.reason`)},
      category: 'completed',
      requiresUserAction: false,
      requestedDisruptionLevels: ['desktop'],
      dedupeKeyTemplate: 'event-{date}',
      dedupeUnit: 'occurrence',
      requestedBypassQuietHours: false
    }`
}

function manifestFor(capabilityId: string, events: readonly string[], kind?: string): string {
  return `export const ${capabilityId.replace(/-/g, '')}CapabilityManifest = {
    id: ${JSON.stringify(capabilityId)},
    ${kind === undefined ? '' : `kind: ${JSON.stringify(kind)},`}
    version: 1,
    name: { 'zh-CN': '示例', 'en-US': 'Sample' },
    agents: [],
    notifications: { events: [${events.map(eventFor).join(', ')}] }
  }
`
}

function fixtureWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'notification-catalog-'))
  roots.push(root)
  writeFile(root, 'capabilities/alpha/capability.manifest.ts', manifestFor('alpha', ['sample.alpha.ready']))
  writeFile(root, 'capabilities/gamma/capability.manifest.ts', manifestFor('gamma', ['sample.gamma.ready']))
  writeFile(root, 'capabilities/beta/capability.manifest.ts', manifestFor('beta', ['sample.beta.stale'], 'common'))
  writeFile(root, 'products/sample/catalogs/notificationApprovals.ts', `export const SAMPLE_APPROVALS = {
    'sample.alpha.ready': { approvedDisruptionLevels: ['desktop'], approvedBypassQuietHours: false }
  }
`)
  writeFile(root, 'products/sample/catalogs/notificationProducerClaims.ts', `export const SAMPLE_CLAIMS = ['sample.alpha.ready']
`)
  writeFile(root, 'products/sample/desktop/shared/i18n/text/notifications.ts', `export const sampleCopy = {
    'zh-CN': { 'notification.event.sample.alpha.ready.title': '就绪' },
    'en-US': { 'notification.event.sample.alpha.ready.title': 'Ready' }
  }
`)
  return root
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

describe('capability-driven product notification catalog', () => {
  it('discovers common capabilities alongside domain manifests', async () => {
    const root = fixtureWorkspace()
    const declarations = await discoverCapabilityNotificationDeclarations(root)
    expect(declarations.map((entry) => [entry.capabilityId, entry.kind])).toEqual([
      ['alpha', 'domain'],
      ['beta', 'common'],
      ['gamma', 'domain']
    ])
  })

  it('aggregates enabled and common capability events with product approvals, copy and claims', async () => {
    const root = fixtureWorkspace()
    const catalog = await buildProductNotificationCatalog({
      workspaceRoot: root,
      productId: 'sample',
      productDir: join(root, 'products/sample'),
      enabledCapabilities: ['alpha']
    })
    expect(catalog).toBeDefined()
    expect((catalog?.events ?? []).map((event) => event.id)).toEqual(['sample.alpha.ready', 'sample.beta.stale'])
    expect(catalog?.approval).toEqual({
      'sample.alpha.ready': { approvedDisruptionLevels: ['desktop'], approvedBypassQuietHours: false }
    })
    expect(catalog?.copy['zh-CN']['notification.event.sample.alpha.ready.title']).toBe('就绪')
    expect(catalog?.producerClaims).toEqual(['sample.alpha.ready'])
  })

  it('rejects capability events whose id does not belong to the product', async () => {
    const root = fixtureWorkspace()
    await expect(buildProductNotificationCatalog({
      workspaceRoot: root,
      productId: 'other-product',
      productDir: join(root, 'products/sample'),
      enabledCapabilities: ['alpha']
    })).rejects.toThrow(ProductRegistryValidationError)
  })

  it('uses notificationNamespace for event/approval/claim prefixes and keeps the catalog key on it', async () => {
    const root = fixtureWorkspace()
    const catalog = await buildProductNotificationCatalog({
      workspaceRoot: root,
      productId: 'crypto',
      notificationNamespace: 'sample',
      productDir: join(root, 'products/sample'),
      enabledCapabilities: ['alpha']
    })
    expect(catalog?.productId).toBe('sample')
    expect(catalog?.events.map((event) => event.id)).toEqual(['sample.alpha.ready', 'sample.beta.stale'])
    expect(catalog?.approval).toEqual({
      'sample.alpha.ready': { approvedDisruptionLevels: ['desktop'], approvedBypassQuietHours: false }
    })
    expect(catalog?.producerClaims).toEqual(['sample.alpha.ready'])
  })

  it('rejects events that do not start with the declared notification namespace', async () => {
    const root = fixtureWorkspace()
    await expect(buildProductNotificationCatalog({
      workspaceRoot: root,
      productId: 'crypto',
      notificationNamespace: 'other-namespace',
      productDir: join(root, 'products/sample'),
      enabledCapabilities: ['alpha']
    })).rejects.toThrow(ProductRegistryValidationError)
  })
})
