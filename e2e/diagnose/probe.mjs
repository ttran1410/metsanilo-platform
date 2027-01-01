// Temporary measurements for #1476. Removed before the pull request is ready.
import { readFileSync, readdirSync, openSync, writeSync, fsyncSync, closeSync } from "node:fs";
import { execFile } from "node:child_process";

const read = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};
const pressure = (what) => {
  const text = read(`/proc/pressure/${what}`);
  const total = (kind) => Number(new RegExp(`^${kind} .*total=(\\d+)`, "m").exec(text)?.[1] ?? 0) / 1000;
  return { some: total("some"), full: total("full") };
};
const cpu = () => read("/proc/stat").split("\n")[0].trim().split(/\s+/).slice(1).map(Number);
const meminfo = (key) => Math.round(Number(new RegExp(`^${key}:\\s+(\\d+)`, "m").exec(read("/proc/meminfo"))?.[1]) / 1024);

function processes() {
  const all = new Map();
  for (const pid of readdirSync("/proc")) {
    if (!/^\d+$/.test(pid)) continue;
    const stat = read(`/proc/${pid}/stat`);
    if (!stat) continue;
    const name = stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")"));
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    all.set(pid, { name, ticks: Number(fields[11]) + Number(fields[12]) });
  }
  return all;
}

let shop;
function shopThread() {
  if (!shop || !read(`/proc/${shop}/stat`)) {
    shop = readdirSync("/proc").find((pid) => /^\d+$/.test(pid) && /next-server/.test(read(`/proc/${pid}/cmdline`)));
  }
  if (!shop) return "-";
  const stat = read(`/proc/${shop}/task/${shop}/stat`);
  return `${stat.slice(stat.lastIndexOf(")") + 2, stat.lastIndexOf(")") + 3)}:${read(`/proc/${shop}/task/${shop}/wchan`)}`;
}

let states = [];
setInterval(() => states.push(shopThread()), 100);

// The probe that writes runs on its own, so a slow disk does not delay the other measurements.
let disk = { last: 0, running: 0 };
setInterval(() => {
  if (disk.running) return;
  disk.running = Date.now();
  execFile("sh", ["-c", "dd if=/dev/zero of=.disk-probe bs=4k count=1 conv=fsync 2>/dev/null"], () => {
    disk = { last: Date.now() - disk.running, running: 0 };
  });
}, 500);

let last = { at: Date.now(), cpu: cpu(), c: pressure("cpu"), i: pressure("io"), m: pressure("memory"), p: processes() };
setInterval(() => {
  const now = { at: Date.now(), cpu: cpu(), c: pressure("cpu"), i: pressure("io"), m: pressure("memory"), p: processes() };
  const seconds = (now.at - last.at) / 1000;
  const ticks = now.cpu.map((value, index) => value - last.cpu[index]);
  const sum = ticks.slice(0, 8).reduce((a, b) => a + b, 0) || 1;
  const percent = (index) => Math.round((100 * ticks[index]) / sum);
  const by = new Map();
  for (const [pid, { name, ticks: used }] of now.p) {
    const before = last.p.get(pid)?.ticks ?? 0;
    by.set(name, (by.get(name) ?? 0) + (used - before) / seconds);
  }
  const top = [...by].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, v]) => `${n}=${Math.round(v)}`);
  const count = new Map();
  for (const state of states) count.set(state, (count.get(state) ?? 0) + 1);
  states = [];
  console.log(
    [
      new Date(now.at).toISOString(),
      `late=${Math.round(now.at - last.at - 1000)}`,
      `user=${percent(0) + percent(1)} sys=${percent(2)} idle=${percent(3)} iowait=${percent(4)} steal=${percent(7)}`,
      `psi_cpu=${Math.round((now.c.some - last.c.some) / seconds)}`,
      `psi_io=${Math.round((now.i.some - last.i.some) / seconds)}/${Math.round((now.i.full - last.i.full) / seconds)}`,
      `psi_mem=${Math.round((now.m.some - last.m.some) / seconds)}`,
      `dirtyMB=${meminfo("Dirty")} writebackMB=${meminfo("Writeback")} freeMB=${meminfo("MemAvailable")}`,
      `fsync=${disk.running ? `>${now.at - disk.running}` : disk.last}`,
      `top ${top.join(" ")}`,
      `shop ${[...count].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([s, n]) => `${s}x${n}`).join(" ")}`,
    ].join(" | "),
  );
  last = now;
}, 1000);
