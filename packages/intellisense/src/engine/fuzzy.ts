export interface FuzzyMatchResult {
  score: number;
  indices: number[];
}

/**
 * Fast, allocation-light IDE-grade fuzzy scorer:
 * - Rewards exact match, case-insensitive prefix, word/camel/hyphen boundaries, and consecutive runs
 * - Returns matched character indices for bold UI highlighting
 */
export function fuzzyMatch(query: string, candidate: string): FuzzyMatchResult | null {
  if (!query) {
    return { score: 1, indices: [] };
  }
  if (query.length > candidate.length) {
    return null;
  }

  const qLower = query.toLowerCase();
  const cLower = candidate.toLowerCase();

  // Fast exact / prefix checks
  if (candidate === query) {
    return {
      score: 1000,
      indices: Array.from({ length: query.length }, (_, i) => i),
    };
  }
  if (cLower === qLower) {
    return {
      score: 950,
      indices: Array.from({ length: query.length }, (_, i) => i),
    };
  }
  if (cLower.startsWith(qLower)) {
    const lengthPenalty = Math.min(80, candidate.length - query.length);
    return {
      score: 800 - lengthPenalty,
      indices: Array.from({ length: query.length }, (_, i) => i),
    };
  }

  // Subsequence scan with boundary and consecutive bonuses
  const indices: number[] = [];
  let qIdx = 0;
  let score = 0;
  let consecutive = 0;

  for (let cIdx = 0; cIdx < candidate.length && qIdx < qLower.length; cIdx++) {
    if (cLower[cIdx] === qLower[qIdx]) {
      indices.push(cIdx);
      let charScore = 10;

      // Consecutive character bonus
      if (consecutive > 0) {
        charScore += 18 + Math.min(20, consecutive * 4);
      }

      // Word boundary / separator / camelCase bonus
      if (cIdx === 0) {
        charScore += 28;
      } else {
        const prev = candidate[cIdx - 1];
        const curr = candidate[cIdx];
        if (prev === '-' || prev === '_' || prev === '/' || prev === '\\' || prev === '.' || prev === ':' || prev === ' ') {
          charScore += 24;
        } else if (prev >= 'a' && prev <= 'z' && curr >= 'A' && curr <= 'Z') {
          charScore += 20;
        }
      }

      // Exact case match bonus
      if (candidate[cIdx] === query[qIdx]) {
        charScore += 4;
      }

      score += charScore;
      consecutive += 1;
      qIdx += 1;
    } else {
      consecutive = 0;
      score -= 1;
    }
  }

  if (qIdx !== qLower.length) {
    return null;
  }

  // Prefer tighter matches and shorter candidates
  const spread = indices[indices.length - 1] - indices[0] + 1;
  score -= Math.min(60, spread - query.length);
  score -= Math.min(40, candidate.length - query.length);

  return {
    score: Math.max(1, score),
    indices,
  };
}
