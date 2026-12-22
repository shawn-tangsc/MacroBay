import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { DatabaseSync } from 'node:sqlite'

import { createCapitalWorkRecordStore } from '../store/capitalWorkRecordStore'
import type { CapitalWorkRecord } from '../store/capitalWorkRecordStore'

/**
 * 反向哨兵：**动作段写数字也不许被丢**（用户 2026-12-09 的原则，AGENTS.md 已写入）。
 *
 * 「动作段出现数字 → 这一段按缺口发」（`plan-contains-number`）那条闸门早就不在了；这份用例是
 * 防止它**被加回来**：谁再把「按数字丢段」的判断写进仓库，下面第二条就会红。
 *
 * 台账这一侧只做一件事——把模型写的原文照存，不改、不删、不判失败。要纠正就回问模型一次，
 * 仍不达标就照发并在记录里加一条注；那是发布路径的事，不是台账的事。
 */
const ROOT = join(import.meta.dirname, '..', '..', '..')

function recordWith(action: string): CapitalWorkRecord {
  return {
    runId: 'run-sentinel',
    profile: 'capital',
    stablecoinDataDay: '2026-12-08',
    stablecoinTotalUsd: 279_000_000_000,
    stablecoinChange1dUsd: 400_000_000,
    stablecoinChange7dUsd: -1_200_000_000,
    stablecoinChange30dUsd: -8_000_000_000,
    stablecoinChange1dPercent: 0.14,
    stablecoinChange7dPercent: -0.43,
    stablecoinChange30dPercent: -2.79,
    stablecoinTodayTotalUsd: null,
    stablecoinCoveredDays: 31,
    etfTradingDay: '2026-12-05',
    etfBtcNetFlowUsd: -480_000_000,
    etfEthNetFlowUsd: -60_000_000,
    etfWindow3dUsd: -900_000_000,
    etfWindow5dUsd: null,
    etfWindow20dUsd: null,
    etfCoveredSessions: 2,
    etfRequiredSessions: 5,
    etfSourceId: 'cryptoetf-etf-flows',
    asOf: '2026-12-09T00:20:00.000Z',
    gaps: [],
    trigger: { ruleId: 'stablecoin-daily-arrival' },
    sections: { flow: '钱在进。', judgement: '中性偏空。', action },
    previousRunId: null,
    createdAt: '2026-12-09T00:20:05.000Z'
  }
}

describe('动作段写数字也要照发（不许用规则卡模型输出）', () => {
  it('「7 日累计」「4.8 亿」这样的动作段经真实存储往返后一字不差，既不丢也不改写', () => {
    const store = createCapitalWorkRecordStore(new DatabaseSync(':memory:'))
    // 这两句正是旧闸门会判红、整段丢弃的写法：一个带窗口词，一个带金额。
    const action = '先不动：等 7 日累计转正，或下一轮 ETF 净流出低于 4.8 亿再考虑分批。'
    store.append(recordWith(action))
    const saved = store.read('run-sentinel')!
    expect(saved.sections.action).toBe(action)
    // 段落数不因为出现数字而变化：三段都还在。
    expect(Object.keys(saved.sections).sort()).toEqual(['action', 'flow', 'judgement'])
  })

  it('仓库里不许再出现「按数字丢段」这类闸门的标记（加回来就红）', () => {
    const markers = ['plan-contains-number', 'action-contains-number', 'dropSectionOnDigits']
    const offenders: string[] = []
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
        const path = join(dir, entry.name)
        if (entry.isDirectory()) { walk(path); continue }
        if (!/\.(ts|tsx|mts)$/.test(entry.name)) continue
        const text = readFileSync(path, 'utf8')
        for (const marker of markers) if (text.includes(marker)) offenders.push(`${path} :: ${marker}`)
      }
    }
    walk(join(ROOT, 'products'))
    // 本文件自己会提到这些标记（就是上面那个数组），排除它。
    const others = offenders.filter((entry) => !entry.includes('capitalWorkContentNoGate.test.ts'))
    expect(others).toEqual([])
  })
})
