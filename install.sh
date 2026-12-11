#!/usr/bin/env bash
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
#
# gov bootstrap installer — macOS and Linux.
#
#   curl -fsSL <GOV_INSTALL_URL> -o install.sh && bash install.sh   # the URL is one constant, defined below
#
# Fetch, then run. `curl -fsSL <url> | bash` hides a failed download: curl writes nothing, bash
# runs an empty script and exits 0, and the pipeline reports success (docs/installing.md).
#
# WHY THIS EXISTS. `gov` runs on Node 24, so it cannot install Node 24 — the whole
# class of first-run failure happens before `gov` exists to help. Three of them,
# all reported by real adopters on their first command (#186):
#
#   1. `npm WARN EBADENGINE` on Node 16 — a warning, not a gate. npm installs
#      anyway and `gov` fails later, far from the cause.
#   2. `EACCES … mkdir '/usr/local/lib/node_modules'` — the global npm prefix is
#      a system directory the user cannot write.
#   3. On RHEL 9, `dnf install nodejs` refuses: the distro's Node 16 is a module
#      stream that `npm` depends on, so the two cannot coexist.
#
# All three vanish under one decision: DO NOT TOUCH THE SYSTEM. Node is fetched
# from nodejs.org as a tarball and unpacked under the user's home directory. No
# package manager, no sudo, no conflict with whatever the distro shipped.
#
# DEPENDENCIES ARE DELIBERATELY curl + tar. A version manager (fnm, nvm) would be
# the idiomatic choice, but fnm's own installer needs `unzip`, which minimal RHEL
# and Debian images do not have — reintroducing exactly the "install this first"
# problem this script exists to remove. `curl` and `tar` are present everywhere
# this script can plausibly run.

set -euo pipefail

NODE_MAJOR=24
# Overridable so a pre-release build can be tested through the SAME path an adopter
# takes, rather than through a different one that proves less: GOV_PKG=/path/to.tgz
# or GOV_PKG='@svayam-opensource/gov@next'.
GOV_PKG="${GOV_PKG:-@svayam-opensource/gov}"
# THE REGISTRY THAT PACKAGE COMES FROM. Empty on a released install — npm uses the adopter's
# own default, which is what an adopter wants and what prod must never override.
#
# Non-prod install sites set it, because build-once-promote publishes a new version to the
# DEV registry FIRST and only moves it to the public one on promotion. Without this, gov-dev
# could only ever install the released client — i.e. the code a dev change just replaced —
# and a walk against it would pass while testing the wrong binary.
#
# Scoped to this one npm call: no `npm config set`, nothing written to the adopter's ~/.npmrc.
GOV_REGISTRY="${GOV_REGISTRY:-}"
GOV_HOME="${GOV_INSTALL_DIR:-$HOME/.local/share/gov}"
NODE_DIR="$GOV_HOME/node"
# A NODE ARCHIVE ALREADY ON DISK, for a machine that cannot reach nodejs.org.
#
# Air-gapped and proxied networks are the real case: today this script dies with "check your
# network or proxy" and there is nothing the adopter can do about it except give up. Point this
# at a node-v24.*-<plat>.tar.gz they brought with them and the install completes offline.
#
# DELIBERATELY A FILE PATH, NEVER A URL (#201). An env var that could redirect where a runtime
# is fetched FROM is a supply-chain surface; one that can only name a file already on this
# machine is not — the archive is something the person already has and chose. It is checked for
# existence, announced on screen so it is never a silent substitution, and the unpacked result
# still has to run `node -v` before anything is claimed.
GOV_NODE_TARBALL="${GOV_NODE_TARBALL:-}"

# WHERE THIS SCRIPT IS SERVED FROM — one constant, because it is printed back to the adopter
# and a URL living in two places drifts.
#
# NOT FINAL. Two things are wrong with it and only one is cosmetic:
#   · it pins `main`, so an adopter gets whatever is on main at that instant, including a
#     half-merged change. A tag or a release branch belongs here (#201 discipline applies to
#     our own artefact, not only to vendors').
#   · raw.githubusercontent.com is not an address anyone can say out loud or type from memory.
# A short vanity host redirecting to a TAGGED raw URL fixes both without new infrastructure.
GOV_INSTALL_URL="${GOV_INSTALL_URL:-https://raw.githubusercontent.com/svayam-opensource/governed-agentic-dev-framework/main/install.sh}"

# ── output ────────────────────────────────────────────────────────────────────
# TWO COLOURS (PRJ-121 F239, Policy Owner ruling 2026-12-11). Orange for gov's own voice — step headings, the
# ✓ · ! marks, the ending; cyan ONLY for a question or instruction to the person (▶). Everything else is the
# terminal's own colour; red is kept for an error. Replaces F233's blue ▶ and the green/cyan/yellow marks.
# TERM=dumb is the terminal saying what NO_COLOR says on the person's behalf (#204). Both are
# obeyed; neither is a preference to override.
if [ -t 1 ] && [ -z "${NO_COLOR:-}" ] && [ "${TERM:-}" != "dumb" ]; then
  B=$'\033[1m'; DIM=$'\033[2m'; RED=$'\033[31m'; RST=$'\033[0m'
  MARK=$'\033[38;5;208m'; HEAD=$'\033[1;38;5;208m'; ASK=$'\033[1;36m'
else
  B=""; DIM=""; RED=""; RST=""; MARK=""; HEAD=""; ASK=""
