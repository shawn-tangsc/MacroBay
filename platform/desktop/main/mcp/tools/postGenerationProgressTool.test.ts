// @vitest-environment node
import { describe, beforeEach, expect, it } from 'vitest'

import type { McpServerTool } from '../../../../mcp/server'
import { resetPostDispatchDedupeForTest } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPostDispatchDedupe'
import type { PostGenerationProgress } from '@platform/ai/agent/frameworks/dsh/bypassEmbedPostGenerationRunner'
import { createBypassMcpToolsProvider } from '../../composition/bypassMcpToolsProvider'
import { createGeneratePostTool, forgetPostTicketsForTest } from './generatePostTool'
import { createPostGenerationProgressTool, PROGRESS_DONE, PROGRESS_NOT_FOUND, progressLineOf } from './postGenerationProgressTool'

/**
 * 进度口（2026-12-13 用户：祖师爷要能查「这单怎么样了」，只有真失败才回报）。
 *
 * 四条守卫：
 * ① 受理即拿到单号（不等到跑完）；
 * ② 只读：查进度不写、不改状态；
 * ③ 三种回执（还在跑 / 已失败 / 已成功），「还在跑」里不许出现失败词；
 * ④ 查不到就如实说查不到，不编。
 * ⑤ 命中多单（同一句「不止这一单」+ 编号群名，见 `postLookupAmbiguity`），与「查不到」分开。
 */
type ToolResult = Readonly<{ content: ReadonlyArray<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown> }>
const textOf = (result: unknown): string => (result as ToolResult).content[0]!.text

beforeEach(() => {
  forgetPostTicketsForTest()
  resetPostDispatchDedupeForTest()
})

const QUOTED = { text: '被引用正文\n素材 id：item-binance-square-news:398483682207362', title: '被引用标题', lookup: 'push-record' as const }

/** 受理一单：runner 在「建第一条记录之前」回调 onStart 交出单号。 */
async function acceptOne(): Promise<string> {
  const tool = createGeneratePostTool({
    runner: () => async (input) => {
      input?.onStart?.('postgen:巳蛇 · 生成帖子 · 某帖@2026-12-13T22:00:00.000Z')
      return { ok: true, detail: '通过', seconds: 20 }
    },
    readMaterial: () => QUOTED,
    deliverFailure: async () => 'delivered',
    rememberOrigin: () => undefined
  })
  const result = await tool.call!({})
  return String((result as ToolResult).structuredContent?.ticket ?? '')
}

const progressToolOf = (progress: PostGenerationProgress | undefined) => createPostGenerationProgressTool({
  progressOf: () => progress
})

describe('进度口：只读、三种回执、查不到如实说', () => {
  it('① 受理时就拿到单号（不等跑完），按票据能查到这一单', async () => {
    const ticket = await acceptOne()
    expect(ticket.startsWith('p-')).toBe(true)
    const tool = progressToolOf({ workKey: 'x', status: 'running', detail: '还在跑 · 第 1 轮 · 青鳞 · 快讯 正在写', settled: false })
    const result = await tool.call!({ ticket })
    expect(textOf(result)).toContain('还在跑')
    expect((result as ToolResult).structuredContent?.found).toBe(true)
  })

  it('② 只读：连查两次结果一致，工具没有写入口（不触碰记录）', async () => {
    const ticket = await acceptOne()
    const tool = progressToolOf({ workKey: 'x', status: 'running', detail: '还没结算：审稿打回，等改稿后再审', settled: false })
    const first = textOf(await tool.call!({ ticket }))
    const second = textOf(await tool.call!({ ticket }))
    expect(first).toBe(second)
    // 这一页里没有任何写口：记录只能由业务线写。
    const source = createPostGenerationProgressTool.toString()
    expect(source).not.toContain('appendWorkLog')
  })

  it('③ 三种回执：还在跑不说失败词；已失败带卡点；已成功不重复贴', () => {
    const running = progressLineOf({ workKey: 'x', status: 'running', detail: '还在跑 · 第 2 轮 · 青鳞 · 快讯 正在写', settled: false })
    expect(running).toContain('还在跑')
    for (const word of ['失败', '没出稿', '稍后再试']) expect(running).not.toContain(word)

    const failed = progressLineOf({ workKey: 'x', status: 'failed', detail: '还没结算：审稿打回（卡在 巳蛇 · 第 3 棒）', settled: true })
    expect(failed).toContain('失败了')
    expect(failed).toContain('卡在 巳蛇')

    expect(progressLineOf({ workKey: 'x', status: 'succeeded', detail: '已完成', settled: true })).toBe(PROGRESS_DONE)
  })

  it('④ 查不到这一单：如实说查不到，不编；没有票据时也按最近一单查', async () => {
    const missing = await progressToolOf(undefined).call!({ ticket: 'p-不存在' })
    expect(textOf(missing)).toBe(PROGRESS_NOT_FOUND)
    expect((missing as ToolResult).structuredContent?.found).toBe(false)

    // 没有任何票据、也没有最近一单 → 同样如实说查不到。
    const none = await progressToolOf(undefined).call!({})
    expect(textOf(none)).toBe(PROGRESS_NOT_FOUND)
  })

  it('⑤ 注册点：进度口与 generate_post 在同一台服务的工具清单里', async () => {
    let listed: (() => readonly McpServerTool[]) | undefined
    const provider = createBypassMcpToolsProvider({
      log: () => undefined,
      line: () => undefined,
      startServer: async (server) => { listed = server.tools; return { url: 'http://127.0.0.1:1', token: 't', port: 1 } },
      stopServer: async () => undefined
    })
    await provider.start()
    const names = (listed?.() ?? []).map((entry) => entry.name)
    expect(names).toContain('post_generation_progress')
    expect(names).toContain('generate_post')
  })

  /**
   * ⑥「命中了，但不止一单」（2026-12-15 用户：把多单命中的修补加回来）。
   *
   * 与 `get_post_record`、`revise_post` 同一份答话（`postLookupAmbiguity`）：编号列群名、
   * 末句让读者指认、**不许**说成「查不到这一单」（那是「确实没有」，这里是「不止一单」）。
   */
  it('⑥ 命中多条 → 回「不止这一单」+ 编号群名，不说查不到、不上屏单号', async () => {
    const tool = createPostGenerationProgressTool({
      resolve: () => ({
        candidates: [
          { workKey: 'postgen:a@1', groupName: '巳蛇 · 生成帖子 · 某条 04:47:12' },
          { workKey: 'postgen:b@2', groupName: '巳蛇 · 生成帖子 · 另一条 05:10:00' }
        ]
      }),
      progressOf: () => undefined
    })
    const result = await tool.call!({ ticket: '巳蛇 · 生成帖子' })
    const text = textOf(result)
    expect(text).toContain('不止这一单')
    expect(text).toContain('1. 巳蛇 · 生成帖子 · 某条 04:47:12')
    expect(text).toContain('2. 巳蛇 · 生成帖子 · 另一条 05:10:00')
    expect(text).toContain('我按你指的查，不猜')
    expect(text).not.toContain('查不到这一单')
    expect(text).not.toContain('postgen:')
    expect((result as ToolResult).structuredContent).toMatchObject({ found: false, state: 'ambiguous' })
  })
})
