// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * FIRST RUN — the flow that takes a bare machine to a registered org.
 *
 * Every external act (clone, disk, registry, terminal) is injected, so what these tests exercise is the
 * DECISION: which rung the machine is on, join versus found, and what is left behind when a step fails.
 */
import { expect } from "chai";
import {
  nextStep, govHomeFor, repoNameFromUrl, looksLikeRepoUrl, cloneUrlFor, runFirstRun, joinNamed,
  roleQuestion, ROLE_QUESTION, alreadyGovernedNotice,
  type FirstRunIo, type OrgIdentity,
} from "../../src/cli/bootstrap.js";
import { px, pxAll } from "../helpers/paths.js";
import type { OrgConfigValues } from "../../src/setup/setup.js";

describe("gov-work — first run: which rung is this machine on", () => {
  it("an active, registered org → nothing to do", () => {
    expect(nextStep({ orgs: ["Svayamtech"], active: "Svayamtech", interactive: true })).to.deep.equal({
      kind: "ready", org: "Svayamtech",
    });
  });

  it("exactly one org and none active → that one IS the answer, no question asked", () => {
    expect(nextStep({ orgs: ["Svayamtech"], active: null, interactive: true })).to.deep.equal({
      kind: "ready", org: "Svayamtech",
    });
  });

  it("an active org that is NOT registered is not an answer — it falls through", () => {
    // a stale `active-org` file naming an org that was removed: believing it would resolve to nothing.
    expect(nextStep({ orgs: ["A", "B"], active: "Gone", interactive: true })).to.deep.equal({
      kind: "choose", orgs: ["A", "B"],
    });
  });

  it("several orgs, none active, with a terminal → choose", () => {
    expect(nextStep({ orgs: ["A", "B"], active: null, interactive: true })).to.deep.equal({ kind: "choose", orgs: ["A", "B"] });
  });

  it("nothing registered, with a terminal → clone", () => {
    expect(nextStep({ orgs: [], active: null, interactive: true })).to.deep.equal({ kind: "clone" });
  });

  it("no terminal → blocked, and the message names the verb that fixes it", () => {
    const bare = nextStep({ orgs: [], active: null, interactive: false });
    expect(bare.kind).to.equal("blocked");
    if (bare.kind !== "blocked") return;
    expect(bare.reason).to.match(/run `gov` in a terminal/);

    const ambiguous = nextStep({ orgs: ["A", "B"], active: null, interactive: false });
    expect(ambiguous.kind).to.equal("blocked");
    if (ambiguous.kind !== "blocked") return;
    expect(ambiguous.reason).to.match(/gov org use <org>/);
    expect(ambiguous.reason, "say WHICH orgs, or the advice is unusable").to.include("A, B");
  });
});

describe("gov-work — first run: helpers", () => {
  it("gov_home is ~/.<slug>/gov_repo, lower-cased from the authored slug", () => {
    expect(px(govHomeFor("/home/rk", "SVM"))).to.equal("/home/rk/.gov/svm/gov_repo");
  });

  it("repoNameFromUrl strips the path and .git for ssh and https", () => {
    expect(repoNameFromUrl("git@github.com:Svayamtech/svm-prj-work.git")).to.equal("svm-prj-work");
    expect(repoNameFromUrl("https://github.com/Svayamtech/svm-prj-work")).to.equal("svm-prj-work");
    expect(repoNameFromUrl("https://github.com/o/name/")).to.equal("name");
  });

  it("a typo'd URL fails here, not inside git's output", () => {
    expect(looksLikeRepoUrl("git@github.com:Svayamtech/svm-prj-work.git")).to.equal(true);
    expect(looksLikeRepoUrl("https://github.com/Svayamtech/svm-prj-work")).to.equal(true);
    expect(looksLikeRepoUrl("svm-prj-work")).to.equal(false);
    expect(looksLikeRepoUrl("github.com/Svayamtech/svm-prj-work")).to.equal(false); // no scheme
    expect(looksLikeRepoUrl("")).to.equal(false);
  });
});

const JOINER: OrgIdentity = { org: "Svayamtech", orgSlug: "SVM" };
const URL = "git@github.com:Svayamtech/svm-prj-work.git";

