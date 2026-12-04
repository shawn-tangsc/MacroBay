import type { IpcMain, IpcMainInvokeEvent } from 'electron'

import type {
  ChannelInboundService,
  ChannelManagementService
} from '../../../ai/agent-platform/channels'
import { assertBoolean } from '../../../ai/agent-platform/channels/ChannelManagementContracts'
import { IpcChannels } from '../../ipc/channels'

/**
 * 渠道管理 / 渠道入站两个服务共 25 个 handler 的注册点。这一步只是搬家：行为逐字未动。
 *
 * **只搬注册**。退出链（`disposePlatformRuntimes()` 的五步顺序、8 个维护定时器、6 个 adapter
 * dispose、`fenceAllForQuit`）仍然留在 `app.ts`：那是一条跨域退出链，搬走任何一段都会在退出
 * 瞬间静默错，而全量验证看不见。
 *
 * 端口只给两个服务——已实测，`getMainWindow` / `settingsStore` / `vault` / Repository /
 * Supervisor / `broadcast*` 在这里都是零命中。
 */
export type ChannelIpcPorts = Readonly<{
  channelManagementService: ChannelManagementService
  channelInboundService: ChannelInboundService
  /**
   * 新建频道不传 agentId 时用它（清单里那个唯一的 `isDefault`）。
   * **默认值只此一份**：设置页不再让人选，也不自己抄一个 id —— 它只发「新建」，是谁由这里定。
   */
  defaultAgentId?: string
  /** 助手聊天里的图消息：一个只读投影 + 一条发送动作（主进程侧装配见 channelImageSend.ts）。 */
  channelImages?: {
    /** 投影：`null` = 没有可发图的通道；否则每条 `runtime-ready` 通道一行，带 `supportsImage`。 */
    target: () => { channels: readonly { channelId: string; channelName: string; supportsImage: boolean }[] } | null
    send: (input: { messageId: string; fileName: string; withoutCaption?: boolean }) => Promise<{
      ok: boolean
      state: 'queued' | 'sent-accepted' | 'sent-unconfirmed' | 'failed'
      code: string | null
      channels: readonly { channelId: string; channelName?: string; state: 'queued' | 'sent-accepted' | 'sent-unconfirmed' | 'failed'; code?: string }[]
      detail?: string
    }>
  }
}>

