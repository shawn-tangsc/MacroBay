/**
 * 宿主房间客户端（2026-12-12）：殿的「测试群能力」按钮与「@ 了没反应」的可观测性都靠它。
 *
 * 契约来源：随包宿主 `src/host/channel.js`（只读抄的，不是凭记忆编的）
 * ```
 * create-room     POST /api/bot { endpoint:'create-room', payload:{ name, members[] } } → room{ id, name }
 *                 （channel.js:1285-1290）
 * update-room     POST /api/bot { endpoint:'update-room', payload:{ id, name?, avatar?, notice?, mode?,
 *                 admin?, members?, add?, remove?, workDir?, extraDirs?, permission?, section?, sectionId? } }
 *                 → { room, changes }（channel.js:1291-1307）——设公告走这里的 `notice`
 * room-progress   POST /api/bot { endpoint:'room-progress', payload:{ roomId } }
 *                 → [{ callId, replies[], speaking[] }]
 * send            POST /api/bot { endpoint:'send', payload:{ sessionId, text } }   ← 房间本身是一个 session
 * state           POST /api/bot { endpoint:'state', payload:{} } → { bots[], rooms[{ id, name, … }], … }
 *                 （房间按**名字**找 id 只看这份 state，不猜、不拿群名当 id）
 * ```
 * 规矩：
 * 1. 只建不删、不散群；失败抛**具名**原因，不吞、不 mock。
 * 2. 不发正文以外的内容（不传附件、不改公告）。
 * 3. 房内「谁被叫醒」由宿主按文本里的完整 @ 显示名解析，这里只负责把文字发进去。
 */
export type HostRoomDeps = Readonly<{
  ensureChild: () => Promise<{ ok: true; url: string } | { ok: false; detail?: string }>
  fetchImpl: typeof fetch
}>

export type HostRoomResult<T> = { ok: true; value: T } | { ok: false; reason: string }

export type HostRoomProgressEntry = Readonly<{
  callId: string
  replies: readonly unknown[]
  speaking: readonly string[]
}>

/** 群里的一行消息（宿主 `group-rows` 的 `rows[]`；只取我们要的三样，别的字段原样不动）。 */
export type HostRoomRow = Readonly<{ speaker: string; text: string; at: string; kind?: string }>

/** `group-new-part` 的结果：只列真正切换/本来干净/跳过（忙或失败）的成员；不猜。 */
export type HostRoomNewPartResult = Readonly<{
  roomId: string
  switched: readonly Readonly<{ botId: string; name: string; previousSessionId?: string; sessionId?: string | null }>[]
  alreadyClean: readonly Readonly<{ botId: string; name: string }>[]
  skipped: readonly Readonly<{ botId: string; name: string; reason: string }>[]
}>

export type HostRoomClient = Readonly<{
  createRoom(input: Readonly<{ name: string; members: readonly string[] }>): Promise<HostRoomResult<Readonly<{ roomId: string; name: string }>>>
  /**
   * 改房间设置（阶段 1 只为 `notice` 设公告；其余字段按宿主契约留着，但**不许**在这里删群/踢人）。
   * 宿主回 `{ room, changes }`：这里只取回房间本身，`changes` 不作成功凭据。
   */
  updateRoom(input: Readonly<{ roomId: string; name?: string; notice?: string }>): Promise<HostRoomResult<Readonly<{ roomId: string; name: string; notice: string }>>>
  /** 按**名字**在宿主 state.rooms 里找 id；找不到回 null（不拿群名当 id、不猜）。 */
  roomIdByName(name: string): Promise<HostRoomResult<string | null>>
  postMessage(input: Readonly<{ sessionId: string; text: string; requestId?: string }>): Promise<HostRoomResult<null>>
  /**
   * 往**已有群**里加人（2026-12-14 用户：建群先只拉两只，初判后再把写手拉进来）。
   * 走同一条 `update-room`，字段是宿主契约里的 `add`（成员 id 数组）；加不进去把宿主原话带回来。
   */
  addMembers?(input: Readonly<{ roomId: string; memberIds: readonly string[] }>): Promise<HostRoomResult<Readonly<{ roomId: string; name: string }>>>
  progress(roomId: string): Promise<HostRoomResult<readonly HostRoomProgressEntry[]>>
  /**
   * 按 seq **增量**读群消息（宿主 `group-rows`，channel.js:1265-1276）。
   *
   * 为什么需要它（2026-12-15 真机）：`room-progress` 只回**还活着的 round**，round 一结束
   * 那几条回复就再也读不到了——续单等审稿正好卡在 round 结束之后，永远等不到结论。
   * 这里读的是宿主那本账（结 round 之后仍在），只读、不写。
   */
  rowsSince?(input: Readonly<{ roomId: string; from: number; to?: number }>): Promise<HostRoomResult<Readonly<{
    rows: readonly HostRoomRow[]
    open: boolean
    active: boolean
  }>>>
  /**
   * 给群内**空闲成员**开干净段（ds-bot `group-new-part`；2026-12-25 §9.30 降本）：
   * 只换段、保留群日志/公告/todo；新段的 `seen` 对齐到当前 room.seq（不重吞旧消息）。
   * 忙/正在切换/失败的成员进 `skipped`，**不假装换成功**。
   */
  groupNewPart?(input: Readonly<{ roomId: string; botIds?: readonly string[] }>): Promise<HostRoomResult<HostRoomNewPartResult>>
  /** 读宿主 state（自测取成员、按群名解析 roomId；只读，不改任何东西）。 */
  readState(): Promise<HostRoomResult<unknown>>
}>

