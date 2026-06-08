import type { DB } from './db'
import { AccountsRepo } from './repos/accounts'
import { LabelsRepo } from './repos/labels'
import { ThreadsRepo } from './repos/threads'
import { SearchRepo } from './repos/search'
import { MessagesRepo } from './repos/messages'
import { SyncStateRepo } from './repos/sync-state'
import { RemindersRepo } from './repos/reminders'
import { NudgesRepo } from './repos/nudges'
import { BriefDismissalsRepo } from './repos/brief-dismissals'
import { SessionsRepo } from './repos/sessions'
import { DraftsRepo } from './repos/drafts'
import { OutboxRepo } from './repos/outbox'
import { PendingWritesRepo } from './repos/pending-writes'

// Public surface: re-export every repo class + its DTOs so importers of '../storage/repositories'
// keep working unchanged.
export { AccountsRepo } from './repos/accounts'
export { LabelsRepo } from './repos/labels'
export { ThreadsRepo, type AffectedMessage, type ThreadWriteResult } from './repos/threads'
export { SearchRepo, type SearchFilterCriteria } from './repos/search'
export { MessagesRepo, type UpsertMessageInput } from './repos/messages'
export { SyncStateRepo, type SyncStateDTO } from './repos/sync-state'
export { RemindersRepo, type CreateReminderInput } from './repos/reminders'
export { NudgesRepo } from './repos/nudges'
export { BriefDismissalsRepo } from './repos/brief-dismissals'
export { SessionsRepo } from './repos/sessions'
export { DraftsRepo, type UpsertDraftInput } from './repos/drafts'
export { OutboxRepo, type OutboxStatus, type OutboxItem } from './repos/outbox'
export { PendingWritesRepo } from './repos/pending-writes'

export class Repositories {
  readonly accounts: AccountsRepo
  readonly threads: ThreadsRepo
  readonly messages: MessagesRepo
  readonly labels: LabelsRepo
  readonly syncState: SyncStateRepo
  readonly search: SearchRepo
  readonly reminders: RemindersRepo
  readonly nudges: NudgesRepo
  readonly briefDismissals: BriefDismissalsRepo
  readonly sessions: SessionsRepo
  readonly drafts: DraftsRepo
  readonly outbox: OutboxRepo
  readonly pendingWrites: PendingWritesRepo

  constructor(readonly db: DB) {
    this.accounts = new AccountsRepo(db)
    this.labels = new LabelsRepo(db)
    this.threads = new ThreadsRepo(db, this.labels)
    this.search = new SearchRepo(db)
    this.messages = new MessagesRepo(db, this.threads, this.labels, this.search)
    this.syncState = new SyncStateRepo(db)
    this.reminders = new RemindersRepo(db)
    this.nudges = new NudgesRepo(db)
    this.briefDismissals = new BriefDismissalsRepo(db)
    this.sessions = new SessionsRepo(db)
    this.drafts = new DraftsRepo(db)
    this.outbox = new OutboxRepo(db)
    this.pendingWrites = new PendingWritesRepo(db)
  }

  /** Run a function inside a single write transaction (enforces single-writer atomicity). */
  tx<T>(fn: () => T): T {
    return this.db.transaction(fn)()
  }
}
