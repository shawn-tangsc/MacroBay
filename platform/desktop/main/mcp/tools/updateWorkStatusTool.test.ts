import { afterEach, describe, expect, it } from 'vitest'

import { createUpdateWorkStatusTool, setUpdateWorkStatusPort } from './updateWorkStatusTool'

const call = async (input: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const tool = createUpdateWorkStatusTool()
  const result = await tool.call(input) as { content: ReadonlyArray<{ text: string }> }
  return JSON.parse(result.content[0]!.text) as Record<string, unknown>
}

afterEach(() => setUpdateWorkStatusPort(null))

describe('update_work_status：祖师爷的写终态口（2026-12-12）', () => {
  it('有投递记录 → 改成 succeeded；摘要与证据写进记录', async () => {
    const seen: Array<Record<string, unknown>> = []
    setUpdateWorkStatusPort((input) => { seen.push({ ...input }); return 'written' })
    const result = await call({ workKey: 'askbot:post-a', status: 'succeeded', summary: '已发出（05:37·频道）', evidenceRef: 'delivery:post-a:sent' })
    expect(result).toEqual({ ok: true, result: 'written' })
    expect(seen[0]).toMatchObject({ workKey: 'askbot:post-a', status: 'succeeded' })
  })

  it('只有稿没投递 → failed，摘要写「稿在群里」', async () => {
    setUpdateWorkStatusPort(() => 'written')
    const result = await call({ workKey: 'askbot:post-b', status: 'failed', summary: '没发出去：没投递，稿在群里 发稿·x', evidenceRef: 'publish_post:post-b' })
    expect(result).toEqual({ ok: true, result: 'written' })
  })

  it('同一 workKey 同一终态重复调用 → existing（不新增行）', async () => {
    setUpdateWorkStatusPort(() => 'existing')
    const result = await call({ workKey: 'askbot:post-c', status: 'failed', summary: '没发出去', evidenceRef: 'x' })
    expect(result).toEqual({ ok: true, result: 'existing' })
  })

  it('想改成 running → 拒（只许终态）', async () => {
    const result = await call({ workKey: 'askbot:post-d', status: 'running', summary: 'x', evidenceRef: 'x' })
    expect(result).toEqual({ ok: false, code: 'not-terminal' })
  })

  it('没有证据 → 拒（凭据是判据，不靠自觉）', async () => {
    const result = await call({ workKey: 'askbot:post-e', status: 'succeeded', summary: '已发出', evidenceRef: '   ' })
    expect(result).toEqual({ ok: false, code: 'missing-evidence' })
  })
})
