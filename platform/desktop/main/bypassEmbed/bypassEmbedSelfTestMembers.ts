/**
 * 「测试群能力」自测要的两名成员：**从宿主 state 读，不让渲染侧传名单**（用户 2026-12-12 定）。
 *
 * 规矩三条：
 * 1. 只读 state 里的 bots，按顺序取前两只，跳过 hidden / deleted；
 * 2. 取不到、或可用成员少于两只 → 返回具名原因，**不许用硬编码名字兜底**（拿不到就是拿不到）；
 * 3. 名字必须是**完整显示名**（`@` 要写全名，宿主靠它解析唤醒），没名字的成员不算可用。
 */
export type SelfTestMember = Readonly<{ id: string; name: string }>

export type SelfTestMembersResult =
  | { ok: true; members: readonly [SelfTestMember, SelfTestMember] }
  | { ok: false; code: 'state-unreadable' | 'members-insufficient'; detail: string }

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

/**
 * 优先挑哪几只：**记录契约只收十二生肖的 actorKey**（Chief 2026-12-13 查定），
 * 自测点的是普通 bot 时，两条结论写不进 `mi_work_log`（写点判 unmapped）。
 * 所以先挑这两只闲着的生肖，记录才合法；名单里没有它们时才退回「任意两只」。
 */
export const SELF_TEST_PREFERRED_NAMES: readonly string[] = ['午马', '亥猪']

const preferredOf = (usable: readonly SelfTestMember[], preferred: readonly string[]): SelfTestMember[] => {
  const picked: SelfTestMember[] = []
  for (const name of preferred) {
    const hit = usable.find((member) => member.name.startsWith(name))
    if (hit !== undefined && !picked.includes(hit)) picked.push(hit)
  }
  for (const member of usable) {
    if (picked.length >= 2) break
    if (!picked.includes(member)) picked.push(member)
  }
  return picked
}

/** 从宿主 state 取两只可用成员（优先十二生肖里闲着的两只）；少一只就报清楚，不猜、不兜底。 */
export function selfTestMembersOf(state: unknown): SelfTestMembersResult {
  if (state === null || typeof state !== 'object' || !Array.isArray((state as { bots?: unknown }).bots)) {
    return { ok: false, code: 'state-unreadable', detail: '成员读不到（宿主 state 里没有 bots）' }
  }
  const usable = usableMembersOf(state)
  if (usable.length < 2) {
    return { ok: false, code: 'members-insufficient', detail: `可用成员不足两只（现在 ${usable.length} 只），不建群` }
  }
  const picked = preferredOf(usable, SELF_TEST_PREFERRED_NAMES)
  return { ok: true, members: [picked[0]!, picked[1]!] }
}