export function registerChannelIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  ports: ChannelIpcPorts
): void {
  const { channelManagementService, channelInboundService } = ports
  const channelImages = ports.channelImages

  ipcMain.handle(IpcChannels.channelsCatalog, () => channelManagementService.catalog())
  ipcMain.handle(IpcChannels.channelsList, () => channelManagementService.listWithCredentialPreviews())
  // 只读投影：通知设置页的「发送到通道」一行读它，不缓存第二份通道状态。
  ipcMain.handle(IpcChannels.channelsListDeliveryTargets, () => channelManagementService.listDeliveryTargets())
  // 位置参数（整条载荷就是通道 id），不存在字段名对不上的问题。
  ipcMain.handle(IpcChannels.channelsGet, (_event: IpcMainInvokeEvent, id: unknown) => channelManagementService.getWithCredentialPreviews(id))
  // `create` / `update` 的载荷**就是通道 DTO 本身**（`id` 是 DTO 字段），不做改名，见 `channelIdOf` 的说明。
  ipcMain.handle(IpcChannels.channelsCreate, (_event: IpcMainInvokeEvent, input: unknown) => {
    // 没传 agentId（设置页已经不再让人选）就用清单里那个默认；一个都没有时**不猜**——
    // 原样交给服务，由它回 `channel-agent-missing`，读者看到的是「缺什么」而不是「系统随便挑了一个」。
    // 这里就地补字段（载荷是 IPC 克隆出来的自有对象），是为了让「载荷原样交给服务」这条既有约束保持成立：
    // create/update 是唯二不做字段改名的口，补完仍走同一个 asChannelInput。
    if (input !== null && typeof input === 'object' && !Array.isArray(input)) {
      const payload = input as Record<string, unknown>
      const hasAgent = typeof payload.agentId === 'string' && payload.agentId.trim().length > 0
      if (!hasAgent && ports.defaultAgentId !== undefined) payload.agentId = ports.defaultAgentId
    }
    return channelManagementService.create(asChannelInput(input))
  })
  ipcMain.handle(IpcChannels.channelsUpdate, (_event: IpcMainInvokeEvent, input: unknown) => channelManagementService.update(asChannelInput(input)))
  ipcMain.handle(IpcChannels.channelsDisable, (_event: IpcMainInvokeEvent, input: unknown) => channelManagementService.disable(asChannelAction(input)))
  ipcMain.handle(IpcChannels.channelsRequestEnable, (_event: IpcMainInvokeEvent, input: unknown) => channelManagementService.requestEnable(asChannelAction(input)))
  ipcMain.handle(IpcChannels.channelsRestart, (_event: IpcMainInvokeEvent, input: unknown) => channelManagementService.restart(asChannelAction(input)))
  ipcMain.handle(IpcChannels.channelsDelete, async (_event: IpcMainInvokeEvent, input: unknown) => channelManagementService.delete(asChannelAction(input)))
  ipcMain.handle(IpcChannels.channelsCredentialBegin, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.beginCredential({ id: channelIdOf(value), senderId: _event.sender.id })
  })
  ipcMain.handle(IpcChannels.channelsCredentialSubmit, async (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.provision({ id: channelIdOf(value), actorId: value.actorId, senderId: _event.sender.id, handoff: asChannelHandoff(value.handoff) })
  })
  ipcMain.handle(IpcChannels.channelsCredentialRotate, async (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.rotate({ id: channelIdOf(value), actorId: value.actorId, senderId: _event.sender.id, handoff: asChannelHandoff(value.handoff) })
  })
  ipcMain.handle(IpcChannels.channelsPolicyBegin, (_event: IpcMainInvokeEvent, input: unknown) => channelManagementService.beginPolicy({ id: channelIdOf(asChannelInput(input)), senderId: _event.sender.id }))
  ipcMain.handle(IpcChannels.channelsPolicyCreate, async (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.createPolicy({
      id: channelIdOf(value),
      actorId: value.actorId,
      senderId: _event.sender.id,
      handoff: asChannelHandoff(value.handoff)
    })
  })
  ipcMain.handle(IpcChannels.channelsListAudits, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.listAudits({ id: channelIdOf(value), limit: value.limit, offset: value.offset })
  })
  ipcMain.handle(IpcChannels.channelsRuntimeStatus, (_event: IpcMainInvokeEvent, input: unknown) => channelManagementService.runtimeStatus({ id: channelIdOf(asChannelInput(input)) }))
  ipcMain.handle(IpcChannels.channelsListDeliveryAttempts, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.listDeliveryAttempts({ id: channelIdOf(value), limit: value.limit, offset: value.offset })
  })
  ipcMain.handle(IpcChannels.channelsListDeliveryAudits, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.listDeliveryAudits({ id: channelIdOf(value), limit: value.limit, offset: value.offset })
  })
  // 只读：设置页日志面板的「运行异常」那一类。分页用 keyset 游标，服务端把 limit 夹到 200。
  ipcMain.handle(IpcChannels.channelsListRuntimeAudits, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.listRuntimeAudits({ id: channelIdOf(value), limit: value.limit, cursor: value.cursor })
  })
  ipcMain.handle(IpcChannels.channelsSendTestMessage, (_event: IpcMainInvokeEvent, input: unknown) => {

  // 图消息「发到频道」：投影与动作成对。没有可用通道时投影为 `null`，渲染层据此**不画**按钮。
  ipcMain.handle(IpcChannels.channelsImageTarget, () => channelImages?.target() ?? null)
  ipcMain.handle(IpcChannels.channelsSendMessageImage, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = (input ?? {}) as { messageId?: unknown; fileName?: unknown; withoutCaption?: unknown }
    if (typeof value.messageId !== 'string' || value.messageId.length === 0) throw new Error('channel-input-invalid')
    if (typeof value.fileName !== 'string' || value.fileName.length === 0) throw new Error('channel-input-invalid')
    if (!channelImages) return { ok: false, state: 'failed' as const, code: 'delivery-host-unavailable', channels: [] }
    return channelImages.send({
      messageId: value.messageId,
      fileName: value.fileName,
      ...(value.withoutCaption === true ? { withoutCaption: true } : {})
    })
  })
    const value = asChannelInput(input)
    return channelManagementService.sendTestMessage({ id: channelIdOf(value), text: value.text })
  })
  ipcMain.handle(IpcChannels.channelsListPolicies, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.listPolicies({ id: channelIdOf(value), limit: value.limit })
  })
  ipcMain.handle(IpcChannels.channelsDeletePolicy, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.deletePolicy({ channelId: channelIdOf(value), policyId: value.policyId, actorId: value.actorId })
  })
  ipcMain.handle(IpcChannels.channelsListConversations, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.listConversations({ id: channelIdOf(value), limit: value.limit })
  })
  ipcMain.handle(IpcChannels.channelsSetTarget, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelManagementService.setTarget({
      channelId: channelIdOf(value),
      conversationId: value.conversationId,
      enabled: assertBoolean(value.enabled),
      actorId: value.actorId
    })
  })

  ipcMain.handle(IpcChannels.channelsListCandidates, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelInboundService.listCandidates(channelIdOf(value), typeof value.limit === 'number' ? value.limit : 100)
  })
  ipcMain.handle(IpcChannels.channelsAllowCandidate, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelInboundService.allowCandidate({
      channelId: channelIdOf(value),
      candidateId: String(value.candidateId),
      enableTarget: assertBoolean(value.enableTarget)
    })
  })
  ipcMain.handle(IpcChannels.channelsIgnoreCandidate, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    return channelInboundService.ignoreCandidate(channelIdOf(value), String(value.candidateId))
  })
  ipcMain.handle(IpcChannels.channelsOpenConversation, (_event: IpcMainInvokeEvent, input: unknown) => {
    const value = asChannelInput(input)
    // 会话 id 不经过这里返回：主进程查出来、用掉，只回成败与原因。
    return channelInboundService.openConversation({
      channelId: channelIdOf(value),
      conversationId: String(value.conversationId)
    })
  })
}

