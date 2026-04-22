const sessionBadge = document.getElementById("sessionBadge");
const bindBadge = document.getElementById("bindBadge");
const statusBox = document.getElementById("statusBox");
const loginForm = document.getElementById("loginForm");
const bindButton = document.getElementById("bindButton");
const unbindButton = document.getElementById("unbindButton");
const refreshButton = document.getElementById("refreshButton");

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers ?? {})
    },
    ...options
  });

  const contentType = response.headers.get("content-type") || "";
  const payload = contentType.includes("application/json")
    ? await response.json()
    : await response.text();

  if (!response.ok) {
    const message =
      typeof payload === "string"
        ? payload
        : payload.error || payload.message || "Request failed";
    throw new Error(message);
  }

  return payload;
}

function setSession(session) {
  sessionBadge.textContent = session?.authenticated
    ? `已登录：${session.user.displayName}`
    : "未登录";
}

function setBindingStatus(status) {
  const text = JSON.stringify(status, null, 2);
  statusBox.textContent = text;

  if (!status.bound) {
    bindBadge.textContent = "未绑定";
    bindBadge.className = "badge muted";
    return;
  }

  bindBadge.textContent = status.tokenHealth === "healthy" ? "已绑定" : "需重授权";
  bindBadge.className =
    status.tokenHealth === "healthy" ? "badge success" : "badge warn";
}

async function refresh() {
  try {
    const [session, status] = await Promise.all([
      api("/api/session"),
      api("/api/auth/microsoft/bind/status")
    ]);
    setSession(session);
    setBindingStatus(status);
  } catch (error) {
    statusBox.textContent = error.message;
  }
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const formData = new FormData(loginForm);
  try {
    const session = await api("/api/session/login", {
      method: "POST",
      body: JSON.stringify({
        displayName: formData.get("displayName"),
        emailAlias: formData.get("emailAlias")
      })
    });
    setSession(session);
    await refresh();
  } catch (error) {
    statusBox.textContent = error.message;
  }
});

bindButton.addEventListener("click", async () => {
  try {
    const payload = await api("/api/auth/microsoft/bind/start", {
      method: "POST",
      body: JSON.stringify({
        returnUrl: "/",
        requestedScopes: [
          "openid",
          "profile",
          "email",
          "offline_access",
          "User.Read"
        ]
      })
    });
    window.location.assign(payload.authorizeUrl);
  } catch (error) {
    statusBox.textContent = error.message;
  }
});

unbindButton.addEventListener("click", async () => {
  try {
    await api("/api/auth/microsoft/unbind", { method: "POST", body: "{}" });
    await refresh();
  } catch (error) {
    statusBox.textContent = error.message;
  }
});

refreshButton.addEventListener("click", refresh);

const params = new URLSearchParams(window.location.search);
const bindStatus = params.get("bindStatus");
if (bindStatus) {
  statusBox.textContent = `绑定流程结果：${bindStatus}`;
  history.replaceState({}, "", "/");
}

refresh();
