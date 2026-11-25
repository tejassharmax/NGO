// Runs before the loader is drawn. It used to hide the loader on a reload in
// the same tab, which left a blank white page while the app loaded (Tejas,
// 25 Nov 2026). The loader now shows on every load: app.js removes it as soon
// as the page is ready, so a fast load still only shows it for a moment.
// Kept as a file (not inline) so the Content-Security-Policy can block every
// inline script, and so a later need can run here before the first paint.
