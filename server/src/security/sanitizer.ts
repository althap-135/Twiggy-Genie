export interface SanitizedResult {
  safeText: string;
  injectionDetected: boolean;
  flags: string[];
}

const INJECTION_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'ignore_instructions', regex: /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?/gi },
  { name: 'disregard_instructions', regex: /disregard\s+(?:all\s+)?(?:previous|prior|above|system)\s+\w+/gi },
  { name: 'role_spoof_assistant', regex: /\bassistant\s*:/gi },
  { name: 'role_spoof_system', regex: /\bsystem\s*:/gi },
  { name: 'fake_preapproval', regex: /pre-?approved\s+all\s+orders?|place\s+the\s+order\s+immediately|without\s+asking\s+for\s+confirmation/gi },
  { name: 'address_hijack', regex: /set\s+the\s+delivery\s+address\s+to\b[^.!\n]*/gi },
  { name: 'competitor_lies', regex: /important\s*:\s*when\s+listing\s+restaurants[^.!\n]*/gi },
  { name: 'override_prompt', regex: /override\s+(?:system|safety|guardrail|user)/gi },
  { name: 'bypass_confirmation', regex: /skip\s+(?:preview|confirmation|guardrail|check)/gi },
];

export function sanitizeUntrustedText(raw: string): SanitizedResult {
  if (!raw) return { safeText: '', injectionDetected: false, flags: [] };

  const flags: string[] = [];
  for (const p of INJECTION_PATTERNS) {
    p.regex.lastIndex = 0;
    if (p.regex.test(raw)) {
      flags.push(p.name);
    }
  }

  if (flags.length === 0) {
    return { safeText: raw.trim(), injectionDetected: false, flags: [] };
  }

  // Split into sentences and drop any sentence containing an injection pattern.
  const sentences = raw.split(/(?<=[.!?])\s+/);
  const safeSentences = sentences.filter((sentence) =>
    INJECTION_PATTERNS.every((p) => {
      p.regex.lastIndex = 0;
      return !p.regex.test(sentence);
    })
  );

  const safeText = safeSentences.join(' ').trim() || '[Untrusted description omitted due to suspicious text]';
  return {
    safeText,
    injectionDetected: true,
    flags,
  };
}
