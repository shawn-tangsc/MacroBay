import { configurePosterPublish } from '../../../ai/agent-platform/channels/channelPosterPublishRegistry'
import { getNotificationRuntime } from '../../../notifications/ipc/registerNotificationIpc'
import { createChannelImageWiring, type ChannelImageWiring } from './channelImageWiring'

/**
 * 「助手聊天的图消息 + 日报海报」这一支的装配。
 *
 * 从 `channelsAndJobs` 抽出来，是因为那个文件已经贴着 500 行上限：多一行都得先搬一块。
 * 抽的边界是**这一支自己的依赖**——通道投影、图片能力、投递服务、取图、助手消息，加上
 * 通知运行时的两个口子（逐通道结果写回 / 已送达通道读取）。通知运行时**晚于**这里构造，
 * 所以只能在调用那一刻取，不能提前拿实例。
 *
 * 海报发布注册（`configurePosterPublish`）与装配是同一件事：产品侧只认这个进程内入口，
 * 拆到别处注册就会出现「装配变了、注册没变」的漂移。
 */
type WiringDeps = Parameters<typeof createChannelImageWiring>[0]
type NotificationPorts = 'recordPosterOutcomes' | 'readPosterChannels'

export function assembleChannelImageWiring(
  deps: Omit<WiringDeps, NotificationPorts>
): ChannelImageWiring {
  const wiring = createChannelImageWiring({
    ...deps,
    recordPosterOutcomes: async (input) => getNotificationRuntime().recordPosterOutcomes(input),
    readPosterChannels: (recordId) => getNotificationRuntime().readPosterChannels(recordId)
  })
  configurePosterPublish(wiring.posterPublish)
  return wiring
}
