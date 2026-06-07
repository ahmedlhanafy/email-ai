import { useEffect, useRef } from 'react'

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]'
].join(',')

function collectFocusable(root: HTMLElement): HTMLElement[] {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))
  return nodes.filter((el) => el.offsetParent !== null || el === document.activeElement)
}

/** Either a ref to the element to focus first, or a callback that resolves it at focus time. */
type InitialFocus =
  | React.RefObject<HTMLElement>
  | React.RefObject<HTMLElement | null>
  | (() => HTMLElement | null | undefined)

/**
 * Trap Tab/Shift+Tab inside a container while it's mounted/active, and restore focus to whatever was
 * focused before the trap turned on.
 *
 * `initialFocus` chooses the first focused element. Pass a ref (resolved at focus time) or a callback
 * that returns the element (re-evaluated each focus pass — useful when the target depends on state).
 * If omitted, falls back to the first focusable descendant of the container.
 */
export function useFocusTrap<T extends HTMLElement>(
  active: boolean,
  initialFocus?: InitialFocus
): React.RefObject<T> {
  const ref = useRef<T>(null)
  const restoreRef = useRef<HTMLElement | null>(null)
  // Keep the latest callback/ref in a mutable holder so the effect doesn't need it as a dep — that
  // would cause focus to re-run every render when the consumer passes an inline callback.
  const initialFocusRef = useRef<InitialFocus | undefined>(initialFocus)
  initialFocusRef.current = initialFocus

  useEffect(() => {
    if (!active) return
    const container = ref.current
    if (!container) return

    restoreRef.current = (document.activeElement as HTMLElement | null) ?? null

    const resolveInitial = (): HTMLElement | null => {
      const init = initialFocusRef.current
      if (!init) return null
      if (typeof init === 'function') return init() ?? null
      return init.current ?? null
    }

    const focusFirst = (): void => {
      const explicit = resolveInitial()
      if (explicit) {
        explicit.focus()
        // For inputs, also place the caret at the end so the user can type immediately without
        // selecting all the prefilled text. (No-op for non-text elements.)
        if (
          explicit instanceof HTMLInputElement ||
          explicit instanceof HTMLTextAreaElement
        ) {
          const len = explicit.value.length
          try {
            explicit.setSelectionRange(len, len)
          } catch {
            // Some input types (email, number) don't support selection — ignore.
          }
        }
        return
      }
      const focusable = collectFocusable(container)
      if (focusable.length > 0) focusable[0].focus()
      else {
        container.setAttribute('tabindex', '-1')
        container.focus()
      }
    }

    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Tab') return
      const focusable = collectFocusable(container)
      if (focusable.length === 0) {
        e.preventDefault()
        container.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement as HTMLElement | null
      if (e.shiftKey) {
        if (active === first || !container.contains(active)) {
          e.preventDefault()
          last.focus()
        }
      } else {
        if (active === last || !container.contains(active)) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    // Use rAF so the trap target is laid out (and the dialog's commit has settled) before we focus.
    // `setTimeout(0)` would also work but rAF survives StrictMode's mount→cleanup→remount cycle more
    // cleanly: even if the first rAF's cleanup cancels it, the remount schedules a fresh one.
    const raf = window.requestAnimationFrame(focusFirst)
    container.addEventListener('keydown', onKey)
    return () => {
      window.cancelAnimationFrame(raf)
      container.removeEventListener('keydown', onKey)
      const restore = restoreRef.current
      if (restore && document.contains(restore)) restore.focus()
      restoreRef.current = null
    }
  }, [active])

  return ref
}
