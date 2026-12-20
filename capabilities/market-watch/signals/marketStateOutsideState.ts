/**
 * 市场状态状态机的持久状态（从 `service/wiring/crossAsset.ts` 的领域段迁入）。
 *
 * 急动与区间突破各有一个「上一拍是否在外面」的状态机，两者语义相同但**互不覆盖**，
 * 因此各用一个键落在 `cross_asset_meta` 的 KV 表里。键里带拍桶：只有**正好上一拍**的
 * 记录才算数，中间漏了一拍或重启后桶对不上，都当「没有历史」（见到即新）；读坏了也当
 * 没有历史——宁可多报一次，不要让一条坏记录把状态机卡死。
 */
export const MARKET_STATE_SHARP_MOVE_EXCEEDED_KEY = 'market-state.sharp-move.exceeded'
export const MARKET_STATE_RANGE_BREAK_OUTSIDE_KEY = 'market-state.range-break.outside'

export type MarketStateOutsideStateKey =
  | typeof MARKET_STATE_SHARP_MOVE_EXCEEDED_KEY
  | typeof MARKET_STATE_RANGE_BREAK_OUTSIDE_KEY

/** 状态机落库只需要这一个 KV 读写的形状（`crossAssetStore` 满足它）。 */
export type MarketStateOutsideStateNoteStore = Readonly<{
  readNote: (key: string) => string | undefined
  note: (key: string, value: string) => void
}>

/**
 * 读状态机上一拍的状态：**只认「正好上一拍」**。
 *
 * 中间漏了一拍、或重启后桶对不上，都当「没有历史」（见到即新）——不拿几小时前的状态冒充上一拍，
 * 否则重启后的第一次会永远不报。读坏了也当没有历史：宁可多报一次，不要让一条坏记录把状态机卡死。
 */
export function readOutsideState(
  raw: string | undefined,
  previousTickBucketStart: string
): Readonly<Partial<Record<string, boolean>>> {
  if (raw === undefined) return {}
  try {
    const parsed = JSON.parse(raw) as { bucket?: string; outside?: Record<string, boolean> }
    if (parsed.bucket !== previousTickBucketStart || parsed.outside === undefined) return {}
    return parsed.outside
  } catch {
    return {}
  }
}

/** 状态机持久键的读写封装：值固定是 `{ bucket, outside: { btc: true, … } }`。 */
export function createMarketStateOutsideStateStore<TLeg extends string>(
  store: MarketStateOutsideStateNoteStore,
  key: MarketStateOutsideStateKey
): Readonly<{
  readPrevious: (input: Readonly<{ previousTickBucketStart: string }>) => Readonly<Partial<Record<TLeg, boolean>>>
  write: (input: Readonly<{
    tickBucketStart: string
    outside: Readonly<Partial<Record<TLeg, boolean>>>
  }>) => void
}> {
  return Object.freeze({
    readPrevious: input =>
      readOutsideState(store.readNote(key), input.previousTickBucketStart) as Readonly<Partial<Record<TLeg, boolean>>>,
    write: input => {
      store.note(key, JSON.stringify({ bucket: input.tickBucketStart, outside: input.outside }))
    }
  })
}
