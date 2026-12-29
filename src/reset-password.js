// npm run reset-password   Forgot the password? Posts, images and settings stay as they are.
import { createInterface } from "node:readline/promises";
import { forgetAdmin } from "./auth.js";

const ask = createInterface({ input: process.stdin, output: process.stdout });
const answer = await ask.question("This removes the admin sign-in and signs out every device. Type yes to go on: ");
ask.close();
if (answer.trim().toLowerCase() === "yes") {
  const { code } = forgetAdmin();
  console.log(`\nDone. Open /admin on your blog and use this setup code:\n\n  ${code}\n`);
} else console.log("Nothing was changed.");
