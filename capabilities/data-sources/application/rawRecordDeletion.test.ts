import { describe, expect, it } from 'vitest'

import { createRawRecordStore } from './rawRecordStore'

function appendInput(sourceId: string, sourceDedupeKey: string, fileRef: string, hash: string) {
  return {
    sourceId,
    runId: 'run-delete',
    payloadFormat: 'json' as const,
    payloadRefType: 'file' as const,
    payloadFileRef: fileRef,
    payloadHash: hash,
    sourceDedupeKey,
    parserVersion: 'v1'
  }
}

function harness(initialFiles: Readonly<Record<string, number>> = {}) {
  const writes: number[] = []
  const deleted: string[] = []
  const files = new Map<string, number>(Object.entries(initialFiles))
  let failPersist = false
  const store = createRawRecordStore({
    storage: {
      readAll: async () => ({ records: [], sequence: 0 }),
      writeAll: async (next) => { writes.push(next.records.length) },
      writeAllSync: (next) => {
        if (failPersist) throw new Error('disk-full')
        writes.push(next.records.length)
      }
    },
    deletePayload: (fileRef) => {
      const bytes = files.get(fileRef)
      if (bytes === undefined) return undefined
      deleted.push(fileRef)
      files.delete(fileRef)
      return bytes
    }
  })
  return {
    store,
    writes,
    deleted,
    setFailPersist: (next: boolean) => { failPersist = next }
  }
}

describe('rawRecordStore 按 rawRecordId 删除（r55 博主帖 drop 清理）', () => {
  it('按条精确删 raw、移出去重索引（可重新入），共享 payload 引用不误删；其它来源不动', () => {
    const { store, deleted } = harness({ 'ref-shared': 10, 'ref-other': 20 })
    const a = store.appendRawRecord(appendInput('x-bloggers', 'post-a', 'ref-shared', 'h-shared'))!
    const b = store.appendRawRecord(appendInput('x-bloggers', 'post-b', 'ref-shared', 'h-shared'))!
    const c = store.appendRawRecord(appendInput('coindesk-rss', 'guid-c', 'ref-other', 'h-other'))!

    expect(store.listForRemoval([a.rawRecordId, 'raw-missing', a.rawRecordId]).map((r) => r.rawRecordId))
      .toEqual([a.rawRecordId])

    // 删 a：b 仍引用 ref-shared → 文件不删；a 的去重键让出来，可重新入。
    const first = store.deleteRawRecordsByIds([a.rawRecordId], { allowRecordDecrease: 'explicit-delete' })
    expect(first).toEqual({ deletedIds: [a.rawRecordId], deletedPayloadFiles: 0, skippedIds: [] })
    expect(store.getRawRecord(a.rawRecordId)).toBeUndefined()
    expect(store.getRawRecord(b.rawRecordId)).toBeDefined()
    expect(store.findBySourceDedupeKey('x-bloggers', 'post-a')).toBeUndefined()
    expect(deleted).toEqual([])
    expect(store.appendRawRecord(appendInput('x-bloggers', 'post-a', 'ref-new', 'h-new'))).toBeDefined()

    // 删 b 与 c：各自最后引用消失 → 两个文件回收；未知 id 与重复 id 进 skippedIds。
    const second = store.deleteRawRecordsByIds([b.rawRecordId, c.rawRecordId, 'raw-missing', b.rawRecordId], {
      allowRecordDecrease: 'explicit-delete'
    })
    expect(second).toEqual({
      deletedIds: [b.rawRecordId, c.rawRecordId],
      deletedPayloadFiles: 2,
      skippedIds: ['raw-missing', b.rawRecordId]
    })
    expect(deleted.sort()).toEqual(['ref-other', 'ref-shared'])
    expect(store.listBySourceId('coindesk-rss')).toEqual([])
    expect(store.listBySourceId('x-bloggers')).toHaveLength(1)
  })

  it('同一 payloadHash（不同 fileRef）仍被别的记录引用时也不回收文件', () => {
    const { store, deleted } = harness({ 'ref-x': 5, 'ref-y': 6 })
    const x = store.appendRawRecord(appendInput('x-bloggers', 'post-x', 'ref-x', 'same-hash'))!
    store.appendRawRecord(appendInput('x-bloggers', 'post-y', 'ref-y', 'same-hash'))!
    const result = store.deleteRawRecordsByIds([x.rawRecordId], { allowRecordDecrease: 'explicit-delete' })
    expect(result).toEqual({ deletedIds: [x.rawRecordId], deletedPayloadFiles: 0, skippedIds: [] })
    expect(deleted).toEqual([])
  })

  it('重复删除幂等（第二次删 0、不写盘）；写盘失败回滚内存且不删文件', () => {
    const { store, writes, deleted, setFailPersist } = harness({ 'ref-a': 7 })
    const a = store.appendRawRecord(appendInput('x-bloggers', 'post-a', 'ref-a', 'h-a'))!
    const writesBefore = writes.length
    setFailPersist(true)
    expect(() => store.deleteRawRecordsByIds([a.rawRecordId], { allowRecordDecrease: 'explicit-delete' }))
      .toThrow('disk-full')
    expect(store.getRawRecord(a.rawRecordId)).toBeDefined()
    expect(store.findBySourceDedupeKey('x-bloggers', 'post-a')?.rawRecordId).toBe(a.rawRecordId)
    expect(deleted).toEqual([])
    expect(writes.length).toBe(writesBefore)
    setFailPersist(false)

    const removed = store.deleteRawRecordsByIds([a.rawRecordId], { allowRecordDecrease: 'explicit-delete' })
    expect(removed).toEqual({ deletedIds: [a.rawRecordId], deletedPayloadFiles: 1, skippedIds: [] })
    const afterDelete = writes.length
    const again = store.deleteRawRecordsByIds([a.rawRecordId], { allowRecordDecrease: 'explicit-delete' })
    expect(again).toEqual({ deletedIds: [], deletedPayloadFiles: 0, skippedIds: [a.rawRecordId] })
    expect(writes.length).toBe(afterDelete)
  })
})
