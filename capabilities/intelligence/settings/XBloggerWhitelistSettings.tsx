import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Button, Input } from 'antd'
import type { InputRef } from 'antd'
import { Check, Info, Pencil, Trash2, X } from 'lucide-react'

import { useConfirm } from '@platform/ui/components/confirm'
import { IconButton } from '@platform/ui/components/icon-button'
import { InlineNotice } from '@platform/ui/components/inline-notice'
import { LoadingSpinner, LoadingState } from '@platform/ui/components/loading'
import { Popover } from '@platform/ui/components/popover'
import { SettingsRow } from '@platform/ui/components/settings-row'
import { SettingsSection } from '@platform/ui/components/settings-section'
import { STATE_VIEW_ACTION_KEYS, StateView } from '@platform/ui/components/state'
import { useShellLanguage } from '@platform/ui/shell/ShellLanguageContext'

import {
  normalizeXBloggerHandle,
  xBloggerWhitelistPolicy,
  type XBloggerWhitelistAccount
} from '../contracts/xBloggerWhitelist'
import { createXBloggerWhitelistClient } from './xBloggerWhitelistClient'
import { resolveNewsSentimentSettingsText } from './newsSentimentSettingsText'
import './xBloggerWhitelistSettings.css'

const client = createXBloggerWhitelistClient()

type FieldError = 'empty' | 'format' | 'duplicate' | 'notFound' | 'unavailable'
type EditingState = Readonly<{ index: number; value: string; error?: FieldError; resolving: boolean }>

const ERROR_KEYS: Readonly<Record<FieldError, string>> = Object.freeze({
  empty: 'settings.xBloggerWhitelist.error.empty',
  format: 'settings.xBloggerWhitelist.error.format',
  duplicate: 'settings.xBloggerWhitelist.error.duplicate',
  notFound: 'settings.xBloggerWhitelist.error.notFound',
  unavailable: 'settings.xBloggerWhitelist.error.unavailable'
})

/**
 * 情报黑市设置 · X 博主白名单（r58；2026-12-27 用户改为即时保存、无名单上限）。
 *
 * 用户只填 X 用户名；数字账号 ID 与显示名由系统解析；默认账号可显示只读简介（description）。
 * 添加/行内编辑/删除/恢复默认都**立即调用 saveXBloggerWhitelist 落盘**，成功才更新界面状态，
 * 失败回滚并提示；不提供本节的保存/取消更改按钮，也不产生未保存草稿/离开确认。
 */
