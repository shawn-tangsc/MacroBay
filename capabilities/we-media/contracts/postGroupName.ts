/**
 * postgen 单号 → 群名（单点解析）：
 * workKey/postId 形如 `postgen:<群名>@<ISO>`，群名取 `postgen:` 之后、最后一个 `@` 之前那段；
 * 非 postgen / 缺 `@` / 群名为空 → undefined（不编）。
 */
export function groupNameOfPostId(postId: string): string | undefined {
  if (!postId.startsWith('postgen:')) return undefined
  const afterPrefix = postId.slice('postgen:'.length)
  const at = afterPrefix.lastIndexOf('@')
  if (at <= 0) return undefined
  const name = afterPrefix.slice(0, at).trim()
  return name === '' ? undefined : name
}

/** 兜底补记没绑定到真实群时写的占位群名（不是真群，绝不拿它探群/删群）。 */
export const PLACEHOLDER_POST_GROUP_PREFIX = '小道童兜底'

export function isPlaceholderPostGroupName(groupName: string | null | undefined): boolean {
  const name = (groupName ?? '').trim()
  return name === '' || name.startsWith(PLACEHOLDER_POST_GROUP_PREFIX)
}

/**
 * postgen 单号 → 可当真实群名用的群名：占位名/空名不算（返回 undefined）。
 * 写入发帖行 group_name、删群目标解析、读口回退都走这一处，不把合成名当可删群名。
 */
export function realGroupNameOfPostId(postId: string): string | undefined {
  const name = groupNameOfPostId(postId)
  return name === undefined || isPlaceholderPostGroupName(name) ? undefined : name
}
