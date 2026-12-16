const token = localStorage.getItem("gatherToken");
const currentUser = JSON.parse(localStorage.getItem("gatherUser") || "null");

if (!token || !currentUser) {
  window.location.replace("login.html");
  throw new Error("Authentication required.");
}

const statusEl = document.getElementById("personalStatus");
const joinForm = document.getElementById("joinRoomForm");
const recipientEmailInput = document.getElementById("recipientEmail");
const joinButton = document.getElementById("joinRoomBtn");
const messagesEl = document.getElementById("personalMessages");
const emptyEl = document.getElementById("personalEmpty");
const messageForm = document.getElementById("personalMessageForm");
const messageInput = document.getElementById("personalMessageInput");
const sendButton = document.getElementById("personalSendBtn");
const mediaInput = document.getElementById("personalMediaInput");
const aiSuggestions = window.GatherAI?.setup({
  input: messageInput,
  container: document.getElementById("aiAssist"),
  token
});

let socket = null;
let activeRecipient = null;
let joiningRoom = false;
const seenMessages = new Set();

function setStatus(message) {
  statusEl.textContent = message;
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;"
  }[char]));
}

function displayMessage(message) {
  if (!message || message.id == null || seenMessages.has(String(message.id))) return;
  seenMessages.add(String(message.id));
  emptyEl.hidden = true;

  const ownMessage = Number(message.senderId) === Number(currentUser.id);
  const article = document.createElement("article");
  article.className = `personal-message ${ownMessage ? "mine" : ""}`;
  const date = new Date(message.createdAt);
  const time = Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  const contentHTML = message.type === "media" ? renderMediaContent(message) : escapeHTML(message.message || "").replace(/\n/g, "<br>");
  article.innerHTML = `
    <strong>${ownMessage ? "You" : escapeHTML(message.senderName || "Member")}</strong>
    <div>${contentHTML}</div>
    <time>${time}</time>`;
  messagesEl.appendChild(article);
  article.querySelectorAll("img").forEach(image => {
    image.addEventListener("error", () => {
      const fallback = document.createElement("a");
      fallback.href = image.src;
      fallback.target = "_blank";
      fallback.rel = "noopener noreferrer";
      fallback.textContent = `Image preview unavailable — open ${image.alt || "file"}`;
      image.replaceWith(fallback);
    }, { once: true });
  });
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function renderMediaContent(media) {
  const url = escapeHTML(media.url || "#");
  const name = escapeHTML(media.fileName || "Shared file");
  const mime = String(media.mimeType || "").toLowerCase();
  if (mime.startsWith("image/")) return `<a href="${url}" target="_blank" rel="noopener noreferrer"><img src="${url}" alt="${name}" loading="lazy"></a><a href="${url}" target="_blank" rel="noopener noreferrer">${name}</a>`;
  if (mime.startsWith("video/")) return `<video controls preload="metadata"><source src="${url}" type="${escapeHTML(mime)}">Your browser cannot play this video.</video><a href="${url}" target="_blank" rel="noopener noreferrer">${name}</a>`;
  if (mime.startsWith("audio/")) return `<audio controls preload="metadata"><source src="${url}" type="${escapeHTML(mime)}">Your browser cannot play this audio.</audio><a href="${url}" target="_blank" rel="noopener noreferrer">${name}</a>`;
  return `<a href="${url}" target="_blank" rel="noopener noreferrer">📎 ${name}</a>`;
}

function renderHistory(history) {
  seenMessages.clear();
  messagesEl.querySelectorAll(".personal-message").forEach(node => node.remove());
  emptyEl.hidden = !Array.isArray(history) || history.length > 0;
  (Array.isArray(history) ? history : []).forEach(displayMessage);
}

function setComposerEnabled(enabled) {
  messageInput.disabled = !enabled;
  sendButton.disabled = !enabled;
}

function handleAuthenticationFailure() {
  if (socket) socket.disconnect();
  localStorage.removeItem("gatherToken");
  localStorage.removeItem("gatherUser");
  window.location.replace("login.html");
}

async function joinSelectedRecipient(recipient) {
  if (!socket || !socket.connected) {
    joinButton.disabled = false;
    setStatus("Connecting to chat server. Please wait and try again.");
    return false;
  }

  joiningRoom = true;
  setComposerEnabled(false);
  joinButton.disabled = true;

  return new Promise(resolve => {
    socket.timeout(10000).emit("join_room", { recipientId: recipient.id }, (error, result) => {
      joiningRoom = false;
      joinButton.disabled = false;

      if (error) {
        setComposerEnabled(Boolean(activeRecipient));
        setStatus("The server did not respond while opening the chat. Please try again.");
        return resolve(false);
      }
      if (!result || !result.success) {
        setComposerEnabled(Boolean(activeRecipient));
        setStatus(result?.message || "Could not open the personal chat.");
        return resolve(false);
      }

      activeRecipient = result.recipient || recipient;
      renderHistory(result.messages);
      setComposerEnabled(true);
      setStatus(`Private chat with ${activeRecipient.name} (${activeRecipient.email})`);
      resolve(true);
    });
  });
}

function connectSocket() {
  if (typeof window.io !== "function") {
    setStatus("Socket.IO client could not load. Check your internet connection.");
    return;
  }

  socket = window.io(window.SOCKET_URL, {
    auth: { token },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity
  });

  socket.on("connect", async () => {
    if (activeRecipient) {
      setStatus("Reconnected. Restoring your private chat...");
      await joinSelectedRecipient(activeRecipient);
    } else {
      setStatus("Connected. Enter a user's email address to start a private chat.");
    }
  });

  socket.on("new_media", media => {
    if (!activeRecipient || !media) return;

    const participants = [Number(currentUser.id), Number(activeRecipient.id)];
    const belongsToConversation =
      participants.includes(Number(media.senderId)) &&
      participants.includes(Number(media.recipientId)) &&
      Number(media.senderId) !== Number(media.recipientId);

    if (belongsToConversation) {
      console.log("Personal media received:", media.fileName);
      displayMessage(media);
    }
  });

  socket.on("new_message", message => {
    if (!activeRecipient) return;
    const ids = [Number(currentUser.id), Number(activeRecipient.id)];
    const belongsToConversation = ids.includes(Number(message.senderId)) &&
      ids.includes(Number(message.recipientId)) &&
      Number(message.senderId) !== Number(message.recipientId);
    if (belongsToConversation) {
      displayMessage(message);
      if (Number(message.senderId) !== Number(currentUser.id) && message.message) {
        aiSuggestions?.showReplies(message.message);
      }
    }
  });

  socket.on("disconnect", () => {
    setComposerEnabled(false);
    setStatus("Disconnected. Trying to reconnect...");
  });

  socket.on("connect_error", error => {
    setStatus(`Connection error: ${error.message}`);
    if (/authentication|invalid or expired token/i.test(error.message)) {
      handleAuthenticationFailure();
    }
  });
}

joinForm.addEventListener("submit", async event => {
  event.preventDefault();
  const email = recipientEmailInput.value.trim().toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    setStatus("Please enter a valid email address.");
    recipientEmailInput.focus();
    return;
  }
  if (email === String(currentUser.email || "").toLowerCase()) {
    setStatus("You cannot start a personal chat with yourself.");
    return;
  }
  if (!socket || !socket.connected || joiningRoom) {
    setStatus("Chat server is connecting. Please wait and try again.");
    return;
  }

  joinButton.disabled = true;
  setStatus("Searching for Gather user...");
  setComposerEnabled(false);

  try {
    const response = await fetch(
      `${window.API_BASE_URL}/users/search?email=${encodeURIComponent(email)}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    const result = await response.json().catch(() => ({}));

    if (response.status === 401) {
      handleAuthenticationFailure();
      return;
    }
    if (!response.ok || !result.success || !result.user) {
      throw new Error(result.message || "No Gather user was found with that email.");
    }

    await joinSelectedRecipient(result.user);
  } catch (error) {
    setStatus(error.message || "Unable to search for that user.");
    setComposerEnabled(Boolean(activeRecipient));
    joinButton.disabled = false;
  }
});

messageForm.addEventListener("submit", event => {
  event.preventDefault();
  const message = messageInput.value.trim();

  if (!activeRecipient) return setStatus("Search for a user and join the personal chat first.");
  if (!message) return;
  if (!socket || !socket.connected) return setStatus("Socket disconnected. Please wait for reconnection.");

  sendButton.disabled = true;
  socket.timeout(10000).emit(
    "new_message",
    { recipientId: activeRecipient.id, message },
    (error, result) => {
      sendButton.disabled = false;
      if (error) return setStatus("The server did not respond. Please try again.");
      if (!result || !result.success) return setStatus(result?.message || "Message could not be sent.");
      messageInput.value = "";
      messageInput.focus();
      // The server also emits to this room; displayMessage de-duplicates the acknowledgement.
      displayMessage(result.data);
    }
  );
});

mediaInput.addEventListener("change", async () => {
  const file = mediaInput.files?.[0];
  if (!file) return;
  if (!activeRecipient) {
    setStatus("Join a personal chat before sharing media.");
    mediaInput.value = "";
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    setStatus("File is too large. Maximum size is 20 MB.");
    mediaInput.value = "";
    return;
  }
  if (!socket || !socket.connected) {
    setStatus("Chat is reconnecting. Please wait before sharing a file.");
    mediaInput.value = "";
    return;
  }

  mediaInput.disabled = true;
  setStatus(`Uploading ${file.name}...`);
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

    const media = {
      ...result.media,
      senderName: currentUser.name || "Member",
      recipientId: Number(activeRecipient.id),
      chatType: "personal"
    };
    socket.timeout(15000).emit("share_media", media, (error, acknowledgement) => {
      if (error) return setStatus("Upload complete, but sharing timed out. Please try again.");
      if (!acknowledgement || !acknowledgement.success) return setStatus(acknowledgement?.message || "Media could not be shared.");
      displayMessage(acknowledgement.data);
      setStatus(`Image/file shared with ${activeRecipient.name}.`);

    });
  } catch (error) {
    console.error("Personal media upload failed:", error);
    setStatus(error.message || "Media upload failed.");
  } finally {
    mediaInput.disabled = false;
    mediaInput.value = "";
  }
});

window.addEventListener("beforeunload", () => {
  if (socket && socket.connected) socket.emit("leave_room");
  if (socket) socket.disconnect();
});

connectSocket();
