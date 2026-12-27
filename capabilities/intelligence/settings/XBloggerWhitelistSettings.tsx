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

type PaneState = Readonly<{ dirty: boolean; saving?: boolean; failure?: string; save?: () => void }>
type FieldError = 'empty' | 'format' | 'duplicate' | 'notFound' | 'unavailable' | 'tooMany'
type EditingState = Readonly<{ index: number; value: string; error?: FieldError; resolving: boolean }>

const ERROR_KEYS: Readonly<Record<FieldError, string>> = Object.freeze({
  empty: 'settings.xBloggerWhitelist.error.empty',
  format: 'settings.xBloggerWhitelist.error.format',
  duplicate: 'settings.xBloggerWhitelist.error.duplicate',
  notFound: 'settings.xBloggerWhitelist.error.notFound',
  unavailable: 'settings.xBloggerWhitelist.error.unavailable',
  tooMany: 'settings.xBloggerWhitelist.error.tooMany'
})

function sameAccounts(left: readonly XBloggerWhitelistAccount[], right: readonly XBloggerWhitelistAccount[]): boolean {
  return left.length === right.length && left.every((account, index) => {
    const other = right[index]
    return other !== undefined
      && account.restId === other.restId
      && account.handle === other.handle
      && account.label === other.label
  })
}

/**
 * 情报黑市设置 · X 博主白名单（r58，2026-12-27）。
 *
 * 用户只填 X 用户名；数字账号 ID 与显示名由系统解析，保存后只读。增删改只改编辑区，点 Hub
 * 底部保存栏才一次提交整份名单；读失败不回落默认 8 条；查询失败区分 not-found / unavailable。
 */
