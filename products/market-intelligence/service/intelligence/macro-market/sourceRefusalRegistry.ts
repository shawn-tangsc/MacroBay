/**
 * 同一来源**被供应商永久拒绝的品种清单**（用户 2026-12-07：通知正文要列出全部被拒品种）。
 *
 * 为什么需要一份持久清单：`market-intelligence.source.symbol-not-supported` 这条通知的去重是
 * **按源**的（`sourceIssue` 键、24 小时一条）。而拒绝来自两个运行期——宏观行情（DXY 等）与跨资产指数
 * （USTEC）——每一轮只知道自己那个品种。于是 2026-12-05 那条通知只写了 DXY，USTEC 被去重**静默挡掉**，
 * 读者永远不知道套餐也不含它。
 *
 * 做法：两个运行期都往这份清单里记，发通知时读**并集**。清单落在一张 note 上（同一个 store，
 * 跨重启还在），并带两条自律：
 *
 * 1. **过期**：7 天没再被拒就掉出去——否则一个换套餐前被拒过的旧品种会永远挂在正文里；
 * 2. **上限**：最多 12 个，超出按最近一次被拒时间取新的——一份清单不该无限长。
 *
 * 正文说的是「被拒的品种」，不是「源不可用」：源本身是好的，只是套餐不覆盖这几个品种。
 */
export const sourceRefusalRegistryPolicy = Object.freeze({
  noteKey: 'realmarketapi.refusedSymbols',
  maximumSymbols: 12,
  expiryMs: 7 * 24 * 60 * 60 * 1_000
})

/** 只需要 note 读写这两个方法：宏观行情 store 与跨资产 wire 都能给。 */
export type RefusalNoteStore = Readonly<{
  readNote: (key: string) => string | undefined
  note: (key: string, value: string) => void
}>

type RefusalLedger = Record<string, Record<string, string>>

function parse(raw: string | undefined): RefusalLedger {
  if (raw === undefined || raw.trim() === '') return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const ledger: RefusalLedger = {}
    for (const [sourceId, symbols] of Object.entries(parsed as Record<string, unknown>)) {
      if (symbols === null || typeof symbols !== 'object' || Array.isArray(symbols)) continue
      const entries: Record<string, string> = {}
      for (const [symbol, at] of Object.entries(symbols as Record<string, unknown>)) {
        if (typeof at === 'string' && at.length > 0) entries[symbol] = at
      }
      ledger[sourceId] = entries
    }
    return ledger
  } catch {
    // 读坏了就当空清单：宁可少列一个品种，也不让一条坏 note 把整轮采集拖垮。
    return {}
  }
}

export type SourceRefusalRegistry = Readonly<{
  /** 记下这一轮被拒的品种，返回**该源当前**的被拒清单（已过期与超出上限的都去掉）。 */
  remember: (input: Readonly<{ sourceId: string; symbols: readonly string[]; at: string }>) => readonly string[]
  /** 该源当前的被拒清单（同样会先过期与截断）；只读，不写入。 */
  list: (input: Readonly<{ sourceId: string; at: string }>) => readonly string[]
}>

export function createSourceRefusalRegistry(store: RefusalNoteStore): SourceRefusalRegistry {
  const policy = sourceRefusalRegistryPolicy

  function live(entries: Record<string, string>, atMs: number): Record<string, string> {
    const kept: [string, string][] = []
    for (const [symbol, at] of Object.entries(entries)) {
      const then = Date.parse(at)
      if (!Number.isFinite(then) || atMs - then > policy.expiryMs) continue
      kept.push([symbol, at])
    }
    return Object.fromEntries(kept
      .sort((left, right) => right[1].localeCompare(left[1]))
      .slice(0, policy.maximumSymbols))
  }

  function list(input: Readonly<{ sourceId: string; at: string }>): readonly string[] {
    const atMs = Date.parse(input.at)
    if (!Number.isFinite(atMs)) return Object.freeze([])
    const ledger = parse(store.readNote(policy.noteKey))
    return Object.freeze(Object.keys(live(ledger[input.sourceId] ?? {}, atMs)).sort())
  }

  return {
    list,
    remember(input) {
      const atMs = Date.parse(input.at)
      if (!Number.isFinite(atMs)) return list(input)
      const ledger = parse(store.readNote(policy.noteKey))
      const merged: Record<string, string> = { ...(ledger[input.sourceId] ?? {}) }
      for (const symbol of input.symbols) if (symbol.length > 0) merged[symbol] = input.at
      const kept = live(merged, atMs)
      store.note(policy.noteKey, JSON.stringify({ ...ledger, [input.sourceId]: kept }))
      return Object.freeze(Object.keys(kept).sort())
    }
  }
}
