import type { createDshBotPost } from './bypassEmbedDsBotPost'
import { readBackCapability } from './bypassEmbedAskBotCapabilityReadback'

/**
 * 把「动作 MCP 服务端」登记成 ds-bot 的能力项，并且**只赋给祖师爷**（2026-12-10 第一笔）。
 *
 * 为什么不是写进 profile 的 `cordis.patch.yml`：那是 profile 级一行（`bypassEmbedMcp.ts:41`），
 * 一份客户端一个令牌，13 只 bot 全都看得见、服务端还分不出谁在调。
 * ds-bot 自己有按 bot 的能力库：
 *
 * ```
 * capabilities.js:104   library = state.capabilities.items          ← 能力库
 * capabilities.js:566   desiredFor(agent, bot) = expandCapabilityNames(bot.capabilities, library())
 *                       ⇒ 只有 bot.capabilities 点了名的能力才挂到那只 bot
 * capabilities.js:544   MCP 工具只登记进这个 agent 的 scoped tools
 * ```
 *
 * 所以隔离 = 「能力项只赋给祖师爷」，不是「藏起来」。12 只生肖的 `capabilities` 里不出现这一项，
 * 它们的工具表里就没有 ask_bot（这一条在真机上验，用例只钉住我们发出去的请求）。
 */
export const ASK_BOT_CAPABILITY_NAME = 'ask-bot'

export type AskBotProvisioningDeps = Readonly<{
  post: ReturnType<typeof createDshBotPost> extends Promise<infer T>
    ? T extends { ok: true; post: infer P } ? P : never
    : never
  /** 按名字解析出的祖师爷 id；解析不到就整体跳过（不猜一只）。 */
  channelBotId: string | undefined
  log: (event: string, fields?: Record<string, unknown>) => void
}>

export type AskBotProvisioningOutcome =
  | { ok: true; saved: boolean; attached: boolean }
  | { ok: false; stage: 'save' | 'attach'; detail: string }

/**
 * 两件事，顺序不能反：先把能力项写进库（`capability-save`），再赋给祖师爷（`bot-capability`）。
 * 两条都幂等：同一个 name 再 save 是覆盖同一项；已赋过再赋一遍不会长出第二个。
 */
export async function provisionAskBotCapability(input: {
  post: AskBotProvisioningDeps['post']
  endpoint: { url: string; token: string }
  channelBotId: string | undefined
  log: (event: string, fields?: Record<string, unknown>) => void
  /** 等挂载就绪的节奏（用例传 0 让它立刻返回，不真的睡）。 */
  mountWait?: { attempts: number; intervalMs: number }
  sleep?: (ms: number) => Promise<void>
}): Promise<AskBotProvisioningOutcome> {
  if (input.channelBotId === undefined || input.channelBotId === '') {
    input.log('ask-bot-capability-skipped', { reason: 'channel-bot-unresolved' })
    return { ok: true, saved: false, attached: false }
  }
  const saved = await input.post('capability-save', {
    name: ASK_BOT_CAPABILITY_NAME,
    kind: 'mcp',
    description: '让另一个角色去做一件事（动作类；只赋给频道应答的那只 bot）',
    transport: 'streamable-http',
    url: input.endpoint.url,
    // 令牌只在这里出现一次：它不落库、不进日志，能力项里存的就是这一份。
    headers: { Authorization: `Bearer ${input.endpoint.token}` }
  })
  if (saved === null || !saved.ok) {
    const detail = saved === null ? 'capability-save: no response' : `capability-save ${saved.status}`
    input.log('ask-bot-capability-failed', { stage: 'save', detail })
    return { ok: false, stage: 'save', detail }
  }
  /** 唯一一处「给这只 bot 挂能力」；重申（nudge）也走它，别在别处再发一次。 */
  const attachOnce = () => input.post('bot-capability', {
    botId: input.channelBotId,
    name: ASK_BOT_CAPABILITY_NAME,
    attached: true
  })
  const attached = await attachOnce()
  if (attached === null || !attached.ok) {
    const detail = attached === null ? 'bot-capability: no response' : `bot-capability ${attached.status}`
    input.log('ask-bot-capability-failed', { stage: 'attach', detail })
    return { ok: false, stage: 'attach', detail }
  }
  // 只记名字与端口：令牌一个字都不进日志。
  input.log('ask-bot-capability-ready', {
    name: ASK_BOT_CAPABILITY_NAME,
    botId: input.channelBotId,
    port: new URL(input.endpoint.url).port
  })
  // 回读：**挂上了不等于用上了**（2026-12-10 真机：能力项写进去了，祖师爷的工具表里却没有 ask_bot）。
  // 先等它自己 reconcile（DSH 在 state 保存后异步挂载），到点还没就绪就**推一次**
  // （重新 attach：指纹变化会再触发一轮 reconcile），再等到点；两次都不行就具名报出来，不假装成功。
  const plan = input.mountWait ?? { attempts: 6, intervalMs: 500 }
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.() }))
  let attempt = 0
  let verified = await readBackCapability(input.post, input.channelBotId, ASK_BOT_CAPABILITY_NAME)
  while (verified.mount !== 'ready' && attempt < plan.attempts) {
    await sleep(plan.intervalMs)
    attempt += 1
    verified = await readBackCapability(input.post, input.channelBotId, ASK_BOT_CAPABILITY_NAME)
  }
  let nudged = false
  if (verified.mount !== 'ready') {
    nudged = true
    await attachOnce()
    attempt = 0
    verified = await readBackCapability(input.post, input.channelBotId, ASK_BOT_CAPABILITY_NAME)
    while (verified.mount !== 'ready' && attempt < plan.attempts) {
      await sleep(plan.intervalMs)
      attempt += 1
      verified = await readBackCapability(input.post, input.channelBotId, ASK_BOT_CAPABILITY_NAME)
    }
  }
  input.log('ask-bot-capability-verified', {
    botId: input.channelBotId,
    attached: verified.attached,
    mount: verified.mount,
    nudged,
    ...(verified.error === undefined ? {} : { error: verified.error })
  })
  if (verified.mount !== 'ready') {
    input.log('ask-bot-capability-mount-failed', {
      botId: input.channelBotId,
      mount: verified.mount,
      nudged,
      ...(verified.error === undefined ? {} : { error: verified.error })
    })
  }
  return { ok: true, saved: true, attached: true }
}
