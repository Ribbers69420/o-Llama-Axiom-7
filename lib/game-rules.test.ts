import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHAPTER_SCENES,
  CHASSIS_SPECS,
  EXPRESSIONS,
  HITBOX_SPECS,
  SPRITE_SHEET_ROWS,
  calculatePulseDamage,
  checkChapterVictory,
  checkCircleCollision,
  clampDeltaTime,
  evaluateTruthClaimDeterministic,
  mapSceneIdToChapterIndex,
  stepEnemyAI,
  type EnemyEntity,
} from './game-rules.ts';

test('clampDeltaTime caps large delta steps at 0.05s and handles negative/NaN', () => {
  assert.equal(clampDeltaTime(0.016), 0.016);
  assert.equal(clampDeltaTime(0.25), 0.05);
  assert.equal(clampDeltaTime(-1), 0);
  assert.equal(clampDeltaTime(Number.NaN), 0);
});

test('canonical PIXELVERSE-9 specs include all 8 expressions, 3 chassis, 6 chapters (7 scenes), and 4 hitboxes', () => {
  assert.equal(Object.keys(EXPRESSIONS).length, 8);
  assert.equal(Object.keys(CHASSIS_SPECS).length, 3);
  assert.equal(CHAPTER_SCENES.length, 6);
  const allSceneIds = CHAPTER_SCENES.flatMap((c) => c.sceneIds);
  assert.deepEqual(allSceneIds, ['1854', '1856', '1866', '1952', '1852', '1911', '499']);
  assert.equal(HITBOX_SPECS.length, 4);
  assert.equal(SPRITE_SHEET_ROWS.length, 9);
});

test('calculatePulseDamage respects chassis radius and EX-02 FOCUSED range boost', () => {
  const normalMiss = calculatePulseDamage('tank', 'EX-01', 6.8);
  assert.equal(normalMiss.hit, false);

  const focusedHit = calculatePulseDamage('tank', 'EX-02', 6.8);
  assert.equal(focusedHit.hit, true);
  assert.equal(focusedHit.isCrit, true);
  assert.ok(focusedHit.damage > 0);
});

test('checkCircleCollision detects overlapping actors accurately', () => {
  assert.equal(checkCircleCollision(0, 0, 1.5, 2.0, 0, 1.0), true);
  assert.equal(checkCircleCollision(0, 0, 1.0, 5.0, 0, 1.0), false);
});

test('stepEnemyAI transitions swarmer into windup telegraph when near player', () => {
  const swarmer: EnemyEntity = {
    id: 'e1',
    archetype: 'swarmer',
    x: 2.0,
    z: 0,
    vx: 0,
    vz: 0,
    hp: 60,
    maxHp: 60,
    radius: 0.9,
    state: 'patrol',
    timer: 0,
    targetX: 0,
    targetZ: 0,
    hitFlash: 0,
    koProgress: 0,
    zigzagPhase: 0,
  };

  const result = stepEnemyAI(swarmer, 0, 0, 0.03, true);
  assert.equal(result.enemy.state, 'windup');
  assert.ok(result.enemy.timer > 0.35);
});

test('checkChapterVictory triggers only when both tome and purge targets are met', () => {
  assert.equal(
    checkChapterVictory({ tomesCollected: 3, targetTomes: 3, purgesCount: 4, targetPurges: 4 }),
    true
  );
  assert.equal(
    checkChapterVictory({ tomesCollected: 2, targetTomes: 3, purgesCount: 4, targetPurges: 4 }),
    false
  );
});

test('evaluateTruthClaimDeterministic verifies canonical truths and rejects fallacies', () => {
  const trueClaim = CHAPTER_SCENES[0].claims[0].statement;
  const resTrue = evaluateTruthClaimDeterministic(trueClaim, 0);
  assert.equal(resTrue.verdict, 'TRUE');
  assert.equal(resTrue.recommendedExpression, 'EX-06');
  assert.equal(resTrue.thinkingSteps.length, 5);

  const falseClaim = CHAPTER_SCENES[0].claims[1].statement;
  const resFalse = evaluateTruthClaimDeterministic(falseClaim, 0);
  assert.equal(resFalse.verdict, 'FALSE');
  assert.equal(resFalse.recommendedExpression, 'EX-05');
});

import {
  NOMINAL_COLORS,
  OLLAMA_ANIMATIONS,
  OLLAMA_EXPRESSION_STUDIES,
  PRODUCTION_BIBLE_SCENES,
} from './ollama-bible-spec.ts';

test('o-Llama Design Book and Production Bible v1.0 specs contain all 9 sprite rows, 14 o-Llama-Axiom poses, 8 nominal colors, and 1854-coda mirror', () => {
  assert.equal(OLLAMA_ANIMATIONS.length, 9);
  assert.equal(OLLAMA_EXPRESSION_STUDIES.length, 14);
  assert.equal(NOMINAL_COLORS.length, 8);
  assert.equal(PRODUCTION_BIBLE_SCENES.length, 8);
  const coda = PRODUCTION_BIBLE_SCENES.find((s) => s.sceneId === '1854-coda');
  assert.ok(coda);
  assert.equal(coda.episodeNum, 7);
  assert.equal(coda.chassis, 'A-Coda');
});

import {
  benchmarkRustWasmKernel,
  computeWasmPulseDamage,
  getRustWasmKernel,
  verifyClaimOfflineWithRustWasm,
} from './rust-wasm-kernel.ts';
import {
  executeOfflineSqlQuery,
  insertTelemetryLogRow,
  PRESET_SQL_QUERIES,
} from './sql-truth-engine.ts';

