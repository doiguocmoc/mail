import type { TranslationKey } from "@/lib/i18n/types";
export type RichTextEditorProps = {
	id: string;
	/** Editable HTML. */
	value: string;
	onChange: (html: string) => void;
	/** Quoted or forwarded HTML shown folded under the editable area. */
	quotedHtml?: string | null;
	disabled?: boolean;
	placeholder?: string;
	className?: string;
	/** Extra classes on the editable area itself, e.g. a smaller min-height for short inputs. */
	editableClassName?: string;
	/** Set false to collapse the toolbar row, e.g. until the field is focused. */
	toolbarVisible?: boolean;
	/** Extra classes on the toolbar row itself, e.g. removing its top border. */
	toolbarClassName?: string;
	toolbarStart?: React.ReactNode;
	toolbarEnd?: React.ReactNode;
	footerContent?: React.ReactNode;
	/** Shown at the end of the message, after the editable area and the quoted text, inside the scrolling body. */
	bodyEndContent?: React.ReactNode;
	/** Accessible label for the editable area; defaults to the message body label. */
	ariaLabel?: string;
	/** Render remote https:// images directly inside the editor (e.g. for signatures). */
	allowRemoteImages?: boolean;
	/** Allow pasting sanitized HTML (e.g. for formatted signatures). */
	allowHtmlPaste?: boolean;
	/** Max size in bytes for an inline image data URL (default 300 KB). */
	maxInlineImageBytes?: number;
};

export type ToolbarCommand = {
	command: string;
	labelKey: TranslationKey;
	icon: React.ComponentType<{ className?: string }>;
	value?: string;
};
