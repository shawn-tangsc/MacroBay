import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { workLogText } from '@platform/i18n/workLogText'
import { createWorkLogStore } from '@platform/agent-hall'
import { createWorkLogWritePoints } from '@platform/agent-hall'

/**
 * 殿上「丑牛那一行」的标题键归属（Chief 2026-12-11）。
 *
 * 背景：丑牛一只承担三种行——播报（W5）、上网取证（W7）、解读出稿（W8）。三种原来共用一个
 * `aiAction` 键，殿上只能读出「日历播报 · 动作」，读不出这一行播的是哪一场。
 *
 * 两条判据，都能反向变红：
 * 1. **播报那一行**必须落到带槽位的 `calendarBroadcast` 模板，对象进 `title_params_json`；
 * 2. **解读那一行仍走 `aiAction`**——它借了播报的键，殿上就会把它标成「日历播报」。
 */

const T0 = '2026-12-11T01:00:00.000Z'
const OX = 'pages.intelligence.portal.dashboard.workLog.title.ox'

function workLogRows(database: DatabaseSync): Array<Record<string, unknown>> {
  return database.prepare('select * from agent_hall_work_log order by revision').all() as Array<Record<string, unknown>>
}

/** 标题模板 → 读者看到的那句话（渲染侧同一件事：模板 + 参数，测试里只做替换，不另拼句子）。 */
function renderTitle(language: 'zh-CN' | 'en-US', template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name] ?? ''))
}

describe('播报那一行的标题键', () => {
  it('W5 落库的行用 calendarBroadcast 键，对象进 title_params_json，读者看到的是那一场', () => {
    const database = new DatabaseSync(':memory:')
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })

    expect(points.broadcastSaved({
      batchId: 'batch-11',
      occurredAt: T0,
      titleParams: { object: '美国11月CPI', period: '2026-11 期', releasedOn: '12-10 发布' }
    })).toBe(true)

    const row = workLogRows(database)[0]!
    expect(row.title_key).toBe(`${OX}.calendarBroadcast`)
    const params = JSON.parse(String(row.title_params_json)) as Record<string, string | number>
    expect(params.object).toBe('美国11月CPI')

    expect(renderTitle('zh-CN', workLogText['zh-CN'].title.ox.calendarBroadcast, params))
      .toBe('丑牛 · 日历播报 · 美国11月CPI')
    // 英文模板同一套槽位（值来自这一批自己的事实，这里不换语种）。
    expect(renderTitle('en-US', workLogText['en-US'].title.ox.calendarBroadcast, params))
      .toBe('Ox · Calendar broadcast · 美国11月CPI')
    database.close()
  })
})

describe('解读那一行的标题键', () => {
  /**
   * 2026-12-15 改口径：W8 有了**自己**的标题键（用户看到解读行头写着「日程播报」——
   * 借 aiAction 时，殿线即便改成读 titleKey 也只显示「事件监听」）。三条各用各的键，不许串。
   */
  it('W8 走 interpretation 自己的键（不是 aiAction、也不是播报的键）', () => {
    const database = new DatabaseSync(':memory:')
    const points = createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) })

    expect(points.interpretationRecorded({
      eventKey: 'US.CPI.NSA.YOY.RELEASE.2026-M11',
      dataKey: 'abc123',
      occurredAt: T0,
      // 带对象才走 `.interpretation`；没有对象时走无槽位的那份（不印 `{object}` 占位）。
      object: 'CPI 年率 · 2026-11 期'
    })).toBe(true)

    const row = workLogRows(database)[0]!
    expect(row.title_key).toBe(`${OX}.interpretation`)
    expect(row.title_key).not.toBe(`${OX}.aiAction`)
    expect(row.title_key).not.toBe(`${OX}.calendarBroadcast`)
    database.close()
  })
})
