/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 读一个群的**原文**：`POST /api/bot` 的 `state`（群名 → 群 id）与 `room-chat`（某群尾部条目）。
 *
 * 为什么需要它（2026-12-13 用户点出的根）：一帖一群的结论过去靠「问主 Bot 转述、再从回话里抠
 * `<稿>`／`<结论>` 标记」；转述会摘要、会被截、必须照格式写，任何一环丢了就只剩「没交稿」。
 * 群里巳蛇自己说的那句话才是事实——谁说的、几点、原话。这个端口只做这件事：把原文读回来。
 *
 * 边界（架构师口径）：
 * - **只读**：只调 `state` 与 `room-chat`，两者都在 ds-bot 的只读集合里（`channel.js:717`），
 *   不需要新的权限面，也不需要动 DSH 或 ds-bot 一行代码。
 * - **fail-closed**：外层 `ok` 不为真、字段形状不对、端点不存在 → **具名错误，绝不返回空数组**。
 *   `ok:true, lines:[]`（群里确实没说话）与 `ok:false`（我们没读到）是两种东西，调用方必须分开处理。
 * - **不做判断**：这里没有「哪条算稿」「哪条算结论」的语义判断，只按原样返回条目。
 *   判断归上层，且只能拿去问模型，不许用格式或句式在代码里卡。
 * - **形状来源**：随包 ds-bot 0.4.9 源码读出——`mobile.js:414`（roomChat 入参 `roomId`）、
 *   `:143-161`（条目 `{kind,name,text,time,messageId}`）、`channel.js:547`（`state.value.rooms`）。
 *   **真机未验证**；首次真机按本文件末尾清单逐项核，对不上就是 `shape-changed`，不是空。
 */

/** 一次读回多少条尾部条目（够覆盖「开场 → 讨论 → 定稿」的收尾，又不至于把整群搬进内存）。 */
export const GROUP_TAIL_DEFAULT_LIMIT = 12
/** 上限：再多就是调用方写错了，不是需求。 */
export const GROUP_TAIL_MAX_LIMIT = 50

/** 读失败的种类（闭集；每一种在调用方都必须有自己的处置，不许合并成「读不到」一句）。 */
export type GroupReadFailureKind =
  /** 子进程拉不起来（应用刚起或已退出）。可重试。 */
  | 'child-not-running'
  /** 握手/鉴权被拒（换成 431 也归这里，原因在 detail）。 */
  | 'auth-rejected'
  /** 按 id 或名字都没找到这个群。 */
  | 'room-not-found'
  /** 同名群不止一个：按名字读会读到别人那个，**不许猜**，要么用 id，要么换名。 */
  | 'room-ambiguous'
  /** 端点缺失，或返回体不是我们认识的样子（契约变了）。**不是「群里没人说话」**。 */
  | 'shape-changed'
  /** 请求本身失败（网络/5xx/超时）。 */
  | 'read-failed'

/** 群的一条原文。`seq` 是群账本序号（`messageId: 'line:<seq>'`），没有就是 null。 */
export type GroupTailLine = Readonly<{
  seq: number | null
  /** 发言人显示名（用户自己发的没有名字，是空串）。 */
  who: string
  /** 毫秒时间戳；条目没带就是 null。 */
  at: number | null
  text: string
  kind: 'user' | 'bot'
}>

/** 定位一个群：给 id 最稳；给名字时要求**唯一命中**。 */
export type GroupRoomRef = Readonly<{ roomId?: string; name?: string }>

export type GroupTailResult =
  | Readonly<{ ok: true; roomId: string; roomName: string | null; lines: readonly GroupTailLine[] }>
  | Readonly<{ ok: false; kind: GroupReadFailureKind; detail?: string }>

type Failure = Extract<GroupTailResult, { ok: false }>

export type GroupReaderDeps = Readonly<{
  /** 复用旁路的 start() 单飞；不会起第二个进程。 */
  ensureChild: () => Promise<{ ok: true; url: string } | { ok: false; detail?: string }>
  fetchImpl: typeof fetch
  log?: (event: string, fields?: Record<string, unknown>) => void
}>

export type GroupReader = Readonly<{
  readTail: (input: Readonly<{ ref: GroupRoomRef; limit?: number }>) => Promise<GroupTailResult>
}>

const failure = (kind: GroupReadFailureKind, detail?: string): Failure =>
  Object.freeze({ ok: false, kind, ...(detail === undefined ? {} : { detail }) })

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const clampLimit = (limit: number | undefined): number => {
  if (limit === undefined || !Number.isFinite(limit)) return GROUP_TAIL_DEFAULT_LIMIT
  return Math.min(GROUP_TAIL_MAX_LIMIT, Math.max(1, Math.trunc(limit)))
}

