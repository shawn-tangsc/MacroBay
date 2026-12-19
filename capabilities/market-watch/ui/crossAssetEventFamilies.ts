/**
 * 事件名字带上的**发布族**：同一分钟、同一次发布的多个测度在带上只出一个族名（用户 2026-12-04：
 * 「这种事件太多的，只显示一个，像一级指标合并成非农、cpi这种就好了，都合并了」）。
 *
 * 三条纪律，写在这里是因为这张表很容易被误用：
 *
 * 1. **这是显示用的表，不是发布身份。** `macroCalendarReleaseIdentity` 刻意把「年率与月率」「核心与整体」
 *    「失业率与初请」当作不同的发布——日历行数、发布组配额、触发键、日报归并都按那个身份算。族名只活在
 *    名字带的 `label` 里；`events` / `sources` / 生命周期 / `identityUnconfirmed` 一个都不动。
 * 2. **成员必须是「同一份发布里的测度」**，不是「同一天发布的东西」。跨族不合并：2026-11-25 13:30Z
 *    真有一分钟跨 4 族（PCE / GDP / 耐用品订单 / 初请），只留一个名字等于把三条发布从带上抹掉。
 * 3. **只登记今天真会出现 ≥2 条同分钟的族。** 单测度族给族名只会让读者以为换了指标（还多出十几条
 *    永远不出现的文案）；等它真有第二条测度进带再启用。
 *
 * 主数据源是服务侧那张发布组表（`marketCalendarReleaseGroups.ts`，166 码 / 57 组 + 每组主测度）。
 * 渲染层不能 import 服务模块，所以这里带一份**只用得到的六个族**的最小镜像；`crossAssetEventFamilies.test.ts`
 * 逐条把它与服务侧那张表对齐，任何一边改了而另一边没跟上就红——一份真值，两处读取。
 *
 * `legacy` 是「同一个测度的另一种写法」：服务侧组表今天还没有这些码（产品清单 §2.3），归进同一个组以后，
 * 它们在带上就不会落成英文源原文，也不会各占一个名字。它们**只在显示层归组**，不改任何身份。
 */

export type CrossAssetEventFamily = Readonly<{
  /** 发布组 id，同时是文案键的后半段：`…crossAsset.eventFamily.<group>`。 */
  group: string
  /** 主测度（点击打开的那条，产品 §3.3）：指标码或事件码。 */
  primary: string
  /** 成员指标码（`eventNameKey`）。 */
  members: readonly string[]
  /** 官方已注册发布的 `titleKey`（`cpi` / `nonfarm-payrolls` …）：官方行按发布身份给名字。 */
  releaseKeys: readonly string[]
  /** 服务侧组表里还没有的同义码（只在这张显示表里归组）。 */
  legacy?: readonly string[]
  /** 事件码形（FOMC 决议日 `US.FOMC.YYYY-MM-DD`：身份是「类别 + 日期」）。 */
  eventKeyPattern?: RegExp
}>

