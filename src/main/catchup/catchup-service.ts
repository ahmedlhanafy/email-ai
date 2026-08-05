import type { AccountId } from '@shared/domain/ids'
import type { Digest, DigestGroup } from '@shared/domain/digest'
import type { InboxSnapshotService } from '../brief/inbox-snapshot-service'

const GROUP_ORDER = ['Action needed', 'Awaiting reply', 'Meeting', 'Receipt', 'Newsletter', 'Social', 'FYI']

/**
 * The "what changed" projection of the shared inbox snapshot. Catch-up no longer retrieves or asks a
 * second model to understand the same mailbox data as Brief; it only filters the locally-grounded
 * snapshot to a rolling window and groups those real thread anchors by intent.
 */
export class CatchMeUpService {
  constructor(private snapshots: InboxSnapshotService) {}

  async getDigest(opts: { accountIds?: AccountId[]; sinceHours?: number }): Promise<Digest> {
    const snapshot = this.snapshots.getSnapshot({
      accountIds: opts.accountIds,
      windowHours: opts.sinceHours ?? 24
    })
    const byLabel = new Map<string, typeof snapshot.recentItems>()

    for (const item of snapshot.recentItems) {
      const key = item.label ?? 'FYI'
      const group = byLabel.get(key) ?? []
      group.push(item)
      byLabel.set(key, group)
    }

    const groups: DigestGroup[] = [...byLabel.entries()]
      .sort((a, b) => orderOf(a[0]) - orderOf(b[0]))
      .map(([key, items]) => ({
        key,
        title: key,
        summary: `${items.length} thread${items.length === 1 ? '' : 's'}`,
        items: items.sort((a, b) => b.date - a.date)
      }))

    const { pulse } = snapshot
    return {
      generatedAt: snapshot.generatedAt,
      windowHours: pulse.windowHours,
      summary: `${pulse.newThreads} changed in the last ${pulse.windowHours}h — ${pulse.needsAttention} may need attention.`,
      newCount: pulse.newThreads,
      actionCount: pulse.needsAttention,
      groups,
      usedLLM: false
    }
  }
}

function orderOf(key: string): number {
  const index = GROUP_ORDER.indexOf(key)
  return index === -1 ? 99 : index
}
