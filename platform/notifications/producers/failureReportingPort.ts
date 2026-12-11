import type { NotificationSubmitRequest } from '../contracts/notificationContracts'
import {
  interfaceFailureRequest,
  modelCallFailureRequest,
  type InterfaceFailure,
  type ModelCallFailure
} from './failureReporting'

/**
 * 两条异常事件的**报送口**：调用点只管说「这一次真的失败了」，由组合根把提交接上。
 *
 * 为什么用注册而不是直接 import 通知运行时：`platform/network` 与各 runtime 是低层，
 * 它们 import 通知运行时就会把「通知」变成所有链路的依赖，也会绕出循环。
 * 这里只依赖契约类型；没人注册时**静默跳过**（等于这一版没接，而不是崩）。
 */
export type FailureReporter = (request: NotificationSubmitRequest) => void

let reporter: FailureReporter | null = null

export function configureFailureReporter(next: FailureReporter | null): void {
  reporter = next
}

function submit(request: NotificationSubmitRequest | null): void {
  if (request === null || reporter === null) return
  try {
    reporter(request)
  } catch {
    // 报失败这件事失败，不能把调用链原本的失败盖掉。
  }
}

export function reportModelCallFailure(input: ModelCallFailure & { occurredAt: string }): void {
  submit(modelCallFailureRequest(input))
}

export function reportInterfaceCallFailure(input: InterfaceFailure & { occurredAt: string }): void {
  submit(interfaceFailureRequest(input))
}

/** 只给用例用：把上一次注册的口子清掉，避免用例之间互相污染。 */
export function resetFailureReporterForTest(): void {
  reporter = null
}
