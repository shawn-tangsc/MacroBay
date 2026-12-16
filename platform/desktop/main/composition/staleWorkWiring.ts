/**
 * 死账触发点的两个入口（2026-12-12 用户定：产品读账 → 递清单给祖师爷 → 它调 update_work_status）。
 *
 * - 应用启动完成后一次（force：不看 1 小时间隔）；
 * - 祖师爷频道回合后一次（≥1 小时一次；没有死账行就不叫模型）。
 *
 * 都走平台自己的 ask 句柄（`platformAskBotHandle`），不需要新工具。
 */
import { platformAskBotHandle } from '../mcp/tools/askBotPlatformTool'
import { runStaleWorkCheck } from './staleWorkTrigger'

type Log = (event: string, fields?: Record<string, unknown>) => void

function askStaleWorkTarget(): ((goal: string) => Promise<unknown>) | null {
  const handle = platformAskBotHandle()
  if (handle === null) return null
  return (goal) => handle.ask({ botName: '祖师爷', goal })
}

export function checkStaleWorkOnStartup(log?: Log): void {
  void runStaleWorkCheck({ ask: askStaleWorkTarget(), force: true, ...(log === undefined ? {} : { log }) })
}

export function checkStaleWorkAfterChannelTurn(log?: Log): void {
  void runStaleWorkCheck({ ask: askStaleWorkTarget(), ...(log === undefined ? {} : { log }) })
}
