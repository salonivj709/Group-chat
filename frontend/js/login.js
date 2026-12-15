const loginForm = document.getElementById("loginForm");
const loginMessage = document.getElementById("message");

function showLoginMessage(text, type = "error") {
  loginMessage.textContent = text;
  loginMessage.className = `form-message ${type}`;
}

loginForm.addEventListener("submit", async event => {
  event.preventDefault();

  const button = loginForm.querySelector('button[type="submit"]');
  const identifier = document.getElementById("identifier").value.trim();
  const password = document.getElementById("password").value;

  if (!identifier || !password) {
    showLoginMessage("Please enter your email/phone number and password.");
    return;
  }

  button.disabled = true;
  button.textContent = "Signing in...";
  showLoginMessage("");

  try {
    const response = await fetch(`${window.API_BASE_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier, password })
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(result.message || `Login failed (HTTP ${response.status}).`);
    }

    if (!result.success || !result.token || !result.user) {
      throw new Error("The server returned an incomplete login response.");
    }

    localStorage.setItem("gatherToken", result.token);
    localStorage.setItem("gatherUser", JSON.stringify(result.user));

    window.location.replace("index.html");
  } catch (error) {
    console.error("Login request failed:", error);

    if (error instanceof TypeError && /fetch/i.test(error.message)) {
      showLoginMessage(
        "Cannot reach the backend. Check that it is running on port 5000 and that frontend/config.js points to http://127.0.0.1:5000/api."
      );
    } else {
      showLoginMessage(error.message || "Unable to log in. Please try again.");
    }
  } finally {
    button.disabled = false;
    button.innerHTML = 'Log in <span>→</span>';
  }
});
