-- Workers' results held only the main agent's tokens, so mark these as partial.
-- A result belongs to the turn it arrived in, up to the next turn's start.
UPDATE task_turns SET tokens = (
  SELECT json_object('input', input, 'cache_read', cache_read, 'cache_write', cache_write, 'output', output, 'partial', json('true'))
  FROM (
    SELECT coalesce(sum(json_extract(e.data, '$.usage.input_tokens')), 0) AS input,
           coalesce(sum(json_extract(e.data, '$.usage.cache_read_input_tokens')), 0) AS cache_read,
           coalesce(sum(json_extract(e.data, '$.usage.cache_creation_input_tokens')), 0) AS cache_write,
           coalesce(sum(json_extract(e.data, '$.usage.output_tokens')), 0) AS output
    FROM events e
    WHERE e.task_key = task_turns.task_key AND e.type = 'agent.completed'
      AND json_valid(e.data) AND e.timestamp >= task_turns.started_at
      AND coalesce(e.timestamp < (
        SELECT later.started_at FROM task_turns later
        WHERE later.task_key = task_turns.task_key AND later.turn > task_turns.turn
          AND later.started_at IS NOT NULL
        ORDER BY later.turn LIMIT 1
      ), true)
  )
  WHERE input + cache_read + cache_write + output > 0
);
