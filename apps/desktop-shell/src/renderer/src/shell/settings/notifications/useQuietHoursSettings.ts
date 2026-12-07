import { useEffect, useRef, useState } from 'react'

/**
 * 免打扰时段的读写与**校验判据**（用户 2026-12-07：默认关闭、不许有预设窗口）。
 *
 * 这一层是纯判定 + 一次读写，不画东西：判据要能被用例单独钉住，界面只负责把它显示出来。
 *
 * 三条与「表单直觉」相反、但必须这样的规则：
 *
 * - **开着却没填全 → 一个字都不写**。写进去等于存了一个没有窗口的开启状态，界面说「开着」、
 *   运行时什么也不挡，是最坏的一种假象。
 * - **起止相同 → 按关闭写**。运行时本来就把 `22:00–22:00` 判成「不在窗口内」，
 *   界面若还显示开启，就和实际行为相反。
 * - **关着时不回落默认窗口**。读者关掉它之后又被 `22:00–08:00` 顶回去，等于「关不掉」。
 */
export type QuietHoursValue = {
  enabled: boolean
  startLocalTime: string
  endLocalTime: string
}

export type QuietHoursClient = {
  /** `window.platform.settings.get()`：整份应用设置，这里只取 `notifications.quietHours`。 */
  getSettings?: () => Promise<unknown>
  /** `window.platform.settings.update()`：只交 `notifications.quietHours` 一处，其余字段主进程按现状补。 */
  updateSettings?: (patch: { notifications: { quietHours: QuietHoursValue } }) => Promise<unknown>
}

export type QuietHoursState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; value: QuietHoursValue }

/** 提示是**闭集**：界面上会出现哪几句，在这里就能数清。 */
export type QuietHoursNotice = 'incomplete' | 'collapsed' | 'write-failed'

/** `HH:MM`，24 小时制；`<input type="time">` 产出的就是它。 */
const QUIET_HOURS_TIME = /^([01][0-9]|2[0-3]):[0-5][0-9]$/

export const EMPTY_QUIET_HOURS: QuietHoursValue = {
  enabled: false,
  startLocalTime: '',
  endLocalTime: ''
}

export function isQuietHoursTime(value: string): boolean {
  return QUIET_HOURS_TIME.test(value)
}

export type QuietHoursDecision =
  | { kind: 'persist'; value: QuietHoursValue }
  /** 开着但起止没填全：不写，界面要明说「还没生效」。 */
  | { kind: 'incomplete' }
  /** 起止相同：按关闭写，界面同时把开关收回去。 */
  | { kind: 'collapsed'; value: QuietHoursValue }

export function decideQuietHours(value: QuietHoursValue): QuietHoursDecision {
  const startOk = isQuietHoursTime(value.startLocalTime)
  const endOk = isQuietHoursTime(value.endLocalTime)
  if (!value.enabled) {
    // 关着：保留已填的值当「上次填过什么」，但判定只看 `enabled`。
    return {
      kind: 'persist',
      value: {
        enabled: false,
        startLocalTime: startOk ? value.startLocalTime : '',
        endLocalTime: endOk ? value.endLocalTime : ''
      }
    }
  }
  if (!startOk || !endOk) return { kind: 'incomplete' }
  if (value.startLocalTime === value.endLocalTime) {
    return {
      kind: 'collapsed',
      value: { enabled: false, startLocalTime: value.startLocalTime, endLocalTime: value.endLocalTime }
    }
  }
  return {
    kind: 'persist',
    value: {
      enabled: true,
      startLocalTime: value.startLocalTime,
      endLocalTime: value.endLocalTime
    }
  }
}

/**
 * 从 `settings.get()` 的返回里取这一段。**任何不认识的形状都按「没设置」**——
 * 读不到就按关闭处理，绝不拿默认窗口顶上（用户口径：不允许默认 22:00–08:00）。
 */
export function readQuietHours(raw: unknown): QuietHoursValue {
  if (typeof raw !== 'object' || raw === null) return EMPTY_QUIET_HOURS
  const notifications = (raw as { notifications?: unknown }).notifications
  if (typeof notifications !== 'object' || notifications === null) return EMPTY_QUIET_HOURS
  const quietHours = (notifications as { quietHours?: unknown }).quietHours
  if (typeof quietHours !== 'object' || quietHours === null) return EMPTY_QUIET_HOURS
  const candidate = quietHours as { enabled?: unknown; startLocalTime?: unknown; endLocalTime?: unknown }
  const start = typeof candidate.startLocalTime === 'string' ? candidate.startLocalTime : ''
  const end = typeof candidate.endLocalTime === 'string' ? candidate.endLocalTime : ''
  return {
    enabled: candidate.enabled === true,
    startLocalTime: isQuietHoursTime(start) ? start : '',
    endLocalTime: isQuietHoursTime(end) ? end : ''
  }
}

export type QuietHoursSettings = {
  state: QuietHoursState
  notice: QuietHoursNotice | null
  reload: () => void
  /** 界面每次改动都走这里：判定 → 需要写才写 → 写失败回到上一次存上的值。 */
  change: (next: QuietHoursValue) => Promise<void>
}

export function useQuietHoursSettings(client: QuietHoursClient): QuietHoursSettings {
  const [state, setState] = useState<QuietHoursState>({ status: 'loading' })
  const [notice, setNotice] = useState<QuietHoursNotice | null>(null)
  const [nonce, setNonce] = useState(0)
  /** 上一次**真的存上**的值：写失败时回到它，不留一个界面上改了、库里没改的开关。 */
  const savedRef = useRef<QuietHoursValue>(EMPTY_QUIET_HOURS)

  useEffect(() => {
    let alive = true
    setState({ status: 'loading' })
    const read = async (): Promise<void> => {
      try {
        const raw = await client.getSettings?.()
        if (!alive) return
        if (raw === undefined) {
          // 没有这个方法（旧构建 / preload 没接）：不是「没设置」，是读不到。
          setState({ status: 'error' })
          return
        }
        const value = readQuietHours(raw)
        savedRef.current = value
        setState({ status: 'ready', value })
      } catch {
        if (alive) setState({ status: 'error' })
      }
    }
    void read()
    return () => {
      alive = false
    }
  }, [client, nonce])

  async function change(next: QuietHoursValue): Promise<void> {
    const decision = decideQuietHours(next)
    if (decision.kind === 'incomplete') {
      // 不写：界面上把开关留着，但明说还没生效（见 notice）。
      setState({ status: 'ready', value: next })
      setNotice('incomplete')
      return
    }
    setState({ status: 'ready', value: decision.value })
    setNotice(decision.kind === 'collapsed' ? 'collapsed' : null)
    try {
      const result = await client.updateSettings?.({ notifications: { quietHours: decision.value } })
      if (result === undefined) {
        setState({ status: 'ready', value: savedRef.current })
        setNotice('write-failed')
        return
      }
      savedRef.current = decision.value
    } catch {
      setState({ status: 'ready', value: savedRef.current })
      setNotice('write-failed')
    }
  }

  return {
    state,
    notice,
    reload: () => setNonce((current) => current + 1),
    change
  }
}