import "server-only";
import { isEnvKeyConfigured } from "./providers/text-adapters";
import { VOICE_PROVIDER_CAPABILITIES } from "./voice/capabilities";
import { VIDEO_PROVIDER_CAPABILITIES } from "./video/capabilities";
import { MUSIC_PROVIDER_CAPABILITIES } from "./music/capabilities";

/**
 * Environment readiness snapshot for the Content Studio.
 *
 * Reports, per modality, which providers have a usable API key in the server
 * environment. This is the fallback view used by the dashboard banner and the
 * AI Router page so operators can see at a glance what is configured. It does
 * NOT read the DB `AiProviderConfig` table — a provider may also be enabled
 * there with its own `envKeyRef`, but every provider ultimately needs its key
 * present in the environment, which this checks via the shared
 * `isEnvKeyConfigured` (Gemini single-key or pool aware).
 */

export interface ProviderReadiness {
  provider: string;
  label: string;
  configured: boolean;
}

export interface ModalityReadiness {
  modality: "TEXT" | "IMAGE" | "VOICE" | "VIDEO" | "MUSIC";
  label: string;
  /** True when at least one provider for this modality has a key. */
  configured: boolean;
  providers: ProviderReadiness[];
}

export interface StudioReadiness {
  /** TEXT is the backbone — nothing in the Studio works without it. */
  textReady: boolean;
  /** Modalities (other than TEXT) that have zero configured providers. */
  unconfiguredModalities: string[];
  modalities: ModalityReadiness[];
}

const TEXT_PROVIDERS: ProviderReadiness[] = [
  { provider: "GEMINI", label: "Gemini", configured: false },
  { provider: "OPENAI", label: "OpenAI", configured: false },
  { provider: "XAI_GROK", label: "xAI Grok", configured: false },
  { provider: "GROQ", label: "Groq", configured: false },
  { provider: "ANTHROPIC", label: "Anthropic Claude", configured: false },
];

const TEXT_ENV_REFS: Record<string, string> = {
  GEMINI: "GEMINI_API_KEY",
  OPENAI: "OPENAI_API_KEY",
  XAI_GROK: "XAI_API_KEY",
  GROQ: "GROQ_API_KEY",
  ANTHROPIC: "ANTHROPIC_API_KEY",
};

const IMAGE_PROVIDERS: Array<{ provider: string; label: string; envKeyRef: string }> = [
  { provider: "OPENAI", label: "OpenAI (DALL·E 3 / gpt-image-1)", envKeyRef: "OPENAI_API_KEY" },
  { provider: "GEMINI", label: "Google Imagen / Gemini Image", envKeyRef: "GEMINI_API_KEY" },
];

function buildModality(
  modality: ModalityReadiness["modality"],
  label: string,
  providers: Array<{ provider: string; label: string; envKeyRef: string }>
): ModalityReadiness {
  const resolved = providers.map((p) => ({
    provider: p.provider,
    label: p.label,
    configured: isEnvKeyConfigured(p.envKeyRef),
  }));
  return {
    modality,
    label,
    configured: resolved.some((p) => p.configured),
    providers: resolved,
  };
}

export function getStudioReadiness(): StudioReadiness {
  const text: ModalityReadiness = {
    modality: "TEXT",
    label: "Text (scripts, SEO, humanize, analysis)",
    configured: false,
    providers: TEXT_PROVIDERS.map((p) => ({
      provider: p.provider,
      label: p.label,
      configured: isEnvKeyConfigured(TEXT_ENV_REFS[p.provider] ?? ""),
    })),
  };
  text.configured = text.providers.some((p) => p.configured);

  const image = buildModality("IMAGE", "Images & thumbnails", IMAGE_PROVIDERS);

  const voice = buildModality(
    "VOICE",
    "Voiceover & voice cloning",
    Object.values(VOICE_PROVIDER_CAPABILITIES).map((c) => ({
      provider: c.provider,
      label: c.label,
      envKeyRef: c.envKeyRef,
    }))
  );

  const video = buildModality(
    "VIDEO",
    "AI video clips",
    Object.values(VIDEO_PROVIDER_CAPABILITIES).map((c) => ({
      provider: c.provider,
      label: c.label,
      envKeyRef: c.envKeyRef,
    }))
  );

  const music = buildModality(
    "MUSIC",
    "Background music & SFX",
    Object.values(MUSIC_PROVIDER_CAPABILITIES).map((c) => ({
      provider: c.provider,
      label: c.label,
      envKeyRef: c.envKeyRef,
    }))
  );

  const modalities = [text, image, voice, video, music];

  return {
    textReady: text.configured,
    unconfiguredModalities: modalities
      .filter((m) => m.modality !== "TEXT" && !m.configured)
      .map((m) => m.label),
    modalities,
  };
}
