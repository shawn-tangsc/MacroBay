/**
 * 群名规矩（2026-12-13 用户定）：`<谁> · <做什么> · <对象>` 三段齐、缺对象写「未指定对象」、
 * 不许出现内部 id（requestKey / runId / 短号 / slug）——群名是给人读的。
 *
 * 从运行时抽出来：主文件顶在 500 行门禁上，而这里是纯判据、无状态，可以单独测。
 * 不合规就**不建群**：先校验再 create-room，省得建出一个名字没人认得出的群。
 */
const INTERNAL_ID_PATTERNS: readonly RegExp[] = [
  /\brequest[_ -]?key\b/i,
  /\brun[_ -]?id\b/i,
  /\bshort[-_ ]?id\b/i,
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
  // slug：两段以上的小写连字符串（liuyao-post-miner-selli 这种）；
  // 必须含至少一个字母——纯数字连字符是日期（2026-12-14），2026-12-14 真机就是这么被误判拒了建群。
  /(?:^|[^a-z0-9])(?=[a-z0-9-]*[a-z])[a-z0-9]+(?:-[a-z0-9]+){2,}(?![a-z0-9])/i
]

export type GroupTaskNameCheck = Readonly<{ ok: true }> | Readonly<{ ok: false; detail: string }>

export function groupTaskNameIssueOf(name: string): GroupTaskNameCheck {
  const parts = name.split('·').map((part) => part.trim())
  if (parts.length < 2 || parts[0] === '' || parts[1] === '') {
    return { ok: false, detail: '群名不合规：缺「谁 · 做什么」（写成「<谁> · <做什么> · <对象>」）' }
  }
  if (parts.length === 2) {
    return { ok: false, detail: '群名不合规：缺对象（缺就写「未指定对象」，不许省成两段）' }
  }
  if (parts.length > 3 || parts.some((part) => part === '')) {
    return { ok: false, detail: '群名不合规：段数不对（只允许「<谁> · <做什么> · <对象>」三段）' }
  }
  for (const pattern of INTERNAL_ID_PATTERNS) {
    if (pattern.test(name)) return { ok: false, detail: '群名不合规：含内部标识（requestKey / runId / 短号这类不许进群名）' }
  }
  return { ok: true }
}
