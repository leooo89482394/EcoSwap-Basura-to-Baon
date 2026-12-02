(function () {
  function updateClock() {
    const now = new Date();
    const dateText = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(now);
    const timeText = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(now);
    document.querySelectorAll("[data-live-clock]").forEach((node) => { node.textContent = `${dateText} · ${timeText}`; });
  }
  window.EcoSwapClock = { start: updateClock };
  setInterval(updateClock, 1000);
  document.addEventListener("DOMContentLoaded", updateClock);
})();
