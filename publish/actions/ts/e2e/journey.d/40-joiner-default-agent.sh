# SPDX-License-Identifier: MIT
# SCENARIO 4 — a JOINER on a machine with nothing installed.
#
# The org has already decided everything; this person has to be carried from a bare shell
# to a working session without being asked to decide anything the org already settled.
# It is also the path an ADOPTER lands on when #197 finds their org already governed, so
# it has to end as finished as the adopter's does.
scenario "40 · joiner, org default agent, nothing installed"

REMOTE="$GIT_STUB_REMOTES/acme-gov"
make_gov_repo "$REMOTE" "acme" "ACME"
approve_agents "$REMOTE" "ibm-bob" "claude-code"
( cd "$REMOTE" && git add -A && git -c user.email=e@x -c user.name=e commit -qm agents )

drive "$(conv <<'C'
> Select \(A/B/C\)
< B
> Q1 - What is the Github Organization ID
C
)" gov     # the URL is answered below, once the scenario knows the path
info "first run: the role question is reached"
saw_re "the role question is asked FIRST — before anything only one role can answer" 'Select \(A/B/C\)'
saw "A is the adopter" "I am an ADOPTER"
saw "B is the joiner" "I am a JOINER"

# Now the same run, answered through.
new_world
REMOTE="$GIT_STUB_REMOTES/acme-gov"
make_gov_repo "$REMOTE" "acme" "ACME"
approve_agents "$REMOTE" "ibm-bob" "claude-code"
( cd "$REMOTE" && git add -A && git -c user.email=e@x -c user.name=e commit -qm agents )

drive "$(conv <<C
> Select \\(A/B/C\\)
< B
> Q1 - What is the Github Organization ID
< acme
> Q2 - What is the name of your org
< acme-gov
~ 120
> Install is now finished
> start work now
< n
C
)" gov

saw "it joins, and says whose org it is" "Joining acme."
saw_re "placed where every other tool looks, not where the shell happened to be" "✓ .*\.gov/acme/gov_repo, active on this machine"
exists "the workspace is really there (#209 discipline: prove, do not announce)" "$HOME/.gov/acme/gov_repo/org-config.yaml"
saw "the JOINER's closing screen, not the founder's" "If a rule gets in your way, propose a change"
never "and not a list of things they must not do" "Before inviting anyone, review the policies"
saw_re "#203 — it OFFERS the work rather than printing three steps to retype" "start work now"

info "the joiner is asked about their organization, not about plumbing"
# The clone URL used to be the question here, with "ask your governance administrator" as the
# fallback plan — a question about plumbing put to the person least likely to know the answer.
saw "the header says what joining does before asking anything" "Joining — 1 more step"
saw "and that nothing happens until both answers are in" "Nothing is cloned until both answers are in"
never "the clone URL is not asked for any more" "clone URL"
saw "Q1 asks for the organization" "Q1 - What is the Github Organization ID"
saw "Q2 asks for the repository by name" "Q2 - What is the name of your org"
info "and the closing block says what happened, in the joiner's terms"
saw "the repo is reported as CLONED, never created — a joiner made nothing" "cloning https://github.com/acme/acme-gov.git — nothing is created in your organization"
never_re "and 'created' never appears about their governance repo" "governance repo.*is created"
never "and ONE closing block, not four — the repeat of the same two paths is gone (PRJ-121 #12)" "Please note the final configuration"
never "nor a second \"Active org\" line after the checklist already showed it" "Active org →"
saw "with the workspace they will actually use" "Your projects:  ~/.gov/acme/projects"
