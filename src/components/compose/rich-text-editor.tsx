"use client";

import { useEffect, useRef, useState } from "react";
import type { ChangeEvent, ClipboardEvent, KeyboardEvent } from "react";
import {
	Bold,
	Image as ImageIcon,
	Italic,
	Link2,
	List,
	ListOrdered,
	Quote,
	RemoveFormatting,
	Strikethrough,
	Underline,
} from "@/components/icons";
import { useLanguage } from "@/components/language-provider";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { EmailHtmlRenderer } from "@/components/messages/email-html-renderer";
import { sanitizeEmailHtml, sanitizeEditorHtml } from "@/lib/email/html";
import type { RichTextEditorProps, ToolbarCommand } from "./rich-text-editor-types";

const COMMANDS: ToolbarCommand[] = [
	{ command: "bold", labelKey: "editor.bold", icon: Bold },
	{ command: "italic", labelKey: "editor.italic", icon: Italic },
	{ command: "underline", labelKey: "editor.underline", icon: Underline },
	{ command: "strikeThrough", labelKey: "editor.strikethrough", icon: Strikethrough },
	{ command: "insertUnorderedList", labelKey: "editor.bulletedList", icon: List },
	{ command: "insertOrderedList", labelKey: "editor.numberedList", icon: ListOrdered },
	{ command: "formatBlock", labelKey: "editor.quote", icon: Quote, value: "blockquote" },
];

const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const DEFAULT_MAX_INLINE_IMAGE_BYTES = 300 * 1024;
const MAX_INLINE_IMAGE_DIMENSION = 800;

function readFileAsDataUrl(file: File): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("INVALID_IMAGE")));
		reader.onerror = () => reject(new Error("INVALID_IMAGE"));
		reader.readAsDataURL(file);
	});
}

function compressImageDataUrl(dataUrl: string, maxBytes: number): Promise<string> {
	return new Promise((resolve, reject) => {
		const image = new window.Image();
		image.onload = () => {
			const scale = Math.min(1, MAX_INLINE_IMAGE_DIMENSION / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
			const width = Math.max(1, Math.round(image.naturalWidth * scale));
			const height = Math.max(1, Math.round(image.naturalHeight * scale));
			const canvas = document.createElement("canvas");
			canvas.width = width;
			canvas.height = height;
			const context = canvas.getContext("2d");
			if (!context) return reject(new Error("TOO_LARGE"));
			context.drawImage(image, 0, 0, width, height);
			for (const quality of [0.85, 0.72, 0.58]) {
				const jpeg = canvas.toDataURL("image/jpeg", quality);
				if (jpeg.length <= maxBytes) return resolve(jpeg);
			}
			reject(new Error("TOO_LARGE"));
		};
		image.onerror = () => reject(new Error("INVALID_IMAGE"));
		image.src = dataUrl;
	});
}

async function fileToInlineImageDataUrl(file: File, maxBytes: number): Promise<string> {
	if (!ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase())) throw new Error("INVALID_IMAGE");
	const dataUrl = await readFileAsDataUrl(file);
	if (dataUrl.length <= maxBytes) return dataUrl;
	if (file.type.toLowerCase() === "image/gif") throw new Error("TOO_LARGE");
	return compressImageDataUrl(dataUrl, maxBytes);
}

/**
 * A small HTML editor built on contentEditable. It stays deliberately light:
 * inline styles, lists, quotes, links and inline images.
 */
