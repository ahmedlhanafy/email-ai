import { ulid } from 'ulid'
import type { DB } from '../db'
import type { AgentEvent } from '@shared/domain/agent'
import type { AgentSession, SessionGroup, SessionSummary } from '@shared/domain/sessions'
import { j, p, type SessionRow, type SessionGroupRow } from './shared'

/**
 * Persisted Companion agent sessions + their manual groups. Each session stores the goal its last run
 * started with and the full streamed transcript (AgentEvent[] as JSON), appended event-by-event as a
 * run executes, so the Companion tab can list and re-open prior conversations across restarts. List
 * reads drop the transcript (SessionSummary) to keep the sidebar cheap; getSession hydrates it.
 */
export class SessionsRepo {
  constructor(private db: DB) {}

  /** Sidebar listing: every session newest-activity first, WITHOUT the heavy transcript column. */
  listSessions(): SessionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, title, group_id, goal, created_at, updated_at FROM agent_sessions ORDER BY updated_at DESC`
      )
      .all() as Array<Omit<SessionRow, 'transcript'>>
    return rows.map((r) => this.mapSummary(r))
  }

  /** Manual groups in display order (explicit sort_order, then creation order as a tiebreak). */
  listGroups(): SessionGroup[] {
    const rows = this.db
      .prepare(`SELECT * FROM agent_session_groups ORDER BY sort_order, created_at`)
      .all() as SessionGroupRow[]
    return rows.map((r) => this.mapGroup(r))
  }

  /** Full session including its parsed transcript (AgentEvent[]), or null if unknown. */
  getSession(id: string): AgentSession | null {
    const r = this.db.prepare(`SELECT * FROM agent_sessions WHERE id = ?`).get(id) as
      | SessionRow
      | undefined
    if (!r) return null
    return { ...this.mapSummary(r), transcript: p<AgentEvent[]>(r.transcript, []) }
  }

  create(input: { title: string; goal?: string; groupId?: string | null }): AgentSession {
    const now = Date.now()
    const s: AgentSession = {
      id: ulid(),
      title: input.title,
      groupId: input.groupId ?? null,
      goal: input.goal ?? '',
      createdAt: now,
      updatedAt: now,
      transcript: []
    }
    this.db
      .prepare(
        `INSERT INTO agent_sessions (id, title, group_id, goal, created_at, updated_at, transcript)
         VALUES (@id, @title, @groupId, @goal, @createdAt, @updatedAt, '[]')`
      )
      .run({
        id: s.id,
        title: s.title,
        groupId: s.groupId,
        goal: s.goal,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt
      })
    return s
  }

  renameSession(id: string, title: string): void {
    this.db
      .prepare(`UPDATE agent_sessions SET title = ?, updated_at = ? WHERE id = ?`)
      .run(title, Date.now(), id)
  }

  deleteSession(id: string): void {
    this.db.prepare(`DELETE FROM agent_sessions WHERE id = ?`).run(id)
  }

  /** Move a session into a manual group (null = ungrouped). */
  moveSession(id: string, groupId: string | null): void {
    this.db
      .prepare(`UPDATE agent_sessions SET group_id = ?, updated_at = ? WHERE id = ?`)
      .run(groupId, Date.now(), id)
  }

  /**
   * Append one streamed AgentEvent to a session's transcript and bump updated_at. Read-modify-write
   * under the caller's single-writer tx: parse the stored JSON array, push, write back. A simple,
   * correct approach (the transcript stays small and writes are serialized).
   */
  appendEvent(id: string, event: AgentEvent): void {
    const r = this.db.prepare(`SELECT transcript FROM agent_sessions WHERE id = ?`).get(id) as
      | { transcript: string }
      | undefined
    if (!r) return
    const transcript = p<AgentEvent[]>(r.transcript, [])
    transcript.push(event)
    this.db
      .prepare(`UPDATE agent_sessions SET transcript = ?, updated_at = ? WHERE id = ?`)
      .run(j(transcript), Date.now(), id)
  }

  /**
   * The session's model-facing conversation history (ToolChatMessage[] as JSON, system message excluded).
   * Returned untyped (the agent layer owns the ToolChatMessage shape); [] for an unknown/empty session.
   */
  getHistory(id: string): unknown[] {
    const r = this.db.prepare(`SELECT history FROM agent_sessions WHERE id = ?`).get(id) as
      | { history: string }
      | undefined
    if (!r) return []
    return p<unknown[]>(r.history, [])
  }

  /** Replace the session's model-facing history (written after each run; trimming is the caller's job). */
  setHistory(id: string, messages: unknown[]): void {
    this.db.prepare(`UPDATE agent_sessions SET history = ? WHERE id = ?`).run(j(messages), id)
  }

  /** Record the goal + title a run started this session with (the run loop stamps this on kickoff). */
  setGoalAndTitle(id: string, goal: string, title: string): void {
    this.db
      .prepare(`UPDATE agent_sessions SET goal = ?, title = ?, updated_at = ? WHERE id = ?`)
      .run(goal, title, Date.now(), id)
  }

  /** Create a manual group at the end of the list (sort_order = max+1). */
  createGroup(name: string): SessionGroup {
    const max = this.db
      .prepare(`SELECT COALESCE(MAX(sort_order), -1) AS m FROM agent_session_groups`)
      .get() as { m: number }
    const g: SessionGroup = {
      id: ulid(),
      name,
      sortOrder: max.m + 1,
      createdAt: Date.now()
    }
    this.db
      .prepare(
        `INSERT INTO agent_session_groups (id, name, sort_order, created_at)
         VALUES (@id, @name, @sortOrder, @createdAt)`
      )
      .run(g)
    return g
  }

  renameGroup(id: string, name: string): void {
    this.db.prepare(`UPDATE agent_session_groups SET name = ? WHERE id = ?`).run(name, id)
  }

  /** Delete a manual group. Its sessions fall back to ungrouped via the ON DELETE SET NULL FK. */
  deleteGroup(id: string): void {
    this.db.prepare(`DELETE FROM agent_session_groups WHERE id = ?`).run(id)
  }

  private mapSummary(r: Omit<SessionRow, 'transcript'>): SessionSummary {
    return {
      id: r.id,
      title: r.title,
      groupId: r.group_id,
      goal: r.goal,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  }

  private mapGroup(r: SessionGroupRow): SessionGroup {
    return { id: r.id, name: r.name, sortOrder: r.sort_order, createdAt: r.created_at }
  }
}
