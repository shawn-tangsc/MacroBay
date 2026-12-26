/**
 * S2 逐身份 hooks 驱动开关（本能力自有）：列出已切到平台 `createHooksAnalysisRunDriver`
 * 的 analysisId。改本文件即可开/关本能力自己的身份，生成物 `analysisHooksSwitches.ts`
 * 直接引用这里；声明的身份必须在本能力已装配的 hooks 注册表中。
 */
export const marketOpenAnalysisHooksSwitch: readonly Readonly<{ analysisId: string }>[] = Object.freeze([
  Object.freeze({ analysisId: 'daily-strategy' }),
  Object.freeze({ analysisId: 'intraday-review' })
])
