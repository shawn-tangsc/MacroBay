import { createNewsAnalysisLine } from '@capabilities/intelligence'
import { productSourceCatalogReader } from '../application/sourceRegistryPorts'
import { sourceAgentIdOfRun } from './analysisSourceAgent'
import { analysisModelVocabulary } from './analysisModelVocabulary'

export type { NewsAnalysisLine, NewsAnalysisLineOptions, NewsAnalysisPersistDeps } from '@capabilities/intelligence'

/** 产品装配侧注入完整词表、来源目录与角色映射；能力包只接收端口。 */
export const newsAnalysisLine = createNewsAnalysisLine({
  catalog: productSourceCatalogReader,
  vocabulary: analysisModelVocabulary,
  sourceAgentIdOfRun
})
