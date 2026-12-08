-- Roam — model routing configuration
-- Stores the active provider and the model used for each role
-- (agent loop, strict JSON, vision review) in settings.model_config.
--
-- Left NULL on purpose: when empty, the app falls back to environment
-- variables (LLM_PROVIDER / NVIDIA_MODEL / NVIDIA_VISION_MODEL / ...)
-- and auto-detects whichever provider has an API key configured.

alter table settings add column if not exists model_config jsonb;
