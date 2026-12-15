import { reportModelCallFailure } from '../../../notifications/producers/failureReportingPort'
import { isAuthOrQuotaFailure } from '../../../notifications/producers/failureKind'

/**
 * 「一次模型调用」的失败报送：重试在更上层（属于另一轮运行），这里失败即最终失败。
 * 鉴权/额度按平台已有机器码排除，不按报错文本猜。
 */
export async function withModelCallFailureReport<T>(
  model: { providerId: string; modelId: string },
  run: () => Promise<T>
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    reportModelCallFailure({
      final: true,
      kind: isAuthOrQuotaFailure(error) ? 'auth' : 'no-result',
      provider: model.providerId,
      model: model.modelId,
      occurredAt: new Date().toISOString()
    })
    throw error
  }
}
