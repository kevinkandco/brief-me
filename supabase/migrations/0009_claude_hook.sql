-- Live feed from Claude Code on Kevin's Mac: token for /api/claude-hook.
insert into app_secrets (key, value) values ('claude_hook_token', encode(extensions.gen_random_bytes(24), 'hex')) on conflict (key) do nothing;
