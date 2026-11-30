import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const MAX_LINES = 500;
const TARGET_DIRS = ["src", "tests", "scripts"];
const CHECKED_EXTENSIONS = new Set([".js", ".mjs", ".css", ".html"]);

async function collectFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(fullPath)));
    } else if (CHECKED_EXTENSIONS.has(path.extname(entry.name))) {
      files.push(fullPath);
    }
  }
  return files;
}

async function main() {
  const allFiles = [];
  for (const dir of TARGET_DIRS) {
    allFiles.push(...(await collectFiles(dir)));
  }
  allFiles.sort();

  const violations = [];
  for (const filePath of allFiles) {
    const content = await readFile(filePath, "utf8");
    const lineCount =
      content === ""
        ? 0
        : content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
    if (lineCount > MAX_LINES) {
      violations.push({ filePath, lineCount });
    }
  }

  if (violations.length > 0) {
    console.error(`Files exceeding ${MAX_LINES} lines:`);
    for (const { filePath, lineCount } of violations) {
      console.error(`  ${lineCount} lines: ${filePath}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `All ${allFiles.length} checked files are within the ${MAX_LINES}-line limit.`
  );
}

main();