fi
# Display a path with $HOME shortened to ~. Written as a function because
# "${p/#$HOME/\~}" keeps the backslash in bash and prints a literal \~.
tilde() { case "$1" in "$HOME"/*) printf '~%s' "${1#"$HOME"}" ;; *) printf '%s' "$1" ;; esac; }
say()  { printf '%s\n' "$*"; }
# A NAMED PHASE, SET OFF BY BLANK LINES (#204). It was `==> title` inline, in output dense
# enough that the five-minute browser sign-in arrived with nothing before it — which is how
# the PATH reminder went unread in #186. The blank lines belong to the phase, so no caller
# has to remember them.
step() { printf '\n%s%s%s\n\n' "$HEAD" "$*" "$RST"; }
# TWO MARKS, TWO MEANINGS. The arrow is under way or informational; the tick is a fact that is
# now true. One mark doing both jobs gave the eye nothing to sort by.
info() { printf '  → %s\n' "$*"; }
ok()   { printf '  %s✓%s %s\n' "$MARK" "$RST" "$*"; }
skip() { printf '  %s·%s %s %s(already present)%s\n' "$DIM" "$RST" "$*" "$DIM" "$RST"; }
warn() { printf '  %s!%s %s\n' "$MARK" "$RST" "$*"; }
die()  { printf '\n%serror:%s %s\n' "$RED" "$RST" "$*" >&2; exit 1; }
# YOU DO THIS NOW (PRJ-121 F233; colour per F239 2026-12-11). A line that asks the person to act — answer, run,
# open — is cyan with a cyan ▶, the only cyan on screen. Commands inside it are bold:
# write them with cmd, which returns to cyan afterwards. No colour without a terminal or with NO_COLOR (above).
act()  { printf '  %s▶ %s%s\n' "$ASK" "$*" "$RST"; }
cmd()  { printf '%s%s%s%s' "$B" "$1" "$RST" "$ASK"; }

# SHA-256 OF A FILE, on whatever this machine happens to have.
#
# Three spellings because there is no one command: coreutils gives `sha256sum` (every Linux image
# gov supports), macOS gives `shasum` and no sha256sum, and `openssl` covers the rest. Returns
# non-zero if none exist, and the caller treats that as a hard failure rather than as "unverified" —
# a check that quietly does not run is worse than no check, because the output still looks clean.
sha256_of() {
  if   command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'
  elif command -v shasum    >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'
  elif command -v openssl   >/dev/null 2>&1; then openssl dgst -sha256 "$1" | awk '{print $NF}'
  else return 1
  fi
}

# Run something slow with a spinner, so silence never looks like a hang.
#
# A tester watched `npm install -g` for half a minute with nothing on screen and
# wondered whether to press Ctrl-C. Silence is indistinguishable from a stall, and
# a person who cannot tell the difference will eventually guess wrong — the one
# outcome an installer must not invite. Output is captured and shown only on
# failure, so the spinner is not fighting a wall of npm text.
spin() {
  local msg="$1"; shift
  local log; log="$(mktemp)"
  local rc=0
  if [ ! -t 1 ]; then                       # no terminal: no animation, just say it
    printf '  → %s… ' "$msg"
    # `|| rc=$?` matters under `set -e`: a bare failing command would end the whole
    # script HERE, silently, with the log still unread — the reader sees the prompt
    # come back and nothing else.
    "$@" >"$log" 2>&1 || rc=$?
    if [ $rc -eq 0 ]; then printf 'done\n'; rm -f "$log"; return 0; fi
    printf 'failed\n'; cat "$log" >&2; rm -f "$log"; return $rc
  fi
  "$@" >"$log" 2>&1 &
  local pid=$! i=0 t0 secs
  t0=$(date +%s)
  local frames='|/-\'
  while kill -0 "$pid" 2>/dev/null; do
    secs=$(( $(date +%s) - t0 ))
    # The elapsed seconds are the point, not the spinner. A spinner says "a program
    # is running"; a rising count says "it has been running for 12 seconds, and this
    # is normal" — which is what a person weighing Ctrl-C actually needs to know.
    printf '\r  %s %s (%ss) ' "${frames:i++%4:1}" "$msg" "$secs"
    sleep 0.2
  done
  wait "$pid" || rc=$?
  secs=$(( $(date +%s) - t0 ))
  if [ $rc -eq 0 ]; then
    printf '\r  %s✓%s %s (%ss)%s\n' "$MARK" "$RST" "$msg" "$secs" "                    "; rm -f "$log"; return 0
  fi
  printf '\r  %s✗%s %s%s\n' "$RED" "$RST" "$msg" "                    "; cat "$log" >&2; rm -f "$log"; return $rc
}

# Is there a terminal we can ASK on? Testing `-e /dev/tty` is not enough: inside a
# container without a controlling terminal the path exists and opening it still
# fails with "No such device or address". Open it and see.
have_tty() { (exec 3</dev/tty) 2>/dev/null; }

# Ask a yes/no question on the controlling terminal, defaulting to yes.
#
# Reads /dev/tty, not stdin: under `curl … | bash` this script IS stdin, so a
# `read` there would swallow the rest of the script rather than the answer.
# With no terminal (CI, a provisioning run) it proceeds — someone who invoked an
# installer non-interactively has already answered — but it says so.
confirm() {
  local q="$1" ans
  if [ "${GOV_YES:-}" = "1" ]; then return 0; fi
  if ! have_tty; then
    say "  ${DIM}(no terminal to ask on — continuing)${RST}"
    return 0
  fi
  printf '  %s▶ %s [Y/n] : %s' "$ASK" "$q" "$RST" > /dev/tty
  read -r ans < /dev/tty || ans=""
  case "$ans" in [nN]|[nN][oO]) return 1 ;; *) return 0 ;; esac
}

# Is there a terminal we can ASK on? Testing `-e /dev/tty` is not enough: inside a
# container without a controlling terminal the path exists and opening it still
# fails with "No such device or address". Open it and see.

# ── platform ──────────────────────────────────────────────────────────────────
detect_platform() {
  local os arch
  case "$(uname -s)" in
    Linux)  os=linux ;;
    Darwin) os=darwin ;;
    *) die "unsupported operating system: $(uname -s). On Windows, use install.ps1 in PowerShell." ;;
  esac
  case "$(uname -m)" in
    x86_64|amd64)  arch=x64 ;;
    arm64|aarch64) arch=arm64 ;;
    *) die "unsupported CPU architecture: $(uname -m). Node 24 is published for x64 and arm64 only." ;;
  esac
  printf '%s-%s' "$os" "$arch"
}

need() { command -v "$1" >/dev/null 2>&1; }

# Node's own major version, or 0 when absent/unreadable.
node_major() {
  need node || { echo 0; return; }
  node -e 'process.stdout.write(String(process.versions.node.split(".")[0]))' 2>/dev/null || echo 0
}

# ── the shell profile we append PATH to ───────────────────────────────────────
profile_file() {
  case "$(basename "${SHELL:-/bin/bash}")" in
    zsh)  printf '%s/.zshrc'  "$HOME" ;;
    bash) if [ "$(uname -s)" = "Darwin" ]; then printf '%s/.bash_profile' "$HOME"; else printf '%s/.bashrc' "$HOME"; fi ;;
    *)    printf '%s/.profile' "$HOME" ;;
  esac
}

MARKER="# added by the gov installer"
# A file this installer wrote (it carries MARKER) — a wrapper, never the gov it should point at.
is_installer_wrapper() { [ -f "$1" ] && grep -qF "$MARKER" "$1" 2>/dev/null; }

# Is this directory ALREADY on the running shell's PATH?
on_path() { case ":$PATH:" in *":$1:"*) return 0 ;; *) return 1 ;; esac; }

# A child process cannot change its parent shell's PATH — that is an operating
# system rule, not an oversight, and it is why every installer ends by telling you
# to open a new terminal.
#
# But it can put the command somewhere the parent shell is ALREADY looking.
# ~/.local/bin is on PATH by default on Fedora, RHEL, Rocky and most Debian
# derivatives. When it is, a symlink there means `gov` works in the shell you are
# standing in, with nothing to source and nothing to reopen.
#
# THE PROFILE IS THE LAST RESORT, AND IT IS APPENDED TO — NEVER PREPENDED (#211, Q13 B).
#
# The PATH line used to PREPEND gov's private Node, on every machine, even where the wrapper
# above had just been proven to work. From the next terminal on, `node` meant gov's Node and
# not the one the person had installed — after this script had told them it was "leaving it
# alone". So: directories are only COLLECTED while installing (need_on_path), and once gov is
# in place exactly one of two things happens —
#
#   · the ~/.local/bin wrapper is proven → no profile is touched at all;
#   · otherwise → ONE line is appended, last in the file, so whatever was on PATH before keeps
#     precedence, and one line on screen names the file.
PATH_DIRS=()
need_on_path() { PATH_DIRS+=("$1"); }

append_to_path() {
  local prof dir missing=()
  prof="$(profile_file)"
  touch "$prof"
  for dir in "$@"; do
    grep -Fq "$dir" "$prof" 2>/dev/null || missing+=("$dir")
  done
  if [ ${#missing[@]} -eq 0 ]; then
    skip "PATH entry in $(tilde "$prof")"
  else
    local joined; joined="$(IFS=:; printf '%s' "${missing[*]}")"
    { printf '\n%s\n' "$MARKER"; printf 'export PATH="$PATH:%s"\n' "$joined"; } >> "$prof"
    ok "added gov to your PATH: one line appended to the end of $(tilde "$prof")"
  fi
  PROFILE_TOUCHED="$prof"
}

# A WRAPPER for gov: puts gov's Node first for its own invocation only, and hands over.
write_wrapper() {
  local dir="$1" target="$2"
  # NEVER WRAP A WRAPPER (PRJ-121 F230). A wrapper whose target is itself, or another wrapper
  # this installer wrote, exec's in a circle and every `gov` after it hangs for ever — the
  # installer included, at its own "prove it" step below. Refuse; the caller falls back.
  [ -n "$target" ] || return 1
  [ "$target" = "$dir/gov" ] && return 1
  [ -e "$dir/gov" ] && [ "$target" -ef "$dir/gov" ] && return 1
  is_installer_wrapper "$target" && return 1
  mkdir -p "$dir" || return 1

  # A SYMLINK IS NOT ENOUGH, and claiming otherwise is worse than saying nothing.
  # The `gov` npm ships is a script whose shebang is `#!/usr/bin/env node`. Link it
  # somewhere on PATH and the shell finds `gov` — then fails with
  # `env: 'node': No such file or directory` (or runs it on the machine's own, older
  # Node), because gov's Node is not on the PATH of the shell that started it. Found
  # but unrunnable is a worse answer than not found.
  #
  # So: a small wrapper that puts gov's Node on PATH for its own invocation and hands
  # over. Self-contained, no sourcing, and nothing outside gov's own process changes.
  {
    printf '#!/bin/sh\n'
    printf '%s\n' "$MARKER"
    printf 'PATH="%s:$PATH"; export PATH\n' "$NODE_DIR/bin"
    printf 'exec "%s" "$@"\n' "$target"
  } > "$dir/gov" || return 1
  chmod +x "$dir/gov" || return 1

  # Prove it, rather than announce it.
  if ! "$dir/gov" --version >/dev/null 2>&1; then
    rm -f "$dir/gov"
    return 1
  fi
  return 0
}

# THE gov npm just installed — never a wrapper (PRJ-121 F230, Policy Owner ruling 2026-12-10).
# `command -v gov` is the wrong question on a machine installed before: ~/.local/bin comes first
# on PATH, so it answers with the wrapper the LAST install wrote, and a wrapper pointed at itself
# loops for ever. Seen twice on the Policy Owner's Mac (2026-12-09, 2026-12-10): every reinstall
# over a working wrapper hung at "Installing gov client". So: npm's own global bin first, then
# the first `gov` on PATH that this installer did not write.
real_gov_bin() {
  local prefix p d
  prefix="$(npm prefix -g 2>/dev/null || true)"
  if [ -n "$prefix" ]; then
    for p in "$prefix/bin/gov" "$prefix/gov"; do
      [ -x "$p" ] && ! is_installer_wrapper "$p" && { printf '%s\n' "$p"; return 0; }
    done
  fi
  local IFS=:
  for d in $PATH; do
    [ -n "$d" ] || continue
    p="$d/gov"
    [ -x "$p" ] && ! is_installer_wrapper "$p" && { printf '%s\n' "$p"; return 0; }
  done
  return 1
}

# Is this a `gov` we may (over)write — absent, or one this installer wrote before (it carries MARKER)?
# Someone else's `gov` in a shared folder is left alone.
ours_or_absent() {
  local f="$1/gov"
  [ ! -e "$f" ] && return 0
  grep -qF "$MARKER" "$f" 2>/dev/null
}

# A folder ALREADY on this shell's PATH that we can write without asking for a password: the
# person's own ~/.local/bin first, then /usr/local/bin — on every shell's PATH, and writable when
# installing as root (a server, a container) or on a Mac whose /usr/local belongs to the person.
# Either way `gov` works in the shell the person is standing in: nothing to source, nothing to
# reopen. (A `curl … | bash` installer runs in a CHILD shell, so sourcing a profile here could
# never reach the person's shell — Policy Owner ruling Q23 A, 2026-11-21.) No sudo, ever.
link_into_path() {
  local target="$1" dir
  for dir in "$HOME/.local/bin" "/usr/local/bin"; do
    on_path "$dir" || continue
    if [ "$dir" = "/usr/local/bin" ]; then
      [ -d "$dir" ] && [ -w "$dir" ] || continue
    fi
    ours_or_absent "$dir" || continue
    write_wrapper "$dir" "$target" || continue
    IMMEDIATELY_USABLE=1
    ok "linked into $(tilde "$dir"), which is already on your PATH"
    return 0
  done
  return 1
}

# How gov stays reachable after this script exits — the wrapper when it can be proven, the
# profile (appended) when it cannot.
make_reachable() {
  local gov_bin="$1"
  [ -n "$gov_bin" ] && link_into_path "$gov_bin" && return 0
  [ ${#PATH_DIRS[@]} -gt 0 ] || return 0
  # The profile route. gov's own Node goes LAST on PATH, so a machine with an older Node keeps
  # it — and `gov` itself must not be run by that older Node. So the wrapper goes to a folder
  # of gov's own, which is appended ahead of the Node folder.
  if [ -n "$gov_bin" ] && write_wrapper "$GOV_HOME/bin" "$gov_bin"; then
    PATH_DIRS=("$GOV_HOME/bin" "${PATH_DIRS[@]}")
  fi
  append_to_path "${PATH_DIRS[@]}"
}

# ── steps ─────────────────────────────────────────────────────────────────────
install_node() {
  local plat="$1" have; have="$(node_major)"

  if [ "$have" -ge "$NODE_MAJOR" ] 2>/dev/null; then
    skip "Node $(node -v)"
    return
  fi
  if [ -x "$NODE_DIR/bin/node" ]; then
    local mine; mine="$("$NODE_DIR/bin/node" -v 2>/dev/null || echo "")"
    if [ -n "$mine" ]; then
      skip "Node $mine (installed here previously)"
      export PATH="$NODE_DIR/bin:$PATH"
      need_on_path "$NODE_DIR/bin"
      return
    fi
  fi

  if [ "$have" -gt 0 ]; then
    warn "Node v$have is installed and too old — leaving it alone and installing Node $NODE_MAJOR alongside it"
  fi

  need curl || die "curl is required to download Node. Install curl, then re-run this script."
  need tar  || die "tar is required to unpack Node. Install tar, then re-run this script."

  # ASK, even though nothing outside this user's home is touched.
  #
  # It is a 50 MB download and a new directory in someone's home folder. That it is
  # reversible with one `rm -rf` is a reason the answer is usually yes, not a reason
  # to skip the question — and a person who has just piped a script from the
  # internet into their shell is owed the chance to see what it intends before it
  # does it.
  say ""
  if [ "$have" -gt 0 ]; then
    say "  ${HEAD}Step 1 — Node $NODE_MAJOR or newer is required${RST}, and this machine has v$have."
    say "  gov will install Node $NODE_MAJOR into $(tilde "$NODE_DIR") and leave your"
    say "  existing Node exactly where it is. About 50 MB. No sudo, nothing system-wide."
  else
    say "  ${HEAD}Step 1 — Node $NODE_MAJOR is required and is not installed.${RST}"
    say "  gov will install it into $(tilde "$NODE_DIR") — about 50 MB."
    say "  Nothing outside your home folder is touched, and sudo is never used."
  fi
  say ""
  confirm "Install Node $NODE_MAJOR?" || die "Stopped at your request. Nothing was installed.
  If you would rather install Node $NODE_MAJOR yourself, do that and re-run this script — it will skip this step."

  step "Installing Node $NODE_MAJOR for $plat"
  local listing file url tmp
  tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' RETURN
  if [ -n "$GOV_NODE_TARBALL" ]; then
    # Named a file that is not there? Say so and stop. Falling back to the network would be a
    # silent substitution of the thing the adopter explicitly asked for, and on an air-gapped
    # machine it would fail a second later with a misleading message about the network.
    [ -f "$GOV_NODE_TARBALL" ] \
      || die "GOV_NODE_TARBALL is set but there is no file there:
    $GOV_NODE_TARBALL
  Point it at a node-v${NODE_MAJOR}.*-${plat}.tar.gz, or unset it to download from nodejs.org."
    info "using the Node archive you provided, not downloading: $GOV_NODE_TARBALL"
    cp "$GOV_NODE_TARBALL" "$tmp/node.tar.gz" \
      || die "could not read $GOV_NODE_TARBALL — check the path and its permissions"

    # AN ARCHIVE YOU SUPPLIED IS NOT CHECKED AGAINST THE NETWORK, and the output says which.
    #
    # The reason GOV_NODE_TARBALL exists is a machine that cannot reach nodejs.org, so fetching
    # SHASUMS256.txt to verify it would defeat the point and fail on exactly the machines that need
    # it. Set GOV_NODE_SHA256 to have it checked; leave it unset and the hash is PRINTED rather than
    # silently skipped, so it can be compared by hand and so the output never implies a check that
    # did not happen.
    supplied_sha="$(sha256_of "$tmp/node.tar.gz")" \
      || die "no sha256 tool on this machine (looked for sha256sum, shasum, openssl)."
    if [ -n "${GOV_NODE_SHA256:-}" ]; then
      [ "$supplied_sha" = "$GOV_NODE_SHA256" ] || die "CHECKSUM MISMATCH on the archive you supplied.
    expected  $GOV_NODE_SHA256
    actual    $supplied_sha
  Nothing was unpacked."
      ok "checksum verified against GOV_NODE_SHA256: ${supplied_sha}"
    else
      warn "not verified — no GOV_NODE_SHA256 given. sha256 is ${supplied_sha}"
    fi
  else
    # RETRY BEFORE BLAMING THE NETWORK.
    #
    # Both of these used to fail on the first blip and say "check your network or proxy" — bad
    # advice for a transient 429 or a dropped TLS handshake, and it aborts an install that would
    # have worked a second later. nodejs.org rate-limits repeated fetches, which is ordinary on a
    # shared or NAT'd connection and reliable in CI: the OS tier hit it four times in one run.
    #
    # `--retry-all-errors` is the part that matters — plain `--retry` ignores connection failures
    # and 4xx, which is most of what actually happens here.
    spin "asking nodejs.org which version is current" \
      bash -c "curl -fsSL --retry 4 --retry-delay 2 --retry-all-errors 'https://nodejs.org/dist/latest-v${NODE_MAJOR}.x/' -o '$tmp/listing.html'" \
      || die "could not reach nodejs.org after several tries — check your network or proxy"
    listing="$(cat "$tmp/listing.html")"
    # .tar.gz, not .tar.xz: minimal RHEL and Debian images ship tar without the xz
    # helper binary, and the failure is an opaque "xz: Cannot exec". gzip is built
    # into every tar that can run here. The extra few megabytes are worth it.
    file="$(printf '%s' "$listing" | grep -o "node-v${NODE_MAJOR}\.[0-9.]*-${plat}\.tar\.gz" | head -1)"
    [ -n "$file" ] || die "no Node $NODE_MAJOR build published for $plat"
    url="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x/$file"

    info "downloading ${file} (about 50 MB)"
    curl -fSL --progress-bar --retry 4 --retry-delay 2 --retry-all-errors "$url" -o "$tmp/node.tar.gz" \
      || die "download failed after several tries: $url"

    # VERIFY WHAT IS ABOUT TO BE UNPACKED AND RUN (#205).
    #
    # This script downloads a 50 MB archive over the network and then executes what is inside it.
    # nodejs.org publishes SHASUMS256.txt beside every release for exactly this, and until now it
    # was not read. Fetched from the same directory as the archive, so it pins the file we actually
    # took rather than some other build of the same version.
    #
    # NOT a supply-chain proof on its own: whoever could substitute the archive could substitute the
    # checksum file with it. It does catch the case that actually happens — a truncated or corrupted
    # download, a proxy that served something else, a mirror that is stale — and it is the
    # precondition for the signature check that comes next (SHASUMS256.txt.asc, which needs the Node
    # release keyring; deliberately a separate step).
    spin "verifying the download against nodejs.org's checksums" \
      bash -c "curl -fsSL --retry 4 --retry-delay 2 --retry-all-errors 'https://nodejs.org/dist/latest-v${NODE_MAJOR}.x/SHASUMS256.txt' -o '$tmp/SHASUMS256.txt'" \
      || die "could not fetch nodejs.org's checksums after several tries.
  The Node archive downloaded but cannot be verified, so it will not be unpacked."

    expected="$(awk -v f="$file" '$2 == f { print $1; exit }' "$tmp/SHASUMS256.txt")"
    [ -n "$expected" ] || die "nodejs.org's SHASUMS256.txt does not list ${file}.
  Refusing to unpack an archive that cannot be checked."

    actual="$(sha256_of "$tmp/node.tar.gz")" \
      || die "no sha256 tool on this machine (looked for sha256sum, shasum, openssl).
  Install one of those and run this again — the download will not be unpacked unverified."

    if [ "$actual" != "$expected" ]; then
      rm -f "$tmp/node.tar.gz"
      die "CHECKSUM MISMATCH on ${file} — the download has been deleted, nothing was unpacked.
    expected  $expected
    actual    $actual
  A corrupted or truncated download is the usual cause; run this again. If it repeats, something
  between you and nodejs.org is altering the file and that is worth investigating before retrying."
    fi
    ok "checksum verified: ${actual}"
  fi

  rm -rf "$NODE_DIR"; mkdir -p "$NODE_DIR"
  spin "unpacking into $(tilde "$NODE_DIR")" \
    tar -xzf "$tmp/node.tar.gz" -C "$NODE_DIR" --strip-components=1 \
    || die "could not unpack the Node archive — see the error above"

  # PROVE IT RUNS BEFORE CLAIMING IT — and before touching the profile.
  #
  # Newly reachable. Until GOV_NODE_TARBALL existed the archive always came from nodejs.org for
  # the platform this script had just detected, so "unpacked but will not run" was not a real
  # case. An adopter can now hand over an archive built for another architecture, and the old
  # line — `ok "Node $(node -v)"` — failed inside a command substitution and said nothing about
  # why. The tree is removed rather than left half-installed, and no PATH entry is added for a
  # Node that does not work: the same rule the agent wrapper follows.
  local ver
  if ! ver="$("$NODE_DIR/bin/node" -v 2>/dev/null)" || [ -z "$ver" ]; then
    rm -rf "$NODE_DIR"
    die "the archive unpacked, but the node inside it does not run on this machine.
  This machine is ${plat}. If you supplied the archive yourself it is most likely built for a
  different platform — use a node-v${NODE_MAJOR}.*-${plat}.tar.gz, or unset GOV_NODE_TARBALL
  to let this script download the right one."
  fi
  export PATH="$NODE_DIR/bin:$PATH"
  need_on_path "$NODE_DIR/bin"
  ok "Node $ver"
  say "===> 1. [✓] Install Node version 24"
}

install_gov() {
  say ""; say "$RULE"
  step "Installing the governance client — $GOV_PKG"
  need npm || die "npm did not come with Node — the install is incomplete. Remove $(tilde "$NODE_DIR") and re-run."

  # If we are using a Node we did NOT install, its global prefix may be a system
  # directory — the EACCES failure. Redirect the prefix to a user-owned folder
  # rather than escalating with sudo (npm's own advice: a root-owned global tree
  # causes worse problems later).
  if [ ! -x "$NODE_DIR/bin/node" ]; then
    local prefix; prefix="$(npm config get prefix 2>/dev/null || echo "")"
    if [ -n "$prefix" ] && [ ! -w "$prefix" ]; then
      warn "npm's global folder ($prefix) is not writable by you — switching to ~/.npm-global"
      mkdir -p "$HOME/.npm-global"
      npm config set prefix "$HOME/.npm-global"
      export PATH="$HOME/.npm-global/bin:$PATH"
      need_on_path "$HOME/.npm-global/bin"
    fi
  fi

  # An ARRAY, not an unquoted ${VAR:+…}. The expansion form relies on word splitting to become
  # two arguments — which bash does and zsh does not, and this script has been read under both.
  local npm_args=(install -g --silent)
  if [ -n "$GOV_REGISTRY" ]; then
    npm_args+=(--registry "$GOV_REGISTRY")
    # --registry ALONE IS SILENTLY IGNORED FOR A SCOPED PACKAGE whenever `@<scope>:registry` is set in
    # any npmrc — the scope mapping outranks it. Measured 2026-09-21: with
    # `@svayam-opensource:registry=https://registry.npmjs.org` in the user npmrc and `--registry` aimed
    # at the dev registry, npm read the PUBLIC one and saw only `latest`. So a developer (whose npmrc
    # carries exactly that mapping) got the released client, with nothing printed to say so.
    #
    # A fresh container has no npmrc, which is why every container test passed with the bug in place.
    # The scoped flag is what wins; `--registry` stays for an unscoped GOV_PKG.
    case "$GOV_PKG" in
      @*/*) npm_args+=("--${GOV_PKG%%/*}:registry=$GOV_REGISTRY") ;;
    esac
    say "    (from $GOV_REGISTRY)"
  fi
  npm_args+=("$GOV_PKG")
  spin "downloading and installing gov (this takes a moment)" \
    npm "${npm_args[@]}" \
    || die "npm could not install $GOV_PKG — the output above says why"
  # Ask the gov npm installed, not whatever `gov` PATH finds first — that can be an old
  # wrapper, and a looping one never answers (F230).
  local gov_bin ver=""; gov_bin="$(real_gov_bin || true)"
  [ -n "$gov_bin" ] && ver="$("$gov_bin" --version 2>/dev/null | head -1)"
  ok "${ver:-gov installed}"
  say "===> 2. [✓] Install the governance client — gov"

  # Prefer the shell the person is actually in over a shell they have to go and open.
  make_reachable "$gov_bin" || true
}

