import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PREFIX = "@lbkmail/plugin-sdk/host/";

/**
 * An app reaches system code as `@lbkmail/plugin-sdk/host/<path>`, which is `@/<path>`. Tests that bundle app code and
 * stub or alias `@/…` use this: `alias: hostAliases(root)` for plain builds, `hostAlias` first in `plugins` when other
 * plugins match `@/…` specifiers (the specifier is resolved again as `@/<path>` so those stubs still apply).
 */
export const hostAliases = () => ({ "@lbkmail/plugin-sdk/host": join(root, "src") });
export const hostAlias = {
	name: "lbkmail-host-alias",
	setup(build) {
		build.onResolve({ filter: /^@lbkmail\/plugin-sdk\/host\// }, (args) => build.resolve(`@/${args.path.slice(PREFIX.length)}`, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer }));
	},
};
