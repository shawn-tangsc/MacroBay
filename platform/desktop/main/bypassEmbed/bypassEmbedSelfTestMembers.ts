/**
 * 「测试群能力」自测要的两名成员：**从宿主 state 读，不让渲染侧传名单**（用户 2026-12-12 定）。
 *
 * 规矩四条：
 * 1. 只读 state 里的 bots，按顺序取；跳过 hidden / deleted / 没显示名的；
 * 2. **能不能当自测成员由产品侧判**（`select`）：必须是 `enabled: true` 的生肖、且最近没有 `running` 行
 *    ——2026-12-13 之前点的是午马/亥猪，那两只是 `enabled:false`、记录里没有写点，两条结论一行都落不下；
 * 3. 取不到、或可用成员少于两只 → 返回具名原因，**不许用硬编码名字兜底**（拿不到就是拿不到）；
 * 4. 名字必须是**完整显示名**（`@` 要写全名，宿主靠它解析唤醒），没名字的成员不算可用。
 *
 * 平台不读产品库：`enabled` 与「闲不闲」都在产品侧算（见 `selfTestMemberPolicy`），这里只留选择位。
 */
export type SelfTestMember = Readonly<{ id: string; name: string }>

export type SelfTestMembersResult =
  | { ok: true; members: readonly [SelfTestMember, SelfTestMember] }
  | { ok: false; code: 'state-unreadable' | 'members-insufficient' | 'no-idle-eligible'; detail: string }

/** 产品侧的选择位：给「可用成员」，回「这次能点的」。不传＝谁都不算合格（不猜、不兜底）。 */
export type SelfTestMemberSelector = (usable: readonly SelfTestMember[]) => readonly SelfTestMember[]

/** 可以参与自测的成员：没被隐藏、没被删、有 id 与完整显示名。 */
function usableMembersOf(state: unknown): readonly SelfTestMember[] {
  const bots = (state as { bots?: unknown } | undefined)?.bots
  if (!Array.isArray(bots)) return []
  const out: SelfTestMember[] = []
  for (const entry of bots) {
    const record = entry as Record<string, unknown>
    if (record.hidden === true || record.deleted === true) continue
    const id = typeof record.id === 'string' ? record.id.trim() : ''
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (id === '' || name === '') continue
    out.push({ id, name })
  }
  return out
}

/** 从宿主 state 取两只可用成员；产品侧给了选择位就按它挑，挑不到两只就如实报清楚。 */
export function selfTestMembersOf(
  state: unknown,
  options: Readonly<{ select?: SelfTestMemberSelector }> = {}
): SelfTestMembersResult {
  if (state === null || typeof state !== 'object' || !Array.isArray((state as { bots?: unknown }).bots)) {
    return { ok: false, code: 'state-unreadable', detail: '成员读不到（宿主 state 里没有 bots）' }
  }
  const usable = usableMembersOf(state)
  if (usable.length < 2) {
    return { ok: false, code: 'members-insufficient', detail: `可用成员不足两只（现在 ${usable.length} 只），不建群` }
  }
  /**
   * 没有选择位就一只都不选：**宁可报「挑不到」，也不猜**——早先猜的正是午马/亥猪那两只未启用的。
   * 选择位只许从 `usable` 里挑（返回不在可用名单里的 id 当没给），避免产品侧绕过 hidden/deleted。
   */
  const selectable = options.select === undefined ? [] : options.select(usable)
  const allowed = new Set(usable.map((member) => member.id))
  const selected = selectable.filter((member) => allowed.has(member.id))
  if (selected.length < 2) {
    return {
      ok: false,
      code: 'no-idle-eligible',
      detail: `没有空闲的已启用角色（现在合格 ${selected.length} 只），不建群`
    }
  }
  return { ok: true, members: [selected[0]!, selected[1]!] }
}
