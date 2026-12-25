(function () {
  var el = document.getElementById('clerk-sign-in');
  if (!el) return;

  var statusEl = document.getElementById('sign-in-status');

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  function initClerk() {
    if (!window.Clerk) {
      setStatus('Unable to load Clerk sign-in script.');
      return;
    }

    window.Clerk.load()
      .then(function () {
        if (window.Clerk.user) {
          window.location.replace('/');
          return;
        }
        window.Clerk.mountSignIn(el, {
          afterSignInUrl: '/',
          afterSignUpUrl: '/',
        });
      })
      .catch(function () {
        setStatus('Clerk failed to initialize. Check CLERK_PUBLISHABLE_KEY.');
      });
  }

  if (window.Clerk) {
    initClerk();
  } else {
    window.addEventListener('load', initClerk, { once: true });
  }
})();
