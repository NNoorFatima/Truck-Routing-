import type { TripRequest } from '../../types/trip'
import { formatTime } from '../../utils/format'

/** The planned trip folded into one line, so the results get the space. */
export function TripSummary({ trip, onEdit }: { trip: TripRequest; onEdit: () => void }) {
  return (
    <section className="trip-summary" aria-label="Planned trip">
      <ol className="trip-places">
        <li><span className="place-dot" aria-hidden="true" />{trip.origin.label}</li>
        <li><span className="place-dot end" aria-hidden="true" />{trip.destination.label}</li>
      </ol>
      <p className="trip-meta">
        Leaves {formatTime(trip.departure)} · {trip.load_lb.toLocaleString('en-US')} lb · checks every {trip.interval_miles} mi
      </p>
      <button type="button" className="secondary-button" onClick={onEdit}>Edit trip</button>
    </section>
  )
}
