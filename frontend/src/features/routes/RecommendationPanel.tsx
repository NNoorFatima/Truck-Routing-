import { Icon } from '../../components/Icon'
import type { PlanResponse } from '../../types/trip'

/** The answer first: which route, why it won, and anything to watch out for. */
export function RecommendationPanel({ plan }: { plan: PlanResponse }) {
  const { best_route_index: best, reasons, warnings } = plan.recommendation

  return (
    <section className="recommendation" aria-labelledby="recommendation-title">
      <p className="eyebrow">Our pick</p>
      <h2 id="recommendation-title">Take route {best + 1}</h2>
      {reasons.length > 0 && (
        <ul className="reasons">
          {reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="warnings" role="alert">
          {warnings.map((warning) => <li key={warning}><Icon name="warning" size={15} />{warning}</li>)}
        </ul>
      )}
    </section>
  )
}
