CREATE TABLE `imap_mailboxes` (
	`mailbox_key` text PRIMARY KEY NOT NULL,
	`mailbox_id` text NOT NULL,
	`uid_validity` integer NOT NULL,
	`uid_next` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `imap_mailboxes_mailbox_idx` ON `imap_mailboxes` (`mailbox_id`);
--> statement-breakpoint
CREATE TABLE `imap_message_uids` (
	`id` text PRIMARY KEY NOT NULL,
	`mailbox_key` text NOT NULL,
	`message_id` text NOT NULL,
	`uid` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `imap_message_uids_mailbox_uid_idx` ON `imap_message_uids` (`mailbox_key`, `uid`);
--> statement-breakpoint
CREATE UNIQUE INDEX `imap_message_uids_mailbox_msg_idx` ON `imap_message_uids` (`mailbox_key`, `message_id`);
--> statement-breakpoint
CREATE INDEX `imap_message_uids_msg_idx` ON `imap_message_uids` (`message_id`);
