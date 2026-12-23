import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { wirePostBoard } from './wirePostBoard'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('we-media 启动装配对账', () => {
  it('wirePostBoard 打开帖子库时收口空壳 writing，并保留有内容的 writing 与其它状态', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'we-media-sweep-'))
    dirs.push(dataDir)
    const path = join(dataDir, 'publish-board.sqlite')
    const seed = createPublishBoardStore(openSqliteDatabase(path), () => 1_000)
    seed.openPost({ id: 'postgen:empty', at: 1_000 })
    seed.openPost({ id: 'postgen:has-body', at: 1_000 })
    seed.fillOpenedVersion({
      postId: 'postgen:has-body', version: 1, title: '', bodyJson: JSON.stringify({ paragraphs: ['有内容'] }),
      bodyText: '有内容', contentHash: 'h', origin: 'writer', editor: 'writer'
    })
    seed.openPost({ id: 'postgen:published', at: 1_000 })
    seed.setPostState('postgen:published', 'published', 1_100)

    const events: Array<Readonly<{ event: string; fields?: Record<string, unknown> }>> = []
    wirePostBoard({
      workLog: { appendWorkLog: () => 'written', detail: () => ({ items: [] }), list: () => ({ items: [] }) } as never,
      dataDir,
      log: (level, event, fields) => { events.push({ event, ...(fields === undefined ? {} : { fields }) }) }
    })

    const read = openSqliteDatabase(path)
    const stateOf = (id: string): string =>
      (read.prepare('select state from publish_post where id = ?').get(id) as { state: string }).state
    expect(stateOf('postgen:empty')).toBe('discarded')
    expect(stateOf('postgen:has-body')).toBe('writing')
    expect(stateOf('postgen:published')).toBe('published')
    read.close()
    expect(events.some((entry) => entry.event === 'we-media-empty-writing-discarded')).toBe(true)
  })
})
