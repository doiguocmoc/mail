/**
 * Copies text to the clipboard using the async Clipboard API when available in a
 * secure context, falling back to `document.execCommand("copy")` for HTTP or
 * restricted browser contexts.
 */
export async function copyTextToClipboard(text: string): Promise<void> {
	if (
		typeof navigator !== "undefined" &&
		navigator.clipboard?.writeText &&
		typeof window !== "undefined" &&
		window.isSecureContext
	) {
		try {
			await navigator.clipboard.writeText(text);
			return;
		} catch {
			// Fall through to execCommand fallback.
		}
	}

	if (typeof document === "undefined") {
		throw new Error("Clipboard API is not available");
	}

	const textarea = document.createElement("textarea");
	textarea.value = text;
	textarea.setAttribute("readonly", "");
	textarea.style.position = "fixed";
	textarea.style.top = "0";
	textarea.style.left = "-9999px";
	textarea.style.opacity = "0";

	const activeElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
	const container = activeElement?.closest('[role="dialog"]') ?? document.body;
	container.appendChild(textarea);

	try {
		textarea.focus();
		textarea.select();
		textarea.setSelectionRange(0, textarea.value.length);

		const ok = document.execCommand("copy");
		if (!ok) {
			throw new Error("Copy command failed");
		}
	} finally {
		textarea.remove();
		activeElement?.focus();
	}
}
