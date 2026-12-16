require("dotenv").config();

const http = require("http");
const express = require("express");
const cors = require("cors");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");
const { CronJob } = require("cron");

const db = require("./config/db");
const messageController = require("./controllers/messageController");
const registerPersonalChatHandlers = require("./handlers/personalChat");
const mediaController = require("./controllers/mediaController");
const messageArchiveService = require("./services/messageArchiveService");

const app = express();
const server = http.createServer(app);

const PORT = Number(process.env.PORT) || 5000;
const ARCHIVE_CRON_SCHEDULE = process.env.ARCHIVE_CRON_SCHEDULE || "0 2 * * *";
const ARCHIVE_TIMEZONE = process.env.ARCHIVE_TIMEZONE || "Asia/Kolkata";
let archiveJob = null;
const requiredEnvironment = ["DB_HOST", "DB_USER", "DB_NAME", "JWT_SECRET"];
const missingEnvironment = requiredEnvironment.filter(key => !process.env[key]);
if (missingEnvironment.length) {
  console.error(`Missing required environment variable(s): ${missingEnvironment.join(", ")}`);
  process.exit(1);
}
const allowedOrigins = (process.env.FRONTEND_ORIGIN ||
  "http://127.0.0.1:5500,http://localhost:5500")
  .split(",")
  .map(origin => origin.trim())
  .filter(Boolean);

const corsOptions = {
  origin(origin, callback) {
    // Allow requests without an Origin header (e.g. curl/Postman).
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error(`CORS blocked this origin: ${origin}`));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"]
};

app.use(cors(corsOptions));
app.use(express.json({ limit: "20kb" }));

app.get("/api/health", async (req, res) => {
  try {
    await db.query("SELECT 1");
    return res.status(200).json({
      success: true,
      message: "Group Chat API, MySQL and Socket.IO server are connected."
    });
  } catch (error) {
    console.error("Health check error:", error);
    return res.status(500).json({
      success: false,
      message: "API is running, but MySQL is unavailable."
    });
  }
});

app.use("/api/auth", require("./routes/authRoutes"));
app.use("/api/messages", require("./routes/messageRoutes"));
app.use("/api/users", require("./routes/userRoutes"));
app.use("/api/media", require("./routes/mediaRoutes"));
app.use("/api/ai", require("./routes/aiRoutes"));

app.use((req, res) => {
  res.status(404).json({ success: false, message: "Route not found." });
});

app.use((error, req, res, next) => {
  console.error("Request error:", error.message);
  if (res.headersSent) return next(error);
  res.status(500).json({ success: false, message: "Internal server error." });
});

const io = new Server(server, {
  cors: {
    origin: allowedOrigins,
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type", "Authorization"]
  }
});

