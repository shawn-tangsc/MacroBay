import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { NewsMaterials } from '@capabilities/intelligence'
import { createNewsDeepReviewStore } from './newsDeepReviewStore'
import { NEWS_DEEP_REVIEW_TRANSFER_ENABLED, createNewsDeepReviewRecorder } from './newsDeepReviewRecorder'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const SUMMARY = { analysisRunId: 'mi-ar-1', createdAt: '2026-12-12T15:09:00.000Z' }

const materialsOf = (transfer: boolean): NewsMaterials => ({
  text: { title_zh: '资金法案投票', deep_review_reason: '值得发稿' },
  lists: {},
  numbers: { magnitude: 8 },
  booleans: { deep_review_transfer: transfer },
  failed: []
})

describe('深评转出回调（装配用）：失败不拖垮判读', () => {
  it('素材判是 → 真写一行；判否 → 什么都不写', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deep-review-'))
    dirs.push(dir)
    const file = join(dir, 'news-deep-review.sqlite')
    const log = vi.fn()
    const accepted = createNewsDeepReviewRecorder({
      filePath: file, timeZone: 'Asia/Shanghai', log, materialsOf: () => materialsOf(true), transferEnabled: true
    })
    accepted({ run: { id: 'mi-ar-1' }, summary: SUMMARY, itemId: 'item-1', title: '资金法案投票' })
    expect(createNewsDeepReviewStore(file).listPending()).toHaveLength(1)

    const declined = createNewsDeepReviewRecorder({
      filePath: file, timeZone: 'Asia/Shanghai', log, materialsOf: () => materialsOf(false), transferEnabled: true
    })
    declined({ run: { id: 'mi-ar-2' }, summary: { ...SUMMARY, analysisRunId: 'mi-ar-2' }, itemId: 'item-2', title: '另一条' })
    expect(createNewsDeepReviewStore(file).listPending()).toHaveLength(1)
    expect(log).toHaveBeenCalledWith('info', 'News deep review transfer', expect.objectContaining({
      marker: 'mi.news-deep-review', state: 'transferred'
    }))
  })

  it('没有素材：不转、记一条 materials-absent，不回头解析原文', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deep-review-'))
    dirs.push(dir)
    const file = join(dir, 'news-deep-review.sqlite')
    const log = vi.fn()
    const record = createNewsDeepReviewRecorder({ filePath: file, timeZone: 'Asia/Shanghai', log, transferEnabled: true })
    record({ run: { id: 'mi-ar-1' }, summary: SUMMARY, itemId: 'item-1', title: 't' })
    expect(createNewsDeepReviewStore(file).listPending()).toHaveLength(0)
    expect(log).toHaveBeenCalledWith('info', 'News deep review skipped: no materials', expect.objectContaining({
      marker: 'mi.news-deep-review', state: 'materials-absent'
    }))
  })

  it('store 打不开：只记一行 warn，回调空转、绝不抛', () => {
    const log = vi.fn()
    const record = createNewsDeepReviewRecorder({
      filePath: '/dev/null/not-a-dir/x.sqlite', timeZone: 'Asia/Shanghai', log, materialsOf: () => materialsOf(true), transferEnabled: true
    })
    expect(() => record({ run: { id: 'mi-ar-1' }, summary: SUMMARY, itemId: 'item-1', title: 't' })).not.toThrow()
    expect(log).toHaveBeenCalledWith('warn', 'News deep review store unavailable', expect.objectContaining({
      marker: 'mi.news-deep-review', state: 'unavailable'
    }))
  })
})

describe('深评实质转出开关（用户 2026-12-13：暂时不做实质转出）', () => {
  it('默认值就是关：改了这条即红（一键打开前必须有人明确决定）', () => {
    expect(NEWS_DEEP_REVIEW_TRANSFER_ENABLED).toBe(false)
  })

  it('开关关着：素材判「是」也不写包行，也不留转出日志', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deep-review-'))
    dirs.push(dir)
    const file = join(dir, 'news-deep-review.sqlite')
    const log = vi.fn()
    const record = createNewsDeepReviewRecorder({
      filePath: file, timeZone: 'Asia/Shanghai', log, materialsOf: () => materialsOf(true)
    })
    record({ run: { id: 'mi-ar-1' }, summary: SUMMARY, itemId: 'item-1', title: '资金法案投票' })

    expect(createNewsDeepReviewStore(file).listPending()).toHaveLength(0)
    expect(log).not.toHaveBeenCalled()
  })

  it('开关打开：照旧写一行——恢复的路没被删', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deep-review-'))
    dirs.push(dir)
    const file = join(dir, 'news-deep-review.sqlite')
    const log = vi.fn()
    const record = createNewsDeepReviewRecorder({
      filePath: file, timeZone: 'Asia/Shanghai', log, materialsOf: () => materialsOf(true), transferEnabled: true
    })
    record({ run: { id: 'mi-ar-1' }, summary: SUMMARY, itemId: 'item-1', title: '资金法案投票' })

    expect(createNewsDeepReviewStore(file).listPending()).toHaveLength(1)
    expect(log).toHaveBeenCalledWith('info', 'News deep review transfer', expect.objectContaining({
      marker: 'mi.news-deep-review', state: 'transferred'
    }))
  })
})
