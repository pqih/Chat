# Chat

## Deploy

1. Create a Render Node web service.
2. Set `CHAT_KEY_NORTH`, `CHAT_KEY_SOUTH`, `CHAT_KEY_EAST`, `CHAT_KEY_WEST`, and `CHAT_KEY_CENTER` in the Render environment. Assign each the corresponding four-digit key; keep these values out of the HTML and repository.
3. Set the web service's build command to `npm install` and start command to `npm start`.
4. Set `SERVER_URL` at the top of `index.html` to the deployed web service URL. The HTML file can then be downloaded or hosted separately.

The server keeps the most recent 100 chat messages in memory and sends them to each signed-in client. Messages are lost whenever the server restarts or redeploys, and are not shared across multiple server instances. Join/leave notices are temporary and are not included in history.

The keys map to Northern Head, Southern Head, Eastern Head, Western Head, and The Head, respectively. They are shared four-digit access codes, not strong personal-account passwords; anyone with a code can use that account.