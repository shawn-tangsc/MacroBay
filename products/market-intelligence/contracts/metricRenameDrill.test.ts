import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { MACRO_INDICATOR_CARD_KEYS } from '@capabilities/event-watch'

/**
 * 守卫 D｜换码演练的**静态那一半**（架构师规格 §3、Chief 2026-11-14 定的两段判据）。
 *
 * 判的不再是「三条路径都取到值」（那是 M2/M3/M5 各自的判据，重跑一遍没有信息量），而是：
 *
 * - **消费者 0**：盘口、政策路径、回填、卡片渲染、读数服务——改名后**一个字都不用动**。
 *   这一条查它们有没有把这 12 个码写死；写死一处，改名时就必须去改，判据就不成立了。
 * - **名称映射 0 处**：设置页那份 12 条 `metricKey → 文案键` 的清单已经去掉——显示名跟着分组行
 *   （`metricNameKey`）走，码本身从分组表派生。所以设置页现在也是「消费者」，不再按码写。
 *   「12 个码有名字」这件事由 `CoreIndicatorsSourcesView.test.tsx` 另有一条守卫钉住（中英两套）。
 *
 * 为什么不真改生产文件去「改名」：那需要在生产代码里开缝（每处加可选参数），缝本身就成了新隐患。
 * 静态查「消费者有没有硬编码」是同一件事的可验证形式；概念归属本身另有双向守卫
 * （`contracts/metricKeyConcept.test.ts`）与「两个变体同一个盘口」的行为用例。
 *
 * 一条要记住的事实（写进基线，也写在这里）：**一个码今天住在 8–13 张数据表里**（名称、分组、源侧字典、
 * 官方发布、FRED 序列、卡片行、退役表…）。真改名时那些表各改一行——那是「关于这个码的事实」，
 * 不是抄件；**消费者才是必须为零的那一类**。
 */
const PRODUCT_ROOT = join(process.cwd(), 'products/market-intelligence')

/**
 * 消费者清单（不含数据表）：这些文件按码**读**，不许按码**写**。
 * 加新消费者时把它加进来——这是这张表唯一的维护动作。
 */
const CONSUMER_FILES = [
  'capabilities/event-watch/macro-calendar/polymarketConsensus.ts',
  'capabilities/macro-research/contracts/policyPath.ts',
  'capabilities/event-watch/macro-calendar/marketCalendarStandardBackfill.ts',
  'capabilities/event-watch/macro-calendar/macroIndicatorReadService.ts',
  'capabilities/macro-research/ui/macro-indicator/MacroIndicatorDrawer.tsx',
  'capabilities/macro-research/ui/macro-indicator/IndicatorCards.tsx',
  'capabilities/event-watch/ui/calendar/useCalendarCardData.ts'
] as const

/**
 * 数据表名单：这 12 个码出现在这些文件里是「关于这个码的事实」，不是抄件——改名时它们各改一行，
 * 那是事实表的正常维护，不是消费者。
 *
 * **`calendarFeedRegistry.ts`（2026-11-25 登记）**：它是「每条 feed 的事实」登记表（谁发布什么、
 * 排期、能力、可见性）。`notPublishedMetricKeys` 写明 BEA 那条 feed **不发布**哪两个 PCE 月率码，
 * 这个字段有两个行为读取方：`marketCalendarHistoricalValueFill` 靠它判哪两格要由 FRED 补值，
 * `calendarFeedRegistry.test` 断言这两条码必须在标准码表里。它不按码取数（不是消费者），
 * 也不回答「这个码叫什么」（不是名称映射的抄件）——它回答的是「这条 feed 发布什么」。
 *
 * 名单每加一行都要能被复核，只有两种正当形式：
 * 1. 同笔配一条专用反向用例，证明那个文件确实该在这个名单里；
 * 2. **那个文件自己有一条「按码声明的正好是这几个」的精确断言**——多加一个码就必须改那条断言，
 *    是一次看得见的动作。`calendarFeedRegistry.test.ts` 的「声明恰好等于这两个 PCE 月率码」
 *    就是第 2 种：`notPublishedMetricKeys` 一旦多一条，那条断言先红。
 * `calendarFeedRegistry.ts` 走的是第 2 种，所以这一笔没有再补一条专用反向用例——这不是放宽判据，
 * 而是「加码」本身已经被一条断言钉住。判据函数本身由下面 `still flags a code kept in a file
 * outside the data tables` 那条夹具守住。将来若这个文件里出现**按码的条件逻辑**（不是声明），
 * 那不是再往名单加一行的事：那段逻辑要拆出去。
 */
