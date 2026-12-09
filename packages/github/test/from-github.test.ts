import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import { fromGitHub, GitHubRuleset } from "../src/codehost/github-model.js";

const ruleset = (rules: ReadonlyArray<unknown>) =>
  Schema.decodeUnknownSync(GitHubRuleset)({
    id: 1,
    name: "main",
    target: "branch",
    enforcement: "active",
    conditions: { ref_name: { include: ["~DEFAULT_BRANCH"] } },
    rules,
  });

const checks = (...contexts: ReadonlyArray<string>) => ({
  type: "required_status_checks",
  parameters: { required_status_checks: contexts.map((context) => ({ context })) },
});

describe("fromGitHub edge cases", () => {
  it("empty rules give the defaults", () => {
    expect(fromGitHub(ruleset([]))).toEqual({
      name: "main",
      enforcement: "active",
      branches: ["~DEFAULT_BRANCH"],
      requiredChecks: [],
      requiredApprovals: 0,
      requireCodeOwnerReview: false,
      mergeQueue: false,
    });
  });

  it("ignores an unknown rule type", () => {
    const got = fromGitHub(ruleset([{ type: "deletion" }, checks("a")]));
    expect(got.requiredChecks).toEqual(["a"]);
    expect(got.mergeQueue).toBe(false);
  });

  it("the last of two required_status_checks rules wins", () => {
    expect(fromGitHub(ruleset([checks("a"), checks("b", "c")])).requiredChecks).toEqual(["b", "c"]);
  });

  it("a merge_queue rule turns mergeQueue on", () => {
    expect(fromGitHub(ruleset([{ type: "merge_queue" }])).mergeQueue).toBe(true);
  });

  it("reads approvals and code owner review from the pull_request rule", () => {
    const pr = {
      type: "pull_request",
      parameters: { required_approving_review_count: 2, require_code_owner_review: true },
    };

    const got = fromGitHub(ruleset([pr]));
    expect(got.requiredApprovals).toBe(2);
    expect(got.requireCodeOwnerReview).toBe(true);
  });
});
