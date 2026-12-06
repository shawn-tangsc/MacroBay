import { describe, expect, it } from 'vitest'

import { buildDshAnalysisTaskMessages } from './analysisDshTaskMessage'

/**
 * 发给生肖 bot 的消息：只有「任务 + 冻结核据 + 输出契约」，**没有产品侧人设**。
 * 用户 2026-12-06：酉鸡有自己的 skill，别拿「你是数字货币市场分析器」盖掉它。
 */
const messages = () => buildDshAnalysisTaskMessages({
  task: { role: 'scheduledOpen', slot: 'asia', asOf: '2026-12-06T00:00:00.000Z', language: 'zh-CN', trigger: '定时到点：亚洲盘开盘' },
  facts: [{ factRef: 'f1', metric: 'price-return-1h-pct', value: 0.4 }],
  evidenceRefs: [{ evidenceRefId: 'e1' }]
})

describe('DSH 任务消息', () => {
  it('carries the task, the frozen evidence and the output contract', () => {
    const [message] = messages()
    expect(message!.role).toBe('user')
    const text = message!.content
    expect(text).toContain('这次的任务')
    expect(text).toContain('scheduledOpen')
    expect(text).toContain('2026-12-06T00:00:00.000Z')
    expect(text).toContain('factRef')
    expect(text).toContain('f1')
    expect(text).toContain('结论')
    // 契约字段还在：少了它下游就没法校验。
    expect(text).toContain('summary')
    expect(text).toContain('directions')
  })

  it('carries the previous session readings, and says so when there are none', () => {
    const withPrevious = buildDshAnalysisTaskMessages({
      task: { role: 'scheduledOpen', slot: 'europe', asOf: '2026-12-06T08:00:00.000Z', language: 'zh-CN', trigger: '定时到点：欧洲盘开盘' },
      facts: [], evidenceRefs: [],
      previousSession: { triggerKey: 'schedule.asia.open', asOf: '2026-12-06T00:00:00.000Z', readings: [{ metric: 'price-return-24h', value: '-1.86', unit: 'percent', observedAt: '2026-12-06T00:00:00.000Z' }] }
    })
    expect(withPrevious[0]!.content).toContain('上一个盘口（schedule.asia.open')
    expect(withPrevious[0]!.content).toContain('price-return-24h')
    // 没有上一盘读数时，第一段只能写缺口——消息里必须明确这句话。
    const withoutPrevious = buildDshAnalysisTaskMessages({
      task: { role: 'scheduledOpen', slot: 'europe', asOf: '2026-12-06T08:00:00.000Z', language: 'zh-CN', trigger: '定时到点' },
      facts: [], evidenceRefs: []
    })
    expect(withoutPrevious[0]!.content).toContain('这次没有上一盘的读数')
  })

  it('forbids naming a session the evidence does not carry', () => {
    // 用户 16:5x：模型写「欧洲时段的短线买盘…」，可快照里没有任何场次字段——那是编的归因。
    const [message] = messages()
    expect(message!.content).toContain('不要给时段安名字')
    expect(message!.content).toContain('15 分钟 / 2 小时 / 24 小时 / 3 天')
  })

  it('never carries the product-side persona or the profile section', () => {
    const [message] = messages()
    const text = message!.content
    // 这两句是产品侧提示词的开头与导读标题：出现在 DSH 消息里就是把 bot 的人设盖掉了。
    expect(text).not.toContain('你是数字货币市场分析器')
    expect(text).not.toContain('本次导读')
    for (const role of messages()) expect(role.role).toBe('user')
  })

  it('passes the orchestration rules as task requirements, not as persona', () => {
    const [message] = buildDshAnalysisTaskMessages({
      task: { role: 'newsSentiment', asOf: '2026-12-06T00:00:00.000Z', language: 'zh-CN', trigger: '新闻触发' },
      facts: [], evidenceRefs: [],
      taskRules: ['**这条新闻的身份**：某来源 2026-12-05 报道《标题》']
    })
    expect(message!.content).toContain('这条新闻的身份')
    expect(message!.content).not.toContain('你是数字货币市场分析器')
  })
})
