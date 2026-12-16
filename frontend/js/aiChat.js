(() => {
  const token = localStorage.getItem("gatherToken");
  const user = JSON.parse(localStorage.getItem("gatherUser") || "null");
  if (!token || !user) { window.location.replace("login.html"); return; }
  const $ = id => document.getElementById(id);
  const turns = $("aiTurns"), welcome = $("aiWelcome"), input = $("aiInput"), sendBtn = $("aiSendBtn"), errorBox = $("aiError");
  const storageKey = `gatherAIHistory:${user.id}`;
  let history = [];
  try { history = JSON.parse(localStorage.getItem(storageKey) || "[]"); if (!Array.isArray(history)) history = []; } catch (_) { history = []; }
  $("profileName").textContent = user.name || "Member";
  $("profileAvatar").textContent = (user.name || "U").charAt(0).toUpperCase();
  $("logoutBtn").addEventListener("click", () => { localStorage.removeItem("gatherToken"); localStorage.removeItem("gatherUser"); location.href = "login.html"; });
  const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function save() { localStorage.setItem(storageKey, JSON.stringify(history.slice(-40))); }
  function scrollBottom() { const area = $("aiConversation"); area.scrollTop = area.scrollHeight; }
  function render() {
    turns.replaceChildren(); welcome.hidden = history.length > 0;
    history.forEach(item => {
      const isUser = item.role === "user";
      const row = document.createElement("article"); row.className = `ai-turn ${isUser ? "user" : "assistant"}`;
      const avatar = document.createElement("div"); avatar.className = "ai-turn-avatar"; avatar.textContent = isUser ? (user.name || "U").charAt(0).toUpperCase() : "✦";
      const content = document.createElement("div"); content.style.minWidth = "0";
      const meta = document.createElement("div"); meta.className = "ai-turn-meta"; meta.textContent = isUser ? "You" : "Gather AI";
      const bubble = document.createElement("div"); bubble.className = "ai-turn-content"; bubble.textContent = item.text;
      content.append(meta, bubble);
      if (isUser) row.append(content, avatar); else row.append(avatar, content);
      turns.appendChild(row);
    }); scrollBottom();
  }
  function addTyping() { const row = document.createElement("article"); row.className = "ai-turn assistant"; row.id = "aiTyping"; row.innerHTML = '<div class="ai-turn-avatar">✦</div><div class="ai-turn-content"><span class="ai-typing"><i></i><i></i><i></i></span></div>'; turns.appendChild(row); scrollBottom(); }
  async function sendMessage(text) {
    const clean = String(text || "").trim(); if (!clean || sendBtn.disabled) return;
    errorBox.textContent = ""; history.push({ role: "user", text: clean }); save(); render(); input.value = ""; sendBtn.disabled = true; addTyping();
    try {
      const response = await fetch(`${window.API_BASE_URL}/ai/chat`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ messages: history.slice(-12) }) });
      const result = await response.json().catch(() => ({}));
      if (response.status === 401) { localStorage.removeItem("gatherToken"); localStorage.removeItem("gatherUser"); location.replace("login.html"); return; }
      if (!response.ok || !result.success) throw new Error(result.message || "Gather AI is unavailable.");
      history.push({ role: "assistant", text: result.reply }); save();
    } catch (error) { history.pop(); save(); errorBox.textContent = error.message || "Could not reach Gather AI."; }
    finally { $("aiTyping")?.remove(); sendBtn.disabled = false; render(); input.focus(); }
  }
  $("aiForm").addEventListener("submit", event => { event.preventDefault(); sendMessage(input.value); });
  input.addEventListener("keydown", event => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); $("aiForm").requestSubmit(); } });
  document.querySelectorAll(".ai-prompts button").forEach(button => button.addEventListener("click", () => sendMessage(button.textContent)));
  $("newChatBtn").addEventListener("click", () => { history = []; save(); errorBox.textContent = ""; render(); input.focus(); });
  $("clearChatBtn").addEventListener("click", () => { if (!history.length || confirm("Clear your Gather AI conversation history?")) { history = []; save(); render(); errorBox.textContent = ""; } });
  render();
})();
