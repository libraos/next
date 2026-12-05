# Pull to local applies an uploaded task's result from the checkout

Issue: a cloud task LibraOS Engine ran from an upload of the local checkout comes back only as its branch `agentd/<id>` in that checkout, never on origin. The branch is the base, a commit of the person's uncommitted changes at upload, then the job's commits. Pull to local fetched every cloud task's branch from origin and fast-forwarded, so it failed for such a task, and fast-forwarding couldn't work over the uncommitted changes that went up with the upload.

- **Where the result is.** The server reads Engine's `result_location` and the upload's commit (`upload_head` in the task's body). When the result is in the checkout, or a cloud task's branch isn't on origin, Pull to local reads the local branch and fetches nothing. A pushed task is fetched and merged as before.
- **Apply, not merge.** The job's own changes, from the uploaded commit to the branch's tip, are applied 3-way onto the working tree: into a scratch index holding the working tree, then onto the files only when all of it applied. HEAD, the branch, the index and the person's edits stay. On a conflict no file changes, and the card names the conflicting files; an untracked or ignored file or folder where the job adds one counts as a conflict, since `git apply` would remove files before failing on it, a file edited while the pull runs counts as one too, and a write that still fails partway puts back only what it wrote, without going through a link out of the checkout, and names any file it leaves as it is. Without Engine's record of the uploaded commit, the commit right after the branch's fork is taken when it is Engine's commit of uploaded changes.
- **Check out the branch** sits beside Pull to local when Engine says the branch is in the checkout, and is offered on any such conflict. It is refused while the checkout has uncommitted changes, with the reason.
- **Review changes** of an uploaded task shows the diff from the uploaded commit to the tip, so the person's own work in progress isn't shown as the job's.

Upstream files changed:

- `apps/web/src/i18n/translations/*.json`: the card's and the review dialog's new copy, translated where the locale has its neighbours; a duplicated "Check failed" key collapsed onto its translation.
