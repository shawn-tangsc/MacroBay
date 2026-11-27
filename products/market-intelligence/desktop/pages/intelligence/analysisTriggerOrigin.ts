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
  detail?: TriggerOriginDetail
}>

/** 盘口定时的键形：`schedule.<slot>.open`（与服务的 `triggerKeyForSlot` 同一个形状）。 */
const SCHEDULE_KEY = /^schedule\.(asia|europe|us)\.open$/u
/** 模块信号的键形：`signal.<moduleId>.<ruleId>`，模块与规则各一段 kebab。 */
const SIGNAL_KEY = /^signal\.([a-z0-9]+(?:-[a-z0-9]+)*)\.[a-z0-9]+(?:-[a-z0-9]+)*$/u

/**
 * 模块 id → 分类。
 *
 * 只列真的产出过信号的模块：今天在册的是 `etf-flows`、`open-interest`、`macro-calendar`、
 * `news-sentiment`；其余档暂时进不来信号，它们只能由将来的模块自己注册——**没有注册的模块 id
 * 一律 `unknown`**，这里不预留「猜一个」的位置。
 */
const MODULE_CATEGORY: Readonly<Record<string, TriggerOriginCategory>> = Object.freeze({
  'etf-flows': 'funds',
  'open-interest': 'perpetualPosition',
  'macro-calendar': 'macroRelease',
  // 重点舆情（2026-11-27 重新接上自动触发）：一条新闻被判到中档以上、且有归并键，就跑一次分析。
  // 它必须在这里有一档，否则事件跑起来了、抽屉顶上那一行还写「来源未知」，读者会以为没接上。
  'news-sentiment': 'keySentiment'
})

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
    const category = MODULE_CATEGORY[signal[1]!]
    return { category: category ?? 'unknown' }
  }

  // ③ 触发条目来源：今天没有别的键族能可靠判出所来，认不出就是认不出。
  return { category: 'unknown' }
}