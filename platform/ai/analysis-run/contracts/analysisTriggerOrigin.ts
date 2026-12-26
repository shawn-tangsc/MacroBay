import type { ModuleSignalModuleId } from './moduleSignalModuleIds'

const RULE_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u

function signalRuleIdOfTriggerKey(triggerKey: string): string | undefined {
  const parts = triggerKey.split('.')
  if (parts.length !== 3 || parts[0] !== 'signal') return undefined
  const ruleId = parts[2]
  return ruleId !== undefined && RULE_ID_PATTERN.test(ruleId) ? ruleId : undefined
}

/**
 * 「这次分析是因为什么触发的」——把运行记录里的 `triggerKey` 与 `moduleId` 翻译成读者看得懂的一档分类。
 *
 * **这是唯一一处判据**（架构师 2026-12-01 裁定）：渲染层与推送都读它，谁也不许再自己解析键。
 * 放在契约层是因为三个消费方跨了进程边界：渲染层（时间轴/详情/徽记）、服务层（结论推送的标题）、
 * 以及导读路由（`analysisProfiles`）。契约只持形状与判据，不持词——文案两侧各一份，另有一条对齐守卫。
 *
 * 判定顺序按已定稿的口径：**先触发方式，再信号模块，最后触发条目来源**。
 * 认不出的写 `unknown`，绝不猜——猜出来的分类比「来源未知」更坏，它会让读者以为这条结论来自
 * 某个它其实没看的东西。
 */

/** 十一档：八个模块、两种非模块触发方式、一档认不出。 */
export type TriggerOriginCategory =
  | 'marketStatus'
  | 'keySentiment'
  | 'treasuryYield'
  | 'fearGreed'
  | 'funds'
  /** 市场资金流（ETF）。与「资金面」分开：两条不同的线，名字不许撞（用户 2026-12-03）。 */
  | 'marketFlows'
  | 'perpetualPosition'
  | 'ratePath'
  | 'macroRelease'
  /** 手动跑的宏观解读（用户 2026-12-07）：辰龙手动跑的是整条宏观线，不叫「美债利率」。 */
  | 'macroReading'
  /** 每日兜底（用户 2026-12-08）：每天一次，不是信号、没有越线事件。 */
  | 'macroDaily'
  | 'scheduledOpen'
  | 'readerRerun'
  /** 那一期日报（架构师 2026-12-04 签）：非模块族，没有运行、没有组。 */
  | 'dailyBriefing'
  /** 日历播报（用户 2026-12-04）：手机播报提交成功后记的一行，非模块族，没有运行。 */
  | 'calendarBroadcast'
  | 'unknown'

/**
 * 触发方式。消费者（导读路由、徽记、推送标题）用它分档，**不必再解析键**。
 *
 * `unknown` 与 `signal` 的区别是「认不出的键」与「认得出是信号、但模块归属不明」：
 * 后者在历史行上很常见（列落地前没有 `module_id`），必须能分开。
 */
export type TriggerOriginKind = 'schedule' | 'manual' | 'calendar' | 'signal' | 'briefing' | 'unknown'

/**
 * 「具体那一条」。只列能翻成人话的：定时盘口是哪一场开盘、读者是怎么让它跑的。
 * 其余分类（模块信号、日历刷新）只写到分类为止。
 */
export type TriggerOriginDetail =
  | 'slot-asia'
  | 'slot-europe'
  | 'slot-us'
  | 'manual-refresh'
  | 'manual-initial'
  | 'manual-news'

export type TriggerOrigin = Readonly<{
  kind: TriggerOriginKind
  category: TriggerOriginCategory
  detail?: TriggerOriginDetail
}>

/** 日报行的时间轴键（精确匹配，不猜前缀）：它不是分析运行，没有模块也没有组。 */
export const DAILY_BRIEFING_ENTRY_TRIGGER_KEY = 'briefing.entry'

/** 日历播报行的时间轴键（精确匹配）：同样不是分析运行，也没有模块。 */
export const CALENDAR_BROADCAST_ENTRY_TRIGGER_KEY = 'broadcast.entry'

