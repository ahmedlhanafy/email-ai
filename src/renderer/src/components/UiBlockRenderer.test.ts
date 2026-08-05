import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { asMessageId, asThreadId } from '@shared/domain/ids'
import type { UiBlock } from '@shared/domain/ui-dsl'
import { UiBlockRenderer } from './UiBlockRenderer'

describe('UiBlockRenderer email_list', () => {
  it('renders compact canonical rows, badges, and a default Open action', () => {
    const block: UiBlock = {
      type: 'email_list',
      title: 'Launch results',
      items: [
        {
          threadId: asThreadId('thread-1'),
          messageId: asMessageId('message-1'),
          from: 'Maya Chen',
          subject: 'Final approval for the launch brief',
          date: Date.now(),
          snippet: 'Could you confirm the copy?',
          badge: 'Needs reply'
        }
      ]
    }
    const html = renderToStaticMarkup(createElement(UiBlockRenderer, { block }))

    expect(html).toContain('ui-email-list')
    expect(html).toContain('Launch results')
    expect(html).toContain('Maya Chen')
    expect(html).toContain('Final approval for the launch brief')
    expect(html).toContain('Needs reply')
    expect(html).toContain('>Open</button>')
  })
})
