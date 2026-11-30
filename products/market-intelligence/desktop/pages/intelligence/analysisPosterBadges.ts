import { moduleSignalPolicy } from '../../../contracts/moduleSignal'

// 徽记色的唯一一处定义：这张表的 colorToken 全部落在这个文件里，组件里零色值。
import './analysisPosterBadges.css'
import { triggerOriginOf, type TriggerOriginCategory } from './analysisTriggerOrigin'

/**
 * 时间轴的徽记：**一条来源一枚生肖**（用户 2026-11-30 定，对应关系即契约，加模块才动）。
 *
 * 键与导读路由同一套闭集：九个模块 id（`moduleSignalPolicy.modules`）＋ 三种非模块触发
 * （定时盘口 / 读者重跑 / 来源未知）。时间轴、结论卡、详情三处取的是**同一张表**，
 * 所以「同一模块三处同形同色」不是靠自觉，而是靠这里只有一份。
 *
 * 三条形态约定（界面设计 2026-11-30 出稿，用户点头）：
 * 1. **形状分三档**：模块触发＝圆形，非模块触发（盘口 / 读者重跑）＝方形，来源未知＝虚线圈。
 *    虚线本身就表达「判不出来」，不是「没有」。
 * 2. **生肖用系统 emoji**，不手绘剪影：15px 下 emoji 认得出，手绘十二只风格必然花。
 *    跨平台画风不同（Apple Color Emoji / Segoe UI Emoji），但框与位置不变。
 * 3. **徽记不是唯一标识**：模块名永远在徽记右边。
 *
 * 牛给「来源未知」是有意的：牛在行情里就是「牛市」，放在会出方向的模块上会写成「🐮 + 偏空」。
 */

export type AnalysisPosterBadgeShape = 'circle' | 'square' | 'dashed'

export type AnalysisPosterBadge = Readonly<{
  shape: AnalysisPosterBadgeShape
  /** 生肖 emoji：系统字体渲染，跨平台字形不同，语义不变。 */
  emoji: string
  /** 颜色 token 名（不是色值）：组件里零十六进制，深浅两套由 CSS 一处定义。 */
  colorToken: string
}>

/** 三种非模块触发：与模块闭集合起来是**十二枚**。 */
export const analysisPosterNonModuleKeys = Object.freeze(['scheduledOpen', 'readerRerun', 'unknown'] as const)
export type AnalysisPosterNonModuleKey = (typeof analysisPosterNonModuleKeys)[number]

export const analysisPosterModuleBadges = Object.freeze({
  'market-state': { shape: 'circle', emoji: '🐭', colorToken: '--mi-badge-market-state' },
  'news-sentiment': { shape: 'circle', emoji: '🐵', colorToken: '--mi-badge-news-sentiment' },
  'macro-calendar': { shape: 'circle', emoji: '🐉', colorToken: '--mi-badge-macro-calendar' },
  'etf-flows': { shape: 'circle', emoji: '🐰', colorToken: '--mi-badge-etf-flows' },
  'open-interest': { shape: 'circle', emoji: '🐶', colorToken: '--mi-badge-open-interest' },
  capital: { shape: 'circle', emoji: '🐐', colorToken: '--mi-badge-capital' },
  'funding-rate': { shape: 'circle', emoji: '🐍', colorToken: '--mi-badge-funding-rate' },
  'fear-greed': { shape: 'circle', emoji: '🐯', colorToken: '--mi-badge-fear-greed' },
  'ust-rates': { shape: 'circle', emoji: '🐷', colorToken: '--mi-badge-ust-rates' }
} as const satisfies Record<(typeof moduleSignalPolicy.modules)[number], AnalysisPosterBadge>)

export const analysisPosterNonModuleBadges = Object.freeze({
  // 盘口与读者重跑是「人/时钟」叫的，不是模块自己判出来的：方框区分。
  scheduledOpen: { shape: 'square', emoji: '🐴', colorToken: '--mi-badge-session' },
  readerRerun: { shape: 'square', emoji: '🐔', colorToken: '--mi-badge-manual' },
  // 判不出来源：虚线圈 + 牛（牛不能挨着会出方向的结论）。
  unknown: { shape: 'dashed', emoji: '🐮', colorToken: '--mi-badge-unknown' }
} as const satisfies Record<AnalysisPosterNonModuleKey, AnalysisPosterBadge>)

export type AnalysisPosterBadgeKey = keyof typeof analysisPosterModuleBadges | AnalysisPosterNonModuleKey

/**
 * 一次运行该用哪枚徽记：先按模块 id 取，再按非模块触发方式取，都不认就是「来源未知」。
 *
 * 认不出的**不猜**：猜出来的徽记会让读者以为这条结论来自某个它其实没看的东西——与触发来源
 * 那一行的规矩同一条。
 */
export function analysisPosterBadgeFor(input: Readonly<{ moduleId?: string; category?: string }>): AnalysisPosterBadge {
  if (input.moduleId !== undefined) {
    const byModule = (analysisPosterModuleBadges as Readonly<Record<string, AnalysisPosterBadge | undefined>>)[input.moduleId]
    if (byModule !== undefined) return byModule
  }
  if (input.category !== undefined) {
    const byCategory = (analysisPosterNonModuleBadges as Readonly<Record<string, AnalysisPosterBadge | undefined>>)[input.category]
    if (byCategory !== undefined) return byCategory
  }
  return analysisPosterNonModuleBadges.unknown
}
/**
 * 分类 → 模块 id 的**唯一一对一**那几档。
 *
 * 只收能一一对应的：`funds`（资金面 / 市场资金流）与 `perpetualPosition`（持仓 / 费率）各有
 * 两个模块，只凭分类分不出，它们只能靠信号键里的模块 id；宁可回「来源未知」也不猜一个。
 * `ratePath` 今天不产运行，等它升格为独立模块再补。
 */
const CATEGORY_MODULE: Readonly<Partial<Record<TriggerOriginCategory, string>>> = Object.freeze({
  marketStatus: 'market-state',
  keySentiment: 'news-sentiment',
  treasuryYield: 'ust-rates',
  fearGreed: 'fear-greed',
  macroRelease: 'macro-calendar'
})

/** 一次运行该用哪枚徽记，连同它的分类名（分类名决定「昵称」那一列写什么）。 */
export type AnalysisPosterBadgeForRun = Readonly<{
  badge: AnalysisPosterBadge
  category: TriggerOriginCategory
}>

/**
 * 时间轴 / 结论卡 / 详情**唯一**的取徽记入口：先由 `triggerOriginOf` 判出这次运行为什么跑，
 * 再按模块 id（信号键）或非模块触发方式取生肖。
 *
 * `triggerKey` 缺席时返回 `undefined`：**「这条记录没带」不是「认不出」**——没带就不贴徽记，
 * 不拿「来源未知」的牛去顶替，否则读者会以为判过了、判不出。
 */
export function analysisPosterBadgeForRun(triggerKey: string | undefined): AnalysisPosterBadgeForRun | undefined {
  if (triggerKey === undefined) return undefined
  const origin = triggerOriginOf(triggerKey)
  if (origin === undefined) return undefined
  const moduleId = origin.moduleId ?? CATEGORY_MODULE[origin.category]
  return { badge: analysisPosterBadgeFor({ ...(moduleId === undefined ? {} : { moduleId }), category: origin.category }), category: origin.category }
}
