-- The Claude switch for the user's own settings changes its key, in saved
-- settings and in the choices each task keeps.
UPDATE `user_settings`
SET `body` = json_remove(
  json_set(`body`, '$.providers.claude.claude_code_settings', json(`body` -> '$.providers.claude.settings_files')),
  '$.providers.claude.settings_files'
)
WHERE json_type(`body`, '$.providers.claude.settings_files') IS NOT NULL;
--> statement-breakpoint
UPDATE `tasks`
SET `body` = json_remove(
  json_set(`body`, '$.provider_options.claude.claude_policy.claude_code_settings', json(`body` -> '$.provider_options.claude.claude_policy.settings_files')),
  '$.provider_options.claude.claude_policy.settings_files'
)
WHERE json_type(`body`, '$.provider_options.claude.claude_policy.settings_files') IS NOT NULL;
