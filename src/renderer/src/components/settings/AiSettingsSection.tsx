import { useEffect, useState } from 'react'
import { useStore } from '../../store'
import type { AiModelRole, ChatProvider } from '@shared/domain/ai'
import { AI_MODEL_ROLES, CLOUD_MODELS } from '@shared/domain/ai'
import { DEFAULT_WRITER_PROMPT } from '@shared/domain/settings'
import { addBtnStyle, aiInputStyle } from './shared'

/** Human label for each cloud provider, used in the API-keys section headers. */
const CLOUD_PROVIDER_LABEL: Record<'anthropic' | 'openai', string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI'
}

/**
 * The single AI tab: providers (keys + Ollama URL), per-role model routing (Agent / Writer / Small),
 * the Writer's editable system prompt, and a live status block. Replaces the old split AI Setup +
 * AI Routing tabs with a unified flow: configure providers ONCE, then pick the model each role uses.
 */
export function AiSettingsSection(): JSX.Element {
  const aiStatus = useStore((s) => s.aiStatus)
  const refreshAiStatus = useStore((s) => s.refreshAiStatus)
  const fetchOllamaModels = useStore((s) => s.fetchOllamaModels)
  const pushToast = useStore((s) => s.pushToast)
  const [testing, setTesting] = useState(false)

  // Refresh installed Ollama tags whenever the panel mounts so the per-role model picker is current.
  // We don't poll — Ollama installs/removes are user-driven; a re-mount is the right refresh signal.
  useEffect(() => {
    void fetchOllamaModels()
  }, [fetchOllamaModels])

  const onTest = async (): Promise<void> => {
    setTesting(true)
    try {
      await Promise.all([refreshAiStatus(), fetchOllamaModels()])
      const next = useStore.getState().aiStatus
      pushToast({
        level: next?.chatAvailable ? 'success' : 'error',
        message: next?.chatAvailable ? 'AI backends healthy' : 'No AI backend reachable'
      })
    } finally {
      setTesting(false)
    }
  }

  return (
    <section className="set-section">
      <div className="set-h">Providers</div>
      <p style={{ fontSize: 12.5, color: 'var(--gray-1)', lineHeight: 1.6, marginBottom: 12 }}>
        Configure the providers you want to use. API keys are write-only — stored on this device and
        never shown again. Pick which model uses each provider in Models below.
      </p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginBottom: 18 }}>
        <ApiKeyField provider="anthropic" />
        <ApiKeyField provider="openai" />
        <OllamaUrlField />
      </div>

      <div className="set-h">Models</div>
      <p style={{ fontSize: 12.5, color: 'var(--gray-1)', lineHeight: 1.6, marginBottom: 14 }}>
        Each role uses a different model: the <b>Agent</b> does the heavy lifting (Companion, ask,
        brief — needs tool use); the <b>Writer</b> drafts on your behalf (replies + compose); the
        <b> Small</b> model handles classification. Pick any model from the providers above.
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18, marginBottom: 18 }}>
        {AI_MODEL_ROLES.map((role) => (
          <AiRoleRow key={role} role={role} />
        ))}
      </div>

      <div className="set-h">Writer voice</div>
      <WriterPromptField />

      <div className="set-h" style={{ marginTop: 24 }}>Status</div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button
          type="button"
          disabled={testing}
          onClick={() => void onTest()}
          style={{ ...addBtnStyle, opacity: testing ? 0.55 : 1, cursor: testing ? 'default' : 'pointer' }}
        >
          {testing ? 'Testing…' : 'Test backends'}
        </button>
      </div>
      {aiStatus ? (
        <div style={{ fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.7 }}>
          <div>
            Embed model: <b>{aiStatus.embedModel}</b> ({aiStatus.embedBackend}, {aiStatus.embedDim}d)
          </div>
          <div>
            Streaming: <b>{aiStatus.supportsStreaming ? 'yes' : 'no'}</b>
          </div>
        </div>
      ) : (
        <div>Loading…</div>
      )}
    </section>
  )
}

