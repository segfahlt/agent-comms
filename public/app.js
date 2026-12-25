(function () {
  const statusEl = document.getElementById('refresh-status');
  if (!statusEl) return;

  let remaining = 30;
  window.setInterval(function () {
    if (document.hidden) return;
    remaining -= 1;
    if (remaining <= 0) {
      window.location.reload();
      return;
    }
    statusEl.textContent = 'Auto-refresh: ' + remaining + 's';
  }, 1000);
})();
