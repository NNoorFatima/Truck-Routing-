// The box shown when a checkpoint is clicked. Built with text nodes, never HTML strings,
// so nothing from the server can be run as markup.

import type { Checkpoint, Route } from '../../types/trip'
import { formatTime } from '../../utils/format'
import { riskColor } from '../../utils/risk'
import { routeSummary } from './mapData'

function el(tag: string, className: string, text?: string): HTMLElement {
  const node = document.createElement(tag)
  node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

export function checkpointPopup(checkpoint: Checkpoint, isLast: boolean): HTMLElement {
  const root = el('div', 'checkpoint-popup')

  const title = checkpoint.mile === 0 ? 'Start' : isLast ? 'Destination' : `Mile ${Math.round(checkpoint.mile)}`
  const header = el('div', 'popup-header')
  header.append(el('strong', 'popup-title', title), el('span', 'popup-eta', formatTime(checkpoint.eta)))
  root.append(header)

  const { risk, weather } = checkpoint
  const badge = el('div', 'popup-risk', risk ? `${risk.level} risk` : 'No forecast for this hour')
  badge.style.setProperty('--risk-color', riskColor(risk?.level))
  root.append(badge)

  if (weather) {
    const rows: [string, string][] = [
      ['Wind', `${Math.round(weather.wind_mph)} mph (gusts ${Math.round(weather.gust_mph)})`],
      ['Rain', `${weather.rain_in_hr.toFixed(2)} in/hr`],
      ['Snow', `${weather.snow_in_hr.toFixed(2)} in/hr`],
    ]
    const table = el('dl', 'popup-weather')
    for (const [name, value] of rows) table.append(el('dt', '', name), el('dd', '', value))
    root.append(table)
  }

  if (risk && risk.reasons.length > 0) {
    const list = el('ul', 'popup-reasons')
    for (const reason of risk.reasons) list.append(el('li', '', reason))
    root.append(list)
  }

  root.append(el('p', 'popup-note',
    `Covers miles ${Math.round(checkpoint.covers_from_mile)}–${Math.round(checkpoint.covers_to_mile)}`))
  return root
}

export function routePopup(route: Route): HTMLElement {
  const { title, stats, risk, color } = routeSummary(route)
  const root = el('div', 'route-popup')
  const riskLine = el('div', 'route-popup-risk')
  const dot = el('span', 'route-popup-dot')
  dot.style.background = color
  riskLine.append(dot, risk)
  root.append(el('strong', 'popup-title', title), el('div', 'route-popup-stats', stats), riskLine)
  return root
}
