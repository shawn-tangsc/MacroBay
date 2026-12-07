/**
 * Owner: platform/desktop/main/dsh。
 *
 * 旁路装配里的 **DSH 端口工厂**：传输（host 桥）+ 调用端口 + 两条诊断出口，一处造、一处接线。
 *
 * 从 `composition/bypassEmbed.ts` 抽出来（那份文件贴着体积门禁）：这里只有接线，没有进程状态机——
 * 「起 DSH + 拿地址」仍由调用方给的 `resolveEndpoint` 负责（它自己走 `bypassEmbedProcess.start()`，
 * 幂等）。抽出来的另一个好处是这两条诊断只有一处写：
 *
 * - `bypass-embed.dsh-send`：每次发送前一行（发到哪个 bot / 会话、冷启动等了多久、成没成、失败码）。
 *   用户 2026-12-08 05:2x：消息没送进去时，日志里连「发没发出去」都查不出来。
 * - `bypass-embed.dsh-fresh-part`：开新 part 的结果（成功 / 忙 / 失败都不静默）。
 *
 * `endpoint` 只留 origin：token 在 query 里，**不进日志**。
 */
import { createDshHttpTransport } from '../dsh/dshHttpTransport'
import { createDshInvocationPort, type DshInvocationPort } from '../dsh/dshInvocationPort'
import type { DshEnsureOutcome } from '../dsh/dshEnsureRunning'

/**
 * 地址解析：**等就绪**（冷启动窗口内不把 `starting` 当「起不来」），首次 ready 时点火端口自检。
 *
 * 任何真正的 DSH 用法（频道应答、日报、分析）都会走这里，所以自检只在这一处点火——
 * 用户不开「AI（直连）」那一屏也要能自检（用户 2026-12-05）。
 */
export function createBypassEmbedDshEndpoint(input: Readonly<{
  ensureProcess: () => Promise<DshEnsureOutcome>
  onFirstReady: () => void
}>): () => Promise<DshEnsureOutcome> {
  return async () => {
    const outcome = await input.ensureProcess()
    if (outcome.state === 'ready') input.onFirstReady()
    return outcome
  }
}

export function createBypassEmbedDshPort(input: Readonly<{
  /** 取地址的三态：`not-ready` 与 `unavailable` 在传输层分开处理，不许压成一个布尔。 */
  resolveEndpoint: () => Promise<DshEnsureOutcome>
  fetchImpl: typeof fetch
  log: (event: string, fields: Record<string, unknown>) => void
}>): DshInvocationPort {
  return createDshInvocationPort({
    transport: createDshHttpTransport({
      resolveEndpoint: input.resolveEndpoint,
      fetchImpl: input.fetchImpl,
      onSend: (event) => input.log('bypass-embed.dsh-send', event)
    }),
    onFreshPart: (event) => input.log('bypass-embed.dsh-fresh-part', event)
  })
}
