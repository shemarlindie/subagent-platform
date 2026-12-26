CREATE TABLE `project_approvals` (
	`owner` text NOT NULL,
	`provider` text NOT NULL,
	`repository` text NOT NULL,
	`id` text NOT NULL,
	`identity` text NOT NULL,
	`main` text,
	`servers` integer NOT NULL,
	`version` text NOT NULL,
	CONSTRAINT `project_approvals_pk` PRIMARY KEY(`owner`, `provider`, `repository`)
);
--> statement-breakpoint
ALTER TABLE `project_roots` ADD `revision` text;