import {
  ChannelDeliveryTransportRouter,
  DiscordDeliveryTransport,
  LarkDeliveryTransport,
  QqDeliveryTransport,
  SlackDeliveryTransport,
  TelegramDeliveryTransport,
  WechatDeliveryTransport
} from '../../../ai/agent-platform/channels'
import { resolveDeliveryTarget } from '../../../ai/agent-platform/channels/channelDeliveryTargetResolution'

/**
 * 通道投递的**一张路由表**（通道方案 §2）：文本与图片共用同一个实例，不开第二张。
 *
 * 抽成独立模块的理由只有一条：装配那个文件贴着 500 行上限，而这六个适配器 + 一张路由表
 * 自成一个聚焦单元——它们不读设置、不碰库，只有「通道类型 → 适配器」和「图片能力还看会话种类」
 * 两条判据。放在调用点里，新增一家平台就要在那一大段装配里加三行。
 *
 * 两种注入都是**外部事实**，不在这里猜：
 * - `channelTypeOf`：库里的通道类型（`feishu` 落库、`lark` 是适配器名，映射留在路由器里）；
 * - `resolveTargetKind`：这条通道绑定的目标会话种类；判不出回 `null`，能力按适配器声明走。
 *   目标解析复用投递层那一份 `resolveDeliveryTarget`，不在这里写第二套过滤。
 *
 * 六个适配器实例同时返回：运行管理器要拿同一个实例作文本出口——另建一个会让「已连上的客户端」
 * 与「发送时查的客户端表」变成两份，重启后第一发必失败。
 */
export type ChannelDeliveryTransports = Readonly<{
  telegram: TelegramDeliveryTransport
  slack: SlackDeliveryTransport
  lark: LarkDeliveryTransport
  qq: QqDeliveryTransport
  discord: DiscordDeliveryTransport
  wechat: WechatDeliveryTransport
}>

export function createChannelDeliveryRouter(input: {
  channelTypeOf: (channelId: string) => string | null
  resolveTargetKind: (channelId: string) => 'direct' | 'group' | 'channel' | null
}): Readonly<{ router: ChannelDeliveryTransportRouter; transports: ChannelDeliveryTransports }> {
  const transports = Object.freeze({
    telegram: new TelegramDeliveryTransport(),
    slack: new SlackDeliveryTransport(),
    lark: new LarkDeliveryTransport(),
    qq: new QqDeliveryTransport(),
    discord: new DiscordDeliveryTransport(),
    wechat: new WechatDeliveryTransport()
  })
  const router = new ChannelDeliveryTransportRouter({
    typeForChannel: input.channelTypeOf,
    // 图片能力还要看目标会话的种类（绑到频道的会话发不了图）；判不出就不收窄。
    targetKindForChannel: input.resolveTargetKind,
    ...transports
  })
  return Object.freeze({ router, transports })
}

/** 绑定目标会话种类的读法：与投递层同一个解析器，判不出（没绑定 / 多个绑定）回 `null`。 */
export function targetKindOf(
  channels: Parameters<typeof resolveDeliveryTarget>[0],
  channelId: string
): 'direct' | 'group' | 'channel' | null {
  const target = resolveDeliveryTarget(channels, channelId)
  return target.ok ? target.kind : null
}
