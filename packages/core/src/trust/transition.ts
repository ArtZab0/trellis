import type { AreaTrust, Constitution } from "@trellis/schema";

type Event = AreaTrust["log"][number]["event"];

type TrustRules = Constitution["trust"];

const earnAllowed = (event: Extract<Event, { kind: "earn" }>, rules: TrustRules): boolean =>
  event.consecutiveCleanMerges >= rules.earn.consecutiveCleanMerges &&
  event.minMutationScore >= rules.earn.minMutationScore &&
  rules.earn.require.every((r) => event.require.includes(r));

const move = (state: AreaTrust, to: AreaTrust["state"], at: AreaTrust["since"], event: Event) => ({
  ...state,
  state: to,
  since: at,
  log: [...state.log, { at, from: state.state, to, event }],
});

/** Outcome of a transition: the new state, or the unchanged state with an explicit `ignored` marker. */
export type TransitionResult =
  | { readonly kind: "changed"; readonly state: AreaTrust }
  | { readonly kind: "ignored"; readonly state: AreaTrust; readonly reason: string };

const ignored = (state: AreaTrust, reason: string): TransitionResult => ({
  kind: "ignored",
  state,
  reason,
});

/**
 * Pure area trust transition. A supervised area becomes earned when the earn event meets the
 * constitution criteria; an earned area is demoted when the event is listed in demoteOn.
 * Any other event returns the unchanged state as `ignored` with a reason, so callers can log it.
 */
export const transition = (
  state: AreaTrust,
  event: Event,
  at: AreaTrust["since"],
  rules: TrustRules,
): TransitionResult => {
  if (event.kind === "earn") {
    if (state.state !== "supervised")
      return ignored(state, "earn event on an area that is not supervised");

    return earnAllowed(event, rules)
      ? { kind: "changed", state: move(state, "earned", at, event) }
      : ignored(state, "earn criteria not met");
  }

  if (state.state !== "earned") return ignored(state, "demote event on an area that is not earned");

  return rules.demoteOn.includes(event.on)
    ? { kind: "changed", state: move(state, "supervised", at, event) }
    : ignored(state, `demote event ${event.on} is not listed in demoteOn`);
};
