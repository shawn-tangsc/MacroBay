import { describe, expect, it } from 'vitest'

import { MARKET_INTELLIGENCE_NOTIFICATION_APPROVALS as approvals } from './notificationApprovals'

/**
 * **N40⑧：批准文件与产品签署表逐条比值，差异必须为 0。**
 *
 * 为什么需要它：覆盖率型守卫只回答「**有没有**」，不回答「**是不是那个**」。把某一条的
 * `center + channel` 抄成 `center + channel + desktop`，`missing` 与 `orphaned` 两个数照样是 0，
 * 读者却开始在桌面上收到本来只想在手机上看到的东西。这类错在所有「有没有漏」的检查前都是隐形的，
 * 只有逐行比值抓得住。
 *
 * 签署表来源（**不在代码里 import**，否则就是拿同一份数据跟自己比、恒真）：
 * - 契约 §4.1 那十行的档位，由情报模块产品经理签署（`SIGNED_BY` / `SIGNED_AT` 见批准文件）；
 * - 需求 §十四（舆情）、§十六（日历两段与其余情报事件）是这三处「看起来不合理」的依据：
 *   `briefing.ready` 桌面批、提示不批（2026-11-06 用户只说要桌面）；两条日历事件同组同档。
 *
 * 改这里的期望值 = 改产品决定：必须由签署人改并从批准文件一侧同步，两步一起走。
 */
