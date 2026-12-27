UPDATE user_settings
SET body = json_remove(body, '$.task.budget.max_runtime_minutes')
WHERE json_type(body, '$.task.budget.max_runtime_minutes') IS NOT NULL;
--> statement-breakpoint
UPDATE tasks
SET body = json_remove(body, '$.budget.max_runtime_minutes')
WHERE json_type(body, '$.budget.max_runtime_minutes') IS NOT NULL;
--> statement-breakpoint
UPDATE tasks
SET error = concat_ws(' ', 'Runtime limit reached.', nullif(error, '')), error_code = NULL
WHERE error_code = 'runtime_budget_exhausted';
--> statement-breakpoint
UPDATE task_turns
SET error = concat_ws(' ', 'Runtime limit reached.', nullif(error, '')), error_code = NULL
WHERE error_code = 'runtime_budget_exhausted';
--> statement-breakpoint
-- Look up failures by task and type using events_task_type.
UPDATE events
SET data = json_remove(
  json_set(data, '$.error', concat_ws(' ', 'Runtime limit reached.', nullif(json_extract(data, '$.error'), ''))),
  '$.error_code'
)
WHERE id IN (
  SELECT e.id FROM tasks t CROSS JOIN events e ON e.task_key = t.key
  WHERE e.type = 'task.failed'
    AND CASE WHEN json_valid(e.data) THEN json_extract(e.data, '$.error_code') END = 'runtime_budget_exhausted'
);