test('Rust/WASM kernel binary instantiates and executes all 4 #[no_mangle] FFI exports deterministically', () => {
  const kernel = getRustWasmKernel();
  // Tank (0), EX-01 (1), 200cm -> within 520cm radius -> 38 + (320 / 25) = 50
  assert.equal(kernel.compute_pulse_damage(0, 1, 200), 50);
  // Out of range (600cm > 520cm for EX-01) -> 0
  assert.equal(kernel.compute_pulse_damage(0, 1, 600), 0);
  // In range with EX-02 FOCUSED (+25% radius -> 650cm) -> 38 + (50 / 25) = 40
  assert.equal(kernel.compute_pulse_damage(0, 2, 600), 40);

  // 4-Pillar weighted confidence: (100*28 + 100*27 + 100*25 + 100*20)/100 = 100
  assert.equal(kernel.verify_claim_confidence(100, 100, 100, 100), 100);
  assert.equal(kernel.verify_claim_confidence(90, 80, 70, 60), 76);

  // 24fps stepped quantization: 125ms -> frame 3 -> 125ms; 100ms -> frame 2 -> 83ms
  assert.equal(kernel.quantize_stepped_24fps_ms(125), 125);
  assert.equal(kernel.quantize_stepped_24fps_ms(100), 83);

  // Circle collision in cm
  assert.equal(kernel.check_circle_collision_cm(0, 0, 30, 40, 50), 1);
  assert.equal(kernel.check_circle_collision_cm(0, 0, 30, 40, 49), 0);

  const highLevel = computeWasmPulseDamage('cosmic', 'EX-02', 3.0);
  assert.equal(highLevel.hit, true);
  assert.ok(highLevel.damage > 65);

  const offlineClaim = verifyClaimOfflineWithRustWasm(
    'o-Llama AXIOM-7 verifies truth across FACTS, EVIDENCE, DATA, and REALITY at 24fps.'
  );
  assert.equal(offlineClaim.verdict, 'TRUE');
  assert.ok(offlineClaim.confidence >= 90);

  const bench = benchmarkRustWasmKernel(1000);
  assert.ok(bench.wasmByteLength > 100);
});

test('Offline Relational SQL Engine executes SELECT, WHERE, GROUP BY, SHOW TABLES, and INSERT INTO', () => {
  const showTables = executeOfflineSqlQuery('SHOW TABLES');
  assert.equal(showTables.rowCount, 4);

  const posesRes = executeOfflineSqlQuery(PRESET_SQL_QUERIES[0].sql);
  assert.equal(posesRes.rowCount, 14);
  assert.equal(posesRes.rows[0].filename, 'o-Llama-Axiom-01-Nysgerrig.png');

  const groupRes = executeOfflineSqlQuery(PRESET_SQL_QUERIES[1].sql);
  assert.equal(groupRes.rowCount, 4);

  const whereRes = executeOfflineSqlQuery(PRESET_SQL_QUERIES[2].sql);
  assert.ok(whereRes.rowCount >= 6);
  assert.ok(whereRes.rows.every((r) => r.verdict === 'TRUE'));

  const beforeLogs = executeOfflineSqlQuery('SELECT * FROM telemetry_logs').rowCount;
  insertTelemetryLogRow({
    chapter_id: 'Chapter 1',
    chassis: 'tank',
    expression_code: 'EX-01',
    pulse_damage: 50,
    wasm_confidence: 97,
    fps_quantized_ms: 125,
    mode: 'OFFLINE_WASM',
  });
  const afterLogs = executeOfflineSqlQuery('SELECT * FROM telemetry_logs').rowCount;
  assert.equal(afterLogs, beforeLogs + 1);
});

import {
  computeCrc32,
  decodeHamming74Nibble,
  deleteEccSaveSlot,
  encodeHamming74Nibble,
  encodePayloadWithEcc,
  formatCrc32Hex,
  getEccBackupVaultSlots,
  injectCorruptionIntoSlot,
  restoreSqlDatabaseFromSlot,
  runEccScanAndRepair,
  SAMPLE_DATASET_PRESETS,
  saveDataToEccSlot,
  transmitInternalDataPacket,
  verifyAndCorrectEccFrame,
} from './ecc-storage-vault.ts';

test('ECC Storage & Backup Vault: CRC-32, Hamming(7,4) SEC-DED, fault injection, self-healing, and small/medium dataset saves', () => {
  // 1. Hamming(7,4) round-trip and single-bit error correction across all 16 nibbles (0..15)
  for (let nibble = 0; nibble < 16; nibble++) {
    const encoded = encodeHamming74Nibble(nibble);
    const clean = decodeHamming74Nibble(encoded);
    assert.equal(clean.nibble, nibble);
    assert.equal(clean.corrected, false);

    // Flip each of the 7 codeword bits (bit 0..6) and verify automatic correction
    for (let bit = 0; bit < 7; bit++) {
      const flipped = encoded ^ (1 << bit);
      const recovered = decodeHamming74Nibble(flipped);
      assert.equal(recovered.nibble, nibble);
      assert.equal(recovered.corrected, true);
      assert.ok(recovered.syndrome >= 1 && recovered.syndrome <= 7);
    }
  }

  // 2. Encode payload with ECC, corrupt multiple bytes, and verify deterministic self-healing
  const originalJson = JSON.stringify({
    unit: 'o-Llama AXIOM-7',
    pillars: ['FACTS', 'EVIDENCE', 'DATA', 'REALITY'],
    integrity: 99.8,
    notes: 'Testing 64-byte sector CRC-32 and parity mirror reconstruction across blocks.',
  });
  const frame = encodePayloadWithEcc(originalJson);
  assert.equal(frame.crc32Hex, formatCrc32Hex(computeCrc32(originalJson)));
  assert.ok(frame.blocks.length >= 2);

  // Healthy verification
  const healthyReport = verifyAndCorrectEccFrame(frame, 'TEST-SLOT', 'Test');
  assert.equal(healthyReport.status, 'HEALTHY');
  assert.equal(healthyReport.corruptedBlockIndices.length, 0);

  // Corrupt primaryPayload in block 0 and block 1
  const corruptedFrame = {
    ...frame,
    primaryPayload:
      'CORRUPTED_HEAD!!' + frame.primaryPayload.slice(16),
  };
  const repairedReport = verifyAndCorrectEccFrame(corruptedFrame, 'TEST-SLOT', 'Test');
  assert.equal(repairedReport.status, 'REPAIRED');
  assert.ok(repairedReport.corruptedBlockIndices.includes(0));
  assert.ok(repairedReport.repairedBytesCount >= 5);
  assert.equal(repairedReport.restoredPayload, originalJson);

  // 3. Save Small (~2 KB) and Medium (~48 KB) datasets into the Backup Vault, inject fault, and heal
  const initialSlots = getEccBackupVaultSlots();
  assert.ok(initialSlots.length >= 2);

  const mediumPayload = SAMPLE_DATASET_PRESETS[2].generatePayload();
  assert.ok(mediumPayload.length > 30000); // > 30 KB medium dataset
  const savedMediumSlot = saveDataToEccSlot({
    label: 'Medium 350-Row Telemetry Archive',
    category: 'CUSTOM_DATASET',
    payload: mediumPayload,
  });
  assert.equal(savedMediumSlot.lastScanStatus, 'HEALTHY');
  assert.ok(savedMediumSlot.blockCount > 450);

  // Inject bit-flip corruption into the newly saved medium slot
  const faultRes = injectCorruptionIntoSlot(savedMediumSlot.slotId);
  assert.ok(faultRes.corruptedBlockIndices.length >= 1);
  assert.notEqual(faultRes.corruptedCrc32Hex, savedMediumSlot.crc32Hex);

  // Run ECC Scan & Auto-Repair on the corrupted slot
  const healReports = runEccScanAndRepair(savedMediumSlot.slotId);
  assert.equal(healReports.length, 1);
  assert.equal(healReports[0].status, 'REPAIRED');
  assert.equal(healReports[0].restoredPayload, mediumPayload);

  // Restore SQL Database from SLOT-01
  const restoreRes = restoreSqlDatabaseFromSlot('SLOT-01');
  assert.equal(restoreRes.restored, true);
});

