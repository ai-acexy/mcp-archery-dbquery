#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { configureProxy, readConfig } from "./config.js";
import { createServer } from "./server.js";

try {
  const config = readConfig(process.env);
  configureProxy(config.proxy);
  await createServer(config).connect(new StdioServerTransport());
} catch (error) {
  console.error(error instanceof Error ? error.message : "MCP startup failed");
  process.exitCode = 1;
}
