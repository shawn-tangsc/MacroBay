/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 把频道 bot（祖师爷）的权限档设成「仅可查看」。
 *
 * ## 为什么不在 create-bot 里带
 *
 * ds-bot 的 `buildBot` **不接受 permission**（roster.js 的字段表里没有它），创建时只能拿到 DSH 默认档。
 * 而 `update-bot` 分支走的是 `rt.updateBot(id, body)`、**不传 actorId**，也就是「用户身份」——
 * `roster.js:668` 那条「Only the user can change approval and sandbox settings」
 * 正是被它绕过的（Bot 自己改才会被拒，这个语义正是我们要的）。
 *
 * ## 两条纪律
 *
 * 1. **幂等**：已经是 `read-only` 就一条请求都不发。
 * 2. **失败不静默**：服务端拒绝要带原文（别的档名不猜）。
 *
 * ## 一条不能写成「已封死」的话
 *
 * 这一档挡写/改，**不挡读**——DSH 文件沙箱文档原文是「preserves the local filesystem's read behavior」。
 * 注释里不许写成「本机操作已封死」。
 */

export const CHANNEL_BOT_PERMISSION = 'read-only'

export type ChannelBotPermissionResult =
  | { kind: 'already' }
  | { kind: 'changed'; from: string | undefined }
  | { kind: 'failed'; detail: string }

export async function applyChannelBotPermission(input: {
  botId: string
  current: string | undefined
  post: (endpoint: string, payload: Record<string, unknown>) => Promise<Response | null>
}): Promise<ChannelBotPermissionResult> {
  if (input.current === CHANNEL_BOT_PERMISSION) return { kind: 'already' }
  const response = await input.post('update-bot', { id: input.botId, permission: CHANNEL_BOT_PERMISSION })
  if (response === null) return { kind: 'failed', detail: 'no response' }
  if (response.status !== 200) {
    const text = await response.text().catch(() => '')
    return { kind: 'failed', detail: `${response.status} ${text.slice(0, 400)}`.trim() }
  }
  const body = (await response.json().catch(() => ({}))) as { ok?: unknown; error?: { message?: unknown } }
  if (body.ok !== true) {
    return {
      kind: 'failed',
      detail: typeof body.error?.message === 'string' ? body.error.message : 'update-bot(permission) refused'
    }
  }
  return { kind: 'changed', from: input.current }
}
