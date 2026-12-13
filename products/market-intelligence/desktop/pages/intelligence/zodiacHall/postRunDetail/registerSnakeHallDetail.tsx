/**
 * 巳蛇（发稿线）的殿详情注册（2026-12-13 分层纠正）。
 *
 * 为什么搬出 `zodiacHallDetailDefaults.tsx`：殿只该认识 12 个 actorKey 的**默认实现**，
 * 不认识任何业务线的记录类型（`askbot:` / `postgen:`）。发稿线自己的两套内容页
 * 由这里注册、自己按 workKey 前缀分派——以后再加记录类型，改这个文件，殿那份默认文件不动。
 *
 * 注册顺序由 `ZodiacHall.tsx` 保证：默认 12 类先登记，本文件在它之后执行（后写覆盖先写）。
 */
import { registerZodiacHallDetailContent } from '../zodiacHallDetailRegistry'
import {
  POST_GENERATION_WORK_KEY_PREFIX,
  PostGenerationDetailContent,
  type PostGenerationPayload
} from '../postGenerationDetail/PostGenerationDetailContent'
import { PostRunDetailBody } from './PostRunDetailBody'

registerZodiacHallDetailContent('zodiac-snake', (detail, resolveText) => {
  const latest = detail.items.at(-1)
  const payload = latest?.payload
  if (latest !== undefined && latest.workKey.startsWith(POST_GENERATION_WORK_KEY_PREFIX) && payload !== undefined && payload !== null) {
    return (
      <PostGenerationDetailContent
        emptyLabel={resolveText('pages.intelligence.portal.dashboard.workLog.hall.groupEmpty')}
        payload={payload as PostGenerationPayload}
        status={latest.status}
      />
    )
  }
  // 其它一律仍走发稿单自己的内容页（这一条线一行没改）。
  return <PostRunDetailBody detail={detail} resolveText={resolveText} />
})
