import { Notification } from 'electron'

import type { DesktopNotificationPermission } from '../contracts/notificationContracts'

/** 已解析成读者语言的文案；适配器不认键，也不认记录形状。 */
export type DesktopNotificationText = { title: string; body?: string }

/** 弹一次的结果：`ok:false` 必须带原因，调用方（运行时）据此记 `failed` 并提交「桌面通知没有弹出来」。 */
export type DesktopNotificationShowResult = { ok: boolean; reason?: string }

export type DesktopNotificationAdapter = {
  /** 只有「系统能回答授没授权」时才返回 granted/denied；查不到一律 unknown，不许拿支持性冒充授权。 */
  readPermission: () => Promise<DesktopNotificationPermission>
  show: (text: DesktopNotificationText) => Promise<DesktopNotificationShowResult>
}

/**
 * 等系统回话的上限（毫秒）。
 *
 * `show()` 是同步的、没有返回值，**交出去不等于弹出来了**。macOS 从 Electron 42 起改用 UNNotification：
 * 未签名的应用系统会拒收，并且**只在 `failed` 事件里说**——不监听它就等于「哑了还不知道」。
 * `show` / `failed` 两个事件都只在 darwin/win32 有（正是我们发的两个平台），所以：
 *  - 先收到 `failed` → 如实报失败（运行时据此提交 `platform.desktop.blocked`，读者能看到「没有弹出来」）；
 *  - 先收到 `show`   → 报成功；
 *  - 两者都没来     → 报成功但带 `no-confirmation`：交出去了、没等到回话，不冒充「已弹出」也不冒充失败。
 * 选 1500ms 是为了不把投递队列拖住：正常机器上 `show` 是毫秒级，只有出问题时才会走到超时。
 */
const CONFIRMATION_TIMEOUT_MS = 1500

/** 事件里的错误原文只进记录（`delivery.desktop.reason` 不上界面），截断防止异常长的系统报错撑爆一条记录。 */
const MAX_REASON_LENGTH = 200

export function createDesktopNotificationAdapter(
  options: { confirmationTimeoutMs?: number } = {}
): DesktopNotificationAdapter {
  const timeoutMs = options.confirmationTimeoutMs ?? CONFIRMATION_TIMEOUT_MS
  return {
    async readPermission() {
      // Electron 45：`getMediaAccessStatus` 只认 microphone/camera/screen，没有通知；`Notification`
      // 的 `failed` 事件在 darwin/win32 有，但那是「这次没弹出来」，不是「读者授没授权」。
      // 所以这里**没有**可靠的授权读法——「查不到」就说查不到。
      // `Notification.isSupported()` 只说明这个平台支持通知，推不出用户已授权。
      return 'unknown'
    },
    async show(text) {
      if (!Notification.isSupported()) {
        return { ok: false, reason: 'unsupported' }
      }

      const notification = new Notification({
        title: text.title,
        ...(text.body === undefined ? {} : { body: text.body })
      })

      return await new Promise<DesktopNotificationShowResult>((resolve) => {
        let settled = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const finish = (result: DesktopNotificationShowResult) => {
          if (settled) return
          settled = true
          if (timer !== undefined) clearTimeout(timer)
          // 用可选调用：只实现了一半的宿主（含测试替身）不该让收尾路径抛错。
          notification.removeListener?.('show', onShow)
          notification.removeListener?.('failed', onFailed)
          resolve(result)
        }
        const onShow = () => finish({ ok: true })
        const onFailed = (_event: unknown, error: unknown) => {
          const detail = typeof error === 'string' && error.length > 0 ? `: ${error.slice(0, MAX_REASON_LENGTH)}` : ''
          finish({ ok: false, reason: `system-rejected${detail}` })
        }
        notification.on('show', onShow)
        notification.on('failed', onFailed)
        timer = setTimeout(() => finish({ ok: true, reason: 'no-confirmation' }), timeoutMs)
        notification.show()
      })
    }
  }
}
