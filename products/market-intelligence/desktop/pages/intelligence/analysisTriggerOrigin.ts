/**
 * 「这次分析是因为什么触发的」——把运行记录里的 `triggerKey` 翻译成读者看得懂的一档分类。
 *
 * 调用方只拿 `triggerOriginOf(key)` 的结果，自己不再判字符串：界面上不写 if、不认子串，
 * 分类怎么判只有这一处（用户 2026-11-27：映射只写一处纯函数）。
 *
 * 判定顺序按已定稿的口径：**先触发方式，再信号模块，最后触发条目来源**。
 * 认不出的写 `unknown`，绝不猜——猜出来的分类比「来源未知」更坏，它会让读者以为
 * 这条结论来自某个它其实没看的东西。
 */

/** 十一档：八个模块、两种非模块触发方式、一档认不出。 */
export type TriggerOriginCategory =
  | 'marketStatus'
  | 'keySentiment'
  | 'treasuryYield'
  | 'fearGreed'
  | 'funds'
  | 'perpetualPosition'
  | 'ratePath'
  | 'macroRelease'
  | 'scheduledOpen'
  | 'readerRerun'
  | 'unknown'

/**
 * 「具体那一条」。只列能翻成人话的：定时盘口是哪一场开盘、读者是怎么让它跑的。
 * 其余分类（模块信号、日历刷新）只写到分类为止——说「资金面」是事实，把规则名端给读者是噪声。
 */
export type TriggerOriginDetail =
  | 'slot-asia'
  | 'slot-europe'
  | 'slot-us'
  | 'manual-refresh'
  | 'manual-initial'
  | 'manual-news'

export type TriggerOrigin = Readonly<{
  category: TriggerOriginCategory
  /**
   * `signal.<moduleId>.<rule>` 时带出的模块 id。
   *
   * 有了它，徽记才能按**模块**取：十一档分类里 `capital` 与 `etf-flows` 都是「资金面」、
   * `open-interest` 与 `funding-rate` 都是「永续持仓」，只靠分类分不出十二枚生肖（用户 2026-11-30 定）。
   */
  moduleId?: string
  detail?: TriggerOriginDetail
}>

/** 盘口定时的键形：`schedule.<slot>.open`（与服务的 `triggerKeyForSlot` 同一个形状）。 */
const SCHEDULE_KEY = /^schedule\.(asia|europe|us)\.open$/u
/** 模块信号的键形：`signal.<moduleId>.<ruleId>`，模块与规则各一段 kebab。 */
const SIGNAL_KEY = /^signal\.([a-z0-9]+(?:-[a-z0-9]+)*)\.[a-z0-9]+(?:-[a-z0-9]+)*$/u

/**
 * 模块 id → 分类。
 *
 * 只列真的产出过信号、且分类已经定过的模块：`etf-flows`、`capital`、`open-interest`、
 * `funding-rate`、`macro-calendar`、`news-sentiment`、`market-state`、`ust-rates`。
 * 没有注册的模块 id 一律 `unknown`，这里不预留「猜一个」的位置：猜出来的分类会让读者以为
 * 这条结论来自某个它其实没看的东西。
 *
 * 这张表**不是 `satisfies`**，加模块漏了这一处不会编译报错，表现是抽屉顶上写「来源未知」——
 * 事件明明跑起来了，读者却以为没接上。所以新增模块 id 时它和闸门表一样是必改项。
 */
