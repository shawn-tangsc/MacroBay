/**
 * 第 7 个端口（§11.1.2 ⑦）的产品实现：主进程文案端口用产品文案表（纯查表，不拖 React/壳上下文），
 * 装配期在 ensureProductAgentHallPorts 注册一次；解不出回 null（不印键名）。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { currentAgentHallCopyPort, resetAgentHallCopyPortForTests, resolveAgentHallCopy } from '@platform/agent-hall/contracts/copy'
import { resetAgentHallReadPortsForTests } from '@platform/agent-hall/contracts/readPorts'
import { resetAgentRosterForTests } from '@platform/agent-hall/contracts/rosterRegistry'
import { resetHallRecordVerdictPortForTests } from '@platform/agent-hall/contracts/verdict'

import { resolveProductTextKey } from '../../../desktop/shared/i18n/productTextTable'
import { ensureProductAgentHallPorts } from '../../../catalogs/agentHallPorts'

const store = {
  list: () => ({ items: [], nextAfterSeq: null, nextBeforeSeq: null, oldestSeq: null, hasMore: false, cursorExpired: false }),
  detail: () => ({ workKey: 'w', items: [], bodyState: 'ok' as const }),
  statusSummary: () => [],
  completeness: () => ({ cutoff: 'x', historical: 0, byActor: [] })
}

beforeEach(() => {
  resetAgentRosterForTests()
  resetAgentHallReadPortsForTests()
  resetHallRecordVerdictPortForTests()
  resetAgentHallCopyPortForTests()
})

afterEach(() => {
  resetAgentHallCopyPortForTests()
})

describe('产品文案端口实现', () => {
  it('装配期注册一次；按语言与参数返回产品文案；解不出回 null（不印键名）', () => {
    ensureProductAgentHallPorts(store)
    expect(currentAgentHallCopyPort()).toBeDefined()
    const key = 'pages.intelligence.portal.dashboard.workLog.title.rat.ruleTrigger'
    expect(resolveAgentHallCopy('zh-CN', [{ key, params: { object: 'BTC' } }])).toEqual([
      resolveProductTextKey('zh-CN', key, { object: 'BTC' })
    ])
    expect(resolveAgentHallCopy('zh-CN', [{ key, params: { object: 'BTC' } }])[0]).toContain('BTC')
    expect(resolveAgentHallCopy('en-US', [{ key, params: { object: 'BTC' } }])[0]).toContain('BTC')
    const tigerKey = 'pages.intelligence.portal.dashboard.workLog.title.tiger.aiAction'
    expect(resolveAgentHallCopy('zh-CN', [{ key: tigerKey }])).toEqual(['寅虎 · 情绪交易所 · 情绪判断'])
    expect(resolveAgentHallCopy('en-US', [{ key: tigerKey }])).toEqual(['Tiger · Fear & greed · sentiment check'])
    expect(resolveAgentHallCopy('zh-CN', [{ key: 'no.such.key' }])).toEqual([null])
  })

  it('重复装配不再注册第二份（一次注册不抛、后者不覆盖）', () => {
    ensureProductAgentHallPorts(store)
    const first = currentAgentHallCopyPort()
    expect(() => ensureProductAgentHallPorts(store)).not.toThrow()
    expect(currentAgentHallCopyPort()).toBe(first)
  })
})
