import { BadRequestException, Injectable } from '@nestjs/common';
import { HybridRetrievalService } from '../retrieval/hybrid-retrieval.service';
import { buildRetrievedContext } from './rag/context-builder';

export type GroundingDocument = { id: string; title: string; content: string };
export type MockToolTopic = 'refund' | 'support' | 'parking' | 'billing';

export interface GroundingExplorerRequest {
  question: string;
  documents?: GroundingDocument[];
  tenantId?: string;
  responseText?: string;
  toolTopic?: MockToolTopic;
}

const MOCK_TOOL_FACTS: Record<MockToolTopic, string> = {
  refund: 'Refund requests are reviewed within five business days.',
  support: 'Support usually replies within 24 hours on business days.',
  parking: 'Employees must register vehicles with office administration.',
  billing: 'Invoice copies are available from the billing page.',
};

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'is',
  'are',
  'was',
  'were',
  'to',
  'of',
  'and',
  'or',
  'for',
  'from',
  'with',
  'within',
  'on',
  'in',
  'it',
  'this',
  'that',
  'by',
  'as',
  'be',
  'based',
  'according',
  'source',
]);

@Injectable()
export class GroundingExplorerService {
  constructor(private readonly hybridRetrieval: HybridRetrievalService) {}

  async explore(request: GroundingExplorerRequest) {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      throw new BadRequestException('request body must be a JSON object');
    }
    if (typeof request.question !== 'string') {
      throw new BadRequestException('question is required');
    }
    const question = request.question.trim();
    if (!question) throw new BadRequestException('question is required');
    if (
      request.tenantId !== undefined &&
      (typeof request.tenantId !== 'string' || !request.tenantId.trim())
    ) {
      throw new BadRequestException('tenantId must not be empty');
    }
    const documents = request.documents ?? [];
    if (
      !Array.isArray(documents) ||
      documents.length > 20 ||
      documents.some(
        (document) =>
          !document ||
          typeof document.id !== 'string' ||
          !document.id.trim() ||
          typeof document.title !== 'string' ||
          typeof document.content !== 'string',
      )
    ) {
      throw new BadRequestException(
        'documents must contain at most 20 {id,title,content} objects',
      );
    }
    if (
      request.responseText !== undefined &&
      typeof request.responseText !== 'string'
    ) {
      throw new BadRequestException('responseText must be a string');
    }
    const toolTopic = request.toolTopic;
    if (
      toolTopic !== undefined &&
      !Object.prototype.hasOwnProperty.call(MOCK_TOOL_FACTS, toolTopic)
    ) {
      throw new BadRequestException(
        'toolTopic must be refund, support, parking, or billing',
      );
    }

    let sources: GroundingDocument[];
    let retrievalMode: 'provided-documents' | 'hybrid-retrieval';
    if (request.tenantId) {
      const retrieved = await this.hybridRetrieval.search(
        question,
        request.tenantId,
        {
          vectorTopK: 5,
          keywordTopK: 5,
          finalTopK: 5,
          similarityThreshold: 0.3,
          keywordMinScore: 0,
          rrfK: 60,
        },
      );
      sources = retrieved.map((result) => ({
        id: result.chunkId,
        title: result.documentId,
        content: result.content,
      }));
      retrievalMode = 'hybrid-retrieval';
    } else {
      sources = this.rankProvidedDocuments(question, documents);
      retrievalMode = 'provided-documents';
    }

    const built = buildRetrievedContext(sources, 5000);
    const proposedAnswer =
      request.responseText?.trim() ||
      (sources.length > 0
        ? `The supplied evidence states: ${sources[0].content} [Source 1]`
        : 'The refund is always completed within one day.');
    const evidenceValidation = this.validateEvidence(proposedAnswer, sources);

    const toolResult = toolTopic
      ? {
          toolName: 'lookupPolicy',
          acceptedTopic: toolTopic,
          result: MOCK_TOOL_FACTS[toolTopic],
          trusted: true,
        }
      : null;
    const toolFact = toolTopic ? MOCK_TOOL_FACTS[toolTopic] : null;
    const toolAnswer = toolFact ? `${toolFact} [Tool: lookupPolicy]` : null;
    const toolValidation = toolAnswer
      ? this.validateEvidence(
          toolAnswer,
          [
            {
              id: 'lookupPolicy',
              title: 'lookupPolicy',
              content: toolFact ?? '',
            },
          ],
          true,
        )
      : null;

