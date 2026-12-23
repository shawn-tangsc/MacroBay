import { describe, expect, it } from 'vitest'

import { readDragonWorkbenchWorkLog } from './dragonWorkbenchWorkLog'

describe('辰龙工作台工作记录读口', () => {
  it('读取 agentHall 列表并按时间倒序，标题走 copy 回落 summary', async () => {
    const result = await readDragonWorkbenchWorkLog('zh-CN', {
      list: async () => ({
        state: 'available',
        page: {
          items: [
            { workKey: 'w1', seq: 1, occurredAt: '2026-12-24T01:00:00.000Z', status: 'succeeded', titleKey: 'k1', titleParams: { object: 'x' } },
            { workKey: 'w2', seq: 2, occurredAt: '2026-12-24T02:00:00.000Z', status: 'running', summary: '回测中' }
          ]
        }
      }),
      copy: async () => ({ state: 'available', texts: ['很长的标题'] })
    })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.rows.map((row) => row.key)).toEqual(['w2:2', 'w1:1'])
    expect(result.rows[0]?.title).toBe('回测中')
    expect(result.rows[1]?.title).toBe('很长的标题')
  })

  it('空列表是空态，list 不可用是读不到', async () => {
    const empty = await readDragonWorkbenchWorkLog('zh-CN', { list: async () => ({ state: 'available', page: { items: [] } }) })
    expect(empty).toEqual({ state: 'available', rows: [] })
    const bad = await readDragonWorkbenchWorkLog('zh-CN', { list: async () => ({ state: 'unavailable' }) })
    expect(bad).toEqual({ state: 'unavailable', reasonCode: 'worklog-unavailable' })
  })
})
