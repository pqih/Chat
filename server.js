const { createServer } = require("node:http");
const { randomUUID, timingSafeEqual } = require("node:crypto");
const cors = require("cors");
const express = require("express");
const { Server } = require("socket.io");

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

const MAX_CHAT_HISTORY = 100;
const chatHistory = [];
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
  let historyRequested = false;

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
    io.emit("system message", { message: `${accountName} joined the chat.` });
    acknowledge({ ok: true, username: accountName });
  });

  socket.on("typing", (isTyping) => {
    if (typeof isTyping !== "boolean" || !socket.data.username || socket.data.isTyping === isTyping) {
      return;
    }

    socket.data.isTyping = isTyping;
    socket.broadcast.emit("typing", {
      socketId: socket.id,
      username: socket.data.username,
      isTyping,
    });
  });

  socket.on("disconnect", () => {
    if (!socket.data.username) {
      return;
    }

    if (socket.data.isTyping) {
      socket.broadcast.emit("typing", {
        socketId: socket.id,
        username: socket.data.username,
        isTyping: false,
      });
    }

    io.emit("system message", {
      message: `${socket.data.username} left the chat.`,
    });
  });

  socket.on("load history", () => {
    if (!socket.data.username) {
      socket.emit("chat history error", { message: "Sign in to load chat history." });
      return;
    }

    if (historyRequested) {
      return;
    }

    historyRequested = true;
    socket.emit("chat history", chatHistory);
  });

  socket.on("chat message", (payload, acknowledge) => {
    const message = typeof payload === "string" ? payload : payload?.message;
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

    const savedMessage = {
      id: randomUUID(),
      username: socket.data.username,
      message: message.trim().slice(0, 2000),
      created_at: new Date().toISOString(),
    };
    chatHistory.push(savedMessage);
    if (chatHistory.length > MAX_CHAT_HISTORY) {
      chatHistory.shift();
    }

    io.emit("chat message", {
      ...savedMessage,
      socketId: socket.id,
    });
    if (typeof acknowledge === "function") {
      acknowledge({ ok: true, id: savedMessage.id });
    }
  });
});

const port = process.env.PORT || 3000;
httpServer.listen(port, () => {
  console.log(`Chat server listening on port ${port}`);
});
