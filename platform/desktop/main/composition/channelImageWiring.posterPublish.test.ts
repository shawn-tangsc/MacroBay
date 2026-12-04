import { afterEach, describe, expect, it } from 'vitest'
import { createChannelImageWiring } from './channelImageWiring'
import { configureChannelPosterOutbox, type ReadPosterOutcome } from '../../../storage/channelPosterOutbox'

/**
 * 「发布频道」带海报这一支：**零目标不是拒收**。
 *
 * 现场（2026-12-04）：图 08:44:39 已经发到 telegram/test 并被受理，读者 60 秒后又点三次，
 * 三条都已 `sent-accepted` → 没有要补的通道 → 投递层如实回 `ok: true, channels: []`，
 * 而装配层只看 `channels.length === 0`，把它写成了 `refused`，还兜底拼了一个
 * `channel-rejected`——界面上于是出现「这次带海报的发布被整条拒了」，而没有任何通道拒过。
 *
 * 这个文件守的就是那条边界：**没有要补的通道是成功空转，不是失败**；
 * 真失败必须带投递层给的真码，不许兜底造一个。
 */
const READY = { id: 'ch-a', name: 'A', agentId: 'agent-1', state: 'runtime-ready' }
const ACCEPTED_ROW = {
  channelId: READY.id,
  channelName: READY.name,
  state: 'sent-accepted',
  at: '2026-12-04T00:44:39.000Z',
  attemptId: 'attempt-1'
}

afterEach(() => configureChannelPosterOutbox(null))

function harness(options: {
  prior?: readonly Record<string, unknown>[]
  read?: () => Promise<ReadPosterOutcome>
} = {}) {
  const recorded: unknown[] = []
  const logs: { level: string; event: string; fields?: Record<string, unknown> }[] = []
  const reads: unknown[] = []
  const delivered: unknown[] = []
  configureChannelPosterOutbox({
    directory: '/dev/null',
    store: async () => ({ ok: true, fileName: 'x' }) as never,
    has: async () => true,
    prune: async () => [],
    read: async (edition: { date: string; periodId: string; locale: string }) => {
      reads.push(edition)
      return options.read === undefined
        ? { ok: false, code: 'delivery-image-unavailable', detail: 'test-default' }
        : options.read()
    }
  } as never)
  const wiring = createChannelImageWiring({
    channels: { list: () => [READY] },
    router: { supportsImage: () => true },
    delivery: {
      deliverImageToEnabledTargets: async (request) => {
        delivered.push(request)
        return []
      },
      deliverToEnabledTargets: async (request) => {
        delivered.push(request)
        return []
      }
    },
    readImage: async () => null,
    recordPosterOutcomes: async (input) => {
      recorded.push(input)
      return { ok: true }
    },
    readPosterChannels: async () => (options.prior ?? []) as never,
    getMessage: () => null,
    log: (level, event, fields) => logs.push({ level, event, ...(fields === undefined ? {} : { fields }) })
  })
  return { wiring, recorded, logs, reads, delivered }
}

const input = {
  recordId: 'notification-1',
  edition: { date: '2026-12-04', periodId: 'default', locale: 'zh-CN' as const },
  caption: '导读',
  mode: 'image' as const
}

describe('posterPublish — 零目标', () => {
  it('每条都已送达时是成功空转：published + nothingToSend，不是 refused', async () => {
    const { wiring, recorded, reads, delivered } = harness({ prior: [ACCEPTED_ROW] })

    const outcome = await wiring.posterPublish(input)

    expect(outcome).toMatchObject({
      kind: 'published',
      nothingToSend: true,
      // 这次一张都没发：`channels` 为空是「没有要补的」，记录上的旧行仍在 `delivery` 里。
      channels: [],
      delivery: { state: 'sent-accepted', channels: [ACCEPTED_ROW] }
    })
    // 没有要补的通道：不读图、不上传、不写回。
    expect(reads).toEqual([])
    expect(delivered).toEqual([])
    expect(recorded).toEqual([])
  })

  it('零目标绝不返回 refused，也不出现凭空拼的 channel-rejected', async () => {
    const { wiring } = harness({ prior: [ACCEPTED_ROW] })

    const outcome = await wiring.posterPublish(input)

    expect(outcome.kind).not.toBe('refused')
    expect(JSON.stringify(outcome)).not.toContain('channel-rejected')
  })

  it('真失败必须带投递层给的真码，并落一条带码的日志', async () => {
    const { wiring, logs } = harness({
      prior: [],
      read: async () => ({ ok: false, code: 'delivery-image-source-not-allowed', detail: 'not-this-edition' })
    })

    const outcome = await wiring.posterPublish(input)

    expect(outcome).toMatchObject({ kind: 'refused', code: 'delivery-image-source-not-allowed' })
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({
      level: 'error',
      event: 'channel.poster-publish.refused',
      fields: { recordId: 'notification-1', code: 'delivery-image-source-not-allowed' }
    })
  })
})
