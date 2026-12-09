/** Flags as given on the command line: `--name value`, `--name=value`, or a bare `--name`. */
export type Flags = Readonly<Record<string, string | boolean>>;

/** A command line split into the command, its positional arguments and its flags. */
export interface Argv {
  readonly command: string | undefined;
  readonly positionals: ReadonlyArray<string>;
  readonly flags: Flags;
}

const isFlag = (token: string | undefined): boolean => token?.startsWith("--") ?? false;

/** Splits argv (without the node and script entries). A flag takes the next token unless it is a flag. */
export const parseArgv = (argv: ReadonlyArray<string>): Argv => {
  const step = (
    rest: ReadonlyArray<string>,
    positionals: ReadonlyArray<string>,
    flags: Flags,
  ): Argv => {
    const [token, next, ...tail] = rest;

    if (token === undefined) {
      const [command, ...others] = positionals;

      return { command, positionals: others, flags };
    }

    if (!isFlag(token)) return step(rest.slice(1), [...positionals, token], flags);
    const body = token.slice(2);
    const eq = body.indexOf("=");

    if (eq >= 0) {
      return step(rest.slice(1), positionals, {
        ...flags,
        [body.slice(0, eq)]: body.slice(eq + 1),
      });
    }

    if (next !== undefined && !isFlag(next)) {
      return step(tail, positionals, { ...flags, [body]: next });
    }

    return step(rest.slice(1), positionals, { ...flags, [body]: true });
  };

  return step(argv, [], {});
};
