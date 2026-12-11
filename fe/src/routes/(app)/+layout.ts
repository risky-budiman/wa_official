// Every page in this group needs the signed-in user, and the session lives in the browser
// (localStorage). Rendered on the server, these pages came out as a stranger — empty sidebar,
// "Pengguna · Agent", Offline — and flashed that before the browser filled in the real user.
// Render them in the browser only.
export const ssr = false;
