UPDATE `user_settings`
SET `body` = json_remove(`body`, '$.panel.changes_wrap_lines')
WHERE json_type(`body`, '$.panel.changes_wrap_lines') IS NOT NULL;
--> statement-breakpoint
-- An incomplete create followed by a delete keeps both flags in the old rows.
UPDATE turn_files SET status = 'deleted'
FROM file_changes AS f JOIN tasks AS t ON t.key = f.task_key
WHERE f.scope = 'turn' AND f.created AND f.deleted
  AND turn_files.task_key = t.key AND turn_files.turn = t.current_turn
  AND turn_files.path = f.path;
