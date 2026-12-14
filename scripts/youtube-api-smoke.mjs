import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { YouTubeDataApi } from "../apps/api/src/youtube.ts";

dotenv.config({ path: fileURLToPath(new URL("../.env", import.meta.url)) });

if (!process.env.YOUTUBE_API_KEY) {
  throw new Error("Missing local YOUTUBE_API_KEY.");
}

const api = new YouTubeDataApi(process.env.YOUTUBE_API_KEY);
const result = await api.searchChannels("Truck Driver Vlog", null, 1);
console.log(
  `YouTube Data API search succeeded: ${result.channels.length} channel(s) returned.`,
);
