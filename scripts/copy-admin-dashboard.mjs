import fs from "node:fs/promises";
import path from "node:path";

const source = path.resolve("admin-dashboard/dist");
const destination = path.resolve("dist/admin-v2");
const root404 = path.resolve("dist/404.html");
await fs.access(path.join(source, "index.html"));
await fs.access(root404);
await fs.rm(destination, { recursive: true, force: true });
await fs.mkdir(path.dirname(destination), { recursive: true });
await fs.cp(source, destination, { recursive: true });

// GitHub Pages only supports a root-level custom 404 document. Preserve the
// site's branded 404 for every other route, but hand /admin-v2/* requests to
// the standalone dashboard and carry the requested client route in a query.
const admin404 = await fs.readFile(path.join(destination, "index.html"), "utf8");
await fs.writeFile(path.join(destination, "404.html"), admin404);
let html404 = await fs.readFile(root404, "utf8");
const fallbackScript = `
<script>
(function () {
  var path = window.location.pathname;
  if (path === '/admin-v2') {
    window.location.replace('/admin-v2/');
    return;
  }
  if (!path.startsWith('/admin-v2/') || path === '/admin-v2/' || path === '/admin-v2/index.html') return;
  var route = path.slice('/admin-v2'.length) + window.location.search + window.location.hash;
  window.location.replace('/admin-v2/?adminPath=' + encodeURIComponent(route));
})();
</script>`;
if (!html404.includes("path.startsWith('/admin-v2/')")) {
  html404 = html404.replace("</body>", fallbackScript + "\n</body>");
  await fs.writeFile(root404, html404);
}
console.log("Admin dashboard copied to dist/admin-v2 with nested-route fallback.");
