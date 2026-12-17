/**
 * 首页真实模式的同步文案解析口（给详情抽屉用）：平台文案端口是异步批量口，
 * 这里按需把读到的键缓存起来，第一次遇到新键返回空串、批量取回后触发重渲染——
 * 解不出（null）就记住「解不出」，不印键名。
 */
import { useCallback, useRef, useState } from 'react'

import type { AppLanguage } from '@platform/settings/schema/appSettings'

import type { AgentHallLivePorts } from '../agent-hall/agentHallClient'
import { fillTemplate } from './homeText'

type CopyCache = { language: AppLanguage; values: Map<string, string | null> }

export function useHomeCopyResolver(
  language: AppLanguage,
  ports: Pick<AgentHallLivePorts, 'copy'>
): (key: string, params?: Record<string, string | number>) => string {
  const cacheRef = useRef<CopyCache>({ language, values: new Map() })
  const pendingRef = useRef<Set<string>>(new Set())
  const scheduledRef = useRef(false)
  const [, setTick] = useState(0)

  const resolve = useCallback(
    (key: string, params?: Record<string, string | number>): string => {
      if (cacheRef.current.language !== language) {
        cacheRef.current = { language, values: new Map() }
        pendingRef.current.clear()
        scheduledRef.current = false
      }
      const cache = cacheRef.current.values
      if (!cache.has(key)) {
        pendingRef.current.add(key)
        if (!scheduledRef.current) {
          scheduledRef.current = true
          queueMicrotask(() => {
            const keys = [...pendingRef.current]
            pendingRef.current.clear()
            scheduledRef.current = false
            if (keys.length === 0) return
            void ports
              .copy({ language, requests: keys.map((pendingKey) => ({ key: pendingKey })) })
              .then((texts) => {
                for (let index = 0; index < keys.length; index += 1) {
                  const value = texts[index]
                  cacheRef.current.values.set(keys[index]!, typeof value === 'string' && value.trim() !== '' ? value : null)
                }
                setTick((current) => current + 1)
              })
              .catch(() => {
                for (const pendingKey of keys) cacheRef.current.values.set(pendingKey, null)
                setTick((current) => current + 1)
              })
          })
        }
        return ''
      }
      const template = cache.get(key)
      if (typeof template !== 'string') return ''
      return params === undefined ? template : fillTemplate(template, params)
    },
    [language, ports]
  )
  return resolve
}
