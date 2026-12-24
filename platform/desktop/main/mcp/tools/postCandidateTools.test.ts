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
  context: () => ({ ok: true, mode: 'pick', sections: {} }),
  decide: () => ({ ok: true, status: 'pooled' }),
  retry: () => ({ ok: true, status: 'pending_gate' }),
  ...overrides
})

afterEach(() => { setPostCandidateToolPorts(null) })

describe('候选池 MCP 工具外壳（S3）', () => {
  it('八把工具（S3 五把 + S4 list/pick + 同题上下文）都在同一份清单里，schema 必填项符合契约', () => {
    const names = toolsOf().map((entry) => entry.name).sort()
    expect(names).toEqual([
      'decide_post_candidate',
      'get_post_candidate',
      'list_post_candidate_context',
      'list_post_candidates',
      'pick_post_candidates',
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
    expect(requiredOf('list_post_candidates')).toEqual(['pickPass'])
    expect(requiredOf('pick_post_candidates')).toEqual(['pickPass'])
  })

  it('retry schema 接受可选的 submittedBy/submittedByLabel（不传仍按 system 记）', () => {
    const schema = toolOf('retry_post_candidate').inputSchema as {
      properties?: Record<string, unknown>
      required?: readonly string[]
    }
    expect(schema.properties).toHaveProperty('submittedBy')
    expect(schema.properties).toHaveProperty('submittedByLabel')
    expect(schema.required).toEqual(['candidateId'])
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

  it('未接线时八把都如实回未接线（isError + 固定文案），不假装成功', async () => {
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

  it('幂等/去重命中按原候选实际状态回执，不把非待初读说成待初读', async () => {
    const labels: ReadonlyArray<readonly [string, string]> = [
      ['pending_gate', '待巳蛇初读'],
      ['pooled', '已入池'],
      ['picked', '已选进订单'],
      ['used', '已用'],
      ['rejected', '初读不写'],
      ['expired', '已过期'],
      ['discarded', '已作废'],
      ['gate_failed', '判定未成']
    ]
    for (const [status, label] of labels) {
      setPostCandidateToolPorts(okPorts({
        submit: () => ({ ok: true, candidateId: 'cand-1', status, idempotent: true })
      }))
      const result = (await toolOf('submit_post_candidate').call({
        pool: 'material', contentKind: 'text', text: '一条素材', submittedBy: '申猴', idempotencyKey: 'k-1'
      })) as McpToolCallResult
      const text = result.content.map((part) => (part.type === 'text' ? part.text : '')).join('')
      expect(text).toContain('重复提交，返回同一候选')
      expect(text).toContain(`当前状态：${label}`)
      expect(text).toContain('cand-1')
      if (status !== 'pending_gate') expect(text).not.toContain('待巳蛇初读')
    }
    setPostCandidateToolPorts(okPorts({
      submit: () => ({ ok: true, candidateId: 'cand-1', status: 'pending_gate', idempotent: true, dedupeKind: 'url' })
    }))
    const dedupe = (await toolOf('submit_post_candidate').call({
      pool: 'material', contentKind: 'text', text: '一条素材', submittedBy: '申猴'
    })) as McpToolCallResult
    expect(dedupe.content[0]).toMatchObject({ type: 'text', text: '重复提交，返回同一候选（当前状态：待巳蛇初读）。候选 id：cand-1' })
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

  it('list/pick 入参原样转交；pickPass 缺失或不可挑由 we-media 返回具名失败并透出', async () => {
    const seen: Array<{ tool: string; input: unknown }> = []
    setPostCandidateToolPorts(okPorts({
      list: (input) => { seen.push({ tool: 'list', input }); return { ok: true, items: [], counts: { writable: 0, total: 0 } } },
      pick: (input) => {
        seen.push({ tool: 'pick', input })
        return { ok: false, reason: 'pass-used' }
      }
    }))
    const listInput = { pickPass: 'pass-1' }
    const pickInput = { pickPass: 'pass-1', primaryMaterialId: 'm-1', supplementaryMaterialIds: ['m-2'], primaryViewId: 'v-1', readerMessage: '想写短一点' }
    const listed = (await toolOf('list_post_candidates').call(listInput)) as McpToolCallResult
    expect(listed.isError).toBeUndefined()
    const picked = (await toolOf('pick_post_candidates').call(pickInput)) as McpToolCallResult
    expect(picked.isError).toBe(true)
    expect(picked.structuredContent).toMatchObject({ ok: false, reason: 'pass-used' })
    expect(seen).toEqual([
      { tool: 'list', input: listInput },
      { tool: 'pick', input: pickInput }
    ])
  })

  it('list_post_candidate_context 入参透传 context；decide 透传 duplicateOf/supersedesId；schema 含新字段', async () => {
    const seen: Array<{ tool: string; input: unknown }> = []
    const record = (tool: string) => (input: unknown) => { seen.push({ tool, input }); return { ok: true } }
    setPostCandidateToolPorts(okPorts({ context: record('context'), decide: record('decide') }))
    const contextInput = { gateSessionId: 'sess-1', candidateId: 'cand-1', section: 'pool', cursor: 'c1', limit: 20 }
    const pickContextInput = { pickPass: 'pass-1' }
    await toolOf('list_post_candidate_context').call(contextInput)
    await toolOf('list_post_candidate_context').call(pickContextInput)
    const rejectDup = {
      gateSessionId: 'sess-1', candidateId: 'cand-1', outcome: 'reject', canWrite: 'unwritable',
      validityKind: 'none', reason: '同题重复', duplicateOf: 'cand-orig'
    }
    const acceptSup = {
      gateSessionId: 'sess-1', candidateId: 'cand-2', outcome: 'accept', canWrite: 'writable',
      validityKind: 'none', reason: '新进展', supersedesId: 'cand-old'
    }
    await toolOf('decide_post_candidate').call(rejectDup)
    await toolOf('decide_post_candidate').call(acceptSup)
    expect(seen).toEqual([
      { tool: 'context', input: contextInput },
      { tool: 'context', input: pickContextInput },
      { tool: 'decide', input: rejectDup },
      { tool: 'decide', input: acceptSup }
    ])
    const schema = toolOf('decide_post_candidate').inputSchema as { properties?: Record<string, unknown>; required?: readonly string[] }
    expect(schema.properties).toHaveProperty('duplicateOf')
    expect(schema.properties).toHaveProperty('supersedesId')
    expect(schema.required).not.toContain('duplicateOf')
    expect(schema.required).not.toContain('supersedesId')
    const contextSchema = toolOf('list_post_candidate_context').inputSchema as { properties?: Record<string, unknown>; required?: unknown }
    expect(contextSchema.properties).toHaveProperty('gateSessionId')
    expect(contextSchema.properties).toHaveProperty('pickPass')
    expect(contextSchema.properties).toHaveProperty('section')
    expect(contextSchema.properties).toHaveProperty('cursor')
    expect(contextSchema.properties).toHaveProperty('limit')
    expect(String(toolOf('list_post_candidate_context').description)).toContain('nextCursor')
    expect(String(toolOf('list_post_candidate_context').description)).toContain('翻页')
    expect(String(toolOf('decide_post_candidate').description)).toContain('同一池')
    expect(String(toolOf('decide_post_candidate').description)).toContain('不能作指针')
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
    for (const name of [
      'submit_post_candidate', 'get_post_candidate', 'read_post_candidate', 'list_post_candidate_context', 'decide_post_candidate', 'retry_post_candidate',
      'list_post_candidates', 'pick_post_candidates'
    ]) {
      expect(names).toContain(name)
    }
  })
})
