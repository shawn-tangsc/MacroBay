import type { IntelligenceEventCluster, IntelligenceItem } from '../schema/intelligenceItem'

export type ClusterCandidate = {
  sourceId: string
  sourceGroup: string
  clusterType: IntelligenceEventCluster['clusterType']
  clusterKey: string
  title: string
  publishedAt?: string
  detectedAt: string
  entities: string[]
  /** 落库 item 实际持有的实体（存量更新时沿用旧 entitiesJson；缺省 = entities）。 */
  itemEntities?: readonly string[]
  itemId: string
  trustLevel: 'high' | 'medium' | 'low'
}

export type ClusterResolverInput = {
  candidate: ClusterCandidate
  existingClusters: IntelligenceEventCluster[]
  existingItems: IntelligenceItem[]
}

export type ClusterResolverResult = {
  cluster: IntelligenceEventCluster
  created: boolean
}

const EXCHANGE_GROUPS = new Set(['exchange-announcement', 'exchange-status'])
const CROSS_SOURCE_CLUSTER_TYPES = new Set(['macro-event', 'regulatory-event', 'news-event'])
const HOUR_MS = 60 * 60 * 1000
const TIME_BUCKET_MS = HOUR_MS

type ClusterEntry = {
  cluster: IntelligenceEventCluster
  order: number
  /** entity -> 该簇内带此实体的 item 数（同一实体被多条 item 命中时按计数维护）。 */
  entities: Map<string, number>
  tokens: Set<string>
  timeMs: number
  bucketKeys: Set<string>
  untimedKeys: Set<string>
}

type ResolverIndex = {
  byKey: Map<string, ClusterEntry>
  byId: Map<string, ClusterEntry>
  timedBuckets: Map<string, Set<ClusterEntry>>
  untimedByEntity: Map<string, Set<ClusterEntry>>
  entityEntries: Map<string, Set<ClusterEntry>>
  itemCluster: Map<string, ClusterEntry>
  itemEntities: Map<string, Set<string>>
  nextOrder: number
}

/** 产品管线跨 draft 复用的聚类索引：按 key、clusterId、entity+clusterType+1h 时间桶查询。 */
export type ClusterResolverIndex = {
  resolve: (candidate: ClusterCandidate) => ClusterResolverResult
}

function entityKey(clusterType: string, entity: string): string {
  return `${clusterType}\u0000${entity}`
}

function bucketKey(clusterType: string, entity: string, bucket: number): string {
  return `${clusterType}\u0000${entity}\u0000${bucket}`
}

function toMs(value: string | undefined, fallback: string): number {
  return new Date(value ?? fallback).getTime()
}

function clusterTimeMs(cluster: IntelligenceEventCluster): number {
  return toMs(cluster.lastPublishedAt ?? cluster.lastDetectedAt, cluster.lastDetectedAt)
}

function candidateTimeMs(candidate: ClusterCandidate): number {
  return toMs(candidate.publishedAt ?? candidate.detectedAt, candidate.detectedAt)
}

function createEntry(cluster: IntelligenceEventCluster, order: number): ClusterEntry {
  return {
    cluster,
    order,
    entities: new Map(),
    tokens: tokenize(cluster.title),
    timeMs: clusterTimeMs(cluster),
    bucketKeys: new Set(),
    untimedKeys: new Set()
  }
}

function removeFromBucket(index: ResolverIndex, entry: ClusterEntry, key: string, timed: boolean): void {
  const target = timed ? index.timedBuckets : index.untimedByEntity
  const set = target.get(key)
  if (set === undefined) return
  set.delete(entry)
  if (set.size === 0) target.delete(key)
}

function addToBucket(index: ResolverIndex, entry: ClusterEntry, key: string, timed: boolean): void {
  const target = timed ? index.timedBuckets : index.untimedByEntity
  let set = target.get(key)
  if (set === undefined) {
    set = new Set()
    target.set(key, set)
  }
  set.add(entry)
}

function clearTimeBuckets(index: ResolverIndex, entry: ClusterEntry): void {
  for (const key of entry.bucketKeys) removeFromBucket(index, entry, key, true)
  entry.bucketKeys.clear()
  for (const key of entry.untimedKeys) removeFromBucket(index, entry, key, false)
  entry.untimedKeys.clear()
}

function reindexTimeBuckets(index: ResolverIndex, entry: ClusterEntry): void {
  clearTimeBuckets(index, entry)
  const timed = Number.isFinite(entry.timeMs)
  const bucket = timed ? Math.floor(entry.timeMs / TIME_BUCKET_MS) : 0
  for (const [entity, count] of entry.entities) {
    if (count <= 0) continue
    if (timed) {
      const key = bucketKey(entry.cluster.clusterType, entity, bucket)
      addToBucket(index, entry, key, true)
      entry.bucketKeys.add(key)
    } else {
      const key = entityKey(entry.cluster.clusterType, entity)
      addToBucket(index, entry, key, false)
      entry.untimedKeys.add(key)
    }
  }
}

