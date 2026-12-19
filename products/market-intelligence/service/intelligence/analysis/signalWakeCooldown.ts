import {
  decideSignalWake as platformDecideSignalWake,
  type SignalWakeCooldownPolicy,
  type SignalWakeLedgerRow
} from '@platform/ai/analysis-run/run/signalWakeCooldown'

/** 产品侧唤起窗口常量；判据机制在平台 `run/signalWakeCooldown`。 */
export const signalWakeCooldownPolicy: SignalWakeCooldownPolicy = Object.freeze({
  windowMs: 60 * 60 * 1000,
  reasonCode: 'market-state-cooldown'
})

export type { SignalWakeLedgerRow }

export function decideSignalWake(input: Readonly<{
  triggerKey: string
  now: string
  rows: readonly SignalWakeLedgerRow[]
}>): Readonly<{ wake: true }> | Readonly<{ wake: false; reasonCode: string; lastWakeAt: string }> {
  return platformDecideSignalWake(input, signalWakeCooldownPolicy)
}
