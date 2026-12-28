// Pre-paint theme bootstrap (loaded synchronously from index.html; CSP-safe 'self').
// Prevents a dark flash on reload when the user has selected a light theme such as obys-grids.
(function () {
  try {
    var allowed = {
      classic: 1,
      'neon-billiards': 1,
      'obys-grids': 1,
      'santioni-notturno': 1,
      'lando-track': 1,
      'era-residence': 1,
    };
    var saved =
      window.localStorage.getItem('toc.theme.preview') ||
      window.localStorage.getItem('toc.theme.user');
    if (saved && allowed[saved]) {
      var root = document.documentElement;
      root.setAttribute('data-theme', saved);
      root.style.colorScheme = saved === 'obys-grids' ? 'light' : 'dark';
    }
  } catch (_) {
    // Ignore private-mode storage errors
  }
})();