export function RichTextEditor({
	id,
	value,
	onChange,
	quotedHtml,
	disabled,
	placeholder,
	className,
	editableClassName,
	toolbarVisible = true,
	toolbarClassName,
	toolbarStart,
	toolbarEnd,
	footerContent,
	bodyEndContent,
	ariaLabel,
	allowRemoteImages = false,
	allowHtmlPaste = false,
	maxInlineImageBytes = DEFAULT_MAX_INLINE_IMAGE_BYTES,
}: RichTextEditorProps) {
	const { t } = useLanguage();
	const editorRef = useRef<HTMLDivElement | null>(null);
	const imageInputRef = useRef<HTMLInputElement | null>(null);
	const [active, setActive] = useState<Record<string, boolean>>({});
	const [linkOpen, setLinkOpen] = useState(false);
	const [linkUrl, setLinkUrl] = useState("");
	const [imageError, setImageError] = useState<string | null>(null);
	const [showQuoted, setShowQuoted] = useState(false);
	const savedRange = useRef<Range | null>(null);
	const lastEmitted = useRef<string | null>(null);

	// Keep the DOM in step with the value without resetting the caret on every keystroke.
	useEffect(() => {
		const element = editorRef.current;
		if (!element) return;
		if (lastEmitted.current !== null && value === lastEmitted.current) return;
		const safeValue = sanitizeEditorHtml(value, { allowRemote: allowRemoteImages });
		if (element.innerHTML !== safeValue) element.innerHTML = safeValue;
		lastEmitted.current = null;
	}, [allowRemoteImages, value]);

	useEffect(() => {
		function refresh() {
			const element = editorRef.current;
			if (!element || !element.contains(document.activeElement)) return;
			const next: Record<string, boolean> = {};
			for (const item of COMMANDS) {
				if (item.command === "formatBlock") {
					next[item.command] = document.queryCommandValue("formatBlock").toLowerCase() === "blockquote";
				} else {
					next[item.command] = document.queryCommandState(item.command);
				}
			}
			setActive(next);
		}
		document.addEventListener("selectionchange", refresh);
		return () => document.removeEventListener("selectionchange", refresh);
	}, []);

	function emit() {
		// Export validated original resource addresses, never the blocked preview placeholders.
		const output = sanitizeEmailHtml(editorRef.current?.innerHTML ?? "", { forOutgoing: true }) ?? "";
		lastEmitted.current = output;
		onChange(output);
	}

	function run(command: string, commandValue?: string) {
		editorRef.current?.focus();
		if (command === "formatBlock" && active.formatBlock) {
			document.execCommand("formatBlock", false, "div");
		} else {
			document.execCommand(command, false, commandValue);
		}
		emit();
	}

	function openLink() {
		const selection = window.getSelection();
		savedRange.current = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
		setLinkUrl("");
		setLinkOpen(true);
	}

	function applyLink() {
		const url = linkUrl.trim();
		setLinkOpen(false);
		if (!url) return;
		const href = /^(https?:|mailto:)/i.test(url) ? url : `https://${url}`;
		editorRef.current?.focus();
		const selection = window.getSelection();
		if (savedRange.current && selection) {
			selection.removeAllRanges();
			selection.addRange(savedRange.current);
		}
		if (selection && selection.isCollapsed) {
			// The URL field is untrusted text: build the anchor with DOM APIs so it is never parsed as HTML.
			const anchor = document.createElement("a");
			anchor.setAttribute("href", href);
			anchor.textContent = href;
			document.execCommand("insertHTML", false, anchor.outerHTML);
		} else {
			document.execCommand("createLink", false, href);
		}
		emit();
	}

	function openImagePicker() {
		const selection = window.getSelection();
		savedRange.current = selection && selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;
		setImageError(null);
		imageInputRef.current?.click();
	}

	async function insertImageFile(file: File) {
		setImageError(null);
		try {
			const dataUrl = await fileToInlineImageDataUrl(file, maxInlineImageBytes);
			const editor = editorRef.current;
			if (!editor) return;
			editor.focus();
			const selection = window.getSelection();
			if (savedRange.current && selection && editor.contains(savedRange.current.commonAncestorContainer)) {
				selection.removeAllRanges();
				selection.addRange(savedRange.current);
			}
			savedRange.current = null;
			const img = document.createElement("img");
			img.setAttribute("src", dataUrl);
			img.setAttribute("alt", file.name.replace(/\.[^.]+$/, ""));
			img.setAttribute("style", "max-width:100%;height:auto;");
			if (selection && selection.rangeCount > 0 && editor.contains(selection.getRangeAt(0).commonAncestorContainer)) {
				const range = selection.getRangeAt(0);
				range.deleteContents();
				range.insertNode(img);
				range.setStartAfter(img);
				range.collapse(true);
				selection.removeAllRanges();
				selection.addRange(range);
			} else {
				editor.appendChild(img);
				if (selection) {
					const range = document.createRange();
					range.setStartAfter(img);
					range.collapse(true);
					selection.removeAllRanges();
					selection.addRange(range);
				}
			}
			emit();
		} catch (error) {
			const code = error instanceof Error ? error.message : "INVALID_IMAGE";
			setImageError(
				code === "TOO_LARGE"
					? t("editor.imageTooLarge", { max: Math.round(maxInlineImageBytes / 1024) })
					: t("editor.invalidImage"),
			);
		}
	}

	function onImageSelected(event: ChangeEvent<HTMLInputElement>) {
		const file = event.target.files?.[0];
		event.target.value = "";
		if (file) void insertImageFile(file);
	}

	function onPaste(event: ClipboardEvent<HTMLDivElement>) {
		const imageItem = Array.from(event.clipboardData.items).find((item) => item.kind === "file" && item.type.startsWith("image/"));
		if (imageItem) {
			const file = imageItem.getAsFile();
			if (file) {
				event.preventDefault();
				savedRange.current = null;
				void insertImageFile(file);
				return;
			}
		}
		event.preventDefault();
		if (allowHtmlPaste) {
			const pastedHtml = event.clipboardData.getData("text/html");
			if (pastedHtml.trim()) {
				const safeHtml = sanitizeEditorHtml(pastedHtml, { allowRemote: allowRemoteImages });
				if (safeHtml) {
					document.execCommand("insertHTML", false, safeHtml);
					emit();
					return;
				}
			}
		}
		const text = event.clipboardData.getData("text/plain");
		document.execCommand("insertText", false, text);
	}

	function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
			event.preventDefault();
			openLink();
		}
	}

	const formatButtons = (
		<>
		{COMMANDS.map((item) => (
			<Tooltip key={item.command} label={t(item.labelKey)}>
				<button
					type="button"
					aria-label={t(item.labelKey)}
					aria-pressed={!!active[item.command]}
					disabled={disabled}
					onMouseDown={(event) => event.preventDefault()}
					onClick={() => run(item.command, item.value)}
					className={cn(
						"rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900",
						active[item.command] && "bg-neutral-200 text-neutral-900",
					)}
				>
					<item.icon className="h-4 w-4" />
				</button>
			</Tooltip>
		))}
		<Tooltip label={t("editor.insertLinkHint")}>
			<button
				type="button"
				aria-label={t("editor.insertLink")}
				disabled={disabled}
				onMouseDown={(event) => event.preventDefault()}
				onClick={openLink}
				className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
			>
				<Link2 className="h-4 w-4" />
			</button>
		</Tooltip>
		<Tooltip label={t("editor.insertImage")}>
			<button
				type="button"
				aria-label={t("editor.insertImage")}
				disabled={disabled}
				onMouseDown={(event) => event.preventDefault()}
				onClick={openImagePicker}
				className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
			>
				<ImageIcon className="h-4 w-4" />
			</button>
		</Tooltip>
		<Tooltip label={t("editor.clearFormatting")}>
			<button
				type="button"
				aria-label={t("editor.clearFormatting")}
				disabled={disabled}
				onMouseDown={(event) => event.preventDefault()}
				onClick={() => run("removeFormat")}
				className="rounded-md p-1.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900"
			>
				<RemoveFormatting className="h-4 w-4" />
			</button>
		</Tooltip>
		</>
	);

	return (
		<div className={cn("flex min-h-0 flex-1 flex-col", className)}>
			<input
				ref={imageInputRef}
				type="file"
				accept="image/png,image/jpeg,image/gif,image/webp"
				className="hidden"
				onChange={onImageSelected}
			/>
			<div className={cn("sticky top-0 z-10 flex shrink-0 items-center gap-0.5 overflow-x-auto bg-white px-2 py-1 md:hidden", !toolbarVisible && "hidden")}>{formatButtons}</div>
			<div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
				<div
					ref={editorRef}
					id={id}
					role="textbox"
					aria-multiline="true"
					aria-label={ariaLabel ?? t("editor.messageBody")}
					contentEditable={!disabled}
					suppressContentEditableWarning
					data-placeholder={placeholder}
					onInput={emit}
					onBlur={emit}
					onPaste={onPaste}
					onKeyDown={onKeyDown}
					className={cn(
						"email-body max-w-none px-4 py-3 text-sm text-neutral-900 outline-none",
						"min-h-32 grow shrink-0 empty:before:pointer-events-none empty:before:text-neutral-400 empty:before:content-[attr(data-placeholder)]",
						disabled && "cursor-not-allowed opacity-60",
						editableClassName,
					)}
				/>
				{quotedHtml && (
					<div className="shrink-0 px-4 pb-3">
						<button
							type="button"
							onClick={() => setShowQuoted((open) => !open)}
							aria-expanded={showQuoted}
							aria-label={showQuoted ? t("editor.hideQuoted") : t("editor.showQuoted")}
							className="rounded-full border border-neutral-200 bg-neutral-100 px-2 text-xs leading-5 text-neutral-500 hover:bg-neutral-200"
							title={showQuoted ? t("editor.hideQuoted") : t("editor.showQuoted")}
						>
							•••
						</button>
						{showQuoted && (
							<EmailHtmlRenderer className="mt-2" html={quotedHtml} preserveLeadingQuote />
						)}
					</div>
				)}
				{bodyEndContent}
			</div>
			{imageError && <p role="alert" className="px-4 pb-1 text-xs text-red-600">{imageError}</p>}
			{footerContent}
			<div
				inert={!toolbarVisible}
				className="relative grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none"
				style={{ gridTemplateRows: toolbarVisible ? "1fr" : "0fr" }}
			>
				<div className="min-h-0 overflow-hidden">
					<div className={cn("relative flex items-center gap-0.5 max-md:gap-2 border-t border-neutral-100 px-4 py-3 max-md:border-t-0", toolbarClassName)}>
						{toolbarStart}
						<div className="contents max-md:hidden">{formatButtons}</div>
						{toolbarEnd}
					</div>
				</div>
				{linkOpen && toolbarVisible && (
					<div
						className="absolute bottom-full left-2 z-10 mb-1 flex items-center gap-2 rounded-lg border border-neutral-200 bg-white p-2 shadow-lg"
					>
						<input
							autoFocus
							value={linkUrl}
							onChange={(event) => setLinkUrl(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									applyLink();
								}
								if (event.key === "Escape") setLinkOpen(false);
							}}
							placeholder="https://example.com"
							aria-label={t("editor.insertLink")}
							className="h-8 w-64 rounded-md border border-neutral-200 px-2 text-sm outline-none focus:border-blue-400"
						/>
						<button type="button" onClick={applyLink} className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700">
							{t("editor.apply")}
						</button>
					</div>
				)}
			</div>
		</div>
	);
}
