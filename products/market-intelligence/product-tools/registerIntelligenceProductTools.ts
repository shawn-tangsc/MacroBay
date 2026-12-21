import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import type { ProductAgentToolHandlerRegistration } from '@platform/ai/product-tools/productAgentToolBootstrapContracts'

import { explainFigureTool, handleExplainFigure } from '@capabilities/intelligence'
import { handleGetMarketAnalysisContext, setMarketAnalysisContextToolReader } from '@capabilities/market-watch'
import { buildMarketAnalysisContext } from '../service/intelligence/public-query/marketAnalysisContextQuery'
import type { MarketAnalysisContextInput } from '@capabilities/briefing/browser'
import type {
  EvidenceExcerptQueryInput,
  MarketIntelligenceTimeBoundQueryInput
} from '@capabilities/intelligence/browser'

const PRODUCT_ID = 'market-intelligence'
const PROVENANCE_EXPLAIN_HANDLER_ID = `market-intelligence.${explainFigureTool.handlerKey ?? 'explain_figure'}`

function asTimeBoundInput(input: unknown): MarketIntelligenceTimeBoundQueryInput {
  return (input ?? {}) as MarketIntelligenceTimeBoundQueryInput
}

function asEvidenceInput(input: unknown): EvidenceExcerptQueryInput {
  return (input ?? {}) as EvidenceExcerptQueryInput
}

export function registerIntelligenceProductTools(
  register: (registration: ProductAgentToolHandlerRegistration) => void,
  jobRuntime: JobRuntime,
  intelligenceModule: IntelligenceModule
): void {
  const publicQueryService = () => intelligenceModule.publicQueryService

  setMarketAnalysisContextToolReader(async (input) =>
    buildMarketAnalysisContext(input as MarketAnalysisContextInput, publicQueryService()))

  register({
    productId: PRODUCT_ID,
    handlerId: 'market-intelligence.get-market-analysis-context',
    handle: (input) => handleGetMarketAnalysisContext(input)
  })

  register({
    productId: PRODUCT_ID,
    handlerId: 'market-intelligence.query-sentiment-snapshot',
    handle: async (input) => publicQueryService().querySentimentSnapshot(asTimeBoundInput(input))
  })

  register({
    productId: PRODUCT_ID,
    handlerId: 'market-intelligence.query-sentiment-series',
    handle: async (input) => publicQueryService().querySentimentSeries(asTimeBoundInput(input))
  })

  register({
    productId: PRODUCT_ID,
    handlerId: 'market-intelligence.query-related-events',
    handle: async (input) => publicQueryService().queryRelatedEvents(asTimeBoundInput(input))
  })

  register({
    productId: PRODUCT_ID,
    handlerId: 'market-intelligence.query-impact-timeline',
    handle: async (input) => publicQueryService().queryImpactTimeline(asTimeBoundInput(input))
  })

  register({
    productId: PRODUCT_ID,
    handlerId: 'market-intelligence.get-source-health',
    handle: async (input) => publicQueryService().getSourceHealth(asTimeBoundInput(input))
  })

  // 数字来源与算式（设计 144）：handler 本体在能力公开入口，这里只做产品侧注册绑定。
  register({
    productId: PRODUCT_ID,
    handlerId: PROVENANCE_EXPLAIN_HANDLER_ID,
    handle: (input) => handleExplainFigure(input)
  })

  register({
    productId: PRODUCT_ID,
    handlerId: 'market-intelligence.get-evidence-excerpt',
    handle: async (input) => publicQueryService().getEvidenceExcerpt(asEvidenceInput(input))
  })
}
