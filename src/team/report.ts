import type { TeamReport } from "./coordinator.js";

/** The report a tester reads at 08:45: every failure accounted for, disputes and gaps visible. */
export function formatReport(report: TeamReport): string {
  const total = report.accountedFor.size;
  const count = (status: string) =>
    report.groups.filter((g) => g.outcome.status === status).reduce((n, g) => n + g.group.failureIds.length, 0);
  const lines = [
    `${report.run.id}: ${total} failures in ${report.groups.length} groups`,
    `  ${count("triaged")} triaged · ${count("disputed")} disputed (needs a human) · ${count("not_triaged")} not triaged`,
    "",
  ];
  for (const { group, outcome, bugDraft } of report.groups) {
    const ids = group.failureIds.length > 3 ? `${group.failureIds.slice(0, 3).join(", ")} … (${group.failureIds.length})` : group.failureIds.join(", ");
    const head = `${group.id}  ${ids}`;
    if (outcome.status === "triaged") {
      lines.push(`${head}`, `    ${outcome.category} (${outcome.confidence.toFixed(2)}): ${outcome.summary}`);
      if (bugDraft) {
        const d = bugDraft.duplicateOf;
        lines.push(!d ? `    bug proposal: "${bugDraft.title}" (awaiting review)` : d.startsWith("proposal-") ? `    same root cause as ${d}` : `    existing ticket: ${d}`);
      }
    } else if (outcome.status === "disputed") {
      lines.push(
        `${head}  DISPUTED`,
        `    flaky analyst: ${outcome.flaky.verdict} (${outcome.flaky.confidence.toFixed(2)})`,
        `    root-cause investigator: ${outcome.rootCause.verdict} (${outcome.rootCause.confidence.toFixed(2)}): ${outcome.rootCause.summary}`,
        `    → needs a human decision`,
      );
    } else {
      lines.push(`${head}  NOT TRIAGED: ${outcome.reason}`);
    }
  }
  return lines.join("\n");
}
