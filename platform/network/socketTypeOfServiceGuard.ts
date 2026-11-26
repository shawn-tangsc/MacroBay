import { Socket } from 'node:net'

import type { AppLogLevel } from '../observability/logging/appLog'

/**
 * Node 24 的 undici 在 `writeH1` 里对每个 HTTP/1.1 socket 无保护地调用
 * `socket.setTypeOfService(request.typeOfService)`（默认 0）标 QoS/DSCP。macOS 在部分
 * socket 状态（代理/VPN 切换、IPv6-only、连接已被对端 reset、某些防火墙姿态）下让
 * `setsockopt(IP_TOS)` 返回 EINVAL，Node 把 errno 抛成 `Error: setTypeOfService EINVAL`。
 * 这个标记是 advisory 的：socket 本身仍可用、请求仍能发出。但这个异常发生在 undici 的
 * socket 事件回调里，不在任何 `fetch` 的 promise 链上，所以业务侧 catch 不到，直接变成
 * 主进程未捕获异常 → Electron 原生错误框。
 *
 * 这里只对**这一个系统调用**做 best-effort 兜底：失败不抛、返回 socket 自身（与 Node 成功
 * 时的返回值一致），首次失败写一条结构化日志并累计次数；不碰出网地址判定、代理选择、也
 * 不 catch 任何别的网络错误。
 *
 * 来路：这不是一次观潮自身崩溃的修复。用户看到的那个原生错误框来自另一个进程；观潮主进程
 * 的模型、渠道、更新、技能等出网都走 Electron `net.fetch`（Chromium 栈），不经过 undici。
 * 会走 Node 全局 fetch 的只有一类：`@modelcontextprotocol/sdk` 的远端 MCP（sse /
 * streamableHttp）传输在调用方不注入 `fetch` 时回落到全局 fetch（本仓的
 * `mcpRuntimeServerHostFactory` 正是这样构造的），Claude 运行时的 HTTP 则在子进程里。
 * 同类调用在我们依赖里可能出现，所以提前兜住——这是防御，不是已发生的故障。
 *
 * 安装时机：必须在 `app.ts` 的模块加载期完成（早于 `app.whenReady()`）。导入阶段不发起
 * 网络请求，首个出网点都在 ready 之后：更新检查（主窗出现后延迟 15 秒）、代理生效、模型/
 * 端点探测、产品启动链，以及上面的远端 MCP 传输。安装位置见 `platform/desktop/main/app.ts`。
 */

export type SocketTypeOfServiceLog = (
  level: AppLogLevel,
  event: string,
  fields?: Record<string, unknown>
) => void

export type SocketTypeOfServiceTarget = {
  setTypeOfService?: (...args: unknown[]) => unknown
}

export type SocketTypeOfServiceGuardHandle = Readonly<{
  /** false = 当前运行时没有这个方法（老 Node / 非 Node 环境），没有可兜的东西。 */
  installed: boolean
  /** 被吞掉的失败次数；日志只在首次失败时写一条。 */
  failureCount: () => number
  /** 还原原始实现。只给用例做隔离，生产不调用。 */
  uninstall: () => void
}>

const GUARD_EVENT = 'platform.network.socket-tos-guard'
const installedByTarget = new WeakMap<object, SocketTypeOfServiceGuardHandle>()

export function installSocketTypeOfServiceGuard(options: Readonly<{
  target?: SocketTypeOfServiceTarget
  log?: SocketTypeOfServiceLog
}> = {}): SocketTypeOfServiceGuardHandle {
  const target = options.target ?? (Socket.prototype as unknown as SocketTypeOfServiceTarget)
  const existing = installedByTarget.get(target)
  if (existing) return existing

  const original = target.setTypeOfService
  if (typeof original !== 'function') {
    return Object.freeze({ installed: false, failureCount: () => 0, uninstall: () => undefined })
  }

  let failureCount = 0
  let loggedFirstFailure = false
  const wrapper = function (this: unknown, ...args: unknown[]): unknown {
    try {
      return original.apply(this, args)
    } catch (error) {
      failureCount += 1
      if (!loggedFirstFailure) {
        loggedFirstFailure = true
        // 只报一条：同一个 socket 还会反复走到这里，逐次写日志只会把 app.log 刷满。
        // 载荷只带错误事实（名称/码/syscall/截断后的消息），不带 URL、凭据或调用栈。
        options.log?.('warn', GUARD_EVENT, {
          count: failureCount,
          errorName: error instanceof Error ? error.name : typeof error,
          ...readErrorFacts(error),
          message: truncate(error instanceof Error ? error.message : String(error), 300)
        })
      }
      // Node 的实现成功时返回 `this`；失败时按 best-effort 语义把 socket 交回给调用方。
      return this
    }
  }
  target.setTypeOfService = wrapper

  const handle: SocketTypeOfServiceGuardHandle = Object.freeze({
    installed: true,
    failureCount: () => failureCount,
    uninstall: () => {
      if (target.setTypeOfService === wrapper) target.setTypeOfService = original
      installedByTarget.delete(target)
    }
  })
  installedByTarget.set(target, handle)
  return handle
}

function readErrorFacts(error: unknown): Readonly<{ errorCode?: string; errno?: number; syscall?: string }> {
  if (!error || typeof error !== 'object') return {}
  const record = error as { code?: unknown; errno?: unknown; syscall?: unknown }
  return {
    ...(typeof record.code === 'string' ? { errorCode: record.code } : {}),
    ...(typeof record.errno === 'number' ? { errno: record.errno } : {}),
    ...(typeof record.syscall === 'string' ? { syscall: record.syscall } : {})
  }
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max)}…`
}
