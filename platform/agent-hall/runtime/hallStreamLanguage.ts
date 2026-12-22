/**
 * 流水行的界面语言缓存（§9.5）：写记录是同步事务，拿不到 async 的 `getAppLanguage`；
 * 装配时由平台 hooks 预热一次，并在「设置已提交」后跟着切。缺省中文（测试与未接设置时）。
 */
export type HallStreamLanguage = 'zh-CN' | 'en-US'

let language: HallStreamLanguage = 'zh-CN'

export function currentHallStreamLanguage(): HallStreamLanguage {
  return language
}

export function setHallStreamLanguage(next: HallStreamLanguage | string): void {
  if (next === 'zh-CN' || next === 'en-US') language = next
}

export function resetHallStreamLanguageForTests(): void {
  language = 'zh-CN'
}
