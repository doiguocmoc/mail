#!/usr/bin/env node
/**
 * Applies the LBK Mail brand to the downloaded plugins in `packages/plugin-*`.
 * Plugins come from their own repositories at release tags, so this runs after
 * `fetch-plugins.mjs` (in `db:bundle` and in the Dockerfile) to rename their
 * display text, manifest fields, SDK imports and protocol identifiers.
 * External upstream URLs and LICENSE files are left untouched.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { rebrandText } from "./rebrand-utils.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const packagesDir = join(root, "packages");
const SKIP_FILES = new Set(["LICENSE"]);

function walk(directory, changed) {
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		if (entry.name === ".git" || entry.name === "node_modules" || SKIP_FILES.has(entry.name)) continue;
		const path = join(directory, entry.name);
		if (entry.isDirectory()) {
			walk(path, changed);
		} else if (entry.isFile()) {
			const bytes = readFileSync(path);
			if (bytes.includes(0)) continue;
			const text = bytes.toString("utf8");
			if (!/Mailflare|mailflare|MAILFLARE/.test(text)) continue;
			const next = rebrandText(text);
			if (next !== text) {
				writeFileSync(path, next);
				changed.push(path);
			}
		}
	}
}

const changed = [];
if (existsSync(packagesDir)) {
	for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
		if (entry.isDirectory() && entry.name.startsWith("plugin-")) walk(join(packagesDir, entry.name), changed);
	}
}
if (changed.length) console.log(`Rebranded ${changed.length} plugin file${changed.length === 1 ? "" : "s"}`);