// Authenticate every Socket.IO connection using the JWT returned by /api/auth/login.
// The client sends it as: io(SOCKET_URL, { auth: { token } }).
io.use((socket, next) => {
  try {
    const token = socket.handshake.auth?.token;

    if (!token) {
      return next(new Error("Authentication token required."));
    }

    if (!process.env.JWT_SECRET) {
      console.error("JWT_SECRET is missing from backend/.env");
      return next(new Error("Server authentication is not configured."));
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (!decoded || !decoded.id) {
      return next(new Error("Invalid authentication token."));
    }

    // Store the authenticated identity on Socket.IO's supported data object.
    socket.data.user = {
      id: decoded.id,
      email: decoded.email || null
    };

    return next();
  } catch (error) {
    console.error("Socket authentication failed:", error.message);
    return next(new Error("Invalid or expired token."));
  }
});

function broadcastMessage(message) {
  io.emit("new_message", message);
  console.log(
    `Broadcast message ${message.id} to ${io.engine.clientsCount} connected client(s).`
  );
}

app.set("broadcastMessage", broadcastMessage);

io.on("connection", socket => {
  registerPersonalChatHandlers(io, socket);

  socket.on("join_group_lounge", async (acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    try {
      await socket.join("group_lounge");
      reply({ success: true, message: "Joined the Group Lounge." });
    } catch (error) {
      console.error("join_group_lounge error:", error);
      reply({ success: false, message: "Unable to join the Group Lounge." });
    }
  });
  console.log(`Authenticated Socket.IO client connected (user ${socket.data.user.id}).`);

  socket.emit("connection_status", {
    success: true,
    message: "Live chat connection established."
  });

  socket.on("send_message", async (payload, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};

    try {
      const savedMessage = await messageController.saveMessage(
        socket.data.user.id,
        payload && payload.message
      );

      broadcastMessage(savedMessage);
      reply({
        success: true,
        message: "Message sent successfully.",
        data: savedMessage
      });
    } catch (error) {
      console.error("Socket send_message error:", error);
      reply({
        success: false,
        message: error.status ? error.message : "Unable to send message."
      });
    }
  });

  socket.on("share_media", async (payload = {}, acknowledge) => {
    const reply = typeof acknowledge === "function" ? acknowledge : () => {};
    try {
      const chatType = payload.chatType === "personal" ? "personal" : "group";
      let targetRoom;
      let mediaMessage;

      if (chatType === "personal") {
        const recipientId = Number(payload.recipientId);
        if (!socket.data.personalRoom || recipientId !== Number(socket.data.personalRecipientId)) {
          return reply({ success: false, message: "Open the intended personal chat before sharing media." });
        }

        // Persist the media against both users before notifying either client.
        mediaMessage = await mediaController.createMediaMessage(socket.data.user.id, { ...payload });
        try {
          mediaMessage = await mediaController.savePersonalMediaMessage(
            socket.data.user.id,
            recipientId,
            mediaMessage
          );
        } catch (saveError) {
          await mediaController.deleteUploadedObject(socket.data.user.id, mediaMessage.key).catch(cleanupError =>
            console.error("Could not clean up unshared S3 object:", cleanupError.message)
          );
          throw saveError;
        }
        targetRoom = socket.data.personalRoom;
        io.to(targetRoom).emit("new_media", mediaMessage);
      } else {
        if (!socket.rooms.has("group_lounge")) {
          return reply({ success: false, message: "Join the Group Lounge before sharing media." });
        }
        mediaMessage = await mediaController.createMediaMessage(socket.data.user.id, { ...payload });
        try {
          mediaMessage = await mediaController.saveGroupMediaMessage(socket.data.user.id, mediaMessage);
        } catch (saveError) {
          await mediaController.deleteUploadedObject(socket.data.user.id, mediaMessage.key).catch(cleanupError =>
            console.error("Could not clean up unshared S3 object:", cleanupError.message)
          );
          throw saveError;
        }
        targetRoom = "group_lounge";
        io.to(targetRoom).emit("new_media", mediaMessage);
      }

      console.log(`Media ${mediaMessage.key} shared in ${targetRoom}.`);
      return reply({ success: true, data: mediaMessage });
    } catch (error) {
      console.error("share_media error:", error);
      return reply({ success: false, message: error.status ? error.message : "Unable to share media." });
    }
  });

  socket.on("disconnect", reason => {
    console.log(`Socket disconnected (user ${socket.data.user.id}): ${reason}`);
  });
});

server.listen(PORT, async () => {
  try {
    await mediaController.ensurePersonalMediaTable();
    await mediaController.ensureGroupMediaTable();
    await messageArchiveService.ensureArchiveTable();

    archiveJob = new CronJob(
      ARCHIVE_CRON_SCHEDULE,
      async () => {
        try {
          await messageArchiveService.archiveOldMessages();
        } catch (archiveError) {
          console.error("[message-archive] Scheduled run failed:", archiveError.message);
        }
      },
      null,
      true,
      ARCHIVE_TIMEZONE
    );

    console.log("Personal and group media history tables are ready.");
    console.log(`Message archiving scheduled: "${ARCHIVE_CRON_SCHEDULE}" (${ARCHIVE_TIMEZONE}).`);
    console.log(`Group Chat API running at http://127.0.0.1:${PORT}`);
    console.log(`Socket.IO server running at http://127.0.0.1:${PORT}`);
    console.log(`Allowed frontend origins: ${allowedOrigins.join(", ")}`);
  } catch (error) {
    console.error("Unable to initialize personal media history table:", error);
    server.close(() => process.exit(1));
  }
});

let isShuttingDown = false;
function shutdown() {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log("\nShutting down server...");
  if (archiveJob) archiveJob.stop();
  io.close(async () => {
    try {
      await db.end();
    } catch (error) {
      console.error("Error closing MySQL pool:", error);
    } finally {
      process.exit(0);
    }
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
