import { app, Menu, shell } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import type { EventBus } from '../core/event-bus'

/** Actions the app-specific menu items delegate to (owned by index.ts, which holds the window). */
export interface MenuActions {
  /** New Message (Cmd+N): open a fresh compose surface. */
  newMessage: () => void
  /** Settings (Cmd+,): open the settings panel. */
  openSettings: () => void
  /** Search (Cmd+F): focus the search input. */
  focusSearch: () => void
}

/**
 * Build + install the application menu. Provides:
 *  - the macOS app menu (about/services/hide/quit),
 *  - Edit roles (undo/redo/cut/copy/paste/selectAll) — WITHOUT these, copy/paste in the compose &
 *    search inputs is broken, since the renderer relies on the native menu accelerators,
 *  - Window roles (minimize/zoom/close),
 *  - View (reload/devtools/zoom/fullscreen),
 *  - Help (project link),
 *  - app-specific items (New Message, Settings, Search) wired to `actions`.
 */
export function installApplicationMenu(actions: MenuActions): void {
  const isMac = process.platform === 'darwin'
  const appName = app.getName()

  const template: MenuItemConstructorOptions[] = []

  if (isMac) {
    template.push({
      label: appName,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: 'Settings…',
          accelerator: 'CmdOrCtrl+,',
          click: () => actions.openSettings()
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' }
      ]
    })
  }

  // File menu — holds New Message everywhere; on non-mac it also carries Settings + Quit.
  const fileSubmenu: MenuItemConstructorOptions[] = [
    {
      label: 'New Message',
      accelerator: 'CmdOrCtrl+N',
      click: () => actions.newMessage()
    }
  ]
  if (!isMac) {
    fileSubmenu.push(
      { type: 'separator' },
      {
        label: 'Settings…',
        accelerator: 'CmdOrCtrl+,',
        click: () => actions.openSettings()
      },
      { type: 'separator' },
      { role: 'quit' }
    )
  } else {
    fileSubmenu.push({ type: 'separator' }, { role: 'close' })
  }
  template.push({ label: 'File', submenu: fileSubmenu })

  // Edit menu — the roles here are what make undo/redo/cut/copy/paste/selectAll actually work in the
  // renderer's text inputs (compose body, search box). Plus a custom Search item (Cmd+F).
  template.push({
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      ...(isMac
        ? ([
            { role: 'pasteAndMatchStyle' },
            { role: 'delete' },
            { role: 'selectAll' }
          ] as MenuItemConstructorOptions[])
        : ([
            { role: 'delete' },
            { type: 'separator' },
            { role: 'selectAll' }
          ] as MenuItemConstructorOptions[])),
      { type: 'separator' },
      {
        label: 'Search',
        accelerator: 'CmdOrCtrl+F',
        click: () => actions.focusSearch()
      }
    ]
  })

  // View menu.
  template.push({
    label: 'View',
    submenu: [
      { role: 'reload' },
      { role: 'forceReload' },
      { role: 'toggleDevTools' },
      { type: 'separator' },
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      { type: 'separator' },
      { role: 'togglefullscreen' }
    ]
  })

  // Window menu.
  template.push({
    label: 'Window',
    submenu: isMac
      ? [
          { role: 'minimize' },
          { role: 'zoom' },
          { type: 'separator' },
          { role: 'front' },
          { type: 'separator' },
          { role: 'close' }
        ]
      : [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }]
  })

  // Help menu.
  template.push({
    role: 'help',
    submenu: [
      {
        label: 'Learn More',
        click: () => {
          void shell.openExternal('https://github.com')
        }
      }
    ]
  })

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/** Wire the menu actions to bus events the renderer listens for. */
export function menuActionsFromBus(bus: EventBus): MenuActions {
  return {
    newMessage: () => bus.emit('compose:new', {}),
    openSettings: () => bus.emit('app:openSettings', {}),
    focusSearch: () => bus.emit('app:focusSearch', {})
  }
}
