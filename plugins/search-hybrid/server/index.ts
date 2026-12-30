import { PluginManager, Hook } from "@server/utils/PluginManager";
import config from "../plugin.json";
import HybridSearchProvider from "./HybridSearchProvider";
import askRouter from "./api/ask";

const provider = new HybridSearchProvider();

PluginManager.add([
  {
    ...config,
    type: Hook.SearchProvider,
    value: provider,
  },
  {
    type: Hook.API,
    name: "Hybrid RAG API",
    value: askRouter,
  },
]);
