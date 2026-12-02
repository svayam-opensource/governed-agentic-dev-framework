// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Svayam Infoware Pvt. Ltd.
/**
 * gov's official install and upgrade commands, per platform — the ones docs/installing.md publishes, served from
 * gov.svayamtech.com. The plugin never bundles gov; it offers these in a terminal the person watches.
 */

export const INSTALL_SITE = "https://gov.svayamtech.com";

export function installCommand(platform: NodeJS.Platform): string {
  // The Command Prompt form from docs/installing.md: it also works when the terminal is PowerShell.
  return platform === "win32"
    ? `powershell -NoProfile -Command "irm ${INSTALL_SITE}/install.ps1 | iex"`
    : `curl -fsSL ${INSTALL_SITE}/install.sh -o install.sh && bash install.sh`;
}

/** gov upgrades itself; this is the same command `gov ide` names as the fix when gov is behind. */
export const UPGRADE_GOV_COMMAND = "gov upgrade";
