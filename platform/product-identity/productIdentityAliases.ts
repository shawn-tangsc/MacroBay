/**
 * 产品身份改名时的旧 id → 新 id 注册表。
 *
 * 平台代码不认识具体产品 id：由产品运行时入口登记旧 id，平台在启动时据此迁移数据目录与
 * 平台库里的 product_id 列。只登记不同 id 的迁移，同一对重复登记幂等。
 */
const aliases = new Map<string, string>()

export function registerProductIdentityAlias(from: string, to: string): void {
  if (from.trim() === '' || to.trim() === '' || from === to) return
  aliases.set(from, to)
}

export function productIdentityAliases(): ReadonlyMap<string, string> {
  return aliases
}

export function legacyProductIdsOf(productId: string): readonly string[] {
  return [...aliases.entries()].filter(([, to]) => to === productId).map(([from]) => from)
}

export function resetProductIdentityAliasesForTests(): void {
  aliases.clear()
}
