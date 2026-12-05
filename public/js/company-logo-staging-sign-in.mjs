const form = document.getElementById("logo-staging-sign-in");
const status = document.getElementById("logo-staging-status");

form.addEventListener("submit", async event => {
  event.preventDefault();
  const submit = form.querySelector("button[type=submit]");
  submit.disabled = true;
  status.textContent = "Signing in…";
  const fields = new FormData(form);
  form.elements.password.value = "";
  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: fields.get("email"), password: fields.get("password") }),
    });
    if (!response.ok) {
      status.textContent = "Sign-in failed. Check the synthetic credentials and try again.";
      return;
    }
    location.assign("/app/settings/company-logo");
  } catch {
    status.textContent = "Staging sign-in is unavailable.";
  } finally {
    submit.disabled = false;
  }
});
