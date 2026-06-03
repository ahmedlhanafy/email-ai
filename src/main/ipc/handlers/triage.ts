import { randomUUID } from 'crypto'
import type { ThreadId, AccountId } from '@shared/domain/ids'
import type { WellKnownFolder } from '@shared/domain/model'
import type { AppContainer } from '../../core/service-container'
import type { AffectedMessage } from '../../storage/repositories'
import { fingerprint, folderFingerprint } from '../../sync/echo-reconciler'

/** Triage verbs that relocate a thread between folders (and are therefore undoable). */
type MoveVerb = 'archive' | 'trash' | 'spam' | 'inbox'

/** Map an undoable move verb to the well-known folder the thread lands in. */
const MOVE_TARGET: Record<MoveVerb, WellKnownFolder> = {
  archive: 'archive',
  trash: 'trash',
  spam: 'spam',
  inbox: 'inbox'
}

/** How long an undoToken stays redeemable. */
const UNDO_TTL_MS = 12_000

/** A single message's placement captured before a move, so undo can restore it. */
interface MovedMessage {
  affected: AffectedMessage
  /** the well-known folder the message was in before the move (best-effort; defaults to 'inbox') */
  priorFolder: WellKnownFolder
}

interface UndoSnapshot {
  messages: MovedMessage[]
  expiresAt: number
}

/** Coerce an arbitrary provider folder string back to a well-known folder for the inverse move. */
function asWellKnownFolder(folder: string): WellKnownFolder {
  const f = folder.trim().toLowerCase()
  switch (f) {
    case 'inbox':
    case 'sent':
    case 'drafts':
    case 'archive':
    case 'trash':
    case 'spam':
      return f
    default:
      return 'inbox'
  }
}

