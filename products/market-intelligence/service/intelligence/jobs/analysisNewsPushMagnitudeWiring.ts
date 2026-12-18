import type { AnalysisLinePersistDeps } from '../analysis/analysisLineRegistry'
import { readNewsMagnitudeOf, readNewsMagnitudeOfMaterials, type NewsMagnitudeStore } from '@capabilities/intelligence'
import type { NewsMagnitude } from '@capabilities/intelligence'
import { readNewsMaterialsOf, type NewsMaterialStore, type NewsMaterials } from '@capabilities/intelligence'
import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'
import { notifyNewsArrival, type NewsArrivalNoticeInput } from '@capabilities/intelligence'
import { createNewsSentimentNotificationEvent } from '../news-sentiment/newsSentimentPortAdapters'

/**
 * 判读推送的门槛读口——装配根那一行（用户 2026-12-13）。
 *
 * 单独成模块只为一件事：`registerMarketAnalysisRuntime` 与 `intelligenceModuleRuntimes` 都贴着
 * 体积门禁（前者到基线、后者到 500 行），而这里要包一个「每次现取当前 store」的门面。
 *
 * 为什么门面要现取：评分库会被重建换实例（`newsSentimentExposure.store` 会被替换），
 * 缓存构造那一刻的指针，重建之后殿行就永远读不到量级——这类「第一次好用、之后永远空」的坑
 * 在 `newsJudgementOf` 那里已经踩过一次。
 */
export type NewsPushMagnitudeOf = AnalysisLinePersistDeps['newsPushMagnitudeOf']

export function createNewsPushMagnitudeOf(storeOf: () => NewsMagnitudeStore | undefined): NewsPushMagnitudeOf {
  return (query) => {
    const store = storeOf()
    if (store === undefined) return undefined
    return readNewsMagnitudeOf(store, query)
  }
}

export type { NewsMagnitude }

/**
 * 殿详情投影用的「按 itemId 读量级」：门面同样**每次现取 store**——评分库重建会换实例，
 * 缓存构造那一刻的指针，重建之后详情就永远没有量级（与推送那条同一个坑）。
 *
 * readNewsMagnitudeOf 的 eventGroupId 是推送口的入参；详情只有 itemId，传空串不参与计算。
 */
export function createNewsDetailMagnitudeOf(
  storeOf: () => NewsMagnitudeStore | undefined
): (itemId: string) => NewsMagnitude | undefined {
  return (itemId) => {
    const store = storeOf()
    if (store === undefined) return undefined
    return readNewsMagnitudeOf(store, { eventGroupId: '', itemId })
  }
}

/** 量级改由申猴第一问打分后（2026-12-16），详情优先读素材表里的解释行，读不到回落旧评分库。 */
export function createMaterialFirstMagnitudeOf(
  newsMaterials: NewsMaterialStore | undefined,
  fallback?: (itemId: string) => NewsMagnitude | undefined
): (itemId: string) => NewsMagnitude | undefined {
  return (itemId) => {
    if (newsMaterials !== undefined) {
      try {
        const fromMaterials = readNewsMagnitudeOfMaterials(readNewsMaterialsOf(newsMaterials, itemId))
        if (fromMaterials !== undefined) return fromMaterials
      } catch { /* 素材表读不到 → 回落旧读口，不把详情画成「没有评分」 */ }
    }
    return fallback?.(itemId)
  }
}

/**
 * 到达提醒的读口（2026-12-19，产品经理裁定「该发」后的触发点搬迁）。
 *
 * 量级**只从素材表读**（`news_material`，判读第一问的清单五项）：`record.impactGrade` 全仓没有写入点，
 * 读它恒为 `undefined`——这正是到达提醒此前「恒不触发」的原因，因此这里**不回落** `strength` 也不读旧字段。
 *
 * 失败语义：素材库没打开、读的时候抛了、素材里没有量级 → **一律不弹**。
 * 说不清「这条有多大」的提醒不该发；发失败也不许把一次成功的判读算失败（`notifyNewsArrival` 内已吞）。
 *
 * `newsMaterials` 是门面不是实例：评分/素材库会重建换实例，缓存构造那一刻的指针会变成「第一次好用、之后永远空」。
 */
export type NewsArrivalFromMaterials = (notice: NewsArrivalNoticeInput) => Promise<void>

export function createNewsArrivalNotifier(input: Readonly<{
  newsMaterials: () => NewsMaterialStore | undefined
  submit: ((request: NotificationSubmitRequest) => Promise<unknown>) | undefined
}>): NewsArrivalFromMaterials {
  return async (notice) => {
    const store = input.newsMaterials()
    if (store === undefined) return
    let materials: NewsMaterials | undefined
    try {
      materials = readNewsMaterialsOf(store, notice.itemId)
    } catch {
      return
    }
    await notifyNewsArrival(
      input.submit,
      notice,
      readNewsMagnitudeOfMaterials(materials),
      createNewsSentimentNotificationEvent()
    )
  }
}

/**
 * 判读素材的写口（2026-12-19 到达提醒「只发首次」）：返回**写入侧的事实**——
 * `true` = 这次是该 `itemId` 的第一次 interpretation 侧写入；`false` = 此前已有过。
 *
 * 判据是「此前有没有过 interpretation 侧行」，不是「此前有没有量级」：第一次没量级、
 * 第二次补出量级也不能当成新到达。**不查通知表**——那是结果，不是「这条新闻是否已判读过」的事实。
 * 抽成工厂只为体积门禁（装配文件在基线上，只能变小）。
 */
export function createNewsMaterialWriter(
  store: NewsMaterialStore
): NonNullable<AnalysisLinePersistDeps['recordNewsMaterials']> {
  return (rows) => {
    const itemId = rows[0]?.itemId
    if (itemId === undefined) return false
    const first = !store.listByItem(itemId).some(row => row.source === 'interpretation')
    store.append(rows)
    return first
  }
}
