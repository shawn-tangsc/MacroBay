/**
 * 首页两态开关（§11.1.3）：真实模式是生产默认；示例模式由**构建/开发标记**打开
 * （`VITE_HOME_DEMO`，默认关、不进设置页）。真实模式读失败走错误态，不自动降级示例。
 */
export type HomeMode = 'live' | 'example'

export function homeModeFromEnv(
  env: Readonly<Record<string, unknown>> = import.meta.env as unknown as Readonly<Record<string, unknown>>
): HomeMode {
  const value = env.VITE_HOME_DEMO
  return value === true || value === 'true' || value === '1' ? 'example' : 'live'
}
