import { DSH_BRAND_CSS, DSH_CALM_CSS } from './dshAppearance'
import { DSH_MENU_CSS, DSH_MENU_PROBE_JS, DSH_PROBE_PREFIX } from './dshMenu'
import { DSH_TEAM_CSS, DSH_TEAM_PROBE_JS } from './dshTeamShell'
import { DSH_BUILTIN_DELETE_CSS, DSH_BUILTIN_DELETE_GUARD_JS } from './dshBuiltInBots'
import { DSH_PERF_PROBE_JS, DSH_PERF_PROBE_PREFIX } from './dshPerfProbe'

/** 独立窗口的会话分区名（内存态；不带 `persist:` 前缀）。 */
export const DSH_PARTITION = 'agent-dsh'

export type DshPageLog = (event: string, fields?: Record<string, unknown>) => void

type CookieHost = {
  get: (filter: { domain: string }) => Promise<Array<{ name: string; domain?: string; path?: string }>>
  remove: (url: string, name: string) => Promise<void>
}

export type DshPageContents = {
  on: (event: string, listener: (...args: never[]) => void) => unknown
  insertCSS: (css: string, options?: { cssOrigin?: 'user' }) => Promise<string>
  removeInsertedCSS: (key: string) => Promise<void>
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>
  getURL: () => string
  getZoomFactor: () => number
  capturePage: () => Promise<{ toPNG: () => Buffer }>
  setBackgroundThrottling?: (allowed: boolean) => void
  session: {
    cookies?: CookieHost
    webRequest?: {
      onCompleted: (
        filter: { urls: string[] },
        cb: (details: { statusCode: number; url: string }) => void
      ) => void
    }
  }
}

/**
 * 日志里的 url 一律脱敏：去掉查询串里的令牌（那个地址带一次性 token）。
 */
export function sanitizeUrlForLog(url: string): string {
  if (url === '') return ''
  try {
    const parsed = new URL(url)
    return `${parsed.origin}${parsed.pathname}`
  } catch {
    return '(unparsable-url)'
  }
}

/** 只清回环地址那批我们自己发的会话票据；别的站点登录态一枚都不动。 */
export async function clearLoopbackCookies(contents: {
  session: { cookies?: CookieHost }
}): Promise<number> {
  const cookies = contents.session.cookies
  if (cookies === undefined) return 0
  const targets = ['127.0.0.1', 'localhost']
  let removed = 0
  for (const domain of targets) {
    const found = await cookies.get({ domain }).catch(() => [])
    for (const cookie of found) {
      const host = (cookie.domain ?? domain).replace(/^\./, '')
      await cookies.remove(`http://${host}${cookie.path ?? '/'}`, cookie.name).catch(() => undefined)
      removed += 1
    }
  }
  return removed
}

/**
 * 把 DSH 页面的装饰（品牌/团队 CSS、结构探针、431/401 日志、白屏取证、性能计数器）
 * 挂到一个 webContents 上。页面本身就是 DSH 的 Web 界面，这里只注入样式与观测，不改业务。
 */
