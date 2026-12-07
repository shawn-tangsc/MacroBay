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
import { setDshProcessAccess } from '../dsh/dshProcessAccess'
import { createDshInvocationPort, type DshInvocationPort } from '../dsh/dshInvocationPort'
import type { DshEnsureOutcome, DshProcessState } from '../dsh/dshEnsureRunning'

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

/**
 * 拉起 DSH 前，把**回环地址**那批旧票从**持久会话**里清掉一次。
 *
 * 用户 2026-12-08 06:0x：`127.0.0.1` 名下有 71 张 `dsh-auth-*`（每次 DSH 启动新增一张，
 * cookie 按域名而不是按端口存），合计约 16 KB，`getPlatformFetch()` 每次整包带上 → 服务端 431：
 * 端口、花名册、频道应答全被拒，分析的消息也进不去。内嵌视图那份 12-07 就修了
 * （独立内存分区 + 每次 loadURL 前清理），主进程这条用的是**持久**会话，一直没人清。
 *
 * **只清一次**：清完由新进程重新发一张票；每次都清会把当前实例正在用的那张一起删掉。
 * 只碰回环地址，别的站点登录态一枚都不动（见 `clearLoopbackCookies`）。
 */
export function createLoopbackCookieSweepOnce(input: Readonly<{
  clear: () => Promise<number>
  log: (event: string, fields: Record<string, unknown>) => void
}>): () => Promise<void> {
  let swept: Promise<void> | undefined
  return () => {
    swept ??= input.clear()
      .then((removed) => { input.log('bypass-embed.dsh-cookie-sweep', { removed }) })
      .catch(() => undefined)
    return swept
  }
}

/** 拉起进程 = 先清一次旧票，再 `start()`（幂等由 `start` 自己保证）。 */
export function createDshStarter(input: Readonly<{
  start: () => Promise<DshProcessState>
  sweep: () => Promise<void>
}>): () => Promise<DshProcessState> {
  return async () => {
    await input.sweep()
    return input.start()
  }
}

/** 登记平台访问口：日报、分析作者、自检都从这里取「现在能不能用 DSH」，不 import 装配文件。 */
export function registerBypassEmbedDshAccess(input: Readonly<{
  start: () => Promise<DshProcessState>
  dshHome: string
  fetchImpl: typeof fetch
}>): void {
  setDshProcessAccess({ start: input.start, dshHome: input.dshHome, fetchImpl: input.fetchImpl })
}
