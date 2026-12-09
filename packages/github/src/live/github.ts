import { Effect, Option } from "effect";
import type { CodeHostShape } from "../codehost/codehost.js";
import {
  fromGitHub,
  GitHubFile,
  GitHubInstallation,
  GitHubLabels,
  GitHubRuleset,
  GitHubRulesetSummaries,
  toGitHub,
} from "../codehost/github-model.js";
import { CodeHostError, type Label, type Ruleset } from "../codehost/types.js";
import { type ApiRequest, decode, type GitHubOptions, send } from "./api.js";

export type { GitHubOptions } from "./api.js";

type Change = "created" | "updated" | "unchanged";

type Call = (req: Omit<ApiRequest, "auth"> & { readonly auth?: string }) => ReturnType<typeof send>;

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const rulesetOps = (call: Call, base: string) => {
  const rulesets = Effect.gen(function* () {
    const list = yield* call({
      operation: "listRulesets",
      method: "GET",
      url: `${base}/rulesets?per_page=100`,
    });

    const summaries = yield* decode("listRulesets", GitHubRulesetSummaries)(list.json);

    return yield* Effect.forEach(summaries, (s) =>
      call({
        operation: "listRulesets",
        method: "GET",
        url: `${base}/rulesets/${String(s.id)}`,
      }).pipe(Effect.flatMap((res) => decode("listRulesets", GitHubRuleset)(res.json))),
    );
  });

  const upsertRuleset = (ruleset: Ruleset) =>
    Effect.gen(function* () {
      const existing = (yield* rulesets).find((r) => r.name === ruleset.name);

      if (existing === undefined) {
        yield* call({
          operation: "upsertRuleset",
          method: "POST",
          url: `${base}/rulesets`,
          body: toGitHub(ruleset),
        });

        return "created" satisfies Change;
      }

      if (same(fromGitHub(existing), ruleset)) return "unchanged" satisfies Change;
      yield* call({
        operation: "upsertRuleset",
        method: "PUT",
        url: `${base}/rulesets/${String(existing.id)}`,
        body: toGitHub(ruleset),
      });

      return "updated" satisfies Change;
    });

  return {
    listRulesets: () => rulesets.pipe(Effect.map((list) => list.map(fromGitHub))),
    upsertRuleset,
  };
};

const labelOps = (call: Call, base: string) => {
  const listLabels = () =>
    call({ operation: "listLabels", method: "GET", url: `${base}/labels?per_page=100` }).pipe(
      Effect.flatMap((res) => decode("listLabels", GitHubLabels)(res.json)),
      Effect.map((labels) =>
        labels.map(
          (l): Label => ({ name: l.name, color: l.color, description: l.description ?? "" }),
        ),
      ),
    );

  const upsertLabel = (label: Label) =>
    Effect.gen(function* () {
      const existing = (yield* listLabels()).find((l) => l.name === label.name);

      if (existing === undefined) {
        yield* call({
          operation: "upsertLabel",
          method: "POST",
          url: `${base}/labels`,
          body: label,
        });

        return "created" satisfies Change;
      }

      if (same(existing, label)) return "unchanged" satisfies Change;
      yield* call({
        operation: "upsertLabel",
        method: "PATCH",
        url: `${base}/labels/${encodeURIComponent(label.name)}`,
        body: { color: label.color, description: label.description },
      });

      return "updated" satisfies Change;
    });

  return { listLabels, upsertLabel };
};

const fileOps = (call: Call, base: string) => {
  const getFile = (path: string) =>
    call({ operation: "readFile", method: "GET", url: `${base}/contents/${path}` }).pipe(
      Effect.flatMap((res) =>
        res.status === 404
          ? Effect.succeed(Option.none())
          : decode(
              "readFile",
              GitHubFile,
            )(res.json).pipe(
              Effect.map((file) =>
                Option.some({
                  sha: file.sha,
                  text: Buffer.from(file.content, "base64").toString("utf8"),
                }),
              ),
            ),
      ),
    );

  const writeFile = (path: string, text: string, message: string) =>
    Effect.gen(function* () {
      const current = yield* getFile(path);

      if (Option.isSome(current) && current.value.text === text)
        return "unchanged" satisfies Change;
      const content = Buffer.from(text, "utf8").toString("base64");
      const sha = Option.isSome(current) ? { sha: current.value.sha } : {};
      yield* call({
        operation: "writeFile",
        method: "PUT",
        url: `${base}/contents/${path}`,
        body: { message, content, ...sha },
      });

      return Option.isSome(current) ? ("updated" satisfies Change) : ("created" satisfies Change);
    });

  return {
    readFile: (path: string) => getFile(path).pipe(Effect.map(Option.map((file) => file.text))),
    writeFile,
  };
};

const appPermissions = (call: Call, base: string, appJwt: string | undefined) =>
  appJwt === undefined
    ? Effect.fail(
        new CodeHostError({
          operation: "appPermissions",
          message: "Reading app permissions needs the Trellis GitHub App's JWT (appJwt).",
        }),
      )
    : call({
        operation: "appPermissions",
        method: "GET",
        url: `${base}/installation`,
        auth: appJwt,
      }).pipe(
        Effect.flatMap((res) => decode("appPermissions", GitHubInstallation)(res.json)),
        Effect.map((installation) => installation.permissions),
      );

/** The live GitHub adapter: REST calls with `fetch`, responses parsed with Schema. */
export const githubCodeHost = (options: GitHubOptions): CodeHostShape => {
  const api = options.apiUrl ?? "https://api.github.com";
  const base = `${api}/repos/${options.repo}`;
  const call: Call = (req) => send({ ...req, auth: req.auth ?? options.token });

  return {
    repo: options.repo,
    ...rulesetOps(call, base),
    ...labelOps(call, base),
    ...fileOps(call, base),
    appPermissions: () => appPermissions(call, base, options.appJwt),
  };
};