/**
 * Ollama base URL field — persisted on blur, same pattern as the API-key fields. The Ollama "model"
 * was removed: each role now picks its own installed tag in the Models section.
 */
function OllamaUrlField(): JSX.Element {
  const settings = useStore((s) => s.settings)
  const saveSettings = useStore((s) => s.saveSettings)
  const fetchOllamaModels = useStore((s) => s.fetchOllamaModels)
  const [url, setUrl] = useState('')

  useEffect(() => {
    if (settings) setUrl(settings.ollamaBaseUrl)
  }, [settings])

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ fontFamily: 'var(--sans)', fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
        Ollama (on-device)
      </span>
      <input
        type="text"
        aria-label="Ollama base URL"
        value={url}
        placeholder="http://localhost:11434"
        onChange={(e) => setUrl(e.target.value)}
        onBlur={() => {
          if (settings && url !== settings.ollamaBaseUrl) {
            void (async () => {
              await saveSettings({ ollamaBaseUrl: url })
              await fetchOllamaModels()
            })()
          }
        }}
        style={aiInputStyle}
      />
      <div style={{ fontSize: 11.5, color: 'var(--gray-2)' }}>
        Where your local Ollama daemon is listening. No key needed.
      </div>
    </div>
  )
}

/**
 * One cloud provider's write-only API-key field. Shows "key set ✓" when aiStatus.hasKey[provider] is
 * true; Save stores a new/replacement key, Clear removes the stored one. The key value is transient
 * (never round-tripped back from main) — only the boolean status is.
 */
