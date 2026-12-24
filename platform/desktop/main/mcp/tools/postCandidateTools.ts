/**
 * Owner: platform/desktop/main/composition。
 *
 * 候选池（S3）五把 MCP 工具的**外壳**：
 * `submit_post_candidate` / `get_post_candidate` / `read_post_candidate` /
 * `decide_post_candidate` / `retry_post_candidate`。
 *
 * ## 只做转发，不写业务
 * - 形状校验、幂等、状态机、sessionId 校验、初读结论与有效期全在 we-media 侧；
 *   这里只定义工具的入参 schema、把参数原样交给 we-media 通过 `setPostCandidateToolPorts` 注册的 handler，
 *   再把结果投影成 MCP 的两种形状（文本 + `structuredContent`）。平台不 import 能力代码。
 * - `read_post_candidate` 可能返回图片：we-media handler 可返回现成的 MCP 结果（带 `content` 数组，
 *   内含标准 image 块），这里原样透出，不改写、不把 base64 写日志。
 *
 * ## 身份边界（如实写）
 * 这台 MCP 服务所有 bot 共用一份工具表、`call(input)` 没有调用者身份：
 * - `submittedBy` 是调用方**声明**，只校验形状并记录，不假装验明正身；
 * - `read`/`decide` 的 `gateSessionId` 由 we-media 的 gate job 写进给巳蛇的唤醒消息并在候选上 CAS 校验，
 *   这是真正的门；`get` 只读元数据。
 *
 * ## 回执口径
 * 新建成功只说「已提交，待巳蛇初读」+ 候选 id，**不说已入池/已入库**；幂等/去重命中返回原候选时
 * 按其实际状态如实回执（可能是已入池/已用/初读不写等），不把非待初读说成待初读。
 */
import type { McpServerTool, McpToolCallResult } from '../../../../mcp/server'

const CANDIDATE_STATUS_LABELS: Readonly<Record<string, string>> = Object.freeze({
  pending_gate: '待巳蛇初读',
  gate_failed: '判定未成',
  pooled: '已入池',
  picked: '已选进订单',
  used: '已用',
  expired: '已过期',
  rejected: '初读不写',
  discarded: '已作废'
})

export const CANDIDATE_TOOL_NAMES = Object.freeze([
  'submit_post_candidate',
  'get_post_candidate',
  'read_post_candidate',
  'list_post_candidate_context',
  'decide_post_candidate',
  'retry_post_candidate'
] as const)

/** S4 挑选两把（只有拿到唤醒消息里 pickPass 的巳蛇能用；pickPass 一次性、TTL 由 we-media 校验）。 */
export const CANDIDATE_PICK_TOOL_NAMES = Object.freeze([
  'list_post_candidates',
  'pick_post_candidates'
] as const)

/** 候选工具未接线（能力没启动 / 帖子库没打开）时的固定话，模型照此如实说，不编。 */
export const CANDIDATE_TOOLS_NOT_WIRED = '候选工具未接线（候选能力没启动或帖子库没打开），现在不能提交或查询；请如实说未接线，不要编结果。'

export type CandidateToolContext = Readonly<{ agentId?: string; agentSessionId?: string }>

/**
 * we-media 注册进来的 handler：参数原样转交。
 * `read` 的返回值可以是普通对象，也可以是 MCP 形状（含 `content` 数组，用标准 image 块回图）。
 */
export type PostCandidateToolPorts = Readonly<{
  submit: (input: unknown, context: CandidateToolContext) => Promise<unknown> | unknown
  get: (input: unknown) => Promise<unknown> | unknown
  read: (input: unknown) => Promise<unknown> | unknown
  /** 初评/挑选：只读同题上下文（池/在编/已发，§9.10.1）；未注册时工具如实回未接线。 */
  context?: (input: unknown) => Promise<unknown> | unknown
  decide: (input: unknown, context: CandidateToolContext) => Promise<unknown> | unknown
  retry: (input: unknown) => Promise<unknown> | unknown
  /** S4：`list_post_candidates` / `pick_post_candidates` 的业务 handler；未注册时工具如实回未接线。 */
  list?: (input: unknown) => Promise<unknown> | unknown
  pick?: (input: unknown) => Promise<unknown> | unknown
}>

let ports: PostCandidateToolPorts | null = null

/** we-media 启动时注册一次；传 null 清除（测试/卸载）。不注册时工具如实回「未接线」。 */
export function setPostCandidateToolPorts(next: PostCandidateToolPorts | null): void {
  ports = next
}

