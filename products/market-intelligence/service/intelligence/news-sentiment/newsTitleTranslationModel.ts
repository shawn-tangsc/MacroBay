/**
 * 「标题翻译用哪个模型」的**唯一读口**（用户 2026-12-12 定）。
 *
 * 口径：申猴模块**不自己配翻译模型**，只认平台设置里的默认翻译模型
 * （设置 → 模型服务 → 默认模型，`appSettings.translationModelId`）。
 * 情报模块自己的设置里不许再出现任何翻译模型选择——界面那边正在把「翻译偏好」整块删掉。
 *
 * 为什么要有这一层：同一个值如果三处各读一次，很快会出现「评分链读一个、界面读一个、
 * 日志记一个」的三份真相。这里只做一件事：把平台值翻成 `provider:model`，读不到就给
 * `undefined`，由调用方按「回落本地 9b」处理——**不在这里替调用方选默认模型**（那会把
 * 「平台没配」和「平台配了但坏了」混成一句）。
 */

/** 只取需要的那一位，不绑整份设置（调用方传 `getAppSettings()` 的结果即可）。 */
export type TranslationModelSettings = Readonly<{ translationModelId?: string }>

/** 平台值 → `provider:model`；空串/纯空白 → `undefined`（＝平台没配）。 */
export function translationModelRefOf(settings: TranslationModelSettings | undefined): string | undefined {
  const raw = settings?.translationModelId?.trim() ?? ''
  if (raw.length === 0) return undefined
  // 平台存的就是 `provider:model` 形状；两边任一为空说明是脏值，按「没配」处理，不猜 provider。
  const [provider, ...model] = raw.split(':')
  if (provider.length === 0 || model.join(':').trim().length === 0) return undefined
  return raw
}
