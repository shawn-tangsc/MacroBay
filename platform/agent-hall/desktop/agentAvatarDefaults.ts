/**
 * 殿与首页真实模式的头像默认表：由根 assets/avatars 静态资源派生，不依赖任何能力包入口。
 */
const avatarModules = import.meta.glob('../../../assets/avatars/*.jpg', {
  eager: true,
  import: 'default',
  query: '?url'
}) as Readonly<Record<string, string>>

function baseNameOf(path: string): string {
  return (path.split('/').pop() ?? '').replace(/\.jpg$/u, '')
}

const entries: Array<[string, string]> = []
for (const [path, url] of Object.entries(avatarModules)) {
  const base = baseNameOf(path)
  if (base.startsWith('chief-avatar-nav')) continue
  if (base === 'chief-avatar') {
    entries.push(['chief', url])
    continue
  }
  if (base === 'founder-avatar') {
    entries.push(['channel-bot', url])
    continue
  }
  entries.push([base, url])
}

export const AGENT_HALL_AVATAR_URLS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(entries)
)
