// Lets "server-only" modules load in plain Node scripts (worker). Next.js handles the real guard in the app.
/* eslint-disable @typescript-eslint/no-require-imports */
const Module = require("module");
const original = Module._load;
Module._load = function (request, ...rest) {
  if (request === "server-only") return {};
  return original.call(this, request, ...rest);
};
