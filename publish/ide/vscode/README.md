# Governed — start or join a governed project from your editor

Governed puts your organization's governed projects in a sidebar in **VS Code**, **Cursor** and **Windsurf**.
From there you join a project someone started, or start one, and your agent opens on it already governed.

The extension holds no rules of its own. It asks the gov client what to show and tells it what to do, through
`gov ide` (`gov help ide-plugins` describes it). Who may start a project, how a project is set up and which agents
your organization allows are all decided by gov, the same way as in a terminal.

```mermaid
flowchart LR
  S[Governed sidebar] -->|gov ide status / projects / open / agents| G[gov client]
  G --> GH[GitHub board and governance repo]
  G -->|projectDir, agent, kickoff prompt| S
  S --> F[opens the project folder]
  S --> A[opens your agent's panel, or a terminal running gov work]
```

## What you need

- **gov**, installed and on your PATH. If it isn't, the sidebar offers the official installer:
  - macOS, Linux: `curl -fsSL https://gov.svayamtech.com/install.sh -o install.sh && bash install.sh`
  - Windows: `powershell -NoProfile -Command "irm https://gov.svayamtech.com/install.ps1 | iex"`
- Your organization set up on this machine. Adopting or joining an organization asks questions only you can
  answer, so the extension doesn't do it. Run `gov` once in a terminal.
- VS Code 1.85 or later, or a Cursor or Windsurf build based on it.

## The sidebar

Select the **Governed** icon in the activity bar.

**Status** shows the gov version, who you're signed in to GitHub as, your organization, and every setup step that
is still missing. Each missing step has a button that opens a terminal running the command that fixes it.

**Projects** lists the open projects on your organization's boards. Each row says whether the project is
started, whether it is cloned on this machine, and your access. Access is checked only for projects you're
assigned to. Select the shield button to check it on every board; that costs one GitHub call per board.

- **Join** (on a started project) clones the project's repos, puts them on the project branch and writes the
  agent's instructions. Nothing is visible to anyone else.
- **Start** (on a project nobody has started) asks you first, in the words `gov work` uses (gov supplies them):

  > 'PRJ-…' has not been started by anyone yet. Starting it is visible to your whole organization: it creates
  > branches and an anchor issue, and assigns you.

  Only **Start it now** starts it. The extension never starts a project without that yes.

When the project is ready, it opens. A window with no folder open is reused. Otherwise the extension asks: **New
window**, **This window**, or **Always …** one of them. An "Always" answer is saved in the setting
`governed.openIn` (Governed › Open In), so you're asked once; change it there any time. Then it
opens your agent with the session-start prompt:

| Agent | Opens in |
| --- | --- |
| GitHub Copilot | Copilot Chat, with the prompt filled in (needs the Copilot Chat extension) |
| Claude Code | the Claude Code panel, with the prompt filled in (needs the Claude Code extension) |
| any other agent, or one whose extension isn't installed | a terminal running `gov work --project=<id> --agent=<id>` |

The prompt is also copied to your clipboard, in case a panel opens empty. If gov has no default agent for the
project, you pick one from the agents your organization approved.

## Signing in

The extension never asks for, reads or stores a password, token or key. Every sign-in runs in a terminal you can
watch:

- GitHub: the Status view shows the `gh` command when you need it.
- Your agent: **Sign in to an agent…** in the Status view's menu lists the agents that sign in from a terminal
  and runs the agent's own sign-in command. Agents that sign in inside their own panel do it there.

## When something is wrong

| You see | It means |
| --- | --- |
| **gov is not installed** | gov isn't on your PATH. Install it, or set `governed.govPath` to where it is. |
| **Upgrade gov** | gov is older than this extension (it doesn't speak `gov ide` contract 1). Run `gov upgrade`. |
| **Update the Governed extension** | gov is newer than this extension. Install the latest extension. |
| **Set up your organization** | No organization is set up on this machine. Run `gov` once in a terminal. |
| any other error | gov's own message. If gov names a command that fixes it, the error offers to run it. |

gov's progress lines go to the **Governed** output channel.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `governed.govPath` | empty (`gov` on PATH) | The gov executable to run. |

## Installing the extension

Until it is published to the VS Code Marketplace and Open VSX, install the `.vsix` that CI builds: in the
Extensions view, select **…** → **Install from VSIX…**.

## Developing

The code that talks to gov and decides what to show is in `src/core`, which never imports `vscode`, so mocha
tests it with a stubbed process runner. `src/extension.ts` and `src/vscode` are the editor wiring.

```sh
npm ci
npm run lint
npm run test:unit
npm run test:integration   # a real VS Code, with test/stub/gov first on PATH (Linux CI runs it under xvfb)
npm run package            # governed.vsix
```

Never run `npm install` on macOS: it rewrites the lockfile wrongly. Change dependencies in a Linux container:
`docker run --rm -v "$PWD":/w -w /w node:22 npm install`.