/** 盘口定时的键形：`schedule.<slot>.open`（与服务的 `triggerKeyForSlot` 同一个形状）。 */
const SCHEDULE_KEY = /^schedule\.(asia|europe|us|daily)\.open$/u
/** 模块信号的键形：`signal.<moduleId>.<ruleId>`；模块段只用于**确认**这是信号键，分类看 `moduleId`。 */
const SIGNAL_KEY = /^signal\.[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/u

/**
 * 模块 id → 分类。
 *
 * `satisfies` 是硬要求：这张表曾经是 `Record<string, …>`，加模块漏登记不会编译报错，表现是
 * 抽屉顶上写「来源未知」——事件明明跑起来了，读者却以为没接上（2026-11-30 的口径就写着这一条）。
 * 现在漏一个模块 id 直接不通过类型检查。
 *
 * `ratePath`（利率路径）留在闭集里但今天没有模块映射到它：不为了用它造一个假模块。
 * 它与 `ust-rates` 共用一份导读，等用户要的那份新宏观解读真成为独立模块，再加模块 id。
 */
const MODULE_CATEGORY = Object.freeze({
  'open-interest': 'perpetualPosition',
  // ETF 是「市场资金流」，资金面（稳定币）是另一条线：两者的显示名曾经都是「资金面」，
  // 徽记却是卯兔/未羊两枚，读者以为两个生肖干同一件事（2026-12-03 用户报）。
  'etf-flows': 'marketFlows',
  'macro-calendar': 'macroRelease',
  'news-sentiment': 'keySentiment',
  'ust-rates': 'treasuryYield',
  'market-state': 'marketStatus',
  // 费率符号反转与持仓同一条线：同一个模块主题，不为它单开一档。
  'funding-rate': 'perpetualPosition',
  // 资金面：稳定币总量与净流的变化归「资金面」。
  'capital': 'funds',
  'fear-greed': 'fearGreed'
} satisfies Record<ModuleSignalModuleId, TriggerOriginCategory>)

const SCHEDULE_DETAIL: Readonly<Record<string, TriggerOriginDetail>> = Object.freeze({
  asia: 'slot-asia',
  europe: 'slot-europe',
  us: 'slot-us'
})

/**
 * 同一模块内部的**精确规则 id → 分类**（架构师 2026-12-06 裁定，Chief 采纳）。
 *
 * 只给登记过的模块用：`ust-rates` 一个模块同时装着曲线与利率路径两条规则，读者要能看出
 * 这一次是曲线还是路径。口径三条硬条件：规则 id 只经现成的 `signalRuleIdOfTriggerKey` 取
 * （不新写 split/正则）；表用 `satisfies` 精确匹配两个 ruleId；先模块后规则，**未登记回落模块分类**，
 * 绝不落 `unknown`——以后新加规则忘登记时，读者看到的是粗略但正确的标签，而不是「来源未知」。
 */
export const ustRatesRuleCategories = Object.freeze({
  'curve-shift': 'treasuryYield',
  'policy-path-repricing': 'ratePath'
} as const satisfies Record<'curve-shift' | 'policy-path-repricing', TriggerOriginCategory>)

/**
 * 分类这一次运行的来源。
 *
 * - `triggerKey` 缺失 → `undefined`：老记录没带这个字段，就不显示这一行，也不假装「来源未知」
 *   ——「这条记录没带」和「带了我认不出」是两件事。
 * - 信号键的分类**先看传进来的 `moduleId`**，不从键里解析模块段：解析就是第二条路，会和运行行分叉。
 *   同一模块内部再按**精确规则 id** 细分（架构师 2026-12-06）：规则 id 不在任何列上，唯一来源就是
 *   `trigger_key`，且只经现成的 `signalRuleIdOfTriggerKey` 取。
 *   历史行 `moduleId` 为 null → `unknown`（列落地前的那批行不开口子、不按键反推）。
 */
export function triggerOriginOf(input: Readonly<{
  triggerKey: string | undefined
  moduleId?: ModuleSignalModuleId | null
}>): TriggerOrigin | undefined {
  const { triggerKey } = input
  if (triggerKey === undefined) return undefined

  // ① 触发方式：定时盘口、读者自己那一路、日历刷新。
  const schedule = SCHEDULE_KEY.exec(triggerKey)
  if (schedule) {
    const detail = SCHEDULE_DETAIL[schedule[1]!]
    return detail === undefined
      ? { kind: 'schedule', category: 'scheduledOpen' }
      : { kind: 'schedule', category: 'scheduledOpen', detail }
  }
  /**
   * 手动入口的落款（用户 2026-12-07 09:5x：「立即分析」加了链路下拉）。
   *
   * - **不带模块**（默认酉鸡）＝「定时盘口」：与加下拉之前逐字一致，向后兼容；
   * - **带了模块**＝读者选的那一档：时间轴显示「🐯 寅虎 · 恐惧贪婪」，**不是**「读者重跑」——
   *   读者选的是「跑哪条分析链路」，不是「把一条已有结论再生成一遍」；
   * - 带了模块但认不出（不在闭集里）仍落「读者重跑」：手动入口的事实没变，但推断不出是哪一档，
   *   不猜一个模块名给他看；
   * - **模块是 `ust-rates` 例外**：辰龙手动跑的是整条宏观线（曲线、实际利率、路径定价一起看），
   *   读者点的是「叫辰龙解读」，标题落「宏观解读」而不是「美债利率」；**信号触发那两条不变**，
   *   它们仍按规则分美债利率 / 利率路径（用户要能分辨这次是曲线还是路径）。
   */
  if (triggerKey === 'manual.refresh' || triggerKey === 'manual.initial') {
    const detail = triggerKey === 'manual.refresh' ? 'manual-refresh' : 'manual-initial'
    const manualModuleId = input.moduleId ?? null
    if (manualModuleId === null) return { kind: 'manual', category: 'scheduledOpen', detail }
    if (manualModuleId === 'ust-rates') return { kind: 'manual', category: 'macroReading', detail }
    const category = Object.hasOwn(MODULE_CATEGORY, manualModuleId)
      ? MODULE_CATEGORY[manualModuleId as ModuleSignalModuleId]
      : 'readerRerun'
    return { kind: 'manual', category, detail }
  }
  if (triggerKey === 'news.manual') return { kind: 'manual', category: 'readerRerun', detail: 'manual-news' }
  // 每日兜底：精确键，一个读者能懂的分类（不是「来源未知」）。
  if (triggerKey === 'schedule.macro.daily') return { kind: 'schedule', category: 'macroDaily' }
  // 戌狗结算点定期快评：精确键，定时档但归永续持仓一条线。
  if (triggerKey === 'schedule.positioning.settlement') return { kind: 'schedule', category: 'perpetualPosition' }
  // 日历刷新不是「读者重跑」：它由数据落地引起，读者没点任何东西。
  if (triggerKey === 'calendar.refresh') return { kind: 'calendar', category: 'macroRelease' }
  // 日报那一行：**精确键**（不是前缀），它不是分析运行，单独一档。
  if (triggerKey === DAILY_BRIEFING_ENTRY_TRIGGER_KEY) return { kind: 'briefing', category: 'dailyBriefing' }
  // 日历播报那一行：也是精确键；它是日历引起的，但那条播报没有运行，单独一档（不并进宏观发布）。
  if (triggerKey === CALENDAR_BROADCAST_ENTRY_TRIGGER_KEY) return { kind: 'calendar', category: 'calendarBroadcast' }

  // ② 信号模块：键段只用来确认「这是信号键」，分类取自运行行的 `moduleId`。
  if (SIGNAL_KEY.test(triggerKey)) {
    const moduleId = input.moduleId ?? null
    if (moduleId === null) return { kind: 'signal', category: 'unknown' }
    // 先模块后规则：只有登记过的模块才查规则表，别的模块哪怕规则同名也不改标签。
    const ruleId = signalRuleIdOfTriggerKey(triggerKey)
    const ruleCategory = moduleId === 'ust-rates' && ruleId !== undefined
      ? (ustRatesRuleCategories as Readonly<Record<string, TriggerOriginCategory>>)[ruleId]
      : undefined
    return { kind: 'signal', category: ruleCategory ?? MODULE_CATEGORY[moduleId] ?? 'unknown' }
  }

  // ③ 表外：没有别的键族能可靠判出来源，认不出就是认不出。
  // 历史条目键（`macro.*` / `calendar.*` / `market-reaction.*`）曾按写死的前缀归过类，R44 删净：
  // 那一批键当年不是这些模块发出的，按前缀归等于给读者一个假来源。
  return { kind: 'unknown', category: 'unknown' }
}
