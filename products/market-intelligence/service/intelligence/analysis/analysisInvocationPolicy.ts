/**
 * 调用侧边界：一次运行用哪个模型、一次调用等多久、非法回复怎么归因。
 *
 * 从编排器抽出（那份文件贴着体积门禁），判据与注释原样搬过来，行为不变。
 */
import { MARKET_ANALYSIS_ERROR_CODES } from '../../../contracts/marketAnalysisContracts'

// The market snapshot can contain a bounded historical ETF/funding window. The
// owner of this policy keeps the model and job budgets aligned with that input
// size; changing either value requires updating the corresponding regression
// tests and job policy.
//
// The budget has to cover the *whole* answer, not the first token: the call is one non-streamed
// request that must return the complete structured JSON (see `requestOpenAiCompatibleChatCompletion`).
// At 120s a reasoning model that spends a minute thinking and then emits the schema had no room to
// finish, and every such run was published as `analysis-timeout`. Four minutes covers a thinking
// model on this input size while still ending a genuinely hung connection; a real timeout still
// surfaces, it just no longer arrives before the model could have answered.
/**
 * 冷启动时「这次运行该用哪个模型」的解析边界。
 *
 * 运行行入队时本该带着模型（`modelProviderId` / `modelId`），但启动恢复补排的运行是旧行，
 * 没有这两个字段。调用前必须把它们解析出来；解析不到就**不发调用**——退回「第一个可用供应商」
 * 会把读者没选的模型叫起来（本机冷启动就是这样落到 Silicon 的 401 上，界面再把它说成「检查连接」）。
 *
 * 第一次解析为空时等一小会儿再问一次就够了：模型选择读的是本地设置，不存在慢网络，
 * `retryDelayMs` 不是网络兜底，只是覆盖「刚启动、第一次读还没回来」这一个窗口。
 */
export const analysisModelResolutionPolicy = Object.freeze({
  attempts: 2,
  retryDelayMs: 250
})

export const marketAnalysisInvocationPolicy = Object.freeze({
  modelTimeoutMs: 240_000,
  /**
   * One immediate repair attempt after a contract rejection, inside the same run.
   *
   * A reply outside the schema is usually a sampling accident, not a broken prompt: the same
   * reader pressed the button again and the second answer was published. Re-asking in place keeps
   * the frozen snapshot and the run row, and the reader never sees a failure they have to act on.
   * The enclosing job budget (`marketAnalysisJobPolicy.runTimeoutMs`) must cover both attempts.
   */
  maxModelAttempts: 2
})

export function mapInvocationError(errorCode: string): string {
  if (errorCode === 'model-not-ready' || errorCode === 'provider-disabled' || errorCode === 'missing-api-key') return MARKET_ANALYSIS_ERROR_CODES.providerNotReady
  if (errorCode === 'timeout') return MARKET_ANALYSIS_ERROR_CODES.timeout
  // A reply that is not JSON at all is a different defect from a JSON object with the wrong
  // shape, and the reader can act on the difference ("it was cut off" vs "it invented a field").
  // Keeping both as `analysis-invalid-output-schema` is what made every rejection read the same.
  if (errorCode === 'invalid-json') return MARKET_ANALYSIS_ERROR_CODES.invalidJson
  if (errorCode === 'schema-validation-failed') return MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema
  return MARKET_ANALYSIS_ERROR_CODES.providerError
}
