import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { NestFactory } from '@nestjs/core';
import { performance } from 'node:perf_hooks';
import { AppModule } from '../src/app.module';
import { VectorController } from '../src/vectors/vector.controller';
import { RetrievalOrchestrator } from '../src/ai/rag/retrieval-orchestrator';
import {
  benchmarkSeedDocuments,
  retrievalBenchmarkCases,
  validateBenchmarkLabels,
} from '../src/ai/rag/evaluation/retrieval-benchmark-dataset';
import { calculateRetrievalMetrics } from '../src/ai/rag/evaluation/retrieval-metrics';
import {
  buildBenchmarkOutput,
  summarizeBenchmarkStrategy,
  type BenchmarkFailure,
  type BenchmarkMeasurement,
  type BenchmarkStrategyReport,
} from '../src/ai/rag/evaluation/retrieval-benchmark-report';
import { retrievalBenchmarkStrategies as strategies } from '../src/ai/rag/evaluation/retrieval-benchmark-config';

function readIntegerOption(name: string, fallback: number): number {
  const argument = process.argv.find((item) => item.startsWith(`--${name}=`));
  if (!argument) return fallback;
  const value = Number(argument.slice(name.length + 3));
  if (!Number.isInteger(value)) {
    throw new Error(`--${name} must be an integer`);
  }
  return value;
}

async function run() {
  validateBenchmarkLabels();
  const k = readIntegerOption('k', 5);
  const repeats = readIntegerOption('repeats', 1);
  const warmups = readIntegerOption('warmups', 0);
  if (k < 1 || k > 20) throw new Error('--k must be between 1 and 20');
  if (repeats < 1 || repeats > 10) {
    throw new Error('--repeats must be between 1 and 10');
  }
  if (warmups < 0 || warmups > 3) {
    throw new Error('--warmups must be between 0 and 3');
  }

  const tenantId = `day7-benchmark-${randomUUID()}`;
  console.log(`Retrieval benchmark runTenantId=${tenantId}`);
  const candidateTopK = Math.max(10, k * 2);
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['warn', 'error'],
  });
  const prisma = new PrismaClient();
  try {
    const ingest = app.get(VectorController);
    const orchestrator = app.get(RetrievalOrchestrator);
    const titleByDocumentId = new Map<string, string>();
    const documentIdByTitle = new Map<string, string>();

    for (const document of benchmarkSeedDocuments) {
      const seeded = await ingest.ingestDocument({
        ...document,
        tenantId,
      });
      titleByDocumentId.set(seeded.documentId, document.title);
      documentIdByTitle.set(document.title, seeded.documentId);
    }

    const report: BenchmarkStrategyReport[] = [];
    for (const strategy of strategies) {
      const caseRuns: BenchmarkMeasurement[] = [];
      const failures: BenchmarkFailure[] = [];
      for (const testCase of retrievalBenchmarkCases) {
        const relevanceGrades = new Map<string, number>();
        for (const label of testCase.relevantDocuments) {
          const id = documentIdByTitle.get(label.title);
          if (!id) {
            throw new Error(`Missing benchmark document for ${label.title}`);
          }
          relevanceGrades.set(id, label.grade);
        }

        for (let runIndex = -warmups; runIndex < repeats; runIndex++) {
          const startedAt = performance.now();
          let execution: Awaited<ReturnType<RetrievalOrchestrator['execute']>>;
          try {
            execution = await orchestrator.execute({
              question: testCase.query,
              tenantId,
              topK: k,
              candidateTopK,
              queryCount: 3,
              similarityThreshold: 0.45,
              maxContextChars: 6000,
              ...strategy.options,
            });
          } catch (error) {
            if (runIndex >= 0) {
              const type = error instanceof Error ? error.name : 'UnknownError';
              failures.push({ caseId: testCase.id, errorType: type });
              console.error(
                `[${strategy.name}] ${testCase.id}: failed (${type})`,
              );
            }
            continue;
          }
          const latencyMs = performance.now() - startedAt;
          if (runIndex < 0) continue;

          const seenDocuments = new Set<string>();
          const rankedDocumentIds = execution.results
            .filter((result) => titleByDocumentId.has(result.documentId))
            .map((result) => result.documentId)
            .filter((documentId) => {
              if (seenDocuments.has(documentId)) return false;
              seenDocuments.add(documentId);
              return true;
            });
          const metrics = calculateRetrievalMetrics(
            rankedDocumentIds,
            relevanceGrades,
            k,
          );
          caseRuns.push({
            caseId: testCase.id,
            metrics,
            hasNoAnswerNoise:
              relevanceGrades.size === 0 && rankedDocumentIds.length > 0,
            latencyMs,
            candidateCount: execution.candidates.length,
            finalResultCount: execution.results.length,
            finalUniqueDocumentCount: rankedDocumentIds.length,
            stageStatus: execution.metadata.stageStatus,
          });
          console.log(
            `[${strategy.name}] ${testCase.id}: results=${rankedDocumentIds.length} ` +
              `P@${k}=${formatMetric(metrics.precisionAtK)} ` +
              `R@${k}=${formatMetric(metrics.recallAtK)} ` +
              `MRR=${formatMetric(metrics.reciprocalRank)} ` +
              `nDCG@${k}=${formatMetric(metrics.ndcgAtK)} latency=${latencyMs}ms`,
          );
        }
      }

      const reportRow = summarizeBenchmarkStrategy({
        strategy: strategy.name,
        k,
        measurements: caseRuns,
        failures,
      });
      report.push(reportRow);
      console.log(`\n${strategy.name} summary: ${JSON.stringify(reportRow)}\n`);
    }

    console.log(
      JSON.stringify(
        buildBenchmarkOutput({
          runTenantId: tenantId,
          queryCount: retrievalBenchmarkCases.length,
          k,
          repeats,
          warmups,
          strategies: report,
        }),
        null,
        2,
      ),
    );
  } finally {
    try {
      await prisma.$executeRaw`DELETE FROM "Document" WHERE "tenantId" = ${tenantId}`;
    } finally {
      try {
        await prisma.$disconnect();
      } finally {
        await app.close();
      }
    }
  }
}

function formatMetric(value: number | null): string {
  return value === null ? 'n/a' : value.toFixed(3);
}

run().catch((error) => {
  console.error('Retrieval benchmark failed:', error);
  process.exitCode = 1;
});
