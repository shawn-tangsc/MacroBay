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
import { wireNewsFreshPartExperiment } from '../bypassEmbed/bypassEmbedNewsFreshPartWiring'

/**
 * 地址解析：**等就绪**（冷启动窗口内不把 `starting` 当「起不来」），首次 ready 时点火端口自检。
 *
 * 任何真正的 DSH 用法（频道应答、日报、分析）都会走这里，所以自检只在这一处点火——
 * 用户不开「AI（直连）」那一屏也要能自检（用户 2026-12-05）。
 */
/**
 * 从会话里读回这个 origin 上的 `dsh-auth-*` 票，供传输层显式携带。
 *
 * 为什么必须从会话读：token 换 cookie 的响应是 **303 + Set-Cookie**，而 Chromium 把 `Set-Cookie`
 * 列为 forbidden response header（`net.fetch` 拿到 null），跟随重定向后更是只剩 SPA 那个 200 的头。
 * 票只有被会话收下才读得回来——这就是 2026-12-08「聊天通、分析 401」的那半边。
 *
 * 同名只留一条：每次 DSH 启动发的票同名，`cookies.get` 返回的就是当前生效那张。
 */
export function createSessionAuthCookieReader(
  sessionApi: Readonly<{
    cookies: { get: (filter: { url: string }) => Promise<ReadonlyArray<{ name: string; value: string }>> }
  }>
): (url: string) => Promise<string | undefined> {
  return async (url) => {
    const cookies = await sessionApi.cookies.get({ url })
    const ticket = cookies.find((cookie) => cookie.name.startsWith('dsh-auth'))
    return ticket === undefined ? undefined : `${ticket.name}=${ticket.value}`
  }
}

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
  /**
   * 从会话里读回「这个 origin 上的 `dsh-auth-*` 票」。
   *
   * Chromium 不把 `Set-Cookie` 交给 JS，跟随 303 之后拿到的是 SPA 那个 200 的响应头，
   * 所以传输层自己读不到票 → 只能靠会话罐 → 罐里是上一个实例的旧票 → 401（2026-12-08）。
   * 主进程能从会话读，所以这里注入；不给就退回旧行为（只认 set-cookie 头）。
   */
  readAuthCookie?: (url: string) => Promise<string | undefined>
  log: (event: string, fields: Record<string, unknown>) => void
}>): DshInvocationPort {
  return createDshInvocationPort({
    transport: createDshHttpTransport({
      resolveEndpoint: input.resolveEndpoint,
      fetchImpl: input.fetchImpl,
      ...(input.readAuthCookie === undefined ? {} : { readAuthCookie: input.readAuthCookie }),
      onSend: (event) => input.log('bypass-embed.dsh-send', event),
      // 首次 401 → 重建凭据 → 重试：这三步要能在 app.log 里看见（用户 2026-12-08）。
      onAuthRetry: (fields) => input.log('bypass-embed.dsh-auth-retry', { ...fields })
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
  /** 实验日志出口；不给就不接「新闻分析收尾换 part」那条实验（默认关，接了也不动）。 */
  log?: (event: string, fields: Record<string, unknown>) => void
}>): void {
  setDshProcessAccess({ start: input.start, dshHome: input.dshHome, fetchImpl: input.fetchImpl })
  // 申猴那条实验只在这里装一次：一单新闻分析收尾后换一段干净会话（开关默认关）。
  if (input.log !== undefined) wireNewsFreshPartExperiment({ log: input.log })
}
