/**
 * 巳蛇（发稿线）的殿详情注册（2026-12-13 分层纠正）。
 *
 * 为什么搬出 `zodiacHallDetailDefaults.tsx`：殿只该认识 12 个 actorKey 的**默认实现**，
 * 不认识任何业务线的记录类型（`askbot:` / `postgen:`）。发稿线自己的两套内容页
 * 由这里注册、自己按 workKey 前缀分派——以后再加记录类型，改这个文件，殿那份默认文件不动。
 *
 * 注册进平台详情注册表的 overrides 表：相对壳的默认实现永远优先，与谁先注册无关。
 */
import { registerHallDetailContent, resolveHallDetailDefault } from '@platform/agent-hall/desktop/detailRegistry'
import { PostGenerationDetailContent, type PostGenerationPayload } from '../postGenerationDetail/PostGenerationDetailContent'
import { PostRunDetailBody } from './PostRunDetailBody'
import { PostGenNewsroomDetail } from './PostGenNewsroomDetail'

export function registerSnakeHallDetailContent(): void {
  registerHallDetailContent('zodiac-snake', (detail, resolveText) => {
  const latest = detail.items.at(-1)
  // 老发稿单（askbot:）一行不动，仍走它自己的内容页。
  if (latest !== undefined && latest.workKey.startsWith('askbot:')) {
    return <PostRunDetailBody detail={detail} resolveText={resolveText} />
  }
  /**
   * 「生成帖子」（postgen:）：用户 2026-12-13 点头的定稿八块（正文 → 状态条 → 过程 → 开工前
   * → 产物 → 群与协作 → 发布 → 失败四件）。只 import 发稿单现成零件与同一份 CSS，
   * 不复制样式、不新建类；没有 payload 时退回殿默认内容（不自造空壳）。
   */
  if (latest !== undefined && latest.workKey.startsWith('postgen:') && latest.payload !== undefined && latest.payload !== null) {
    const legacy = <PostGenerationDetailContent detail={detail} resolveText={resolveText} />
    // S1：在编/已发且记录 running/succeeded 用同一个 PostDetailPanel；失败/驳回/老记录保留旧八块。
    if (latest.status === 'running' || latest.status === 'succeeded') {
      return <PostGenNewsroomDetail detail={detail} resolveText={resolveText} fallback={legacy} />
    }
    return legacy
  }
  return resolveHallDetailDefault('zodiac-snake')?.(detail, resolveText) ?? null
})
}

registerSnakeHallDetailContent()
