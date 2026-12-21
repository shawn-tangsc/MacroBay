import { describe, expect, it } from 'vitest'

import { createInMemoryProfileStorage } from '@capabilities/data-sources'
import { createSourceProfileStore as createSourceProfileStoreBase } from '@capabilities/data-sources'
import { sourceCatalogReader as productSourceCatalogReader, sourceItemReader as productSourceItemReader } from '@capabilities/data-sources/browser'

describe('source profile store calendar feeds', () => {
  it('persists an official calendar switch even though it has no collector definition', async () => {
    const store = createSourceProfileStore(createInMemoryProfileStorage())
    await store.saveProfile({ sourceId: 'macro-calendar-fed', enabled: true })
    const profiles = await store.listProfiles()
    expect(profiles.find((profile) => profile.sourceId === 'macro-calendar-fed')?.enabled).toBe(true)
  })
})

const createSourceProfileStore = (storage: Parameters<typeof createSourceProfileStoreBase>[0]) =>
  createSourceProfileStoreBase(storage, productSourceCatalogReader, productSourceItemReader)
