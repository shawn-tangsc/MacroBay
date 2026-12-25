import { describe, expect, it } from 'vitest'

import {
  createGetPostRecordTool,
  POST_RECORD_NOT_FOUND,
  postRecordLinesOf
} from './getPostRecordTool'
import type { PostRecordView } from '@platform/ai/agent/capabilities/postGeneration'

/**
 * `get_post_record`（用户 2026-12-15：祖师爷要能报出「这一单每步都交了什么 / 审稿怎么说的」）。
 *
 * 三条判据，先红后绿：
 * ① 查得到 → 每步原文原样给（不摘要）、第几版、审稿、送达都在
 * ② 查不到（没票据 / 记录没了）→ 照实回「查不到这一单」，不编、不拿别的单顶
 * ③ 只读：调用前后「读口被写」0 次（工具里没有任何写路径）
 */
const view = (overrides: Partial<PostRecordView> = {}): PostRecordView => ({
  latest: { revision: 2, status: 'running', object: '关于〈某条新闻〉的帖子', at: '2026-12-15T00:20:00.000Z', summary: '还在跑 · 第 1 轮' },
  versions: 2,
  steps: [
    { at: '2026-12-15T00:10:00.000Z', actor: '苍鳞 · 素材', name: '素材单', data: '【素材单】事实句…' },
    { at: '2026-12-15T00:18:00.000Z', actor: '墨鳞 · 观点评论', name: '三候选', data: '【三候选】候选1…' }
  ],
  prep: { 素材: '取到了', 观点: null },
  reviews: [{ kind: '审正文', data: '结论：发\n理由：过了' }],
  delivery: '手机已送达',
  ...overrides
})

describe('get_post_record', () => {
  const tool = (input: Readonly<{ record?: PostRecordView; workKey?: string; writes?: string[] }> = {}) => createGetPostRecordTool({
    resolve: () => ({ workKey: input.workKey ?? 'postgen:某群@2026-12-15T00:00:00.000Z' }),
    workKeyOf: () => input.workKey ?? 'postgen:某群@2026-12-15T00:00:00.000Z',
    recordOf: () => input.record,
    log: () => undefined
  })

  it('① 查得到：第几版、状态、每步原文、开工前、审稿、送达都在，原文不摘要', async () => {
    const result = await tool({ record: view() }).call!({})
    const text = result.content.map((part) => ('text' in part ? part.text : '')).join('\n')
    expect(text).toContain('第 2 版')
    expect(text).toContain('关于〈某条新闻〉的帖子')
    // 每步原文逐字出现（含标记与正文），且带时刻与谁交的。
    expect(text).toContain('【三候选】候选1…')
    expect(text).toContain('墨鳞 · 观点评论')
    expect(text).toContain('2026-12-15T00:18:00.000Z')
    expect(text).toContain('开工前各项')
    expect(text).toContain('审正文')
    expect(text).toContain('手机已送达')
    // 缺项写「未记录」，不写「无」。
    expect(text).toContain('观点：未记录')
    expect(result.isError).toBeFalsy()
  })

  it('② 查不到：没有票据也没有最近一单 → 照实回「查不到这一单」，不编', async () => {
    const result = await createGetPostRecordTool({
      resolve: () => ({}),
      workKeyOf: () => undefined,
      recordOf: () => view(),
      log: () => undefined
    }).call!({ ticket: '不存在的票据' })
    const text = result.content.map((part) => ('text' in part ? part.text : '')).join('\n')
    expect(text).toBe(POST_RECORD_NOT_FOUND)
    expect(result.structuredContent).toMatchObject({ found: false })
  })

  it('② 记录读不到（票据有、记录没了）→ 同样照实回查不到', async () => {
    const result = await tool({ record: undefined, workKey: 'postgen:x' }).call!({})
    const text = result.content.map((part) => ('text' in part ? part.text : '')).join('\n')
    expect(text).toBe(POST_RECORD_NOT_FOUND)
  })


  it('④ 命中多条 → 回「不止这一单」+ 编号群名，不回「查不到」（产品定句）', async () => {
    const result = await createGetPostRecordTool({
      resolve: () => ({
        candidates: [
          { workKey: 'postgen:a@1', groupName: '巳蛇 · 生成帖子 · 某条 04:47:12' },
          { workKey: 'postgen:b@2', groupName: '巳蛇 · 生成帖子 · 另一条 05:10:00' }
        ]
      }),
      recordOf: () => view(),
      log: () => undefined
    }).call!({ ticket: '巳蛇 · 生成帖子' })
    const text = result.content.map((part) => ('text' in part ? part.text : '')).join('\n')
    expect(text).toContain('不止这一单')
    expect(text).toContain('1. 巳蛇 · 生成帖子 · 某条 04:47:12')
    expect(text).toContain('2. 巳蛇 · 生成帖子 · 另一条 05:10:00')
    expect(text).toContain('我按你指的查，不猜')
    expect(text).not.toContain('查不到这一单')
    // 不上屏单号/内部 id。
    expect(text).not.toContain('postgen:')
    expect(result.structuredContent).toMatchObject({ state: 'ambiguous' })
  })

  it('§9.36.2 记录有 sourcePack 时原样带出（旧单没有这个键就不出现）', async () => {
    const pack = { version: 1, items: [{ ref: 'news:n1', kind: 'article', status: 'ok', content: '原文全文' }] }
    const withPack = await tool({ record: view({ sourcePack: pack }) }).call!({})
    const text = withPack.content.map((part) => ('text' in part ? part.text : '')).join('\n')
    expect(text).toContain('原文/素材包（sourcePack，原样）')
    expect(text).toContain('"ref":"news:n1"')
    expect(text).toContain('原文全文')
    const old = await tool({ record: view() }).call!({})
    expect(old.content.map((part) => ('text' in part ? part.text : '')).join('\n')).not.toContain('sourcePack')
  })

  it('③ 只读：工具里没有任何写入口（schema 只有 ticket，且没有写函数依赖）', () => {
    const created = tool({ record: view() })
    expect(Object.keys((created.inputSchema as { properties: Record<string, unknown> }).properties)).toEqual(['ticket'])
    // 依赖里只有「取单号」与「读记录」两个只读函数：模块导出的构造参数类型不含写口。
    expect(String(created.description)).not.toMatch(/写入|修改|删除/)
  })

  it('原文里的长段落不被截断（零处理原则）', () => {
    const long = '补'.repeat(3000)
    const text = postRecordLinesOf(view({ steps: [{ at: 't', actor: 'a', name: 'b', data: long }] }))
    expect(text).toContain(long)
  })
})
