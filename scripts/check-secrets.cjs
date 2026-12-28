const { execFileSync } = require("node:child_process");
const { readFileSync, existsSync } = require("node:fs");

const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8" }).split("\0");
let failures = 0;
for (const file of tracked) {
  if (!file || !existsSync(file)) continue;
  if (/(^|\/)\.env(?:\..*)?$/.test(file) && !file.endsWith(".env.example")) {
    console.error(`${file}: tracked environment file`);
    failures++;
    continue;
  }
  if (!/\.(?:[cm]?[jt]sx?|ya?ml|sql|sh|ps1|env\.example)$/.test(file)) continue;
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  lines.forEach((line, index) => {
    const legacyJwt = [...line.matchAll(/eyJ[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]+/g)]
      .some(([, payload]) => {
        try {
          return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).role === "service_role";
        } catch {
          return false;
        }
      });
    if (legacyJwt || /sb_secret_[\w-]{16,}|hf_[A-Za-z0-9]{25,}|postgres(?:ql)?:\/\/[^\s:@]+:[^\s@]+@/i.test(line)) {
      console.error(`${file}:${index + 1}: credential-shaped value`);
      failures++;
    }
  });
}
process.exitCode = failures ? 1 : 0;
