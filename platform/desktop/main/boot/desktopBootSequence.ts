/**
 * 引导链的「界面先上」：渲染器加载完成之后，才把通道的网络恢复放到后台跑。
 *
 * 为什么要有这一层（2026-12-16 第二次安装包黑屏）：`bootChannelRuntimes(...)` 与
 * `resumeRequested()` 都会等网络——起运行时、适配器自检、1/5/15/25 秒退避，单次 smoke 还有
 * 10 秒 × 2 超时。它们原来 `await` 在 `mainWindowHost.loadAndMount()` 之前，于是窗口一直停在
 * `about:blank`（纯黑，只剩红黄绿），日志里永远没有 `renderer-loaded`。
 *
 * 现在：渲染器先挂载，通道恢复在它落定之后才开始；失败只走一条日志回调，**绝不冒到引导链上**
 * （没人接住的 reject 会让整个引导停在原地 —— 那是第一处黑屏的同一个形状）。
 *
 * 状态诚实不靠等待：运行时起停照旧广播状态事件，界面订阅到就更新；晚重试作业
 * （`platform.channelStartupResumeRetry`）仍在，退避用尽后还会继续试。
 */
import { markBootStep } from '../../window/bootMarks'

/** 只用到 `log`：失败写一条运行日志，不另开写入器。 */
export type BootFailureLog = {
  log: (level: 'error', event: string, fields?: Record<string, unknown>) => void
}

export type WindowFirstBootOptions = {
  loadWindow: () => Promise<void>
  /** 只在 `loadWindow()` 落定之后开始；它挂住多久都不影响界面。 */
  restoreChannels: () => Promise<void>
  /** 后台恢复失败写这里（`channels.startup-restore-failed`）。写入器自己抛错也不会冒出去。 */
  log: BootFailureLog
}

export async function loadWindowThenRestoreInBackground(options: WindowFirstBootOptions): Promise<void> {
  markBootStep('window.load-mount', 'start')
  await options.loadWindow()
  markBootStep('window.load-mount', 'done')

  // 不 await：界面不等网络。`restoreInBackground` 内部吞掉一切，返回的 promise 永不 reject。
  void restoreInBackground(options)
}

async function restoreInBackground(options: WindowFirstBootOptions): Promise<void> {
  markBootStep('channels.restore', 'start')
  try {
    await options.restoreChannels()
    markBootStep('channels.restore', 'done')
  } catch (error) {
    markBootStep('channels.restore', 'failed')
    try {
      options.log.log('error', 'channels.startup-restore-failed', {
        reason: error instanceof Error ? error.message : String(error)
      })
    } catch {
      // 失败路径自己出错也不许冒出去：这里再抛就是一条没人接的 reject。
    }
  }
}