const DATA_TABLES = new Set<string>([
  'capabilities/macro-research/contracts/metricKeyConcept.ts',
  'capabilities/event-watch/macro-calendar/macroIndicatorCardGroups.ts',
  'capabilities/event-watch/macro-calendar/marketCalendarCodeNames.ts',
  'capabilities/event-watch/macro-calendar/marketCalendarDisplayNameTables.ts',
  'capabilities/event-watch/macro-calendar/marketCalendarMetricIdentity.ts',
  'capabilities/event-watch/macro-calendar/marketCalendarNarwhalMeasureKeys.ts',
  'capabilities/event-watch/macro-calendar/marketCalendarReleaseGroups.ts',
  'capabilities/event-watch/macro-calendar/macroCalendarReleaseValueMappingPolicy.ts',
  'capabilities/event-watch/macro-calendar/fredIndicatorYoY.ts',
  'capabilities/event-watch/macro-calendar/coreIndicatorValueSources.ts',
  'capabilities/event-watch/macro-calendar/marketCalendarStandardBackfill.ts',
  'capabilities/event-watch/macro-calendar/narwhal-calendar/narwhalSeriesPrimaryMetric.ts',
  // feed 事实表：某条 feed 不发布哪些码（只做否定声明，不做映射）
  'capabilities/event-watch/macro-calendar/calendarFeedRegistry.ts',
  /**
   * **卡片可以借哪一行的「问卷预期」（2026-11-30 登记）**：一个 `metricKey → 备源 indicatorId` 的声明表，
   * 与 `coreIndicatorValueSources.ts` 同一类——「这一格从哪一行取数」，不是「这个 id 属于哪个测度」
   * （文件头写清了：借的是预期，不认它是季调，出标记前先比实际值）。
   *
   * 它不按码做条件逻辑：判据在 `macroIndicatorCardFacts.applyBackupExpectation`，取行与记账在
   * `macroIndicatorBackupExpectation.ts`——两者都不含码字面量。这里只有声明与一个按码查表的函数。
   *
   * 走**第 2 种正当形式**：`macroIndicatorBackupExpectation.test.ts` 新增一条精确断言
   * 「登记的正好是这四个码、四个 id」，多一条就红（同一笔）。
   */
  'capabilities/event-watch/macro-calendar/macroIndicatorBackupExpectationSources.ts',
  /**
   * **名字带上「哪几条是同一次发布」的族表**（2026-12-15 由架构师在 W138 判定后登记）。
   *
   * 它是**显示层的镜像**：服务侧那张发布组表（`marketCalendarReleaseGroups.ts`，166 码 / 57 组）
   * 是主数据源，而渲染层不能 import 服务模块，所以 `contracts` 里只带**用得到的六个族**。
   * 这不是「又一处按码建的表」，是「一份真值两处读」——`cross-asset/crossAssetEventFamilies.test.ts`
   * 逐条把它与服务侧表对齐：成员码必须真属于这一组、主测度必须就是服务侧那一组的主测度、
   * `legacy` 里的码必须**还不在**服务侧表里、两语文案键必须齐全。任何一边改了另一边没跟上就红。
   *
   * 走**第 2 种正当形式**（上一段那段注释说的那种）：有自己独立的逐条对齐用例，不是靠把名字加进
   * 白名单就完事。将来若这个文件里出现**按码的条件逻辑**（不是声明），那不是再往名单加一行的事，
   * 那段逻辑要拆出去。
   */
  'contracts/macro/crossAssetEventFamilies.ts'
])

/**
 * 判据本体：返回写在数据表之外的卡片码。正向扫描与反向用例走**同一条**判据——
 * 名单换了、夹具换了，判据本身不动。
 */
