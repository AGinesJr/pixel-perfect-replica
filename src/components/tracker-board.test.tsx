import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TrackerBoard } from "./TrackerBoard";
import { MatchBadge } from "./MatchBadge";
import { emptyProgress, type ProgressState } from "@/lib/progress";

function stateWith(over: Partial<ProgressState>): ProgressState {
  return { ...emptyProgress, ...over };
}

const staleEntry = {
  id: "e1",
  title: "Care Coordinator",
  company: "Acme Health",
  url: "https://example.com/jobs/1",
  stage: "Applied" as const,
  notes: "Recruiter: Sam",
  updatedAt: new Date(Date.now() - 11 * 86_400_000).toISOString(),
};

describe("TrackerBoard", () => {
  it("shows stale nudge, notes, posting link, and signed-out local-only note", () => {
    render(<TrackerBoard state={stateWith({ tracker: [staleEntry] })} update={vi.fn()} />);
    expect(screen.getByText(/gone quiet/)).toBeInTheDocument();
    expect(screen.getByText(/11 days in Applied/)).toBeInTheDocument();
    expect(screen.getByText("Recruiter: Sam")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open posting" })).toHaveAttribute(
      "href",
      "https://example.com/jobs/1",
    );
    expect(screen.getByText(/lives only in this browser/)).toBeInTheDocument();
  });

  it("delete requires confirmation and tombstones the entry", () => {
    const update = vi.fn();
    render(<TrackerBoard state={stateWith({ tracker: [staleEntry] })} update={update} />);
    fireEvent.click(screen.getByRole("button", { name: /Delete/ }));
    expect(update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(update).toHaveBeenCalledTimes(1);
    const next = update.mock.calls[0]![0](stateWith({ tracker: [staleEntry] }));
    expect(next.tracker).toEqual([]);
    expect(next.deletedTrackerIds).toContain("e1");
  });

  it("edit saves title/company/url/notes/stage through update", () => {
    const update = vi.fn();
    render(<TrackerBoard state={stateWith({ tracker: [staleEntry] })} update={update} />);
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.change(screen.getByLabelText("Notes"), { target: { value: "Follow up Friday" } });
    fireEvent.change(screen.getByLabelText("Posting link"), {
      target: { value: "https://example.com/jobs/2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    const next = update.mock.calls[0]![0](stateWith({ tracker: [staleEntry] }));
    expect(next.tracker[0]).toMatchObject({
      notes: "Follow up Friday",
      url: "https://example.com/jobs/2",
    });
  });

  it("rejects a dangerous posting link in the editor", () => {
    const update = vi.fn();
    render(<TrackerBoard state={stateWith({ tracker: [staleEntry] })} update={update} />);
    fireEvent.click(screen.getByRole("button", { name: /Edit/ }));
    fireEvent.change(screen.getByLabelText("Posting link"), {
      target: { value: "javascript:alert(1)" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/doesn't look like a web address/);
  });

  it("surfaces cloud sync errors in the board", () => {
    render(<TrackerBoard state={stateWith({ tracker: [] })} update={vi.fn()} />);
    act(() => {
      window.dispatchEvent(
        new CustomEvent("wp-sync-error", {
          detail: "Tracker cloud sync failed. Saved on this device.",
        }),
      );
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/Tracker cloud sync failed/);
  });
});

describe("MatchBadge", () => {
  it("renders match % and why-you-fit chips for a scored job", () => {
    const resume =
      "Care coordinator: patient intake, insurance verification, prior authorization, HIPAA documentation, scheduling, customer service, Epic EHR, Excel tracking, phone triage, referral coordination for a busy clinic team.";
    render(
      <MatchBadge
        resume={resume}
        job={{
          title: "Care Coordinator",
          description:
            "Coordinate patient intake and scheduling, verify insurance and prior authorization, document in Epic EHR under HIPAA, customer service by phone.",
          categories: ["Customer Service", "Scheduling"],
        }}
      />,
    );
    expect(screen.getByText(/% match/)).toBeInTheDocument();
    expect(screen.getByText("Customer Service")).toBeInTheDocument();
    expect(screen.getByText(/not a hiring prediction/)).toBeInTheDocument();
  });
});
