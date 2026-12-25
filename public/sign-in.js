(function () {
  var el = document.getElementById('clerk-sign-in');
  if (!el) return;

  var statusEl = document.getElementById('sign-in-status');

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  function formatError(err) {
    if (!err) return 'Unknown error';
    if (typeof err === 'string') return err;
    if (err.message) return err.message;
    return String(err);
  }

  function initClerk() {
    if (!window.Clerk || !window.__internal_ClerkUICtor) {
      setStatus('Unable to load Clerk sign-in UI bundle.');
      return;
    }

    window.Clerk.load({
      ui: {
        ClerkUI: window.__internal_ClerkUICtor,
      },
    })
      .then(function () {
        if (window.Clerk.user) {
          window.location.replace('/');
          return;
        }
        window.Clerk.mountSignIn(el, {
          fallbackRedirectUrl: '/',
        });
      })
      .catch(function (err) {
        setStatus('Clerk failed to initialize: ' + formatError(err));
      });
  }

  if (window.Clerk && window.__internal_ClerkUICtor) {
    initClerk();
  } else {
    window.addEventListener('load', initClerk, { once: true });
  }
})();
