/**
 * 产品侧薄装配：舆情服务装配已迁 `capabilities/intelligence/news-sentiment/newsSentimentServices.ts`；
 * 这里注入产品侧的源目录/覆盖端口、轮询周期解析与任务 id 前缀（能力包不持产品 id，也不 import 产品）。
 */
import {
  createNewsSentimentServices as createCapabilityServices,
  type NewsSentimentServiceDeps as CapabilityNewsSentimentServiceDeps
} from '@capabilities/intelligence'

import { resolveRuntimeConfig } from '../../../application/sourceServices'
import { createNewsSentimentSourcePorts } from './newsSentimentPortAdapters'
import { NEWS_ADMISSION_TASK_ID_PREFIX, NEWS_SENTIMENT_TASK_ID_PREFIX } from './newsSentimentScoringService'

export type NewsSentimentServiceDeps = Omit<
  CapabilityNewsSentimentServiceDeps,
  'sourcePorts' | 'resolvePollingIntervalSec' | 'taskIdPrefixes'
>

export function createNewsSentimentServices(
  store: Parameters<typeof createCapabilityServices>[0],
  deps: NewsSentimentServiceDeps
) {
  return createCapabilityServices(store, {
    ...deps,
    sourcePorts: createNewsSentimentSourcePorts(),
    resolvePollingIntervalSec: ({ definition, profile }) =>
      resolveRuntimeConfig({ definition, ...(profile === undefined ? {} : { profile }) }).pollingIntervalSec,
    taskIdPrefixes: { sentiment: NEWS_SENTIMENT_TASK_ID_PREFIX, admission: NEWS_ADMISSION_TASK_ID_PREFIX }
  })
}