const MODULE_CATEGORY: Readonly<Record<string, TriggerOriginCategory>> = Object.freeze({
  'etf-flows': 'funds',
  // 资金面（2026-11-28 登记 `signal.capital.*`）：稳定币总量与净流的变化归「资金面」。
  'capital': 'funds',
  'open-interest': 'perpetualPosition',
  'macro-calendar': 'macroRelease',
  // 重点舆情（2026-11-27 重新接上自动触发）：一条新闻被判到中档以上、且有归并键，就跑一次分析。
  // 它必须在这里有一档，否则事件跑起来了、抽屉顶上那一行还写「来源未知」，读者会以为没接上。
  'news-sentiment': 'keySentiment',
  // 市场状态的模块信号（2026-11-27 登记 `signal.market-state.*`）：急动/突破/翻面跑出来的是
  // 行情状态本身，读者看的是「市场状态变了」。
  'market-state': 'marketStatus',
  // 国债收益率的模块信号（2026-11-27 登记 `signal.ust-rates.*`）：曲线与收益率的变化归「美债利率」。
  'ust-rates': 'treasuryYield',
  // 费率符号反转（2026-11-28 登记 `signal.funding-rate.*`）：Chief 定它归「永续持仓」——同一张卡、
  // 同一个模块主题，费率翻转是这条线的第二条规则；不为它单开一档，多开一档就多一个要解释的词。
  // 值复用上面 `open-interest` 那条，不另起常量。
  'funding-rate': 'perpetualPosition',
  // 恐惧贪婪（2026-11-28 登记 `signal.fear-greed.*`）：指数与期权偏斜两条规则都归「恐惧贪婪」一档。
  // 分类按模块 id 给，不按规则名给——同一模块下换一条规则，分类不许跟着变。
  'fear-greed': 'fearGreed'
})

/**
 * 历史前缀映射：条目路径写下的触发键（`macro.actual.*`、`market-reaction.*` …）里没有模块信息，
 * 服务端把 `moduleId` 带出来之前，只能按**写死的前缀**归。
 *
 * 这是一张**显式清单**：键与值都在这一个文件里，加一行就是一次可审的改动；表外的键仍落
 * 「来源未知」，绝不按包含关系猜（Chief 2026-11-30 定，界面设计 2026-11-30 落）。
 */
export const LEGACY_TRIGGER_PREFIXES = Object.freeze([
  // 宏观日历发布与刷新：条目键是 `macro.actual.*` / `calendar.*`，二者都是「宏观发布」那一档。
  ['macro.', 'macroRelease'] as const,
  ['calendar.', 'macroRelease'] as const,
  // 条目复核/行情反应：15 分钟那一路写的是 `market-reaction.15m`，归「市场状态」。
  ['market-reaction.', 'marketStatus'] as const
] satisfies readonly (readonly [string, TriggerOriginCategory])[])

const SCHEDULE_DETAIL: Readonly<Record<string, TriggerOriginDetail>> = Object.freeze({
  asia: 'slot-asia',
  europe: 'slot-europe',
  us: 'slot-us'
})

export function triggerOriginOf(triggerKey: string | undefined): TriggerOrigin | undefined {
  // 老记录没有这个字段（详情载荷里它是可选的）：没有就不显示这一行，也不假装「来源未知」——
  // 「这条记录没带」和「带了我认不出」是两件事。
  if (triggerKey === undefined) return undefined

  // ① 触发方式：定时盘口、读者自己那一路。
  const schedule = SCHEDULE_KEY.exec(triggerKey)
  if (schedule) return { category: 'scheduledOpen', detail: SCHEDULE_DETAIL[schedule[1]!] }
  if (triggerKey === 'manual.refresh') return { category: 'readerRerun', detail: 'manual-refresh' }
  if (triggerKey === 'manual.initial') return { category: 'readerRerun', detail: 'manual-initial' }
  if (triggerKey === 'news.manual') return { category: 'readerRerun', detail: 'manual-news' }
  // 日历刷新不是「读者重跑」：它由数据落地引起，读者没点任何东西。
  if (triggerKey === 'calendar.refresh') return { category: 'macroRelease' }

  // ② 信号模块：分类由模块 id 给，不再看规则名——规则名是模块自己的词。
  const signal = SIGNAL_KEY.exec(triggerKey)
  if (signal) {
    const moduleId = signal[1]!
    const category = MODULE_CATEGORY[moduleId]
    // 分类认不出时仍带出模块 id：徽记按模块取，不因为分类表漏登记就退成「来源未知」。
    return { category: category ?? 'unknown', moduleId }
  }

  // ③ 历史条目键：按写死的前缀清单归（清单在上面，键与值同处一处，可审）。
  for (const [prefix, category] of LEGACY_TRIGGER_PREFIXES) {
    if (triggerKey.startsWith(prefix)) return { category }
  }

  // ④ 表外：没有别的键族能可靠判出所来，认不出就是认不出。
  return { category: 'unknown' }
}