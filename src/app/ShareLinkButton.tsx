import { useState } from "react"
import { Link } from "@phosphor-icons/react"
import { encodeShareLink } from "./shareLink"

export interface ShareLinkButtonProps {
  /** The exact raw text currently analyzed — re-encoded fresh on each click
   * so the link always matches what's on screen, not a stale snapshot. */
  rawText: string
}

type Status = "idle" | "confirming" | "copied" | "copy_failed" | "too_large"

/**
 * Story 11.2 — the client-side-only shareable link. Encodes `rawText` into
 * a URL fragment (never a query parameter — see shareLink.ts) and copies it
 * to the clipboard. Never fails silently: a plan too large for a reliable
 * link-only share, or a clipboard write that's blocked (permissions,
 * insecure context), both surface an explicit message rather than doing
 * nothing.
 */
export function ShareLinkButton({ rawText }: ShareLinkButtonProps) {
  const [status, setStatus] = useState<Status>("idle")
  const [builtUrl, setBuiltUrl] = useState<string | null>(null)
  // Episode 36, Story 36.4 — the link carries the whole plan, so the first
  // click explains that and asks. A confirmation covers exactly the plan
  // text it was given for: any other plan (a new paste, an edit, a sample)
  // asks again. Held in component state only — never written to storage —
  // and it holds nothing the component doesn't already hold in `rawText`.
  const [acknowledgedFor, setAcknowledgedFor] = useState<string | null>(null)
  const acknowledged = acknowledgedFor === rawText

  // A different plan resets any open confirmation or "copied" message, so a
  // confirmation shown for one plan can never be accepted for the next.
  const [statusFor, setStatusFor] = useState(rawText)
  if (statusFor !== rawText) {
    setStatusFor(rawText)
    setStatus("idle")
    setBuiltUrl(null)
  }

  const handleClick = () => {
    // A plan too large to share needs no privacy warning — say so first.
    if (!encodeShareLink(rawText).ok) {
      setStatus("too_large")
      setBuiltUrl(null)
      return
    }
    if (!acknowledged) {
      setStatus("confirming")
      setBuiltUrl(null)
      return
    }
    void copyLink()
  }

  const handleConfirm = () => {
    setAcknowledgedFor(rawText)
    void copyLink()
  }

  const copyLink = async () => {
    const result = encodeShareLink(rawText)
    if (!result.ok) {
      setStatus("too_large")
      setBuiltUrl(null)
      return
    }
    setBuiltUrl(result.url)
    try {
      await navigator.clipboard.writeText(result.url)
      setStatus("copied")
    } catch {
      setStatus("copy_failed")
    }
  }

  return (
    <div className="share-link">
      {/* Design review (header PNG reference): icon-only at every width —
          the mockup's own source never gives this button a text label.
          `aria-label` carries the real accessible name. */}
      <button type="button" className="share-link__button" onClick={handleClick} aria-label="Copy shareable link">
        <Link className="share-link__button-icon" weight="regular" aria-hidden="true" />
      </button>

      {status === "confirming" && (
        <div className="share-link__confirm" role="alertdialog" aria-labelledby="share-link-confirm-title" data-testid="share-link-confirm">
          <p className="share-link__confirm-title" id="share-link-confirm-title">
            This link contains your whole plan
          </p>
          <p className="share-link__confirm-body">
            The plan text is compressed into the link itself, so anyone who gets it can read everything in it: query
            text, table, column and index names, and any literal values in filters. Chat apps, email and browser
            history keep links. Only share plans you would be comfortable pasting into that conversation directly.
          </p>
          <div className="share-link__confirm-actions">
            <button type="button" className="share-link__confirm-button" data-testid="share-link-confirm-copy" onClick={handleConfirm}>
              Copy link anyway
            </button>
            <button
              type="button"
              className="share-link__confirm-button share-link__confirm-button--secondary"
              data-testid="share-link-confirm-cancel"
              onClick={() => setStatus("idle")}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {status === "copied" && (
        <p className="share-link__message" role="status" data-testid="share-link-copied">
          Link copied to clipboard — nothing was sent to any server to create it.
        </p>
      )}

      {status === "copy_failed" && builtUrl && (
        <p className="share-link__message" data-testid="share-link-manual">
          Couldn't copy automatically — copy this link manually:
          <input
            type="text"
            className="share-link__url-input"
            readOnly
            value={builtUrl}
            data-testid="share-link-url-input"
            onFocus={(event) => event.currentTarget.select()}
          />
        </p>
      )}

      {status === "too_large" && (
        <p className="share-link__message share-link__message--warning" role="alert" data-testid="share-link-too-large">
          This plan is too large for a link-only share.
        </p>
      )}
    </div>
  )
}