/**
 * Answers the JOINER interview (setup/join-interview.ts). The clone URL question is gone —
 * gov asks for an organization and a repository name and builds the URL itself — so a joiner
 * stub now answers two questions rather than pasting plumbing.
 */
/**
 * What gov CLONES on the joiner path now: derived from the two answers, not typed.
 *
 * https rather than the ssh `URL` above, because gov builds it — and https is the protocol that
 * works on a machine which has only run `gh auth login`, with no key generated or uploaded.
 */
const JOINED_URL = "https://github.com/Svayamtech/svm-prj-work.git";

const joinerAnswer = (q: string, org = "Svayamtech", repo = "svm-prj-work"): string | undefined => {
  if (/^Q1 - /.test(q)) return org;
  if (/^Q2 - /.test(q)) return repo;
  return undefined;
};

/** A recording world: every external act is captured, nothing happens. */
function io(over: Partial<FirstRunIo> = {}) {
  const out: string[] = [];
  const acts: string[] = [];
  const w: FirstRunIo = {
    facts: { orgs: [], active: null, interactive: true },
    homeDir: "/home/rk",
    // The role question comes first now (#186). Default to B (joiner) so the tests
    // below still describe what they say they describe; the adopter path has its
    // own tests.
    prompt: async (q: string) => (/Select \(A\/B\/C\)/.test(q) ? "B" : (joinerAnswer(q) ?? URL)),
    print: (l) => out.push(l),
    tempDir: () => "/tmp/boot",
    clone: (u, d) => acts.push(`clone ${u} -> ${px(d)}`),
    readIdentity: () => JOINER,
    exists: () => false,
    place: (f, t) => acts.push(`place ${px(f)} -> ${px(t)}`),
    discard: (d) => acts.push(`discard ${px(d)}`),
    found: async () => null,
    createWorkspace: async () => 0,
    register: () => ({ ok: true }),
    activate: () => ({ ok: true }),
    // The signed-in GitHub login, which the interview takes as the Policy Owner (F158).
    deriveOrgDefaults: (p) => ({ policyOwnerGithub: "@rk", ...p }) as OrgConfigValues,
    ...over,
  };
  return { w, out, acts };
}

/**
 * Answers the whole org interview (setup/interview.ts). Every question now precedes
 * creation, so an adopter stub has nine to answer rather than two — matched on the
 * `Qn - ` prefix the interview puts in the prompt itself, which is also how the e2e
 * `expect` harness drives it.
 */
const INTERVIEW_ANSWERS: Record<string, string> = {
  // THREE questions since F158: the organization, its identifier; the agents are Q3 (not asked without the hook).
  Q1: "svm-geneva", Q2: "GENEVA",
};
const interviewAnswer = (q: string): string | undefined => {
  const m = /^Q(\d+) - /.exec(q);
  return m ? INTERVIEW_ANSWERS[`Q${m[1]}`] : undefined;
};

