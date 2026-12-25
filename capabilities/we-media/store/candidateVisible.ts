/**
 * 候选池可见集合（r55/PRD v42 正在使用 + PRD v44 30 条共用单一判据）：
 * - 待选 pooled：可写且未过期；
 * - 正在使用 picked：picked_post_id 为空（刚选中、起单在途）或指向的发帖库帖子仍在编 writing；
 *   正在使用期间不按 valid_until 过滤；指向已发/已丢弃等不进池。
 * 需要绑定一个 nowMs 参数（?）。
 */
export function candidateVisibleSql(alias: string): string {
  return `((${alias}.status = 'pooled' and ${alias}.can_write = 'writable'
      and (${alias}.valid_until is null or ${alias}.valid_until > ?))
    or (${alias}.status = 'picked' and (${alias}.picked_post_id is null or ${alias}.picked_post_id = ''
      or exists (select 1 from publish_post p where p.id = ${alias}.picked_post_id and p.state = 'writing'))))`
}
