import { spawn } from "node:child_process";
import { once } from "node:events";
import { expect, it, vi } from "vitest";
import { freePort, takeTurn } from "../scripts/full-check-turn";

it("lets two full checks run and the third one wait until one ends", async () => {
  const ports = [await freePort(), await freePort()];
  const first = await takeTurn({ ports });
  const second = await takeTurn({ ports });
  const onWait = vi.fn();
  let started = false;
  const third = takeTurn({ ports, pause: 10, onWait }).then((finish) => { started = true; return finish; });
  await vi.waitFor(() => expect(onWait).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(started).toBe(false);
  first();
  (await third)();
  second();
  expect(onWait).toHaveBeenCalledTimes(1);
});

it("gives the turn of a killed check to the next one", async () => {
  const port = await freePort();
  const check = spawn(process.execPath, ["-e", `require("node:net").createServer().listen(${port}, "127.0.0.1", () => console.log("ready"))`]);
  await once(check.stdout, "data");
  const onWait = vi.fn();
  const next = takeTurn({ ports: [port], pause: 10, onWait });
  await vi.waitFor(() => expect(onWait).toHaveBeenCalled());
  check.kill("SIGKILL");
  (await next)();
});
