import type { ThemePreference } from '@shared/domain/settings'

/**
 * Theme application for the renderer. The persisted preference lives in AppConfig (settings:get/set,
 * field `theme`). This module is the single place that maps that preference onto the document:
 *   - 'light' / 'dark' force `<html data-theme>` to that palette.
 *   - 'system' follows the OS via `matchMedia('(prefers-color-scheme: dark)')` and live-updates when
 *     the OS appearance changes (the matchMedia listener stays attached while 'system' is active).
 *
 * styles.css defines the light palette on `:root` and a dark override on `:root[data-theme="dark"]`,
 * so applying 'dark' (or system-dark) is just setting that attribute; 'light' removes it.
 */
const DARK_QUERY = '(prefers-color-scheme: dark)'

let mql: MediaQueryList | null = null
let mqlListener: ((e: MediaQueryListEvent) => void) | null = null

function setDocTheme(dark: boolean): void {
  const root = document.documentElement
  if (dark) root.setAttribute('data-theme', 'dark')
  else root.removeAttribute('data-theme')
}

function detachSystemListener(): void {
  if (mql && mqlListener) mql.removeEventListener('change', mqlListener)
  mql = null
  mqlListener = null
}

/**
 * Apply a theme preference to the document. Idempotent and safe to call repeatedly (e.g. on every
 * settings:set). For 'system' it (re)attaches a media-query listener so later OS changes propagate;
 * for 'light'/'dark' it detaches any prior system listener and pins the palette.
 */
export function applyTheme(pref: ThemePreference): void {
  detachSystemListener()
  if (pref === 'system') {
    mql = window.matchMedia(DARK_QUERY)
    setDocTheme(mql.matches)
    mqlListener = (e: MediaQueryListEvent): void => setDocTheme(e.matches)
    mql.addEventListener('change', mqlListener)
    return
  }
  setDocTheme(pref === 'dark')
}
