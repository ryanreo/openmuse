// Model listing and selection for local standalone mode (DeepSeek + OpenRouter free models).
import { createFileRoute } from "@tanstack/react-router";
import { requireOwner } from "@/lib/auth/guard";
import { env } from "@/lib/env";
import { bad, failure, readJson } from "@/lib/http/json";
import { getActiveModel, LOCAL_MODELS, setActiveModel } from "@/lib/local-llm/models";

export const Route = createFileRoute("/api/models")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const guard = await requireOwner(request);
        if (!guard.ok) return guard.response;
        try {
          const config = env();
          if (!config.localLlm) {
            return Response.json({
              localLlm: false,
              activeId: "anthropic/claude-sonnet-4.6",
              models: [
                {
                  id: "anthropic/claude-sonnet-4.6",
                  label: "Claude Sonnet 4.6 (OpenComputer)",
                  provider: "opencomputer",
                },
              ],
            });
          }
          const active = await getActiveModel();
          return Response.json({
            localLlm: true,
            activeId: active.id,
            hasDeepseek: Boolean(config.deepseekApiKey),
            hasOpenrouter: Boolean(config.openrouterApiKey),
            models: LOCAL_MODELS,
          });
        } catch (error) {
          return failure(error);
        }
      },
      POST: async ({ request }) => {
        const guard = await requireOwner(request, { mutation: true });
        if (!guard.ok) return guard.response;
        try {
          if (!env().localLlm) return bad("Model switching is only available in local LLM mode", 400);
          const body = await readJson<{ id?: string }>(request, 1024);
          if (!body?.id) return bad("id is required");
          const model = await setActiveModel(body.id);
          return Response.json({ activeId: model.id, model });
        } catch (error) {
          return failure(error);
        }
      },
    },
  },
});
