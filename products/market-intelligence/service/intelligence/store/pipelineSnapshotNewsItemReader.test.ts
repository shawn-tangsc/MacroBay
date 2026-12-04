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
  it('reads the snapshot first, and falls back to memory for an item the snapshot does not have yet', async () => {
    // 2026-12-04 生产：快照是重启时写的，读者点一条十几分钟前采集的新闻，快照里还没有它；
    // 「文件在就只认文件」把这种条目读成 not-found，界面就说「引用建不出来」。内存里那份是
    // 刚采集的唯一条目，必须能补上——只补单条，快照命中仍以快照为准。
    const directory = await mkdtemp(join(tmpdir(), 'mi-snapshot-reader-'))
    try {
      await writeFile(join(directory, 'intelligence-pipeline-state.json'), JSON.stringify({
        items: [item], clusters: [], revisions: [], assessments: [],
        sentimentSignals: [], sentimentAggregates: [], metricEvents: [], impacts: []
      }), 'utf8')
      const memoryItem: IntelligenceItem = { ...item, itemId: 'item-memory-only' }
      const reader = createPipelineSnapshotNewsItemReader({ dataDir: directory, readColdStartItem: id => (id === memoryItem.itemId ? memoryItem : undefined) })
      expect(reader.read(item.itemId).state).toBe('found')
      // 快照里没有、内存里有（刚采集还没写进快照）→ 回退内存，不是「没有这条」。
      expect(reader.read(memoryItem.itemId).state).toBe('found')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('falls back to memory when no snapshot was ever written', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'mi-snapshot-reader-'))
    try {
      const reader = createPipelineSnapshotNewsItemReader({ dataDir: directory, readColdStartItem: () => item })
      expect(reader.read(item.itemId).state).toBe('found')
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})
