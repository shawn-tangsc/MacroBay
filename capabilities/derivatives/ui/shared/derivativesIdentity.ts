import { useMemo } from 'react'

import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type { IdentityBadgeData } from '@platform/ui/components/identity-badge'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'
import dogAvatarUrl from '@avatars/zodiac-dog.jpg'

import { DERIVATIVES_DOG_AGENT_ID, derivativesAgentDeclarations } from '../../agents/roles'

/**
 * derivatives 自己的身份数据（T3）：不向产品要模块→生肖映射表。
 *
 * 名字读本包 manifest `agents[]` 的 title（两语；戌狗 / Dog），头像读统一后的
 * `assets/avatars/zodiac-dog.jpg`（与产品头像表同一张字节）。形状圆、emoji 🐶、
 * 色 token 沿用卡面那枚 `--mi-badge-open-interest`，与切换前可见面逐项相同。
 */
const DOG_AGENT = derivativesAgentDeclarations.find((agent) => agent.id === DERIVATIVES_DOG_AGENT_ID)

export function derivativesIdentityFor(language: AppLanguage): IdentityBadgeData {
  return {
    shape: 'circle',
    emoji: '🐶',
    color: '--mi-badge-open-interest',
    label: DOG_AGENT?.title?.[language] ?? '',
    avatarUrl: dogAvatarUrl
  }
}

export function useDerivativesIdentity(): IdentityBadgeData {
  const language = useShellLanguage()
  return useMemo(() => derivativesIdentityFor(language), [language])
}
