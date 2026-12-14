import type { Request, Response } from "express";
import { loadApiConfig } from "../apps/api/src/config.js";
import { createApiApplication } from "../apps/api/src/createApplication.js";

const app = createApiApplication(loadApiConfig(process.env));

export default function handler(req: Request, res: Response): void {
  const requestUrl = new URL(
    req.url ?? "/",
    `https://${req.headers.host ?? "localhost"}`,
  );
  if (
    requestUrl.pathname !== "/api" &&
    !requestUrl.pathname.startsWith("/api/")
  ) {
    requestUrl.pathname = `/api${requestUrl.pathname === "/" ? "" : requestUrl.pathname}`;
  }
  req.url = `${requestUrl.pathname}${requestUrl.search}`;
  app(req, res);
}
