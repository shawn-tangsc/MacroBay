import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

/**
 * **标准表里不许出现「源身份」那一支的码**（用户 2026-12-07）。
 *
 * 零售销售、新屋销售这类指标，源给的是未季调写法（`.NONE.MOM`），而码表、分级表、月格名字位
 * 认的是标准码（`.SA.MOM`）。两支并存 = 同一场发布两个身份：其中一支既没分级也没名字，
 * 页面漏出来的就是一串裸码（用户截图里 `CA.UNEMPLOYMENT.NONE.RATE` 是同一类）。
 *
 * 判据只对**已经登记了标准码的那几个 US 指标**生效——`.NONE` 本身是合法测度（澳、加等国的
 * 标准码就是 `.NONE.*`），不能一刀切禁掉，否则会误伤整片国际市场。
 *
 * 本机没有真库时跳过；有库时必须为空，红了就说明写入路径又把源身份直接落进标准表。
 */
const PAIRS = [
  ['US.RETAIL_SALES.SA.MOM', 'US.RETAIL_SALES.NONE.MOM'],
  ['US.NEW_HOME_SALES.SA.MOM', 'US.NEW_HOME_SALES.NONE.MOM'],
  ['US.DURABLE_GOODS_ORDERS.SA.MOM', 'US.DURABLE_GOODS_ORDERS.NONE.MOM'],
  ['US.PERSONAL_INCOME.SA.MOM', 'US.PERSONAL_INCOME.NONE.MOM'],
  ['US.CONFERENCE_BOARD_CONFIDENCE.NONE.LEVEL', 'US.CONFERENCE_BOARD_CONSUMER_CONFIDENCE.NONE.LEVEL']
] as const

const databasePath = process.env.MACRO_CALENDAR_DB
  ?? `${process.env.HOME ?? ''}/Library/Application Support/MacroBay/products/market-intelligence/macro-calendar.sqlite`

describe.skipIf(!existsSync(databasePath))('标准表里不许有源身份那一支的码', () => {
  it('已经登记标准码的 US 指标，库里只剩标准码那一支', () => {
    const database = new DatabaseSync(databasePath, { readOnly: true })
    try {
      const violations = PAIRS.filter(([, nonStandard]) => (database.prepare(
        'select count(*) c from mi_calendar_events where metric_key = ?').get(nonStandard) as { c: number }).c > 0)
        .map(([standard, nonStandard]) => `${nonStandard}（应并到 ${standard}）`)
      expect(violations, `这些行还在用源身份当码：\n${violations.join('\n')}`).toEqual([])
    } finally {
      database.close()
    }
  })

  /**
   * **同一 (国家, 期次) 下不许同时存在两个身份**（用户 2026-12-07）。
   *
   * `first_scheduled_date` 不同只说明**源改过排期**，不是两次发布；两条并存会让读者看到
   * 「9 月耐用品订单」重复两次——比缺一条更糟。这道判据也是迁移脚本的闸门：
   * 目标码在同 (国家, 期次) 下已有行时，**不许自动换码**，要停下来由人决定。
   */
  it('同一场发布的两个身份不会同时落在库里', () => {
    const database = new DatabaseSync(databasePath, { readOnly: true })
    try {
      const duplicated: string[] = []
      for (const [standard, nonStandard] of PAIRS) {
        // 判据是「**两个身份都在**」：同一期次同一支码发过两次（修订）是合法的，不算重复。
        const rows = database.prepare(`select period_key from mi_calendar_events
          where metric_key in (?, ?) group by country_code, period_key
          having count(distinct metric_key) > 1`).all(standard, nonStandard) as { period_key: string }[]
        for (const row of rows) duplicated.push(`${row.period_key}（${standard} / ${nonStandard}）`)
      }
      expect(duplicated, `同一期次出现两个身份：\n${duplicated.join('\n')}`).toEqual([])
    } finally {
      database.close()
    }
  })

  it('标准码那一支确实有行：回填不是把行删掉换绿', () => {
    const database = new DatabaseSync(databasePath, { readOnly: true })
    try {
      for (const [standard] of PAIRS) {
        const count = (database.prepare(
          'select count(*) c from mi_calendar_events where metric_key = ?').get(standard) as { c: number }).c
        expect(count, `${standard} 一行都没有：回填只该换码，不该删行`).toBeGreaterThan(0)
      }
    } finally {
      database.close()
    }
  })
})