/**
 * 祖师爷的「写终态」接口（2026-12-12 用户定：光会说不行，得能改状态）。
 *
 * 一个 MCP 工具 `update_work_status({ workKey, status, summary, evidenceRef })`：
 * - status 只许终态三个：succeeded／failed／refused（不许改回 running）；
 * - 必须带证据（evidenceRef）：没有证据不许改（判据在工具里，不靠调用方自觉）；
 * - 幂等：同一 workKey 同一终态重复调用不新增行；
 * - 记录里写明「由祖师爷在巡检时改」，可追溯。
 *
 * 写入本身在产品侧（`mi_work_log` 的唯一写口），平台这里只做一个端口：
 * 产品在装配时注入 `closeWork`，工具只做校验与调用。
 */
export type UpdateWorkStatus = 'succeeded' | 'failed' | 'refused'

export type UpdateWorkStatusInput = Readonly<{
  workKey: string
  status: UpdateWorkStatus
  summary: string
  evidenceRef: string
}>

export type UpdateWorkStatusOutcome = 'written' | 'existing' | 'not-found' | 'not-terminal'

let port: ((input: UpdateWorkStatusInput) => UpdateWorkStatusOutcome) | null = null
let log: ((event: string, fields?: Record<string, unknown>) => void) | undefined

export function setUpdateWorkStatusPort(next: ((input: UpdateWorkStatusInput) => UpdateWorkStatusOutcome) | null): void {
  port = next
}

export function createUpdateWorkStatusTool(input?: { log?: (event: string, fields?: Record<string, unknown>) => void }): {
  name: 'update_work_status'
  description: string
  inputSchema: Record<string, unknown>
  readOnly: false
  call: (raw: unknown) => Promise<{ content: Array<{ type: 'text'; text: string }> }>
} {
  log = input?.log
  return {
    name: 'update_work_status',
    readOnly: false,
    description: '把一条「进行中」的工作改成终态（succeeded／failed／refused）。只写终态、不把终态改回 running；'
      + '同一 workKey 同一终态重复调用不新增行；必须带证据（evidenceRef：投递记录／群名／最后一次发言时刻）。'
      + '记录会写明「由祖师爷在巡检时改」。',
    inputSchema: {
      type: 'object',
      properties: {
        workKey: { type: 'string', description: '要收口的那条工作的 workKey（例如 askbot:post-…）' },
        status: { type: 'string', enum: ['succeeded', 'failed', 'refused'], description: '终态（不许 running）' },
        summary: { type: 'string', description: '殿上那一行写什么：已发出（时刻·频道）／没发出去：原因，稿在群里 <群名>' },
        evidenceRef: { type: 'string', description: '证据：投递记录／群名／最后一次发言时刻；没有证据不许改' }
      },
      required: ['workKey', 'status', 'summary', 'evidenceRef'],
      additionalProperties: false
    },
    async call(raw: unknown) {
      const fail = (code: string) => ({ content: [{ type: 'text' as const, text: JSON.stringify({ ok: false, code }) }] })
      if (raw === null || typeof raw !== 'object') return fail('invalid-input')
      const value = raw as Record<string, unknown>
      const workKey = typeof value.workKey === 'string' ? value.workKey.trim() : ''
      const status = typeof value.status === 'string' ? value.status.trim() : ''
      const summary = typeof value.summary === 'string' ? value.summary.trim() : ''
      const evidenceRef = typeof value.evidenceRef === 'string' ? value.evidenceRef.trim() : ''
      if (workKey === '') return fail('missing-work-key')
      if (status !== 'succeeded' && status !== 'failed' && status !== 'refused') return fail('not-terminal')
      if (summary === '') return fail('missing-summary')
      // 判据：没有证据不许改（用户 2026-12-12：改之前必须能说出凭什么）。
      if (evidenceRef === '') return fail('missing-evidence')
      if (port === null) return fail('not-configured')
      try {
        const outcome = port({ workKey, status, summary, evidenceRef })
        log?.('update-work-status', { workKey, status, outcome })
        if (outcome === 'not-found') return fail('work-not-found')
        if (outcome === 'not-terminal') return fail('not-terminal')
        return { content: [{ type: 'text' as const, text: JSON.stringify({ ok: true, result: outcome }) }] }
      } catch (error) {
        log?.('update-work-status-failed', { workKey, message: error instanceof Error ? error.message : String(error) })
        return fail('handler-error')
      }
    }
  }
}
