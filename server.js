const { createServer } = require("node:http");
const { randomUUID, timingSafeEqual } = require("node:crypto");
const cors = require("cors");
const express = require("express");
const { Pool } = require("pg");
const { Server } = require("socket.io");

if (!process.env.DATABASE_URL) {
  throw new Error("Set DATABASE_URL to connect to the PostgreSQL database.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

const accounts = [
  { username: "Northern Head", key: process.env.CHAT_KEY_NORTH, envName: "CHAT_KEY_NORTH" },
  { username: "Southern Head", key: process.env.CHAT_KEY_SOUTH, envName: "CHAT_KEY_SOUTH" },
  { username: "Eastern Head", key: process.env.CHAT_KEY_EAST, envName: "CHAT_KEY_EAST" },
  { username: "Western Head", key: process.env.CHAT_KEY_WEST, envName: "CHAT_KEY_WEST" },
  { username: "The Head", key: process.env.CHAT_KEY_CENTER, envName: "CHAT_KEY_CENTER" },
];
const missingAccountKeys = accounts.filter((account) => !account.key).map((account) => account.envName);
if (missingAccountKeys.length) {
  throw new Error(`Set the account key environment variables: ${missingAccountKeys.join(", ")}`);
}
const invalidAccountKeys = accounts.filter((account) => !/^\d{4}$/.test(account.key));
if (invalidAccountKeys.length) {
  throw new Error(`Account keys must be four digits: ${invalidAccountKeys.map((account) => account.envName).join(", ")}`);
}
if (new Set(accounts.map((account) => account.key)).size !== accounts.length) {
  throw new Error("Each account must have a unique key.");
}

const MAX_CHAT_HISTORY = 200;
const CENTER_ACCOUNT = "The Head";
const GROUP_CHANNELS = {
  group: "Group chat",
  general: "General",
  updates: "Updates & Planning",
};
const DM_CHANNELS = {
  "dm-north": "Northern Head",
  "dm-south": "Southern Head",
  "dm-east": "Eastern Head",
  "dm-west": "Western Head",
};
const groupHistories = new Map(Object.keys(GROUP_CHANNELS).map((channel) => [channel, []]));
const directHistories = new Map(Object.keys(DM_CHANNELS).map((channel) => [channel, []]));

function canAccessChannel(username, channel) {
  if (groupHistories.has(channel)) {
    return true;
  }

  const otherAccount = DM_CHANNELS[channel];
  return Boolean(otherAccount && (username === CENTER_ACCOUNT || username === otherAccount));
}

async function storeMessage(history, channel, username, message) {
  const savedMessage = {
    id: randomUUID(),
    channel,
    username,
    message,
    created_at: new Date().toISOString(),
  };

  await pool.query(
    `INSERT INTO messages (id, channel, username, message, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [savedMessage.id, channel, username, message, savedMessage.created_at],
  );

  history.push(savedMessage);
  if (history.length > MAX_CHAT_HISTORY) {
    history.shift();
  }
  return savedMessage;
}

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS messages (
      id UUID PRIMARY KEY,
      channel TEXT NOT NULL,
      username TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    )
  `);

  const channels = [...Object.keys(GROUP_CHANNELS), ...Object.keys(DM_CHANNELS)];
  const { rows } = await pool.query(
    `SELECT id, channel, username, message, created_at
     FROM (
       SELECT id, channel, username, message, created_at,
         ROW_NUMBER() OVER (PARTITION BY channel ORDER BY created_at DESC, id DESC) AS position
       FROM messages
       WHERE channel = ANY($1)
     ) AS ranked_messages
     WHERE position <= $2
     ORDER BY channel, created_at, id`,
    [channels, MAX_CHAT_HISTORY],
  );

  for (const row of rows) {
    const history = groupHistories.get(row.channel) || directHistories.get(row.channel);
    history.push({
      ...row,
      created_at: row.created_at.toISOString(),
    });
  }
}

const app = express();
app.use(cors({ origin: "*" }));

app.get("/", (_req, res) => {
  res.send("Group chat server is running.");
});

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

io.on("connection", (socket) => {
  socket.data.username = null;
  socket.data.isTyping = false;
  socket.data.loginAttempts = 0;

  socket.on("authenticate", (value, acknowledge) => {
    if (typeof acknowledge !== "function") {
      return;
    }

    if (socket.data.username) {
      acknowledge({ ok: true, username: socket.data.username });
      return;
    }

    if (socket.data.loginAttempts >= 5) {
      acknowledge({
        ok: false,
        attemptsRemaining: 0,
        error: "Too many incorrect keys. Reload the page to try again.",
      });
      return;
    }

    const suppliedKey = Buffer.from(typeof value === "string" ? value.trim() : "", "utf8");
    let accountName = null;
    for (const account of accounts) {
      const expectedKey = Buffer.from(account.key, "utf8");
      if (suppliedKey.length === expectedKey.length && timingSafeEqual(suppliedKey, expectedKey)) {
        accountName = account.username;
      }
    }

    if (!accountName) {
      socket.data.loginAttempts += 1;
      const attemptsRemaining = 5 - socket.data.loginAttempts;
      acknowledge({
        ok: false,
        attemptsRemaining,
        error: attemptsRemaining
          ? `Incorrect key. ${attemptsRemaining} attempts remaining.`
          : "Too many incorrect keys. Reload the page to try again.",
      });
      if (!attemptsRemaining) {
        setTimeout(() => socket.disconnect(true), 100);
      }
      return;
    }

    socket.data.username = accountName;
    socket.data.typingChannel = null;
    for (const channel of Object.keys(GROUP_CHANNELS)) {
      socket.join(channel);
    }

    if (accountName === CENTER_ACCOUNT) {
      for (const channel of Object.keys(DM_CHANNELS)) {
        socket.join(channel);
      }
    } else {
      const dmChannel = Object.entries(DM_CHANNELS)
        .find(([, otherAccount]) => otherAccount === accountName)?.[0];
      if (dmChannel) {
        socket.join(dmChannel);
      }
    }

    io.emit("system message", { message: `${accountName} joined the chat.` });
    acknowledge({ ok: true, username: accountName });
  });

  socket.on("typing", (payload) => {
    const channel = payload?.channel;
    const isTyping = payload?.isTyping;
    if (!socket.data.username || typeof isTyping !== "boolean" || !canAccessChannel(socket.data.username, channel)) {
      return;
    }

    if (socket.data.isTyping && socket.data.typingChannel !== channel) {
      socket.to(socket.data.typingChannel).emit("typing", {
        socketId: socket.id,
        username: socket.data.username,
        channel: socket.data.typingChannel,
        isTyping: false,
      });
      socket.data.isTyping = false;
    }

    if (socket.data.isTyping === isTyping && socket.data.typingChannel === channel) {
      return;
    }

    socket.data.isTyping = isTyping;
    socket.data.typingChannel = isTyping ? channel : null;
    socket.to(channel).emit("typing", {
      socketId: socket.id,
      username: socket.data.username,
      channel,
      isTyping,
    });
  });

  socket.on("disconnect", () => {
    if (!socket.data.username) {
      return;
    }

    if (socket.data.isTyping && socket.data.typingChannel) {
      socket.to(socket.data.typingChannel).emit("typing", {
        socketId: socket.id,
        username: socket.data.username,
        channel: socket.data.typingChannel,
        isTyping: false,
      });
    }

    io.emit("system message", {
      message: `${socket.data.username} left the chat.`,
    });
  });

  socket.on("load history", (channel) => {
    if (!socket.data.username) {
      socket.emit("chat history error", { channel, message: "Sign in to load chat history." });
      return;
    }

    if (!canAccessChannel(socket.data.username, channel)) {
      socket.emit("chat history error", { channel, message: "You cannot access this chat." });
      return;
    }

    const history = groupHistories.get(channel) || directHistories.get(channel);
    socket.emit("chat history", { channel, messages: history });
  });

  socket.on("chat message", async (payload, acknowledge) => {
    const message = payload?.message;
    const channel = payload?.channel;
    if (typeof message !== "string" || !message.trim()) {
      if (typeof acknowledge === "function") {
        acknowledge({ ok: false, error: "Enter a message before sending." });
      }
      return;
    }

    if (!socket.data.username) {
      if (typeof acknowledge === "function") {
        acknowledge({ ok: false, error: "Sign in before sending messages." });
      }
      return;
    }

    if (!canAccessChannel(socket.data.username, channel)) {
      if (typeof acknowledge === "function") {
        acknowledge({ ok: false, error: "You cannot send messages in this chat." });
      }
      return;
    }

    const history = groupHistories.get(channel) || directHistories.get(channel);
    let savedMessage;
    try {
      savedMessage = await storeMessage(
        history,
        channel,
        socket.data.username,
        message.trim().slice(0, 2000),
      );
    } catch (error) {
      console.error("Failed to save chat message:", error);
      if (typeof acknowledge === "function") {
        acknowledge({ ok: false, error: "Unable to save message. Please try again." });
      }
      return;
    }

    const eventName = groupHistories.has(channel) ? "group message" : "dm message";
    io.to(channel).emit(eventName, {
      ...savedMessage,
      socketId: socket.id,
    });
    if (typeof acknowledge === "function") {
      acknowledge({ ok: true, id: savedMessage.id });
    }
  });
});

const port = process.env.PORT || 3000;
initializeDatabase()
  .then(() => {
    httpServer.listen(port, () => {
      console.log(`Chat server listening on port ${port}`);
    });
  })
  .catch((error) => {
    console.error("Unable to initialize the chat database:", error);
    process.exit(1);
  });
