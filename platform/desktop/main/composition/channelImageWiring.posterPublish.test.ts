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
  /** 投递层真返回什么（默认空数组，让「零目标」那条路径可测）。 */
  deliveryResult?: readonly Record<string, unknown>[]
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
        return (options.deliveryResult ?? []) as never
      },
      deliverToEnabledTargets: async (request) => {
        delivered.push(request)
        return (options.deliveryResult ?? []) as never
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
      delivery: {
        state: 'sent-accepted',
        // 记录上已经有这张图：原样带出来，时刻就是它自己的。
        channels: [ACCEPTED_ROW]
      }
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

/**
 * 重放不是新发送：命中「同一 source 已 delivered」时投递层一个字节都不发
 * （`ChannelDeliveryService.deliverImage` 的幂等短路），只是把旧账再还回来一次。
 * 现场（2026-12-04 17:16/17:37）：读者连点两次，界面说「发了海报」，可 Telegram 里
 * 上一条还是 10:10 那张——记录 `pushImage.at` 被刷成了点击时刻，读者以为刚发过。
 */
describe('posterPublish — 重放', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

  it('重放不写回、pushImage.at 逐字不变、回执是「已发过」而不是新发送', async () => {
    const { wiring, recorded, logs } = harness({
      // 现场就是这样：通知记录这一格是空的，投递表里却已经有 delivered——投递层只会重放。
      prior: [],
      read: async () => ({ ok: true, bytes: PNG, mime: 'image/png', record: {} as never }),
      deliveryResult: [{
        status: 'delivered',
        attemptId: 'attempt-9',
        errorCode: null,
        replayed: true,
        deliveredAt: '2026-12-04T00:44:39.000Z'
      }]
    })

    const outcome = await wiring.posterPublish(input)

    // ① 一次写回都不发生：时间戳被改写才是根，这条比文案硬。
    expect(recorded).toEqual([])
    // ② 回执仍是「已发过」，且带的是**第一次**那个时刻（逐字相等，不是「差不多」）。
    expect(outcome).toMatchObject({
      kind: 'published',
      nothingToSend: true,
      channels: [],
      delivery: {
        state: 'sent-accepted',
        // 证据行来自投递层还回来的那一次：时刻是**首次**，attemptId 能追到审计里的 message id。
        channels: [{ ...ACCEPTED_ROW, attemptId: 'attempt-9' }]
      }
    })
    const delivery = (outcome as { delivery: { channels: readonly { at: string }[] } }).delivery
    expect(delivery.channels[0]!.at).toBe('2026-12-04T00:44:39.000Z')
    expect(logs[0]).toMatchObject({ event: 'channel.poster-publish.already-sent', fields: { replayed: true } })
  })

  it('真发送时行里带 attemptId——回执要能追到那一次投递（审计里才有 telegramMessageId）', async () => {
    const { wiring, recorded } = harness({
      prior: [],
      read: async () => ({ ok: true, bytes: PNG, mime: 'image/png', record: {} as never }),
      deliveryResult: [{ status: 'delivered', attemptId: 'attempt-9', errorCode: null }]
    })

    await wiring.posterPublish(input)

    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({
      recordId: 'notification-1',
      channels: [{ channelId: READY.id, state: 'sent-accepted', attemptId: 'attempt-9', kind: 'image' }]
    })
  })
})