import { getChapterTruthScoreTrends } from './sql-truth-engine.ts';
import { runCheckpointErrorCorrectionSession } from './ecc-storage-vault.ts';

test('Telemetry Dashboard & Checkpoint Error Correction / Debugging Session across internal ECC bus', () => {
  const trendsBefore = getChapterTruthScoreTrends();
  assert.equal(trendsBefore.length, 6);
  assert.equal(trendsBefore[0].chapterId, 'Chapter 1');
  assert.equal(trendsBefore[5].chapterNumber, 6);
  assert.equal(trendsBefore[5].chapterId, 'Side Story');
  for (const pt of trendsBefore) {
    assert.ok(pt.truthScore >= 1000);
    assert.ok(pt.baselineScore >= 1000);
  }

  const debugSession = runCheckpointErrorCorrectionSession({
    chapterNumber: 4,
    chassis: 'tank',
    expressionCode: 'EX-01',
  });
  assert.equal(debugSession.stages.length, 5);
  assert.equal(debugSession.initialCrc32Hex, debugSession.restoredCrc32Hex);
  assert.notEqual(debugSession.initialCrc32Hex, debugSession.corruptedCrc32Hex);
  assert.ok(debugSession.corruptedSectors.length >= 1);
  assert.ok(debugSession.repairedBytesCount >= 1);
  assert.ok(debugSession.hammingSyndromeCode >= 1 && debugSession.hammingSyndromeCode <= 7);
});

import {
  AXIOM_KERNEL_EXPECTED_ABI,
  AXIOM_RELEASE_VERSION,
  getSystemProgramsRegistry,
  installAndVerifyLatestStableSystems,
} from './system-package-manager.ts';

test('System & Program Package Manager v2.6.0-stable verifies all 8 subsystems and Rust/WASM ABI 20600', () => {
  const registry = getSystemProgramsRegistry();
  assert.equal(registry.length, 8);
  assert.equal(registry[0].id, 'SYS-01');
  assert.equal(registry[7].id, 'SYS-08');

  const report = installAndVerifyLatestStableSystems();
  assert.equal(report.releaseTag, AXIOM_RELEASE_VERSION);
  assert.equal(report.totalProgramsUpdated, 8);
  assert.equal(report.kernelAbiVerified, AXIOM_KERNEL_EXPECTED_ABI);
  assert.equal(report.sqlTablesVerified, 4);
  assert.equal(report.allCrc32Intact, true);
  assert.ok(report.programs.every((p) => p.status === 'UPDATED_AND_LOCKED'));
});

test('End-to-End 6-Chapter Campaign Simulation: Title -> Chapter 1..6 -> Victory -> SQL Telemetry -> ECC Vault Checkpoint', () => {
  const clearedChapters: number[] = [];
  let totalScore = 0;

  for (let chIdx = 0; chIdx < CHAPTER_SCENES.length; chIdx++) {
    const ch = CHAPTER_SCENES[chIdx];
    const chassis = ch.recommendedChassis;
    const expression = ch.defaultExpression;

    // 1. Collect all Chapter Truth Tomes
    let tomesCollected = 0;
    for (let t = 0; t < ch.targetTomes; t++) {
      tomesCollected += 1;
      totalScore += 200;
    }

    // 2. Verify all Chapter Claims via deterministic 4-Pillar Truth Matrix & Rust/WASM FFI
    for (const claim of ch.claims) {
      const detRes = evaluateTruthClaimDeterministic(claim.statement, chIdx);
      assert.equal(detRes.verdict, claim.expectedVerdict);
      const wasmRes = verifyClaimOfflineWithRustWasm(claim.statement);
      assert.ok(wasmRes.confidence >= 0 && wasmRes.confidence <= 100);
      totalScore += 250;
    }

    // 3. Spawn & Purge all Chapter Misinformation Anomalies using stepEnemyAI + computeWasmPulseDamage
    let purgesCount = 0;
    for (let eIdx = 0; eIdx < ch.targetPurges; eIdx++) {
      let enemy: EnemyEntity = {
        id: `sim-enemy-${chIdx}-${eIdx}`,
        archetype: eIdx % 3 === 0 ? 'swarmer' : eIdx % 3 === 1 ? 'emitter' : 'charger',
        x: 2.5,
        z: 1.5,
        vx: 0,
        vz: 0,
        hp: 80,
        maxHp: 80,
        radius: 0.9,
        state: 'patrol',
        timer: 0.5,
        targetX: 0,
        targetZ: 0,
        hitFlash: 0,
        koProgress: 0,
        zigzagPhase: 0,
      };

      // Step AI once
      const aiStep = stepEnemyAI(enemy, 0, 0, 0.033, true);
      enemy = aiStep.enemy;

      // Apply Rust/WASM Pulse Scan until enemy is purged
      let pulses = 0;
      while (enemy.hp > 0 && pulses < 10) {
        pulses += 1;
        const dist = Math.hypot(enemy.x, enemy.z);
        const dmg = computeWasmPulseDamage(chassis, expression, Math.min(dist, 2.0));
        assert.equal(dmg.hit, true);
        enemy.hp -= dmg.damage;
      }
      assert.ok(enemy.hp <= 0);
      purgesCount += 1;
      totalScore += 150;
    }

    // 4. Verify Chapter Victory Condition
    const isVictory = checkChapterVictory({
      tomesCollected,
      targetTomes: ch.targetTomes,
      purgesCount,
      targetPurges: ch.targetPurges,
    });
    assert.equal(isVictory, true);
    clearedChapters.push(chIdx);

    // 5. Log Chapter Telemetry to Offline SQL & Auto-Save ECC Checkpoint
    const logRow = insertTelemetryLogRow({
      chapter_id: ch.chapterLabel,
      chassis,
      expression_code: expression,
      pulse_damage: CHASSIS_SPECS[chassis].pulseDamage,
      wasm_confidence: 99,
      fps_quantized_ms: 42,
      mode: 'OFFLINE_WASM',
    });
    assert.equal(logRow.chapter_id, ch.chapterLabel);

    const slot = saveDataToEccSlot({
      slotId: 'SLOT-02',
      label: `Auto-Save · ${ch.chapterLabel} (${clearedChapters.length}/6 Cleared)`,
      category: 'GAME_CHECKPOINT',
      payload: JSON.stringify({
        chapterCleared: ch.chapterLabel,
        clearedCount: clearedChapters.length,
        totalScore,
      }),
    });
    assert.equal(slot.lastScanStatus, 'HEALTHY');
  }

  // Verify all 6 chapters cleared and reflected in D3 Telemetry Trends
  assert.equal(clearedChapters.length, 6);
  assert.ok(totalScore >= 8000);
  const updatedTrends = getChapterTruthScoreTrends();
  assert.equal(updatedTrends.length, 6);
  assert.ok(updatedTrends.every((t) => t.truthScore >= t.baselineScore));
});

