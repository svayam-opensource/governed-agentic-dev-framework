// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * Join and Start, as one flow over `gov ide open` (PRJ-121 F197).
 *
 * STARTING NEEDS A YES, AND ONLY GOV KNOWS WHEN STARTING WOULD HAPPEN. So both buttons first call `open` WITHOUT
 * `--seed`. A started project is joined (or resumed) — nothing org-visible. A project nobody started comes back
 * as `needs-seed`, and only then does the person see the consent; `--seed` is passed only after they confirm.
 * The list may be stale (someone started it a minute ago, or Join was pressed on a row gov now calls not
 * started); asking gov first means the consent is shown exactly when gov would seed, never on a guess.
 */
import type { AgentRow, OpenAnswer, Outcome } from "./contract";
import type { GovClient } from "./gov-client";

/**
 * The consent. gov sends the words in the needs-seed error's `consent` field (PRJ-121 F197 ruling 2026-12-02: one
 * wording, in gov, shared with `gov work`). This copy is only for a gov from before that field: same words.
 */
export const START_CONSENT = {
  title: (id: string): string => `Start ${id}?`,
  detail: (id: string): string =>
    `'${id}' has not been started by anyone yet. Starting it is visible to your whole organization: it creates ` +
    "branches and an anchor issue, and assigns you.",
  confirm: "Start it now",
} as const;

export interface FlowUi {
  /** A modal yes/no. Anything but an explicit yes is a no. */
  confirmStart(projectId: string, title: string, detail: string, confirmLabel: string): Promise<boolean>;
  /** Asked only when gov had no agent to choose. undefined = no agent (the person cancelled). */
  pickAgent(agents: readonly AgentRow[], defaultId: string | null): Promise<string | undefined>;
  progress<T>(title: string, work: () => Promise<T>): Promise<T>;
}

export type Failure = Exclude<Outcome<unknown>, { kind: "ok" }>;

export type FlowResult =
  | { readonly kind: "opened"; readonly answer: OpenAnswer }
  | { readonly kind: "declined" }
  | { readonly kind: "failed"; readonly outcome: Failure };

export async function openProject(client: GovClient, ui: FlowUi, projectId: string): Promise<FlowResult> {
  let o = await ui.progress(`Setting up ${projectId}…`, () => client.open(projectId));

  if (o.kind === "error" && o.error.code === "needs-seed") {
    const c = o.error.consent ?? { title: START_CONSENT.title(projectId), text: START_CONSENT.detail(projectId), confirm: START_CONSENT.confirm };
    const yes = await ui.confirmStart(projectId, c.title, c.text, c.confirm);
    if (!yes) return { kind: "declined" };
    o = await ui.progress(`Starting ${projectId}…`, () => client.open(projectId, { seed: true }));
  }
  if (o.kind !== "ok") return { kind: "failed", outcome: o };

  let answer = o.value;
  if (!answer.agent) {
    // gov had no default to take; the person picks, and gov is told (it records the choice and checks the
    // agent's instructions are in the project before anything is opened).
    const agents = await client.agents();
    if (agents.kind === "ok" && agents.value.agents.length > 0) {
      const picked = await ui.pickAgent(agents.value.agents, agents.value.default);
      if (picked) {
        const again = await ui.progress(`Preparing ${picked}…`, () => client.open(projectId, { agent: picked }));
        if (again.kind !== "ok") return { kind: "failed", outcome: again };
        answer = again.value;
      }
    }
  }
  return { kind: "opened", answer };
}