function updateEntryCluster(index: ResolverIndex, entry: ClusterEntry, cluster: IntelligenceEventCluster): void {
  entry.cluster = cluster
  entry.timeMs = clusterTimeMs(cluster)
  entry.tokens = tokenize(cluster.title)
  reindexTimeBuckets(index, entry)
}

function addEntity(index: ResolverIndex, entry: ClusterEntry, entity: string): void {
  const previous = entry.entities.get(entity) ?? 0
  entry.entities.set(entity, previous + 1)
  if (previous > 0) return
  const eKey = entityKey(entry.cluster.clusterType, entity)
  let set = index.entityEntries.get(eKey)
  if (set === undefined) {
    set = new Set()
    index.entityEntries.set(eKey, set)
  }
  set.add(entry)
  if (Number.isFinite(entry.timeMs)) {
    const key = bucketKey(entry.cluster.clusterType, entity, Math.floor(entry.timeMs / TIME_BUCKET_MS))
    addToBucket(index, entry, key, true)
    entry.bucketKeys.add(key)
  } else {
    addToBucket(index, entry, eKey, false)
    entry.untimedKeys.add(eKey)
  }
}

function removeEntity(index: ResolverIndex, entry: ClusterEntry, entity: string): void {
  const previous = entry.entities.get(entity) ?? 0
  if (previous <= 1) {
    entry.entities.delete(entity)
    const eKey = entityKey(entry.cluster.clusterType, entity)
    const set = index.entityEntries.get(eKey)
    if (set !== undefined) {
      set.delete(entry)
      if (set.size === 0) index.entityEntries.delete(eKey)
    }
    if (Number.isFinite(entry.timeMs)) {
      const key = bucketKey(entry.cluster.clusterType, entity, Math.floor(entry.timeMs / TIME_BUCKET_MS))
      removeFromBucket(index, entry, key, true)
      entry.bucketKeys.delete(key)
    } else {
      removeFromBucket(index, entry, eKey, false)
      entry.untimedKeys.delete(eKey)
    }
  } else {
    entry.entities.set(entity, previous - 1)
  }
}

function setItemCluster(index: ResolverIndex, itemId: string, target: ClusterEntry, entities: readonly string[]): void {
  const previousCluster = index.itemCluster.get(itemId)
  const previousEntities = index.itemEntities.get(itemId)
  if (previousCluster !== undefined && previousEntities !== undefined) {
    for (const entity of previousEntities) removeEntity(index, previousCluster, entity)
  }
  for (const entity of new Set(entities)) addEntity(index, target, entity)
  index.itemCluster.set(itemId, target)
  index.itemEntities.set(itemId, new Set(entities))
}

function findCrossSourceCluster(index: ResolverIndex, candidate: ClusterCandidate, tokens: Set<string>): ClusterEntry | undefined {
  if (!CROSS_SOURCE_CLUSTER_TYPES.has(candidate.clusterType)) return undefined
  const timeMs = candidateTimeMs(candidate)
  const candidates = new Set<ClusterEntry>()
  for (const entity of new Set(candidate.entities)) {
    const eKey = entityKey(candidate.clusterType, entity)
    if (Number.isFinite(timeMs)) {
      const bucket = Math.floor(timeMs / TIME_BUCKET_MS)
      for (const offset of [-1, 0, 1]) {
        const set = index.timedBuckets.get(bucketKey(candidate.clusterType, entity, bucket + offset))
        if (set !== undefined) for (const entry of set) candidates.add(entry)
      }
      const untimed = index.untimedByEntity.get(eKey)
      if (untimed !== undefined) for (const entry of untimed) candidates.add(entry)
    } else {
      // 无效时间在旧语义里不触发时间窗淘汰（NaN 比较为 false），退回按实体+类型取候选。
      const set = index.entityEntries.get(eKey)
      if (set !== undefined) for (const entry of set) candidates.add(entry)
    }
  }
  let best: ClusterEntry | undefined
  for (const entry of candidates) {
    const cluster = entry.cluster
    if (cluster.clusterType !== candidate.clusterType) continue
    if (entityIntersection(candidate.entities, entry.entities) === 0) continue
    if (Math.abs(timeMs - entry.timeMs) > HOUR_MS) continue
    if (tokenSimilarity(tokens, entry.tokens) < 0.5) continue
    if (best === undefined || entry.order < best.order) best = entry
  }
  return best
}

function entityIntersection(candidateEntities: readonly string[], clusterEntities: ReadonlyMap<string, number>): number {
  let overlap = 0
  for (const entity of new Set(candidateEntities)) {
    if ((clusterEntities.get(entity) ?? 0) > 0) overlap += 1
  }
  return overlap
}