    return {
      educationalOnly: true,
      disclaimer:
        'Evidence checks use citation validation and lexical overlap heuristics. They are not semantic fact-checking and cannot guarantee truth.',
      question,
      retrieval: {
        mode: retrievalMode,
        sourceCount: sources.length,
        context: built.context,
        sources: built.sources.map((source, index) => ({
          sourceNumber: index + 1,
          id: source.id,
          title: source.title,
          content: source.content,
        })),
        evidenceIsSeparateFromAnswer: true,
      },
      comparison: {
        withoutContext: {
          answer: 'The refund is always completed within one day.',
          evidence: [],
          validation: this.validateEvidence(
            'The refund is always completed within one day.',
            [],
          ),
        },
        withRetrievedContext: {
          evidenceContext: built.context,
          sourceIds: built.sources.map((source) => source.id),
          draftAnswer: proposedAnswer,
        },
        withEvidenceValidation: {
          draftAnswer: proposedAnswer,
          validation: evidenceValidation,
        },
        withToolInformation: toolResult
          ? {
              toolResult,
              toolContext: `[Tool: lookupPolicy]\n${toolFact}`,
              draftAnswer: toolAnswer,
              validation: toolValidation,
              arbitraryExecutionAllowed: false,
            }
          : null,
      },
      evidenceValidation,
      toolResult,
      hallucinationExamples: {
        unsupportedClaim: {
          scenario: 'A fluent claim has no retrieved support.',
          answer: 'The refund is always completed within one day.',
          validation: this.validateEvidence(
            'The refund is always completed within one day.',
            [],
          ),
        },
        missingContext: {
          scenario:
            'The supplied documents do not mention international shipping.',
          question: 'Do you offer international shipping?',
          answer: 'Yes, worldwide shipping is included.',
          validation: this.validateEvidence(
            'Yes, worldwide shipping is included.',
            sources.filter((source) => /shipping/i.test(source.content)),
          ),
        },
        conflictingContext: {
          scenario:
            'Two trusted-looking records disagree; this heuristic cannot resolve which is current.',
          evidence: [
            {
              id: 'policy-a',
              content: 'Refund review takes five business days.',
            },
            {
              id: 'policy-b',
              content: 'Refund review takes two business days.',
            },
          ],
          status: 'requires_source-priority_or_human_review',
        },
        incorrectAssumption: {
          scenario:
            'The question presupposes a policy detail absent from the evidence.',
          question: 'What exact refund percentage is given for used items?',
          answer: 'Used items receive a 100 percent refund.',
          validation: this.validateEvidence(
            'Used items receive a 100 percent refund.',
            sources.filter((source) => /used|percent|%/i.test(source.content)),
          ),
        },
        limitations:
          'These deterministic examples demonstrate risk patterns; lexical checks cannot reliably detect every hallucination or contradiction.',
      },
    };
  }

  validateEvidence(
    answer: string,
    sources: GroundingDocument[],
    allowToolCitation = false,
  ) {
    const sourceCount = sources.length;
    const citations = [...answer.matchAll(/\[Source\s+(\d+)\]/gi)].map(
      (match) => Number(match[1]),
    );
    const hasToolCitation =
      allowToolCitation && /\[Tool:\s*lookupPolicy\]/i.test(answer);
    const invalidCitations = citations.filter(
      (sourceNumber) => sourceNumber < 1 || sourceNumber > sourceCount,
    );
    const sentenceTexts = answer
      .replace(/\[(?:Source\s+\d+|Tool:\s*lookupPolicy)\]/gi, '')
      .split(/[.!?]+/)
      .map((sentence) => sentence.trim())
      .filter(Boolean);
    const evidenceTokens = new Set(
      sources.flatMap((source) => this.contentWords(source.content)),
    );
    const unsupportedClaims = sentenceTexts.flatMap((claim) => {
      const words = this.contentWords(claim);
      if (words.length === 0) return [];
      const matches = words.filter((word) => evidenceTokens.has(word)).length;
      const overlap = matches / words.length;
      return matches >= 2 && overlap >= 0.3
        ? []
        : [{ claim, matchedTerms: matches, contentTerms: words.length }];
    });
    const missingCitation =
      sources.length > 0 && citations.length === 0 && !hasToolCitation;

    return {
      isEducationalHeuristic: true,
      hasCitation: citations.length > 0 || hasToolCitation,
      citations,
      invalidCitations,
      missingCitation,
      unsupportedClaims,
      citationReferencesValid: invalidCitations.length === 0,
      lexicalSupport: unsupportedClaims.length === 0 && sources.length > 0,
      verdict:
        sources.length === 0
          ? 'no_evidence'
          : invalidCitations.length > 0 ||
              missingCitation ||
              unsupportedClaims.length > 0
            ? 'review_needed'
            : 'heuristically_supported',
      limitation:
        'Word overlap cannot determine entailment, contradictions, dates, negation, or factual truth. Human or stronger semantic validation may still be needed.',
    };
  }

  private rankProvidedDocuments(
    question: string,
    documents: GroundingDocument[],
  ): GroundingDocument[] {
    const queryWords = new Set(this.contentWords(question));
    return documents
      .map((document, index) => ({
        document,
        index,
        score: this.contentWords(
          `${document.title} ${document.content}`,
        ).filter((word) => queryWords.has(word)).length,
      }))
      .filter(({ score }) => score > 0)
      .sort(
        (left, right) => right.score - left.score || left.index - right.index,
      )
      .slice(0, 5)
      .map(({ document }) => document);
  }

  private contentWords(text: string): string[] {
    return (
      text
        .toLowerCase()
        .match(/[a-z0-9]+/g)
        ?.filter((word) => word.length > 2 && !STOP_WORDS.has(word)) ?? []
    );
  }
}
