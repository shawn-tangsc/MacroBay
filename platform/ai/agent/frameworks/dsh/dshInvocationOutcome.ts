/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 「让 DSH 干一件事并等它干完」的**结果映射**（架构师 2026-12-05 契约 `docs-private/0bf15be`）。
 *
 * 传输（`/api/bot/{botId}/messages` + run SSE）与端口不在这里；这里只把一份 **run 视图**翻成
 * 调用方能直接用的四态 + 闭集码，谁也不用再各自解释一遍 run 字段：
 *
 * | run 视图 | 结果 |
 * |---|---|
 * | `status: queued / running` | `running`（还没到终态；到点仍如此是 `timeout`） |
 * | `status: completed` + `output.text` 非空 | `completed`（带文本、截断标记、工具步骤由调用方自取） |
 * | `status: completed` + 空文本 | `failed / dsh-empty-output`（终态但没内容，**不是成功**） |
 * | `status: completed` + `output.truncated` | `failed / dsh-output-truncated`（半截正文不许当结果） |
 * | `pendingAction` 存在 | `waiting-human`（等人审批，**不占超时预算**） |
 * | `status: failed` + 额度码 | `failed / dsh-model-quota`（**不自动重试**，重试只会再失败一次） |
 * | `status: failed` + 其它码 | `failed / dsh-run-failed`，原始码进 detail（不吞） |
 * | `status: stopped` + `api/host-restarted` | `unavailable / dsh-unavailable`（进程级断，幂等记录也没了） |
 * | `status: stopped` + 其它 | `failed / dsh-run-stopped` |
 * | 视图读不到 | `unavailable / dsh-unavailable` |
 *
 * 额度码出处（安装包，不是猜）：`src/host/turns.js:20` 的 `BLOCKING_CODES` 含
 * `QUOTA` / `ACCOUNT_QUOTA` / `LOCAL_AGENT_QUOTA`；`runs.js:282` 的进程重启记录是
 * `{ code: 'api/host-restarted' }`；终态闭集在 `runs.js:19`（completed / stopped / failed）。
 * 真实样本：今天这条线的模型调用就有过 `ACCOUNT_QUOTA 402 Insufficient Balance`。
 */

/**
 * 会影响**所有任务**的两类原因（用户 2026-12-05：这两类才发系统通知，其余复用任务自己的失败通知）。
 * 平台只认这两条；产品侧的通知分层引用它，不另写一份判断。
 */
export const dshSystemLevelFailureCodes: readonly string[] = Object.freeze(['dsh-model-quota', 'dsh-unavailable'])

/** 额度类失败码（闭集；未列进来的一律按普通失败透传，不假装能识别）。 */
export const dshQuotaErrorCodes: readonly string[] = Object.freeze(['QUOTA', 'ACCOUNT_QUOTA', 'LOCAL_AGENT_QUOTA'])

/**
 * 卡死（watchdog）判据：run 一直 running、且这么久**没有任何事件或 usage 增长**，
 * 就先查一次 run 视图；视图仍说 running 才判 `dsh-run-timeout`。
 *
 * 为什么是 120 秒：日报一期首轮 22.7k 字符（约 14–23k tokens），流式出第一段通常在 10–30 秒内；
 * 120 秒没有任何一个事件已经越过「慢」进入「像卡住」。**总超时仍由业务给**（日报 300–600s），
 * 这两个数不是一回事：watchdog 抓卡死，总超时兜底。
 */
export const dshWatchdogPolicy = Object.freeze({ idleProbeMs: 120_000 })

export type DshRunStatus = 'queued' | 'running' | 'completed' | 'stopped' | 'failed'

export type DshRunSnapshot = Readonly<{
  runId: string
  status: DshRunStatus
  output?: Readonly<{ text?: string | null; truncated?: boolean }> | null
  error?: Readonly<{ code?: string | null; message?: string | null }> | null
  pendingAction?: unknown
  /** 这一轮的工具调用（transport 拿到才给；旧快照没有这个字段）。 */
  toolCalls?: readonly Readonly<{ name: string; callId: string | null }>[]
}>

