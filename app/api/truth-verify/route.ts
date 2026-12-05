import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { NextRequest, NextResponse } from 'next/server';
import {
  CHAPTER_SCENES,
  EXPRESSIONS,
  evaluateTruthClaimDeterministic,
  type ExpressionId,
  type PillarName,
  type TruthVerificationResult,
} from '@/lib/game-rules';

const VALID_COLLAB_MODES = new Set(['Auditor', 'Co-Pilot', 'Builder']);
const REQUIRED_PILLARS: PillarName[] = ['FACTS', 'EVIDENCE', 'DATA', 'REALITY'];

function isValidExpressionId(val: unknown): val is ExpressionId {
  return typeof val === 'string' && Object.prototype.hasOwnProperty.call(EXPRESSIONS, val);
}

function hasValidPillars(pillars: unknown): pillars is TruthVerificationResult['pillars'] {
  if (!pillars || typeof pillars !== 'object') return false;
  const record = pillars as Record<string, unknown>;
  return REQUIRED_PILLARS.every((key) => {
    const entry = record[key];
    return (
      !!entry &&
      typeof entry === 'object' &&
      typeof (entry as { score?: unknown }).score === 'number' &&
      typeof (entry as { note?: unknown }).note === 'string'
    );
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const claim = typeof body?.claim === 'string' ? body.claim.trim() : '';
    const rawChapterIndex =
      typeof body?.chapterIndex === 'number' && Number.isInteger(body.chapterIndex)
        ? body.chapterIndex
        : 0;
    const chapterIndex = Math.max(0, Math.min(CHAPTER_SCENES.length - 1, rawChapterIndex));
    const collabMode =
      typeof body?.collabMode === 'string' && VALID_COLLAB_MODES.has(body.collabMode)
        ? body.collabMode
        : 'Auditor';

    if (!claim) {
      return NextResponse.json(
        { error: 'Please provide a non-empty claim or anomaly statement to verify.' },
        { status: 400 }
      );
    }

    if (claim.length > 2000) {
      return NextResponse.json(
        { error: 'Claim statement exceeds maximum length of 2000 characters.' },
        { status: 400 }
      );
    }

    const chapter = CHAPTER_SCENES[chapterIndex] || CHAPTER_SCENES[0];
    const apiKey = process.env.GEMINI_API_KEY;

    // Attempt high-thinking verification with gemini-4-argon if a valid API key is present
    if (apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.length > 10) {
      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const response = await ai.models.generateContent({
          model: 'gemini-4-argon',
          contents: `You are AXIOM-7, the Guardian of Truth in PIXELVERSE-9 (currently stationed in ${chapter.location}, ${chapter.chapterLabel}: ${chapter.title}).
Collaboration Mode: ${collabMode} (apply strict anti-sycophancy calibration; never agree with false premises).
Evaluate the following statement against the Four Pillars of Truth (FACTS, EVIDENCE, DATA, REALITY):
Statement: "${claim}"`,
          config: {
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.HIGH,
            },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                verdict: {
                  type: Type.STRING,
                  description: 'TRUE, FALSE, or UNVERIFIED',
                },
                confidence: {
                  type: Type.NUMBER,
                  description: 'Confidence percentage between 50 and 99.9',
                },
                accuracyRating: {
                  type: Type.NUMBER,
                  description: 'Accuracy rating percentage around 99.7',
                },
                recommendedExpression: {
                  type: Type.STRING,
                  description: 'EX-06 for TRUE, EX-05 for FALSE, EX-02 for UNVERIFIED',
                },
                pillars: {
                  type: Type.OBJECT,
                  properties: {
                    FACTS: {
                      type: Type.OBJECT,
                      properties: {
                        score: { type: Type.INTEGER },
                        note: { type: Type.STRING },
                      },
                      required: ['score', 'note'],
                    },
                    EVIDENCE: {
                      type: Type.OBJECT,
                      properties: {
                        score: { type: Type.INTEGER },
                        note: { type: Type.STRING },
                      },
                      required: ['score', 'note'],
                    },
                    DATA: {
                      type: Type.OBJECT,
                      properties: {
                        score: { type: Type.INTEGER },
                        note: { type: Type.STRING },
                      },
                      required: ['score', 'note'],
                    },
                    REALITY: {
                      type: Type.OBJECT,
                      properties: {
                        score: { type: Type.INTEGER },
                        note: { type: Type.STRING },
                      },
                      required: ['score', 'note'],
                    },
                  },
                  required: ['FACTS', 'EVIDENCE', 'DATA', 'REALITY'],
                },
                thinkingSteps: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: '4 to 5 concise high-thinking epistemological steps',
                },
                summaryConclusion: {
                  type: Type.STRING,
                  description: 'Concise verdict conclusion stamped by AXIOM-7',
                },
              },
              required: [
                'verdict',
                'confidence',
                'accuracyRating',
                'recommendedExpression',
                'pillars',
                'thinkingSteps',
                'summaryConclusion',
              ],
            },
          },
        });

        const rawText = response.text;
        if (rawText) {
          const parsed = JSON.parse(rawText);
          const fallbackBase = evaluateTruthClaimDeterministic(claim, chapterIndex);
          const verdict: TruthVerificationResult['verdict'] =
            parsed.verdict === 'FALSE'
              ? 'FALSE'
              : parsed.verdict === 'UNVERIFIED'
              ? 'UNVERIFIED'
              : 'TRUE';
          const defaultExpr: ExpressionId =
            verdict === 'TRUE' ? 'EX-06' : verdict === 'FALSE' ? 'EX-05' : 'EX-02';
          const rawConf = Number(parsed.confidence);
          const rawAcc = Number(parsed.accuracyRating);

          const result: TruthVerificationResult = {
            claim,
            verdict,
            confidence: Number.isFinite(rawConf) ? Math.max(0, Math.min(100, rawConf)) : 98.2,
            accuracyRating: Number.isFinite(rawAcc) ? Math.max(0, Math.min(100, rawAcc)) : 99.7,
            recommendedExpression: isValidExpressionId(parsed.recommendedExpression)
              ? parsed.recommendedExpression
              : defaultExpr,
            pillars: hasValidPillars(parsed.pillars) ? parsed.pillars : fallbackBase.pillars,
            thinkingSteps: Array.isArray(parsed.thinkingSteps) && parsed.thinkingSteps.length > 0
              ? parsed.thinkingSteps.map((s: unknown) => String(s))
              : [`[MODE: ${collabMode.toUpperCase()}] Evaluated across all 4 Pillars of Truth.`],
            summaryConclusion:
              typeof parsed.summaryConclusion === 'string' && parsed.summaryConclusion.trim()
                ? parsed.summaryConclusion
                : 'Verified by AXIOM-7.',
            engineSource: 'gemini-4-argon-high',
          };
          return NextResponse.json(result);
        }
      } catch {
        // Gracefully fall back to deterministic 4-pillar verification if paid model key is unavailable
      }
    }

    const fallbackResult = evaluateTruthClaimDeterministic(claim, chapterIndex);
    fallbackResult.thinkingSteps = [
      `[MODE: ${collabMode.toUpperCase()}] Anti-sycophancy epistemic audit engaged.`,
      ...fallbackResult.thinkingSteps,
    ];
    return NextResponse.json(fallbackResult);
  } catch {
    return NextResponse.json(
      { error: 'Failed to process truth verification request.' },
      { status: 500 }
    );
  }
}