# ── the gov extension for VS Code (PRJ-121 F197, Policy Owner ruling 2026-12-10) ──────────────
# Starting or joining a governed project from inside VS Code needs the gov extension (`svayam-gov.governed`).
# The installer OFFERS it — never installs it unasked: it is the person's editor. Until the extension is on the
# Marketplace / Open VSX, it comes from this install site (`governed.vsix`, built from the same ref as this
# script). No VS Code, no terminal to ask on, or a site without the file: nothing is added, and it says so.
GOV_EXT_ID="svayam-gov.governed"
vscode_cli() {
  if command -v code >/dev/null 2>&1; then command -v code; return 0; fi
  local app
  for app in "/Applications/Visual Studio Code.app" "$HOME/Applications/Visual Studio Code.app"; do
    [ -x "$app/Contents/Resources/app/bin/code" ] && { printf '%s\n' "$app/Contents/Resources/app/bin/code"; return 0; }
  done
  return 1
}
offer_gov_extension() {
  local code_cli url tmp
  code_cli="$(vscode_cli)" || return 0
  if "$code_cli" --list-extensions 2>/dev/null | grep -qix "$GOV_EXT_ID"; then
    skip "gov extension for VS Code"
    return 0
  fi
  # Only an install site serves the file; the raw GitHub copy of this script has no site beside it.
  case "$GOV_INSTALL_URL" in
    https://*/install.sh) case "$GOV_INSTALL_URL" in *raw.githubusercontent.com*) return 0 ;; esac ;;
    *) return 0 ;;
  esac
  url="${GOV_INSTALL_URL%/install.sh}/governed.vsix"
  if [ "${GOV_YES:-}" != "1" ]; then
    if ! have_tty; then
      info "VS Code is here. To start projects from it, add the gov extension: $url"
      return 0
    fi
    say ""
    say "${DIM}VS Code is on this machine. The gov extension lets you start or join a governed project from it.${RST}"
    printf '  %s▶ Add the gov extension (%s) to VS Code? [Y/n] : %s' "$ASK" "$GOV_EXT_ID" "$RST" > /dev/tty
    local ans; read -r ans < /dev/tty || ans=""
    case "$ans" in
      [nN]|[nN][oO]) info "Not added. You can add it later from $url"; return 0 ;;
    esac
  fi
  tmp="$(mktemp -d)" || return 0
  if ! curl -fsSL "$url" -o "$tmp/governed.vsix" 2>/dev/null; then
    info "The gov extension is not on this install site yet — nothing was added."
    rm -rf "$tmp"; return 0
  fi
  # A vsix is a zip, so it starts "PK". A 200 is not proof: a site that routed this path elsewhere answered with an
  # HTML page, and VS Code was handed that (PRJ-121 F235).
  if [ "$(head -c 2 "$tmp/governed.vsix" 2>/dev/null)" != "PK" ]; then
    info "The install site did not return the gov extension — nothing was added."
    rm -rf "$tmp"; return 0
  fi
  if "$code_cli" --install-extension "$tmp/governed.vsix" >/dev/null 2>&1; then
    ok "gov extension added to VS Code"
  else
    warn "VS Code did not add the gov extension. Add it from: $url"
  fi
  rm -rf "$tmp"
}

