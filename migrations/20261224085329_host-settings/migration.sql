-- Each host saves its own provider and profile models under `hosts`. Both hosts
-- start with the profile models they shared, so tasks keep running where they
-- do now. Codex was the only host before `host_providers`. Merging with
-- `json_patch` leaves out what a host never saved.
UPDATE `user_settings`
SET `body` = json_remove(
  json_set(`body`, '$.hosts', json_patch('{}', json_object(
    'codex', json_object(
      'task', json_object('provider', iif(
        json_type(`body`, '$.host_providers') IS NULL,
        `body` ->> '$.task.provider',
        `body` ->> '$.host_providers.codex'
      )),
      'models', json_object('profiles', json(`body` -> '$.models.profiles'))
    ),
    'claude-code', json_object(
      'task', json_object('provider', `body` ->> '$.host_providers.claude-code'),
      'models', json_object('profiles', json(`body` -> '$.models.profiles'))
    )
  ))),
  '$.host_providers',
  '$.task.provider',
  '$.models.profiles',
  '$.models.global'
);