import {
  UNICODE_LETTERLIKE_EXCEPTIONS,
  MATH_ALPHABETS_LIST,
  calculateBpeFertility,
  normalizeNFKC,
  QTF_BURRITOS,
  ERRATA_REGISTER,
  computeSha256Hex,
  computeUltraTacoCII,
  computeBrierScore,
  verdictToBrierSample,
  classifyEpistemicRegister,
  buildUafExportPackage,
  UAF_NON_CLAIMS,
  WINDOWS_11_JUMPLIST_TASKS,
} from './uqcf-research-codex.ts';

test('Unicode 16.0 Mathematical Alphabets & U+2100 Letterlike Exceptions (ℬ, ℰ, ℱ, ℋ, ℜ, ℚ, ℤ, ℎ) with NFKC normalization', () => {
  assert.equal(MATH_ALPHABETS_LIST.length, 9);
  assert.equal(UNICODE_LETTERLIKE_EXCEPTIONS.length, 8);

  const glyphChars = UNICODE_LETTERLIKE_EXCEPTIONS.map((x) => x.char);
  assert.deepEqual(glyphChars, ['ℬ', 'ℰ', 'ℱ', 'ℋ', 'ℜ', 'ℚ', 'ℤ', 'ℎ']);

  // Verify that NFKC normalization decomposes each letterlike exception to ASCII
  for (const ex of UNICODE_LETTERLIKE_EXCEPTIONS) {
    const norm = normalizeNFKC(ex.char);
    assert.equal(norm, ex.asciiEquivalent);
  }
});

test('Empirical BPE Token Fertility Lab & Inflation Diagnostics (4.5x to 14.9x) for Qwen2.5 and o200k_base', () => {
  const mathFormula = 'ℬ(x) + ℰ_t + ℱ[k] + ℋ|ψ⟩ = ℤ_{mod} · ℎ';
  const report = calculateBpeFertility(mathFormula);

  assert.equal(report.hasLetterlikeExceptions, true);
  assert.ok(report.detectedExceptions.length >= 5);
  assert.ok(report.inflationRatioQwen >= 3.0);
  assert.ok(report.inflationRatioO200k >= 2.5);
  assert.equal(normalizeNFKC(mathFormula).includes('ℬ'), false);
  assert.equal(normalizeNFKC(mathFormula).includes('B'), true);

  const asciiSimple = calculateBpeFertility('Simple ascii plain claim');
  assert.equal(asciiSimple.hasLetterlikeExceptions, false);
  assert.equal(asciiSimple.inflationRatioQwen, 1.0);
});

test('Quantum Taco Framework QTF v6.0: All 7 Burritos A-G with 70 Canonical Equations (Eq. 01 to 70)', () => {
  assert.equal(QTF_BURRITOS.length, 7);
  const burritoIds = QTF_BURRITOS.map((b) => b.id);
  assert.deepEqual(burritoIds, ['A', 'B', 'C', 'D', 'E', 'F', 'G']);

  let totalEquations = 0;
  for (const b of QTF_BURRITOS) {
    assert.equal(b.equations.length, 10);
    totalEquations += b.equations.length;
  }
  assert.equal(totalEquations, 70);

  // Check specific flagship equations
  assert.equal(QTF_BURRITOS[0].equations[0].equationCode, 'Eq. 01');
  assert.equal(QTF_BURRITOS[3].equations[0].equationCode, 'Eq. 31');
  assert.equal(QTF_BURRITOS[3].equations[0].name, 'UltraTaco CII Formulation');
  assert.equal(QTF_BURRITOS[6].equations[6].equationCode, 'Eq. 67');
  assert.equal(QTF_BURRITOS[6].equations[6].name, 'Canonical Brier Score Formulation');

  assert.equal(ERRATA_REGISTER.length, 11);
  assert.equal(ERRATA_REGISTER[0].code, 'E1');
  assert.equal(ERRATA_REGISTER[10].code, 'E11');
});