export function applyDshPageDecorator(input: {
  contents: DshPageContents
  log?: DshPageLog
  captureDir?: string
  perfProbe?: boolean
}): void {
  const contents = input.contents
  contents.setBackgroundThrottling?.(true)
  const perfProbe = input.perfProbe === true
  if (perfProbe) input.log?.('perf-probe-enabled', { everyMs: 5_000, switch: 'MACROBAY_DSH_PERF_PROBE' })

  const overrideCss = `${DSH_BRAND_CSS}\n${DSH_MENU_CSS}\n${DSH_TEAM_CSS}\n${DSH_BUILTIN_DELETE_CSS}\n${DSH_CALM_CSS}`
  let brandCssKey: string | null = null
  const injectBrand = (): void => {
    const previous = brandCssKey
    brandCssKey = null
    if (previous !== null) void contents.removeInsertedCSS(previous).catch(() => undefined)
    void contents.insertCSS(overrideCss, { cssOrigin: 'user' }).then((key) => { brandCssKey = key }).catch(() => undefined)
  }
  const injectProbe = (): void => {
    for (const probe of [DSH_MENU_PROBE_JS, DSH_TEAM_PROBE_JS, DSH_BUILTIN_DELETE_GUARD_JS]) {
      void contents.executeJavaScript(probe).catch(() => undefined)
    }
  }
  const injectPerfProbe = (): void => {
    if (!perfProbe) return
    void contents.executeJavaScript(DSH_PERF_PROBE_JS).catch(() => undefined)
  }

  contents.on('console-message', ((details: { message?: unknown }) => {
    const message = typeof details?.message === 'string' ? details.message : ''
    if (message.startsWith(DSH_PERF_PROBE_PREFIX)) {
      if (perfProbe) input.log?.('view-console', { message: message.slice(0, 200) })
      return
    }
    if (message.startsWith(DSH_PROBE_PREFIX)) console.warn(message)
  }) as never)

  const forensics = (stage: string): void => {
    input.log?.('probe', { stage, url: sanitizeUrlForLog(contents.getURL()), zoom: contents.getZoomFactor() })
    void contents
      .executeJavaScript(
        `(() => ({ title: document.title, htmlLength: document.body ? document.body.innerHTML.length : -1, text: (document.body ? document.body.innerText : '').slice(0, 120) }))()`,
        true
      )
      .then((info: unknown) => {
        const record = (info ?? {}) as { title?: unknown; htmlLength?: unknown; text?: unknown }
        input.log?.('probe', {
          stage: `${stage}:dom`,
          title: typeof record.title === 'string' ? record.title.slice(0, 80) : '',
          htmlLength: typeof record.htmlLength === 'number' ? record.htmlLength : -1,
          text: typeof record.text === 'string' ? record.text : ''
        })
      })
      .catch((error: unknown) => {
        input.log?.('probe', { stage: `${stage}:dom-failed`, reason: error instanceof Error ? error.message : String(error) })
      })
    if (input.captureDir !== undefined) {
      void contents
        .capturePage()
        .then(async (image) => {
          const { mkdirSync, writeFileSync } = await import('node:fs')
          const { join } = await import('node:path')
          mkdirSync(input.captureDir as string, { recursive: true })
          writeFileSync(join(input.captureDir as string, 'last-view.png'), image.toPNG())
          input.log?.('probe', { stage: `${stage}:capture`, path: 'last-view.png' })
        })
        .catch((error: unknown) => {
          input.log?.('probe', { stage: `${stage}:capture-failed`, reason: error instanceof Error ? error.message : String(error) })
        })
    }
  }

  const session = contents.session
  const tagged = session as unknown as { __dshLogHooked?: true }
  if (tagged.__dshLogHooked !== true && session.webRequest !== undefined) {
    tagged.__dshLogHooked = true
    session.webRequest.onCompleted({ urls: ['http://127.0.0.1:*/*', 'http://localhost:*/*'] }, (details) => {
      if (details.statusCode < 400) return
      input.log?.(details.statusCode === 431 ? 'load-http-431' : 'load-http-error', {
        status: details.statusCode,
        url: sanitizeUrlForLog(details.url)
      })
    })
  }

  contents.on('dom-ready', (() => { forensics('dom-ready') }) as never)
  contents.on('did-finish-load', (() => { injectBrand(); injectProbe(); injectPerfProbe(); forensics('did-finish-load') }) as never)
  contents.on('did-navigate-in-page', (() => { injectBrand() }) as never)
  contents.on('did-fail-load', ((...args: unknown[]) => {
    const [errorCode, errorDescription, validatedURL] = args as [number?, string?, string?]
    input.log?.('dsh.load-failed', {
      event: 'did-fail-load',
      errorCode: errorCode ?? null,
      description: errorDescription ?? '',
      url: sanitizeUrlForLog(validatedURL ?? '')
    })
  }) as never)
  contents.on('render-process-gone', ((...args: unknown[]) => {
    const [details] = args as [{ reason?: string; exitCode?: number }?]
    input.log?.('dsh.load-failed', {
      event: 'render-process-gone',
      reason: details?.reason ?? 'unknown',
      exitCode: details?.exitCode ?? null
    })
  }) as never)
  contents.on('certificate-error', ((...args: unknown[]) => {
    const [url, error] = args as [string?, string?]
    input.log?.('dsh.load-failed', { event: 'certificate-error', error: error ?? '', url: sanitizeUrlForLog(url ?? '') })
  }) as never)
}
