# Chat

## Deploy

1. Create a Render Node web service.
2. Set `CHAT_KEY_NORTH`, `CHAT_KEY_SOUTH`, `CHAT_KEY_EAST`, `CHAT_KEY_WEST`, and `CHAT_KEY_CENTER` in the Render environment. Assign each the corresponding four-digit key; keep these values out of the HTML and repository.
3. Set the web service's build command to `npm install` and start command to `npm start`.
4. The `SERVER_URL` in `index.html` is set to `https://chat-0vqk.onrender.com`. The HTML file can then be downloaded or hosted separately.

The server keeps the most recent 100 messages separately for Group chat, General, Updates & Planning, and each direct-message thread. All five accounts can access the three shared channels. The four outer heads can access only their own DM with The Head; The Head can switch between the shared channels and all four DMs. Messages are lost whenever the server restarts or redeploys, and are not shared across multiple server instances. Join/leave notices are temporary and are not included in history.

The keys map to Northern Head, Southern Head, Eastern Head, Western Head, and The Head, respectively. They are shared four-digit access codes, not strong personal-account passwords; anyone with a code can use that account.