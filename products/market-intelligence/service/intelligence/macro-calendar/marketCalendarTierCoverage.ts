/**
 * **分级缺口守卫**（用户 2026-12-02：「那么重要的指标，怎么能漏掉呢」）。
 *
 * 分级表是手写清单：新指标没人登记，界面上就被当成「不重要」——ADP 小非农在库里躺了几个月、
 * 值也有，月格与「最新已公布」里却一次都没露过名字，就是因为那一行没写。表本身没有守卫，
 * 所以只能等读者发现。
 *
 * 这条守卫的口径：**源自己标了 `high` 的美国经济指标，必须在分级表里登记，或者命中下面某条
 * 「有意不纳入」规则并说清理由**。选 `high` 当筛子是因为它就是「源也认为这条要紧」——
 * 全库 265 个美国码里 185 个有值，逐个登记不现实；而 `high` 这一档只有 53 个，缺一个就是真漏。
 *
 * **为什么按前缀而不是逐码列**（2026-12-05）：逐码列等于把几十个指标码再抄一遍进这个文件，
 * 那几个码表守卫会正确地把它判成「产品目录码跑到白名单外」，而且同一族新增一个测度就得改一次。
 * 这里的判断本来也是按族做的（「非农分项都不进名字位」），前缀才如实表达这一点。
 */
import { marketCalendarTierByMetricKey } from './marketCalendarMetricTiers'

/** 一条「有意不纳入」规则：前缀 → 一句话理由。 */
export type UntieredRule = Readonly<{ prefix: string; reason: string }>

/**
 * **有意不纳入分级**的美国指标族。
 *
 * 判据是「它该不该在月格/最近已公布里占名字位」，不是「它重不重要」。带 `→ 建议二级` 的是
 * 这轮盘点里**建议升级**的族，先留在这里等拍板：拍板后删规则、写分级表，两处一起动。
 */
export const untieredByDesign: readonly UntieredRule[] = Object.freeze([
  // 未季调变体：同一概念已有季调那条在分级表里，两条并列会让日历出现两次同名发布。
  { prefix: 'US.CORE_PCE.NSA.', reason: '未季调变体，季调那条已是一级' },
  { prefix: 'US.PCE.NSA.', reason: '未季调变体，季调那条已是一级' },
  // 非农分项：母项 `US.NONFARM.*` 已是一级，分项不进名字位（否则一格被就业拆成五行）。
  { prefix: 'US.AVERAGE_WEEKLY_HOURS.', reason: '非农分项，母项已是一级' },
  { prefix: 'US.GOVERNMENT_PAYROLLS.', reason: '非农分项，母项已是一级' },
  { prefix: 'US.MANUFACTURING_PAYROLLS.', reason: '非农分项，母项已是一级' },
  { prefix: 'US.PRIVATE_PAYROLLS.', reason: '非农分项，母项已是一级' },
  { prefix: 'US.REAL_AHE.', reason: 'AHE 的实际值变体，名义那几条已是一级' },
  { prefix: 'US.REAL_GDP.', reason: '实际 GDP 的变体，`US.GDP.*` 已是二级' },
  // PCE 分项：母项（实际/核心）已在分级表，分项在同一场发布里再占一行会把格子灌满。
  { prefix: 'US.PERSONAL_CONSUMPTION_EXPENDITURE', reason: 'PCE 分项，母项已在分级表' },
  // 能源库存周报：周更的行业数据，不进入利率定价的短名单。
  { prefix: 'US.API_', reason: '能源库存周报，非利率定价输入' },
  { prefix: 'US.EIA_', reason: '能源库存周报，非利率定价输入' },
  { prefix: 'US.BAKER_HUGHES_', reason: '钻井数，行业活动度，非利率定价输入' },
  { prefix: 'US.FEDERAL_FUNDS_BENCHMARK.', reason: '利率本身不是发布，利率路径卡已承担' },
  { prefix: 'US.GSCPI.', reason: '全球供应链压力指数，月度且滞后，作参考不进名字位' },
  { prefix: 'US.NAHB_HOUSE_PRICE.', reason: '房价指数，频率与发布日不稳定' },
  { prefix: 'US.NAR_EXISTING_HOME_CONTRACTED_SALES.', reason: '成屋签约销售，前瞻性弱于母项' },
  // ↓ 这一轮盘点建议升二级（待 Chief 拍板后从这里删掉、写进分级表）
  { prefix: 'US.DURABLE_GOODS_ORDERS.', reason: '→ 建议二级：耐用品订单，读者常看' },
  { prefix: 'US.CONSTRUCTION_SPENDING.', reason: '→ 建议二级：营建支出' },
  { prefix: 'US.EXISTING_HOME_SALES.', reason: '→ 建议二级：成屋销售' },
  { prefix: 'US.NEW_HOME_SALES.', reason: '→ 建议二级：新屋销售' },
  { prefix: 'US.NEW_HOUSING_STARTS.', reason: '→ 建议二级：房屋开工' },
  { prefix: 'US.JOLTS_OPENINGS.', reason: '→ 建议二级：JOLTS 职位空缺，就业前瞻' },
  { prefix: 'US.TRADE_BALANCE.', reason: '→ 建议二级：贸易帐' },
  { prefix: 'US.CONFERENCE_BOARD_CONSUMER_CONFIDENCE.', reason: '→ 建议二级：会议板消费者信心' },
  { prefix: 'US.PERSONAL_INCOME.', reason: '→ 建议二级：个人收入' },
  { prefix: 'US.PERSONAL_SPENDING.', reason: '→ 建议二级：个人支出' },
  { prefix: 'US.PPI.', reason: '→ 建议二级：PPI，通胀链上游' },
  // 零售销售的老问题：分级表登记的是 `.SA.MOM`，而库里来的是 `.NONE.MOM`——同一概念两个写法，
  // 登记在一支上、来的是另一支，于是这条最常被引用的消费数据从来没有名字。
  // 只认库里真正来的那一支：`.SA.MOM` 等变体在分级表里已登记，不能同时落进「不纳入」。
  { prefix: 'US.RETAIL_SALES.NONE.', reason: '→ 建议二级（并修码形：分级表登记 .SA.MOM，库里来的是 .NONE.MOM）' }
])

/** 一条美国经济指标该不该有分级，以及为什么没有。 */
export type TierCoverageVerdict =
  | Readonly<{ kind: 'tiered'; tier: 1 | 2 | 3 }>
  | Readonly<{ kind: 'excluded'; reason: string }>
  | Readonly<{ kind: 'missing' }>

export function tierCoverageOf(metricKey: string): TierCoverageVerdict {
  const tier = marketCalendarTierByMetricKey[metricKey]
  if (tier !== undefined) return { kind: 'tiered', tier }
  const rule = untieredByDesign.find((entry) => metricKey.startsWith(entry.prefix))
  if (rule !== undefined) return { kind: 'excluded', reason: rule.reason }
  return { kind: 'missing' }
}

/**
 * 守卫本体：把「源标了 high 的美国经济指标」逐条问一遍，返回**没有分级也没有理由**的那些。
 *
 * 传进来的是码的集合（真实调用点从标准表取，用例给小夹具），所以这条判据既能在真库上跑，
 * 也能在纯函数上红。空数组＝全都有着落。
 */
export function unregisteredHighImportanceIndicators(metricKeys: Iterable<string>): readonly string[] {
  const missing: string[] = []
  for (const metricKey of metricKeys) {
    if (tierCoverageOf(metricKey).kind === 'missing') missing.push(metricKey)
  }
  return Object.freeze(missing.sort())
}