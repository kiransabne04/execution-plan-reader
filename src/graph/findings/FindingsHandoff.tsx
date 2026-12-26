import { useEffect, useState } from "react"
import type { Engine } from "../../parsers/normalize"
import { dismissCallout, isCalloutDismissed, onCalloutDismissed } from "../detailPanel/calloutDismissal"
import { getFunnelCallout, getSummaryHandoffText } from "../detailPanel/funnelCallouts"

export function FindingsHandoff({
  engine,
  hasFindings,
  ruleIds = [],
  hasBufferReads = false,
}: {
  engine: Engine
  hasFindings: boolean
  /** Story 36.6: every finding's rule id in the plan, so a PostgreSQL plan
   * with a snapshot-review-relevant finding gets that hand-off. */
  ruleIds?: readonly string[]
  hasBufferReads?: boolean
}) {
  const callout = getFunnelCallout(engine, ruleIds, hasBufferReads)
  const isSnapshotReview = callout.url !== getFunnelCallout(engine).url
  const [dismissed, setDismissed] = useState(() => isCalloutDismissed(callout.product))
  useEffect(() => onCalloutDismissed(callout.product, () => setDismissed(true)), [callout.product])

  if (dismissed) return null

  return (
    <div className={`findings-handoff findings-handoff--${engine}`} data-testid="findings-handoff">
      <p>{isSnapshotReview ? callout.text : getSummaryHandoffText(engine, hasFindings)}</p>
      <a href={callout.url} target="_blank" rel="noopener noreferrer">
        {callout.cta}
      </a>
      <button
        type="button"
        aria-label="Dismiss this suggestion"
        onClick={() => {
          dismissCallout(callout.product)
          setDismissed(true)
        }}
      >
        ×
      </button>
    </div>
  )
}