type Channel = Readonly<{ call: (endpoint: string, payload: unknown, notFoundKind: GroupReadFailureKind) => Promise<{ ok: true; value: unknown } | Failure> }>

/**
 * 握手与一次调用。**与 `createDsBotChat` 里的那段同形**（同一个服务端票据机制）：
 * GET 带 token 的地址 → 收 Set-Cookie → 之后带 cookie 调 `/api/bot`。
 *
 * 这里没有抽成与 chat 共用的一份，是因为那一份正在被频道线跑着；把它挪动属于重构，
 * 不在这一笔的范围里。两处若将来出现分歧，以这段注释为准去对齐（不是复制粘贴的第二套语义）。
 */
async function openChannel(deps: GroupReaderDeps): Promise<{ ok: true; channel: Channel } | Failure> {
  let child = await deps.ensureChild()
  if (!child.ok) child = await deps.ensureChild()
  if (!child.ok) return failure('child-not-running', child.detail)

  let base: string
  let cookie: string | null = null
  try {
    const address = new URL(child.url)
    base = address.origin
    const handshake = await deps.fetchImpl(child.url, { method: 'GET' })
    if (!handshake.ok) return failure('auth-rejected', `handshake ${handshake.status}`)
    const raw = typeof handshake.headers.getSetCookie === 'function' ? handshake.headers.getSetCookie()[0] ?? '' : ''
    cookie = raw.split(';')[0]?.trim() ?? null
    if (cookie === '') cookie = null
  } catch (error) {
    return failure('read-failed', `handshake: ${messageOf(error)}`)
  }

  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (cookie !== null) headers.cookie = cookie
  const call: Channel['call'] = async (endpoint, payload, notFoundKind) => {
    let response: Response
    try {
      response = await deps.fetchImpl(`${base}/api/bot`, {
        method: 'POST', headers, body: JSON.stringify({ endpoint, payload })
      })
    } catch (error) {
      return failure('read-failed', `${endpoint}: ${messageOf(error)}`)
    }
    if (response.status === 401 || response.status === 403) return failure('auth-rejected', `${endpoint} ${response.status}`)
    if (!response.ok) return failure('read-failed', `${endpoint} ${response.status}`)

    let body: unknown
    try {
      body = await response.json()
    } catch (error) {
      return failure('shape-changed', `${endpoint}: body is not json (${messageOf(error)})`)
    }
    if (body === null || typeof body !== 'object') return failure('shape-changed', `${endpoint}: body is not an object`)

    const record = body as Record<string, unknown>
    if (!('ok' in record)) return { ok: true, value: body }
    if (record.ok === true) return { ok: true, value: record.value }

    // ds-bot 信封：`{ ok:false, error:{ code, message } }`。没注册的端点与不存在的对象都回 bot/not-found，
    // 所以由每个调用点自己说是哪一种（notFoundKind），这里不猜。
    const error = record.error !== null && typeof record.error === 'object' ? record.error as Record<string, unknown> : undefined
    const code = typeof error?.code === 'string' ? error.code : ''
    if (code === 'bot/not-found') return failure(notFoundKind, `${endpoint}: ${code}`)
    return failure('read-failed', `${endpoint}: ${code === '' ? 'not-ok' : code}`)
  }

  return { ok: true, channel: { call } }
}

type RoomSummary = Readonly<{ id: string; name: string }>

