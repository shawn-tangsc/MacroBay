import type { AnalysisLinePersistDeps } from '../analysis/analysisLineRegistry'
import { readNewsMagnitudeOf, type NewsMagnitudeStore } from '../news-sentiment/newsSentimentMagnitudeReader'
import type { NewsMagnitude } from '../news-sentiment/newsSentimentMagnitude'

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
