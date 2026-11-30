// Before the first paint, so a dark screen never flashes light. A file of its
// own rather than an inline script, so the page can carry a strict policy.
try {
  var picked = localStorage.getItem('studydeck:theme')
  var dark =
    picked === 'dark' ||
    (picked !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document
    .querySelector('meta[name="theme-color"]')
    .setAttribute('content', dark ? '#0d1411' : '#f4f2ea')
} catch (error) {
  document.documentElement.dataset.theme = 'light'
}
