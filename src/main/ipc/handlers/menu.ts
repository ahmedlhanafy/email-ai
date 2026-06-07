import { Menu, BrowserWindow } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { WELL_KNOWN_FOLDERS } from '@shared/domain/model'
import type { WellKnownFolder } from '@shared/domain/model'
import type { AppContainer } from '../../core/service-container'

const FOLDER_TITLES: Record<WellKnownFolder, string> = {
  inbox: 'Inbox',
  sent: 'Sent',
  drafts: 'Drafts',
  archive: 'Archive',
  trash: 'Trash',
  spam: 'Spam'
}

/** Folders a thread can be moved into (drafts is not a move target) — mirrors the bulk bar's list. */
const MOVE_TARGETS = WELL_KNOWN_FOLDERS.filter((f) => f !== 'drafts')

/**
 * Native context-menu handlers. The renderer asks for a menu (passing the row's state flags so the
 * toggle labels read correctly); we pop a native OS menu at the cursor and resolve with the chosen
 * action key. The renderer maps that key back onto its existing store actions — main never mutates
 * mail here, it only renders the menu chrome. Snooze entries return preset *keys* (not timestamps) so
 * the renderer computes the wake time at selection moment with its own SNOOZE_PRESETS (local time).
 */
export function registerMenuHandlers(c: AppContainer): void {
  c.registry.handle('menu:threadContext', ({ isRead, snoozed, inSpam }) => {
    return new Promise<{ action: string | null }>((resolve) => {
      // popup()'s callback can fire before/after an item's click on some platforms; a single guarded
      // finisher (with a deferred null in the close callback) makes "clicked" always win the race.
      let done = false
      const finish = (action: string | null): void => {
        if (done) return
        done = true
        resolve({ action })
      }
      const pick = (action: string) => (): void => finish(action)

      const snoozeItem: MenuItemConstructorOptions = snoozed
        ? { label: 'Unsnooze', click: pick('unsnooze') }
        : {
            label: 'Snooze',
            submenu: [
              { label: 'Later today', click: pick('snooze:later') },
              { label: 'Tomorrow', click: pick('snooze:tomorrow') },
              { label: 'This weekend', click: pick('snooze:weekend') },
              { label: 'Next week', click: pick('snooze:nextweek') }
            ]
          }

      const template: MenuItemConstructorOptions[] = [
        { label: 'Open', click: pick('open') },
        { type: 'separator' },
        isRead
          ? { label: 'Mark as unread', click: pick('markUnread') }
          : { label: 'Mark as read', click: pick('markRead') },
        snoozeItem,
        { type: 'separator' },
        { label: 'Archive', click: pick('archive') },
        {
          label: 'Move to',
          submenu: MOVE_TARGETS.map((f) => ({
            label: FOLDER_TITLES[f],
            click: pick(`move:${f}`)
          }))
        },
        inSpam
          ? { label: 'Not spam', click: pick('notSpam') }
          : { label: 'Mark as spam', click: pick('spam') },
        { type: 'separator' },
        { label: 'Delete', click: pick('delete') }
      ]

      const menu = Menu.buildFromTemplate(template)
      const win = BrowserWindow.getFocusedWindow() ?? undefined
      menu.popup({ window: win, callback: () => setTimeout(() => finish(null), 0) })
    })
  })
}