export type DshInvocationOutcome =
  | Readonly<{ state: 'running'; runId: string }>
  | Readonly<{ state: 'waiting-human'; runId: string }>
  | Readonly<{ state: 'completed'; runId: string; text: string }>
  | Readonly<{
    state: 'failed'
    runId: string
    /**
     * `dsh-not-ready` / `dsh-send-timeout` / `dsh-read-timeout` 是**还没跑起来**这一档
     * （冷启动窗口、发送与读基线的那一跳到点），不是「跑了没通过」也**不是**系统级故障：
     * 三条都可重试，且都不发系统通知——真起不来才是 `dsh-unavailable`。
     */
    code: 'dsh-model-quota' | 'dsh-unauthorized' | 'dsh-bot-not-found' | 'dsh-route-not-found' | 'dsh-endpoint-method' | 'dsh-handshake-headers-too-large' | 'dsh-run-failed' | 'dsh-run-stopped' | 'dsh-empty-output' | 'dsh-output-truncated' | 'dsh-not-ready' | 'dsh-send-timeout' | 'dsh-read-timeout' | 'dsh-run-not-started' | 'dsh-queue-timeout'
    /** 原始失败码/说明（给排查，不给读者）；额度那条也带上，便于确认是哪一类额度。 */
    detail?: string
    /** 额度类**永远不可重试**：重试只是再撞一次同一堵墙。其余按调用方策略。 */
    retryable: boolean
  }>
  | Readonly<{ state: 'timeout'; runId: string; code: 'dsh-run-timeout' }>
  | Readonly<{ state: 'unavailable'; code: 'dsh-unavailable'; detail?: string }>

const textOf = (snapshot: DshRunSnapshot): string => {
  const text = snapshot.output?.text
  return typeof text === 'string' ? text : ''
}

