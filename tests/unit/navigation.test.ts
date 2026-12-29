import { describe, expect, it } from 'vitest'
import {
  NavigationHistory,
  oppositePane,
  placePreview,
} from '../../src/renderer/src/model/navigation'
import { initialPosition } from '../../src/shared/types'

describe('independent navigation', () => {
  it('clones a source position into a new pane without changing the source', () => {
    const panes = [{ id: 'source', position: { ...initialPosition(), page: 8, rotation: 90 } }]
    const next = oppositePane(panes, 'source', 'reference')
    expect(next.targetId).toBe('reference')
    expect(panes).toHaveLength(1)
    expect(next.panes[1].position).toEqual(panes[0].position)
    expect(next.panes[1].position).not.toBe(panes[0].position)
  })
  it('reuses the opposite pane in both directions', () => {
    const panes = [
      { id: 'a', position: initialPosition() },
      { id: 'b', position: initialPosition() },
    ]
    expect(oppositePane(panes, 'a', 'unused').targetId).toBe('b')
    expect(oppositePane(panes, 'b', 'unused').targetId).toBe('a')
  })
  it('keeps back and forward stacks isolated and clears forward after a new jump', () => {
    const a = new NavigationHistory(),
      b = new NavigationHistory()
    const first = initialPosition(),
      second = { ...first, page: 4 },
      third = { ...first, page: 7 }
    a.checkpoint(first)
    expect(a.back(second)).toEqual(first)
    expect(a.forward(first)).toEqual(second)
    a.back(second)
    a.checkpoint(third)
    expect(a.canGoForward).toBe(false)
    expect(b.canGoBack).toBe(false)
  })
  it('tracks link origins through successive jumps, back, and forward', () => {
    const history = new NavigationHistory()
    const passage = { ...initialPosition(), top: 520, left: 35 }
    const reference = { ...passage, page: 4, top: 730 }
    const figure = { ...passage, page: 3, top: 450 }
    history.checkpoint(passage, true)
    expect(history.linkOrigin).toEqual(passage)
    history.checkpoint(reference, true)
    expect(history.linkOrigin).toEqual(reference)
    expect(history.back(figure)).toEqual(reference)
    expect(history.linkOrigin).toEqual(passage)
    expect(history.forward(reference)).toEqual(figure)
    expect(history.linkOrigin).toEqual(reference)
    history.checkpoint(figure)
    expect(history.linkOrigin).toBeUndefined()
  })
})

describe('link preview placement', () => {
  it('keeps a preview inside the viewport near all edges', () => {
    const bounds = placePreview(
      { left: 790, right: 810, top: 570, bottom: 590 },
      { width: 820, height: 610 },
    )
    expect(bounds.left).toBeGreaterThanOrEqual(12)
    expect(bounds.top).toBeGreaterThanOrEqual(12)
    expect(bounds.left + bounds.width).toBeLessThanOrEqual(808)
    expect(bounds.top + bounds.height).toBeLessThanOrEqual(598)
  })
  it('shrinks the preview to keep the whole link clear in a short viewport', () => {
    const anchor = { left: 110, right: 300, top: 167, bottom: 202 }
    const bounds = placePreview(anchor, { width: 430, height: 360 }, { x: 210, y: 175 })
    expect(bounds.top + bounds.height).toBeLessThanOrEqual(anchor.top - 10)
    expect(bounds.height).toBeGreaterThan(120)
  })
  it('keeps the pointer clear when the link spans the viewport', () => {
    const pointer = { x: 210, y: 130 }
    const bounds = placePreview(
      { left: 0, right: 430, top: 0, bottom: 360 },
      { width: 430, height: 360 },
      pointer,
    )
    expect(bounds.top).toBeGreaterThanOrEqual(pointer.y + 10)
    expect(bounds.height).toBeGreaterThan(120)
  })
})
