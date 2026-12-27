CREATE TABLE `turn_files` (
	`task_key` integer NOT NULL,
	`turn` integer NOT NULL,
	`path` text NOT NULL,
	`status` text NOT NULL,
	`source` text NOT NULL,
	`additions` integer,
	`deletions` integer,
	`no_git` integer,
	CONSTRAINT `turn_files_pk` PRIMARY KEY(`task_key`, `turn`, `path`),
	CONSTRAINT `fk_turn_files_task_key_turn_task_turns_task_key_turn_fk` FOREIGN KEY (`task_key`,`turn`) REFERENCES `task_turns`(`task_key`,`turn`) ON DELETE CASCADE
);
