import pkg from "../package.json" with { type: "json" };

/** The installed CLI's version, for `requires` checks and messages. */
export const CLI_VERSION: string = pkg.version;
