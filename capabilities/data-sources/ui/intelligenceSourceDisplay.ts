import type {
  IntelligenceExecutionMode,
  IntelligenceSourceAdapterType,
  IntelligenceSourceDefinition
} from '@capabilities/data-sources'
type StringLabelMap = Partial<Record<string, string>>

export type IntelligenceSourcesDisplayLabels = Readonly<{
  sources: object
  adapters: object
  executionModes: object
  readiness: Readonly<{ statuses: object }>
  layers: object
}>

export function intelligenceSourceDisplayName(
  definition: IntelligenceSourceDefinition,
  labels: Pick<IntelligenceSourcesDisplayLabels, 'sources'>
): string {
  return intelligenceSourceLabelById(definition.sourceId, labels, definition.displayName)
}

export function intelligenceSourceLabelById(
  sourceId: string,
  labels: Pick<IntelligenceSourcesDisplayLabels, 'sources'>,
  fallback?: string
): string {
  return readLabel(labels.sources as StringLabelMap, sourceId) ?? fallback ?? sourceId
}

export function intelligenceAdapterLabel(
  adapterType: IntelligenceSourceAdapterType,
  labels: Pick<IntelligenceSourcesDisplayLabels, 'adapters'>
): string {
  return readLabel(labels.adapters as StringLabelMap, adapterType) ?? adapterType
}

export function intelligenceExecutionModeLabel(
  executionMode: IntelligenceExecutionMode,
  labels: Pick<IntelligenceSourcesDisplayLabels, 'executionModes'>
): string {
  return readLabel(labels.executionModes as StringLabelMap, executionMode) ?? executionMode
}

export function intelligenceReadinessLabel(
  readiness: NonNullable<IntelligenceSourceDefinition['readiness']>,
  labels: IntelligenceSourcesDisplayLabels['readiness']
): string {
  return readLabel(labels.statuses as StringLabelMap, readiness) ?? readiness
}

export function intelligenceLayerLabel(
  layer: IntelligenceSourceDefinition['intelligenceLayer'],
  labels: IntelligenceSourcesDisplayLabels['layers']
): string {
  if (!layer) return '—'
  return readLabel(labels as StringLabelMap, layer) ?? layer
}

function readLabel(labels: StringLabelMap, key: string): string | undefined {
  return labels[key]
}
