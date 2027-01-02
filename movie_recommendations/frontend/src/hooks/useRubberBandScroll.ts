import { useEffect, type RefObject } from 'react'

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false
  const ua = navigator.userAgent || ''
  const isIos = /iPad|iPhone|iPod/.test(ua)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|Chrome/.test(ua)
  return isIos && isSafari
}

function isEditableOrInnerScroller(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest('input, textarea, select, [contenteditable="true"]')) return true
  if (target.closest('.movie-dialog, .bottom-sheet, .movie-rail, .capsule-nav, .mobile-bottom-nav, .cast-rail')) return true
  return false
}

export function useRubberBandScroll(wrapperRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const node = wrapperRef.current
    if (!node) return
    if (isIosSafari()) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let offset = 0
    let velocity = 0
    let rafId = 0
    let releaseTimer = 0
    let touchStartY = 0
    let touching = false
    const maxStretch = 60

    const applyTransform = (value: number) => {
      if (!node) return
      node.style.transform = Math.abs(value) < 0.2 ? '' : `translate3d(0, ${value.toFixed(2)}px, 0)`
    }

    const startSpringBack = () => {
      window.cancelAnimationFrame(rafId)
      const step = () => {
        const stiffness = 0.16
        const damping = 0.72
        const force = -offset * stiffness
        velocity = (velocity + force) * damping
        offset += velocity
        if (Math.abs(offset) < 0.25 && Math.abs(velocity) < 0.25) {
          offset = 0
          velocity = 0
          applyTransform(0)
          return
        }
        applyTransform(offset)
        rafId = window.requestAnimationFrame(step)
      }
      rafId = window.requestAnimationFrame(step)
    }

    const atTop = () => window.scrollY <= 0
    const atBottom = () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1

    const resist = (current: number, delta: number) => {
      const next = current + delta
      const ratio = Math.min(1, Math.abs(next) / maxStretch)
      const damped = current + delta * (1 - ratio * 0.72)
      return Math.max(-maxStretch, Math.min(maxStretch, damped))
    }

    const onWheel = (event: WheelEvent) => {
      if (isEditableOrInnerScroller(event.target)) return
      if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
      const pullingTop = atTop() && event.deltaY < 0
      const pullingBottom = atBottom() && event.deltaY > 0
      if (!pullingTop && !pullingBottom) return

      window.cancelAnimationFrame(rafId)
      window.clearTimeout(releaseTimer)
      offset = resist(offset, -event.deltaY * 0.28)
      applyTransform(offset)
      releaseTimer = window.setTimeout(startSpringBack, 90)
    }

    const onTouchStart = (event: TouchEvent) => {
      if (isEditableOrInnerScroller(event.target)) return
      touching = true
      touchStartY = event.touches[0]?.clientY ?? 0
      window.cancelAnimationFrame(rafId)
    }

    const onTouchMove = (event: TouchEvent) => {
      if (!touching || isEditableOrInnerScroller(event.target)) return
      const currentY = event.touches[0]?.clientY ?? touchStartY
      const dy = currentY - touchStartY
      touchStartY = currentY
      if ((atTop() && dy > 0) || (atBottom() && dy < 0)) {
        offset = resist(offset, dy * 0.45)
        applyTransform(offset)
      }
    }

    const onTouchEnd = () => {
      if (!touching) return
      touching = false
      if (offset !== 0) startSpringBack()
    }

    window.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchmove', onTouchMove, { passive: true })
    window.addEventListener('touchend', onTouchEnd, { passive: true })

    return () => {
      window.cancelAnimationFrame(rafId)
      window.clearTimeout(releaseTimer)
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('touchend', onTouchEnd)
      node.style.transform = ''
    }
  }, [wrapperRef])
}
