import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it } from 'vitest'

import { createPublishBoardStore } from '../store/publishBoardStore'
import { createCandidateAutoIntake } from './candidateAutoIntake'
import { createCandidateToolPort, setCandidateToolPort } from './candidateToolPorts'

const NOW = 90_000_000_000

function seeded() {
  const database = new DatabaseSync(':memory:')
  const store = createPublishBoardStore(database, () => NOW)
  setCandidateToolPort(createCandidateToolPort(store))
  return { database, store }
}

const material = {
  itemId: 'item-1',
  title: '一条可用新闻',
  body: '正文原文',
  publishedAt: '2026-12-23T01:00:00.000Z',
  url: 'https://example.com/news/1',
  bodySource: 'article'
}

afterEach(() => { setCandidateToolPort(undefined) })

describe('S4 殿/首页「生成帖子」按钮自动投料端口', () => {
  it('取最新新闻素材构造候选素材（pool=material、sourceKind=news、sourceRef=itemId、user 提交方）写 pending_gate，返回候选 id', async () => {
    const { store } = seeded()
    const intake = createCandidateAutoIntake({ dataDir: '/tmp/never-read', readLatest: () => material })
    const result = await intake()
    expect(result).toMatchObject({ ok: true, seconds: 0 })
    expect(result.detail).toContain('待巳蛇初读')
    expect(result.candidateId).toBeDefined()
    const detail = store.candidateDetail(String(result.candidateId))!
    expect(detail).toMatchObject({
      status: 'pending_gate', pool: 'material', contentKind: 'text', title: '一条可用新闻',
      text: '正文原文', url: 'https://example.com/news/1', sourceKind: 'news', sourceRef: 'item-1',
      providerKind: 'user', providerLabel: '用户', sourceLabel: '一条可用新闻',
      sourcePublishedAt: Date.parse('2026-12-23T01:00:00.000Z')
    })
    expect(detail.decisions.map((entry) => entry.kind)).toEqual(['submit'])
  })

  it('无素材/提交失败/抛错如实回 ok:false 与原因句，不谎报成功', async () => {
    seeded()
    const noMaterial = createCandidateAutoIntake({ dataDir: '/tmp/never-read', readLatest: () => undefined })
    await expect(noMaterial()).resolves.toMatchObject({ ok: false, detail: '没有可投的新闻素材' })
    const notWired = createCandidateAutoIntake({
      dataDir: '/tmp/never-read', readLatest: () => material,
      submit: async () => ({ ok: false, reason: 'candidates-not-wired' })
    })
    await expect(notWired()).resolves.toMatchObject({ ok: false, detail: '候选提交暂时不可用 · 稍后再试' })
    const invalid = createCandidateAutoIntake({
      dataDir: '/tmp/never-read', readLatest: () => material,
      submit: async () => ({ ok: false, reason: 'invalid-shape', detail: 'bad' })
    })
    await expect(invalid()).resolves.toMatchObject({ ok: false, detail: '这次没提交成功 · 稍后再试' })
    const thrown = createCandidateAutoIntake({
      dataDir: '/tmp/never-read', readLatest: () => material,
      submit: async () => { throw new Error('down') }
    })
    await expect(thrown()).resolves.toMatchObject({ ok: false, detail: '候选提交暂时不可用 · 稍后再试' })
  })

  it('标签按界面语言取中英两套（英文界面不露中文）', async () => {
    const { store } = seeded()
    const intake = createCandidateAutoIntake({
      dataDir: '/tmp/never-read', readLatest: () => material,
      language: async () => 'en-US'
    })
    const result = await intake()
    expect(result.ok).toBe(true)
    const detail = store.candidateDetail(String(result.candidateId))!
    expect(detail).toMatchObject({ providerLabel: 'User', sourceLabel: '一条可用新闻' })
    // 标题为空才回落本地化的「新闻库 / News library」。
    const untitled = createCandidateAutoIntake({
      dataDir: '/tmp/never-read', readLatest: () => ({ ...material, title: '' }),
      language: async () => 'en-US'
    })
    const untitledResult = await untitled()
    expect(untitledResult.ok).toBe(true)
    expect(store.candidateDetail(String(untitledResult.candidateId))).toMatchObject({
      providerLabel: 'User', sourceLabel: 'News library'
    })
  })
})
