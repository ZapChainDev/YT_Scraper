import { loadApiConfig } from "./config.js";
import { createApiApplication } from "./createApplication.js";

export default createApiApplication(loadApiConfig(process.env));
