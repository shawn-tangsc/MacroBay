import { afterEach, describe, expect, it } from 'vitest'

import {
  CANDIDATE_TOOLS_NOT_WIRED,
  createPostCandidateTools,
  setPostCandidateToolPorts,
  type PostCandidateToolPorts
} from './postCandidateTools'
import { createDshMcpToolsProvider } from '../../composition/dshMcpToolsProvider'
import type { McpServerTool, McpToolCallResult } from '../../../../mcp/server'

const toolsOf = (): readonly McpServerTool[] => createPostCandidateTools()
const toolOf = (name: string): McpServerTool => {
  const tool = toolsOf().find((entry) => entry.name === name)
  if (tool === undefined) throw new Error(`missing tool ${name}`)
  return tool
}

const okPorts = (overrides: Partial<PostCandidateToolPorts> = {}): PostCandidateToolPorts => ({
  submit: () => ({ ok: true, candidateId: 'cand-1', status: 'pending_gate', idempotent: false }),
  get: () => ({ ok: true, candidate: { id: 'cand-1', status: 'pooled' } }),
  read: () => ({ ok: true, candidate: { id: 'cand-1', text: '原文' }, read: { text: 'available', image: { state: 'none' }, link: { state: 'none' } } }),
  decide: () => ({ ok: true, status: 'pooled' }),
  retry: () => ({ ok: true, status: 'pending_gate' }),
  ...overrides
})

afterEach(() => { setPostCandidateToolPorts(null) })

