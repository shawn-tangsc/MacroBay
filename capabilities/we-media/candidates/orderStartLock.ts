/**
 * §9.14 进程内起单单飞锁：按钮、频道 A、频道 B 共用（右键按候选 CAS + UI 按卡在途，不占此锁）。
 * 锁被占 → busy，绝不静默或另起一单。
 */
let held = false

export function tryAcquireOrderStartLock(): boolean {
  if (held) return false
  held = true
  return true
}

export function releaseOrderStartLock(): void {
  held = false
}

export function orderStartLockHeld(): boolean {
  return held
}

/** 用例用：清空锁状态。 */
export function forgetOrderStartLockForTest(): void {
  held = false
}
