import type { IntelligenceItem } from '../schema/intelligenceItem'
import type { NewsSentimentQuery, NewsSentimentRecord } from '../schema/newsSentiment'
import type { NewsSentimentView } from '../contracts/newsSentimentUiContracts'
import type { NewsWorkLogJudgement } from '../contracts/newsWorkLogContent'
import { configuredIntelligenceRuntime } from '../analysis/intelligenceRuntime'
import { postNewsReadPort, type NewsPostReadPort } from '../news-sentiment/postNewsReadPort'
import { decideItemTriggerSeverity, isNewsSeveritySource } from '../analysis/analysisItemSeverity'
import {
  createIntelligenceReadPort,
  type IntelligenceReadPort,
  type IntelligenceReadPortInput
} from './intelligenceReadPort'

/**
 * intelligence 的进程内公开读口对象（§4.1.20.2，manifest `readPorts` 指向这里）。
 *
 * 查询类方法由 `configureIntelligenceReadPorts(input)` 装配（流水线、源目录与来源覆盖策略由
 * 平台/产品装配注入；未配置时显式抛错，不答成空数据）。分析钩子读口复用已配置的运行时读口。
 */
export type IntelligenceReadPorts = Readonly<{
  querySentimentSnapshot: IntelligenceReadPort['querySentimentSnapshot']
  querySentimentSeries: IntelligenceReadPort['querySentimentSeries']
  queryRelatedEvents: IntelligenceReadPort['queryRelatedEvents']
  queryImpactTimeline: IntelligenceReadPort['queryImpactTimeline']
  getEvidenceExcerpt: IntelligenceReadPort['getEvidenceExcerpt']
  getSourceHealth: IntelligenceReadPort['getSourceHealth']
  queryNewsSentiment: (input: NewsSentimentQuery) => Promise<NewsSentimentView>
  listItems: () => readonly IntelligenceItem[]
  listRevisions: () => readonly Readonly<{ itemId: string; detectedAt: string }>[]
  listLatestNewsSentiment: (itemId: string, asOf: string) => NewsSentimentRecord | undefined
  newsJudgementOf: (itemId: string) => NewsWorkLogJudgement | undefined
  decideItemTriggerSeverity: typeof decideItemTriggerSeverity
  isNewsSeveritySource: typeof isNewsSeveritySource
  /** 发帖线读口（we-media 经 `ports.readPorts.get('intelligence')` 取；实现仍是本包 `postNewsReadPort`）。 */
  postNewsReadPort: NewsPostReadPort
}>

let configuredReadPort: IntelligenceReadPort | undefined

/** 平台装配/能力 configure 在启动时绑定一次；传 `undefined` 只供用例清理。 */
export function configureIntelligenceReadPorts(input: IntelligenceReadPortInput | undefined): void {
  configuredReadPort = input === undefined ? undefined : createIntelligenceReadPort(input)
}

export function intelligenceReadPortsConfigured(): boolean {
  return configuredReadPort !== undefined
}

function requireReadPort(): IntelligenceReadPort {
  if (configuredReadPort === undefined) throw new Error('intelligence-read-port-unconfigured')
  return configuredReadPort
}

export const querySentimentSnapshot: IntelligenceReadPorts['querySentimentSnapshot'] = async (input) =>
  requireReadPort().querySentimentSnapshot(input)
export const querySentimentSeries: IntelligenceReadPorts['querySentimentSeries'] = async (input) =>
  requireReadPort().querySentimentSeries(input)
export const queryRelatedEvents: IntelligenceReadPorts['queryRelatedEvents'] = async (input) =>
  requireReadPort().queryRelatedEvents(input)
export const queryImpactTimeline: IntelligenceReadPorts['queryImpactTimeline'] = async (input) =>
  requireReadPort().queryImpactTimeline(input)
export const getEvidenceExcerpt: IntelligenceReadPorts['getEvidenceExcerpt'] = async (input) =>
  requireReadPort().getEvidenceExcerpt(input)
export const getSourceHealth: IntelligenceReadPorts['getSourceHealth'] = async (input) =>
  requireReadPort().getSourceHealth(input)

export const queryNewsSentiment = async (input: NewsSentimentQuery): Promise<NewsSentimentView> => {
  const query = configuredIntelligenceRuntime()?.reads.queryNewsSentiment
  if (query !== undefined) return query.query(input)
  return {
    state: 'unavailable',
    asOf: input.asOf,
    generatedAt: new Date().toISOString(),
    window: input.window,
    items: [],
    caveats: []
  }
}

export const listItems: IntelligenceReadPorts['listItems'] = () =>
  configuredIntelligenceRuntime()?.reads.listItems() ?? []
export const listRevisions: IntelligenceReadPorts['listRevisions'] = () =>
  configuredIntelligenceRuntime()?.reads.listRevisions() ?? []
export const listLatestNewsSentiment: IntelligenceReadPorts['listLatestNewsSentiment'] = (itemId, asOf) =>
  configuredIntelligenceRuntime()?.reads.latestNewsSentiment(itemId, asOf)
export const newsJudgementOf: IntelligenceReadPorts['newsJudgementOf'] = (itemId) =>
  configuredIntelligenceRuntime()?.reads.newsJudgementOf?.(itemId)

export const intelligenceReadPorts: IntelligenceReadPorts = Object.freeze({
  querySentimentSnapshot,
  querySentimentSeries,
  queryRelatedEvents,
  queryImpactTimeline,
  getEvidenceExcerpt,
  getSourceHealth,
  queryNewsSentiment,
  listItems,
  listRevisions,
  listLatestNewsSentiment,
  newsJudgementOf,
  decideItemTriggerSeverity,
  isNewsSeveritySource,
  postNewsReadPort
})
