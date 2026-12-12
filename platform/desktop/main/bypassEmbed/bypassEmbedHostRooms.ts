/**
 * 宿主房间客户端（2026-12-12）：殿的「测试群能力」按钮与「@ 了没反应」的可观测性都靠它。
 *
 * 契约来源：随包宿主 `src/host/channel.js`（只读抄的，不是凭记忆编的）
 * ```
 * create-room     POST /api/bot { endpoint:'create-room', payload:{ name, members[] } } → room{ id, name }
 * room-progress   POST /api/bot { endpoint:'room-progress', payload:{ roomId } }
 *                 → [{ callId, replies[], speaking[] }]
 * send            POST /api/bot { endpoint:'send', payload:{ sessionId, text } }   ← 房间本身是一个 session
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

export type HostRoomClient = Readonly<{
  createRoom(input: Readonly<{ name: string; members: readonly string[] }>): Promise<HostRoomResult<Readonly<{ roomId: string; name: string }>>>
  postMessage(input: Readonly<{ sessionId: string; text: string; requestId?: string }>): Promise<HostRoomResult<null>>
  progress(roomId: string): Promise<HostRoomResult<readonly HostRoomProgressEntry[]>>
  /** 读宿主 state（自测取成员用；只读，不改任何东西）。 */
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
        const code = typeof error === 'object' && error !== null ? String((error as { code?: unknown }).code ?? '') : ''
        return { ok: false, reason: `${endpoint}-refused${code === '' ? '' : `: ${code}`}` }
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
    async readState() {
      return post('state', {}, (value) => value)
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
