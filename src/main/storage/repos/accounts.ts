import type { DB } from '../db'
import { asAccountId, type AccountId } from '@shared/domain/ids'
import { familyOf, type Account, type ProviderKind } from '@shared/domain/model'
import { j, p, type AccountRow } from './shared'

export class AccountsRepo {
  constructor(private db: DB) {}

  upsert(a: Account): void {
    this.db
      .prepare(
        `INSERT INTO accounts (id, kind, family, email, display_name, aliases, signature, created_at, demo_persona)
         VALUES (@id, @kind, @family, @email, @displayName, @aliases, @signature, @createdAt, @demoPersona)
         ON CONFLICT(id) DO UPDATE SET
           kind=excluded.kind, family=excluded.family, email=excluded.email,
           display_name=excluded.display_name, aliases=excluded.aliases, signature=excluded.signature,
           demo_persona=excluded.demo_persona`
      )
      .run({
        id: a.id,
        kind: a.kind,
        family: a.family,
        email: a.email,
        displayName: a.displayName,
        aliases: j(a.aliases),
        signature: a.signature,
        createdAt: a.createdAt,
        demoPersona: a.demoPersona
      })
  }

  /** Update just the per-account signature (null clears it). */
  setSignature(id: AccountId, signature: string | null): void {
    this.db.prepare(`UPDATE accounts SET signature = ? WHERE id = ?`).run(signature, id)
  }

  list(): Account[] {
    return this.db
      .prepare(`SELECT * FROM accounts ORDER BY created_at`)
      .all()
      .map((r) => this.map(r as AccountRow))
  }

  get(id: AccountId): Account | null {
    const r = this.db.prepare(`SELECT * FROM accounts WHERE id = ?`).get(id) as AccountRow | undefined
    return r ? this.map(r) : null
  }

  private map(r: AccountRow): Account {
    return {
      id: asAccountId(r.id),
      kind: r.kind as ProviderKind,
      family: familyOf(r.kind as ProviderKind),
      email: r.email,
      displayName: r.display_name,
      aliases: p<string[]>(r.aliases, []),
      signature: r.signature,
      createdAt: r.created_at,
      demoPersona: r.demo_persona ?? null
    }
  }
}
