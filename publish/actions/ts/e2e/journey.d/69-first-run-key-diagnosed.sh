# SPDX-License-Identifier: MIT
# NO KEY → BOB STARTS INTERACTIVELY, AND THE BROWSER SIGN-IN COUNTS (PRJ-121 F196, Policy Owner ruling 2026-12-02).
#
# This scenario used to prove that gov EXPLAINED the dead end the 2026-09-14 walk hit:
#
#     → Handing ibm-bob the session-start protocol again.
#     Error: Bob API key is required. Set BOB_API_KEY environment variable.
#
# — and pointed at "Paste an API key". That was the double sign-in the Policy Owner hit on 2026-12-02: sign in
# through Bob's browser, be refused by `-p` (which takes only a key, seen on bob 2.1.0), and be asked for a key.
# The ruling removes the dead end instead of explaining it: with no key, gov starts `bob <protocol>`, an
# interactive session with the protocol as its first message, where Bob shows its licence screen and its own
# browser sign-in. One launch; no handover; no key prompt.
scenario "69 · no key: Bob starts interactively with the protocol, signed in once (F196, 2026-12-02)"

REMOTE="$GIT_STUB_REMOTES/acme-gov"
make_gov_repo "$REMOTE" "acme" "ACME"
approve_agents "$REMOTE" "ibm-bob"
( cd "$REMOTE" && git add -A && git -c user.email=e@x -c user.name=e commit -qm agents )

cat > "$WORLD/bin/curl" <<EOF
#!/usr/bin/env bash
case "\$*" in
  *bob.ibm.com/download/bobshell.sh*)
    printf 'cp %s %s/bin/bob && chmod +x %s/bin/bob\n' "$HERE/stub/agent-double" "$WORLD" "$WORLD" ;;
  *) exit 1 ;;
esac
EOF
chmod +x "$WORLD/bin/curl"

# BOTH GATES ARMED, the walk's shape: licence not yet accepted, and no key because the person chose the browser.
# The double refuses both only in `-p` mode, as bob 2.1.0 does.
export AGENT_DOUBLE_LICENCE="$WORLD/bob-licence-accepted"
export AGENT_DOUBLE_NEEDS_KEY="BOB_API_KEY"
rm -f "$AGENT_DOUBLE_LICENCE"
unset BOB_API_KEY

export GH_STUB_LOGIN=acme GH_STUB_BOARDS="9:Infra"
fake_joined_project "$HOME/.gov/acme/projects/PRJ-9-infra" "acme-gov"

drive "$(conv <<C
> Select \\(A/B/C\\)
< B
> Q1 - What is the Github Organization ID
< acme
> Q2 - What is the name of your org
< acme-gov
~ 180
> start work now
< n
C
)" gov

: > "$AGENT_DOUBLE_LOG"
drive "$(conv <<'C'
~ 240
> Proceed\? \(y/N\)
< y
# EVERY APPROVED AGENT, INSTALLED OR NOT (2026-10-08): the picker lists it, Enter or 1 picks it, and an
# agent that is not here is offered the install.
> Choose \[1\]
< 1
# F237: the agent has two ways (terminal, and its IDE or VS Code) — Enter takes the terminal.
> Choose how \[1/2\]
<
> Install IBM Bob now
< y
# D1 (2026-10-13): IBM's script is UNPINNED like Cursor's — gov shows its URL and sha256 and asks.
> Run this script
< y
# 3 = Skip for now. The walk's person took the browser route, which in a container amounts to
# the same thing: no key reaches the agent.
> Choose \[1-3\]
< 3
~ 120
> $
C
)" gov work --project=infra

info "one launch, interactive, carrying the protocol"
ran "Bob was started with the protocol as its first message" "arg1=Run the session-start protocol"
not_ran "and never in the key-only one-shot mode" "arg1=-p"
exists "the licence was settled in that same interactive session" "$AGENT_DOUBLE_LICENCE"

info "what it must NOT do"
never_says "no handover loop" "Handing ibm-bob the session-start protocol again"
never_says "no key demanded after a browser sign-in" 'choose "Paste an API key"'
never "no secret is ever echoed" "sk-"
