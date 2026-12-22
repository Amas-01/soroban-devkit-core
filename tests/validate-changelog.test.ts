// #55: the changelog validation script's matcher, tested in isolation the
// same way the src/ helpers are. The script itself (exit code, file reads)
// stays a thin wrapper around this predicate.
import { changelogHasEntry } from "../scripts/validate-changelog";

describe("validate-changelog", () => {
  it("matches a bare Keep-a-Changelog version heading", () => {
    expect(changelogHasEntry("# Changelog\n\n## 0.2.0\n\n- Something.", "0.2.0")).toBe(true);
  });

  it("matches a bracketed version heading with a date suffix", () => {
    expect(
      changelogHasEntry("## [0.2.0] - 2026-01-01\n\n### Added\n- Something.", "0.2.0")
    ).toBe(true);
  });

  it("does not match when the current version has no entry", () => {
    expect(
      changelogHasEntry("# Changelog\n\n## Unreleased\n\n### Added\n- Something.", "0.2.0")
    ).toBe(false);
  });

  it("does not match a longer version whose prefix is the current version", () => {
    expect(changelogHasEntry("## 0.2.0-alpha.1\n\n- Something.", "0.2.0")).toBe(false);
  });

  it("does not match a version number that only appears in prose, not as a heading", () => {
    expect(
      changelogHasEntry("# Changelog\n\n## Unreleased\n\nMentioned 0.2.0 in a sentence.", "0.2.0")
    ).toBe(false);
  });
});
