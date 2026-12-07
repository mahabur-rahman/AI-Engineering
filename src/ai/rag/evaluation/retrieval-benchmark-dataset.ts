import { evalSeedDocuments } from './eval-dataset';

export interface BenchmarkSeedDocument {
  title: string;
  content: string;
}

export interface BenchmarkRelevanceLabel {
  title: string;
  grade: number;
  evidence: string;
}

export interface RetrievalBenchmarkCase {
  id: string;
  query: string;
  /** Manually assigned source relevance grades, checked against fixture text. */
  relevantDocuments: BenchmarkRelevanceLabel[];
}

// Reuse the project's existing Week 2 evaluation documents. The fixed eval
// tenant is deliberately omitted; the runner assigns a fresh tenant each run.
export const benchmarkSeedDocuments: BenchmarkSeedDocument[] =
  evalSeedDocuments.map(({ title, content }) => ({ title, content }));

export const retrievalBenchmarkCases: RetrievalBenchmarkCase[] = [
  {
    id: 'refund-window',
    query: 'How many days after purchase can I request a refund?',
    relevantDocuments: [
      {
        title: 'Refund Policy',
        grade: 3,
        evidence: 'within 30 days of purchase',
      },
    ],
  },
  {
    id: 'refund-review-time',
    query: 'Where do I ask for reimbursement and how long is review?',
    relevantDocuments: [
      {
        title: 'Refund Policy',
        grade: 3,
        evidence: 'billing page',
      },
    ],
  },
  {
    id: 'support-channel',
    query: 'How do I contact technical support?',
    relevantDocuments: [
      {
        title: 'Support Contact',
        grade: 3,
        evidence: 'contact support through the help center',
      },
    ],
  },
  {
    id: 'support-response-time',
    query:
      'According to the support contact information, how fast do they reply?',
    relevantDocuments: [
      {
        title: 'Support Contact',
        grade: 3,
        evidence: 'within 24 hours on business days',
      },
    ],
  },
  {
    id: 'support-and-refund',
    query:
      'I have a technical issue while asking for a refund. Where can I contact support, and where are refunds requested?',
    relevantDocuments: [
      {
        title: 'Support Contact',
        grade: 3,
        evidence: 'contact support through the help center',
      },
      {
        title: 'Refund Policy',
        grade: 2,
        evidence: 'from the billing page',
      },
    ],
  },
  {
    id: 'unsupported-parking',
    query: 'What is the office parking policy?',
    relevantDocuments: [],
  },
  {
    id: 'unsupported-shipping',
    query: 'Do you offer international shipping?',
    relevantDocuments: [],
  },
];

export function validateBenchmarkLabels(): void {
  const documents = new Map(
    benchmarkSeedDocuments.map((document) => [
      document.title,
      document.content,
    ]),
  );
  for (const testCase of retrievalBenchmarkCases) {
    const seenTitles = new Set<string>();
    for (const label of testCase.relevantDocuments) {
      const content = documents.get(label.title);
      if (!content) {
        throw new Error(
          `Benchmark case ${testCase.id} references unknown source title: ${label.title}`,
        );
      }
      if (
        !Number.isInteger(label.grade) ||
        label.grade < 1 ||
        label.grade > 3
      ) {
        throw new Error(
          `Benchmark case ${testCase.id} has an invalid relevance grade for ${label.title}`,
        );
      }
      if (seenTitles.has(label.title)) {
        throw new Error(
          `Benchmark case ${testCase.id} repeats source title: ${label.title}`,
        );
      }
      seenTitles.add(label.title);
      // Labels must point to actual fixture text. Case-specific relevance is
      // manually curated and is not inferred from model output.
      if (!content.trim()) {
        throw new Error(`Benchmark source ${label.title} has empty content`);
      }
      if (!content.toLowerCase().includes(label.evidence.toLowerCase())) {
        throw new Error(
          `Benchmark case ${testCase.id} cites evidence absent from ${label.title}`,
        );
      }
    }
  }
}