test('UltraTaco v5.2 Calibration Information Index (CII = 1 - JSD) and Jensen-Shannon Divergence bounds', () => {
  // Identical distributions -> JSD = 0, CII = 1.0
  const perfect = computeUltraTacoCII([0.5, 0.5], [0.5, 0.5]);
  assert.equal(perfect.jsd, 0);
  assert.equal(perfect.cii, 1);

  // Slightly perturbed distributions -> high CII (~0.999)
  const close = computeUltraTacoCII([0.4, 0.35, 0.25], [0.38, 0.36, 0.26]);
  assert.ok(close.cii >= 0.99);
  assert.ok(close.jsd <= 0.01);

  // Divergent distributions -> bounded in [0, 1]
  const divergent = computeUltraTacoCII([1, 0], [0, 1]);
  assert.ok(divergent.jsd <= 1.0);
  assert.ok(divergent.cii >= 0.0);
});

test('Brier Score Proper Scoring Rule (Eq. 67) & Epistemic Calibration Reliability metrics', () => {
  const perfectForecasts = [
    { forecast: 1.0, outcome: 1 },
    { forecast: 0.0, outcome: 0 },
    { forecast: 1.0, outcome: 1 },
  ];
  const perfectScore = computeBrierScore(perfectForecasts);
  assert.equal(perfectScore.brierScore, 0.0);
  assert.equal(perfectScore.calibrationTier, 'EXCELLENT');

  const noisyForecasts = [
    { forecast: 0.9, outcome: 1 }, // err 0.01
    { forecast: 0.8, outcome: 1 }, // err 0.04
    { forecast: 0.2, outcome: 0 }, // err 0.04
    { forecast: 0.3, outcome: 0 }, // err 0.09
  ];
  const noisyScore = computeBrierScore(noisyForecasts);
  assert.ok(noisyScore.brierScore < 0.1);
  assert.equal(noisyScore.calibrationTier, 'EXCELLENT');

  const poorForecasts = [
    { forecast: 0.9, outcome: 0 },
    { forecast: 0.1, outcome: 1 },
  ];
  const poorScore = computeBrierScore(poorForecasts);
  assert.ok(poorScore.brierScore > 0.6);
  assert.equal(poorScore.calibrationTier, 'UNRELIABLE');
});

test('Automatic Epistemic Register Tag Classification across [observed], [source-checked], [derived], [unverified], [speculative], [symbolic]', () => {
  const obs = classifyEpistemicRegister('Measured sensor coordinates and pixel hitbox radius');
  assert.equal(obs.tag, '[observed]');

  const src = classifyEpistemicRegister('Documented in Production Bible v1.0 and Bohren et al citation');
  assert.equal(src.tag, '[source-checked]');

  const der = classifyEpistemicRegister('Derived from Eq. 31 via Rust/WASM FFI proof algorithms');
  assert.equal(der.tag, '[derived]');

  const spec = classifyEpistemicRegister('Maybe in the future this hypothetical scenario could happen');
  assert.equal(spec.tag, '[speculative]');

  const sym = classifyEpistemicRegister('The ancient quantum taco whispers with glowing aura');
  assert.equal(sym.tag, '[symbolic]');

  const unver = classifyEpistemicRegister('Arbitrary statement with no context');
  assert.equal(unver.tag, '[unverified]');
});

test('Unified Artifact Framework (UAF v2.4) FIPS 180-4 SHA-256 Content Addressing, Ed25519 Sealing, and Anti-Drift Non-Claims (NC-01..03)', () => {
  assert.equal(UAF_NON_CLAIMS.length, 3);
  assert.equal(UAF_NON_CLAIMS[0].id, 'NC-01');
  assert.equal(UAF_NON_CLAIMS[1].id, 'NC-02');
  assert.equal(UAF_NON_CLAIMS[2].id, 'NC-03');

  const fullPkg = buildUafExportPackage('full_codex');
  assert.equal(fullPkg.uafVersion, '2.4.0');
  assert.equal(fullPkg.fips180_4Compliance, true);
  assert.equal(fullPkg.targetProfile, 'full_codex');
  assert.ok(fullPkg.contentHashSha256.length >= 32);
  assert.ok(fullPkg.ed25519SignatureStamp.startsWith('ed25519:sig:'));
  assert.equal(fullPkg.nonClaims.length, 3);

  const ingestPkg = buildUafExportPackage('llm_ingest');
  assert.equal(ingestPkg.targetProfile, 'llm_ingest');
  assert.ok(ingestPkg.payload.canonicalAxioms);
});

test('Windows 11 Integration Superpowers: axiom://app Protocol, JumpList Tasks, and Smoke-Test Verification', () => {
  assert.equal(WINDOWS_11_JUMPLIST_TASKS.length, 4);
  assert.equal(WINDOWS_11_JUMPLIST_TASKS[0].shortcut, 'Ctrl+Shift+A');
  assert.equal(WINDOWS_11_JUMPLIST_TASKS[1].shortcut, 'Ctrl+Shift+V');
  assert.equal(WINDOWS_11_JUMPLIST_TASKS[2].shortcut, 'Ctrl+Shift+O');
  assert.equal(WINDOWS_11_JUMPLIST_TASKS[3].shortcut, 'Ctrl+K');

  for (const task of WINDOWS_11_JUMPLIST_TASKS) {
    assert.ok(task.protocolUri.startsWith('axiom://app/'));
  }
});