describe('候选池 MCP 工具外壳（S3）', () => {
  it('五把工具都在同一份清单里，schema 必填项符合契约', () => {
    const names = toolsOf().map((entry) => entry.name).sort()
    expect(names).toEqual([
      'decide_post_candidate',
      'get_post_candidate',
      'read_post_candidate',
      'retry_post_candidate',
      'submit_post_candidate'
    ])
    const requiredOf = (name: string): unknown => (toolOf(name).inputSchema as { required?: unknown }).required
    expect(requiredOf('submit_post_candidate')).toEqual(['pool', 'contentKind', 'text', 'submittedBy'])
    expect(requiredOf('get_post_candidate')).toEqual(['candidateId'])
    expect(requiredOf('read_post_candidate')).toEqual(['gateSessionId', 'candidateId'])
    expect(requiredOf('decide_post_candidate')).toEqual(['gateSessionId', 'candidateId', 'outcome'])
    expect(requiredOf('retry_post_candidate')).toEqual(['candidateId'])
  })

  it('submit schema：submittedBy 必填、submittedByLabel 可选；时间字段收 ISO 字符串或毫秒', () => {
    const schema = toolOf('submit_post_candidate').inputSchema as {
      properties?: Record<string, { type?: unknown }>
      required?: readonly string[]
    }
    expect(schema.required).toContain('submittedBy')
    expect(schema.required).not.toContain('submittedByLabel')
    expect(schema.properties?.submittedByLabel?.type).toBe('string')
    expect(schema.properties?.sourcePublishedAt?.type).toEqual(['string', 'number'])
    expect(schema.properties?.eventAt?.type).toEqual(['string', 'number'])
  })

  it('未接线时五把都如实回未接线（isError + 固定文案），不假装成功', async () => {
    for (const tool of toolsOf()) {
      const result = (await tool.call({})) as McpToolCallResult
      expect(result.isError).toBe(true)
      expect(result.content[0]).toMatchObject({ type: 'text', text: CANDIDATE_TOOLS_NOT_WIRED })
      expect(result.structuredContent).toMatchObject({ ok: false, reason: 'not-wired' })
    }
  })

  it('submit 成功回执只写「已提交，待巳蛇初读」+ 候选 id，不写已入池/已入库；幂等重复标明同一候选', async () => {
    setPostCandidateToolPorts(okPorts())
    const first = (await toolOf('submit_post_candidate').call({
      pool: 'material', contentKind: 'text', text: '一条素材', submittedBy: '申猴'
    })) as McpToolCallResult
    expect(first.isError).toBeUndefined()
    const text = first.content.map((part) => (part.type === 'text' ? part.text : '')).join('')
    expect(text).toContain('已提交，待巳蛇初读')
    expect(text).toContain('cand-1')
    expect(text).not.toContain('已入池')
    expect(text).not.toContain('已入库')
    expect(first.structuredContent).toMatchObject({ ok: true, candidateId: 'cand-1', status: 'pending_gate' })

    setPostCandidateToolPorts(okPorts({
      submit: () => ({ ok: true, candidateId: 'cand-1', status: 'pending_gate', idempotent: true })
    }))
    const again = (await toolOf('submit_post_candidate').call({
      pool: 'material', contentKind: 'text', text: '一条素材', submittedBy: '申猴', idempotencyKey: 'k-1'
    })) as McpToolCallResult
    const againText = again.content.map((part) => (part.type === 'text' ? part.text : '')).join('')
    expect(againText).toContain('cand-1')
    expect(againText).toContain('同一候选')
  })

  it('业务形状失败按 we-media 的 detail 原文回 isError；不在这里重编理由', async () => {
    setPostCandidateToolPorts(okPorts({
      submit: () => ({ ok: false, reason: 'invalid-shape', detail: 'imageUrl 必须是 http(s) 地址' })
    }))
    const result = (await toolOf('submit_post_candidate').call({
      pool: 'material', contentKind: 'image', text: '', imageUrl: 'ftp://x', submittedBy: '申猴'
    })) as McpToolCallResult
    expect(result.isError).toBe(true)
    expect(result.content[0]).toMatchObject({ type: 'text', text: 'imageUrl 必须是 http(s) 地址' })
    expect(result.structuredContent).toMatchObject({ ok: false, reason: 'invalid-shape' })
  })

  it('get/read/decide/retry 把入参原样转给 we-media handler', async () => {
    const seen: Array<{ tool: string; input: unknown }> = []
    const record = (tool: string) => (input: unknown) => { seen.push({ tool, input }); return { ok: true } }
    setPostCandidateToolPorts(okPorts({
      get: record('get'),
      read: record('read'),
      decide: record('decide'),
      retry: record('retry')
    }))
    const getInput = { candidateId: 'cand-9' }
    const readInput = { gateSessionId: 'sess-1', candidateId: 'cand-9' }
    const decideInput = {
      gateSessionId: 'sess-1', candidateId: 'cand-9', outcome: 'accept',
      canWrite: 'writable', validityKind: 'duration', validityHours: 24, reason: '可写，24 小时内有效'
    }
    const retryInput = { candidateId: 'cand-9', reason: '重试' }
    await toolOf('get_post_candidate').call(getInput)
    await toolOf('read_post_candidate').call(readInput)
    await toolOf('decide_post_candidate').call(decideInput)
    await toolOf('retry_post_candidate').call(retryInput)
    expect(seen).toEqual([
      { tool: 'get', input: getInput },
      { tool: 'read', input: readInput },
      { tool: 'decide', input: decideInput },
      { tool: 'retry', input: retryInput }
    ])
  })

  it('gateSessionId 为主；旧名 sessionId 在兼容期补成 gateSessionId 再转交', async () => {
    const seen: unknown[] = []
    const record = (input: unknown) => { seen.push(input); return { ok: true } }
    setPostCandidateToolPorts(okPorts({ read: record, decide: record }))
    // 旧名：转交时同时带上 gateSessionId（handler 两种都认）。
    await toolOf('read_post_candidate').call({ sessionId: 'sess-old', candidateId: 'cand-1' })
    await toolOf('decide_post_candidate').call({ sessionId: 'sess-old', candidateId: 'cand-1', outcome: 'failed', reason: '读不到' })
    expect(seen[0]).toMatchObject({ gateSessionId: 'sess-old', candidateId: 'cand-1' })
    expect(seen[1]).toMatchObject({ gateSessionId: 'sess-old', outcome: 'failed' })
    // 主名优先：两个都带时以 gateSessionId 为准，不被旧名覆盖。
    await toolOf('read_post_candidate').call({ gateSessionId: 'sess-new', sessionId: 'sess-old', candidateId: 'cand-1' })
    expect(seen[2]).toMatchObject({ gateSessionId: 'sess-new' })
  })

  it('read 返回 MCP 形状（图片内容块）时原样透出，不拆成 JSON、不改写 image 块', async () => {
    const withImage: McpToolCallResult = {
      content: [
        { type: 'text', text: '这张图是候选内容。' },
        { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' }
      ],
      structuredContent: { ok: true, read: { image: { state: 'available' } } }
    }
    setPostCandidateToolPorts(okPorts({ read: () => withImage }))
    const result = (await toolOf('read_post_candidate').call({ sessionId: 'sess-1', candidateId: 'cand-1' })) as McpToolCallResult
    expect(result).toBe(withImage)
    expect(result.content).toHaveLength(2)
    expect(result.content[1]).toMatchObject({ type: 'image', mimeType: 'image/png' })
  })

  it('注册点：同一台 MCP 服务的工具清单里五把都在', async () => {
    let listed: (() => readonly McpServerTool[]) | undefined
    const provider = createDshMcpToolsProvider({
      log: () => undefined,
      line: () => undefined,
      startServer: async (server) => {
        listed = server.tools
        return { url: 'http://127.0.0.1:1', token: 't', port: 1 }
      },
      stopServer: async () => undefined
    })
    await provider.start()
    const names = (listed?.() ?? []).map((entry) => entry.name)
    for (const name of ['submit_post_candidate', 'get_post_candidate', 'read_post_candidate', 'decide_post_candidate', 'retry_post_candidate']) {
      expect(names).toContain(name)
    }
  })
})
