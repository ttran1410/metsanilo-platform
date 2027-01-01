// Temporary measurements for #1476: how long the shop's event loop stands still, and which requests are slow.
import http from "node:http";

let last = Date.now();
setInterval(() => {
  const now = Date.now();
  if (now - last > 600) console.error(`[stall] ${new Date(last).toISOString()} loop stood still ${now - last - 100} ms`);
  last = now;
}, 100).unref();

const emit = http.Server.prototype.emit;
http.Server.prototype.emit = function (event, request, response) {
  if (event === "request") {
    const at = new Date();
    response.on("close", () => {
      const took = Date.now() - at.getTime();
      if (took > 1000) console.error(`[slow] ${at.toISOString()} ${took} ms ${request.method} ${request.url.split("?")[0]}`);
    });
  }
  return emit.apply(this, arguments);
};
