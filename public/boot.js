// Runs before the page is drawn: the theme and accent the page had last time, so neither flashes. React takes over.
try {
  const look = JSON.parse(localStorage.getItem('orchestab.look') || 'null');
  const root = document.documentElement;
  if (look && ['system', 'light', 'dark'].includes(look.theme)) {
    root.dataset.theme = look.theme;
    const dark = look.theme === 'dark' || (look.theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    const vars = (look.vars && look.vars[dark ? 'dark' : 'light']) || {};
    for (const name of ['--accent', '--accent-ring', '--on-accent']) {
      if (/^#[0-9a-f]{6}$/i.test(vars[name])) root.style.setProperty(name, vars[name]);
    }
  }
} catch (e) { /* the default look */ }
