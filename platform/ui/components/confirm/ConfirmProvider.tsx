import { Modal } from 'antd'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react'

import { confirmOptions, type ModalInstance } from './confirmOptions'
import type { ConfirmProps } from './Confirm'
import { useOverlayOcclusion } from '../../shell/overlayOcclusion'

/**
 * 确认框的宿主（2026-11-02 用户报的「深色界面弹浅色确认框」）。
 *
 * 根因不是样式写错，是**渲染位置错了**：静态 `Modal.confirm` 站在 React 树外，只吃 antd 默认主题。
 * 所以确认框改由 `Modal.useModal()` 的实例渲染，`contextHolder` 放进树里——这样它吃到的是当前
 * 这棵树上的 `ConfigProvider`（主题、语言、按钮配置），深浅色与主界面一致。
 *
 * 三条写进结构、不靠评审：
 * - **宿主必须真的挂上**：`useConfirm()` 找不到 Provider 直接抛错，不静默退回静态方法。
 *   静默退回正是这个 bug 能活到今天的原因——看起来能用，颜色错了没人报错。
 * - **一个进程里可能有两个渲染根**（主窗与分离窗各自独立），所以每个根都要挂一次；
 *   分离窗那条不是冗余，它不吃主窗的 Provider，这正是这条债最早发生的地方。
 * - **遗留入口也要吃同一个实例**：`confirmAction()` 仍是三处调用点正在用的名字，它从本模块登记的
 *   实例里取，取不到同样抛错——所以「组件换了、那三处没换」的中间态不会掉回浅色框。
 */

const ConfirmContext = createContext<((props: ConfirmProps) => void) | null>(null)

/**
 * 进程内最近挂载的实例。只服务于遗留的 `confirmAction()`；
 * 新代码一律走 `useConfirm()`（它拿的是本树的那一个，不依赖「最近」这种全局状态）。
 */
let mountedInstance: ModalInstance | null = null

/** 仅供测试：断言卸载后不会留下一个已卸载的实例。 */
export function currentConfirmInstanceForTest(): ModalInstance | null {
  return mountedInstance
}

export function ConfirmProvider({ children }: { children: ReactNode }): ReactElement {
  const [modal, contextHolder] = Modal.useModal()

  // 登记给遗留入口；卸载时只有「还是自己」才清空，避免把后挂上的那个擦掉。
  useEffect(() => {
    mountedInstance = modal
    return () => {
      if (mountedInstance === modal) mountedInstance = null
    }
  }, [modal])

  /**
   * 确认框也要让原生子视图（内嵌 AI 页）让开：它走的是 antd `modal.confirm` 实例，
   * 不经过我们的 `Modal` 组件，所以在这里自己记「开着几个」。
   * 关闭时机只有两处：确认回调和取消回调——两处都注销，保证不会漏减（否则视图永远不回来）。
   */
  const [occlusionId] = useState(() => `confirm-${Math.random().toString(36).slice(2)}`)
  const [openCount, setOpenCount] = useState(0)
  useOverlayOcclusion(occlusionId, openCount > 0)

  const confirm = useCallback(
    (props: ConfirmProps) => {
      // 触发它的那颗按钮：关闭后焦点要还回去（丢失焦点 = 键盘读者丢了自己刚才在哪一行）。
      const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const options = confirmOptions(props, trigger)
      /** 一次确认只注销一次：确认、取消、afterClose 三条路都会到这儿。 */
      let settled = false
      const settle = (): void => {
        if (settled) return
        settled = true
        setOpenCount((count) => Math.max(0, count - 1))
      }
      setOpenCount((count) => count + 1)
      // 只**包一层**：`confirmOptions` 里那套「失败吞掉、焦点归还」一个字不改，否则这一笔就顺手
      // 改掉了 2026-11-02 定下的降级行为。
      modal.confirm({
        ...options,
        onOk: () => Promise.resolve(options.onOk?.()).finally(settle),
        onCancel: () => {
          try { options.onCancel?.() } finally { settle() }
        },
        afterClose: settle
      })
    },
    [modal]
  )
  const value = useMemo(() => confirm, [confirm])

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      {contextHolder}
    </ConfirmContext.Provider>
  )
}

/**
 * 取本棵树的 `confirm`。**没有 Provider 就抛错**：回落静态方法是这个 bug 的成因，不是兜底。
 */
export function useConfirm(): (props: ConfirmProps) => void {
  const confirm = useContext(ConfirmContext)
  if (confirm === null) {
    throw new Error(
      'useConfirm() must be called inside <ConfirmProvider>: without it the dialog renders outside the React tree and ignores the current theme'
    )
  }
  return confirm
}
