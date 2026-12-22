/**
 * 扫描器的通用装配：把可选的通知相位接进扫描器，并原样透传扫描器自己的依赖。
 *
 * 通知相位读什么、判什么、往哪落，以及扫描器的具体绑定（产物、消息、板位计划），都由调用方
 * （能力公开入口 / 产品装配）注入；平台只负责这一层转发，不认识任何领域。
 */
export function createRuntimeSignalScanRunner<
  TNotificationDeps,
  TBaseDeps extends object,
  TRunner
>(input: Readonly<{
  /** 扫描器本身的依赖（不含通知相位）。 */
  runnerDeps: TBaseDeps
  /**
   * 组装这一拍的通知相位依赖；`undefined` 表示这条相位本轮不接（headless / 未接线）。
   */
  createNotifications: () => TNotificationDeps | undefined
  /** 用完整依赖建扫描器（由调用方的扫描器绑定提供）。 */
  createRunner: (deps: TBaseDeps & { marketStateNotifications?: TNotificationDeps }) => TRunner
}>): TRunner {
  const marketStateNotifications = input.createNotifications()
  return input.createRunner(
    marketStateNotifications === undefined
      ? input.runnerDeps
      : { ...input.runnerDeps, marketStateNotifications }
  )
}
