import { readFile, writeFile } from 'node:fs/promises'

import type { PositioningTriggerSignatureStore } from '../signals/positioningTriggerStateGate'

/**
 * 戌狗持续状态签名的文件持久化（与 `positioning-reading-tiers.json` 同目录、同风格）。
 *
 * 一个文件里三个字段：`emitted`（producer 真正产的一般信号）、`seen`（zsh 已记的命中）与
 * `attention`（必达档滞回状态：strict/band）；
 * 写入经同一串行队列，读改写不会互相覆盖。读不到/坏文件按空 map 起（fail-open，宁可多一次，
 * 不静默丢信号）。
 */
type PositioningTriggerStateFile = Readonly<{
  asOf?: string
  emitted?: Readonly<Record<string, string>>
  seen?: Readonly<Record<string, string>>
  attention?: Readonly<Record<string, string>>
  liquidation?: Readonly<Record<string, string>>
}>

function signatureMapOf(value: unknown): Record<string, string> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === 'string') out[key] = entry
  }
  return out
}

export function createPositioningTriggerStateStore(path: string): PositioningTriggerSignatureStore {
  const readState = async (): Promise<Readonly<{
    asOf?: string
    emitted: Record<string, string>
    seen: Record<string, string>
    attention: Record<string, string>
    liquidation: Record<string, string>
  }>> => {
    try {
      const raw = await readFile(path, 'utf8')
      const parsed = JSON.parse(raw) as PositioningTriggerStateFile
      return {
        ...(typeof parsed.asOf === 'string' ? { asOf: parsed.asOf } : {}),
        emitted: signatureMapOf(parsed.emitted),
        seen: signatureMapOf(parsed.seen),
        attention: signatureMapOf(parsed.attention),
        liquidation: signatureMapOf(parsed.liquidation)
      }
    } catch {
      return { emitted: {}, seen: {}, attention: {}, liquidation: {} }
    }
  }

  let queue: Promise<void> = Promise.resolve()
  const update = <T>(
    field: 'emitted' | 'seen' | 'attention' | 'liquidation',
    updater: (current: Readonly<Record<string, string>>) => Readonly<{
      next: Readonly<Record<string, string>>
      result: T
    }>
  ): Promise<T> => {
    const run = queue.then(async () => {
      const file = await readState()
      const { next, result } = updater(file[field])
      const nextFile = { ...file, asOf: new Date().toISOString(), [field]: next }
      await writeFile(path, JSON.stringify(nextFile))
      return result
    })
    queue = run.then(() => undefined, () => undefined)
    return run
  }

  return {
    updateEmitted: updater => update('emitted', updater),
    updateSeen: updater => update('seen', updater),
    updateAttention: updater => update('attention', updater),
    updateLiquidation: updater => update('liquidation', updater)
  }
}
