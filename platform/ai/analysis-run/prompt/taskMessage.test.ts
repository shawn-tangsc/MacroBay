import { describe, expect, it } from 'vitest'

import { buildAnalysisTaskMessage } from './taskMessage'

describe('platform DSH task message shell', () => {
  it('renders the task header, injected contract body, and frozen evidence without a system message', () => {
    const messages = buildAnalysisTaskMessage({
      task: { role: 'role-a', slot: 'asia', asOf: '2026-01-01T00:00:00.000Z', dataCutoff: '2026-01-01T00:00:00.000Z', language: 'zh-CN', trigger: 'trigger-a' },
      bodyLines: ['## 你要交什么', '契约一句。', '', '第二段。'],
      evidence: { asOf: '2026-01-01T00:00:00.000Z', facts: [], evidenceRefs: [] }
    })
    expect(messages).toHaveLength(1)
    expect(messages[0]!.role).toBe('user')
    expect(String(messages[0]!.content)).toBe([
      '## 这次的任务',
      '- 角色：role-a（asia 开盘）',
      '- 触发：trigger-a',
      '- 数据截止（asOf）：2026-01-01T00:00:00.000Z　数据窗截止：2026-01-01T00:00:00.000Z',
      '- 正文语言：zh-CN',
      '',
      '## 你要交什么',
      '契约一句。',
      '',
      '第二段。',
      '',
      '## 本次运行的冻结证据',
      '{"asOf":"2026-01-01T00:00:00.000Z","facts":[],"evidenceRefs":[]}'
    ].join('\n'))
  })
})