test('Regression: FIPS 180-4 SHA-256 produces exact NIST test vectors and 64-char hex UAF digests', () => {
  // Official NIST FIPS 180-4 test vectors
  assert.equal(
    computeSha256Hex(''),
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
  );
  assert.equal(
    computeSha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
  assert.equal(
    computeSha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
  );

  const pkg = buildUafExportPackage('full_codex');
  assert.match(pkg.contentHashSha256, /^[0-9a-f]{64}$/);
});

test('Regression: verdictToBrierSample calibrates TRUE, FALSE, and UNVERIFIED verdicts accurately without inversion', () => {
  const sTrue = verdictToBrierSample('TRUE', 98);
  assert.ok(sTrue);
  assert.equal(sTrue.outcome, 1);
  assert.ok(Math.abs(sTrue.forecast - 0.98) < 1e-6);

  // High confidence in a FALSE verdict means P(claim is true) = 1 - 0.96 = 0.04, outcome = 0
  const sFalse = verdictToBrierSample('FALSE', 96);
  assert.ok(sFalse);
  assert.equal(sFalse.outcome, 0);
  assert.ok(Math.abs(sFalse.forecast - 0.04) < 1e-6);

  // UNVERIFIED claims have no binary ground truth outcome -> excluded from Brier sample array
  assert.equal(verdictToBrierSample('UNVERIFIED', 50), null);

  const score = computeBrierScore([sTrue, sFalse]);
  assert.ok(score.brierScore < 0.01);
  assert.equal(score.calibrationTier, 'EXCELLENT');
});

test('Regression: computeUltraTacoCII sanitizes negative, NaN, and all-zero distribution inputs safely', () => {
  const withInvalid = computeUltraTacoCII([-0.5, Number.NaN, 0.8], [0.2, 0.3, -1]);
  assert.equal(Number.isFinite(withInvalid.jsd), true);
  assert.equal(Number.isFinite(withInvalid.cii), true);
  assert.ok(withInvalid.cii >= 0 && withInvalid.cii <= 1);

  const allZeros = computeUltraTacoCII([0, 0], [0, 0]);
  assert.equal(Number.isFinite(allZeros.cii), true);
  assert.equal(allZeros.cii, 1);
});

test('Regression: ECC bus packet IDs and save slot IDs stay globally unique past 24 packets and middle-slot deletion', () => {
  const seenPacketIds = new Set<string>();
  for (let i = 0; i < 30; i++) {
    const pkt = transmitInternalDataPacket({
      channel: 'TELEMETRY_STREAM',
      sourceModule: 'TEST',
      destinationModule: 'VAULT',
      chapterId: 'Chapter 1',
      truthScore: 1200 + i,
      payload: `{"seq":${i}}`,
    });
    assert.equal(seenPacketIds.has(pkt.packetId), false, `Duplicate packetId ${pkt.packetId}`);
    seenPacketIds.add(pkt.packetId);
  }

  const slotA = saveDataToEccSlot({ label: 'Slot A', category: 'CUSTOM_DATASET', payload: '{"a":1}' });
  const slotB = saveDataToEccSlot({ label: 'Slot B', category: 'CUSTOM_DATASET', payload: '{"b":2}' });
  deleteEccSaveSlot(slotA.slotId);
  const slotC = saveDataToEccSlot({ label: 'Slot C', category: 'CUSTOM_DATASET', payload: '{"c":3}' });
  assert.notEqual(slotC.slotId, slotB.slotId);
  const allIds = getEccBackupVaultSlots().map((s) => s.slotId);
  assert.equal(new Set(allIds).size, allIds.length);
  deleteEccSaveSlot(slotB.slotId);
  deleteEccSaveSlot(slotC.slotId);
});

test('Regression: Offline SQL LIKE operator escapes regex metacharacters cleanly', () => {
  // Dot and parentheses in LIKE pattern must be treated literally, not as regex wildcards/groups
  const resParens = executeOfflineSqlQuery(
    "SELECT * FROM truth_claims WHERE statement LIKE '%(99.7%'"
  );
  assert.equal(resParens.error, undefined);

  const resLiteralDot = executeOfflineSqlQuery(
    "SELECT * FROM telemetry_logs WHERE chapter_id LIKE 'Chapter 1'"
  );
  assert.equal(resLiteralDot.error, undefined);
  assert.ok(resLiteralDot.rows.every((r) => r.chapter_id === 'Chapter 1'));
});

test('Regression: mapSceneIdToChapterIndex maps all 8 Production Bible scenes to their exact 3D chapter indices', () => {
  const expected: Record<string, number> = {
    '1854': 0,
    '1856': 0,
    '1866': 1,
    '1952': 2,
    '1852': 3,
    '1911': 4,
    '499': 5,
    '1854-coda': 0,
  };
  for (const [sceneId, chapterIdx] of Object.entries(expected)) {
    assert.equal(
      mapSceneIdToChapterIndex(sceneId),
      chapterIdx,
      `Expected scene ${sceneId} to map to chapter index ${chapterIdx}`
    );
  }
  assert.equal(mapSceneIdToChapterIndex('unknown-scene'), 0);
});

test('Regression: Offline Rust/WASM truth verifier classifies all 6 canonical chapter FALSE claims as FALSE', () => {
  for (const ch of CHAPTER_SCENES) {
    for (const claim of ch.claims) {
      if (claim.expectedVerdict === 'FALSE') {
        const res = verifyClaimOfflineWithRustWasm(claim.statement);
        assert.equal(
          res.verdict,
          'FALSE',
          `Expected offline WASM verifier to flag FALSE claim in ${ch.chapterLabel}: "${claim.statement}"`
        );
      }
    }
  }
});

test('Regression: Offline SQL engine supports compound AND WHERE, <> operator, malformed WHERE errors, ORDER BY before projection, LIMIT 0, and explicit INSERT VALUES', () => {
  // Compound AND + <> operator
  const compound = executeOfflineSqlQuery(
    "SELECT title_en, ep_number, chassis FROM episodes WHERE ep_number >= 2 AND chassis <> 'A-Coda' ORDER BY ep_number DESC"
  );
  assert.equal(compound.error, undefined);
  assert.ok(compound.rowCount >= 4);
  assert.ok(
    compound.rows.every((r) => Number(r.ep_number) >= 2 && r.chassis !== 'A-Coda')
  );
  // Verify descending order was applied properly
  assert.ok(Number(compound.rows[0].ep_number) >= Number(compound.rows[1].ep_number));

  // ORDER BY on a non-projected column
  const orderedNonProjected = executeOfflineSqlQuery(
    'SELECT title_en FROM episodes ORDER BY ep_number DESC LIMIT 2'
  );
  assert.equal(orderedNonProjected.error, undefined);
  assert.equal(orderedNonProjected.rowCount, 2);
  assert.deepEqual(Object.keys(orderedNonProjected.rows[0]), ['title_en']);

  // LIMIT 0 returns 0 rows cleanly
  const limitZero = executeOfflineSqlQuery('SELECT * FROM episodes LIMIT 0');
  assert.equal(limitZero.error, undefined);
  assert.equal(limitZero.rowCount, 0);

  // Malformed WHERE returns explicit error rather than silently returning unfiltered rows
  const badWhere = executeOfflineSqlQuery('SELECT * FROM episodes WHERE ??? INVALID SYNTAX');
  assert.ok(badWhere.error && badWhere.error.length > 0);
  assert.equal(badWhere.rowCount, 0);

  // Explicit INSERT INTO telemetry_logs (...) VALUES (...)
  const insertRes = executeOfflineSqlQuery(
    "INSERT INTO telemetry_logs (chapter_id, chassis, expression_code, pulse_damage, wasm_confidence, fps_quantized_ms, mode) VALUES ('Chapter 5', 'cosmic', 'EX-08', 65, 97, 83, 'ONLINE_SYNC')"
  );
  assert.equal(insertRes.error, undefined);
  assert.equal(insertRes.rowCount, 1);
  assert.equal(insertRes.rows[0].chapter_id, 'Chapter 5');
  assert.equal(insertRes.rows[0].chassis, 'cosmic');
  assert.equal(insertRes.rows[0].expression_code, 'EX-08');
  assert.equal(insertRes.rows[0].pulse_damage, 65);
  assert.equal(insertRes.rows[0].mode, 'ONLINE_SYNC');
});

import fs from 'node:fs';
import path from 'node:path';
import {
  clampWindowOpacity,
  computeTaskbarProgressState,
  getMimeTypeForPath,
  normalizeDesktopPreferences,
  normalizeDesktopWindowState,
  parseAxiomDeepLink,
  resolveAxiomProtocolRelativePath,
  sanitizeExportFilename,
  validateSmokeTestRelativePath,
} from './desktop-bridge.ts';

test('Windows 11 Desktop: axiom://app protocol path resolver enforces confinement and MIME types', () => {
  const rootRes = resolveAxiomProtocolRelativePath('axiom://app/');
  assert.equal(rootRes.ok, true);
  if (rootRes.ok) {
    assert.equal(rootRes.relativePath, 'index.html');
    assert.equal(rootRes.mimeType, 'text/html; charset=utf-8');
  }

  const petRes = resolveAxiomProtocolRelativePath('axiom://app/pet');
  assert.equal(petRes.ok, true);
  if (petRes.ok) {
    assert.equal(petRes.relativePath, 'pet/index.html');
  }

  const assetRes = resolveAxiomProtocolRelativePath('axiom://app/assets/aktiv-v1.png');
  assert.equal(assetRes.ok, true);
  if (assetRes.ok) {
    assert.equal(assetRes.relativePath, 'assets/aktiv-v1.png');
    assert.equal(assetRes.mimeType, 'image/png');
  }

  // Reject directory traversal, disallowed hosts, null bytes, and backslash injection
  assert.equal(resolveAxiomProtocolRelativePath('axiom://app/../package.json').ok, false);
  assert.equal(resolveAxiomProtocolRelativePath('axiom://app/%2e%2e/secret.txt').ok, false);
  assert.equal(resolveAxiomProtocolRelativePath('axiom://evil.host/index.html').ok, false);
  assert.equal(resolveAxiomProtocolRelativePath('https://app/index.html').ok, false);
  assert.equal(resolveAxiomProtocolRelativePath('axiom://app/assets%5Cevil.png').ok, false);
  assert.equal(resolveAxiomProtocolRelativePath('axiom://app/index.html%00.png').ok, false);
  assert.equal(getMimeTypeForPath('kernel.wasm'), 'application/wasm');
  assert.equal(getMimeTypeForPath('font.woff2'), 'font/woff2');
});

test('Windows 11 Desktop: JumpList axiom://app/* deep-link parser maps all 4 canonical tasks', () => {
  assert.deepEqual(parseAxiomDeepLink('axiom://app/command-palette'), {
    type: 'OPEN_COMMAND_PALETTE',
  });
  assert.deepEqual(parseAxiomDeepLink('axiom://app/verify-clipboard'), {
    type: 'VERIFY_CLIPBOARD',
  });
  assert.deepEqual(parseAxiomDeepLink('axiom://app/toggle-pet'), {
    type: 'TOGGLE_PET_OVERLAY',
  });
  assert.deepEqual(parseAxiomDeepLink('axiom://app/qtf-codex'), {
    type: 'OPEN_QTF_CODEX',
  });

  // Unknown routes and non-axiom protocols return null
  assert.equal(parseAxiomDeepLink('axiom://app/unknown-route'), null);
  assert.equal(parseAxiomDeepLink('https://example.com/command-palette'), null);
  assert.equal(parseAxiomDeepLink('not a url'), null);
});

test('Windows 11 Desktop: --smoke-test path validator blocks traversal & non-JSON paths', () => {
  const valid = validateSmokeTestRelativePath('dist/smoke-report.json');
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.deepEqual(valid.normalizedSegments, ['dist', 'smoke-report.json']);
  }

  assert.equal(validateSmokeTestRelativePath('../escape.json').ok, false);
  assert.equal(validateSmokeTestRelativePath('/etc/passwd.json').ok, false);
  assert.equal(validateSmokeTestRelativePath('C:\\Windows\\report.json').ok, false);
  assert.equal(validateSmokeTestRelativePath('dist/report.exe').ok, false);
  assert.equal(validateSmokeTestRelativePath('').ok, false);
});

