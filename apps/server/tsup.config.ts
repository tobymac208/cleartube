import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node26",
  platform: "node",
  clean: true,
  sourcemap: true,
  // node:sqlite only exists under the node: prefix, so keep it.
  removeNodeProtocol: false,
  // Bundle every dependency so the runtime image needs no node_modules.
  noExternal: [/.*/],
});
