import fs from "node:fs/promises";
import path from "node:path";

const source = path.resolve("admin-dashboard/dist");
const destination = path.resolve("dist/admin-v2");
await fs.access(path.join(source, "index.html"));
await fs.rm(destination, { recursive: true, force: true });
await fs.mkdir(path.dirname(destination), { recursive: true });
await fs.cp(source, destination, { recursive: true });
console.log("Admin dashboard copied to dist/admin-v2.");
