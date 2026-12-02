// Apply the saved palette before the first paint. The database is authoritative
// and app.js updates this cache after loading the application settings.
try {
  const theme = localStorage.getItem('shinian:theme');
  document.documentElement.dataset.theme = ['paper', 'forest', 'ink', 'night', 'electric', 'berry'].includes(theme) ? theme : 'paper';
} catch {
  document.documentElement.dataset.theme = 'paper';
}
