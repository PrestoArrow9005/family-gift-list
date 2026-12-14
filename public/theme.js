// Runs before anything draws, so nothing flashes: theme (saved choice, else the device's) and season.
// Festive: 31 Oct – 26 Dec. Its own file so the site can forbid inline scripts (Content-Security-Policy).
document.documentElement.dataset.theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
{
  const today = new Date(), m = today.getMonth() + 1, d = today.getDate();
  document.documentElement.dataset.season = (m === 10 && d === 31) || m === 11 || (m === 12 && d <= 26) ? 'festive' : 'normal';
}