test('Windows 11 Desktop: Taskbar progress state, NTFS filename sanitizer, and preferences normalizer', () => {
  assert.deepEqual(
    computeTaskbarProgressState({
      status: 'title',
      clearedCount: 0,
      totalChapters: 6,
      tomesCollected: 0,
      targetTomes: 3,
      purgesCount: 0,
      targetPurges: 3,
    }),
    { mode: 'none', value: -1 }
  );

  const midChapter = computeTaskbarProgressState({
    status: 'playing',
    clearedCount: 1,
    totalChapters: 6,
    tomesCollected: 2,
    targetTomes: 4,
    purgesCount: 1,
    targetPurges: 2,
  });
  assert.equal(midChapter.mode, 'normal');
  assert.equal(midChapter.value, 0.5);

  assert.equal(
    computeTaskbarProgressState({
      status: 'paused',
      clearedCount: 0,
      totalChapters: 6,
      tomesCollected: 0,
      targetTomes: 3,
      purgesCount: 0,
      targetPurges: 3,
    }).mode,
    'paused'
  );
  assert.deepEqual(
    computeTaskbarProgressState({
      status: 'gameover',
      clearedCount: 0,
      totalChapters: 6,
      tomesCollected: 0,
      targetTomes: 3,
      purgesCount: 0,
      targetPurges: 3,
    }),
    { mode: 'error', value: 1 }
  );

  assert.equal(
    sanitizeExportFilename('Chapter 1: <Truth?> | Export*Name.png'),
    'Chapter-1-Truth-Export-Name.png'
  );
  assert.deepEqual(normalizeDesktopPreferences({ lang: 'en', muted: true, transparent: true, opacity: 0.2 }), {
    lang: 'en',
    minimizeToTray: true,
    petAlwaysOnTop: true,
    muted: true,
    borderless: true,
    transparent: true,
    opacity: 0.45,
    alwaysOnTop: false,
  });

  const normWin = normalizeDesktopWindowState({
    borderless: true,
    transparent: true,
    opacity: 0.85,
    alwaysOnTop: true,
  });
  assert.deepEqual(normWin, {
    borderless: true,
    transparent: true,
    opacity: 0.85,
    alwaysOnTop: true,
    maximized: false,
    fullscreen: false,
  });
  assert.equal(clampWindowOpacity(0.1), 0.45);
  assert.equal(clampWindowOpacity(1.9), 1);
  assert.equal(clampWindowOpacity(Number.NaN), 1);
});