/**
 * 平台内其它工具（`generate_post` 改投候选）复用同一份候选入池 handler：
 * 不另开注册口、不直接读库；未接线如实回 not-wired。
 */
export async function submitCandidateViaPorts(input: unknown, context: CandidateToolContext = {}): Promise<unknown> {
  const handler = ports?.submit
  if (handler === undefined) return { ok: false, reason: 'not-wired' }
  try {
    return await handler(input, context)
  } catch (error) {
    return { ok: false, reason: 'tool-error', detail: error instanceof Error ? error.message : String(error) }
  }
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function isMcpResultShaped(value: unknown): value is McpToolCallResult {
  return value !== null && typeof value === 'object' && Array.isArray((value as { content?: unknown }).content)
}

function notWired(): McpToolCallResult {
  return {
    isError: true,
    content: [{ type: 'text', text: CANDIDATE_TOOLS_NOT_WIRED }],
    structuredContent: { ok: false, reason: 'not-wired' }
  }
}

/** 把 we-media handler 的返回投影成 MCP 结果：普通对象 → 文本 + structuredContent；MCP 形状原样透出。 */
function toMcpResult(value: unknown, options: Readonly<{ submit?: boolean }> = {}): McpToolCallResult {
  if (isMcpResultShaped(value)) return value
  const structured = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
  const base = structured === undefined ? {} : { structuredContent: structured }

  if (structured?.ok === false) {
    const reason = textOf(structured.reason) ?? textOf(structured.reasonCode) ?? 'failed'
    const text = textOf(structured.detail) ?? textOf(structured.message) ?? `候选工具失败（${reason}）。`
    return { isError: true, content: [{ type: 'text', text }], ...base }
  }

  if (options.submit === true && structured !== undefined) {
    const candidate = structured.candidate !== null && typeof structured.candidate === 'object'
      ? structured.candidate as Record<string, unknown>
      : undefined
    const candidateId = textOf(structured.candidateId) ?? textOf(candidate?.id)
    const duplicate = structured.duplicate === true || structured.idempotent === true
    const statusCode = textOf(structured.status) ?? textOf(candidate?.status)
    const statusLabel = statusCode === undefined ? undefined : (CANDIDATE_STATUS_LABELS[statusCode] ?? statusCode)
    const idSuffix = candidateId === undefined ? '' : `候选 id：${candidateId}`
    let receipt: string
    if (duplicate) {
      receipt = `重复提交，返回同一候选（当前状态：${statusLabel ?? '未记录'}）。${idSuffix}`
    } else if (statusCode === undefined || statusCode === 'pending_gate') {
      receipt = `已提交，待巳蛇初读。${idSuffix}`
    } else {
      receipt = `已受理，当前状态：${statusLabel ?? statusCode}。${idSuffix}`
    }
    return { content: [{ type: 'text', text: receipt }], ...base }
  }

  const text = value === undefined ? 'null' : JSON.stringify(value)
  return { content: [{ type: 'text', text }], ...base }
}

async function callPort(
  handler: ((input: unknown, context: CandidateToolContext) => Promise<unknown> | unknown) | undefined,
  input: unknown,
  context: CandidateToolContext,
  options: Readonly<{ submit?: boolean }> = {}
): Promise<McpToolCallResult> {
  if (handler === undefined) return notWired()
  try {
    return toMcpResult(await handler(input, context), options)
  } catch (error) {
    const message = error instanceof Error && error.message !== '' ? error.message : 'unknown'
    return {
      isError: true,
      content: [{ type: 'text', text: `候选工具执行出错：${message}` }],
      structuredContent: { ok: false, reason: 'tool-error' }
    }
  }
}

const timeField = {
  type: ['string', 'number'],
  description: '时刻（ISO 字符串或毫秒时间戳）'
}

/**
 * 兼容期：旧参数名 `sessionId` 仍收（we-media handler 两种都认）；以 `gateSessionId` 为主，
 * 缺主名时用别名补成主名再转交，等兼容期结束删掉别名即可。
 */
function withGateSessionId(raw: unknown): unknown {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return raw
  const input = raw as Record<string, unknown>
  if (typeof input.gateSessionId === 'string' && input.gateSessionId.trim() !== '') return raw
  const alias = input.sessionId
  if (typeof alias === 'string' && alias.trim() !== '') return { ...input, gateSessionId: alias }
  return raw
}

export function createPostCandidateTools(deps: Readonly<{ log?: (event: string, fields?: Record<string, unknown>) => void }> = {}): readonly McpServerTool[] {
  const call = async (
    name: string,
    handler: PostCandidateToolPorts['submit'] | undefined,
    input: unknown,
    options: Readonly<{ submit?: boolean }> = {}
  ): Promise<McpToolCallResult> => {
    deps.log?.('candidate-tool-called', { name, wired: handler !== undefined })
    return await callPort(handler, input, {}, options)
  }

  return [
    {
      name: 'submit_post_candidate',
      description:
        '把一条候选素材或候选观点投给巳蛇初读（入池主入口）。'
        + '素材池 pool=material、观点池 pool=view；contentKind 是 text/image/link。'
        + '正文 text 必传；链接给 url，图片给 imageUrl（图片由主进程下载，失败不影响候选落库）。'
        + 'submittedBy 填你自己的角色名或 agentId（当前 MCP 拿不到调用者身份，这里如实记录声明值，不猜）。'
        + '新建成功只表示「已提交，待巳蛇初读」并返回候选 id，不等于已入池；同一个 idempotencyKey 或同条去重命中返回原候选，并按原候选实际状态如实回执。'
        + '用户口头要求放 userRequest（只限转达真实用户原话，不得自造）。',
      inputSchema: {
        type: 'object',
        properties: {
          pool: { type: 'string', enum: ['material', 'view'], description: 'material=候选素材，view=候选观点' },
          contentKind: { type: 'string', enum: ['text', 'image', 'link'], description: '内容类型' },
          text: { type: 'string', description: '正文/观点原文；文字类必传' },
          title: { type: 'string', description: '标题（可空）' },
          url: { type: 'string', description: '链接（contentKind=link 时给；仅 http/https）' },
          imageUrl: { type: 'string', description: '图片地址（contentKind=image 时给；主进程下载，≤2MB，png/jpeg/webp）' },
          sourceKind: { type: 'string', enum: ['news', 'analysis', 'published', 'external', 'user', 'unknown'], description: '来源类型' },
          sourceRef: { type: 'string', description: '来源引用（如新闻/分析条目的 id）' },
          sourceLabel: { type: 'string', description: '来源显示名' },
          sourcePublishedAt: { ...timeField, description: timeField.description },
          eventAt: { ...timeField, description: '事件发生时间（ISO 字符串或毫秒时间戳）' },
          userRequest: { type: 'string', description: '真实用户口头要求原文（转达用户原话时带，不得自造）' },
          idempotencyKey: { type: 'string', description: '幂等键：同一键重放不重复入池' },
          submittedBy: { type: 'string', description: '提交方角色名或 agentId（必填；声明值，平台不验证）' },
          submittedByLabel: { type: 'string', description: '提交方显示名（可选）' }
        },
        required: ['pool', 'contentKind', 'text', 'submittedBy']
      },
      call: async (raw: unknown) => await call('submit_post_candidate', ports?.submit, raw, { submit: true })
    },
    {
      name: 'get_post_candidate',
      description:
        '按候选 id 查询一条候选的状态（只读元数据：待初读/可写入池/初读不写/判定未成/已过期/已选进订单/已用/已作废、能不能写、有效期、初读时刻与理由、提交方与来源）。'
        + '不返回图片字节与链接抓取正文；查不到就如实说查不到，不猜。',
      inputSchema: {
        type: 'object',
        properties: {
          candidateId: { type: 'string', description: '候选 id（submit_post_candidate 返回的那个）' }
        },
        required: ['candidateId']
      },
      call: async (raw: unknown) => await call('get_post_candidate', ports?.get, raw)
    },
    {
      name: 'read_post_candidate',
      description:
        '初读用：读本次初读会话里一条待初读候选的内容——正文原文、提供方与来源、图片（以图片内容块返回；看不到图就如实说读不了，不要猜图里内容，记判定未成）、链接由主进程读取正文。'
        + 'gateSessionId 用唤醒消息里给的那一个（旧名 sessionId 兼容期内仍收，建议用 gateSessionId）；只允许本次会话待初读的候选。',
      inputSchema: {
        type: 'object',
        properties: {
          gateSessionId: { type: 'string', description: '初读会话 id（唤醒消息里给的 gateSessionId）' },
          sessionId: { type: 'string', description: '旧参数名（兼容期保留，等同 gateSessionId）' },
          candidateId: { type: 'string', description: '候选 id' }
        },
        required: ['gateSessionId', 'candidateId']
      },
      call: async (raw: unknown) => await call('read_post_candidate', ports?.read, withGateSessionId(raw))
    },
    {
      name: 'list_post_candidate_context',
      description:
        '初评/挑选看同题线索（只读）：gate 模式带 gateSessionId+candidateId（本次待初读候选），'
        + '挑选模式带 pickPass。返回当前池（已入库可写未过期）、在编/审中、已发单的紧凑条目'
        + '（标题、来源、链接、id、状态、正文前 160 字）；不返回全文、图片/链接正文或凭据。'
        + '省略 section 时 gate 回池+在编+已发、pick 回在编+已发；默认一页 50、上限 100；返回 nextCursor 时带同一 section+cursor 继续翻页直到没有（至少把可能同题的池内候选翻完），不能只看第一页。'
        + '同不同题由你判断，代码不按关键词/相似度筛选。',
      inputSchema: {
        type: 'object',
        properties: {
          gateSessionId: { type: 'string', description: '初读会话 id（gate 模式必带，与 candidateId 配对）' },
          sessionId: { type: 'string', description: '旧参数名（兼容期保留，等同 gateSessionId）' },
          candidateId: { type: 'string', description: '当前待初读候选 id（gate 模式必带）' },
          pickPass: { type: 'string', description: '挑选凭据（pick 模式必带；与 gateSessionId/candidateId 二选一）' },
          section: { type: 'string', enum: ['pool', 'active', 'published'], description: '要翻页的区；省略时按模式返回默认区第一页' },
          cursor: { type: 'string', description: '上一页 nextCursor（须同时给 section）' },
          limit: { type: 'number', description: '每页条数，默认 50、上限 100' }
        }
      },
      call: async (raw: unknown) => await call('list_post_candidate_context', ports?.context, raw)
    },
    {
      name: 'decide_post_candidate',
      description:
        '初读用：对一条待初读候选给出结论（accept=进池可写，reject=初读不写，failed=判定未成）。'
        + 'accept 必须 canWrite=writable 并给有效期 validityKind（duration 带 validityHours>0，或 until_next_release 带具体 validUntil 时刻，或 none）；'
        + 'reject 必须 canWrite=unwritable、validityKind=none 并写理由；failed 必须写理由。形状不合会被拒绝，不要猜默认值。'
        + 'accept 与 reject 都必须给六维 score（audience 0-5、hook/wallet/timing/source/writable 各 0-3，整数）；'
        + '代码按公式算总分并落库（只算术与范围校验，不设及格线/不当 accept/reject 门槛）；failed 不打分。'
        + 'duplicateOf 只许 reject：同一事实重复，填原候选 id；supersedesId 只许 accept：同事件新进展，填被替换的旧 pooled 候选 id；'
        + '结构化指针只能指向与当前候选同一池的候选（素材对素材、观点对观点）；异池同题只能写进 reason，不能作指针/替换；'
        + '两者不得同给或自指，与 outcome 不配会被拒。'
        + '理由 reason 会原样展示给用户。',
      inputSchema: {
        type: 'object',
        properties: {
          gateSessionId: { type: 'string', description: '初读会话 id（唤醒消息里给的 gateSessionId）' },
          sessionId: { type: 'string', description: '旧参数名（兼容期保留，等同 gateSessionId）' },
          candidateId: { type: 'string', description: '候选 id' },
          outcome: { type: 'string', enum: ['accept', 'reject', 'failed'], description: '初读结论' },
          canWrite: { type: 'string', enum: ['writable', 'unwritable'], description: '能否引用来写帖' },
          validityKind: { type: 'string', enum: ['duration', 'until_next_release', 'none'], description: '有效期类型' },
          validityHours: { type: 'number', description: 'validityKind=duration 时的有效小时数（>0）' },
          validUntil: { ...timeField, description: 'validityKind=until_next_release 时的到期时刻（ISO 或毫秒，必须晚于现在）' },
          reason: { type: 'string', description: '初读结论的理由（原样展示给用户）' },
          score: {
            type: 'object',
            description: '六维评分（accept/reject 必填；failed 不评）：audience 0-5，其余各 0-3，均为整数',
            properties: {
              audience: { type: 'integer', minimum: 0, maximum: 5 },
              hook: { type: 'integer', minimum: 0, maximum: 3 },
              wallet: { type: 'integer', minimum: 0, maximum: 3 },
              timing: { type: 'integer', minimum: 0, maximum: 3 },
              source: { type: 'integer', minimum: 0, maximum: 3 },
              writable: { type: 'integer', minimum: 0, maximum: 3 }
            },
            required: ['audience', 'hook', 'wallet', 'timing', 'source', 'writable']
          },
          duplicateOf: { type: 'string', description: '同一事实重复时的原候选 id（只许 outcome=reject）' },
          supersedesId: { type: 'string', description: '同事件新进展时被替换的旧 pooled 候选 id（只许 outcome=accept）' }
        },
        required: ['gateSessionId', 'candidateId', 'outcome']
      },
      call: async (raw: unknown) => await call('decide_post_candidate', ports?.decide, withGateSessionId(raw))
    },
    {
      name: 'retry_post_candidate',
      description:
        '对判定未成（gate_failed）的候选重试初读：回到待初读并重新排队；只有 gate_failed 可以重试，已判/已过期/已作废不可重试。',
      inputSchema: {
        type: 'object',
        properties: {
          candidateId: { type: 'string', description: '候选 id' },
          reason: { type: 'string', description: '重试说明（可空）' },
          submittedBy: { type: 'string', description: '重试方角色名或 agentId（可选；如实声明，平台不猜；不传记 system）' },
          submittedByLabel: { type: 'string', description: '重试方显示名（可选）' }
        },
        required: ['candidateId']
      },
      call: async (raw: unknown) => await call('retry_post_candidate', ports?.retry, raw)
    },
    {
      name: 'list_post_candidates',
      description:
        '挑选用（需要 pickPass）：列出两池里当前可挑的候选（已入池、可写、未过期），含编号/池/标题/正文/提供方/有效期状态/入池时刻与计数。'
        + 'pickPass 用唤醒消息里给的那一个（一次性、有有效期）；只读，不含图片字节、链接正文与初读理由。',
      inputSchema: {
        type: 'object',
        properties: {
          pickPass: { type: 'string', description: '挑选凭据（唤醒消息里给的 pickPass）' }
        },
        required: ['pickPass']
      },
      call: async (raw: unknown) => {
        const handler = ports?.list
        deps.log?.('candidate-tool-called', { name: 'list_post_candidates', wired: handler !== undefined })
        return handler === undefined
          ? notWired()
          : await callPort(handler, raw, {})
      }
    },
    {
      name: 'pick_post_candidates',
      description:
        '挑选并起单（需要 pickPass）：主内容由 primaryMaterialId 或 primaryViewId 至少给一个；两者都给时 material 主、view 补充；只给 primaryViewId 时观点作主内容（只当观点、不当事实与读数，引用须带 @handle 与原帖链接）。'
        + '补充素材只用 supplementaryMaterialIds（仅素材池，去重、不含主）；观点最多 1 条。'
        + '候选必须已入池、可写、未过期；缺凭据/已用过/已过期/候选不可挑会被具名拒绝，不跳过。'
        + '成功表示巳蛇挑选起单并跑完整 11 棒（不是直接成帖）；同一 pass 只能成一次。',
      inputSchema: {
        type: 'object',
        properties: {
          pickPass: { type: 'string', description: '挑选凭据（唤醒消息里给的 pickPass）' },
          primaryMaterialId: { type: 'string', description: '主素材候选 id（素材池且可挑；可空；与 primaryViewId 至少给一个；两者都给时 material 主）' },
          supplementaryMaterialIds: {
            type: 'array',
            items: { type: 'string' },
            description: '补充素材候选 id（仅素材池；可空、去重、不含 primaryMaterialId / primaryViewId）'
          },
          primaryViewId: { type: 'string', description: '观点候选 id（可空，最多 1 条；只给它时作主内容；与 primaryMaterialId 都给时作补充观点）' },
          readerMessage: { type: 'string', description: '读者原话/附加要求（原样，不摘要不改写）；没有不传' }
        },
        required: ['pickPass']
      },
      call: async (raw: unknown) => {
        const handler = ports?.pick
        deps.log?.('candidate-tool-called', { name: 'pick_post_candidates', wired: handler !== undefined })
        return handler === undefined
          ? notWired()
          : await callPort(handler, raw, {})
      }
    }
  ]
}
