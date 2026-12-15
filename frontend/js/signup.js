const signupForm = document.getElementById("signupForm");
const signupMessage = document.getElementById("message");

function showSignupMessage(message, type = "error") {
  signupMessage.textContent = message;
  signupMessage.className = `form-message ${type}`;
}

signupForm.addEventListener("submit", async event => {
  event.preventDefault();

  const payload = {
    name: document.getElementById("name").value.trim(),
    email: document.getElementById("email").value.trim().toLowerCase(),
    phone: document.getElementById("phone").value.trim(),
    password: document.getElementById("password").value
  };

  if (payload.name.length < 2) return showSignupMessage("Please enter your full name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
    return showSignupMessage("Please enter a valid email address.");
  }
  if (!/^[0-9]{10}$/.test(payload.phone)) {
    return showSignupMessage("Enter a valid 10-digit phone number.");
  }
  if (payload.password.length < 8) {
    return showSignupMessage("Password must be at least 8 characters.");
  }

  const button = signupForm.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = "Creating account...";
  showSignupMessage("");

  try {
    const response = await fetch(`${window.API_BASE_URL}/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(result.message || `Signup failed (HTTP ${response.status}).`);
    }

    showSignupMessage("Account created! Redirecting to login...", "success");
    signupForm.reset();
    window.setTimeout(() => window.location.replace("login.html"), 900);
  } catch (error) {
    console.error("Signup request failed:", error);
    if (error instanceof TypeError && /fetch/i.test(error.message)) {
      showSignupMessage("Cannot reach the backend. Make sure it is running on port 5000.");
    } else {
      showSignupMessage(error.message || "Unable to create your account.");
    }
  } finally {
    button.disabled = false;
    button.innerHTML = 'Create account <span>→</span>';
  }
});
