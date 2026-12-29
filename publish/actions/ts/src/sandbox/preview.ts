// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * THE SETUP PREVIEW. gov's real setup interview (`setup/interview.ts`: askOrgInterview), with the answers filled in
 * and nothing created: the learner sees the real questions in their real words and presses Enter to accept.
 *
 * What the answers do in the sandbox:
 *   - the AI-agent choice (Q3) is recorded in policies/governance.yaml, with gov's own writer;
 *   - the organization (Q1) and the identifier (Q2) are shown, but the sandbox keeps `acme` and `ACME`: the practice
 *     material, the folders and the rule id are built on them. A different answer is met with a plain note, and the
 *     real value is used. (In real setup the answer is used.)
 * Nothing here writes setup-state.json, a set-up code, the registry, or anything on GitHub.
 */
import { InterviewRefused, askOrgInterview } from "../setup/interview.js";
import { deriveOrgConfig, type OrgConfigValues } from "../setup/setup.js";
import type { ApprovedAgent } from "../config/approved-agents.js";
import { LOGIN, ORG } from "./layout.js";

export const SANDBOX_SLUG = "ACME";

export interface PreviewIo {
  /** Show `prompt` and read one line. Null = the input ended (Ctrl-D, closed pipe): the preview stops. */
  readonly ask: (prompt: string) => Promise<string | null>;
  readonly print: (line: string) => void;
  readonly today: string;
  readonly color?: boolean;
}

export interface PreviewResult {
  readonly agents?: readonly ApprovedAgent[];
}

/** The preview's answers, or null when the learner stopped (nothing is created then). */
export async function runSetupPreview(io: PreviewIo): Promise<PreviewResult | null> {
  const derive = (p: Partial<OrgConfigValues>): OrgConfigValues =>
    deriveOrgConfig({ githubOrg: ORG, orgSlug: SANDBOX_SLUG, ...p }, { originUrl: `https://github.com/${ORG}/gov_repo.git`, ghUser: LOGIN, gitEmail: null, today: io.today });
  const fixed = (question: string, answer: string): string => {
    const v = answer.trim();
    if (question.startsWith("Q1 -") && v !== "" && v !== ORG && v !== "1") {
      io.print(`  → in the sandbox your organization is ${ORG} (Acme). In real setup, "${v}" would be used.`);
      return ORG;
    }
    if (question.startsWith("Q2 -") && v !== "" && v.toUpperCase() !== SANDBOX_SLUG) {
      io.print(`  → in the sandbox the identifier stays ${SANDBOX_SLUG}: the practice material is built on it. In real setup, "${v}" would be used.`);
      return SANDBOX_SLUG;
    }
    return answer;
  };
  io.print("This is gov's real setup, shown as a preview: the answers are filled in, press Enter to accept each one.");
  io.print("Nothing is created on GitHub and nothing on your machine outside the sandbox. Ctrl-C stops with no cost.");
  try {
    const result = await askOrgInterview({
      prompt: async (question) => {
        const a = await io.ask(question);
        if (a === null) throw new InterviewRefused("the input ended before the last answer.");
        return fixed(question, a);
      },
      print: (l: string) => io.print(l.replace(/@?[\w-]+ \(the Policy Owner, until you name a second person\)/, "acme-checker (a practice second person, in the sandbox)")),
      derive,
      myOrgs: () => [ORG],
      orgDisplayName: () => "Acme",
      selectAgents: true,
      ...(io.color === undefined ? {} : { color: io.color }),
    });
    if (result === null) return null;
    return { ...(result.agents ? { agents: result.agents } : {}) };
  } catch (e) {
    if (e instanceof InterviewRefused) { io.print(`  ${e.message} Nothing was created.`); return null; }
    throw e;
  }
}
