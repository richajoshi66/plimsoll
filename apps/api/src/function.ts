/** Where Vercel enters. scripts/build-function.ts turns this into one file. */
import { createHosted } from "./hosted.ts";

export default createHosted(process.env);
