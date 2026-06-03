import { createHash } from 'crypto'
import type { AccountId, ProviderMessageId } from '@shared/domain/ids'
import type { EmailAddress } from '@shared/domain/model'
import type { PendingWritesRepo } from '../storage/repositories'

/**
 * Suppresses the provider "echo" of our own write-backs so a local mutation doesn't bounce back
 * as an external change. The SAME fingerprint() must be used on the write path and the ingest path.
 *
 * Durable: backed by the pending_local_writes table (PendingWritesRepo) so suppression survives a
 * restart. A TTL sweep (sweep()) is run periodically off the scheduler to evict stale fingerprints.
 */
const TTL_MS = 5 * 60_000

/**
 * Fingerprint for a flag write-back (isRead / isStarred). Deterministically recomputable from the
 * echoed provider message at ingest time, so commitBatch can match-and-suppress it.
 */
export function fingerprint(
  accountId: AccountId,
  providerId: ProviderMessageId,
  kind: string,
  value: string
): string {
  return `${accountId}|${providerId}|${kind}|${value}`
}

/**
 * Content fingerprint for an outgoing send. We don't know the provider-native id of our own sent
 * message ahead of time (providers mint the Message-ID / id server-side), so we key on a stable
 * content signature (recipient + subject + body) that the ingest path can recompute from the echoed
 * message. Used to suppress a duplicate *inbound* delivery of our own send (NOT the Sent copy, which
 * we deliberately let through — see commitBatch).
 */
/**
 * Fingerprint for a folder/placement write-back (archive/trash/spam/moveToInbox/move). Recomputable
 * at ingest from the echoed message's normalized `folder` (a well-known folder name), so commitBatch
 * can suppress the echo of our own move. Value is the lowercased well-known folder the message landed in.
 */
export function folderFingerprint(
  accountId: AccountId,
  providerId: ProviderMessageId,
  folder: string
): string {
  return `${accountId}|${providerId}|folder|${folder.trim().toLowerCase()}`
}

export function sendFingerprint(
  accountId: AccountId,
  to: EmailAddress[],
  subject: string,
  bodyText: string
): string {
  const recipients = to
    .map((a) => a.email.trim().toLowerCase())
    .sort()
    .join(',')
  const sig = createHash('sha1')
    .update(`${recipients}\n${subject.trim()}\n${bodyText.trim()}`)
    .digest('hex')
  return `${accountId}|send|${sig}`
}

export class EchoReconciler {
  constructor(private pending: PendingWritesRepo) {}

  recordLocalWrite(fp: string): void {
    this.pending.add(fp)
  }

  /** Returns true if this incoming change matches a recent local write (and consumes it). */
  shouldSuppress(fp: string): boolean {
    if (!this.pending.has(fp)) return false
    this.pending.delete(fp)
    return true
  }

  /** TTL eviction of fingerprints whose echo never arrived (run off the scheduler). */
  sweep(now: number = Date.now()): void {
    this.pending.sweepOlderThan(now - TTL_MS)
  }
}
