import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Lightweight fixed-row windowing for large lists. Renders only the rows that intersect the
 * scroll viewport (plus an overscan margin) so 10k+ rows scroll smoothly without react-window.
 *
 * Usage: spread `containerProps` onto the scroll container, render a spacer of `totalHeight`, then
 * map `range` (start..end) onto absolutely-positioned rows offset by `i * rowHeight`. Call
 * `scrollToIndex` to bring a row into view (keyboard j/k).
 *
 * Assumes uniform `rowHeight`. `count` is the total number of rows.
 */
export interface VirtualRange {
  /** index of the first rendered row (inclusive) */
  start: number
  /** index past the last rendered row (exclusive) */
  end: number
}

export interface UseVirtualList {
  /** ref to attach to the scroll container */
  containerRef: React.RefObject<HTMLDivElement>
  /** total pixel height of all rows (spacer height) */
  totalHeight: number
  /** the visible window [start, end) */
  range: VirtualRange
  /** pixel offset (translateY) for the first rendered row */
  offsetTop: number
  /** scroll a given row index into view (used by j/k keyboard nav) */
  scrollToIndex: (index: number, align?: 'auto' | 'start' | 'end') => void
}

export function useVirtualList(
  count: number,
  rowHeight: number,
  overscan = 6
): UseVirtualList {
  const containerRef = useRef<HTMLDivElement>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState(0)

  // Measure viewport height + track scroll. ResizeObserver keeps the window correct on resize.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onScroll = (): void => setScrollTop(el.scrollTop)
    el.addEventListener('scroll', onScroll, { passive: true })
    setViewport(el.clientHeight)
    setScrollTop(el.scrollTop)
    const ro = new ResizeObserver(() => setViewport(el.clientHeight))
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', onScroll)
      ro.disconnect()
    }
  }, [])

  const totalHeight = count * rowHeight
  const visibleCount = viewport > 0 ? Math.ceil(viewport / rowHeight) : 0
  const startRaw = Math.floor(scrollTop / rowHeight)
  const start = Math.max(0, startRaw - overscan)
  const end = Math.min(count, startRaw + visibleCount + overscan)
  const offsetTop = start * rowHeight

  const scrollToIndex = useCallback(
    (index: number, align: 'auto' | 'start' | 'end' = 'auto'): void => {
      const el = containerRef.current
      if (!el) return
      const rowTop = index * rowHeight
      const rowBottom = rowTop + rowHeight
      const viewTop = el.scrollTop
      const viewBottom = viewTop + el.clientHeight
      if (align === 'start') {
        el.scrollTop = rowTop
      } else if (align === 'end') {
        el.scrollTop = rowBottom - el.clientHeight
      } else if (rowTop < viewTop) {
        el.scrollTop = rowTop
      } else if (rowBottom > viewBottom) {
        el.scrollTop = rowBottom - el.clientHeight
      }
    },
    [rowHeight]
  )

  return {
    containerRef,
    totalHeight,
    range: { start, end },
    offsetTop,
    scrollToIndex
  }
}
