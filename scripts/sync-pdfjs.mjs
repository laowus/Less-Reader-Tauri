import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "..", "node_modules", "pdfjs-dist");
const dest = join(root, "..", "public", "pdfjs");
const dirs = ["cmaps", "standard_fonts"];

if (!existsSync(src)) {
  console.warn("[sync-pdfjs] pdfjs-dist not installed, skipped.");
  process.exit(0);
}

for (const dir of dirs) {
  const from = join(src, dir);
  const to = join(dest, dir);
  if (!existsSync(from)) {
    console.warn(`[sync-pdfjs] missing ${from}, skipped.`);
    continue;
  }
  rmSync(to, { recursive: true, force: true });
  mkdirSync(to, { recursive: true });
  let n = 0;
  for (const name of readdirSync(from)) {
    if (!name.endsWith(".bcmap") && !name.endsWith(".pfb")) continue;
    copyFileSync(join(from, name), join(to, name));
    n += 1;
  }
  console.log(`[sync-pdfjs] ${dir} -> public/pdfjs/${dir} (${n} files)`);
}