function codesOutsideDataTables(
  sources: ReadonlyMap<string, string>,
  allowed: ReadonlySet<string> = DATA_TABLES
): string[] {
  const offenders: string[] = []
  for (const key of MACRO_INDICATOR_CARD_KEYS) {
    for (const [relative, source] of sources) {
      if (!source.includes(`'${key}'`)) continue
      if (!allowed.has(relative)) offenders.push(`${relative}: ${key}`)
    }
  }
  return [...new Set(offenders)]
}

describe('守卫 D：换码后消费者一处都不用改', () => {
  it('没有消费者把卡片 12 个码写死', () => {
    const offenders: string[] = []
    for (const relative of CONSUMER_FILES) {
      const full = relative.startsWith('capabilities/') ? join(process.cwd(), relative) : join(PRODUCT_ROOT, relative)
      const source = readFileSync(full, 'utf8')
      for (const key of MACRO_INDICATOR_CARD_KEYS) {
        if (source.includes(`'${key}'`)) offenders.push(`${relative}: ${key}`)
      }
    }
    expect(offenders.join('\n'),
      '消费者写死了指标码：改名时这些地方都要改，换码演练的判据就不成立了').toBe('')
  })

  /**
   * 反向：这 12 个码只允许出现在「数据表」里。出现别处 = 又一个按码建的表，改名时会被漏掉
   * （今晚那次就是这样漏的）。**设置页与卡片读数都不在名单里**：它们只读派生的码表。
   */
  it('keeps the twelve codes inside the data tables, not in consumers', () => {
    expect(codesOutsideDataTables(productionSources()),
      '这些文件既不是数据表，也不是那唯一一处名称映射——又一处按码建的表').toEqual([])
  })

  /**
   * 反向：同一份判据，把码写进**白名单之外**的文件，必须红。
   *
   * 为什么必须有这条：判据是「码只许住在这张名单里」，那么名单每加一行都要能证明
   * 「加进去的是数据表，不是把守卫变瞎」。这里用内存夹具走同一条判据：夹具在名单外 → 点名红；
   * 把同一个文件临时算进名单 → 绿。差别只在名单，判据没动。
   */
  it('still flags a code kept in a file outside the data tables', () => {
    const probe = new Map<string, string>([
      ['capabilities/event-watch/macro-calendar/someFutureTable.ts', "export const rows = ['US.PCE.SA.MOM']"]
    ])
    expect(codesOutsideDataTables(probe)).toEqual([
      'capabilities/event-watch/macro-calendar/someFutureTable.ts: US.PCE.SA.MOM'
    ])
    expect(codesOutsideDataTables(probe, new Set([
      'capabilities/event-watch/macro-calendar/someFutureTable.ts'
    ]))).toEqual([])
  })
})

function productionSources(): Map<string, string> {
  const files = new Map<string, string>()
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') visit(full)
        continue
      }
      if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue
      if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx')) continue
      files.set(full.slice(PRODUCT_ROOT.length + 1), readFileSync(full, 'utf8'))
    }
  }
  visit(PRODUCT_ROOT)
  const capabilityRoot = join(process.cwd(), 'capabilities/event-watch/macro-calendar')
  const visitCapability = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name)
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules') visitCapability(full)
        continue
      }
      if (!entry.name.endsWith('.ts') && !entry.name.endsWith('.tsx')) continue
      if (entry.name.endsWith('.test.ts') || entry.name.endsWith('.test.tsx')) continue
      files.set('capabilities/event-watch/macro-calendar/' + full.slice(capabilityRoot.length + 1), readFileSync(full, 'utf8'))
    }
  }
  visitCapability(capabilityRoot)
  const macroResearchContractsRoot = join(process.cwd(), 'capabilities/macro-research/contracts')
  for (const entry of readdirSync(macroResearchContractsRoot)) {
    if (!entry.endsWith('.ts') || entry.endsWith('.test.ts')) continue
    const full = join(macroResearchContractsRoot, entry)
    files.set('capabilities/macro-research/contracts/' + entry, readFileSync(full, 'utf8'))
  }
  return files
}
