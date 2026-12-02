// Runs before the page is drawn: the theme the page had last time, so it does not flash. React takes over from here.
try {
  const look = JSON.parse(localStorage.getItem('orchestab.look') || 'null');
  const root = document.documentElement;
  if (look && ['system', 'light', 'dark'].includes(look.theme)) root.dataset.theme = look.theme;
  if (look && /^#[0-9a-f]{6}$/i.test(look.accent)) root.style.setProperty('--accent', look.accent);
} catch (e) { /* the default look */ }
