// Vercel serverless entry. Vercel runs `npm run build` first (see vercel.json),
// which compiles src/ to dist/ with tsc; this file just re-exports the Express app.
const app = require("../dist/app").default;
module.exports = app;
