// npm run reset-mfa   Lost the phone and the recovery codes? The password, posts and settings stay as they are.
import { createInterface } from "node:readline/promises";
import { revokeEveryone } from "./auth.js";

const ask = createInterface({ input: process.stdin, output: process.stdout });
const answer = await ask.question("This unlinks the authenticator app and signs out every device. Type yes to go on: ");
ask.close();
if (answer.trim().toLowerCase() === "yes") {
  revokeEveryone();
  console.log("\nDone. Sign in at /admin with your user name and password, then link your new phone under Account and backup.\n");
} else console.log("Nothing was changed.");
