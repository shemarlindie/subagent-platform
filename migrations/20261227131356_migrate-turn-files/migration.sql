-- Workspace preparation cleared the old turn rows before task.started.
-- Advancing the counter alone did not, so skip starts we cannot confirm.
INSERT INTO turn_files (task_key, turn, path, status, source, additions, deletions)
SELECT f.task_key, t.current_turn, f.path,
       -- An incomplete create followed by a delete can set both flags.
       CASE WHEN f.deleted THEN 'deleted' WHEN f.created THEN 'added' ELSE 'modified' END,
       f.source,
       sum(substr(line.value, 1, 1) = '+'),
       sum(substr(line.value, 1, 1) = '-')
FROM file_changes f
JOIN tasks t ON t.key = f.task_key
LEFT JOIN json_each(f.hunks) h ON NOT f.incomplete
LEFT JOIN json_each(h.value, '$.lines') line
WHERE f.scope = 'turn'
  AND EXISTS (
    SELECT 1 FROM events e
    WHERE e.task_key = f.task_key AND e.type = 'task.started'
      AND CASE WHEN json_valid(e.data) THEN json_extract(e.data, '$.turn') END = t.current_turn
  )
GROUP BY f.task_key, f.path;
--> statement-breakpoint
-- A service restart ended the running turn without a task.turn_ended event.
UPDATE events SET chat = 1
WHERE type = 'task.interrupted' AND CASE WHEN json_valid(data) THEN json_extract(data, '$.reason') END = 'service_restart';
--> statement-breakpoint
UPDATE `user_settings`
SET `body` = json_remove(`body`, '$.panel.changes_wrap_lines')
WHERE json_type(`body`, '$.panel.changes_wrap_lines') IS NOT NULL;
