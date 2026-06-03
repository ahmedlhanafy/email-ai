import { useStore } from '../store'

/** Drag divider between the inbox list and the details pane; resizes + persists the inbox width. */
export function ResizeHandle(): JSX.Element {
  const setInboxWidth = useStore((s) => s.setInboxWidth)

  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const panes = e.currentTarget.parentElement
    if (!panes) return
    const panesLeft = panes.getBoundingClientRect().left
    document.body.classList.add('resizing')

    const onMove = (ev: MouseEvent): void => {
      setInboxWidth(ev.clientX - panesLeft)
    }
    const onUp = (): void => {
      document.body.classList.remove('resizing')
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }

  return <div className="resize-handle" onMouseDown={onMouseDown} title="Drag to resize" />
}