function tokenSimilarity(left: ReadonlySet<string>, right: ReadonlySet<string>): number {
  if (left.size === 0 || right.size === 0) return 0
  let overlap = 0
  for (const token of left) if (right.has(token)) overlap += 1
  return overlap / Math.max(left.size, right.size)
}

export function createClusterResolverIndex(input: {
  existingClusters: readonly IntelligenceEventCluster[]
  existingItems: readonly IntelligenceItem[]
}): ClusterResolverIndex {
  const index: ResolverIndex = {
    byKey: new Map(),
    byId: new Map(),
    timedBuckets: new Map(),
    untimedByEntity: new Map(),
    entityEntries: new Map(),
    itemCluster: new Map(),
    itemEntities: new Map(),
    nextOrder: input.existingClusters.length
  }
  for (const [order, cluster] of input.existingClusters.entries()) {
    const entry = createEntry(cluster, order)
    const clusterKey = cluster.clusterKey
    const clusterId = cluster.clusterId
    if (!index.byKey.has(clusterKey)) index.byKey.set(clusterKey, entry)
    if (!index.byId.has(clusterId)) index.byId.set(clusterId, entry)
  }
  for (const item of input.existingItems) {
    if (item.clusterId === undefined) continue
    const entry = index.byId.get(item.clusterId)
    if (entry === undefined) continue
    const entities = parseJsonArray(item.entitiesJson)
    setItemCluster(index, item.itemId, entry, entities)
  }
  return {
    resolve(candidate: ClusterCandidate): ClusterResolverResult {
      const sameKey = index.byKey.get(candidate.clusterKey)
      if (sameKey !== undefined) {
        const cluster = updateCluster(sameKey.cluster, candidate)
        updateEntryCluster(index, sameKey, cluster)
        setItemCluster(index, candidate.itemId, sameKey, candidate.itemEntities ?? candidate.entities)
        return { cluster, created: false }
      }

      if (EXCHANGE_GROUPS.has(candidate.sourceGroup) || !CROSS_SOURCE_CLUSTER_TYPES.has(candidate.clusterType)) {
        const cluster = createCluster(candidate)
        const entry = createEntry(cluster, index.nextOrder++)
        index.byKey.set(cluster.clusterKey, entry)
        index.byId.set(cluster.clusterId, entry)
        setItemCluster(index, candidate.itemId, entry, candidate.itemEntities ?? candidate.entities)
        return { cluster, created: true }
      }

      const tokens = tokenize(candidate.title)
      const match = findCrossSourceCluster(index, candidate, tokens)
      if (match !== undefined) {
        const cluster = updateCluster(match.cluster, candidate)
        updateEntryCluster(index, match, cluster)
        setItemCluster(index, candidate.itemId, match, candidate.itemEntities ?? candidate.entities)
        return { cluster, created: false }
      }

      const cluster = createCluster(candidate)
      const entry = createEntry(cluster, index.nextOrder++)
      index.byKey.set(cluster.clusterKey, entry)
      index.byId.set(cluster.clusterId, entry)
      setItemCluster(index, candidate.itemId, entry, candidate.itemEntities ?? candidate.entities)
      return { cluster, created: true }
    }
  }
}

export function resolveCluster(input: ClusterResolverInput): ClusterResolverResult {
  return createClusterResolverIndex({
    existingClusters: input.existingClusters,
    existingItems: input.existingItems
  }).resolve(input.candidate)
}

function createCluster(candidate: ClusterCandidate): IntelligenceEventCluster {
  return {
    clusterId: `cluster-${candidate.clusterKey}`,
    clusterKey: candidate.clusterKey,
    clusterType: candidate.clusterType,
    title: candidate.title,
    primaryItemId: candidate.itemId,
    primarySourceId: candidate.sourceId,
    status: 'open',
    firstPublishedAt: candidate.publishedAt,
    lastPublishedAt: candidate.publishedAt,
    lastDetectedAt: candidate.detectedAt,
    clusterVersion: 'v1'
  }
}

function updateCluster(cluster: IntelligenceEventCluster, candidate: ClusterCandidate): IntelligenceEventCluster {
  return {
    ...cluster,
    title: cluster.title || candidate.title,
    lastPublishedAt: candidate.publishedAt ?? cluster.lastPublishedAt,
    lastDetectedAt: candidate.detectedAt,
    status: cluster.status === 'resolved' ? 'updated' : cluster.status,
    relatedSourceIdsJson: mergeUniqueJson(cluster.relatedSourceIdsJson, candidate.sourceId)
  }
}

function mergeUniqueJson(existingJson: string | undefined, value: string): string | undefined {
  const values = new Set(parseJsonArray(existingJson))
  values.add(value)
  return JSON.stringify([...values])
}

function parseJsonArray(value: string | undefined): string[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

export function titleSimilarity(left: string, right: string): number {
  return tokenSimilarity(tokenize(left), tokenize(right))
}

function tokenize(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((token) => token.length > 2)
  )
}
