import { describe, expect, it, vi } from 'vitest'

import { validateIntelligenceCredential } from './intelligenceCredentialValidation'

vi.mock('../adapters/intelligenceHttpClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../adapters/intelligenceHttpClient')>()
  return { ...actual, intelligenceHttpRequest: vi.fn() }
})
// eslint-disable-next-line import/first
import { intelligenceHttpRequest } from '../adapters/intelligenceHttpClient'

const mocked = vi.mocked(intelligenceHttpRequest)

const catalog = {
  get: (id: string) => id === 'blockbeats-newsflash'
    ? ({
      sourceId: 'blockbeats-newsflash', authMode: 'api-key',
      adapterConfig: { endpointUrl: 'https://api-pro.theblockbeats.info/v1/newsflash' }
    } as never)
    : undefined,
  list: () => []
}

function resp(bodyText: string, status = 200) {
  return { bodyText, byteSize: bodyText.length, headers: {}, status }
}

describe('BlockBeats 测试连接（validateIntelligenceCredential）', () => {
  it('requests page=1&size=1&lang=cn with api-key header and redacts api-key; status=0 is ok', async () => {
    mocked.mockResolvedValueOnce(resp('{"status":0,"data":[]}'))
    const result = await validateIntelligenceCredential({ sourceId: 'blockbeats-newsflash', apiKey: 'bb-secret' }, catalog as never)
    expect(result).toEqual({ ok: true, message: 'Credential verified with provider.' })
    const [request, options] = mocked.mock.calls.at(-1)!
    expect(request.url).toBe('https://api-pro.theblockbeats.info/v1/newsflash?page=1&size=1&lang=cn')
    expect(request.url).not.toContain('bb-secret')
    expect(request.headers?.['api-key']).toBe('bb-secret')
    expect(options?.redactHeaders).toContain('api-key')
  })

  it('HTTP 401 and HTTP 200 with business status != 0 or bad JSON are failed', async () => {
    mocked.mockResolvedValueOnce(resp('unauthorized', 401))
    await expect(validateIntelligenceCredential({ sourceId: 'blockbeats-newsflash', apiKey: 'bb-secret' }, catalog as never))
      .resolves.toEqual({ ok: false, message: 'Credential rejected by provider (HTTP 401).' })

    mocked.mockResolvedValueOnce(resp('{"status":1,"message":"quota"}', 200))
    await expect(validateIntelligenceCredential({ sourceId: 'blockbeats-newsflash', apiKey: 'bb-secret' }, catalog as never))
      .resolves.toEqual({ ok: false, message: 'Credential rejected by provider.' })

    mocked.mockResolvedValueOnce(resp('not-json', 200))
    await expect(validateIntelligenceCredential({ sourceId: 'blockbeats-newsflash', apiKey: 'bb-secret' }, catalog as never))
      .resolves.toEqual({ ok: false, message: 'Credential verification failed: invalid response.' })
  })

  it('empty key is rejected before any network request', async () => {
    mocked.mockClear()
    await expect(validateIntelligenceCredential({ sourceId: 'blockbeats-newsflash', apiKey: '   ' }, catalog as never))
      .resolves.toEqual({ ok: false, message: 'Credential is required.' })
    expect(mocked).not.toHaveBeenCalled()
  })
})
