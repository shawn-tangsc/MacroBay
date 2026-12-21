/**
 * 殿与首页真实模式的 14 张头像登记（渲染层）：默认表见 `agentAvatarDefaults`。
 * 产品启动时不再需要单独挂载本模块；`avatarUrls` 载入即带默认表，本模块保留供显式登记/用例使用。
 */
import { AGENT_HALL_AVATAR_URLS } from './agentAvatarDefaults'
import { registerAgentAvatarUrls } from './avatarUrls'

export { AGENT_HALL_AVATAR_URLS }

registerAgentAvatarUrls(AGENT_HALL_AVATAR_URLS)
