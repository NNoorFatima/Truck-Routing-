// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'

import { checkpoint, risk, route } from '../../test/fixtures'
import { checkpointPopup, routePopup } from './popup'

describe('checkpointPopup', () => {
  it('shows mile, ETA, risk and weather', () => {
    const popup = checkpointPopup(checkpoint(50, 37.5, 62.5, 'High'), false)
    expect(popup.textContent).toContain('Mile 50')
    expect(popup.textContent).toContain('Sun, 8:00 AM CST')
    expect(popup.textContent).toContain('High risk')
    expect(popup.textContent).toContain('12 mph (gusts 20)')
    expect(popup.textContent).toContain('Covers miles 38–63')
  })

  it('names the start and the destination', () => {
    expect(checkpointPopup(checkpoint(0, 0, 12.5, 'Low'), false).textContent).toContain('Start')
    expect(checkpointPopup(checkpoint(100, 87.5, 100, 'Low'), true).textContent).toContain('Destination')
  })

  it('lists the reasons for the risk', () => {
    const point = { ...checkpoint(50, 37.5, 62.5, 'Severe'), risk: risk('Severe', ['Wind 38 mph with a load over 40,000 lb']) }
    expect(checkpointPopup(point, false).querySelector('li')?.textContent).toBe('Wind 38 mph with a load over 40,000 lb')
  })

  it('says when there is no forecast', () => {
    const popup = checkpointPopup(checkpoint(50, 37.5, 62.5, null), false)
    expect(popup.textContent).toContain('No forecast for this hour')
    expect(popup.querySelector('dl')).toBeNull()
  })

  it('never treats server text as HTML', () => {
    const point = { ...checkpoint(50, 37.5, 62.5, 'High'), risk: risk('High', ['<img src=x onerror=alert(1)>']) }
    const popup = checkpointPopup(point, false)
    expect(popup.querySelector('img')).toBeNull()
    expect(popup.textContent).toContain('<img src=x onerror=alert(1)>')
  })
})

describe('routePopup', () => {
  it('shows the summary as text, with a dot in the risk colour', () => {
    const popup = routePopup(route(0))
    expect(popup.textContent).toBe('Route 1 · Recommended100 mi · 1 h 36 minWorst risk: High')
    expect(popup.querySelector<HTMLElement>('.route-popup-dot')?.style.background).toBe('rgb(240, 124, 27)')
  })
})
