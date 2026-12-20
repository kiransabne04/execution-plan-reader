// Episode 36, Story 36.4 — consent to put a plan in a link covers that plan
// only, and is never stored.
import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { ShareLinkButton } from "../ShareLinkButton"

const PLAN_A = '[{"Plan":{"Node Type":"Seq Scan","Relation Name":"orders"}}]'
const PLAN_B = '[{"Plan":{"Node Type":"Seq Scan","Relation Name":"payroll"}}]'

describe("ShareLinkButton consent", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  const share = () => fireEvent.click(screen.getByRole("button", { name: "Copy shareable link" }))

  it("a confirmation left open when the plan changes cannot be accepted for the new plan", () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const { rerender } = render(<ShareLinkButton rawText={PLAN_A} />)
    share()
    expect(screen.getByTestId("share-link-confirm")).toBeInTheDocument()

    rerender(<ShareLinkButton rawText={PLAN_B} />)
    expect(screen.queryByTestId("share-link-confirm")).not.toBeInTheDocument()
    expect(writeText).not.toHaveBeenCalled()
  })

  it("confirming plan A does not authorize plan B, and going back to A after confirming B asks again", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    const { rerender } = render(<ShareLinkButton rawText={PLAN_A} />)
    share()
    fireEvent.click(screen.getByTestId("share-link-confirm-copy"))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))

    rerender(<ShareLinkButton rawText={PLAN_B} />)
    expect(screen.queryByTestId("share-link-copied")).not.toBeInTheDocument()
    share()
    expect(screen.getByTestId("share-link-confirm")).toBeInTheDocument()
    fireEvent.click(screen.getByTestId("share-link-confirm-copy"))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))

    rerender(<ShareLinkButton rawText={PLAN_A} />)
    share()
    expect(screen.getByTestId("share-link-confirm")).toBeInTheDocument()
  })

  it("stores neither the consent nor the plan in web storage", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem")
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    render(<ShareLinkButton rawText={PLAN_A} />)
    share()
    fireEvent.click(screen.getByTestId("share-link-confirm-copy"))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(setItem).not.toHaveBeenCalled()
  })
})