export const crossAssetEventFamilies: readonly CrossAssetEventFamily[] = Object.freeze([
  Object.freeze({
    group: 'us-employment-situation',
    primary: 'US.NONFARM.SA.CHANGE',
    members: Object.freeze([
      'US.NONFARM.SA.CHANGE', 'US.UNEMPLOYMENT.SA.RATE', 'US.UNEMPLOYMENT_U6.SA.RATE',
      'US.AHE.SA.MOM', 'US.AHE.NSA.YOY', 'US.REAL_AHE.NONE.MOM', 'US.REAL_AHE.NONE.YOY',
      'US.AVERAGE_WEEKLY_HOURS.SA.LEVEL', 'US.PARTICIPATION_RATE.SA.RATE',
      'US.PRIVATE_PAYROLLS.SA.CHANGE', 'US.MANUFACTURING_PAYROLLS.SA.CHANGE', 'US.GOVERNMENT_PAYROLLS.SA.CHANGE'
    ]),
    releaseKeys: Object.freeze(['nonfarm-payrolls', 'unemployment', 'average-hourly-earnings'])
  }),
  Object.freeze({
    group: 'us-cpi',
    primary: 'US.CPI.NSA.YOY',
    members: Object.freeze(['US.CPI.NSA.YOY', 'US.CPI.SA.MOM', 'US.CORE_CPI.NSA.YOY', 'US.CORE_CPI.SA.MOM']),
    releaseKeys: Object.freeze(['cpi', 'core-cpi'])
  }),
  Object.freeze({
    group: 'us-pce',
    primary: 'US.CORE_PCE.SA.YOY',
    members: Object.freeze([
      'US.CORE_PCE.SA.YOY', 'US.CORE_PCE.SA.MOM', 'US.PCE.SA.YOY', 'US.PCE.SA.MOM',
      'US.CORE_PCE.NSA.YOY', 'US.PCE.NSA.YOY', 'US.PERSONAL_INCOME.SA.MOM', 'US.PERSONAL_SPENDING.SA.MOM'
    ]),
    releaseKeys: Object.freeze(['pce', 'core-pce']),
    legacy: Object.freeze([
      'US.PERSONAL_INCOME.NONE.MOM', 'US.PERSONAL_CONSUMPTION_EXPENDITURE.NONE.MOM',
      'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.MOM',
      'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.ANNUALIZED_QOQ'
    ])
  }),
  Object.freeze({
    group: 'us-gdp',
    primary: 'US.GDP.SA.ANNUALIZED_QOQ',
    members: Object.freeze(['US.GDP.SA.ANNUALIZED_QOQ']),
    releaseKeys: Object.freeze(['gdp']),
    legacy: Object.freeze(['US.REAL_GDP.NONE.ANNUALIZED_QOQ'])
  }),
  Object.freeze({
    group: 'us-durable-goods',
    primary: 'US.DURABLE_GOODS_ORDERS.SA.MOM',
    members: Object.freeze(['US.DURABLE_GOODS_ORDERS.SA.MOM']),
    releaseKeys: Object.freeze([]),
    legacy: Object.freeze(['US.DURABLE_GOODS_ORDERS.NONE.MOM'])
  }),
  Object.freeze({
    /** 产品 §2.1 第 6 族：官方决议行 + 联邦基金利率。组表还没有这一组，按事件码形认。 */
    group: 'us-fomc-decision',
    primary: 'US.FOMC',
    members: Object.freeze([]),
    releaseKeys: Object.freeze(['fomc']),
    legacy: Object.freeze(['US.FEDERAL_FUNDS_BENCHMARK.NONE.RATE']),
    eventKeyPattern: /^US\.FOMC\.\d{4}-\d{2}-\d{2}$/u
  })
])

/** 事件上能用来认族的那两个键：指标码与发布键。两者都没有就认不出（不猜措辞）。 */
export type CrossAssetEventFamilyInput = Readonly<{ eventNameKey?: string; titleKey?: string }>

/** 这条事件属于哪个发布族；认不出就是 `undefined`（措辞不是身份，不许按标题猜）。 */
export function crossAssetEventFamilyOf(event: CrossAssetEventFamilyInput): string | undefined {
  const keys = [event.eventNameKey, event.titleKey].filter((key): key is string => typeof key === 'string' && key.length > 0)
  if (keys.length === 0) return undefined
  for (const family of crossAssetEventFamilies) {
    for (const key of keys) {
      if (family.members.includes(key)) return family.group
      if (family.legacy?.includes(key) === true) return family.group
      if (family.eventKeyPattern !== undefined && family.eventKeyPattern.test(key)) return family.group
    }
    // 官方行的 `titleKey` 是已注册发布键（`cpi` / `nonfarm-payrolls` …），只与 `titleKey` 比。
    if (typeof event.titleKey === 'string' && family.releaseKeys.includes(event.titleKey)) return family.group
  }
  return undefined
}
