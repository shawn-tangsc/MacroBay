/** 产品旧路径转发壳（§4.1.10）：值班条传输在 `platform/channels/client/channelDispatchDutyClient.ts`，到期随旧路径清理批删除。 */
export {
  CHANNEL_DISPATCH_DUTY_METHOD,
  createChannelDispatchDutyClient,
  type ChannelDispatchDuty,
  type ChannelDispatchDutyResult
} from '@platform/channels/client/channelDispatchDutyClient'