/** `state.value.rooms` → `{id,name}`；形状不对就是 shape-changed（不是「没有群」）。 */
function readRooms(value: unknown): { ok: true; rooms: readonly RoomSummary[] } | Failure {
  if (value === null || typeof value !== 'object') return failure('shape-changed', 'state: value is not an object')
  const rooms = (value as Record<string, unknown>).rooms
  if (!Array.isArray(rooms)) return failure('shape-changed', 'state: rooms is not an array')
  const parsed: RoomSummary[] = []
  for (const entry of rooms) {
    if (entry === null || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const id = typeof record.id === 'string' ? record.id : ''
    const name = typeof record.name === 'string' ? record.name : ''
    if (id === '') continue
    parsed.push({ id, name })
  }
  // 有数组、有条目，却一条都认不出：契约变了。空的 rooms 数组才是「这个团队没有群」。
  if (rooms.length > 0 && parsed.length === 0) return failure('shape-changed', 'state: no room has an id')
  return { ok: true, rooms: parsed }
}

function pickRoom(rooms: readonly RoomSummary[], ref: GroupRoomRef): { ok: true; room: RoomSummary } | Failure {
  if (ref.roomId !== undefined && ref.roomId !== '') {
    const hit = rooms.find((room) => room.id === ref.roomId)
    // 给了 id 还在问：回查一次是为了确认这个群还在（解散/删库后 id 会失效）。
    return hit === undefined ? failure('room-not-found', `roomId ${ref.roomId}`) : { ok: true, room: hit }
  }
  const name = (ref.name ?? '').trim()
  if (name === '') return failure('room-not-found', 'no roomId and no name')
  const matches = rooms.filter((room) => room.name === name)
  if (matches.length === 0) return failure('room-not-found', name)
  if (matches.length > 1) return failure('room-ambiguous', `${name} × ${matches.length}`)
  const [only] = matches
  return only === undefined ? failure('room-not-found', name) : { ok: true, room: only }
}

/** 一条 session 条目 → 一行原文；不是人话（事件、工具行、空文本）返回 null。 */
function toLine(entry: unknown): GroupTailLine | null {
  if (entry === null || typeof entry !== 'object') return null
  const record = entry as Record<string, unknown>
  const kind = record.kind
  if (kind !== 'user' && kind !== 'bot') return null
  const text = typeof record.text === 'string' ? record.text : ''
  if (text.trim() === '') return null
  const messageId = typeof record.messageId === 'string' ? record.messageId : ''
  const raw = messageId.startsWith('line:') ? Number(messageId.slice('line:'.length)) : null
  return {
    seq: raw !== null && Number.isInteger(raw) ? raw : null,
    who: typeof record.name === 'string' ? record.name : '',
    at: typeof record.time === 'number' && Number.isFinite(record.time) ? record.time : null,
    text,
    kind
  }
}

export function createGroupReader(deps: GroupReaderDeps): GroupReader {
  return {
    async readTail({ ref, limit }) {
      const channel = await openChannel(deps)
      if (!channel.ok) {
        deps.log?.('bypass-embed.group-read.failed', { kind: channel.kind, detail: channel.detail })
        return channel
      }

      // 给了 id 就不查 state：少一次大响应，也少一个「按名字猜」的机会。
      let room: RoomSummary
      if (ref.roomId !== undefined && ref.roomId !== '') {
        room = { id: ref.roomId, name: (ref.name ?? '').trim() }
      } else {
        const state = await channel.channel.call('state', {}, 'shape-changed')
        if (!state.ok) {
          deps.log?.('bypass-embed.group-read.failed', { step: 'state', kind: state.kind, detail: state.detail })
          return state
        }
        const rooms = readRooms(state.value)
        if (!rooms.ok) {
          deps.log?.('bypass-embed.group-read.failed', { step: 'state', kind: rooms.kind, detail: rooms.detail })
          return rooms
        }
        const picked = pickRoom(rooms.rooms, ref)
        if (!picked.ok) {
          deps.log?.('bypass-embed.group-read.failed', { step: 'pick', kind: picked.kind, detail: picked.detail })
          return picked
        }
        room = picked.room
      }

      const page = await channel.channel.call('room-chat', { roomId: room.id }, 'room-not-found')
      if (!page.ok) {
        deps.log?.('bypass-embed.group-read.failed', { step: 'room-chat', kind: page.kind, detail: page.detail })
        return page
      }
      if (page.value === null || typeof page.value !== 'object') return failure('shape-changed', 'room-chat: value is not an object')
      const items = (page.value as Record<string, unknown>).items
      if (!Array.isArray(items)) return failure('shape-changed', 'room-chat: items is not an array')

      const lines: GroupTailLine[] = []
      for (const item of items) {
        const line = toLine(item)
        if (line !== null) lines.push(line)
      }
      // 有 items 却一条都认不出 = 契约变了；**不能**当成「群里没人说话」。
      if (items.length > 0 && lines.length === 0) return failure('shape-changed', `room-chat: ${items.length} items, none understood`)

      const kept = lines.slice(Math.max(0, lines.length - clampLimit(limit)))
      return Object.freeze({ ok: true as const, roomId: room.id, roomName: room.name === '' ? null : room.name, lines: Object.freeze(kept) })
    }
  }
}

/*
 * 首次真机的逐字段核对清单（按规矩由用户或 Chief 跑，架构师不启应用）：
 *
 * 1. `POST /api/bot {endpoint:'state'}` → `value.rooms[i]` 有 `id`、`name`，且 `name` 与建群回执
 *    里那一行 `GROUP:` 后面的名字逐字相同（含空格、中点）。
 * 2. `POST /api/bot {endpoint:'room-chat', payload:{roomId}}` → `value.items` 是数组，最后一条
 *    是群里刚说的那句；`items[i].kind` 是 `user`／`bot`／`event` 三者之一。
 * 3. 发言人那几条有 `name`（群成员显示名），时间字段名是 `time`（毫秒）。
 * 4. 群账本序号在 `items[i].messageId` 上，形如 `line:37`（没有就是没有，不是 0）。
 * 5. 一篇长稿（>2000 字）读回来是**整篇**还是被截——这决定「材料换原文」能不能替掉转述。
 *    若被截，把截断处的长度记下来，材料侧要按 seq 再读一次（`group-search` 走同一 roomId）。
 */
