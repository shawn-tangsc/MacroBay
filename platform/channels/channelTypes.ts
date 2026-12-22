export const channelTypes = ['telegram', 'feishu', 'qq', 'wechat', 'discord', 'slack'] as const
export type ChannelType = (typeof channelTypes)[number]
