import type { UnslopRuleId } from '../rule-id.ts'

/** How to fix one unslop rule's findings, and the global patterns whose matches break it. */
export type UnslopCheck = {
  readonly fix: string
  readonly patterns: readonly RegExp[]
}

/**
 * The mechanical half of each enforced unslop rule: patterns a regex decides with few false
 * positives. A match's text is the finding's subject.
 */
export const UNSLOP_CHECKS: Readonly<Record<UnslopRuleId, UnslopCheck>> = {
  'unslop-3': {
    fix: 'cut the trailing "-ing" phrase or state its fact',
    patterns: [
      /(?<=,\s*)(?:highlighting|underscoring|emphasi[sz]ing|showcasing|reflecting|symboli[sz]ing)\b/giu,
    ],
  },
  'unslop-5': {
    fix: 'name the source or delete the claim',
    patterns: [
      /\b(?:experts|researchers|critics|observers|many people)\s+(?:believe|say|agree|argue|suggest)\b/giu,
      /\b(?:studies|research)\s+(?:shows?|suggests?|indicates?)\b/giu,
      /\bit is (?:widely|generally|commonly) (?:believed|accepted|agreed)\b/giu,
    ],
  },
  'unslop-7': {
    fix: 'use a plain word',
    patterns: [
      /\b(?:additionally|crucial(?:ly)?|delv(?:e|es|ed|ing)|enhanc(?:e|es|ed|ing)|foster(?:s|ed|ing)?|landscapes?|pivotal|showcas(?:e|es|ed)|testaments?|underscor(?:e|es|ed|ing)|vibrant(?:ly)?)\b/giu,
    ],
  },
  'unslop-8': {
    fix: 'say "is" or "has"',
    patterns: [/\b(?:serves?|served|serving|stands?|stood) as\b/giu, /\bboast(?:s|ed|ing)?\b/giu],
  },
  'unslop-9': {
    fix: 'state the point without "not just X, but Y"',
    patterns: [/\bnot (?:just|only|merely)\b(?=[^.!?]*\bbut\b)/giu],
  },
  'unslop-13': {
    fix: 'use a period or a comma',
    patterns: [/—|–(?!\d)/gu, /(?<=[\p{L}\p{N}] )--?(?= [\p{L}\p{N}])/gu],
  },
  'unslop-18': {
    fix: 'delete the emoji',
    patterns: [/\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F/gu],
  },
  'unslop-19': {
    fix: 'use straight quotes',
    patterns: [/[‘’“”]/gu],
  },
  'unslop-20': {
    fix: 'delete the chatbot phrase',
    patterns: [/\b(?:I hope (?:this|that) helps|let me know if|feel free to|happy to help)\b/giu],
  },
  'unslop-22': {
    fix: 'respond directly',
    patterns: [
      /^\s*(?:great|good|excellent) (?:question|point|idea)\b/giu,
      /\byou(?:'re| are) (?:absolutely|completely) right\b/giu,
    ],
  },
  'unslop-23': {
    fix: 'cut the filler',
    patterns: [
      /\bin order to\b/giu,
      /\bit(?: is|'s) (?:important to note|worth noting)\b/giu,
      /\bit should be noted\b/giu,
      /\bdue to the fact that\b/giu,
      /\bat this point in time\b/giu,
      /\bneedless to say\b/giu,
    ],
  },
  'unslop-24': {
    fix: 'keep one hedge at most, "may"',
    patterns: [/\b(?:perhaps|possibly|arguably|conceivably)\b/giu],
  },
  'unslop-26': {
    fix: 'use the concrete word, or define the term in GLOSSARY.md',
    patterns: [
      /\b(?:substrates?|wedges?|nexus|scaffolding|paradigms?|north stars?|flywheels?|harness(?:es)?|ratchets?)\b/giu,
    ],
  },
  'unslop-31': {
    fix: 'say "use"',
    patterns: [/\butili[sz](?:e|es|ed|ing|ation)\b/giu, /\bleverag(?:e|es|ed|ing)\b/giu],
  },
  'unslop-33': {
    fix: 'spell out the arrow or abbreviation',
    patterns: [/[←→↔⇐⇒⇔⟵⟶]|-+>|=>/gu, /\b(?:e\.g|i\.e|cf|viz|etc)\.|\bvs\.?(?=\s)/giu],
  },
}
