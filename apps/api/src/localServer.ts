import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { loadApiConfig } from "./config.js";
import { createApiApplication } from "./createApplication.js";

dotenv.config({ path: fileURLToPath(new URL("../../../.env", import.meta.url)) });

const config = loadApiConfig();
const app = createApiApplication(config);

const onLocalListening = () => {
  console.log(`TruckerReach API listening on port ${config.port}`);
};

if (config.production) {
  app.listen(config.port, onLocalListening);
} else {
  app.listen(config.port, "127.0.0.1", onLocalListening);
}
