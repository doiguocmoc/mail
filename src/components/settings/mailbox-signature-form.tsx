"use client";

import { useState, type FormEvent } from "react";
import { FileCode, Pencil } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { useLanguage } from "@/components/language-provider";
import { useSelectedMailbox } from "@/components/mailbox-provider";
import { RichTextEditor } from "@/components/compose/rich-text-editor";
import { hasMeaningfulHtml, signatureToHtml } from "@/components/compose/rich-text-utils";
import { EmailHtmlRenderer } from "@/components/messages/email-html-renderer";
import { Button, IconButton, InfoHint, Label, Textarea } from "@/design-system";
import { updateMailboxSignature } from "./utils";

export function MailboxSignatureForm() {
	const { t } = useLanguage();
	const { selectedMailbox, setSelectedMailbox, isLoading } = useSelectedMailbox();
	const [editingMailboxId, setEditingMailboxId] = useState<string | null>(null);
	const [draft, setDraft] = useState("");
	const [htmlMode, setHtmlMode] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	if (isLoading) return <Skeleton className="h-14 w-full" />;
	if (!selectedMailbox) return <p className="text-sm text-neutral-500">{t("settings.signature.selectInbox")}</p>;

	const mailbox = selectedMailbox;
	const signature = mailbox.signature ?? "";
	const address = `${mailbox.localPart}@${mailbox.hostname}`;
	const canManage = mailbox.permission === "full_access";
	const editing = editingMailboxId === mailbox.id;
	const previewHtml = signatureToHtml(signature);

	function startEditing() {
		setDraft(signature ? signatureToHtml(signature) : "");
		setHtmlMode(false);
		setError(null);
		setEditingMailboxId(mailbox.id);
	}

	function close() {
		setEditingMailboxId(null);
		setHtmlMode(false);
		setError(null);
	}

	async function submit(event: FormEvent) {
		event.preventDefault();
		const next = hasMeaningfulHtml(draft) ? draft.trim() : "";
		if (next === signature) return close();
		setSaving(true);
		setError(null);
		try {
			const saved = await updateMailboxSignature(mailbox.id, next);
			setSelectedMailbox({ ...mailbox, signature: saved });
			close();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("settings.signature.failed"));
		} finally {
			setSaving(false);
		}
	}

	return (
		<div data-setting-block="" className="space-y-3 py-4 first:pt-0 last:pb-0">
			<div className="flex items-start justify-between gap-4">
				<div className="space-y-1">
					<div className="flex items-center gap-1">
						<Label htmlFor={editing ? "mailboxSignature" : undefined}>
							{t("settings.signature.for", { address })}
						</Label>
						{canManage && <InfoHint text={t("settings.signature.hintInfo")} />}
					</div>
					<p className="text-sm text-fg-muted">
						{canManage ? t("settings.signature.hint") : t("settings.signature.needFullAccess")}
					</p>
				</div>
				{!editing && canManage && (
					<IconButton
						aria-label={`${t("common.edit")}: ${t("settings.signature.for", { address })}`}
						onClick={startEditing}
					>
						<Pencil className="h-4 w-4" />
					</IconButton>
				)}
			</div>

			<div className="w-full">
				{!editing ? (
					previewHtml ? (
						<div className="w-full overflow-hidden rounded-md border border-neutral-200 bg-white p-3 text-left text-sm text-neutral-900">
							<EmailHtmlRenderer dense autoAllowRemote html={previewHtml} />
						</div>
					) : (
						<p className="whitespace-pre-wrap break-words text-sm text-fg-muted">
							{t("settings.signature.placeholder")}
						</p>
					)
				) : (
					<form onSubmit={submit} className="w-full space-y-2">
						{htmlMode ? (
							<div className="w-full overflow-hidden rounded-md border border-neutral-300 bg-white focus-within:border-blue-500">
								<Textarea
									id="mailboxSignature"
									value={draft}
									onChange={(event) => setDraft(event.target.value)}
									placeholder={t("settings.signature.placeholder")}
									disabled={saving}
									rows={7}
									className="rounded-none border-0 font-mono text-xs shadow-none focus-visible:ring-0"
								/>
								<div className="flex items-center justify-end border-t border-neutral-100 px-3 py-2">
									<button
										type="button"
										disabled={saving}
										onClick={() => setHtmlMode(false)}
										className="inline-flex items-center gap-1.5 rounded-md bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-200"
									>
										<FileCode className="h-3.5 w-3.5" />
										{t("settings.signature.visualMode")}
									</button>
								</div>
							</div>
						) : (
							<div className="w-full overflow-hidden rounded-md border border-neutral-300 bg-white focus-within:border-blue-500">
								<RichTextEditor
									id="mailboxSignature"
									value={draft}
									onChange={setDraft}
									disabled={saving}
									placeholder={t("settings.signature.placeholder")}
									ariaLabel={t("settings.signature.for", { address })}
									allowRemoteImages
									allowHtmlPaste
									editableClassName="min-h-36 max-h-72 px-3 py-2.5"
									toolbarClassName="flex-wrap px-2 py-2"
									toolbarEnd={
										<button
											type="button"
											disabled={saving}
											onClick={() => setHtmlMode(true)}
											className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
										>
											<FileCode className="h-3.5 w-3.5" />
											{t("settings.signature.htmlMode")}
										</button>
									}
								/>
							</div>
						)}
						{error && <p role="alert" className="text-sm text-danger">{error}</p>}
						<div className="flex justify-end gap-2">
							<Button type="button" variant="outline" size="sm" disabled={saving} onClick={close}>
								{t("common.cancel")}
							</Button>
							<Button type="submit" size="sm" disabled={saving}>
								{saving ? t("common.saving") : t("common.save")}
							</Button>
						</div>
					</form>
				)}
			</div>
		</div>
	);
}