export function registerTriageHandlers(c: AppContainer): void {
  const repos = c.repos

  // Short-lived in-memory undo snapshots keyed by token. Swept lazily on access + on a timer.
  const undoSnapshots = new Map<string, UndoSnapshot>()
  c.scheduler.every('triage-undo-sweep', UNDO_TTL_MS, () => {
    const now = Date.now()
    for (const [token, snap] of undoSnapshots) if (snap.expiresAt <= now) undoSnapshots.delete(token)
  })

  /** Resolve a provider for an account, or null if the account is gone. */
  const providerFor = (accountId: AccountId) => {
    const cfg = c.providers.accountConfigs().find((a) => a.id === accountId)
    return cfg ? c.providers.get(cfg) : null
  }

  /** Emit an error toast for a background write-back failure (don't block the UI). */
  const warnToast = (label: string, e: unknown): void => {
    c.logger.warn(`write-back ${label} failed`, e)
    c.bus.emit('ui:toast', { level: 'error', message: `${label} didn't sync to the server — it'll retry on next sync.` })
  }

  /**
   * Drive the provider-side effect for an affected message of a folder move. archive/inbox/spam map
   * to move(folder); trash uses the dedicated trash endpoint.
   */
  const fireMoveWriteBack = (verb: MoveVerb, m: AffectedMessage): void => {
    const provider = providerFor(m.accountId)
    if (!provider) return
    const folder = MOVE_TARGET[verb]
    // Record the echo fingerprint BEFORE the provider call (same recipe as mail:setFlags).
    c.sync.echo.recordLocalWrite(folderFingerprint(m.accountId, m.providerId, folder))
    if (verb === 'trash') {
      void provider.trash(m.providerId).catch((e) => warnToast('trash', e))
    } else {
      void provider.move(m.providerId, folder).catch((e) => warnToast(verb, e))
    }
  }

  /**
   * Apply an undoable folder move to a set of threads: snapshot prior placement, mutate locally,
   * fan out provider write-backs + echo fingerprints. Returns an undoToken redeemable for UNDO_TTL_MS.
   */
  const applyMove = (verb: MoveVerb, threadIds: ThreadId[]): string => {
    const target = MOVE_TARGET[verb]
    const moved: MovedMessage[] = []
    for (const threadId of threadIds) {
      // Capture prior folder per message BEFORE mutating (for inverse on undo).
      const before = repos.messages.listByThread(threadId).map((msg) => ({
        messageId: msg.id,
        priorFolder: asWellKnownFolder(msg.folder)
      }))
      const priorByMessage = new Map(before.map((b) => [b.messageId, b.priorFolder]))
      const affected = repos.threads.setThreadFolder(threadId, target)
      for (const a of affected) {
        moved.push({ affected: a, priorFolder: priorByMessage.get(a.messageId) ?? 'inbox' })
        fireMoveWriteBack(verb, a)
      }
    }
    const token = randomUUID()
    undoSnapshots.set(token, { messages: moved, expiresAt: Date.now() + UNDO_TTL_MS })
    return token
  }

  const applyMarkRead = (threadIds: ThreadId[], isRead: boolean): void => {
    for (const threadId of threadIds) {
      const affected = repos.threads.markThreadRead(threadId, isRead)
      for (const m of affected) {
        const provider = providerFor(m.accountId)
        if (!provider) continue
        c.sync.echo.recordLocalWrite(fingerprint(m.accountId, m.providerId, 'isRead', String(isRead)))
        void provider.setFlags(m.providerId, { isRead }).catch((e) => warnToast('markRead', e))
      }
    }
  }

  const applyStar = (threadId: ThreadId, isStarred: boolean): void => {
    const affected = repos.threads.starThread(threadId, isStarred)
    for (const m of affected) {
      const provider = providerFor(m.accountId)
      if (!provider) continue
      c.sync.echo.recordLocalWrite(fingerprint(m.accountId, m.providerId, 'isStarred', String(isStarred)))
      void provider.setFlags(m.providerId, { isStarred }).catch((e) => warnToast('star', e))
    }
  }

  /** Permanently delete every message in a thread locally + on the provider. NOT undoable. */
  const applyDelete = (threadId: ThreadId): void => {
    const affected = repos.messages.listByThread(threadId).map((m) => ({
      messageId: m.id,
      accountId: m.accountId,
      providerId: m.providerId
    }))
    for (const m of affected) {
      const provider = providerFor(m.accountId)
      if (provider) void provider.deletePermanently(m.providerId).catch((e) => warnToast('delete', e))
      repos.messages.delete(m.messageId)
    }
  }

  // ---- single-thread channels ----
  c.registry.handle('mail:archiveThread', ({ threadId }) => ({
    ok: true as const,
    undoToken: applyMove('archive', [threadId])
  }))

  c.registry.handle('mail:trashThread', ({ threadId }) => ({
    ok: true as const,
    undoToken: applyMove('trash', [threadId])
  }))

  c.registry.handle('mail:markSpam', ({ threadId }) => ({
    ok: true as const,
    undoToken: applyMove('spam', [threadId])
  }))

  c.registry.handle('mail:notSpam', ({ threadId }) => ({
    ok: true as const,
    undoToken: applyMove('inbox', [threadId])
  }))

  c.registry.handle('mail:moveThread', ({ threadId, folder }) => {
    // Generic move: only the well-known buckets we have undoable provider semantics for are snapshotted
    // via applyMove; any folder is still recorded for undo using a folder fingerprint + move().
    const verb: MoveVerb | null =
      folder === 'archive' || folder === 'trash' || folder === 'spam' || folder === 'inbox' ? folder : null
    if (verb) return { ok: true as const, undoToken: applyMove(verb, [threadId]) }
    return { ok: true as const, undoToken: applyArbitraryMove(threadId, folder) }
  })

  c.registry.handle('mail:deleteThread', ({ threadId }) => {
    applyDelete(threadId)
    return { ok: true as const }
  })

  c.registry.handle('mail:markThreadRead', ({ threadId, isRead }) => {
    applyMarkRead([threadId], isRead)
    return { ok: true as const }
  })

  c.registry.handle('mail:starThread', ({ threadId, isStarred }) => {
    applyStar(threadId, isStarred)
    return { ok: true as const }
  })

  /** Move to a non-well-known custom folder: provider.move(folder), echo via folderFingerprint. */
  function applyArbitraryMove(threadId: ThreadId, folder: WellKnownFolder): string {
    const before = repos.messages.listByThread(threadId).map((msg) => ({
      messageId: msg.id,
      priorFolder: asWellKnownFolder(msg.folder)
    }))
    const priorByMessage = new Map(before.map((b) => [b.messageId, b.priorFolder]))
    const affected = repos.threads.setThreadFolder(threadId, folder)
    const moved: MovedMessage[] = []
    for (const m of affected) {
      moved.push({ affected: m, priorFolder: priorByMessage.get(m.messageId) ?? 'inbox' })
      const provider = providerFor(m.accountId)
      if (!provider) continue
      c.sync.echo.recordLocalWrite(folderFingerprint(m.accountId, m.providerId, folder))
      void provider.move(m.providerId, folder).catch((e) => warnToast('move', e))
    }
    const token = randomUUID()
    undoSnapshots.set(token, { messages: moved, expiresAt: Date.now() + UNDO_TTL_MS })
    return token
  }

  // ---- bulk channel ----
  c.registry.handle('mail:bulkTriage', (req) => {
    switch (req.op) {
      case 'archive':
        return { ok: true as const, undoToken: applyMove('archive', req.threadIds) }
      case 'trash':
        return { ok: true as const, undoToken: applyMove('trash', req.threadIds) }
      case 'move': {
        // Snapshot all threads under one token by aggregating per-thread moves.
        const verb: MoveVerb | null =
          req.folder === 'archive' || req.folder === 'trash' || req.folder === 'spam' || req.folder === 'inbox'
            ? req.folder
            : null
        if (verb) return { ok: true as const, undoToken: applyMove(verb, req.threadIds) }
        const tokens = req.threadIds.map((t) => applyArbitraryMove(t, req.folder))
        // Merge the individual snapshots under a single returned token for one Undo action.
        return { ok: true as const, undoToken: mergeTokens(tokens) }
      }
      case 'delete':
        for (const t of req.threadIds) applyDelete(t)
        return { ok: true as const, undoToken: null }
      case 'markRead':
        applyMarkRead(req.threadIds, req.isRead)
        return { ok: true as const, undoToken: null }
    }
  })

  /** Fold several undo snapshots into one new token, dropping the originals. */
  function mergeTokens(tokens: string[]): string {
    const messages: MovedMessage[] = []
    for (const t of tokens) {
      const snap = undoSnapshots.get(t)
      if (snap) {
        messages.push(...snap.messages)
        undoSnapshots.delete(t)
      }
    }
    const merged = randomUUID()
    undoSnapshots.set(merged, { messages, expiresAt: Date.now() + UNDO_TTL_MS })
    return merged
  }

  // ---- undo ----
  c.registry.handle('mail:undo', ({ undoToken }) => {
    const snap = undoSnapshots.get(undoToken)
    undoSnapshots.delete(undoToken)
    if (!snap || snap.expiresAt <= Date.now()) return { ok: false }
    // Restore each message to its prior folder (group by thread to call the mutator once per thread).
    const byThread = new Map<ThreadId, WellKnownFolder>()
    const threadOf = new Map<ThreadId, MovedMessage[]>()
    for (const m of snap.messages) {
      const tid = repos.messages.get(m.affected.messageId)?.threadId
      if (!tid) continue
      byThread.set(tid, m.priorFolder)
      const list = threadOf.get(tid) ?? []
      list.push(m)
      threadOf.set(tid, list)
    }
    for (const [threadId, priorFolder] of byThread) {
      repos.threads.setThreadFolder(threadId, priorFolder)
      for (const m of threadOf.get(threadId) ?? []) {
        const provider = providerFor(m.affected.accountId)
        if (!provider) continue
        c.sync.echo.recordLocalWrite(
          folderFingerprint(m.affected.accountId, m.affected.providerId, priorFolder)
        )
        void provider.move(m.affected.providerId, priorFolder).catch((e) => warnToast('undo', e))
      }
    }
    return { ok: true }
  })
}
