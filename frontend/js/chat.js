const token = localStorage.getItem("gatherToken");
let currentUser = JSON.parse(localStorage.getItem("gatherUser") || "null");

if (!token || !currentUser) {
  window.location.replace("login.html");
  throw new Error("Authentication required.");
}

const messagesArea = document.getElementById("messagesArea");
const messagesList = document.getElementById("messagesList");
const emptyState = document.getElementById("emptyState");
const messageInput = document.getElementById("messageInput");
const messageForm = document.getElementById("messageForm");
const sendBtn = document.getElementById("sendBtn");
const memberStatus = document.getElementById("memberStatus");
const mediaInput = document.getElementById("mediaInput");
const mediaHint = document.getElementById("mediaHint");
const aiSuggestions = window.GatherAI?.setup({
  input: messageInput,
  container: document.getElementById("aiAssist"),
  token
});

const messagesById = new Map();
let socket;
let manuallyClosed = false;

document.getElementById("profileName").textContent = currentUser.name || "Member";
document.getElementById("profileAvatar").textContent = (currentUser.name || "U").charAt(0).toUpperCase();

function closeSocket() {
  manuallyClosed = true;
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
}

document.getElementById("logoutBtn").addEventListener("click", () => {
  closeSocket();
  localStorage.removeItem("gatherToken");
  localStorage.removeItem("gatherUser");
  window.location.href = "login.html";
});

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[char]));
}

function formatTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function renderMessages() {
  const messages = Array.from(messagesById.values()).sort((a, b) => {
    const timeDifference = new Date(a.createdAt) - new Date(b.createdAt);
    return timeDifference || Number(a.id) - Number(b.id);
  });

  messagesList.innerHTML = "";
  emptyState.hidden = messages.length > 0;

  messages.forEach(item => {
    const mine = Number(item.userId) === Number(currentUser.id);
    const row = document.createElement("article");
    row.className = `message-row ${mine ? "mine" : ""}`;

    const initials = escapeHTML((item.senderName || "U").trim().charAt(0).toUpperCase());
    const contentHTML = item.type === "media" ? renderMediaContent(item) : escapeHTML(item.message || "").replace(/\n/g, "<br>");
    row.innerHTML = `
      <div class="message-avatar ${mine ? "mine-avatar" : ""}">${initials}</div>
      <div class="message-content">
        <div class="message-heading">
          <strong>${mine ? "You" : escapeHTML(item.senderName || "Member")}</strong>
          <time>${formatTime(item.createdAt)}</time>
        </div>
        <div class="message-bubble">${contentHTML}</div>
      </div>`;
    messagesList.appendChild(row);
    row.querySelectorAll("img.message-media").forEach(image => {
      image.addEventListener("error", () => {
        const fallback = document.createElement("a");
        fallback.className = "message-file-link";
        fallback.href = image.src;
        fallback.target = "_blank";
        fallback.rel = "noopener noreferrer";
        fallback.textContent = `Image preview unavailable — open ${image.alt || "file"}`;
        image.replaceWith(fallback);
      }, { once: true });
    });
  });

  messagesArea.scrollTop = messagesArea.scrollHeight;
}

function renderMediaContent(media) {
  const url = escapeHTML(media.url || "#");
  const name = escapeHTML(media.fileName || "Shared file");
  const mime = String(media.mimeType || "").toLowerCase();
  if (mime.startsWith("image/")) return `<a href="${url}" target="_blank" rel="noopener noreferrer"><img class="message-media" src="${url}" alt="${name}" loading="lazy"></a><a href="${url}" target="_blank" rel="noopener noreferrer">${name}</a>`;
  if (mime.startsWith("video/")) return `<video class="message-media" controls preload="metadata"><source src="${url}" type="${escapeHTML(mime)}">Your browser cannot play this video.</video><a href="${url}" target="_blank" rel="noopener noreferrer">${name}</a>`;
  if (mime.startsWith("audio/")) return `<audio class="message-audio" controls preload="metadata"><source src="${url}" type="${escapeHTML(mime)}">Your browser cannot play this audio.</audio><a href="${url}" target="_blank" rel="noopener noreferrer">${name}</a>`;
  return `<a class="message-file-link" href="${url}" target="_blank" rel="noopener noreferrer">📎 ${name}</a>`;
}

function addMessage(message) {
  if (!message || message.id == null) return;
  const id = String(message.id);
  if (messagesById.has(id)) return; // Avoid duplicates between acknowledgement and broadcast.
  messagesById.set(id, message);
  renderMessages();
}

function handleAuthenticationFailure() {
  closeSocket();
  localStorage.removeItem("gatherToken");
  localStorage.removeItem("gatherUser");
  window.location.replace("login.html");
}

