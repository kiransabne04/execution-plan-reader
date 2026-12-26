import { beforeEach, describe, expect, it } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { FindingsHandoff } from "../FindingsHandoff"
import { FunnelCallout } from "../../detailPanel/FunnelCallout"
import { getFunnelCallout, WALSTACK_POSTGRES_URL, WALSTACK_SQLSERVER_PATH } from "../../detailPanel/funnelCallouts"

describe("FindingsHandoff", () => {
  beforeEach(() => {
    sessionStorage.clear()
    window.history.replaceState(null, "", "/")
  })

  it("shows the PostgreSQL investigation after a finding and never forwards a share fragment", () => {
    window.history.replaceState(null, "", "/#private-plan-content")
    render(<FindingsHandoff engine="postgres" hasFindings />)
    const card = screen.getByTestId("findings-handoff")
    expect(card).toHaveTextContent(/recommends what to fix first/)
    const link = within(card).getByRole("link", { name: "Explore PostgreSQL consulting" })
    expect(link).toHaveAttribute("href", WALSTACK_POSTGRES_URL)
    expect(link.getAttribute("href")).not.toContain("private-plan-content")
  })

  // Episode 36, Story 36.6
  it("offers the snapshot review for a plan with a relevant PostgreSQL finding, never forwarding the fragment", () => {
    window.history.replaceState(null, "", "/#private-plan-content")
    render(<FindingsHandoff engine="postgres" hasFindings ruleIds={["temp-io", "seq-scan-on-large-table"]} />)
    const card = screen.getByTestId("findings-handoff")
    expect(card).toHaveTextContent(/work_mem/)
    const link = within(card).getByRole("link")
    expect(link).toHaveTextContent("Get a free PostgreSQL snapshot review")
    expect(link.getAttribute("href")).toContain("utm_content=memory")
    expect(link.getAttribute("href")).not.toContain("private-plan-content")
  })

  it("explains that a clean PostgreSQL plan does not rule out a production problem", () => {
    render(<FindingsHandoff engine="postgres" hasFindings={false} />)
    expect(screen.getByTestId("findings-handoff")).toHaveTextContent(/clean plan does not rule out a production problem/)
  })

  it("uses restrained engine-specific paths for SQL Server and Snowflake", () => {
    const { rerender } = render(<FindingsHandoff engine="sqlserver" hasFindings />)
    expect(screen.getByRole("link").getAttribute("href")).toContain(`${WALSTACK_SQLSERVER_PATH}?`)
    rerender(<FindingsHandoff key="snowflake" engine="snowflake" hasFindings={false} />)
    expect(screen.getByRole("link").getAttribute("href")).toContain("/snowflake-performance?")
    expect(screen.getByTestId("findings-handoff")).toHaveTextContent(/clean plan does not rule out/)
  })

  it("dismisses the plan-wide and node callouts for the session without affecting the other engines", () => {
    render(<>
      <FindingsHandoff engine="postgres" hasFindings />
      <FunnelCallout callout={getFunnelCallout("postgres")} />
    </>)
    fireEvent.click(within(screen.getByTestId("findings-handoff")).getByRole("button", { name: /dismiss/i }))
    expect(screen.queryByTestId("findings-handoff")).not.toBeInTheDocument()
    expect(screen.queryByTestId("funnel-callout")).not.toBeInTheDocument()
    expect(sessionStorage.getItem("planreader.callout-dismissed.walstack-postgres")).toBe("true")
    render(<FindingsHandoff engine="snowflake" hasFindings />)
    expect(screen.getByTestId("findings-handoff")).toBeInTheDocument()
  })
})
