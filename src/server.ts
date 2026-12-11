import app from "./app";
import { ensureInit, storeMode } from "./store";

const PORT = Number(process.env.PORT) || 5000;

ensureInit().then(() => {
  app.listen(PORT, () => {
    console.log(`[garmentline] Server running on http://localhost:${PORT} (mode: ${storeMode()})`);
    console.log("[garmentline] Health: GET /api/health | Demo login: owner@garmentline.demo / Owner123!");
  });
});
