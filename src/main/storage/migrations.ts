import type { DB } from './db'
import type { Logger } from '../core/logger'
import { DEFAULT_AI_LABELS } from '@shared/domain/model'

export interface MigrationCtx {
  embeddingDim: number
}

interface Migration {
  version: number
  name: string
  up: (db: DB, ctx: MigrationCtx) => void
}

/**
 * Globally-numbered, ordered migrations. Every module contributes here so there is ONE
 * schema_version (PRAGMA user_version) and one runner.
 */
const migrations: Migration[] = [
  {
    version: 1,
    name: 'core-schema',
    up: (db, ctx) => {
      db.exec(`
        CREATE TABLE accounts (
          id            TEXT PRIMARY KEY,
          kind          TEXT NOT NULL,
          family        TEXT NOT NULL,
          email         TEXT NOT NULL,
          display_name  TEXT NOT NULL,
          aliases       TEXT NOT NULL DEFAULT '[]',
          created_at    INTEGER NOT NULL
        );

        CREATE TABLE threads (
          id                TEXT PRIMARY KEY,
          account_id        TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          provider_thread_id TEXT NOT NULL,
          subject           TEXT NOT NULL DEFAULT '',
          participants      TEXT NOT NULL DEFAULT '[]',
          last_date         INTEGER NOT NULL DEFAULT 0,
          message_count     INTEGER NOT NULL DEFAULT 0,
          unread_count      INTEGER NOT NULL DEFAULT 0,
          snippet           TEXT NOT NULL DEFAULT '',
          UNIQUE(account_id, provider_thread_id)
        );
        CREATE INDEX idx_threads_account_date ON threads(account_id, last_date DESC);

        CREATE TABLE messages (
          id                  TEXT PRIMARY KEY,
          account_id          TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          thread_id           TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
          provider_id         TEXT NOT NULL,
          internet_message_id TEXT,
          from_json           TEXT NOT NULL DEFAULT '{}',
          to_json             TEXT NOT NULL DEFAULT '[]',
          cc_json             TEXT NOT NULL DEFAULT '[]',
          subject             TEXT NOT NULL DEFAULT '',
          snippet             TEXT NOT NULL DEFAULT '',
          body_text           TEXT NOT NULL DEFAULT '',
          body_html           TEXT,
          date                INTEGER NOT NULL DEFAULT 0,
          is_read             INTEGER NOT NULL DEFAULT 0,
          is_starred          INTEGER NOT NULL DEFAULT 0,
          folder              TEXT NOT NULL DEFAULT 'inbox',
          attachments_json    TEXT NOT NULL DEFAULT '[]',
          has_embedding       INTEGER NOT NULL DEFAULT 0,
          UNIQUE(account_id, provider_id)
        );
        CREATE INDEX idx_messages_thread ON messages(thread_id, date);
        CREATE INDEX idx_messages_account_date ON messages(account_id, date DESC);
        CREATE INDEX idx_messages_unembedded ON messages(has_embedding) WHERE has_embedding = 0;

        CREATE TABLE labels (
          id          TEXT PRIMARY KEY,
          account_id  TEXT REFERENCES accounts(id) ON DELETE CASCADE,
          name        TEXT NOT NULL,
          kind        TEXT NOT NULL,
          color       TEXT,
          well_known  TEXT,
          UNIQUE(account_id, name, kind)
        );

        CREATE TABLE message_labels (
          message_id  TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
          label_id    TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
          source      TEXT NOT NULL,
          confidence  REAL,
          PRIMARY KEY (message_id, label_id, source)
        );
        CREATE INDEX idx_message_labels_label ON message_labels(label_id);

        CREATE TABLE sync_state (
          account_id      TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
          cursor          TEXT,
          phase           TEXT NOT NULL DEFAULT 'idle',
          page_token      TEXT,
          last_synced_at  INTEGER,
          mailbox_version INTEGER NOT NULL DEFAULT 0
        );

        CREATE VIRTUAL TABLE messages_fts USING fts5(
          message_id UNINDEXED,
          subject,
          body,
          sender
        );
      `)

      db.exec(`
        CREATE VIRTUAL TABLE message_vec USING vec0(
          message_id TEXT PRIMARY KEY,
          embedding float[${ctx.embeddingDim}]
        );
      `)
    }
  },
  {
    version: 2,
    name: 'reminders-and-nudges',
    up: (db) => {
      db.exec(`
        CREATE TABLE reminders (
          id          TEXT PRIMARY KEY,
          title       TEXT NOT NULL,
          note        TEXT,
          kind        TEXT NOT NULL,
          due_at      INTEGER NOT NULL,
          status      TEXT NOT NULL DEFAULT 'pending',
          message_id  TEXT,
          thread_id   TEXT,
          created_at  INTEGER NOT NULL
        );
        CREATE INDEX idx_reminders_due ON reminders(status, due_at);

        CREATE TABLE nudges (
          id          TEXT PRIMARY KEY,
          kind        TEXT NOT NULL,
          title       TEXT NOT NULL,
          detail      TEXT NOT NULL,
          message_id  TEXT,
          thread_id   TEXT,
          created_at  INTEGER NOT NULL,
          dismissed   INTEGER NOT NULL DEFAULT 0,
          dedupe_key  TEXT UNIQUE
        );
        CREATE INDEX idx_nudges_active ON nudges(dismissed, created_at DESC);
      `)
    }
  },
  {
    version: 3,
    name: 'compose-spine',
    up: (db) => {
      db.exec(`
        ALTER TABLE accounts ADD COLUMN signature TEXT;

        CREATE TABLE drafts (
          id                      TEXT PRIMARY KEY,
          account_id              TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          provider_draft_id       TEXT,
          mode                    TEXT NOT NULL DEFAULT 'new',
          thread_id               TEXT,
          in_reply_to_message_id  TEXT,
          to_json                 TEXT NOT NULL DEFAULT '[]',
          cc_json                 TEXT NOT NULL DEFAULT '[]',
          bcc_json                TEXT NOT NULL DEFAULT '[]',
          subject                 TEXT NOT NULL DEFAULT '',
          body_text               TEXT NOT NULL DEFAULT '',
          body_html               TEXT,
          attachments_json        TEXT NOT NULL DEFAULT '[]',
          updated_at              INTEGER NOT NULL,
          created_at              INTEGER NOT NULL
        );
        CREATE INDEX idx_drafts_account ON drafts(account_id, updated_at DESC);

        CREATE TABLE outbox (
          id              TEXT PRIMARY KEY,
          account_id      TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          draft_id        TEXT,
          payload_json    TEXT NOT NULL,
          status          TEXT NOT NULL DEFAULT 'queued',
          attempts        INTEGER NOT NULL DEFAULT 0,
          last_error      TEXT,
          next_attempt_at INTEGER NOT NULL,
          created_at      INTEGER NOT NULL
        );
        CREATE INDEX idx_outbox_claim ON outbox(status, next_attempt_at);

        CREATE TABLE pending_local_writes (
          fingerprint TEXT PRIMARY KEY,
          created_at  INTEGER NOT NULL
        );
      `)
    }
  },
  {
    version: 4,
    name: 'snooze-and-reminder-fired',
    up: (db) => {
      db.exec(`
        -- Thread snooze: a thread is "snoozed" while snooze_until > now. NULL = not snoozed.
        ALTER TABLE threads ADD COLUMN snooze_until INTEGER;
        -- Partial index over the due sweep: only snoozed rows participate.
        CREATE INDEX idx_threads_snooze_due ON threads(snooze_until) WHERE snooze_until IS NOT NULL;

        -- One-shot reminders record when they fired so they leave the due set and never re-fire.
        ALTER TABLE reminders ADD COLUMN fired_at INTEGER;
      `)

      // The original nudges.dedupe_key carried a table-wide UNIQUE constraint, which made the
      // permanent-dedupe bug structural: a dismissed nudge could never be re-raised because the key
      // was already taken. Rebuild the table without that constraint so dedupe can be scoped to
      // ACTIVE (non-dismissed) rows in the repo. SQLite can't DROP a column constraint in place.
      db.exec(`
        CREATE TABLE nudges_new (
          id          TEXT PRIMARY KEY,
          kind        TEXT NOT NULL,
          title       TEXT NOT NULL,
          detail      TEXT NOT NULL,
          message_id  TEXT,
          thread_id   TEXT,
          created_at  INTEGER NOT NULL,
          dismissed   INTEGER NOT NULL DEFAULT 0,
          dedupe_key  TEXT
        );
        INSERT INTO nudges_new (id, kind, title, detail, message_id, thread_id, created_at, dismissed, dedupe_key)
          SELECT id, kind, title, detail, message_id, thread_id, created_at, dismissed, dedupe_key FROM nudges;
        DROP TABLE nudges;
        ALTER TABLE nudges_new RENAME TO nudges;
        CREATE INDEX idx_nudges_active ON nudges(dismissed, created_at DESC);
        -- Partial index powering the scoped "active dupe exists?" lookup before insert.
        CREATE INDEX idx_nudges_active_dedupe ON nudges(dedupe_key) WHERE dismissed = 0;
      `)
    }
  },
  {
    version: 5,
    name: 'embedding-backend-tagging',
    up: (db) => {
      db.exec(`
        -- Per-message embedding provenance: which backend produced the vector and at what dim.
        -- Mixing hash-fallback and transformers vectors in one vec index at the same dim corrupts
        -- similarity, so we tag every stored vector and gate a re-embed when the active backend changes.
        CREATE TABLE message_vec_meta (
          message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
          backend    TEXT NOT NULL,
          embed_dim  INTEGER NOT NULL
        );

        -- Single-row store for the ACTIVE embedding backend/dim the vec index was built with.
        -- On startup we compare this to the live backend; a mismatch triggers drop+recreate+re-embed.
        CREATE TABLE embed_state (
          id        INTEGER PRIMARY KEY CHECK (id = 1),
          backend   TEXT,
          embed_dim INTEGER
        );
      `)
    }
  },
  {
    version: 6,
    name: 'fts-external-content',
    up: (db) => {
      // Rebuild messages_fts as an EXTERNAL-CONTENT FTS5 table over `messages` so it auto-syncs via
      // triggers (removing the manual-population drift risk) and indexes more columns. The original
      // table carried a `message_id` UNINDEXED column + manual INSERT/DELETE in SearchRepo; the new
      // table is keyed by `messages.rowid` (content_rowid default) and exposes the canonical id back
      // through a generated-style query (we still select messages.id by joining on rowid at search
      // time). Attachment filenames are flattened from attachments_json into one indexed column.
      //
      // Columns indexed: subject, body_text, sender (from), recipients (to+cc), attachments
      // (space-joined filenames). `from`/`to`/`cc` are stored as JSON on `messages`, so the FTS
      // content is derived in the triggers (and in the rebuild) by extracting the address text.
      db.exec(`DROP TABLE IF EXISTS messages_fts;`)

      db.exec(`
        CREATE VIRTUAL TABLE messages_fts USING fts5(
          subject,
          body_text,
          sender,
          recipients,
          attachments,
          content='messages',
          content_rowid='rowid'
        );
      `)

      // Triggers keep the external-content index in lock-step with `messages`. For external-content
      // FTS5 the delete/update path must feed the OLD column values back with the special 'delete'
      // command so the index can remove the prior terms; insert/update-new then re-index. Because the
      // FTS columns are DERIVED (sender/recipients/attachments come from JSON), we cannot rely on the
      // bare `content='messages'` auto-extraction (that would index the raw JSON text). Instead each
      // trigger supplies every column explicitly, including the canonical rowid.
      //
      // SQLite has no JSON-array text aggregation primitive usable inline, so we derive the address /
      // filename text with json_each via correlated subqueries that group_concat the relevant field.
      const senderExpr = (alias: string): string =>
        `(SELECT coalesce(json_extract(${alias}.from_json, '$.name'), '') || ' ' ||
                 coalesce(json_extract(${alias}.from_json, '$.email'), ''))`
      const recipientsExpr = (alias: string): string =>
        `((SELECT coalesce(group_concat(coalesce(json_extract(value, '$.name'), '') || ' ' ||
                                        coalesce(json_extract(value, '$.email'), ''), ' '), '')
            FROM json_each(${alias}.to_json)) || ' ' ||
          (SELECT coalesce(group_concat(coalesce(json_extract(value, '$.name'), '') || ' ' ||
                                        coalesce(json_extract(value, '$.email'), ''), ' '), '')
            FROM json_each(${alias}.cc_json)))`
      const attachmentsExpr = (alias: string): string =>
        `(SELECT coalesce(group_concat(coalesce(json_extract(value, '$.filename'), ''), ' '), '')
            FROM json_each(${alias}.attachments_json))`

      db.exec(`
        CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
          INSERT INTO messages_fts(rowid, subject, body_text, sender, recipients, attachments)
          VALUES (new.rowid, new.subject, new.body_text,
                  ${senderExpr('new')}, ${recipientsExpr('new')}, ${attachmentsExpr('new')});
        END;

        CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, subject, body_text, sender, recipients, attachments)
          VALUES ('delete', old.rowid, old.subject, old.body_text,
                  ${senderExpr('old')}, ${recipientsExpr('old')}, ${attachmentsExpr('old')});
        END;

        CREATE TRIGGER messages_fts_au AFTER UPDATE ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, subject, body_text, sender, recipients, attachments)
          VALUES ('delete', old.rowid, old.subject, old.body_text,
                  ${senderExpr('old')}, ${recipientsExpr('old')}, ${attachmentsExpr('old')});
          INSERT INTO messages_fts(rowid, subject, body_text, sender, recipients, attachments)
          VALUES (new.rowid, new.subject, new.body_text,
                  ${senderExpr('new')}, ${recipientsExpr('new')}, ${attachmentsExpr('new')});
        END;
      `)

      // One-time rebuild: backfill the index from the existing messages corpus.
      db.exec(`
        INSERT INTO messages_fts(rowid, subject, body_text, sender, recipients, attachments)
        SELECT m.rowid, m.subject, m.body_text,
               ${senderExpr('m')}, ${recipientsExpr('m')}, ${attachmentsExpr('m')}
        FROM messages m;
      `)
    }
  },
  {
    version: 7,
    name: 'embed-scheme-version',
    up: (db) => {
      // Add the embedding prefix/cleaning scheme version to the active-state row. The vec geometry now
      // depends on BGE asymmetric prefixes + body-cleaning, so reconcile must rebuild when the scheme
      // bumps (not just on backend/dim change). Default 0 marks pre-scheme indexes so the first run
      // under a non-zero EMBED_SCHEME_VERSION triggers a one-time re-embed.
      db.exec(`ALTER TABLE embed_state ADD COLUMN embed_scheme INTEGER NOT NULL DEFAULT 0;`)
    }
  },
  {
    version: 8,
    name: 'ai-label-descriptions',
    up: (db) => {
      // AI labels become a DYNAMIC, user-editable taxonomy. Each AI category carries a free-text
      // description the LLM uses to classify, a display sort_order, and a builtin flag distinguishing
      // the 7 seeded defaults from user-created labels. The single source of truth stays the `labels`
      // table (kind='category', account_id IS NULL); label_id remains the stable identity so
      // rename/recolor/delete flow through message_labels automatically.
      db.exec(`
        ALTER TABLE labels ADD COLUMN description TEXT;
        ALTER TABLE labels ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE labels ADD COLUMN builtin INTEGER NOT NULL DEFAULT 0;
      `)

      // Convert the existing seeded built-in AI labels (account-global, not well-known, previously
      // seeded as kind='system' or already 'category') into the new dynamic category shape: stamp
      // kind='category', builtin=1, and apply the default description + sort_order + color by name.
      const update = db.prepare(
        `UPDATE labels
           SET kind = 'category', builtin = 1, description = @description,
               sort_order = @sortOrder, color = @color
         WHERE account_id IS NULL AND well_known IS NULL
           AND kind IN ('system', 'category') AND name = @name`
      )
      DEFAULT_AI_LABELS.forEach((d, i) => {
        update.run({ name: d.name, description: d.description, sortOrder: i, color: d.color })
      })
    }
  },
  {
    version: 9,
    name: 'agent-sessions',
    up: (db) => {
      // Persisted Companion agent sessions + their manual groups. A session carries the goal its last
      // run started with and the full streamed transcript (AgentEvent[] as JSON, appended as a run
      // executes) so the Companion tab can list and re-open prior conversations across restarts. A
      // session's group_id points at a manual user-created group; deleting a group leaves its sessions
      // ungrouped (ON DELETE SET NULL) rather than nuking the conversations.
      db.exec(`
        CREATE TABLE agent_session_groups (
          id          TEXT PRIMARY KEY,
          name        TEXT NOT NULL,
          sort_order  INTEGER NOT NULL DEFAULT 0,
          created_at  INTEGER NOT NULL
        );

        CREATE TABLE agent_sessions (
          id          TEXT PRIMARY KEY,
          title       TEXT NOT NULL,
          group_id    TEXT,
          goal        TEXT NOT NULL DEFAULT '',
          created_at  INTEGER NOT NULL,
          updated_at  INTEGER NOT NULL,
          transcript  TEXT NOT NULL DEFAULT '[]',
          FOREIGN KEY(group_id) REFERENCES agent_session_groups(id) ON DELETE SET NULL
        );
        CREATE INDEX idx_agent_sessions_updated ON agent_sessions(updated_at);
      `)
    }
  },
  {
    version: 10,
    name: 'brief-dismissals',
    up: (db) => {
      // Brief item dismissals, keyed by thread and ANCHORED to the brief item's message_id (the
      // thread's last message id at dismiss time). While the anchor matches the thread's current last
      // message the thread stays suppressed; when a newer message arrives the last id changes, the
      // dismissal goes stale, and BriefService resurfaces the thread (mirrors the nudges
      // "new triggering event re-raises" rule).
      db.exec(`
        CREATE TABLE brief_dismissals (
          thread_id    TEXT PRIMARY KEY,
          message_id   TEXT NOT NULL,
          dismissed_at INTEGER NOT NULL
        );
      `)
    }
  },
  {
    version: 11,
    name: 'message-unsubscribe',
    up: (db) => {
      // Parsed List-Unsubscribe metadata (RFC 2369 / 8058) as JSON, NULL when the message advertises no
      // opt-out. Backfills on next sync; existing rows stay NULL until re-upserted. messages_fts is an
      // external-content index keyed by rowid, so adding a non-indexed column needs no FTS rebuild.
      db.exec(`ALTER TABLE messages ADD COLUMN unsubscribe_json TEXT;`)
    }
  },
  {
    version: 12,
    name: 'session-model-history',
    up: (db) => {
      // The model-facing conversation history (ToolChatMessage[] as JSON) for a session, distinct from
      // the display `transcript` (AgentEvent[]). Re-seeded into each follow-up run so the Companion is
      // multi-turn — the agent remembers the prior conversation instead of starting cold every message.
      db.exec(`ALTER TABLE agent_sessions ADD COLUMN history TEXT NOT NULL DEFAULT '[]';`)
    }
  },
  {
    version: 13,
    name: 'demo-persona-accounts',
    up: (db) => {
      // Demo accounts: a mock-* account row tagged with the persona it was seeded from (CEO, CTO, …).
      // NULL for every real account. Distinguishes a user-spun-up demo mailbox (which must persist and
      // sync across restarts even in 'real' provider mode) from a legacy dev mock, so provider-registry
      // keeps demo accounts but still filters out the old hardcoded mocks.
      db.exec(`ALTER TABLE accounts ADD COLUMN demo_persona TEXT;`)
    }
  }
]

export function runMigrations(db: DB, ctx: MigrationCtx, log: Logger): void {
  const current = db.pragma('user_version', { simple: true }) as number
  const pending = migrations.filter((m) => m.version > current).sort((a, b) => a.version - b.version)
  if (pending.length === 0) {
    log.info(`schema up to date (v${current})`)
    return
  }
  for (const m of pending) {
    log.info(`migrating to v${m.version} (${m.name})`)
    const tx = db.transaction(() => {
      m.up(db, ctx)
      db.pragma(`user_version = ${m.version}`)
    })
    tx()
  }
  log.info(`schema now at v${pending[pending.length - 1].version}`)
}
