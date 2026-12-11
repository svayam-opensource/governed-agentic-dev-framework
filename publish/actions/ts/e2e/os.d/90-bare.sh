# SPDX-License-Identifier: MIT
# SCENARIO 1 — the target is bland and has nothing.
#
# No Node, no gov, no workspace, no profile edit. This is the only shape in which the
# installer's own decisions are visible: where Node goes, whether the PATH edit lands in the
# profile this shell reads, and whether `gov` is reachable from a terminal opened tomorrow.
scenario "90 · bare machine — install.sh from nothing (${OS_TIER_LABEL})"

info "before: nothing of ours is on this machine"
absent "no private Node" "$HOME/.local/share/gov/node"
absent "no gov on PATH" "$HOME/.local/bin/gov"

# GOV_PKG is the tester's override (docs/testing-the-adopter-path.md): the same route an
# adopter walks, carrying a different parcel. GOV_YES answers the per-step confirmations;
# the final "Continue now?" reads /dev/tty directly, so the driver answers that one.
drive "$(conv <<'C'
~ 180
# `install.sh` hands over to `gov doctor --fix`, which asks its OWN consent before running
# five commands as root. Not answering it deadlocked the first run for ten minutes: expect
# waited for a later prompt while gov waited for this one.
#
# The answer is NO, deliberately. install.sh's job — Node, the PATH edit, gov itself — is
# done by this point and is what these assertions are about. What comes after is
# `sudo dnf install git`, `sudo dnf install gh`, and then `gh auth login`, which is the one
# step #196 records as impossible to delegate to anybody. A scenario that cannot finish is
# not a scenario; the fix ITINERARY is asserted instead, which is the screen that matters.
> Do you want to continue \(y/N\)\?
< n
> Continue now\? \[Y/n\]
< n
C
)" env GOV_PKG=/work/gov.tgz GOV_YES=1 bash /src/install.sh

info "what the installer did"
exists "#186 — Node is installed PRIVATELY, not over the machine's own" "$HOME/.local/share/gov/node/bin/node"
saw "and it says so rather than leaving it to be discovered" "Step 1 — Install Node"

# HOW gov BECAME REACHABLE IS THE INSTALLER'S CHOICE, and it differs by distro — which is
# the whole reason this tier runs on four of them.
#
#   Rocky, Fedora   ~/.local/bin is on PATH out of the box, so `link_into_path` writes the
#                   wrapper there and gov works in the shell you are standing in.
#   Debian slim     it is not, so that returns 1 and install.sh falls back to the profile
#                   edit — correctly, and it says so: "This shell was started before gov was
#                   installed… source ~/.profile".
#
# Asserting the wrapper's PATH was asserting Rocky's answer on every machine. The OUTCOME is
# what an adopter cares about, and it is asserted below in a new login shell.
if [ -x "$HOME/.local/bin/gov" ]; then
  pass "gov is linked into ~/.local/bin — already on PATH here, so it works without a new terminal"
elif [ -x /usr/local/bin/gov ] && grep -qF "# added by the gov installer" /usr/local/bin/gov; then
  # Q23 A (2026-11-21): installing as root (or with a writable /usr/local/bin) links there.
  pass "gov is linked into /usr/local/bin — on every shell's PATH, so it works without a new terminal"
else
  info "no wrapper: ~/.local/bin is not on PATH on this image, so install.sh edited the profile"
  says "and it SAYS the current shell does not know about it yet" "This shell was started before gov was installed"
fi

info "#186 — the claim is proved, not announced"
in_a_new_login_shell "gov --version" \
  && pass "gov runs in a NEW login shell — the terminal an adopter opens tomorrow" \
  || fail "gov is not runnable in a fresh login shell"
# #211 — install.sh no longer PREPENDS gov's Node to the profile. On rocky and fedora the profile
# is untouched (the wrapper carries its own Node), so a bare machine has no `node` in a login
# shell; on debian and ubuntu the folder is APPENDED, so the login shell finds it, last. Scenario
# 93 gives the machine a Node of its own and asserts that it keeps precedence on every image.
if in_a_new_login_shell "node --version"; then
  info "#211 — no wrapper on this image, so gov's Node folder is appended to the profile"
  grep -q "gov installer" "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.profile" 2>/dev/null \
    && pass "the profile edit is present and marked, so it can be found and removed" \
    || fail "PATH was changed with nothing in the profile to show for it"
else
  pass "#211 — the profile is untouched; gov runs through its wrapper"
fi

info "#204 / #186 — the consent screen, on a machine that really is missing both"
# F239 (Policy Owner, 2026-12-11): no doctor table and no preamble — one "gov will run:" list, grouped by install step.
saw "it says what it would run" "gov will run:"
saw "grouped under the install step that needs it" "Step 3 — Install git:"
# THE SHAPE, NOT THE SPELLING. These asserted `sudo dnf install -y git` on every image, which
# is Rocky's answer written down as if it were everyone's — the same distro-blindness the tier
# exists to catch in gov. What must be true everywhere is that the plan names a command for
# each missing thing; WHICH command is the package manager's business.
#
# AND THE PLAN'S OWN LINES, flags and all. `install (-y )?gh` was written before the plan went quiet (`dnf install
# -y -q gh`, 14a94f6: a ~350-line dnf transcript scrolled the consented plan away) and stopped matching. Its git
# twin was passing on the doctor's hint ("git: not found — install git"), not on the plan. A numbered plan step that
# installs the package, with whatever flags the manager takes, is the claim (F239: the plan lines are indented under their Step, no longer numbered).
saw_re "the plan names a command that installs git" "^ +(sudo )?[a-z-]+ (install|add|-S)( -[-a-zA-Z]+)* git[[:space:]]*$"
saw_re "and one that installs gh" "^ +(sudo )?[a-z-]+ (install|add|-S)( -[-a-zA-Z]+)* (gh|github-cli)[[:space:]]*$"
saw "and the sign-in only a person can do" "gh auth login"
saw "and the identity a fresh git does not have" "git config --global"

# ONE REAL DIFFERENCE, ASSERTED AS A DIFFERENCE. Fedora carries the GitHub CLI in its own
# repositories; Rocky does not, and needs GitHub's added first. That distinction produced
# three of the nine defects #186 closed, so it is worth holding rather than smoothing over.
case "$OS_TIER_LABEL" in
  rocky)  saw "Rocky needs GitHub's repository added first" "cli.github.com/packages/rpm/gh-cli.repo" ;;
  fedora) never "Fedora ships gh itself — no third-party repository is added" "gh-cli.repo" ;;
  *)      info "apt distros: gh comes from the archive, or the note says what to do when it does not" ;;
esac

info "the checklist tells the truth about a machine with no git and no gh"
says "it ends by naming the organization step, not by stopping" "Next: your organization"
never "nothing claims to be finished while steps remain" "everything on this machine is done"
