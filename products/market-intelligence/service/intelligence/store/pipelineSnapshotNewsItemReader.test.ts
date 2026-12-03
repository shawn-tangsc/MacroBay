import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type { IntelligenceItem } from '../schema/intelligenceRecord'
import { createPipelineSnapshotNewsItemReader } from './pipelineSnapshotNewsItemReader'

/**
 * 生产装配这一层：快照路径、版本标记、冷启动回退。
 *
 * 它自己的判据只有两条（条目读取本身在 `persistedNewsItemReader.test.ts`）：
 * 1. 快照存在 → 只认快照，内存里有没有都不影响（内存不是判据）；
 * 2. 快照不存在（全新安装）→ 内存是唯一副本。
 */
const item: IntelligenceItem = {
  itemId: 'item-persisted',
  primaryRawRecordId: 'raw-1',
  canonicalDedupeKey: 'coindesk-rss:persisted',
  sourceId: 'coindesk-rss',
  eventType: 'news',
  title: 'CoinDesk: ETF outflows slow',
  summary: 'Outflows slowed.',
  sourceCategory: 'news',
  sourceTrust: 'high',
  publishedAt: '2026-12-02T08:30:00.000Z',
  detectedAt: '2026-12-02T08:31:00.000Z',
  timelineStatus: 'new',
  normalizerVersion: 'v1'
}

describe('pipelineSnapshotNewsItemReader（生产装配）', () => {
  it('reads from the snapshot file and never from memory once the file exists', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mi-snapshot-reader-'))
    try {
      await writeFile(join(directory, 'intelligence-pipeline-state.json'), JSON.stringify({
        items: [item], clusters: [], revisions: [], assessments: [],
        sentimentSignals: [], sentimentAggregates: [], metricEvents: [], impacts: []
      }), 'utf8')
      const memoryItem: IntelligenceItem = { ...item, itemId: 'item-memory-only' }
      const reader = createPipelineSnapshotNewsItemReader({ dataDir: directory, readColdStartItem: () => memoryItem })
      expect(reader.read(item.itemId).state).toBe('found')
      // 内存里的那条不是判据：文件在，它就不该被读到。
      expect(reader.read(memoryItem.itemId).state).toBe('not-found')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('falls back to memory only before any snapshot was ever written', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mi-snapshot-reader-'))
    try {
      const reader = createPipelineSnapshotNewsItemReader({ dataDir: directory, readColdStartItem: () => item })
      expect(reader.read(item.itemId).state).toBe('found')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
