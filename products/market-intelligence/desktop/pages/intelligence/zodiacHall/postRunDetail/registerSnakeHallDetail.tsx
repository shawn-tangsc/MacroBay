/**
 * 巳蛇（发稿线）的殿详情注册（2026-12-13 分层纠正）。
 *
 * 为什么搬出 `zodiacHallDetailDefaults.tsx`：殿只该认识 12 个 actorKey 的**默认实现**，
 * 不认识任何业务线的记录类型（`askbot:` / `postgen:`）。发稿线自己的两套内容页
 * 由这里注册、自己按 workKey 前缀分派——以后再加记录类型，改这个文件，殿那份默认文件不动。
 *
 * 注册顺序由 `ZodiacHall.tsx` 保证：默认 12 类先登记，本文件在它之后执行（后写覆盖先写）。
 */
import { registerZodiacHallDetailContent, resolveZodiacHallDetailDefault } from '../zodiacHallDetailRegistry'
import { PostRunDetailBody } from './PostRunDetailBody'

export function registerSnakeHallDetailContent(): void {
  registerZodiacHallDetailContent('zodiac-snake', (detail, resolveText) => {
  const latest = detail.items.at(-1)
  // 老发稿单（askbot:）一行不动，仍走它自己的内容页。
  if (latest !== undefined && latest.workKey.startsWith('askbot:')) {
    return <PostRunDetailBody detail={detail} resolveText={resolveText} />
  }
  /**
   * 「生成帖子」（postgen:）**暂时不画内容**（用户 2026-12-13：不许我方自排）。
   * 按已定契约「没有注册就什么都不渲染」，这里退回殿的默认内容（只出对象行）——
   * 不拿自造的版面顶上；等业务（巳蛇）给出块顺序与字段清单、用户点头后再照那份形状注册。
   * `PostGenerationDetailContent` 仍留在仓库里（组件与用例），只是**不再被注册调用**。
   */
  return resolveZodiacHallDetailDefault('zodiac-snake')?.(detail, resolveText) ?? null
})
}

registerSnakeHallDetailContent()
