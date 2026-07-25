import { describe, expect, it } from 'vitest'
import type { ThreadId } from '@shared/domain/ids'
import type { AgentStepVM } from '../agentVm'
import { groupTimeline } from './CompanionPane'

const tool = (
  id: string,
  name: Extract<AgentStepVM, { kind: 'tool' }>['tool'],
  label: string
): Extract<AgentStepVM, { kind: 'tool' }> => ({
  kind: 'tool',
  id,
  callId: id,
  tool: name,
  label,
  status: 'done'
})

const card = (id: string): Extract<AgentStepVM, { kind: 'ui' }> => ({
  kind: 'ui',
  id,
  block: {
    type: 'email_card',
    threadId: id as ThreadId,
    subject: `Subject ${id}`,
    from: 'Sender',
    date: 1
  }
})

describe('groupTimeline', () => {
  it('groups mixed tool work together and adjacent email cards into a grid', () => {
    const items = groupTimeline([
      tool('search', 'search_mail', 'Searching mail for a long query'),
      tool('read-1', 'read_thread', 'Reading thread one'),
      tool('read-2', 'read_thread', 'Reading thread two'),
      tool('present', 'present', 'Presenting results'),
      card('card-1'),
      card('card-2'),
      { kind: 'narration', id: 'note', text: 'Done' }
    ])

    expect(items.map((item) => item.kind)).toEqual(['activity', 'cardgrid', 'single'])
    expect(items[0]).toMatchObject({
      kind: 'activity',
      runs: [
        { tool: 'search_mail', members: [{ id: 'search' }] },
        { tool: 'read_thread', members: [{ id: 'read-1' }, { id: 'read-2' }] }
      ]
    })
    expect(items[1]).toMatchObject({
      kind: 'cardgrid',
      steps: [{ id: 'card-1' }, { id: 'card-2' }]
    })
  })
})