describe("gov-work — first run: the flow", () => {
  it("already set up → null, NOT 0 — the command the user typed still has to run", async () => {
    const { w } = io({ facts: { orgs: ["Svayamtech"], active: "Svayamtech", interactive: true } });
    expect(await runFirstRun(w)).to.equal(null);
  });

  it("JOINING: clone, read the org's own slug, place at ~/.svm/gov_repo, register + activate", async () => {
    const { w, out, acts } = io();
    expect(await runFirstRun(w)).to.equal(0);
    expect(acts).to.deep.equal([
      `clone ${JOINED_URL} -> /tmp/boot/svm-prj-work`,
      "place /tmp/boot/svm-prj-work -> /home/rk/.gov/svm/gov_repo",
      "discard /tmp/boot",
    ]);
    expect(out.join("\n"), "never asks a joiner to author the org's identity").to.not.match(/NEW organization/);
    expect(out).to.include("Joining Svayamtech.");
    expect(pxAll(out)).to.include("  ✓ /home/rk/.gov/svm/gov_repo, active on this machine");   // F239: Step 7 closes with a ✓
  });

  it("FOUNDING: no org-config.yaml → setup authors it, and the slug it produced picks the home", async () => {
    const founded: string[] = [];
    const { w, out, acts } = io({
      readIdentity: () => null,
      found: async (dir) => { founded.push(px(dir)); return { org: "Acme", orgSlug: "ACME" }; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(founded, "setup runs in the CLONE, before it is placed").to.deep.equal(["/tmp/boot/svm-prj-work"]);
    expect(acts).to.include("place /tmp/boot/svm-prj-work -> /home/rk/.gov/acme/gov_repo");
    expect(pxAll(out)).to.include("  ✓ /home/rk/.gov/acme/gov_repo, active on this machine");
  });

  it("an <org>/<repo> where an organization belongs is explained, then asked again", async () => {
    // The clone URL question is gone — gov asks for an organization and a repository and builds
    // the URL itself — so the guard that mattered moved with it. A joiner who types the whole
    // path into Q1 gets the half that belongs there named, and a second attempt, rather than a
    // failed run: the same treatment #192 gave the adopter's version of this mistake.
    let attempt = 0;
    const { w, out, acts } = io({
      prompt: async (q: string) => {
        if (/Select \(A\/B\/C\)/.test(q)) return "B";
        if (/^Q1 - /.test(q)) return ++attempt === 1 ? "Svayamtech/svm-prj-work" : "Svayamtech";
        return joinerAnswer(q) ?? URL;
      },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(attempt, "asked a second time rather than ending the run").to.equal(2);
    expect(out.join("\n"), "and said which half belongs here").to.match(/Just the organization here/);
    expect(acts.join("\n"), "nothing was cloned until the answer was usable")
      .to.match(/clone https:\/\/github\.com\/Svayamtech\/svm-prj-work\.git/);
  });

  it("asks which role you are here in, before asking anything only one role can answer", async () => {
    const asked: string[] = [];
    const { w, out } = io({ prompt: async (q: string) => { asked.push(q); return /Select \(A\/B\/C\)/.test(q) ? "B" : (joinerAnswer(q) ?? URL); } });
    await runFirstRun(w);
    expect(asked[0], "the role question comes first").to.match(/Select \(A\/B\/C\)/);
    expect(out.join("\n")).to.match(/I am an ADOPTER/);
    expect(out.join("\n")).to.match(/I am a JOINER/);
  });

  it("ADOPTER: does not ask for a clone URL — it creates the repo instead", async () => {
    const created: string[] = [];
    const { w, acts } = io({
      // NINE questions now, all of them before anything is created (setup/interview.ts).
      // The repository name is still defaulted, so Enter remains the right answer to Q4.
      prompt: async (q: string, def: string) => {
        if (/Select \(A\/B\/C\)/.test(q)) return "A";
        if (/^Q1 - /.test(q)) return "acme-corp";
        return interviewAnswer(q) ?? def;
      },
      createWorkspace: async (t) => { created.push(t); return 0; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(created, "the repo name is gov_repo for every new organization (F158)").to.deep.equal(["acme-corp/gov_repo"]);
    expect(acts, "nothing is cloned on the adopter path").to.deep.equal([]);
  });

  it("ADOPTER: a `gov_repo` that exists and is not a governance repo stops the run before anything is created (F158)", async () => {
    const created: string[] = [];
    const { w, out } = io({
      prompt: async (q: string, def: string) => (/Select \(A\/B\/C\)/.test(q) ? "A" : interviewAnswer(q) ?? def),
      checkRepoName: (o, r) => [`${o}/${r} already exists and is not a governance repository.`],
      createWorkspace: async (t) => { created.push(t); return 0; },
    });
    expect(await runFirstRun(w)).to.equal(1);
    expect(created, "nothing was created").to.deep.equal([]);
    const text = out.join("\n");
    expect(text).to.contain("svm-geneva/gov_repo already exists and is not a governance repository.");
    expect(text).to.contain("Nothing was created.");
    expect(text, "re-running interactively would not help, so it is not suggested").to.not.contain("answer interactively");
  });

  it("ADOPTER: a URL where an organization belongs is explained, then asked again (#192)", async () => {
    // It used to end the command. A misread question costs a line of explanation now,
    // and the second attempt succeeds — the only way out is the user's own Ctrl-C.
    let asked = 0;
    const created: string[] = [];
    const { w, out } = io({
      prompt: async (q: string, def: string) => {
        if (/Select \(A\/B\/C\)/.test(q)) return "A";
        if (/^Q1 - /.test(q)) return ++asked === 1 ? "acme-corp/acme-governance" : "acme-corp";
        return interviewAnswer(q) ?? def;
      },
      createWorkspace: async (t) => { created.push(t); return 0; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(asked, "asked a second time").to.equal(2);
    expect(out.join("\n"), "and said which half belongs here").to.match(/Just the organization here/);
    expect(created).to.deep.equal(["acme-corp/gov_repo"]);
  });

  it("ADOPTER: a stream that never gives a usable answer stops, it does not spin", async () => {
    const { w, out } = io({ prompt: async (q: string) => (/Select \(A\/B\/C\)/.test(q) ? "A" : URL) });
    expect(await runFirstRun(w)).to.equal(1);
    // The interview names the question that could not be answered (Q3, the GitHub
    // organization — a URL is not one) rather than the old single-question wording.
    expect(out.join("\n")).to.match(/Q1: the same answer came back three times/);
    expect(out.join("\n")).to.match(/Nothing was created/);
  });

  it("C explains, then asks again — and 'I am not sure' is an answer, not a refusal", async () => {
    let asked = 0;
    const { w, out } = io({
      prompt: async (q: string) => {
        if (!/Select \(A\/B\/C\)/.test(q)) return joinerAnswer(q) ?? URL;
        asked++;
        return asked === 1 ? "C" : "B";
      },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(asked, "asked again after explaining").to.equal(2);
    expect(out.join("\n"), "explains what an organization is").to.match(/It is NOT your user account/);
    expect(out.join("\n"), "explains the one-adoption rule").to.match(/ONE organization, ONE adoption/);
  });

  it("Enter on either path stops cleanly rather than erroring", async () => {
    const join = io({ prompt: async (q: string) => (/Select \(A\/B\/C\)/.test(q) ? "B" : "") });
    expect(await runFirstRun(join.w)).to.equal(0);
    expect(join.acts).to.deep.equal([]);

    const found = io({ prompt: async (q: string) => (/Select \(A\/B\/C\)/.test(q) ? "A" : "") });
    expect(await runFirstRun(found.w)).to.equal(0);
    expect(found.out.join("\n")).to.match(/gov setup <your-github-org>/);
  });

  it("a failed clone leaves no staging dir behind", async () => {
    const { w, out, acts } = io({ clone: () => { throw new Error("Repository not found"); } });
    expect(await runFirstRun(w)).to.equal(1);
    expect(acts).to.deep.equal(["discard /tmp/boot"]);
    expect(out.join("\n")).to.include("Repository not found");
  });

  it("an existing gov_home is never overwritten — it says how to register it instead", async () => {
    const { w, out, acts } = io({ exists: () => true });
    expect(await runFirstRun(w)).to.equal(1);
    expect(acts.some((a) => a.startsWith("place")), "nothing was placed").to.equal(false);
    expect(acts).to.include("discard /tmp/boot");
    expect(pxAll(out).join("\n")).to.match(/gov org add Svayamtech --home \/home\/rk\/\.gov\/svm\/gov_repo/);
  });

  it("abandoning setup discards the clone and does NOT register a half-made org", async () => {
    let registered = 0;
    const { w, acts } = io({ readIdentity: () => null, found: async () => null, register: () => { registered++; return { ok: true }; } });
    expect(await runFirstRun(w)).to.equal(1);
    expect(registered).to.equal(0);
    expect(acts).to.deep.equal([`clone ${JOINED_URL} -> /tmp/boot/svm-prj-work`, "discard /tmp/boot"]);
  });

  it("choose: picks by number or by name, and refuses anything else", async () => {
    const facts = { orgs: ["Acme", "Svayamtech"], active: null, interactive: true };
    const picked: string[] = [];
    const mk = (answer: string) => io({ facts, prompt: async () => answer, activate: (o) => { picked.push(o); return { ok: true }; } });

    expect(await runFirstRun(mk("2").w)).to.equal(0);
    expect(await runFirstRun(mk("Acme").w)).to.equal(0);
    expect(picked).to.deep.equal(["Svayamtech", "Acme"]);

    const bad = mk("Nope");
    expect(await runFirstRun(bad.w)).to.equal(1);
    expect(bad.out.join("\n")).to.match(/is not one of the choices/);
    expect(picked, "a bad answer selects nothing").to.have.lengthOf(2);
  });

  it("no terminal: prints the reason and exits — first run is a human act", async () => {
    const { w, out, acts } = io({ facts: { orgs: [], active: null, interactive: false } });
    expect(await runFirstRun(w)).to.equal(1);
    expect(acts).to.deep.equal([]);
    expect(out.join("\n")).to.match(/run `gov` in a terminal/);
  });
});

/**
 * ADOPTER, for an organization that is already governed (#197).
 *
 * The answer was not wrong — they said what they knew. gov then looked, and found otherwise. What
 * follows must be a pivot into the joining path, not a refusal and a shell command that puts the
 * repository somewhere gov does not look.
 */
describe("gov-work — first run: an adopter whose org is already governed", () => {
  const GOVERNED = "svm-geneva/svm-geneva-gov";

  /** Answers A, names the org, and takes the default for everything after. */
  const adopterAnswering = (extra: (q: string) => string | undefined) =>
    async (q: string, def: string): Promise<string> => {
      if (/Select \(A\/B\/C\)/.test(q)) return "A";
      return extra(q) ?? interviewAnswer(q) ?? def;
    };

  it("stops before the questions only a creator can answer, and joins what exists instead", async () => {
    const asked: string[] = [];
    const cloned: string[] = [];
    const { w, out, acts } = io({
      prompt: async (q, def) => { asked.push(q); return adopterAnswering(() => undefined)(q, def); },
      probeGovernance: () => ({ repos: [GOVERNED], verified: true }),
      cloneRepo: (n, d) => { cloned.push(`gh clone ${n} -> ${px(d)}`); },
      readIdentity: () => ({ org: "svm-geneva", orgSlug: "GENEVA" }),
      createWorkspace: async () => { throw new Error("must not create a second governance repo"); },
    });

    expect(await runFirstRun(w)).to.equal(0);
    expect(asked.some((q) => /Name for the governance repository/.test(q)),
      "the repo-name question is never reached — there is nothing to name").to.equal(false);
    expect(out.join("\n")).to.match(/svm-geneva is already governed/);
    expect(out.join("\n"), "names the repository, so the claim is checkable").to.include(GOVERNED);
    expect(cloned, "gh clones it — a private repo on a machine whose only credential is gh")
      .to.deep.equal([`gh clone ${GOVERNED} -> /tmp/boot/svm-geneva-gov`]);
    expect(acts).to.include("place /tmp/boot/svm-geneva-gov -> /home/rk/.gov/geneva/gov_repo");
    expect(pxAll(out)).to.include("  ✓ /home/rk/.gov/geneva/gov_repo, active on this machine");
  });

  it("declining stops cleanly — it does not fall through to a create that preflight would refuse", async () => {
    const { w, out, acts } = io({
      prompt: async (q, def) => adopterAnswering((qq) => (/Join .* now\?/.test(qq) ? "n" : undefined))(q, def),
      probeGovernance: () => ({ repos: [GOVERNED], verified: true }),
      createWorkspace: async () => { throw new Error("must not create a second governance repo"); },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(acts, "nothing touched the disk").to.deep.equal([]);
    expect(out.join("\n")).to.match(/Nothing created, and nothing changed/);
    expect(out.join("\n"), "names the way back in").to.match(/choose B/);
  });

  it("more than one governance repo is not gov's choice to make — it asks which", async () => {
    const cloned: string[] = [];
    const { w, out } = io({
      prompt: async (q, def) => adopterAnswering((qq) => (/Which one governs/.test(qq) ? "2" : undefined))(q, def),
      probeGovernance: () => ({ repos: ["svm-geneva/old-gov", GOVERNED], verified: true }),
      cloneRepo: (n) => { cloned.push(n); },
      readIdentity: () => ({ org: "svm-geneva", orgSlug: "GENEVA" }),
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(out.join("\n"), "both are listed").to.match(/1\) svm-geneva\/old-gov/);
    expect(cloned, "the one they picked, not the first one").to.deep.equal([GOVERNED]);
  });

  it("an UNVERIFIED probe says nothing and changes nothing — blind is not clear", async () => {
    // The probe failing open is what created a duplicate governance repo on the first real adoption
    // run. Here it must not even speak: `preflight` still refuses to create when it cannot see.
    const created: string[] = [];
    const { w, out } = io({
      prompt: adopterAnswering(() => undefined),
      probeGovernance: () => ({ repos: [], verified: false }),
      createWorkspace: async (t) => { created.push(t); return 0; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(created, "the create still runs, and preflight is what refuses").to.deep.equal(["svm-geneva/gov_repo"]);
    expect(out.join("\n")).to.not.match(/already governed/);
  });

  it("a clean org is unaffected — the probe is a detour, not a gate", async () => {
    const created: string[] = [];
    const { w } = io({
      prompt: adopterAnswering(() => undefined),
      probeGovernance: () => ({ repos: [], verified: true }),
      createWorkspace: async (t) => { created.push(t); return 0; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(created).to.deep.equal(["svm-geneva/gov_repo"]);
  });

  it("the offered URL is https — the one that works on a machine that only ran `gh auth login`", () => {
    expect(cloneUrlFor(GOVERNED)).to.equal("https://github.com/svm-geneva/svm-geneva-gov.git");
  });
});

/**
 * THE LAST QUESTION (#203). Adoption used to end by printing three steps — run gov, choose
 * Work, pick the review project — at the close of a run that had just proved it could do
 * all three. The governed route was the one costing the most keystrokes.
 */
describe("gov-work — adoption offers to start the policy review", () => {
  const adopter = (extra: (q: string) => string | undefined) =>
    async (q: string, def: string): Promise<string> => {
      if (/Select \(A\/B\/C\)/.test(q)) return "A";
      if (/^Q1 - /.test(q)) return "acme-corp";
      return extra(q) ?? interviewAnswer(q) ?? def;
    };

  it("asks after the next steps, and Enter is yes", async () => {
    let opened = 0;
    const asked: string[] = [];
    const { w } = io({
      // Takes the default at every question, which is what pressing Enter throughout does.
      prompt: async (q, def) => { asked.push(q); return adopter(() => undefined)(q, def); },
      createWorkspace: async () => 0,
      reviewNow: async () => { opened++; return 0; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(opened, "the default opens it — the governed route is the cheap one now").to.equal(1);
    expect(asked.at(-1), "and it is the LAST thing asked").to.match(/review your governance policies now.*\[Y\/n\]/);
  });

  it("declining changes nothing, and still names the way back", async () => {
    let opened = 0;
    const { w, out } = io({
      prompt: adopter((q) => (/review your governance policies/.test(q) ? "n" : undefined)),
      createWorkspace: async () => 0,
      reviewNow: async () => { opened++; return 0; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(opened, "nobody's terminal is taken over without a yes").to.equal(0);
    expect(out.join("\n")).to.match(/gov {3}→ 1\. Work/);
  });

  it("no starter project is not a failure at the end of a successful adoption", async () => {
    // They declined it a moment ago, or the token could not create a board. Both were
    // already reported; a second complaint on the last line helps nobody.
    const { w, out } = io({
      prompt: adopter(() => undefined),
      createWorkspace: async () => 0,
      reviewNow: async () => null,
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(out.join("\n")).to.match(/nothing to open yet/);
  });

  it("a JOINER is offered it too — their next steps are the same three lines to retype", async () => {
    // And this is where an ADOPTER lands once #197 finds their organization already governed,
    // so skipping it here left the pivot ending in a recipe.
    const roles: string[] = [];
    const asked: string[] = [];
    const { w } = io({
      prompt: async (q, def) => { asked.push(q); return /Select \(A\/B\/C\)/.test(q) ? "B" : (/start work now/.test(q) ? def : (joinerAnswer(q) ?? URL)); },
      reviewNow: async (role) => { roles.push(role); return 0; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(roles, "the picker, not the starter project — only they know which is theirs").to.deep.equal(["joiner"]);
    expect(asked.at(-1)).to.match(/start work now.*projects you are assigned to/);
  });

  it("F136: the ADOPTER's practice project is made without a question, and its lines are printed before the offer", async () => {
    let made = 0;
    const asked: string[] = [];
    const { w, out } = io({
      prompt: async (q, def) => { asked.push(q); return adopter(() => undefined)(q, def); },
      createWorkspace: async () => 0,
      createStarterProject: async () => { made++; return ["Your practice project — \"Make the policy ours\":"]; },
      reviewNow: async () => 0,
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(made).to.equal(1);
    expect(asked.join("\n"), "the old starter question is gone").to.not.match(/Create it\?/);
    expect(out.join("\n")).to.contain("Make the policy ours");
  });

  it("F136: a JOINER never gets the practice project", async () => {
    let made = 0;
    const { w } = io({
      prompt: async (q, def) => (/Select \(A\/B\/C\)/.test(q) ? "B" : (/start work now/.test(q) ? def : (joinerAnswer(q) ?? URL))),
      createStarterProject: async () => { made++; return []; },
      reviewNow: async () => 0,
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(made).to.equal(0);
  });

  it("without the hook, adoption ends exactly as it did", async () => {
    const { w, out } = io({ prompt: adopter(() => undefined), createWorkspace: async () => 0 });
    expect(await runFirstRun(w)).to.equal(0);
    expect(out.join("\n")).to.not.match(/review your governance policies now/);
  });
});

/**
 * WHICH ROLE THE RUN ENDED IN decides the last screen, and it is derived from what happened —
 * not from what was answered at the role question (#197).
 */
describe("gov-work — first run: the closing screen follows the path actually walked", () => {
  it("a joiner is shown the joiner's checklist and next steps, not the founder's", async () => {
    const roles: string[] = [];
    const shown: string[] = [];
    const { w } = io({
      finalStatus: (role) => { roles.push(role); return []; },
      adopterNextSteps: () => { shown.push("adopter"); return []; },
      joinerNextSteps: () => { shown.push("joiner"); return []; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(roles).to.deep.equal(["joiner"]);
    expect(shown).to.deep.equal(["joiner"]);
  });

  it("cloning a repo with no org-config.yaml IS founding — that run ends as an adopter", async () => {
    const roles: string[] = [];
    const shown: string[] = [];
    const { w } = io({
      readIdentity: () => null,
      found: async () => ({ org: "Acme", orgSlug: "ACME" }),
      finalStatus: (role) => { roles.push(role); return []; },
      adopterNextSteps: () => { shown.push("adopter"); return []; },
      joinerNextSteps: () => { shown.push("joiner"); return []; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(roles, "they just authored the org's identity — they are not joining it").to.deep.equal(["adopter"]);
    expect(shown).to.deep.equal(["adopter"]);
  });
});

/**
 * PROMPTS ARE THE SCREEN AN ADOPTER READS MOST (#204). They go to STDERR, which is why the
 * colour decision is passed in rather than read from stdout: the two streams are redirected
 * independently, and gating a prompt on the wrong one is how it stays plain in a terminal.
 */
describe("gov-work — the questions in colour (#204)", () => {
  // eslint-disable-next-line no-control-regex
  const strip = (s: string): string => s.replace(/\u001b\[[0-9;]*m/g, "");

  it("the role question: stripping the codes gives back exactly the plain form", () => {
    expect(roleQuestion(true).map(strip)).to.deep.equal([...roleQuestion(false)]);
    expect(roleQuestion(false)).to.deep.equal([...ROLE_QUESTION]);
  });

  it("the LETTER is what is coloured — it is what you have to find and type", () => {
    const coloured = roleQuestion(true);
    expect(coloured[2], "A. is marked").to.contain("\u001b[1;36mA.\u001b[0m");
    expect(coloured[2], "the sentence after it is not").to.contain("I am an ADOPTER");
    expect(strip(coloured[2]!)).to.contain("  A. I am an ADOPTER");
  });

  it("plain is the default, so a caller that has not been told stays plain", () => {
    expect(roleQuestion().join("")).to.not.contain("\u001b");
    expect(alreadyGovernedNotice("acme", ["acme/acme-gov"]).join("")).to.not.contain("\u001b");
  });

  it("the already-governed notice keeps its words when the colour goes", () => {
    const a = alreadyGovernedNotice("acme", ["acme/acme-gov"], true).map(strip);
    expect(a).to.deep.equal([...alreadyGovernedNotice("acme", ["acme/acme-gov"], false)]);
  });
});

// PRJ-121 intent 05, Item 4, ruling Q5 — `gov setup --join <github_org>/<repo>`: the joiner's machine path.
describe("gov-work — gov setup --join (no terminal)", () => {
  const silent = { prompt: async (q: string): Promise<string> => { throw new Error(`must not prompt: ${q}`); } };

  it("clones the named repo with gh, places it at ~/.gov/<slug>/gov_repo, registers it — asking nothing", async () => {
    const registered: string[] = [];
    const { w, out, acts } = io({ ...silent, cloneRepo: (n, d) => acts.push(`gh clone ${n} -> ${px(d)}`),
      register: (org, home) => { registered.push(`${org} ${px(home)}`); return { ok: true }; } });
    const code = await joinNamed(w, "Svayamtech/svm-prj-work");
    expect(code, out.join("\n")).to.equal(0);
    expect(acts[0]).to.equal("gh clone Svayamtech/svm-prj-work -> /tmp/boot/svm-prj-work");
    expect(registered).to.have.length(1);
    expect(out.join("\n")).to.match(/Joining /);
  });

  it("never offers to start work or open an upgrade pull request", async () => {
    let offered = 0;
    const { w } = io({ ...silent, reviewNow: async () => { offered++; return 0; }, openUpgradePr: () => { offered++; return 0; } });
    expect(await joinNamed(w, "Svayamtech/svm-prj-work")).to.equal(0);
    expect(offered).to.equal(0);
  });

  it("REFUSES a repo with no org-config.yaml — a joiner never founds an organization", async () => {
    let founded = 0;
    const { w, out, acts } = io({ ...silent, readIdentity: () => null, found: async () => { founded++; return JOINER; } });
    expect(await joinNamed(w, "acme/acme-gov")).to.equal(1);
    expect(founded, "the founding flow was never entered").to.equal(0);
    expect(out.join("\n")).to.match(/no org-config\.yaml/);
    expect(acts.some((a) => a.startsWith("place")), "nothing was placed").to.equal(false);
  });

  it("refuses a target that is not <github_org>/<repo>, before cloning anything", async () => {
    const { w, acts } = io(silent);
    expect(await joinNamed(w, "https://github.com/acme/acme-gov")).to.equal(2);
    expect(await joinNamed(w, "acme")).to.equal(2);
    expect(acts).to.deep.equal([]);
  });

  it("a home that already exists is reported, not overwritten", async () => {
    const { w, out, acts } = io({ ...silent, exists: () => true });
    expect(await joinNamed(w, "Svayamtech/svm-prj-work")).to.equal(1);
    expect(out.join("\n")).to.match(/already exists — register it instead/);
    expect(acts.some((a) => a.startsWith("place"))).to.equal(false);
  });
});

describe("gov-work — first run: the set-up milestone (#391)", () => {
  it("JOINING: the breadcrumb is advanced once, after the repository is registered and before the closing offer", async () => {
    const order: string[] = [];
    const { w } = io({
      register: () => { order.push("register"); return { ok: true }; },
      setupMilestone: async () => { order.push("milestone"); },
      reviewNow: async () => { order.push("review"); return 0; },
    });
    expect(await runFirstRun(w)).to.equal(0);
    expect(order).to.deep.equal(["register", "milestone", "review"]);
  });

  it("a failed clone never reaches the milestone — nothing is in place to report", async () => {
    let called = 0;
    const { w } = io({ clone: () => { throw new Error("no such repo"); }, setupMilestone: async () => { called++; } });
    expect(await runFirstRun(w)).to.equal(1);
    expect(called).to.equal(0);
  });
});

describe("F239 — the closing greeting (Policy Owner ruling 2026-12-11)", () => {
  it("says install is finished, to start with gov work, names the org, and ends with the Svayam mark", async () => {
    const { closingLines, SVAYAM_MARK } = await import("../../src/cli/next-steps.js");
    const j = closingLines({ role: "joiner", orgName: "Acme Corp", workspacePath: "/home/x/.gov/acme/gov_repo" });
    expect(j).to.include(" Install is now finished.");
    expect(j).to.include("  1. Always start your work with:  gov work");
    expect(j).to.include("  2. This ensures your work follows the policies Acme Corp has put in place.");
    expect(j.join("\n")).to.contain("gov knowledge propose <name>");
    expect(j.slice(-SVAYAM_MARK.length - 1, -1).map((l) => l.trim())).to.deep.equal(SVAYAM_MARK.map((l) => l.trim()));
    expect(j[j.length - 1]).to.match(/^=+$/);
    const a = closingLines({ role: "adopter", orgName: null, workspacePath: null });
    expect(a.join("\n")).to.contain("the policies your organization has put in place");
    expect(a.join("\n")).to.contain("gov app setup");
    expect(a.join("\n")).to.not.contain("Your workspace");
  });
});
