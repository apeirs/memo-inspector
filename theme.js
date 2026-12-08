// Loaded before first paint: #dark / #light in the URL, else the saved choice, else the system setting.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('memo-theme'); } catch (e) {}
  var h = location.hash;
  var dark = h.indexOf('dark') >= 0 ? true : h.indexOf('light') >= 0 ? false
    : saved ? saved === 'dark' : window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
  if (dark) document.documentElement.classList.add('dark');
})();
