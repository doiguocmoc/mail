import type { ColumnWidthPreference } from "./column-width-preferences-types";

function storageKey(userId: string, column: ColumnWidthPreference) {
	return `lbkmail-column-width:${column}:${userId}`;
}

function immediateStorageKey(column: ColumnWidthPreference) {
	return `lbkmail-column-width:${column}`;
}

export function readOptionalInitialColumnWidth(column: ColumnWidthPreference, min: number, max: number): number | null {
	if (typeof window === "undefined") return null;
	try {
		let stored = localStorage.getItem(immediateStorageKey(column));
		if (stored === null) {
			const prefix = `${immediateStorageKey(column)}:`;
			const userKeys = Object.keys(localStorage).filter((key) => key.startsWith(prefix));
			if (userKeys.length === 1) stored = localStorage.getItem(userKeys[0]);
		}
		if (stored === null) return null;
		const width = Number(stored);
		return Number.isFinite(width) ? Math.max(min, Math.min(max, width)) : null;
	} catch {
		return null;
	}
}

export function readOptionalColumnWidth(userId: string, column: ColumnWidthPreference, min: number, max: number): number | null {
	try {
		const stored = localStorage.getItem(storageKey(userId, column));
		if (stored === null) return null;
		const width = Number(stored);
		return Number.isFinite(width) ? Math.max(min, Math.min(max, width)) : null;
	} catch {
		return null;
	}
}

export function readInitialColumnWidth(column: ColumnWidthPreference, fallback: number, min: number, max: number) {
	return readOptionalInitialColumnWidth(column, min, max) ?? fallback;
}

export function readColumnWidth(userId: string, column: ColumnWidthPreference, fallback: number, min: number, max: number) {
	return readOptionalColumnWidth(userId, column, min, max) ?? fallback;
}

export function saveColumnWidth(userId: string | null, column: ColumnWidthPreference, width: number) {
	try {
		localStorage.setItem(immediateStorageKey(column), String(width));
		if (userId) localStorage.setItem(storageKey(userId, column), String(width));
	} catch {
		// Storage can be unavailable; resizing still works for this session.
	}
}