# ── run ───────────────────────────────────────────────────────────────────────
PROFILE_TOUCHED=""
IMMEDIATELY_USABLE=0
PLATFORM="$(detect_platform)"

RULE="========================================================================================"
say ""
say "$RULE"
say "${HEAD}  Thank you for your interest in Svayam's governance framework.${RST}"
say "$RULE"
say "${DIM}  Installing for $PLATFORM. A minute or two on a fresh machine.${RST}"
say ""
say "  What to expect:"
say "  · Nothing is installed or changed without being shown to you first."
say "  · Each step reports as it completes, so you always know how far along you are."
say "  · Some steps only you can do — a browser sign-in, an administrator password,"
say "    a name for your organization. gov will stop and ask."
say ""
# THE PLAN, BEFORE THE FIRST QUESTION.
#
# gov renders this list too, ticked off from what it can actually see — but gov
# needs Node, and Node is step 1. So the plan is printed here, where nothing exists
# yet, and gov takes over the ticking the moment it can run. This copy is the
# ITINERARY; gov's is the PROGRESS, and gov's is the one that is derived and
# therefore cannot be wrong.
say "  These steps will set governance up for your organization, on GitHub and here:"
say ""
say "   1. [ ] Install Node version 24"
say "   2. [ ] Install the governance client — gov"
say "   3. [ ] Install dependency — git"
say "   4. [ ] Install dependency — gh, the GitHub CLI"
say "   5. [ ] Authorize gov for GitHub"
say "   6. [ ] Configure git"
say "   7. [ ] Create the governance workspace folder"
say "   8. [ ] Set your organization up ${DIM}(adopters)${RST} — or bring in your org's ${DIM}(joiners)${RST}"
say "          ${DIM}including which AI agents your organization allows${RST}"
say "   9. [ ] Finish setting up this machine"
say ""
say "${DIM}  Steps 3 onward are gov's own; it shows this list again, ticked off, at the end.${RST}"
say ""

