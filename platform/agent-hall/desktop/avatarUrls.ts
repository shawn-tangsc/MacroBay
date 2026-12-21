/**
 * 头像 URL 的渲染层登记表（B1，架构师 ④-1）。
 *
 * 主进程产不出渲染层能加载的头像地址（没有协议把 `assets/` 给渲染层），而「图片统一进根 `assets/`」
 * 这轮明确延后（用户：全局换头像另开一笔）。所以头像由**产品渲染层在页面模块 init 时**注册
 * 自己静态 import 的资源，壳按 agentId 取；缺了就退化色环，不编图。
 */
import { AGENT_HALL_AVATAR_URLS } from './agentAvatarDefaults'

const urls = new Map<string, string>(Object.entries(AGENT_HALL_AVATAR_URLS))

export function registerAgentAvatarUrls(map: Readonly<Record<string, string>>): void {
  for (const [agentId, url] of Object.entries(map)) {
    if (typeof agentId !== 'string' || agentId.trim() === '') continue
    if (typeof url !== 'string' || url.trim() === '') continue
    urls.set(agentId, url)
  }
}

export function agentAvatarUrlOf(agentId: string): string | undefined {
  return urls.get(agentId)
}

export function resetAgentAvatarUrlsForTests(): void {
  urls.clear()
}