/** 一份 run 视图 → 四态。`timedOut` 只由调用方按**业务给的总超时**传进来。 */
export function dshOutcomeOf(
  snapshot: DshRunSnapshot | undefined | null,
  options: Readonly<{ timedOut?: boolean; neverStarted?: boolean }> = {}
): DshInvocationOutcome {
  if (snapshot === undefined || snapshot === null) return { state: 'unavailable', code: 'dsh-unavailable', detail: 'run-view-missing' }
  const { runId } = snapshot
  if (snapshot.pendingAction !== undefined && snapshot.pendingAction !== null) return { state: 'waiting-human', runId }
  if (snapshot.status === 'queued' || snapshot.status === 'running') {
    // **「从未开始」与「跑一半卡住」必须两个码**（2026-12-08）：前者立刻重试有意义，
    // 后者重试是白费；写成一个码会让调用方对一种情形做错决定。
    if (options.neverStarted === true) {
      return { state: 'failed', runId, code: 'dsh-run-not-started', detail: 'no progress event ever observed', retryable: true }
    }
    return options.timedOut === true ? { state: 'timeout', runId, code: 'dsh-run-timeout' } : { state: 'running', runId }
  }
  const rawCode = typeof snapshot.error?.code === 'string' ? snapshot.error.code : ''
  // 鉴权失败（DSH 自己给的 401/403 或我们握手时拿不到凭据）单独一码：它不是「跑了被停」，
  // 重试也不会好，读者/运维要看到的是「凭据不对」，不是「这次被停掉了」。
  // bot 不存在（404 / bot/not-found）：这是**路由/身份**问题，不是服务端坏了——别混进 run-failed。
  // 打到错的服务/错的方法（405）：与「跑挂了」分开——真机是 `/v1/...` 打到 host 端口回 405。
  if (rawCode === 'http-405' || rawCode === 'dsh-endpoint-method') {
    return { state: 'failed', runId, code: 'dsh-endpoint-method', detail: rawCode, retryable: false }
  }
  // 路径写错：与「bot 不存在」分开——真机就是 `/api/bot/...` 被拒成 404。
  if (rawCode === 'dsh-route-not-found' || rawCode === 'http-404') {
    return { state: 'failed', runId, code: 'dsh-route-not-found', detail: rawCode, retryable: false }
  }
  if (rawCode === 'bot/not-found' || rawCode === 'dsh-bot-not-found') {
    return { state: 'failed', runId, code: 'dsh-bot-not-found', detail: rawCode, retryable: false }
  }
  if (rawCode === 'dsh-unauthorized' || rawCode === 'AUTH' || rawCode === 'INVALID_CREDENTIAL' || rawCode === 'MISSING_CREDENTIAL') {
    return { state: 'failed', runId, code: 'dsh-unauthorized', detail: rawCode, retryable: false }
  }
  const detail = [rawCode, typeof snapshot.error?.message === 'string' ? snapshot.error.message : ''].filter((part) => part !== '').join(': ')
  /**
   * 请求头过大（真机：`431 Request Header Fields Too Large`）。
   *
   * 与「凭据不对」分开：读者要做的是**清掉过大的请求头**，不是去设置里改密钥；
   * 归进 `dsh-unauthorized` 会把人指去做一件没用的事（用户 2026-11-28 的口径）。
   */
  if (rawCode === 'dsh-handshake-headers-too-large') {
    return { state: 'failed', runId, code: 'dsh-handshake-headers-too-large', ...(detail === '' ? {} : { detail }), retryable: true }
  }
  /**
   * 冷启动那一档（用户 2026-12-08 05:2x）：进程还在起、或发送/读基线的那一跳到点。
   * 三条都在「模型还没开始写」之前发生，所以既不是 `dsh-run-failed`（跑了没通过），
   * 也不是 `dsh-unavailable`（系统级、要发通知）——归「还没跑起来，稍后重试」。
   */
  if (rawCode === 'dsh-not-ready') return { state: 'failed', runId, code: 'dsh-not-ready', ...(detail === '' ? {} : { detail }), retryable: true }
  if (rawCode === 'dsh-send-timeout') return { state: 'failed', runId, code: 'dsh-send-timeout', ...(detail === '' ? {} : { detail }), retryable: true }
  if (rawCode === 'dsh-read-timeout') return { state: 'failed', runId, code: 'dsh-read-timeout', ...(detail === '' ? {} : { detail }), retryable: true }
  if (snapshot.status === 'completed') {
    const text = textOf(snapshot)
    if (text.trim() === '') return { state: 'failed', runId, code: 'dsh-empty-output', ...(detail === '' ? {} : { detail }), retryable: true }
    if (snapshot.output?.truncated === true) return { state: 'failed', runId, code: 'dsh-output-truncated', detail: detail === '' ? 'output-truncated' : detail, retryable: false }
    return { state: 'completed', runId, text }
  }
  // 进程级断：宿主重启把还在跑的 run 记成 stopped + api/host-restarted——那不是「跑完了被停」，
  // 是整条通道没了（DSH 侧的幂等记录也一起没了），必须与普通 stopped 分开。
  if (rawCode === 'api/host-restarted') return { state: 'unavailable', code: 'dsh-unavailable', detail }
  if (snapshot.status === 'stopped') return { state: 'failed', runId, code: 'dsh-run-stopped', ...(detail === '' ? {} : { detail }), retryable: true }
  if (dshQuotaErrorCodes.includes(rawCode)) {
    return { state: 'failed', runId, code: 'dsh-model-quota', detail: detail === '' ? rawCode : detail, retryable: false }
  }
  return { state: 'failed', runId, code: 'dsh-run-failed', ...(detail === '' ? {} : { detail }), retryable: true }
}