# A GATE SO THE PLAN CAN BE READ BEFORE IT SCROLLS AWAY.
#
# Everything above this line is the only place an adopter is told what the next few minutes
# will do to their machine — and installing Node alone produces enough output to push it off
# screen. A plan nobody had a chance to read is not consent, it is a formality performed at
# them, and this installer's own promise two paragraphs earlier is "nothing is installed or
# changed without being shown to you first".
#
# `confirm` handles the two cases that must not block: GOV_YES=1 and no controlling terminal.
# Someone who invoked an installer non-interactively has already answered, and the e2e tiers
# run exactly that way — a gate that stops CI is a gate that gets removed.
if ! confirm "Continue"; then
  say ""
  say "  Nothing was installed. Run it again when you are ready:"
  say "    ${B}curl -fsSL $GOV_INSTALL_URL -o install.sh && bash install.sh${RST}"
  exit 0
fi

say ""
say "$RULE"
say "${HEAD}                          Starting install${RST}"
say "$RULE"

step "Checking what you already have"
install_node "$PLATFORM"
install_gov

say ""
say "${HEAD}gov is installed.${RST}"
say ""

# THE SET-UP CODE FROM gov web (#391). The Install page puts a one-time code in front of
# this command — `GOV_SETUP_CODE=… GOV_SETUP_ISSUER=… bash install.sh` — so that gov can
# tell gov web, once, that this machine is set up. The installer's whole part is to HAND IT
# OVER: exported, so every gov this script runs below (doctor in each branch, then the
# first-run flow) inherits it, and the first of them keeps it in ~/.gov/setup-state.json
# (owner-only) until gov has sent it. A terminal-less run, or a "not now", therefore loses
# nothing: the next `gov` picks up from the file.
#
# NEVER ECHOED. The code is a credential for one step of someone's account; this script
# says that a code arrived, never what it is.
if [ -n "${GOV_SETUP_CODE:-}" ]; then
  GOV_SETUP_ISSUER="${GOV_SETUP_ISSUER:-}"
  export GOV_SETUP_CODE GOV_SETUP_ISSUER
  info "set-up code from gov web received — gov sends it once this machine is set up"
