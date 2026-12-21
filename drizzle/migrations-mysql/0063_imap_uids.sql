CREATE TABLE `imap_mailboxes` (
	`mailbox_key` varchar(191) NOT NULL,
	`mailbox_id` varchar(191) NOT NULL,
	`uid_validity` bigint NOT NULL,
	`uid_next` bigint NOT NULL DEFAULT 1,
	CONSTRAINT `imap_mailboxes_mailbox_key` PRIMARY KEY(`mailbox_key`)
);
--> statement-breakpoint
CREATE INDEX `imap_mailboxes_mailbox_idx` ON `imap_mailboxes` (`mailbox_id`);
--> statement-breakpoint
CREATE TABLE `imap_message_uids` (
	`id` varchar(191) NOT NULL,
	`mailbox_key` varchar(191) NOT NULL,
	`message_id` varchar(191) NOT NULL,
	`uid` bigint NOT NULL,
	CONSTRAINT `imap_message_uids_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `imap_message_uids_mailbox_uid_idx` ON `imap_message_uids` (`mailbox_key`, `uid`);
--> statement-breakpoint
CREATE UNIQUE INDEX `imap_message_uids_mailbox_msg_idx` ON `imap_message_uids` (`mailbox_key`, `message_id`);
--> statement-breakpoint
CREATE INDEX `imap_message_uids_msg_idx` ON `imap_message_uids` (`message_id`);
