/** 产品侧薄装配：发帖线新闻读口的实现已迁 `capabilities/intelligence/news-sentiment/postNewsReadPort.ts`，这里只把产品角色名册与端口登记进 we-media。 */
import { allAgentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { newsInterpretationTemplateText } from '@capabilities/intelligence/browser'
import {
  registerPostAgentDirectory,
  registerPostKickoffCopy,
  registerPostNewsReadPort
} from '@capabilities/we-media'
import { postNewsReadPort } from '@capabilities/intelligence'

/**
 * 装配期一次登记：角色显示名（从产品角色表投影）+ 新闻读口。
 *
 * 生产由 `wireAskBotWorkflows` 调用；产品侧用例直接建 runner 时也调它，
 * 免得每个用例各抄一份角色名字（抄了就会与角色表漂）。
 */
export function registerPostCapabilityWiring(): void {
  registerPostAgentDirectory(allAgentRoles.map((role) => ({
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
