/**
 * **分级缺口守卫**（用户 2026-12-02：「那么重要的指标，怎么能漏掉呢」）。
 *
 * 分级表是手写清单：新指标没人登记，界面上就被当成「不重要」——ADP 小非农在库里躺了几个月、
 * 值也有，月格与「最新已公布」里却一次都没露过名字，就是因为这一行没写。表本身没有守卫，
 * 所以只能等读者发现。
 *
 * 这条守卫的口径：**源自己标了 `high` 的美国经济指标，必须在分级表里登记，或者写进下面这份
 * 「有意不纳入」清单并给一句理由**。选 `high` 当筛子是因为它就是「源也认为这条要紧」——
 * 全库 265 个美国码里 185 个有值，逐个登记不现实；而 `high` 这一档只有 53 个，缺一个就是真漏。
 *
 * 为什么还要「有意不纳入」这张表：默认放行等于把「没人管」说成「有意不显示」。清单里的每一条
 * 都写明为什么不该进名字位（分项、已在别的码上、不是发布…），改主意时删一行即可。
 */
import { marketCalendarTierByMetricKey } from './marketCalendarMetricTiers'

/**
 * **有意不纳入分级**的美国指标：码 → 一句话理由。
 *
 * 判据是「它该不该在月格/最近已公布里占名字位」，不是「它重不重要」。带 `→` 的是这轮盘点里
 * **建议升二级**的，先留在清单里等 Chief 拍板：拍板后从这张表删掉、写进分级表两处一起动。
 */
export const untieredByDesign: Readonly<Record<string, string>> = Object.freeze({
  // 未季调变体：同一概念已有季调那条在分级表里，两条并列会让日历出现两次同名发布。
  'US.CORE_PCE.NSA.YOY': '未季调变体，季调那条已是一级',
  'US.PCE.NSA.YOY': '未季调变体，季调那条已是一级',
  // 非农分项：母项 `US.NONFARM.SA.CHANGE` 已是一级，分项不进名字位（否则一格被就业拆成五行）。
  'US.AVERAGE_WEEKLY_HOURS.SA.LEVEL': '非农分项，母项已是一级',
  'US.GOVERNMENT_PAYROLLS.SA.CHANGE': '非农分项，母项已是一级',
  'US.MANUFACTURING_PAYROLLS.SA.CHANGE': '非农分项，母项已是一级',
  'US.PRIVATE_PAYROLLS.SA.CHANGE': '非农分项，母项已是一级',
  'US.REAL_AHE.NONE.MOM': 'AHE 的实际值变体，名义那两条已是一级',
  'US.REAL_AHE.NONE.YOY': 'AHE 的实际值变体，名义那两条已是一级',
  'US.REAL_GDP.NONE.ANNUALIZED_QOQ': '实际 GDP 的变体，`US.GDP.SA.ANNUALIZED_QOQ` 已是二级',
  // PCE 分项：母项（实际/核心）已在分级表，分项同一场发布里再占一行会把格子灌满。
  'US.PERSONAL_CONSUMPTION_EXPENDITURE.NONE.MOM': 'PCE 分项，母项已在分级表',
  'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.MOM': 'PCE 物价分项，核心 PCE 已在分级表',
  'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.ANNUALIZED_QOQ': 'PCE 物价分项，核心 PCE 已在分级表',
  'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.YOY': 'PCE 物价分项，核心 PCE 已在分级表',
  // 能源库存周报：周更的行业数据，不进入利率定价的短名单（周更三份会把名字位占满）。
  'US.API_CRUDE_STOCKS.NONE.CHANGE': '能源库存周报，非利率定价输入',
  'US.EIA_CRUDE_STOCKS.NONE.CHANGE': '能源库存周报，非利率定价输入',
  // 钻井数：行业活动度，与利率路径无关。
  'US.BAKER_HUGHES_OIL_RIGS.NONE.COUNT': '钻井数，行业活动度，非利率定价输入',
  // 这一条不是发布：联邦基金基准利率本身，利率路径卡已经承担它。
  'US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE': '利率本身不是发布，利率路径卡已承担',
  // 其余「读者会看但不足以占名字位」的二级候选：先不纳入，等拍板。
  'US.GSCPI.NONE.LEVEL': '全球供应链压力指数，月度且滞后，作参考不进名字位',
  'US.NAHB_HOUSE_PRICE.NONE.LEVEL': '房价指数，频率与发布日不稳定',
  'US.NAR_EXISTING_HOME_CONTRACTED_SALES.SA.MOM': '成屋签约销售，前瞻性弱于母项',
  // ↓ 建议升二级（这轮盘点结论，待 Chief 拍板后从这里删除并写进分级表）
  'US.DURABLE_GOODS_ORDERS.NONE.MOM': '→ 建议二级：耐用品订单，读者常看',
  'US.DURABLE_GOODS_ORDERS.SA.MOM': '→ 建议二级：耐用品订单（季调），读者常看',
  'US.CONSTRUCTION_SPENDING.SA.MOM': '→ 建议二级：营建支出',
  'US.EXISTING_HOME_SALES.SA.MOM': '→ 建议二级：成屋销售',
  'US.NEW_HOME_SALES.NONE.MOM': '→ 建议二级：新屋销售',
  'US.NEW_HOUSING_STARTS.NONE.MOM': '→ 建议二级：房屋开工',
  'US.JOLTS_OPENINGS.SA.COUNT': '→ 建议二级：JOLTS 职位空缺，就业前瞻',
  'US.TRADE_BALANCE.NONE.DIFF': '→ 建议二级：贸易帐',
  'US.CONFERENCE_BOARD_CONSUMER_CONFIDENCE.NONE.LEVEL': '→ 建议二级：会议板消费者信心',
  'US.PERSONAL_INCOME.SA.MOM': '→ 建议二级：个人收入',
  'US.PERSONAL_INCOME.NONE.MOM': '→ 建议二级：个人收入（未季调写法，库里来的是这一支）',
  'US.PERSONAL_SPENDING.SA.MOM': '→ 建议二级：个人支出',
  'US.PPI.NSA.YOY': '→ 建议二级：PPI 年率，通胀链上游',
  // 零售销售的老问题：分级表登记的是 `.SA.MOM`，而库里来的是 `.NONE.MOM`——同一概念两个写法，
  // 登记在一支上、来的是另一支，于是**这条一级之外最常被引用的消费数据从来没有名字**。
  'US.RETAIL_SALES.NONE.MOM': '→ 建议二级（并修码形：分级表登记的是 .SA.MOM，库里来的是 .NONE.MOM）'
})

/** 一条美国经济指标该不该有分级，以及为什么没有。 */
export type TierCoverageVerdict =
  | Readonly<{ kind: 'tiered'; tier: 1 | 2 | 3 }>
  | Readonly<{ kind: 'excluded'; reason: string }>
  | Readonly<{ kind: 'missing' }>

export function tierCoverageOf(metricKey: string): TierCoverageVerdict {
  const tier = marketCalendarTierByMetricKey[metricKey]
  if (tier !== undefined) return { kind: 'tiered', tier }
  const reason = untieredByDesign[metricKey]
  if (reason !== undefined) return { kind: 'excluded', reason }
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