const SIGNED_TABLE: Readonly<Record<string, Readonly<{
  levels: readonly string[]
  bypassQuietHours: boolean
  surfaceGroup?: string
}>>> = Object.freeze({
  'market-intelligence.briefing.failed': { levels: ['center', 'toast', 'desktop'], bypassQuietHours: false },
  // 桌面批、提示不批：2026-11-06 用户只说要桌面通知，提示是另一种打扰，不能顺手留下。
  'market-intelligence.briefing.ready': { levels: ['center', 'channel', 'desktop'], bypassQuietHours: false },
  'market-intelligence.signal.triggered': { levels: ['center', 'toast', 'channel'], bypassQuietHours: false },
  // 两条日历事件同一个组键、且档位必须一致：读者只勾一次，组内可用面取两条的交集。
  'market-intelligence.macro.event-landed': { levels: ['center', 'toast', 'channel'], bypassQuietHours: false, surfaceGroup: 'calendar-events' },
  'market-intelligence.calendar.event-upcoming': { levels: ['center', 'toast', 'channel'], bypassQuietHours: false, surfaceGroup: 'calendar-events' },
  /**
   * 刷新失败（2026-11-11 用户「失败了，要通知」，同日情报模块产品经理签署）：**只有中心 + 桌面**，
   * 没有手机（后台维护事件，读者当场做不了事；持续性失败由 `source.consecutive-failed` 负责），
   * 也不绕过免打扰（凌晨打断没有收益）。
   */
  'market-intelligence.calendar.refresh-failed': { levels: ['center', 'desktop'], bypassQuietHours: false },
  'market-intelligence.source.consecutive-failed': { levels: ['center', 'toast', 'desktop'], bypassQuietHours: false },
  'market-intelligence.source.stale': { levels: ['center', 'toast', 'desktop'], bypassQuietHours: false },
  // a318e5a（2026-11-16）签署并声明了这条，却没进这张表——HEAD 上它一直是红的，这里补上。
  'market-intelligence.source.symbol-not-supported': { levels: ['center', 'toast', 'desktop'], bypassQuietHours: false },
  'market-intelligence.timezone.invalid': { levels: ['center', 'toast', 'desktop'], bypassQuietHours: false },
  // 非低重要性舆情：**只桌面**（2026-11-18 用户定），且不穿免打扰。
  'market-intelligence.news.item-arrived': { levels: ['desktop'], bypassQuietHours: false },
  'market-intelligence.analysis.conclusion': { levels: ['center', 'channel'], bypassQuietHours: false },
  // 分析没跑成（2026-11-18 产品经理签署）：**只批中心**——不进桌面、不进手机、不穿免打扰。
  'market-intelligence.analysis.failed': { levels: ['center'], bypassQuietHours: false },
  // R42（2026-11-18 产品经理签署；同日 08:07 用户「我要桌面的」后重签）：资金面读数变了。
  // 批中心 + 弹框 + 桌面，**不进手机**、不穿免打扰；中心那条留着，读者错过弹框还能回看。
  'market-intelligence.capital-flow.etf-updated': { levels: ['popup', 'desktop'], bypassQuietHours: false },
  'market-intelligence.capital-flow.stablecoin-updated': { levels: ['popup', 'desktop'], bypassQuietHours: false },
  /**
   * 市场状态两条（2026-11-30 情报模块产品经理签署，随批准文件一起落）。
   *
   * 腿状态**只批中心**：它说的是「我们没读到这条腿」，不是市场出了事；读者在卡上就看得见那条线
   * 为什么暂时不判，手机档留给「出了份分析」和「要你动手」两类。换人批**中心 + 手机**：这是市场
   * 事实变了，与 `signal.triggered` 同类；判据已限死两种交叉、同拍同对一条、日限 12。
   * 两条都不批桌面、都不穿免打扰，也都不写 `surfaceGroup`。
   */
  'market-intelligence.market-state.leg-status': { levels: ['center'], bypassQuietHours: false },
  /**
   * 三条**由别的线先加进批准文件、未补签**的档位（2026-12-13 签署人补记）。
   *
   * 发现经过：签名哈希与这张表同时红，四行孤儿；逐笔核 diff 确认这三笔只加行、没动 `SIGNATURE`——
   * `af8902f67`（日历解读出稿）、`71ef1039c`（日历补值）、`22ed225d4`（群自测结论）。
   *
   * **值按批准文件现状补记，一个字未改**；这三条**均经用户同意**（用户本人 2026-12-13 在群里明确同意），
   * 签署人据此事后补记。若将来其中任何一条被用户撤回，另开一笔撤销（连批准文件与这张表一起改），不再补记。
   */
  'market-intelligence.calendar.interpretation': { levels: ['center', 'toast', 'channel'], bypassQuietHours: false, surfaceGroup: 'calendar-events' },
  'market-intelligence.calendar.value-filled': { levels: ['center', 'toast', 'channel'], bypassQuietHours: false, surfaceGroup: 'calendar-events' },
  'market-intelligence.group-self-test.result': { levels: ['center', 'channel'], bypassQuietHours: false },
  /**
   * 「生成帖子」新线（签署人 2026-12-13 签）：中心 + 手机，不批桌面与提示、不穿免打扰。
   *
   * 三条边界见批准文件里的同一条：生成完成即推送时刻（这条线只生成、不真发）；失败必推；
   * 拒稿是结论不是失败。标题带【测试】、正文首句写清「测试链路，未真正发布」。
   */
  'market-intelligence.post-generation.result': { levels: ['center', 'channel'], bypassQuietHours: false },
  /** 意图不明确的提问（签署人 2026-12-13 签）：中心 + 手机，不批桌面与提示、不穿免打扰。 */
  'market-intelligence.post-generation.clarification': { levels: ['center', 'channel'], bypassQuietHours: false },
  /**
   * 环境档变了（需求稿 183 / 技术方案 184；签署人 2026-12-13 签，**先声明后签的一笔**）。
   *
   * 批 `center` + `channel`：读者做日内交易，环境一变要当场知道（用户 2026-12-12「轻通知与重分析都推手机」）。
   * 不批桌面、不穿免打扰；声明侧不写 `dailyLimit`——噪声靠「两拍确认 + 同事件只报一次」压住，不靠每日上限。
   */
  'market-intelligence.market-state.regime-changed': { levels: ['center', 'channel'], bypassQuietHours: false }
})

type ApprovalLike = Readonly<Record<string, Readonly<{
  approvedDisruptionLevels: readonly string[]
  approvedBypassQuietHours: boolean
  surfaceGroup?: string
}>>>

