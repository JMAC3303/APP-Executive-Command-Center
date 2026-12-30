# Leadership knowledge base: how to use it

Open **Knowledge base** in the menu. Only executives can see it.

| Tab | What it is for |
| --- | --- |
| Company vision | Mission, direction, objectives, the seven pillars and the products |
| Business model | The official plan, projections, pricing, targets and conflicting assumptions |
| Brain dump | Ideas, transcripts, meeting notes, questions and proposed strategies |
| Official decisions | What has been approved, and what is waiting for approval |

## Each day

1. Put a thought in **Brain dump** and select **Share**. It changes nothing else.
2. Read what the other person added. Use **Discuss** or **Ask for clarification**.
3. When an idea is ready, select **Propose for approval**.
4. The other person selects **Review the proposal**, then approves it, rejects it or asks for changes.
5. On an approved idea, select **Make a task**.

Company text starts as a draft. It is official after **Approve**. Changing approved text needs a reason, and the old wording stays in the history.

To require that one person approves what the other wrote, turn on the second approver in **Settings**.

**Activity** lists every change, comment, approval and import, with who and when.

## Google Drive

1. In Google Drive, create a folder named **LIFE OS Leadership Knowledge Base** and share it with the other executive only.
2. In the Knowledge base, select **Connect folder** and paste the folder's link.

You can add document links and use the folder with Claude straight away. To let **Refresh** list the files and their dates, the app needs its own read-only Google account. This is free and is done once:

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable the **Google Drive API**.
2. Under **IAM & Admin**, **Service accounts**, create a service account. It needs no roles.
3. Open it, then **Keys**, **Add key**, **JSON**. If this is blocked, your Google Workspace administrator has to allow service account keys.
4. In Supabase, under **Edge Functions**, **Secrets**, add `ECC_GOOGLE_SERVICE_ACCOUNT` with the whole content of the file. Then delete the file. Never put it in chat, email or this repository.
5. Share the Drive folder with the service account's email address as **Viewer**.
6. Select **Refresh** in the Knowledge base.

The app reads names, dates and who changed a file. It does not read what is inside a file, and it cannot change one.

## Both Claude accounts

1. After you approve something, open **Files and Claude setup** and select **Download approved direction**. Put the file in the shared folder in place of the older copy.
2. Each person connects Google Drive in their own Claude account.
3. Each person selects **Copy instructions** and pastes them into the instructions of a Claude project.

The download holds only approved items. It includes approved financial figures.
