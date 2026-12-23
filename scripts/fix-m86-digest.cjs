const fs = require("fs");
const p = "scripts/e2e-m8.mts";
let t = fs.readFileSync(p, "utf8");
let n = 0;
while (t.includes('"sha256:" + digestOf(')) {
  t = t.replace('"sha256:" + digestOf(', "digestOf(");
  n++;
}
fs.writeFileSync(p, t);
console.log("fixed", n, "double-prefixed digest calls");