type Session = Readonly<{ base: string; cookie: string | null }>

const cookieOf = (response: Response): string | null => {
  const raw = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie()[0] ?? '' : ''
  const value = raw.split(';')[0]?.trim() ?? ''
  return value === '' ? null : value
}

export function createHostRoomClient(deps: HostRoomDeps): HostRoomClient {
  const openSession = async (): Promise<HostRoomResult<Session>> => {
    const child = await deps.ensureChild()
    if (!child.ok) return { ok: false, reason: `child-not-running${child.detail === undefined ? '' : `: ${child.detail}`}` }
    let origin: string
    try {
      origin = new URL(child.url).origin
    } catch (error) {
      return { ok: false, reason: `child-url-invalid: ${error instanceof Error ? error.message : String(error)}` }
    }
    try {
      const handshake = await deps.fetchImpl(child.url, { method: 'GET' })
      if (!handshake.ok) return { ok: false, reason: `handshake-${handshake.status}` }
      return { ok: true, value: { base: origin, cookie: cookieOf(handshake) } }
    } catch (error) {
      return { ok: false, reason: `handshake-failed: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  const post = async <T>(endpoint: string, payload: unknown, read: (body: unknown) => T): Promise<HostRoomResult<T>> => {
    const session = await openSession()
    if (!session.ok) return session
    const { base, cookie } = session.value
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (cookie !== null) headers.cookie = cookie
    try {
      const response = await deps.fetchImpl(`${base}/api/bot`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ endpoint, payload })
      })
      if (!response.ok) return { ok: false, reason: `${endpoint}-http-${response.status}` }
      const body: unknown = await response.json()
      if (typeof body === 'object' && body !== null && (body as { ok?: unknown }).ok === false) {
        const error = (body as { error?: unknown }).error
        const record = typeof error === 'object' && error !== null ? (error as { code?: unknown; message?: unknown }) : {}
        const code = typeof record.code === 'string' ? record.code : ''
        // 宿主那句人话一起带出来：只有 `bot/refused` 一个码时，连「为什么拒」都看不到。
        const message = typeof record.message === 'string' ? record.message.trim() : ''
        const detail = [code, message].filter((part) => part !== '').join(' · ')
        return { ok: false, reason: `${endpoint}-refused${detail === '' ? '' : `: ${detail}`}` }
      }
      const value = typeof body === 'object' && body !== null && 'value' in body ? (body as { value: unknown }).value : body
      return { ok: true, value: read(value) }
    } catch (error) {
      return { ok: false, reason: `${endpoint}-failed: ${error instanceof Error ? error.message : String(error)}` }
    }
  }

  return {
    async createRoom(input) {
      return post('create-room', { name: input.name, members: [...input.members] }, (value) => {
        const room = typeof value === 'object' && value !== null ? (value as { id?: unknown; name?: unknown }) : {}
        return { roomId: String(room.id ?? ''), name: String(room.name ?? input.name) }
      })
    },
    async postMessage(input) {
      return post('send', {
        sessionId: input.sessionId,
        text: input.text,
        ...(input.requestId === undefined ? {} : { requestId: input.requestId })
      }, () => null)
    },
    async roomIdByName(name) {
      const trimmed = name.trim()
      if (trimmed === '') return { ok: true, value: null }
      const state = await post('state', {}, (value) => value)
      if (!state.ok) return state
      const rooms = (state.value as { rooms?: unknown } | null)?.rooms
      if (!Array.isArray(rooms)) return { ok: true, value: null }
      const hit = rooms.find((entry) => {
        const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {}
        return typeof record.name === 'string' && record.name.trim() === trimmed
      }) as Record<string, unknown> | undefined
      const id = typeof hit?.id === 'string' ? hit.id.trim() : ''
      return { ok: true, value: id === '' ? null : id }
    },
    async updateRoom(input) {
      // channel.js:1291-1307：只带要改的字段；`notice` 是公告，空串即清空（这里不许把 undefined 变成空串）。
      return post('update-room', {
        id: input.roomId,
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.notice === undefined ? {} : { notice: input.notice })
      }, (value) => {
        const outer = typeof value === 'object' && value !== null ? (value as { room?: unknown }) : {}
        const room = typeof outer.room === 'object' && outer.room !== null ? (outer.room as Record<string, unknown>) : {}
        return {
          roomId: String(room.id ?? input.roomId),
          name: String(room.name ?? input.name ?? ''),
          notice: String(room.notice ?? input.notice ?? '')
        }
      })
    },
    async addMembers(input) {
      // 同一条 update-room，`add` 是对宿主说「把这些人加进这个群」（用户 2026-12-14 已确认真机可用）。
      return post('update-room', { id: input.roomId, add: [...input.memberIds] }, (value) => {
        const outer = typeof value === 'object' && value !== null ? (value as { room?: unknown }) : {}
        const room = typeof outer.room === 'object' && outer.room !== null ? (outer.room as Record<string, unknown>) : {}
        return { roomId: String(room.id ?? input.roomId), name: String(room.name ?? '') }
      })
    },
    async readState() {
      return post('state', {}, (value) => value)
    },
    async rowsSince(input) {
      return post('group-rows', {
        roomId: input.roomId,
        from: input.from,
        ...(input.to === undefined ? {} : { to: input.to })
      }, (value) => {
        const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
        const rows = Array.isArray(record.rows) ? record.rows : []
        return {
          rows: rows.map((entry) => {
            const row = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {}
            const name = typeof row.name === 'string' ? row.name : ''
            const who = typeof row.who === 'string' ? row.who : ''
            const kind = typeof row.kind === 'string' ? row.kind : ''
            return {
              speaker: name !== '' ? name : who,
              text: typeof row.text === 'string' ? row.text : '',
              at: String(row.time ?? ''),
              ...(kind === '' ? {} : { kind })
            }
          }),
          open: record.open === true,
          active: record.active === true
        }
      })
    },
    async groupNewPart(input) {
      return post('group-new-part', {
        roomId: input.roomId,
        ...(input.botIds === undefined ? {} : { botIds: [...input.botIds] })
      }, (value) => {
        const record = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
        const entriesOf = (raw: unknown): readonly Record<string, unknown>[] => Array.isArray(raw)
          ? raw.map((entry) => (typeof entry === 'object' && entry !== null ? entry as Record<string, unknown> : {}))
          : []
        const textField = (entry: Record<string, unknown>, key: string): string | undefined =>
          typeof entry[key] === 'string' && (entry[key] as string).trim() !== '' ? (entry[key] as string).trim() : undefined
        return {
          roomId: textField(record, 'roomId') ?? input.roomId,
          switched: entriesOf(record.switched).map((entry) => ({
            botId: textField(entry, 'botId') ?? '',
            name: textField(entry, 'name') ?? '',
            ...(textField(entry, 'previousSessionId') === undefined ? {} : { previousSessionId: textField(entry, 'previousSessionId')! }),
            ...(entry.sessionId === null || textField(entry, 'sessionId') !== undefined
              ? { sessionId: entry.sessionId === null ? null : textField(entry, 'sessionId')! }
              : {})
          })),
          alreadyClean: entriesOf(record.alreadyClean).map((entry) => ({
            botId: textField(entry, 'botId') ?? '', name: textField(entry, 'name') ?? ''
          })),
          skipped: entriesOf(record.skipped).map((entry) => ({
            botId: textField(entry, 'botId') ?? '',
            name: textField(entry, 'name') ?? '',
            reason: textField(entry, 'reason') ?? 'unknown'
          }))
        }
      })
    },
    async progress(roomId) {
      return post('room-progress', { roomId }, (value) => (Array.isArray(value) ? value : []).map((entry) => {
        const record = typeof entry === 'object' && entry !== null ? (entry as Record<string, unknown>) : {}
        return {
          callId: String(record.callId ?? ''),
          replies: Array.isArray(record.replies) ? record.replies : [],
          speaking: Array.isArray(record.speaking) ? record.speaking.map(String) : []
        }
      }))
    }
  }
}