test('Windows 11 Desktop: Rust kernel version/ABI 20600 alignment and multi-resolution build/icon.ico integrity', () => {
  const cargoToml = fs.readFileSync(path.join(process.cwd(), 'rust', 'axiom_kernel', 'Cargo.toml'), 'utf8');
  const rustLib = fs.readFileSync(path.join(process.cwd(), 'rust', 'axiom_kernel', 'src', 'lib.rs'), 'utf8');
  assert.match(cargoToml, /version\s*=\s*"2\.6\.0"/);
  assert.match(rustLib, /pub extern "C" fn get_kernel_abi_version\(\) -> i32 \{\s*20600\s*\}/);
  assert.equal(rustLib.includes('#[no_mangle]'), false);
  assert.equal((rustLib.match(/#\[unsafe\(no_mangle\)\]/g) || []).length, 5);

  const icoPath = path.join(process.cwd(), 'build', 'icon.ico');
  if (fs.existsSync(icoPath)) {
    const icoBuf = fs.readFileSync(icoPath);
    // Valid ICO header: reserved=0, type=1 (ICO), imageCount=4 (16, 32, 48, 256)
    assert.equal(icoBuf.readUInt16LE(0), 0);
    assert.equal(icoBuf.readUInt16LE(2), 1);
    assert.equal(icoBuf.readUInt16LE(4), 4);
    // Verify first embedded frame starts with genuine PNG signature (0x89 P N G)
    const firstOffset = icoBuf.readUInt32LE(6 + 12);
    assert.equal(icoBuf[firstOffset], 0x89);
    assert.equal(icoBuf[firstOffset + 1], 0x50);
    assert.equal(icoBuf[firstOffset + 2], 0x4e);
    assert.equal(icoBuf[firstOffset + 3], 0x47);
  }
});

test('Regression: Offline SQL engine supports case-insensitive columns, AS aliases, and double-quoted INSERT values', () => {
  const upperRes = executeOfflineSqlQuery(
    "SELECT CLAIM_ID AS id, PILLAR, CONFIDENCE FROM truth_claims WHERE VERDICT = 'TRUE' ORDER BY CONFIDENCE DESC LIMIT 3"
  );
  assert.equal(upperRes.error, undefined);
  assert.equal(upperRes.rowCount, 3);
  assert.ok(upperRes.rows[0].id);
  assert.ok(upperRes.rows[0].pillar);
  assert.ok(typeof upperRes.rows[0].confidence === 'number');

  const groupRes = executeOfflineSqlQuery(
    'SELECT PILLAR AS p, COUNT(*) AS cnt, AVG(CONFIDENCE) AS avg_c FROM truth_claims GROUP BY PILLAR ORDER BY AVG_C DESC'
  );
  assert.equal(groupRes.error, undefined);
  assert.equal(groupRes.rowCount, 4);
  assert.ok(typeof groupRes.rows[0].avg_c === 'number');

  const insertRes = executeOfflineSqlQuery(
    'INSERT INTO telemetry_logs VALUES ("Chapter 2", "wizard", "EX-02", 64, 98, 42, "OFFLINE_WASM")'
  );
  assert.equal(insertRes.error, undefined);
  assert.equal(insertRes.rowCount, 1);
  assert.equal(insertRes.rows[0].chapter_id, 'Chapter 2');
  assert.equal(insertRes.rows[0].chassis, 'wizard');
});

test('Regression: ECC Vault rejects non-hex corrupted parity mirrors and aborts restore on dual-surface corruption', () => {
  const payload = JSON.stringify({ test: 'dual-surface-integrity', seq: 42 });
  const frame = encodePayloadWithEcc(payload);
  const dualCorrupted = {
    ...frame,
    primaryPayload: 'CORRUPTED_PRIMARY_DATA',
    parityMirrorBase64: 'ZZZZ!!!!NOTHEX!!!!',
  };
  const report = verifyAndCorrectEccFrame(dualCorrupted, 'SLOT-DUAL', 'Dual Corrupt');
  assert.equal(report.status, 'CORRUPTED_UNRECOVERABLE');
  assert.equal(report.restoredPayload, null);

  const slot = saveDataToEccSlot({
    label: 'Temporary Dual-Corrupt Test Slot',
    category: 'CUSTOM_DATASET',
    payload,
  });
  slot.frame.primaryPayload = 'DESTROYED_PRIMARY';
  slot.frame.parityMirrorBase64 = 'ZZZZXXXXYYYYWWWW';
  const restoreAttempt = restoreSqlDatabaseFromSlot(slot.slotId);
  assert.equal(restoreAttempt.restored, false);
  assert.equal(restoreAttempt.report?.status, 'CORRUPTED_UNRECOVERABLE');
  deleteEccSaveSlot(slot.slotId);
});



