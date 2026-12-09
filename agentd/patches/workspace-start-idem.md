# Start in a workspace: one request key per task, so a retry never makes a second task

No upstream file changes.

The Start dialog sends a key with a task for a workspace and LibraOS Engine receives it as `workspace new --idem KEY`. Pressing Start again for the same task, for example after the connection ended part way, sends the same key, and Engine returns the task the first request made. Changing the task makes a new key.
