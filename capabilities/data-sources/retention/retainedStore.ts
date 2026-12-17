import type { BarRetentionCutoffs } from './barRetention'

export type MarketHistoryRetentionResult = Readonly<{ thinned: number; deleted: number; ledgerDeleted?: number; triggerLedgerDeleted?: number; bytesBefore?: number; bytesAfter?: number; oldestKeptAtMs: number | null; capped?: boolean }>

export type RetainedStore = Readonly<{
  retention: (input: Readonly<{ atMs: number; cutoffs: BarRetentionCutoffs }>) => MarketHistoryRetentionResult
  note: (key: string, value: string) => void
}>
