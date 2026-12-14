// Bakes self-referential hashes into the valid fixtures (run via tsx after
// digest.ts exists; the fixtures ship with placeholder hashes in git history).
import { readFileSync, writeFileSync } from "node:fs";
import { computeContractHash, computeEventHash } from "../packages/contracts/src/index";

const taskPath = "packages/contracts/fixtures/valid/task-t217-r3.export-only.json";
const task = JSON.parse(readFileSync(taskPath, "utf8"));
task.contract_hash = computeContractHash(task);
writeFileSync(taskPath, JSON.stringify(task, null, 2) + "\n");

const eventPath = "packages/contracts/fixtures/valid/evidence-event-genesis.json";
const event = JSON.parse(readFileSync(eventPath, "utf8"));
event.event_hash = computeEventHash(event);
writeFileSync(eventPath, JSON.stringify(event, null, 2) + "\n");

console.log("baked:", task.contract_hash, event.event_hash);
