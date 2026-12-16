(() => {
  const endpoint = `${window.API_BASE_URL}/ai/suggestions`;

  function setup({ input, container, token }) {
    if (!input || !container) return null;
    const list = container.querySelector(".ai-suggestion-list");
    const status = container.querySelector(".ai-status");
    const styleSelect = container.querySelector(".ai-style");
    let debounceTimer = null;
    let activeController = null;
    let lastIncoming = "";

    function setStatus(message) {
      status.textContent = message || "";
    }

    function render(suggestions, type) {
      list.replaceChildren();
      suggestions.forEach(suggestion => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "ai-suggestion-chip";
        button.textContent = suggestion;
        button.addEventListener("click", () => {
          if (type === "predictive") {
            const current = input.value;
            input.value = current + (current && !/\s$/.test(current) ? " " : "") + suggestion;
          } else {
            input.value = suggestion;
          }
          input.focus();
          input.dispatchEvent(new Event("input", { bubbles: true }));
          list.replaceChildren();
          setStatus("");
        });
        list.appendChild(button);
      });
    }

    async function request(type, values) {
      if (activeController) activeController.abort();
      activeController = new AbortController();
      setStatus("Thinking…");
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({
            type,
            style: styleSelect.value,
            ...values
          }),
          signal: activeController.signal
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) {
          if (response.status === 401) {
            localStorage.removeItem("gatherToken");
            localStorage.removeItem("gatherUser");
            window.location.replace("login.html");
            return;
          }
          throw new Error(result.message || "Suggestions unavailable.");
        }
        render(result.suggestions || [], type);
        setStatus(type === "predictive" ? "Tap to continue" : "Quick replies");
      } catch (error) {
        if (error.name !== "AbortError") {
          console.warn("Gemini suggestions:", error.message);
          setStatus(error.message.includes("not configured") ? "Add Gemini API key in backend .env" : "AI suggestions unavailable");
        }
      }
    }

    input.addEventListener("input", () => {
      clearTimeout(debounceTimer);
      const draft = input.value.trim();
      if (draft.length < 3) {
        if (activeController) activeController.abort();
        list.replaceChildren();
        setStatus("");
        return;
      }
      debounceTimer = setTimeout(() => request("predictive", { draft }), 650);
    });

    styleSelect.addEventListener("change", () => {
      if (input.value.trim().length >= 3) {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => request("predictive", { draft: input.value.trim() }), 150);
      } else if (lastIncoming) {
        request("smart-replies", { incomingMessage: lastIncoming });
      }
    });

    return {
      showReplies(message) {
        const clean = String(message || "").trim();
        if (!clean || clean === lastIncoming) return;
        lastIncoming = clean;
        request("smart-replies", { incomingMessage: clean });
      },
      clear() {
        list.replaceChildren();
        setStatus("");
      }
    };
  }

  window.GatherAI = { setup };
})();