export function XBloggerWhitelistSettings(props: Readonly<{ onState?: (state: PaneState) => void }>): React.ReactElement {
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
  const [saved, setSaved] = useState<readonly XBloggerWhitelistAccount[]>([])
  const [draft, setDraft] = useState<readonly XBloggerWhitelistAccount[]>([])
  const [defaults, setDefaults] = useState<readonly XBloggerWhitelistAccount[]>([])
  const [addText, setAddText] = useState('')
  const [addError, setAddError] = useState<FieldError>()
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<EditingState>()
  const [saving, setSaving] = useState(false)
  const [saveFailure, setSaveFailure] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)

  const load = useCallback(() => {
    setStatus('loading')
    setSaveFailure(false)
    setSavedNotice(false)
    void client.getWhitelist().then((view) => {
      setSaved(view.accounts)
      setDraft(view.accounts)
      setDefaults(view.defaults)
      setAddText('')
      setAddError(undefined)
      setEditing(undefined)
      setStatus('ready')
    }).catch(() => { setStatus('error') })
  }, [])

  useEffect(() => { load() }, [load])

  const dirty = status === 'ready' && (
    !sameAccounts(draft, saved)
    || addText.trim().length > 0
    || editing !== undefined
  )
  const tooFew = draft.length < xBloggerWhitelistPolicy.minAccounts
  const tooMany = draft.length > xBloggerWhitelistPolicy.maxAccounts
  const saveBlocked = adding
    || editing !== undefined
    || addText.trim().length > 0
    || addError !== undefined
    || tooFew
    || tooMany

  const save = useCallback(() => {
    if (!dirty || saveBlocked || saving) return
    setSaving(true)
    setSaveFailure(false)
    setSavedNotice(false)
    void client.saveWhitelist(draft).then((view) => {
      setSaved(view.accounts)
      setDraft(view.accounts)
      setDefaults(view.defaults)
      setSavedNotice(true)
      setSaving(false)
    }).catch(() => {
      setSaveFailure(true)
      setSaving(false)
    })
  }, [dirty, draft, saveBlocked, saving])

  const onStateRef = useRef(props.onState)
  useEffect(() => { onStateRef.current = props.onState })
  useEffect(() => {
    if (status !== 'ready' || !dirty) {
      onStateRef.current?.({ dirty: false })
      return
    }
    if (saving) {
      onStateRef.current?.({ dirty: true, saving: true, save })
      return
    }
    if (saveBlocked) {
      onStateRef.current?.({ dirty: true })
      return
    }
    if (saveFailure) {
      onStateRef.current?.({
        dirty: true,
        failure: t('settings.xBloggerWhitelist.save.failed'),
        save
      })
      return
    }
    onStateRef.current?.({ dirty: true, save })
  }, [dirty, save, saveBlocked, saveFailure, saving, status, t])

  const clearNotice = (): void => {
    setSavedNotice(false)
    setSaveFailure(false)
  }

  const duplicateOf = (handle: string, restId: string, excludeIndex?: number): boolean => draft.some((account, index) =>
    index !== excludeIndex && (account.handle.toLowerCase() === handle.toLowerCase() || account.restId === restId))

  const validateLocal = (raw: string, excludeIndex?: number): { handle: string } | { error: FieldError } => {
    if (raw.trim().length === 0) return { error: 'empty' }
    const handle = normalizeXBloggerHandle(raw)
    if (handle === undefined) return { error: 'format' }
    if (excludeIndex === undefined && draft.length >= xBloggerWhitelistPolicy.maxAccounts) return { error: 'tooMany' }
    if (draft.some((account, index) => index !== excludeIndex && account.handle.toLowerCase() === handle.toLowerCase())) {
      return { error: 'duplicate' }
    }
    return { handle }
  }

  const submitAdd = async (): Promise<void> => {
    if (adding) return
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
      if (result.state === 'ok') {
        if (duplicateOf(result.account.handle, result.account.restId)) {
          setAddError('duplicate')
        } else {
          setDraft((previous) => [...previous, result.account])
          setAddText('')
          addInputRef.current?.focus()
        }
      } else {
        setAddError(result.state === 'not-found' ? 'notFound' : 'unavailable')
      }
    } catch {
      setAddError('unavailable')
    } finally {
      setAdding(false)
    }
  }

  const startEdit = (index: number): void => {
    const account = draft[index]
    if (account === undefined) return
    clearNotice()
    setEditing({ index, value: `@${account.handle}`, resolving: false })
  }

  const submitEdit = async (): Promise<void> => {
    const current = editing
    if (current === undefined || current.resolving) return
    const checked = validateLocal(current.value, current.index)
    if ('error' in checked) {
      setEditing({ ...current, error: checked.error })
      return
    }
    setEditing({ ...current, error: undefined, resolving: true })
    clearNotice()
    try {
      const result = await client.resolveAccount(checked.handle)
      if (result.state === 'ok') {
        if (duplicateOf(result.account.handle, result.account.restId, current.index)) {
          setEditing({ ...current, error: 'duplicate', resolving: false })
          return
        }
        setDraft((previous) => previous.map((account, index) => index === current.index ? result.account : account))
        setEditing(undefined)
      } else {
        setEditing({
          ...current,
          error: result.state === 'not-found' ? 'notFound' : 'unavailable',
          resolving: false
        })
      }
    } catch {
      setEditing({ ...current, error: 'unavailable', resolving: false })
    }
  }

  const remove = (index: number): void => {
    clearNotice()
    setDraft((previous) => previous.filter((_, position) => position !== index))
    setEditing((previous) => {
      if (previous === undefined) return undefined
      if (previous.index === index) return undefined
      return previous.index > index ? { ...previous, index: previous.index - 1 } : previous
    })
  }

  const confirmRestore = (): void => {
    confirm({
      title: t('settings.xBloggerWhitelist.restore.title'),
      description: t('settings.xBloggerWhitelist.restore.body', { count: defaults.length }),
      confirmLabel: t('settings.xBloggerWhitelist.restore.confirm'),
      cancelLabel: t('settings.xBloggerWhitelist.restore.cancel'),
      tone: 'default',
      onConfirm: () => {
        clearNotice()
        setDraft(defaults)
        setEditing(undefined)
        setAddText('')
        setAddError(undefined)
      }
    })
  }

  const confirmDiscard = (): void => {
    confirm({
      title: t('settings.xBloggerWhitelist.discard.title'),
      description: t('settings.xBloggerWhitelist.discard.body'),
      confirmLabel: t('settings.xBloggerWhitelist.discard.confirm'),
      cancelLabel: t('settings.xBloggerWhitelist.discard.cancel'),
      tone: 'danger',
      onConfirm: () => {
        clearNotice()
        setDraft(saved)
        setEditing(undefined)
        setAddText('')
        setAddError(undefined)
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
      action={<span className="xwl-count">{t('settings.xBloggerWhitelist.list.count', { count: draft.length })}</span>}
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
      {tooFew ? <div className="xwl-notice">
        <InlineNotice tone="danger">{t('settings.xBloggerWhitelist.error.tooFew')}</InlineNotice>
      </div> : null}
      {tooMany ? <div className="xwl-notice">
        <InlineNotice tone="danger">{t('settings.xBloggerWhitelist.error.tooMany')}</InlineNotice>
      </div> : null}
      <div className="xwl-list">
        {draft.map((account, index) => editing?.index === index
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
                  disabled={editing.resolving}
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
                disabled={editing.resolving}
                icon={Check}
                loading={editing.resolving}
                onSelect={() => { void submitEdit() }}
                resolveText={resolveText}
                size="sm"
                variant="plain"
              />
              <IconButton
                ariaLabelKey="settings.xBloggerWhitelist.row.cancelEditAria"
                ariaLabelParams={{ handle: account.handle }}
                disabled={editing.resolving}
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
              label={account.label === undefined
                ? <span className="xwl-handle">@{account.handle}</span>
                : <>
                    <span className="xwl-label">{account.label}</span>
                    <span className="xwl-handle">@{account.handle}</span>
                  </>}
              rowClassName="xwl-row">
              <IconButton
                ariaLabelKey="settings.xBloggerWhitelist.row.editAria"
                ariaLabelParams={{ handle: account.handle }}
                icon={Pencil}
                onSelect={() => startEdit(index)}
                resolveText={resolveText}
                size="sm"
                variant="plain"
              />
              <IconButton
                ariaLabelKey="settings.xBloggerWhitelist.row.deleteAria"
                ariaLabelParams={{ handle: account.handle }}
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
              disabled={adding}
              id={addInputId}
              onChange={(event) => {
                clearNotice()
                setAddText(event.target.value)
                if (addError !== undefined) setAddError(undefined)
              }}
              onPressEnter={() => { void submitAdd() }}
              placeholder={t('settings.xBloggerWhitelist.add.placeholder')}
              ref={addInputRef}
              value={addText}
            />
            <Button disabled={adding} onClick={() => { void submitAdd() }}>{t('settings.xBloggerWhitelist.add.button')}</Button>
            {adding ? <span className="xwl-resolving" role="status">
              <LoadingSpinner size="sm" />{t('settings.xBloggerWhitelist.resolving')}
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
        <Button onClick={confirmRestore} type="text">{t('settings.xBloggerWhitelist.list.restore')}</Button>
        {dirty ? <Button onClick={confirmDiscard} type="text">{t('settings.xBloggerWhitelist.list.cancelChanges')}</Button> : null}
      </div>
    </SettingsSection>
  </div>
}
