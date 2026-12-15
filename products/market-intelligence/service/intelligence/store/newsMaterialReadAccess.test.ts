import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { createNewsMaterialStore } from './newsMaterialStore'
import { createNewsMaterialReadAccess } from './newsMaterialReadAccess'

/**
 * 素材读口的三态（2026-12-13 用户与 Chief 定）：
 * 读到 / 库正常但这条没有 / 库打不开。
 * 旧实现把后两种并成一个 `undefined`，工具于是把「读不到」印成「没有」——这里钉住不许退回去。
 */
describe('createNewsMaterialReadAccess：读到 / 没有 / 读不到 三态分开', () => {
  let dir: string | undefined
  afterEach(() => {
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
    dir = undefined
  })

  function dataDir(): string {
    dir ??= mkdtempSync(join(tmpdir(), 'news-material-access-'))
    return dir
  }

  it('库正常且这条有行：materials', () => {
    const root = dataDir()
    const store = createNewsMaterialStore(join(root, 'intelligence-news-material.sqlite'))
    store.append([
      { itemId: 'item-a', field: 'audience', source: 'scoring', textValue: '持仓读者', at: '2026-12-13T12:00:00.000Z' }
    ])

    const read = createNewsMaterialReadAccess({ dataDir: () => root })('item-a')
    expect(read.kind).toBe('materials')
    if (read.kind === 'materials') expect(read.materials.text.audience).toBe('持仓读者')
  })

  it('库正常、这条没有行：empty（工具说「没有这条素材」）', () => {
    const root = dataDir()
    createNewsMaterialStore(join(root, 'intelligence-news-material.sqlite'))

    expect(createNewsMaterialReadAccess({ dataDir: () => root })('item-missing')).toEqual({ kind: 'empty' })
  })

  it('库打不开：unreadable + 原因（工具说「读不到素材库：原因」，不是「没有」）', () => {
    const root = dataDir()
    // 把一个普通文件放在本该是目录的位置：库文件建不出来，错误必须原样带出来。
    const blocker = join(root, 'blocker')
    writeFileSync(blocker, 'not a directory')

    const read = createNewsMaterialReadAccess({ dataDir: () => blocker })('item-a')
    expect(read.kind).toBe('unreadable')
    if (read.kind === 'unreadable') {
      expect(read.reason.trim().length).toBeGreaterThan(0)
      expect(read.reason).not.toContain('没有这条素材')
    }
  })
})