fi

# THE LAST WORD, printed where the reader actually is.
#
# This used to be said just after the install and before `gov doctor --fix`. On a
# machine that needed git, gh and a browser sign-in, that put it several screens
# and a few minutes above the prompt the person was left staring at — and the
# first thing they typed was `gov doctor`, which their shell had never heard of.
# A reminder that has scrolled away is not a reminder.
finish() {
  say ""
  if [ "$IMMEDIATELY_USABLE" = "1" ]; then
    say "${HEAD}gov is ready in this shell.${RST}"
    act "Try: $(cmd gov)"
    say ""
    return
  fi
  if [ -n "$PROFILE_TOUCHED" ]; then
    say "${HEAD}One last thing.${RST} This shell was started before gov was installed,"
    say "so it does not know about it yet."
    say ""
    act "Run: $(cmd "source $(tilde "$PROFILE_TOUCHED")")"
    say ""
    act "…or just open a new terminal. Then $(cmd gov) will work."
  else
    act "Run $(cmd gov) on its own to open the menu — start there if you are new."
  fi
  say ""
}



# HAND OVER, and do not stop at a report.
#
# The installer's job is "get this machine ready", and Node plus gov is only part
# of that: git, the GitHub CLI and a signed-in token are the rest. Ending at a
# report that says what is still wrong, and a command the reader must copy, puts
# the last mile back on the person who ran a one-line installer precisely to avoid
# it (#186).
#
# So it runs `gov doctor --fix`, which shows each command and waits for consent —
# nothing is installed behind anyone's back.
#
# THE TERMINAL IS THE CATCH. Under `curl … | bash` this script's stdin IS the
# pipe, so a prompt would read the rest of the script instead of the user. When a
# real terminal exists we hand it to doctor explicitly with `< /dev/tty`; when it
# does not — CI, a provisioning script — we report and name the command, because
# consent cannot be given by something that is not there.
if ! need gov; then
  exit 0
