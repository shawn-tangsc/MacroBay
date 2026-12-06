import { useEffect, useRef, useState } from 'react'

import {
  normalizeLocalMcpStatus,
  readLocalMcpBridge,
  type LocalMcpBridge,
  type LocalMcpStatus
} from './localMcpBridge'

/**
 * 这一屏的读取与写入状态机。
 *
 * 初值是 `loading`，**不是终态**：首帧画「读不到」或「未启用」都会先撒一次谎
 * （`check:async-initial-state` 守的就是这一条）。四个终态分别是：
 *
 * ```
 * ready      拿到了主进程的现状
 * not-wired  这三条 IPC 还没接（打包线接线之前就是这一档）——不给动作
 * error      桥在、但这回没读到——给重试
 * ```
 *
 * 写入的三条规矩（照着通知那屏的「开关存上才亮」）：
 * - 开关的 `checked` 只认主进程回的现状，**不在本地先翻转**；
 * - 写失败时数据不动、单独给一句 `writeFailed`，不把内部码念给读者；
 * - 重置令牌成功时**用回执里的现状**，不再猜「应该是换了」。
 */
export type LocalMcpViewState =
  | { status: 'loading' }
  | { status: 'not-wired' }
  | { status: 'error' }
  | { status: 'ready'; data: LocalMcpStatus }

export type LocalMcpSettings = {
  state: LocalMcpViewState
  writeFailed: boolean
  resetFailed: boolean
  resetDone: boolean
  busy: boolean
  reload: () => Promise<void>
  setEnabled: (enabled: boolean) => Promise<void>
  resetToken: () => Promise<void>
}

/**
 * `client` 只在测试里传：`undefined` = 去 `window.platform` 取，`null` = 明确按「没接线」渲染。
 * 两种写法不能合并——「没接线」是这一屏必须能被看见的一个状态，不是取不到时的兜底。
 */
export function useLocalMcpSettings(client?: LocalMcpBridge | null): LocalMcpSettings {
  const bridgeRef = useRef<LocalMcpBridge | null | undefined>(client)
  if (bridgeRef.current === undefined) bridgeRef.current = readLocalMcpBridge()
  const bridge = bridgeRef.current

  const [state, setState] = useState<LocalMcpViewState>({ status: 'loading' })
  const [writeFailed, setWriteFailed] = useState(false)
  const [resetFailed, setResetFailed] = useState(false)
  const [resetDone, setResetDone] = useState(false)
  const [busy, setBusy] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  async function readOnce(active: LocalMcpBridge | null): Promise<void> {
    if (active === null) {
      setState({ status: 'not-wired' })
      return
    }
    try {
      const data = normalizeLocalMcpStatus(await active.getStatus())
      setState(data === null ? { status: 'error' } : { status: 'ready', data })
    } catch {
      setState({ status: 'error' })
    }
  }

  useEffect(() => {
    void readOnce(bridge)
    // 桥在组件生命周期里不会变（preload 要么有要么没有），所以只读一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function applyWrite(run: () => Promise<unknown>): Promise<void> {
    if (bridge === null) return
    setBusy(true)
    try {
      const next = normalizeLocalMcpStatus(await run())
      if (next !== null) {
        setState({ status: 'ready', data: next })
      } else {
        // 写成功了但回的现状认不出：宁可再读一次，也不拿半份数据上屏。
        await readOnce(bridge)
      }
      setWriteFailed(false)
    } catch {
      setWriteFailed(true)
    } finally {
      if (mountedRef.current) setBusy(false)
    }
  }

  return {
    state,
    writeFailed,
    resetFailed,
    resetDone,
    busy,
    reload: async () => {
      await readOnce(bridge)
    },
    setEnabled: async (enabled: boolean) => {
      setWriteFailed(false)
      await applyWrite(() => (bridge === null ? Promise.resolve(null) : bridge.setEnabled(enabled)))
    },
    resetToken: async () => {
      setResetFailed(false)
      setResetDone(false)
      if (bridge === null) return
      setBusy(true)
      try {
        const next = normalizeLocalMcpStatus(await bridge.resetToken())
        if (next !== null) setState({ status: 'ready', data: next })
        else await readOnce(bridge)
        setResetDone(true)
      } catch {
        setResetFailed(true)
      } finally {
        if (mountedRef.current) setBusy(false)
      }
    }
  }
}