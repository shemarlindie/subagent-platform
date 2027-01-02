UPDATE user_settings
SET body = json_remove(body, '$.approvals.execution_mode')
WHERE json_type(body, '$.approvals.execution_mode') IS NOT NULL;