fi

if [ "${GOV_NO_FIX:-}" = "1" ]; then
  step "gov doctor"
  gov doctor || true
  finish
elif have_tty; then
  say "${HEAD}One more step: the tools gov needs on this machine.${RST}"
  say "${DIM}You will be shown each command and asked before anything runs.${RST}"
  say ""
  gov doctor --fix < /dev/tty || true
  offer_gov_extension || true

  # AND KEEP GOING. The environment being ready is not what anyone came for — it is
  # the toll on the way to setting their organization up. Stopping here, with a
  # green report and a different command to discover, is the same "last mile handed
  # back" the report-only ending already was, one step further along.
  #
  # Bare `gov`: the first-run flow on a new machine, the menu on one already set up —
  # and the same word the "Stopped here" branch and finish() tell them to type. It
  # used to be `gov list`, a verb with no help page that the menu no longer offers
  # (#257): a machine that was already set up printed a project list and stopped.
  say ""
  say "${HEAD}Next: your organization.${RST}"
  say "${DIM}gov will ask whether you are adopting the framework or joining an existing setup.${RST}"
  say "${DIM}There is an option for 'I am not sure' — it only explains, and changes nothing.${RST}"
  say ""
  printf '  %s▶ Continue now? [Y/n] %s' "$ASK" "$RST"
  read -r go < /dev/tty || go=""
  case "$go" in
    [nN]|[nN][oO])
      say ""
      act "Stopped here. When you are ready, run: $(cmd gov)"
      ;;
    *)
      say ""
      gov < /dev/tty || true
      ;;
  esac
  finish
  exit 0
else
  step "gov doctor"
  gov doctor || true
  say ""
  say "No terminal here, so nothing was changed."
  act "To finish setting this machine up, run: $(cmd "gov doctor --fix")"
  finish
fi
