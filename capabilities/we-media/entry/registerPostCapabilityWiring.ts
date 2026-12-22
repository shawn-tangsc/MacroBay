import { newsInterpretationTemplateText } from '@capabilities/intelligence/browser'

import { weMediaRoleRows } from '../agents/roles'
import { registerPostAgentDirectory } from '../agents/agentDirectory'
import { registerPostKickoffCopy } from '../contracts/copyPort'
import { registerPostNewsReadPort, type PostNewsReadPort } from '../contracts/newsPort'

/**
 * 发帖线的角色名册与新闻读口登记（2026-12-21 从产品 `askbot/postNewsReadAdapter.ts` 迁入）。
 *
 * 角色显示名取本包 `agents/roles.ts` 的唯一声明（产品角色表也从它派生）；
 * 新闻读口由 `configureWeMediaRuntime` 经 `ports.readPorts.get('intelligence')?.postNewsReadPort`
 * 传入（不在本文件静态 import intelligence 的实现）；开场文案取 intelligence 的 browser 纯数据。
 */
export function registerPostCapabilityWiring(newsReadPort: PostNewsReadPort | undefined): void {
  registerPostAgentDirectory(weMediaRoleRows.map((role) => ({
    agentId: role.agentId,
    title: role.title,
    en: role.en,
    zh: role.zh,
    emoji: role.emoji
  })))
  registerPostNewsReadPort(newsReadPort)
  registerPostKickoffCopy({
    receivedLine: newsInterpretationTemplateText.receivedLine['zh-CN'],
    sectionTitles: newsInterpretationTemplateText.sectionTitles['zh-CN']
  })
}