/**
 * 逐行比值。**比较集合、不比较顺序**（档位的书写顺序不是语义；规范化另有 `approvalCanonical`），
 * 但重复项照样报——重复意味着这一行本身写坏了。
 * 返回空数组 = 差异 0。
 */
export function diffAgainstSignedTable(table: ApprovalLike): readonly string[] {
  const differences: string[] = []
  const signedIds = Object.keys(SIGNED_TABLE).sort()
  const actualIds = Object.keys(table).sort()
  for (const id of signedIds.filter((id) => !actualIds.includes(id))) differences.push(`missing:${id}`)
  for (const id of actualIds.filter((id) => !signedIds.includes(id))) differences.push(`orphaned:${id}`)

  for (const id of signedIds.filter((id) => actualIds.includes(id))) {
    const expected = SIGNED_TABLE[id]!
    const actual = table[id]!
    const levels = [...actual.approvedDisruptionLevels].sort()
    const expectedLevels = [...expected.levels].sort()
    if (new Set(levels).size !== levels.length) differences.push(`duplicate-level:${id}:${levels.join(',')}`)
    if (levels.join(',') !== expectedLevels.join(',')) {
      differences.push(`levels:${id}:signed=${expectedLevels.join(',')}:actual=${levels.join(',')}`)
    }
    if (actual.approvedBypassQuietHours !== expected.bypassQuietHours) {
      differences.push(`bypass-quiet-hours:${id}:${String(actual.approvedBypassQuietHours)}`)
    }
    if ((actual.surfaceGroup ?? undefined) !== expected.surfaceGroup) {
      differences.push(`surface-group:${id}:${actual.surfaceGroup ?? 'none'}`)
    }
  }
  return differences
}

describe('notification approvals match the signed table', () => {
  it('differs from the signed table nowhere — row by row, values not just counts', () => {
    expect(diffAgainstSignedTable(approvals)).toEqual([])
  })

  it('catches one extra level on a single row (the invisible-to-coverage failure)', () => {
    // 反向验证：`news.item-arrived` 多加一格 `center` —— 覆盖率仍会报 0 缺 0 多，只有逐行比值能抓到。
    const mutated: ApprovalLike = {
      ...approvals,
      'market-intelligence.news.item-arrived': {
        ...approvals['market-intelligence.news.item-arrived']!,
        approvedDisruptionLevels: ['center', 'desktop']
      }
    }
    expect(diffAgainstSignedTable(mutated)).toEqual([
      'levels:market-intelligence.news.item-arrived:signed=desktop:actual=center,desktop'
    ])
  })

  it('catches a missing row, an extra row, a changed group and a flipped quiet-hours flag', () => {
    const base: ApprovalLike = approvals
    const withoutOne = Object.fromEntries(Object.entries(base).filter(([id]) => id !== 'market-intelligence.source.stale'))
    expect(diffAgainstSignedTable(withoutOne)).toContain('missing:market-intelligence.source.stale')

    const extraRow: ApprovalLike = {
      ...base,
      'market-intelligence.not-signed': { approvedDisruptionLevels: ['center'], approvedBypassQuietHours: false }
    }
    expect(diffAgainstSignedTable(extraRow)).toContain('orphaned:market-intelligence.not-signed')

    const wrongGroup: ApprovalLike = {
      ...base,
      'market-intelligence.calendar.event-upcoming': {
        ...base['market-intelligence.calendar.event-upcoming']!,
        surfaceGroup: 'calendar'
      }
    }
    expect(diffAgainstSignedTable(wrongGroup)).toContain('surface-group:market-intelligence.calendar.event-upcoming:calendar')

    const bypassOn: ApprovalLike = {
      ...base,
      'market-intelligence.briefing.failed': {
        ...base['market-intelligence.briefing.failed']!,
        approvedBypassQuietHours: true
      }
    }
    expect(diffAgainstSignedTable(bypassOn)).toContain('bypass-quiet-hours:market-intelligence.briefing.failed:true')
  })
})
