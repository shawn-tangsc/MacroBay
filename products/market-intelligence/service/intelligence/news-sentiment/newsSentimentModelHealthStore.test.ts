import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import {
  CREATE_MODEL_HEALTH_TABLE_SQL,
  NEWS_MODEL_UNAVAILABLE_ALERT_ROUNDS,
  createModelHealthStore,
  modelUnavailableView
} from './newsSentimentModelHealthStore'

function fresh() {
  const db = new DatabaseSync(':memory:')
  db.exec(CREATE_MODEL_HEALTH_TABLE_SQL)
  return createModelHealthStore(db)
}

/**
 * 2026-12-11：本地模型连不上，评分静默 9 小时。可见性需要两个事实——
 * 「连续几轮」与「从什么时候开始」，且必须跨进程可读（查询侧要读，不能在组件里再算）。
 */
describe('打分模型不可用的持久状态', () => {
  it('没有记录时读出 undefined——未知不等于健康', () => {
    expect(fresh().read()).toBeUndefined()
  })

  it('写入后读得出轮数与起点；恢复时写 0 并清掉起点', () => {
    const store = fresh()
    store.write({ consecutiveUnavailableRounds: 3, unavailableSince: '2026-12-10T21:05:00.000Z', now: '2026-12-11T06:00:00.000Z' })
    expect(store.read()).toEqual({ consecutiveUnavailableRounds: 3, unavailableSince: '2026-12-10T21:05:00.000Z' })
    store.write({ consecutiveUnavailableRounds: 0, now: '2026-12-11T06:10:00.000Z' })
    expect(store.read()).toEqual({ consecutiveUnavailableRounds: 0 })
  })

  it('视图只在连续达到 3 轮时才给：不到不算、没有记录也不算', () => {
    expect(modelUnavailableView(undefined)).toBeUndefined()
    expect(modelUnavailableView({ consecutiveUnavailableRounds: 2 })).toBeUndefined()
    expect(NEWS_MODEL_UNAVAILABLE_ALERT_ROUNDS).toBe(3)
    expect(modelUnavailableView({ consecutiveUnavailableRounds: 3, unavailableSince: '2026-12-10T21:05:00.000Z' }))
      .toEqual({ rounds: 3, since: '2026-12-10T21:05:00.000Z' })
    // 恢复后（0 轮）视图不给，卡片那句自然消失。
    expect(modelUnavailableView({ consecutiveUnavailableRounds: 0 })).toBeUndefined()
  })
})
