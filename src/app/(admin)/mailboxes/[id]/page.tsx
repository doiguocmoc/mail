"use client";

import { useParams } from "next/navigation";
import { useSettingsModal } from "@/components/settings/settings-modal-context";
import { MailboxSettingsView } from "./MailboxSettingsView";

export default function MailboxSettingsPage() {
	const params = useParams<{ id: string }>();
	const settingsModal = useSettingsModal();
	const mailboxId = settingsModal?.mailboxId ?? params.id;

	return <MailboxSettingsView mailboxId={mailboxId} />;
}
