import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import type { SecretMetadata, SecretOwnerScope, SecretRef, SecretVault } from '../../secrets'
import type { ModelProviderInput, ProviderState } from './modelProviderTypes'
import { createProviderStore } from './providerStore'
import { createProviderSqliteStorage } from './storage/providerSqliteStorage'

/**
 * 「改了模型地址，内存里那份也要立刻换新」（用户 2026-12-11）的判据。
 *
 * 这里守两条路，少一条就会退回「改完重启才生效」：
 * 1. **本进程自己写**（设置页保存 → `upsert`）后，下一次 `getState()` 就是新地址；
 * 2. **本进程之外的写入方**（手改库 / 另一个连接）提交后，下一次 `getState()` 也必须是新地址 ——
 *    这条靠存储层的 revision（SQLite 的 `pragma data_version`）判定，不靠定时重读、不靠重启。
 *
 * 另外守日志形状：保存与重读各一行，只带 providerId / host / 开关，**密钥一行都不进**。
 */
const directories: string[] = []

function workspace(): { databasePath: string } {
  const directory = mkdtempSync(join(tmpdir(), 'provider-reload-'))
  directories.push(directory)
  return { databasePath: join(directory, 'model-providers.sqlite') }
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

const ollamaBaseUrl = 'http://192.168.0.190:8090/v1'

function providerInput(baseUrl: string, overrides: Partial<ModelProviderInput> = {}): ModelProviderInput {
  return {
    id: 'ollama',
    name: 'Ollama',
    enabled: true,
    endpoints: [{ protocol: 'chat-completions', baseUrl }],
    ...overrides
  }
}

function ollamaBase(state: ProviderState): string | undefined {
  return state.providers.find((provider) => provider.id === 'ollama')?.baseUrl
}

const providerOwner: SecretOwnerScope = {
  ownerType: 'platform',
  ownerId: 'ai-providers',
  namespace: 'api-key'
}

/** 只够跑通「带 Key 保存」这一条路的 vault：值留在内存里，方便断言「日志里没有它」。 */
function createMemoryVault(): SecretVault {
  const values = new Map<SecretRef, string>()
  const metadata = (ref: SecretRef): SecretMetadata => ({
    ref,
    owner: providerOwner,
    revision: 1,
    hasSecret: true,
    preview: 'secret-set',
    createdAt: '2026-12-11T00:00:00.000Z',
    updatedAt: '2026-12-11T00:00:00.000Z'
  })

  return {
    async put({ ref, value }) {
      const nextRef = ref ?? 'provider:ollama'
      values.set(nextRef, value)
      return metadata(nextRef)
    },
    async get(ref) {
      return values.get(ref) ?? null
    },
    async rotate(ref, _owner, value) {
      values.set(ref, value)
      return metadata(ref)
    },
    async delete(ref) {
      values.delete(ref)
    },
    async exists(ref) {
      return values.has(ref)
    },
    async has(ref) {
      return values.has(ref)
    },
    async inspect(ref) {
      return values.has(ref) ? metadata(ref) : null
    }
  }
}

describe('provider store memory refresh', () => {
  it('refreshes the in-memory state when another writer changes the database', async () => {
    const { databasePath } = workspace()
    const readerStorage = createProviderSqliteStorage({ path: databasePath })
    const reader = createProviderStore(readerStorage)

    expect(ollamaBase(await reader.getState())).toBe('http://localhost:11434')

    const writerStorage = createProviderSqliteStorage({ path: databasePath })
    const writer = createProviderStore(writerStorage)
    await writer.upsert(providerInput(ollamaBaseUrl))
    writerStorage.close()

    // 不重启、不重读进程：下一次读到就是新地址。
    expect(ollamaBase(await reader.getState())).toBe(ollamaBaseUrl)
    readerStorage.close()
  })

  it('returns the new address on the next read after saving from this store', async () => {
    const { databasePath } = workspace()
    const storage = createProviderSqliteStorage({ path: databasePath })
    const store = createProviderStore(storage)

    await store.getState()
    await store.upsert(providerInput(ollamaBaseUrl))

    expect(ollamaBase(await store.getState())).toBe(ollamaBaseUrl)
    storage.close()
  })

  it('reflects an enable or disable on the next read', async () => {
    const { databasePath } = workspace()
    const storage = createProviderSqliteStorage({ path: databasePath })
    const store = createProviderStore(storage)

    await store.getState()
    await store.setEnabled('ollama', true)
    expect((await store.getState()).providers.find((provider) => provider.id === 'ollama')?.enabled).toBe(true)

    await store.setEnabled('ollama', false)
    expect((await store.getState()).providers.find((provider) => provider.id === 'ollama')?.enabled).toBe(false)
    storage.close()
  })

  it('logs one save line with provider id and host, never the api key', async () => {
    const { databasePath } = workspace()
    const storage = createProviderSqliteStorage({ path: databasePath })
    const logs: Array<{ event: string; fields?: Readonly<Record<string, unknown>> }> = []
    const store = createProviderStore(storage, createMemoryVault(), {
      log: (event, fields) => {
        logs.push(fields === undefined ? { event } : { event, fields })
      }
    })

    await store.getState()
    await store.upsert(providerInput(ollamaBaseUrl, { apiKey: 'sk-fixture-secret-9876543210' }))

    const saves = logs.filter((entry) => entry.event === 'provider.store.save')
    expect(saves).toHaveLength(1)
    const changed = (saves[0]!.fields!.providers as Array<Record<string, unknown>>)[0]!
    expect(changed).toMatchObject({ providerId: 'ollama', host: '192.168.0.190:8090' })
    // 形状就是判据：能写进日志的只有这五个字段，密钥没有位置。
    expect(Object.keys(changed).sort()).toEqual(['baseChanged', 'enabled', 'host', 'keyChanged', 'providerId'])
    expect(JSON.stringify(logs)).not.toContain('sk-fixture-secret-9876543210')
    storage.close()
  })

  it('logs one reload line when an outside writer invalidates the memory copy', async () => {
    const { databasePath } = workspace()
    const logs: Array<{ event: string; fields?: Readonly<Record<string, unknown>> }> = []
    const readerStorage = createProviderSqliteStorage({ path: databasePath })
    const reader = createProviderStore(readerStorage, undefined, {
      log: (event, fields) => {
        logs.push(fields === undefined ? { event } : { event, fields })
      }
    })

    await reader.getState()
    const writerStorage = createProviderSqliteStorage({ path: databasePath })
    await createProviderStore(writerStorage).upsert(providerInput(ollamaBaseUrl))
    writerStorage.close()
    await reader.getState()

    expect(logs.filter((entry) => entry.event === 'provider.store.reload')).toHaveLength(1)
    readerStorage.close()
  })

  it('keeps reading the storage once when it offers no revision', async () => {
    let reads = 0
    const store = createProviderStore({
      read: async () => {
        reads += 1
        return { providers: [] }
      },
      write: async () => undefined
    })

    await store.getState()
    await store.getState()

    expect(reads).toBe(1)
  })
})
