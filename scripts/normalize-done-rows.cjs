const fs = require("fs");
const p = "docs/05-Development-Progress.md";
let t = fs.readFileSync(p, "utf8");
const re = /\| \*\*DONE（([^|）]*)）\*\* \|/g;
let n = 0;
t = t.replace(re, (m, inner) => { n++; return "| DONE（" + inner + "） |"; });
fs.writeFileSync(p, t);
console.log("normalized", n, "rows");
