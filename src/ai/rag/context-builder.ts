export interface ContextBuildResult<T extends { content: string }> {
  context: string;
  sources: T[];
}

export function buildRetrievedContext<T extends { content: string }>(
  results: T[],
  maxContextChars: number = 6000,
): ContextBuildResult<T> {
  if (maxContextChars <= 0) {
    return { context: '', sources: [] };
  }

  const seenContent = new Set<string>();
  const contextParts: string[] = [];
  const sources: T[] = [];
  let contextLength = 0;

  for (const result of results) {
    const normalizedContent = result.content.trim().replace(/\s+/g, ' ');
    if (!normalizedContent || seenContent.has(normalizedContent)) {
      continue;
    }

    const sourceBlock = `[Source ${sources.length + 1}]\n${normalizedContent}`;
    const separatorLength = contextParts.length > 0 ? 2 : 0;
    if (
      contextLength + separatorLength + sourceBlock.length >
      maxContextChars
    ) {
      continue;
    }

    seenContent.add(normalizedContent);
    contextParts.push(sourceBlock);
    sources.push(result);
    contextLength += separatorLength + sourceBlock.length;
  }

  return {
    context: contextParts.join('\n\n'),
    sources,
  };
}

/**
 * Keeps verbatim query-relevant sentences and falls back to the full source
 * when lexical matching finds nothing. This is a lossy excerpt selector, not
 * an abstractive summary or an exact token counter.
 */
export function buildCompressedContext<T extends { content: string }>(
  question: string,
  results: T[],
  maxContextChars = 6000,
): ContextBuildResult<T> {
  const terms = new Set(
    question
      .toLowerCase()
      .match(/[\p{L}\p{N}]{3,}/gu)
      ?.filter((term) => !STOP_WORDS.has(term)) ?? [],
  );
  if (!terms.size) return buildRetrievedContext(results, maxContextChars);

  const selected = results.map((result) => {
    const sentences = result.content.match(/[^.!?\n]+[.!?]?/g) ?? [];
    const relevant = sentences.filter((sentence) => {
      const sentenceTerms = sentence.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu);
      return sentenceTerms?.some((term) => terms.has(term)) ?? false;
    });
    if (!relevant.length) return result;
    const excerpt = relevant.join(' ').trim();
    return excerpt.length < result.content.trim().length
      ? { ...result, content: excerpt }
      : result;
  });
  return buildRetrievedContext(selected, maxContextChars);
}

const STOP_WORDS = new Set([
  'about',
  'after',
  'does',
  'from',
  'have',
  'into',
  'that',
  'them',
  'they',
  'this',
  'what',
  'when',
  'where',
  'which',
  'with',
  'would',
]);