export function XBloggerWhitelistSettings(props: Readonly<{ onState?: (state: Readonly<{ dirty: boolean }>) => void }>): React.ReactElement {
  const language = useShellLanguage()
  const t = useCallback((key: string, params?: Readonly<Record<string, string | number>>) =>
    resolveNewsSentimentSettingsText(language, key, params), [language])
  const resolveText = useCallback((key: string): string => t(key), [t])
  const confirm = useConfirm()
  const addInputId = useId()
  const addErrorId = useId()
  const editErrorId = useId()
  const addInputRef = useRef<InputRef>(null)

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [accounts, setAccounts] = useState<readonly XBloggerWhitelistAccount[]>([])
  const [defaults, setDefaults] = useState<readonly XBloggerWhitelistAccount[]>([])
  const [addText, setAddText] = useState('')
  const [addError, setAddError] = useState<FieldError>()
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<EditingState>()
  const [saving, setSaving] = useState(false)
  const [saveFailure, setSaveFailure] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)
  const [minError, setMinError] = useState(false)

  const load = useCallback(() => {
    setStatus('loading')
    setSaveFailure(false)
    setSavedNotice(false)
    void client.getWhitelist().then((view) => {
      setAccounts(view.accounts)
      setDefaults(view.defaults)
      setAddText('')
      setAddError(undefined)
      setEditing(undefined)
      setMinError(false)
      setStatus('ready')
    }).catch(() => { setStatus('error') })
  }, [])

  useEffect(() => { load() }, [load])

  const onStateRef = useRef(props.onState)
  useEffect(() => { onStateRef.current = props.onState })
  useEffect(() => {
    // 本节没有未保存草稿：始终向 Hub 报 dirty=false，避免出现本节的保存栏/离开确认。
    onStateRef.current?.({ dirty: false })
  }, [status])

  const clearNotice = (): void => {
    setSavedNotice(false)
    setSaveFailure(false)
  }

  const locked = saving || adding || editing !== undefined

  const duplicateOf = (handle: string, restId: string, excludeIndex?: number): boolean => accounts.some((account, index) =>
    index !== excludeIndex && (account.handle.toLowerCase() === handle.toLowerCase() || account.restId === restId))

  const validateLocal = (raw: string, excludeIndex?: number): { handle: string } | { error: FieldError } => {
    if (raw.trim().length === 0) return { error: 'empty' }
    const handle = normalizeXBloggerHandle(raw)
    if (handle === undefined) return { error: 'format' }
    if (accounts.some((account, index) => index !== excludeIndex && account.handle.toLowerCase() === handle.toLowerCase())) {
      return { error: 'duplicate' }
    }
    return { handle }
  }

  const persist = useCallback(async (next: readonly XBloggerWhitelistAccount[]): Promise<boolean> => {
    setSaving(true)
    setSaveFailure(false)
    setSavedNotice(false)
    try {
      const view = await client.saveWhitelist(next)
      setAccounts(view.accounts)
      setDefaults(view.defaults)
      setSavedNotice(true)
      setSaving(false)
      setMinError(false)
      return true
    } catch {
      setSaveFailure(true)
      setSaving(false)
      return false
    }
  }, [])

  const submitAdd = async (): Promise<void> => {
    if (locked) return
    const checked = validateLocal(addText)
    if ('error' in checked) {
      setAddError(checked.error)
      return
    }
    setAdding(true)
    setAddError(undefined)
    clearNotice()
    try {
      const result = await client.resolveAccount(checked.handle)
      if (result.state !== 'ok') {
        setAddError(result.state === 'not-found' ? 'notFound' : 'unavailable')
        return
      }
      if (duplicateOf(result.account.handle, result.account.restId)) {
        setAddError('duplicate')
        return
      }
      const saved = await persist([...accounts, result.account])
      if (saved) {
        setAddText('')
        addInputRef.current?.focus()
      }
    } catch {
      setAddError('unavailable')
    } finally {
      setAdding(false)
    }
  }

  const startEdit = (index: number): void => {
    const account = accounts[index]
    if (account === undefined || locked) return
    clearNotice()
    setAddError(undefined)
    setMinError(false)
    setEditing({ index, value: `@${account.handle}`, resolving: false })
  }

  const submitEdit = async (): Promise<void> => {
    const current = editing
    if (current === undefined || current.resolving || saving) return
    const checked = validateLocal(current.value, current.index)
    if ('error' in checked) {
      setEditing({ ...current, error: checked.error })
      return
    }
    setEditing({ ...current, error: undefined, resolving: true })
    clearNotice()
    try {
      const result = await client.resolveAccount(checked.handle)
      if (result.state !== 'ok') {
        setEditing({
          ...current,
          error: result.state === 'not-found' ? 'notFound' : 'unavailable',
          resolving: false
        })
        return
      }
      if (duplicateOf(result.account.handle, result.account.restId, current.index)) {
        setEditing({ ...current, error: 'duplicate', resolving: false })
        return
      }
      // 编辑 handle 成功后替换账号（description 不沿用，避免旧简介挂到新账号）。
      const next = accounts.map((account, index) => index === current.index ? result.account : account)
      setEditing({ ...current, resolving: false })
      await persist(next)
      setEditing(undefined)
    } catch {
      setEditing({ ...current, error: 'unavailable', resolving: false })
    }
  }

  const remove = (index: number): void => {
    if (locked) return
    const next = accounts.filter((_, position) => position !== index)
    if (next.length < xBloggerWhitelistPolicy.minAccounts) {
      setMinError(true)
      setSavedNotice(false)
      setSaveFailure(false)
      return
    }
    clearNotice()
    setMinError(false)
    void persist(next)
  }

  const confirmRestore = (): void => {
    if (locked) return
    confirm({
      title: t('settings.xBloggerWhitelist.restore.title'),
      description: t('settings.xBloggerWhitelist.restore.body', { count: defaults.length }),
      confirmLabel: t('settings.xBloggerWhitelist.restore.confirm'),
      cancelLabel: t('settings.xBloggerWhitelist.restore.cancel'),
      tone: 'default',
      onConfirm: () => {
        setAddText('')
        setAddError(undefined)
        setEditing(undefined)
        setMinError(false)
        void persist(defaults)
      }
    })
  }

  const rootClassName = 'xwl-settings'
  if (status === 'loading') {
    return <div className={rootClassName} data-intelligence-settings="x-blogger-whitelist">
      <LoadingState fill label={t('settings.intelligenceSources.loading')} />
    </div>
  }
  if (status === 'error') {
    return <div className={rootClassName} data-intelligence-settings="x-blogger-whitelist">
      <StateView
        action={{ labelKey: STATE_VIEW_ACTION_KEYS.retry, onSelect: load }}
        productReason={{ key: 'settings.xBloggerWhitelist.load.failed', resolve: resolveText }}
        reasonCode="unreadable"
        state="error"
      />
    </div>
  }

  return <div className={rootClassName} data-intelligence-settings="x-blogger-whitelist">
    <SettingsSection
      action={<span className="xwl-count">{t('settings.xBloggerWhitelist.list.count', { count: accounts.length })}</span>}
      info={<Popover
        labelKey="settings.xBloggerWhitelist.list.info"
        resolveText={resolveText}
        trigger={(triggerProps) => <IconButton
          {...triggerProps}
          ariaLabelKey="settings.xBloggerWhitelist.list.infoAria"
          icon={Info}
          resolveText={resolveText}
          size="sm"
          variant="plain"
        />}
      />}
      title={t('settings.xBloggerWhitelist.list.title')}
      variant="flat">
      {savedNotice ? <div className="xwl-notice">
        <InlineNotice tone="info">{t('settings.xBloggerWhitelist.save.success')}</InlineNotice>
      </div> : null}
      {saveFailure ? <div className="xwl-notice">
        <InlineNotice tone="danger" wrap>{t('settings.xBloggerWhitelist.save.failed')}</InlineNotice>
      </div> : null}
      {minError ? <div className="xwl-notice">
        <InlineNotice tone="danger" wrap>{t('settings.xBloggerWhitelist.error.tooFew')}</InlineNotice>
      </div> : null}
      <div className="xwl-list">
        {accounts.map((account, index) => editing?.index === index
          ? <SettingsRow
              controlWrapperClassName="xwl-row__actions"
              copyClassName="xwl-row__who"
              key={`edit:${account.restId}`}
              label={<div className="xwl-edit">
                <Input
                  aria-describedby={editing.error === undefined ? undefined : editErrorId}
                  aria-invalid={editing.error === undefined ? false : true}
                  aria-label={t('settings.xBloggerWhitelist.row.editInputAria', { handle: account.handle })}
                  autoFocus
                  disabled={editing.resolving || saving}
                  onChange={(event) => {
                    clearNotice()
                    setEditing({ ...editing, value: event.target.value, error: undefined })
                  }}
                  onPressEnter={() => { void submitEdit() }}
                  value={editing.value}
                />
                {editing.error === undefined ? null : <div className="xwl-error" id={editErrorId}>
                  <InlineNotice
                    action={editing.error === 'unavailable'
                      ? { labelKey: 'settings.xBloggerWhitelist.retry', onSelect: () => { void submitEdit() } }
                      : undefined}
                    resolveText={resolveText}
                    tone="danger"
                    wrap>{t(ERROR_KEYS[editing.error])}</InlineNotice>
                </div>}
                {editing.resolving ? <span className="xwl-resolving" role="status">
                  <LoadingSpinner size="sm" />{t('settings.xBloggerWhitelist.resolving')}
                </span> : null}
              </div>}
              rowClassName="xwl-row">
              <IconButton
                ariaLabelKey="settings.xBloggerWhitelist.row.confirmEditAria"
                ariaLabelParams={{ handle: account.handle }}
                disabled={editing.resolving || saving}
                icon={Check}
                loading={editing.resolving || saving}
                onSelect={() => { void submitEdit() }}
                resolveText={resolveText}
                size="sm"
                variant="plain"
              />
              <IconButton
                ariaLabelKey="settings.xBloggerWhitelist.row.cancelEditAria"
                ariaLabelParams={{ handle: account.handle }}
                disabled={editing.resolving || saving}
                icon={X}
                onSelect={() => {
                  clearNotice()
                  setEditing(undefined)
                }}
                resolveText={resolveText}
                size="sm"
                variant="plain"
              />
            </SettingsRow>
          : <SettingsRow
              controlWrapperClassName="xwl-row__actions"
              copyClassName="xwl-row__who"
              key={`row:${account.restId}`}
              label={<>
                {account.label === undefined ? null : <span className="xwl-label">{account.label}</span>}
                <span className="xwl-handle">@{account.handle}</span>
                {account.description === undefined ? null : <span className="xwl-description">{account.description}</span>}
              </>}
              rowClassName="xwl-row">
              <IconButton
                ariaLabelKey="settings.xBloggerWhitelist.row.editAria"
                ariaLabelParams={{ handle: account.handle }}
                disabled={locked}
                icon={Pencil}
                onSelect={() => startEdit(index)}
                resolveText={resolveText}
                size="sm"
                variant="plain"
              />
              <IconButton
                ariaLabelKey="settings.xBloggerWhitelist.row.deleteAria"
                ariaLabelParams={{ handle: account.handle }}
                disabled={locked}
                icon={Trash2}
                onSelect={() => remove(index)}
                resolveText={resolveText}
                size="sm"
                tone="danger"
                variant="plain"
              />
            </SettingsRow>
        )}
        <SettingsRow
          controlWrapperClassName="xwl-add"
          copyClassName="xwl-add__label"
          rowClassName="xwl-row xwl-row--add"
          label={<label htmlFor={addInputId}>{t('settings.xBloggerWhitelist.add.label')}</label>}>
          <div className="xwl-add__controls">
            <Input
              aria-describedby={addError === undefined ? undefined : addErrorId}
              aria-invalid={addError === undefined ? false : true}
              aria-label={t('settings.xBloggerWhitelist.add.inputAria')}
              disabled={locked}
              id={addInputId}
              onChange={(event) => {
                clearNotice()
                setMinError(false)
                setAddText(event.target.value)
                if (addError !== undefined) setAddError(undefined)
              }}
              onPressEnter={() => { void submitAdd() }}
              placeholder={t('settings.xBloggerWhitelist.add.placeholder')}
              ref={addInputRef}
              value={addText}
            />
            <Button disabled={locked} onClick={() => { void submitAdd() }}>{t('settings.xBloggerWhitelist.add.button')}</Button>
            {adding || saving ? <span className="xwl-resolving" role="status">
              <LoadingSpinner size="sm" />{t(adding ? 'settings.xBloggerWhitelist.resolving' : 'settings.intelligenceSources.saving')}
            </span> : null}
          </div>
          {addError === undefined ? null : <div className="xwl-error" id={addErrorId}>
            <InlineNotice
              action={addError === 'unavailable'
                ? { labelKey: 'settings.xBloggerWhitelist.retry', onSelect: () => { void submitAdd() } }
                : undefined}
              resolveText={resolveText}
              tone="danger"
              wrap>{t(ERROR_KEYS[addError])}</InlineNotice>
          </div>}
        </SettingsRow>
      </div>
      <div className="xwl-footer">
        <Button disabled={locked} onClick={confirmRestore} type="text">{t('settings.xBloggerWhitelist.list.restore')}</Button>
      </div>
    </SettingsSection>
  </div>
}