/**
 * 通道 id 在这条 IPC 面上的**唯一名字**：`channelId`。
 *
 * 为什么会写成这样：曾经调用方传 `channelId`、handler 读 `value.id`，于是 `value.id` 永远是
 * `undefined`，`assertIdentifier` 每次都抛 `channel-input-invalid`；而调用方把它 catch 掉了，
 * 表现成「频道页那个入口永远不出现，谁也不知道为什么」（2026-11-06 用户日志）。两个名字并存
 * 就等于没有名字——这里只认一个，传错就当场红，不再静默变成 undefined。
 *
 * **唯二的例外是 `create` / `update`**：它们的载荷就是通道 DTO 本身（`id` 是 DTO 字段），
 * 改名会让服务契约与 DTO 出现第二套叫法。
 */
function channelIdOf(value: Record<string, unknown>): string {
  const channelId = value.channelId
  if (typeof channelId !== 'string' || channelId.trim() === '') {
    throw new Error('channel-input-invalid')
  }
  return channelId
}

/** 只有「频道 id + 动作人」的写入：服务要的是 `{ id, actorId }`，在边界上换一次名字。 */
function asChannelAction(input: unknown): { id: string; actorId: unknown } {
  const value = asChannelInput(input)
  return { id: channelIdOf(value), actorId: value.actorId }
}

// Channel management re-validates every field at its own contract boundary, so the
// IPC layer only proves that the payload is a plain object before handing it over.
function asChannelInput(input: unknown): any {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) {
    throw new Error('channel-input-invalid')
  }
  return input
}

function asChannelHandoff(value: unknown): { sessionId: string; rendererPublicJwk: JsonWebKey; iv: Uint8Array; ciphertext: Uint8Array } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('channel-handoff-invalid')
  const handoff = value as Record<string, unknown>
  if (
    typeof handoff.sessionId !== 'string' ||
    !handoff.sessionId.trim() ||
    handoff.sessionId.length > 128 ||
    !isP256PublicJwk(handoff.rendererPublicJwk) ||
    !(handoff.iv instanceof Uint8Array) ||
    !(handoff.ciphertext instanceof Uint8Array)
  ) throw new Error('channel-handoff-invalid')
  return { sessionId: handoff.sessionId, rendererPublicJwk: handoff.rendererPublicJwk as JsonWebKey, iv: handoff.iv, ciphertext: handoff.ciphertext }
}

function isP256PublicJwk(value: unknown): value is JsonWebKey {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return false
  const jwk = value as Record<string, unknown>
  return jwk.kty === 'EC' && jwk.crv === 'P-256' && typeof jwk.x === 'string' && jwk.x.length <= 128 && typeof jwk.y === 'string' && jwk.y.length <= 128
}

