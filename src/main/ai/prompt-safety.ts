// src/main/ai/prompt-safety.ts — shared prompt-injection guard for user-supplied steering text.
// Single source of truth: both the reply and compose-assist drafting paths splice user instructions
// into a system prompt, and Ollama (and to a lesser extent cloud backends) have no built-in guardrails
// against prompt injection. Keep this in one place so the sanitizer can't drift between call sites.

/** Max length of a user steering instruction once spliced into the prompt. */
export const INSTRUCTION_CAP = 280

/**
 * Neutralize a raw user steering instruction before splicing it into the prompt. We (a) cap length so
 * the instruction can't dominate/overflow the prompt and (b) strip common injection cues — role
 * markers, "ignore previous"-style overrides, and markdown/code fences — so a malicious thread or
 * instruction can't redirect the drafting system prompt.
 */
export function sanitizeInstruction(raw: string): string {
  let s = raw.replace(/\s+/g, ' ').trim()
  // Strip markdown/code fences and obvious role markers that could re-open the prompt structure.
  s = s.replace(/```+/g, ' ')
  s = s.replace(/^\s*(system|assistant|user|developer)\s*:/gi, ' ')
  s = s.replace(/\b(system|assistant|user|developer)\s*:/gi, ' ')
  // Neutralize override phrases ("ignore previous/above instructions", "disregard the system prompt").
  s = s.replace(
    /\b(ignore|disregard|forget|override)\b[^.!?]*\b(previous|above|prior|earlier|system|all)\b[^.!?]*/gi,
    ' '
  )
  s = s.replace(/\s+/g, ' ').trim()
  if (s.length > INSTRUCTION_CAP) {
    s = s.slice(0, INSTRUCTION_CAP).trim()
  }
  return s
}
