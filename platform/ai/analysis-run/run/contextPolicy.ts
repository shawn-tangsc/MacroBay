/**
 * How many facts one analysis context may carry, and how that budget is split between domains.
 *
 * These are running numbers, not shape: changing one changes what a context contains, never what a
 * caller compiles against.
 */
export const MARKET_ANALYSIS_CONTEXT_FACT_BUDGET = Object.freeze({
  /**
   * Share of the fact budget the macro domain may take. Providers kept filling the context with
   * routine macro rows and truncated other domains away entirely, so conclusions said they lacked
   * the numbers they needed to explain anything.
   */
  maximumMacroFacts: 90,
  /**
   * Floor under the macro ceiling: every domain keeps at least this many of its newest facts.
   * Funding carries two series (the rate and the open interest behind it), so it needs more.
   */
  minimumFactsPerDomain: Object.freeze({
    default: 6,
    funding: 12
  } as Readonly<Record<string, number>>)
} as const)
