# SPDX-License-Identifier: MIT
# The joiner's checklist must describe the joiner (#197's finalStatus fix).
scenario "45 · the closing checklist follows the path actually walked"

REMOTE="$GIT_STUB_REMOTES/acme-gov"
make_gov_repo "$REMOTE" "acme" "ACME"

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

saw "the steps listed are the joiner's" "Joining — 1 more step"
never "not the founder's five sub-steps" "Create the governance repository at"
never "and not the agent-approval step, which is not theirs to make" "Choose which AI agents this organization allows"
