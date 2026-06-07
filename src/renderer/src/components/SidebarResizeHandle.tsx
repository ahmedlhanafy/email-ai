import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, useStore } from '../store'

/** Drag strip on the right edge of the sidebar; resizes + persists the rail width. */
export function SidebarResizeHandle(): JSX.Element {
  const sidebarWidth = useStore((s) => s.sidebarWidth)
  const setSidebarWidth = useStore((s) => s.setSidebarWidth)

  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const sidebar = e.currentTarget.parentElement
    if (!sidebar) return
    const left = sidebar.getBoundingClientRect().left
    document.body.classList.add('resizing-sidebar')

    const onMove = (ev: MouseEvent): void => {
      setSidebarWidth(ev.clientX - left)
    }
    const onUp = (): void => {
      document.body.classList.remove('resizing-sidebar')
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const step = e.shiftKey ? 64 : 16
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      setSidebarWidth(sidebarWidth - step)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      setSidebarWidth(sidebarWidth + step)
    } else if (e.key === 'Home') {
      e.preventDefault()
      setSidebarWidth(SIDEBAR_MIN_WIDTH)
    } else if (e.key === 'End') {
      e.preventDefault()
      setSidebarWidth(SIDEBAR_MAX_WIDTH)
    }
  }

  return (
    <div
      className="sidebar-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize sidebar"
      aria-valuenow={Math.round(sidebarWidth)}
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      tabIndex={0}
      onMouseDown={onMouseDown}
      onKeyDown={onKeyDown}
    />
  )
}
