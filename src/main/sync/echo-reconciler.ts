import type { AccountId, ProviderMessageId } from '@shared/domain/ids'

/**
 * Suppresses the provider "echo" of our own write-backs so a local mutation doesn't bounce back
 * as an external change. The SAME fingerprint() must be used on the write path and the ingest path.
 * v1: in-memory with TTL (durable pending_local_writes table is a Phase 7 hardening).
 */
const TTL_MS = 60_000

export function fingerprint(
  accountId: AccountId,
  providerId: ProviderMessageId,
  kind: string,
  value: string
): string {
  return `${accountId}|${providerId}|${kind}|${value}`
}

export class EchoReconciler {
  private pending = new Map<string, number>()

  recordLocalWrite(fp: string): void {
    this.pending.set(fp, Date.now() + TTL_MS)
  }

  /** Returns true if this incoming change matches a recent local write (and consumes it). */
  shouldSuppress(fp: string): boolean {
    const exp = this.pending.get(fp)
    if (exp === undefined) return false
    this.pending.delete(fp)
    return exp > Date.now()
  }

  sweep(): void {
    const now = Date.now()
    for (const [k, exp] of this.pending) if (exp <= now) this.pending.delete(k)
  }
}
