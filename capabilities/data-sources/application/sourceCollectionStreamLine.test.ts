import { afterEach, describe, expect, it } from 'vitest'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { resetHallStreamLanguageForTests } from '@platform/agent-hall'

import { beginSourceCollectionStreamLine, type SourceCollectionStreamLineDeps } from './sourceCollectionStreamLine'

const deps: SourceCollectionStreamLineDeps = {
  actorNameOf: (sourceId) => (sourceId === 'known-source' ? '申猴' : undefined),
  sourceNameOf: (sourceId) => (sourceId === 'known-source' ? '示例源' : sourceId)
}

afterEach(() => {
  resetHallStreamForTests()
  resetHallStreamLanguageForTests()
})

describe('beginSourceCollectionStreamLine', () => {
  it('writes one routine line with actor, source and added count', () => {
    beginSourceCollectionStreamLine({ sourceId: 'known-source' }, deps).finish({ counts: { appended: 2 } })
    const lines = readHallLines()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ routine: true })
    expect(lines[0]?.parts?.some((part) => part.kind === 'failure')).toBe(false)
    expect(lines[0]?.text).toBe('申猴 · 定时采集 · 示例源 · 完成 · 新增 2 条')
  })

  it('marks only the status word as failure and resolves a failure code to its sentence', () => {
    beginSourceCollectionStreamLine({ sourceId: 'known-source' }, deps)
      .fail({ reasonCode: 'provider-disabled' })
    const line = readHallLines()[0]!
    expect(line.parts?.filter((part) => part.kind === 'failure').map((part) => part.text)).toEqual(['失败'])
    expect(line.text).toBe('申猴 · 定时采集 · 示例源 · 失败 · 这个数据源已停用')
  })

  it('writes one line per settled round even if finish/fail/skip are called repeatedly', () => {
    const stream = beginSourceCollectionStreamLine({ sourceId: 'known-source' }, deps)
    stream.finish({ counts: { appended: 1 } })
    stream.finish({ counts: { appended: 9 } })
    stream.fail({ reason: 'late failure' })
    expect(readHallLines()).toHaveLength(1)
  })

  it('writes nothing for a source without an owning actor', () => {
    beginSourceCollectionStreamLine({ sourceId: 'unknown-source' }, deps).finish()
    expect(readHallLines()).toHaveLength(0)
  })

  it('uses the explicit sourceName override when provided', () => {
    beginSourceCollectionStreamLine({ sourceId: 'known-source', sourceName: '备用名' }, deps).skip()
    expect(readHallLines()[0]?.text).toBe('申猴 · 定时采集 · 备用名 · 已跳过')
  })

  it('actorKeyOf 有值时 finish / fail / skip 三种结果行都带 actorKey', () => {
    const keyedDeps: SourceCollectionStreamLineDeps = {
      ...deps,
      actorKeyOf: (sourceId) => (sourceId === 'known-source' ? 'zodiac-monkey' : undefined)
    }
    beginSourceCollectionStreamLine({ sourceId: 'known-source' }, keyedDeps).finish()
    beginSourceCollectionStreamLine({ sourceId: 'known-source' }, keyedDeps).fail({ reasonCode: 'collect-failed' })
    beginSourceCollectionStreamLine({ sourceId: 'known-source' }, keyedDeps).skip()
    const lines = readHallLines()
    expect(lines).toHaveLength(3)
    expect(lines.map((line) => line.actorKey)).toEqual(['zodiac-monkey', 'zodiac-monkey', 'zodiac-monkey'])
  })
})
