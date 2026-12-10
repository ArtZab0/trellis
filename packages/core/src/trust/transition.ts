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

/**
 * Pure area trust transition. A supervised area becomes earned when the earn event meets the
 * constitution criteria; an earned area is demoted when the event is listed in demoteOn.
 * Any other event leaves the state unchanged (and unlogged).
 */
export const transition = (
  state: AreaTrust,
  event: Event,
  at: AreaTrust["since"],
  rules: TrustRules,
): AreaTrust => {
  if (event.kind === "earn") {
    return state.state === "supervised" && earnAllowed(event, rules)
      ? move(state, "earned", at, event)
      : state;
  }

  return state.state === "earned" && rules.demoteOn.includes(event.on)
    ? move(state, "supervised", at, event)
    : state;
};