function ApiKeyField({ provider }: { provider: 'anthropic' | 'openai' }): JSX.Element {
  const aiStatus = useStore((s) => s.aiStatus)
  const setAiKey = useStore((s) => s.setAiKey)
  const pushToast = useStore((s) => s.pushToast)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)

  const keyConfigured = aiStatus ? aiStatus.hasKey[provider] : false

  const onSave = async (): Promise<void> => {
    if (!key.trim()) return
    setBusy(true)
    try {
      await setAiKey(provider, key.trim())
      setKey('')
      pushToast({ level: 'success', message: `${CLOUD_PROVIDER_LABEL[provider]} key saved` })
    } catch (e) {
      pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const onClear = async (): Promise<void> => {
    setBusy(true)
    try {
      await setAiKey(provider, '')
      setKey('')
      pushToast({ level: 'info', message: `${CLOUD_PROVIDER_LABEL[provider]} key cleared` })
    } catch (e) {
      pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontFamily: 'var(--sans)', fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
          {CLOUD_PROVIDER_LABEL[provider]}
        </span>
        {keyConfigured ? (
          <span className="set-status-ok" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
            key set ✓
          </span>
        ) : (
          <span style={{ fontSize: 11, color: 'var(--gray-2)', whiteSpace: 'nowrap' }}>no key</span>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <input
          type="password"
          aria-label={`${CLOUD_PROVIDER_LABEL[provider]} API key`}
          value={key}
          placeholder={keyConfigured ? 'Replace API key…' : 'Paste API key…'}
          disabled={busy}
          autoComplete="off"
          onChange={(e) => setKey(e.target.value)}
          style={{ ...aiInputStyle, flex: 1 }}
        />
        <button
          type="button"
          disabled={busy || !key.trim()}
          onClick={() => void onSave()}
          style={{ ...addBtnStyle, opacity: busy || !key.trim() ? 0.55 : 1, cursor: busy || !key.trim() ? 'default' : 'pointer' }}
        >
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
      {keyConfigured ? (
        <button
          type="button"
          className="btn-reset"
          disabled={busy}
          style={{ fontSize: 11.5, color: 'var(--gray-1)', alignSelf: 'flex-start' }}
          onClick={() => void onClear()}
        >
          Clear stored key
        </button>
      ) : null}
    </div>
  )
}

/** Human-facing labels for each role, ordered as in AI_MODEL_ROLES. */
const AI_ROLE_LABELS: Record<AiModelRole, string> = {
  agent: 'Agent',
  writer: 'Writer',
  small: 'Small'
}

/** One-line hint shown under each role's label in the model picker. */
const AI_ROLE_HINTS: Record<AiModelRole, string> = {
  agent: 'Heavy lifting: Companion, ask, brief. Cloud only (needs native tool use).',
  writer: 'On-your-behalf drafting: replies + compose-assist.',
  small: 'Cheap classification: labeling + the reply-needed gate.'
}

/** Sentinel value for the on-device Ollama option in the model <select>. */
const OLLAMA_PREFIX = 'ollama'

/**
 * A single role's model picker. ONE <select> grouped by provider whose option values encode
 * `<provider>:<modelId>`. Cloud groups are populated from the static catalog and disabled until a
 * key is set; the Ollama group is populated dynamically from the installed-tags list (ai:listOllama-
 * Models). The Agent role hides the Ollama group entirely — Ollama has no native tool use, so
 * routing it there would just mean a broken Companion. Picking an option persists {provider, model}
 * via a single saveSettings call.
 */
function AiRoleRow({ role }: { role: AiModelRole }): JSX.Element {
  const settings = useStore((s) => s.settings)
  const aiStatus = useStore((s) => s.aiStatus)
  const ollamaModels = useStore((s) => s.ollamaModels)
  const saveSettings = useStore((s) => s.saveSettings)
  const refreshAiStatus = useStore((s) => s.refreshAiStatus)
  const pushToast = useStore((s) => s.pushToast)

  const route = settings?.aiRouting?.[role]
  const roleStatus = aiStatus?.roles?.[role]
  const isAgent = role === 'agent'

  const savedProvider: ChatProvider = route?.provider ?? 'ollama'
  const savedModel = route?.model ?? null
  // <select> value: `<provider>:<modelId>` always. For Ollama with no pinned model, we surface a
  // sentinel "ollama:" that selects "Pick an installed model…".
  const selectValue =
    savedProvider === 'ollama'
      ? savedModel
        ? `${OLLAMA_PREFIX}:${savedModel}`
        : `${OLLAMA_PREFIX}:`
      : `${savedProvider}:${savedModel ?? ''}`

  const [busy, setBusy] = useState(false)

  // A cloud route needs a stored key; we still let a keyless route save so the user can fix it later.
  const needsKey =
    (savedProvider === 'anthropic' || savedProvider === 'openai') && aiStatus
      ? aiStatus.hasKey[savedProvider] === false
      : false
  const available = roleStatus?.available ?? false

  const persist = async (next: { provider: ChatProvider; model: string | null }): Promise<void> => {
    setBusy(true)
    try {
      await saveSettings({ aiRouting: { [role]: { provider: next.provider, model: next.model } } })
      await refreshAiStatus()
    } catch (e) {
      pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  const onPickModel = (value: string): void => {
    // `<provider>:<modelId>` — split on the FIRST ':' so cloud ids that contain ':' survive.
    const sep = value.indexOf(':')
    const prov = (sep === -1 ? value : value.slice(0, sep)) as ChatProvider
    const id = sep === -1 ? '' : value.slice(sep + 1)
    if (prov === 'ollama') {
      void persist({ provider: 'ollama', model: id ? id : null })
      return
    }
    void persist({ provider: prov, model: id || null })
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, opacity: busy ? 0.7 : 1 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontFamily: 'var(--sans)', fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
          {AI_ROLE_LABELS[role]}
        </span>
        <span
          className={available ? 'set-status-ok' : 'set-status-bad'}
          style={{ fontSize: 11, whiteSpace: 'nowrap' }}
        >
          {available ? 'ready' : needsKey ? 'needs key' : 'off'}
        </span>
      </div>
      <div style={{ fontSize: 11.5, color: 'var(--gray-2)' }}>{AI_ROLE_HINTS[role]}</div>

      <select
        aria-label={`${AI_ROLE_LABELS[role]} model`}
        value={selectValue}
        disabled={busy}
        onChange={(e) => onPickModel(e.target.value)}
        style={{ ...aiInputStyle, cursor: busy ? 'default' : 'pointer' }}
      >
        {/* Agent needs tool use, which the on-device backend lacks — hide Ollama there entirely. */}
        {!isAgent ? (
          <optgroup label="Ollama (on-device)">
            {ollamaModels.length === 0 ? (
              <option value={`${OLLAMA_PREFIX}:`} disabled>
                No installed models — run `ollama pull …`
              </option>
            ) : (
              ollamaModels.map((m) => (
                <option key={m.name} value={`${OLLAMA_PREFIX}:${m.name}`}>
                  {m.name}
                </option>
              ))
            )}
          </optgroup>
        ) : null}
        {(['anthropic', 'openai'] as const).map((prov) => {
          const keyless = aiStatus ? aiStatus.hasKey[prov] === false : false
          return (
            <optgroup key={prov} label={CLOUD_PROVIDER_LABEL[prov]}>
              {CLOUD_MODELS[prov].map((m) => (
                <option key={m.id} value={`${prov}:${m.id}`} disabled={keyless}>
                  {m.label}
                  {keyless ? ' — needs key' : ''}
                </option>
              ))}
            </optgroup>
          )
        })}
      </select>

      {needsKey ? (
        <div style={{ fontSize: 11.5, color: 'var(--gray-1)' }}>
          Add a key in the Providers section above to turn this on.
        </div>
      ) : null}
      {isAgent && savedProvider === 'ollama' ? (
        <div style={{ fontSize: 11.5, color: 'var(--gray-1)' }}>
          Ollama has no native tool use — the Agent role needs an Anthropic or OpenAI model.
        </div>
      ) : null}
    </div>
  )
}

/**
 * Writer system prompt: an editable textarea with a "Reset to default" affordance. Persisted on
 * blur (only when actually changed). A null value (the default) shows DEFAULT_WRITER_PROMPT in the
 * textarea but doesn't persist anything until the user edits it; Reset sends null to clear back.
 */
function WriterPromptField(): JSX.Element {
  const settings = useStore((s) => s.settings)
  const saveSettings = useStore((s) => s.saveSettings)
  const pushToast = useStore((s) => s.pushToast)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)

  const saved = settings?.writerPrompt ?? null
  const isCustom = saved !== null && saved.trim().length > 0

  useEffect(() => {
    setDraft(saved ?? DEFAULT_WRITER_PROMPT)
  }, [saved])

  const onBlur = (): void => {
    if (!settings) return
    const trimmed = draft.trim()
    // No-op if unchanged from current persisted state (custom or default).
    const wouldBe = trimmed.length === 0 ? null : trimmed
    if (wouldBe === saved) return
    void (async () => {
      setBusy(true)
      try {
        await saveSettings({ writerPrompt: wouldBe })
      } catch (e) {
        pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) })
      } finally {
        setBusy(false)
      }
    })()
  }

  const onReset = (): void => {
    if (!isCustom) return
    void (async () => {
      setBusy(true)
      try {
        await saveSettings({ writerPrompt: null })
        setDraft(DEFAULT_WRITER_PROMPT)
        pushToast({ level: 'info', message: 'Writer prompt reset to default' })
      } catch (e) {
        pushToast({ level: 'error', message: e instanceof Error ? e.message : String(e) })
      } finally {
        setBusy(false)
      }
    })()
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <p style={{ fontSize: 12.5, color: 'var(--gray-1)', lineHeight: 1.6, margin: 0 }}>
        Tells the Writer how to sound — tone, brevity, and house style. The "never fabricate" and
        "output only the body" rules stay fixed.
      </p>
      <textarea
        aria-label="Writer system prompt"
        className="set-textarea"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={onBlur}
        disabled={busy}
        rows={6}
        style={{ minHeight: 120 }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 11, color: 'var(--gray-2)' }}>
          {isCustom ? 'Custom prompt' : 'Using default'}
        </span>
        <button
          type="button"
          className="btn-reset"
          disabled={busy || !isCustom}
          style={{ fontSize: 11.5, color: isCustom ? 'var(--gray-1)' : 'var(--gray-2)' }}
          onClick={onReset}
        >
          Reset to default
        </button>
      </div>
    </div>
  )
}
