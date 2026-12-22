/**
 * 框架无关能力门面：频道应答源（把读者的话交给当前提供方并拿回应答）。
 *
 * 今天委托当前提供方（`frameworks/dsh`）；只做转发，不新增能力。
 * 频道层与装配点只从这里取，不直接 import 提供方内部模块。
 */
import { requireAgentCapability } from './capabilityErrors'
import {
  createChannelAnswerSourceForChannels as dshCreateChannelAnswerSourceForChannels,
  installChannelAnswerSource as dshInstallChannelAnswerSource,
  sendPlatformEventToCaller as dshSendPlatformEventToCaller
} from '../frameworks/dsh/dshChannelAnswerSource'

export type {
  ChannelAnswerSource,
  ChannelAnswerSourceDeps
} from '../frameworks/dsh/dshChannelAnswerSource'
export {
  admitChannelConversation,
  getChannelAnswerSource,
  setChannelConversationAllowlist
} from '../frameworks/dsh/dshChannelAnswerSource'
export { setLateReplySink } from '../frameworks/dsh/dshDsBotChat'

export const installChannelAnswerSource: typeof dshInstallChannelAnswerSource = (deps) => {
  requireAgentCapability('answerSource')
  return dshInstallChannelAnswerSource(deps)
}

export const createChannelAnswerSourceForChannels: typeof dshCreateChannelAnswerSourceForChannels = (input) => {
  requireAgentCapability('answerSource')
  return dshCreateChannelAnswerSourceForChannels(input)
}

export const sendPlatformEventToCaller: typeof dshSendPlatformEventToCaller = async (...args) => {
  requireAgentCapability('answerSource')
  return await dshSendPlatformEventToCaller(...args)
}
