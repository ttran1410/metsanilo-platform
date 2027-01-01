/**
 * At most two full checks run at the same time on one computer, whichever worktree or tool started them (#1412). More
 * would not finish sooner, and tests start to fail only because the computer is too busy.
 *
 * A turn is a local port that stays open while the check runs. The system closes it when the check ends in any way, so a
 * stopped check never blocks the others.
 */
import { createServer, type Server } from "node:net";
import { setTimeout as wait } from "node:timers/promises";

const TURNS = [31771, 31772];

const listen = (port: number) => new Promise<Server>((resolve, reject) => {
  const server = createServer((socket) => socket.destroy());
  server.once("error", reject);
  server.listen({ port, host: "127.0.0.1" }, () => resolve(server));
});

export async function takeTurn({ ports = TURNS, pause = 2000, onWait = () => {} } = {}): Promise<() => void> {
  for (let waiting = false; ; waiting = true) {
    for (const port of ports) {
      try {
        const server = await listen(port);
        // The turn must not keep a finished check alive.
        server.unref();
        return () => { server.close(); };
      } catch (error) {
        // A sandbox may forbid to open a port. Then there is no queue, but the check must still run.
        if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE") return () => {};
      }
    }
    if (!waiting) onWait();
    await wait(pause);
  }
}

/** A port nobody uses now, so that two worktrees can run their own shop. */
export async function freePort(): Promise<number> {
  const server = await listen(0);
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}
