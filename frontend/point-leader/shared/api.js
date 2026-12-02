(function () {
  const API_BASE = window.ECOSWAP_API_URL || "http://127.0.0.1:5000/api";
  const role = window.EcoSwapPortal || "student";
  const tokenKey = `ecoswap_${role}_token`;

  async function request(path, options = {}) {
    const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
    const token = localStorage.getItem(tokenKey);
    if (token) headers.Authorization = `Bearer ${token}`;
    let response;
    try {
      response = await fetch(`${API_BASE}${path}`, { ...options, headers });
    } catch (error) {
      throw new Error("Could not connect to the EcoSwap API. Make sure the backend is running on port 5000.");
    }
    const contentType = response.headers.get("content-type") || "";
    const payload = contentType.includes("application/json") ? await response.json() : null;
    if (!response.ok || payload?.success === false) {
      const message = payload?.error || payload?.message || `Request failed (${response.status}).`;
      if (response.status === 401 && !path.includes("/auth/login")) {
        localStorage.removeItem(tokenKey);
        window.dispatchEvent(new CustomEvent("ecoswap:session-expired"));
      }
      throw new Error(message);
    }
    return payload?.data ?? payload;
  }

  async function login(username, password) {
    const result = await request("/auth/login", {
      method: "POST", body: JSON.stringify({ username, password, portal_role: role }),
    });
    localStorage.setItem(tokenKey, result.token);
    return result.user;
  }

  async function logout() {
    try { await request("/auth/logout", { method: "POST" }); } catch (_) { /* local logout still clears the token */ }
    localStorage.removeItem(tokenKey);
  }

  async function downloadCSV(path, filename) {
    const headers = {};
    const token = localStorage.getItem(tokenKey);
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${API_BASE}${path}`, { headers });
    if (!response.ok) {
      let message = "Could not download the report.";
      try { message = (await response.json()).error || message; } catch (_) { /* keep default */ }
      throw new Error(message);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  window.EcoSwapAPI = { request, login, logout, downloadCSV, role, tokenKey };
})();
