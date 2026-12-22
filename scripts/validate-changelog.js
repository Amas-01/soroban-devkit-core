#!/usr/bin/env node
"use strict";

/**
 * Minimal CHANGELOG.md validation (#55): fails clearly when the current
 * package.json version has no changelog entry, so a release can't ship
 * without release notes. Run manually or wire into CI:
 *
 *   node scripts/validate-changelog.js        (or: npm run check:changelog)
 *
 * An "entry" is a Keep-a-Changelog-style version heading — `## 0.2.0`,
 * `## [0.2.0] - 2026-01-01` — anywhere in the file. `## Unreleased`
 * deliberately does NOT count: an unreleased section is exactly the state
 * this script exists to catch.
 */

const fs = require("fs");
const path = require("path");

/** True when the changelog text contains a version heading for `version`. */
function changelogHasEntry(changelogContents, version) {
  const escaped = String(version).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^##\\s*\\[?${escaped}(\\]|\\s|$)`, "m").test(changelogContents);
}

function main() {
  const root = path.resolve(__dirname, "..");
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const changelog = fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8");

  if (!changelogHasEntry(changelog, pkg.version)) {
    console.error(
      `CHANGELOG.md has no entry for the current package.json version (${pkg.version}). ` +
        `Add a "## ${pkg.version}" section (or update package.json) before releasing.`
    );
    process.exit(1);
  }
  console.log(`CHANGELOG.md has an entry for ${pkg.version}.`);
}

if (require.main === module) main();

module.exports = { changelogHasEntry };
