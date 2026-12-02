(function () {
  function attachPasswordToggles(root = document) {
    root.querySelectorAll('input[type="password"]:not([data-toggle-ready])').forEach((input) => {
      input.dataset.toggleReady = "true";
      const wrapper = document.createElement("div");
      wrapper.className = "password-wrap";
      input.parentNode.insertBefore(wrapper, input);
      wrapper.appendChild(input);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "password-toggle";
      button.setAttribute("aria-label", "Show password");
      button.textContent = "Show";
      button.addEventListener("click", () => {
        const visible = input.type === "text";
        input.type = visible ? "password" : "text";
        button.textContent = visible ? "Show" : "Hide";
        button.setAttribute("aria-label", visible ? "Show password" : "Hide password");
      });
      wrapper.appendChild(button);
    });
  }
  window.EcoSwapPasswords = { attach: attachPasswordToggles };
  document.addEventListener("DOMContentLoaded", () => attachPasswordToggles());
})();
