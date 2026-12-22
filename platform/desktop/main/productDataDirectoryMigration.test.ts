import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { migrateLegacyProductDataDirectory } from './productDataDirectoryMigration'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'macrobay-product-data-migration-'))
  dirs.push(dir)
  return dir
}

describe('product data directory migration', () => {
  it('copies the legacy directory to the new id, keeps the old directory, and is one-time', () => {
    const userDataPath = workspace()
    const legacyDir = join(userDataPath, 'products', 'legacy-id')
    mkdirSync(join(legacyDir, 'nested'), { recursive: true })
    writeFileSync(join(legacyDir, 'data.json'), '{"ok":true}', 'utf8')
    writeFileSync(join(legacyDir, 'nested', 'more.json'), '[]', 'utf8')
    const events: string[] = []
    const input = {
      userDataPath,
      productId: 'new-id',
      legacyProductIds: ['legacy-id'],
      log: (level: string, event: string) => { events.push(`${level}:${event}`) }
    } as const

    expect(migrateLegacyProductDataDirectory(input)).toBe('copied')
    const targetDir = join(userDataPath, 'products', 'new-id')
    expect(readFileSync(join(targetDir, 'data.json'), 'utf8')).toBe('{"ok":true}')
    expect(readFileSync(join(targetDir, 'nested', 'more.json'), 'utf8')).toBe('[]')
    expect(existsSync(legacyDir)).toBe(true)
    expect(events).toEqual(['info:product.data-dir-migrated'])

    writeFileSync(join(legacyDir, 'updated.json'), '{}', 'utf8')
    expect(migrateLegacyProductDataDirectory(input)).toBe('skipped')
    expect(existsSync(join(targetDir, 'updated.json'))).toBe(false)
  })

  it('does not overwrite an existing new directory and does nothing when only the new directory exists', () => {
    const userDataPath = workspace()
    const targetDir = join(userDataPath, 'products', 'new-id')
    mkdirSync(targetDir, { recursive: true })
    writeFileSync(join(targetDir, 'marker.txt'), 'keep', 'utf8')
    expect(migrateLegacyProductDataDirectory({
      userDataPath,
      productId: 'new-id',
      legacyProductIds: ['legacy-id']
    })).toBe('skipped')
    expect(readFileSync(join(targetDir, 'marker.txt'), 'utf8')).toBe('keep')

    const emptyData = workspace()
    expect(migrateLegacyProductDataDirectory({
      userDataPath: emptyData,
      productId: 'new-id',
      legacyProductIds: ['legacy-id']
    })).toBe('skipped')
  })
})
