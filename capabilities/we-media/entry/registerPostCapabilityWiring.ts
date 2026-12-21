import { newsInterpretationTemplateText } from '@capabilities/intelligence/browser'
import { postNewsReadPort } from '@capabilities/intelligence'

import { weMediaRoleRows } from '../agents/roles'
import { registerPostAgentDirectory } from '../agents/agentDirectory'
import { registerPostKickoffCopy } from '../contracts/copyPort'
import { registerPostNewsReadPort } from '../contracts/newsPort'

/**
 * 发帖线的角色名册与新闻读口登记（2026-12-21 从产品 `askbot/postNewsReadAdapter.ts` 迁入）。
 *
 * 角色显示名取本包 `agents/roles.ts` 的唯一声明（产品角色表也从它派生），
 * 新闻读口与开场文案取 `@capabilities/intelligence` 的公开入口，不 import 产品。
 */
export function registerPostCapabilityWiring(): void {
  registerPostAgentDirectory(weMediaRoleRows.map((role) => ({
    agentId: role.agentId,
    title: role.title,
    en: role.en,
    zh: role.zh,
    emoji: role.emoji
  })))
  registerPostNewsReadPort(postNewsReadPort)
  registerPostKickoffCopy({
    receivedLine: newsInterpretationTemplateText.receivedLine['zh-CN'],
    sectionTitles: newsInterpretationTemplateText.sectionTitles['zh-CN']
  })
}
