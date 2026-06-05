import { app, Menu, Tray, nativeImage } from 'electron'
import type { NativeImage } from 'electron'
import type { Repositories } from '../storage/repositories'
import type { Logger } from '../core/logger'

/** Window/compose actions the tray menu delegates to (owned by index.ts). */
export interface TrayActions {
  /** Focus/restore (recreating if needed) the main window. */
  open: () => void
  /** Open a fresh compose surface. */
  compose: () => void
}

/**
 * Tray icon + dock/taskbar unread badge. The tray carries a small menu (Open / Compose / Quit). The
 * unread badge is recomputed from the inbox unread total (across accounts) and pushed to
 * app.setBadgeCount (dock on macOS, taskbar overlay on Windows/Linux where supported). Recompute is
 * driven on demand (changeset/sync) and on a slow timer as a backstop.
 */
export class TrayController {
  private tray: Tray | null = null
  private lastBadge = -1

  constructor(
    private repos: Repositories,
    private actions: TrayActions,
    private log: Logger
  ) {}

  /** Create the tray icon + menu. Safe no-op if a tray already exists or the platform lacks one. */
  init(): void {
    if (this.tray) return
    try {
      this.tray = new Tray(trayIcon())
      this.tray.setToolTip(app.getName())
      const menu = Menu.buildFromTemplate([
        { label: 'Open', click: () => this.actions.open() },
        { label: 'Compose', click: () => this.actions.compose() },
        { type: 'separator' },
        { label: 'Quit', role: 'quit' }
      ])
      this.tray.setContextMenu(menu)
      // Left-click on the tray (Win/Linux) opens the window; macOS shows the menu by default.
      this.tray.on('click', () => this.actions.open())
    } catch (e) {
      this.log.warn('tray init failed', e)
      this.tray = null
    }
  }

  /** Recompute the unread total from the repo and push it to the OS badge if it changed. */
  refreshBadge(): void {
    let total = 0
    try {
      total = this.repos.threads.inboxUnreadTotal()
    } catch (e) {
      this.log.warn('unread badge recompute failed', e)
      return
    }
    if (total === this.lastBadge) return
    this.lastBadge = total
    try {
      const ok = app.setBadgeCount(total)
      // DIAGNOSTIC: also try the macOS-native dock badge path to compare against setBadgeCount.
      if (process.platform === 'darwin' && app.dock) {
        app.dock.setBadge(total > 0 ? String(total) : '')
        this.log.info('dock badge', { total, ok, dockBadge: app.dock.getBadge() })
      } else {
        this.log.info('badge set', { total, ok })
      }
    } catch (e) {
      this.log.warn('setBadgeCount failed', e)
    }
  }

  dispose(): void {
    try {
      this.tray?.destroy()
    } catch {
      // ignore
    }
    this.tray = null
  }
}

/**
 * A tiny built-in tray glyph so we don't depend on a packaged asset. macOS treats it as a template
 * image (auto-tinted for light/dark menu bars); other platforms use it as-is. 16x16 transparent PNG
 * with a filled rounded square — intentionally minimal.
 */
function trayIcon(): NativeImage {
  const img = nativeImage.createFromDataURL(TRAY_PNG_DATA_URL)
  if (process.platform === 'darwin') img.setTemplateImage(true)
  return img
}

// 16x16 PNG (black rounded square on transparent) encoded as a base64 data URL.
const TRAY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAVElEQVR42mNgGAWj' +
  'YBSMglEwCkbBKBgFo2AUjIJRMApGwSgYBaNgFIyCUTAKRsEoGAWjYBSMglEwCkbBKBgFo2AUjIJRMApGwSgY' +
  'BaNgFAAAuhEAAfQ3oUkAAAAASUVORK5CYII='