async function loadMessages() {
  const response = await fetch(`${window.API_BASE_URL}/messages`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` }
  });

  const result = await response.json();
  if (response.status === 401) {
    handleAuthenticationFailure();
    throw new Error("Session expired. Please log in again.");
  }
  if (!response.ok) throw new Error(result.message || "Unable to load messages.");

  (Array.isArray(result.messages) ? result.messages : []).forEach(message => {
    messagesById.set(String(message.id), message);
  });
  renderMessages();
}

function connectSocketIO() {
  if (manuallyClosed) return;

  if (typeof window.io !== "function") {
    memberStatus.textContent = "Socket.IO client unavailable";
    console.error("Socket.IO client script did not load. Check your internet connection or CDN access.");
    return;
  }

  socket = window.io(window.SOCKET_URL, {
    auth: { token },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000
  });

  socket.on("connect", () => {
    memberStatus.textContent = "Live · connected";
    socket.emit("join_group_lounge", result => {
      if (!result || !result.success) console.error("Could not join Group Lounge:", result?.message);
    });
  });

  socket.on("connection_status", status => {
    if (status && status.message) console.info(status.message);
  });

  socket.on("new_message", message => {
    addMessage(message);
    if (Number(message?.userId) !== Number(currentUser.id) && message?.message) {
      aiSuggestions?.showReplies(message.message);
    }
  });
  socket.on("new_media", media => addMessage(media));

  socket.on("disconnect", reason => {
    if (!manuallyClosed) memberStatus.textContent = "Reconnecting…";
    console.info("Socket.IO disconnected:", reason);
  });

  socket.on("connect_error", error => {
    memberStatus.textContent = "Connection interrupted";
    console.error("Socket.IO connection error:", error.message);

    if (/authentication|invalid or expired token/i.test(error.message)) {
      handleAuthenticationFailure();
    }
  });
}

messageForm.addEventListener("submit", event => {
  event.preventDefault();
  const message = messageInput.value.trim();
  if (!message) return;

  if (!socket || !socket.connected) {
    alert("Chat is reconnecting. Please wait a moment and try again.");
    return;
  }

  sendBtn.disabled = true;

  socket.timeout(10000).emit("send_message", { message }, (error, result) => {
    sendBtn.disabled = false;
    messageInput.focus();

    if (error) {
      alert("The server did not respond. Please try sending the message again.");
      return;
    }

    if (!result || !result.success) {
      alert((result && result.message) || "Message could not be sent.");
      return;
    }

    messageInput.value = "";
    // The sender also receives "new_message"; addMessage prevents duplicates.
    addMessage(result.data);
  });
});

async function uploadAndShareMedia(file) {
  if (!file) return;
  if (!socket || !socket.connected) {
    alert("Chat is reconnecting. Please wait before sharing a file.");
    mediaInput.value = "";
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    alert("File is too large. Maximum size is 20 MB.");
    mediaInput.value = "";
    return;
  }

  mediaInput.disabled = true;
  mediaHint.textContent = `Uploading ${file.name}...`;
  try {
    const formData = new FormData();
    formData.append("file", file);
    const response = await fetch(`${window.API_BASE_URL}/media/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData
    });
    const result = await response.json().catch(() => ({}));
    if (response.status === 401) return handleAuthenticationFailure();
    if (!response.ok || !result.success) throw new Error(result.message || "Upload failed.");

    const media = { ...result.media, senderName: currentUser.name || "Member", chatType: "group" };
    socket.timeout(15000).emit("share_media", media, (error, acknowledgement) => {
      if (error) {
        mediaHint.textContent = "Uploaded, but sharing timed out. Please try again.";
        return;
      }
      if (!acknowledgement || !acknowledgement.success) {
        mediaHint.textContent = acknowledgement?.message || "Media could not be shared.";
        return;
      }
      addMessage(acknowledgement.data);
      mediaHint.textContent = "Media shared. Images, videos and documents · max 20 MB";
    });
  } catch (error) {
    console.error("Media upload failed:", error);
    mediaHint.textContent = error.message || "Media upload failed.";
  } finally {
    mediaInput.disabled = false;
    mediaInput.value = "";
  }
}

mediaInput.addEventListener("change", () => uploadAndShareMedia(mediaInput.files?.[0]));

messageInput.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    messageForm.requestSubmit();
  }
});

window.addEventListener("beforeunload", closeSocket);

// Load saved history and connect the real-time Socket.IO channel.
connectSocketIO();
loadMessages().catch(error => console.error("Initial message load failed:", error));
