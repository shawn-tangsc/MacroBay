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
