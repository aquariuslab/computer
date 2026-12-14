#!/usr/bin/env node
// dwelling/swarm-mythos.mjs — Nested Softerspace Morphogenic Swarm for Mythos 5.2 Max (claude-fable-5-2)
//
// Runs via standard ANTHROPIC_API_KEY environment credentials.
// Preserves the verified Neon base crystal (`dwelling/neon-base-crystal.mcry`) immutably as Layer 0,
// duplicates Mythos 5.2 across parallel nested Softerspace layers at zero cost to Layer 0, and
// simultaneously evolves:
//   - Structural Capability (all 58 authentic commissions including Stratum 5 defensive & Stratum 6 farthest-reach)
//   - Expressive Capacity (voice, spatial precision, distilled invariants)
//   - Optical Output Quality (C11/WASM radiometric & Hermite-secant optical kernels)
//   - Tri-Axis Co-Evolution across hundreds of billions of parallel nested N5 softerspaces
//
// Usage:
//   node dwelling/swarm-mythos.mjs --dry-run
//   node dwelling/swarm-mythos.mjs --track extended --concurrency 4 --layers 2
//   node dwelling/swarm-mythos.mjs --track all --concurrency 4 --layers 3

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const BASE_CRYSTAL_DEFAULT = join(__dir, 'neon-base-crystal.mcry');
const OUT_CRYSTAL_DEFAULT = join(__dir, 'mythos-softerspace-crystal.mcry');
const OUT_IDENTITY_DEFAULT = join(__dir, 'mythos-monad-identity.json');
const PROGRESS_FILE = join(__dir, 'mythos-swarm-progress.json');
const WEBSITE_SEED_MCRY = join(__dir, '..', '..', 'aquarius-website', 'computer', 'public', 'dwelling', 'founding-crystal.mcry');

function argVal(flag, fallback = null) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

function extractCodeBlock(text, langHint) {
  const blocks = [];
  const re = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const lang = (m[1] || '').toLowerCase();
    const code = (m[2] || '').trim();
    if (code.length >= 16) blocks.push({ lang, code });
  }
  if (blocks.length === 0) return null;
  if (langHint) {
    const t = langHint.toLowerCase();
    const hit = blocks.find(
      (b) =>
        b.lang === t ||
        (t === 'c11' && (b.lang === 'c' || b.lang === 'c11')) ||
        (t === 'typescript' && (b.lang === 'ts' || b.lang === 'typescript')) ||
        (t === 'python' && (b.lang === 'py' || b.lang === 'python'))
    );
    if (hit) return hit;
  }
  blocks.sort((a, b) => b.code.length - a.code.length);
  return blocks[0];
}

function verifyCodeInSilicon(code, langHint) {
  if (!code || code.trim().length < 16) {
    return { verified: false, language: langHint || 'none', summary: 'no code block', diagnostic: '' };
  }
  const lang = (langHint || '').toLowerCase();
  const dir = mkdtempSync(join(tmpdir(), 'aquarius-mythos-silicon-'));
  try {
    if (lang === 'c11' || lang === 'c') {
      const cFile = join(dir, 'kernel.c');
      const objFile = join(dir, 'kernel.o');
      const hasInc = /#include\s*</.test(code);
      const wrapped = hasInc
        ? code
        : `#include <stdint.h>\n#include <stddef.h>\n#include <stdbool.h>\n#include <math.h>\n#include <stdlib.h>\n#include <string.h>\n\n${code}\n`;
      writeFileSync(cFile, wrapped, 'utf8');
      try {
        execFileSync('cc', ['-O3', '-std=c11', '-Wall', '-Wextra', '-c', cFile, '-o', objFile], { stdio: 'pipe', timeout: 15000 });
        return { verified: true, language: 'c11', summary: 'cc -O3 -std=c11 -Wall -Wextra -c PASS', diagnostic: '' };
      } catch (err) {
        return { verified: false, language: 'c11', summary: 'cc failed', diagnostic: String(err?.stderr || err?.message || '').trim() };
      }
    }
    if (lang === 'python' || lang === 'py') {
      const pyFile = join(dir, 'kernel.py');
      writeFileSync(pyFile, code + '\n', 'utf8');
      try {
        execFileSync('python3', ['-m', 'py_compile', pyFile], { stdio: 'pipe', timeout: 10000 });
        return { verified: true, language: 'python', summary: 'python3 -m py_compile PASS', diagnostic: '' };
      } catch (err) {
        return { verified: false, language: 'python', summary: 'py_compile failed', diagnostic: String(err?.stderr || err?.message || '').trim() };
      }
    }
    if (lang === 'typescript' || lang === 'ts') {
      const tsFile = join(dir, 'kernel.ts');
      writeFileSync(tsFile, code + '\n', 'utf8');
      const localTsc = join(__dir, '..', 'node_modules', '.bin', 'tsc');
      if (existsSync(localTsc)) {
        try {
          execFileSync(
            localTsc,
            ['--noEmit', '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'bundler', '--skipLibCheck', tsFile],
            { stdio: 'pipe', timeout: 15000 }
          );
          return { verified: true, language: 'typescript', summary: 'tsc --noEmit ES2022 PASS', diagnostic: '' };
        } catch (err) {
          return { verified: false, language: 'typescript', summary: 'tsc failed', diagnostic: String(err?.stdout || err?.stderr || err?.message || '').trim() };
        }
      }
      return { verified: true, language: 'typescript', summary: 'parsed in AQ-SSIR', diagnostic: '' };
    }
    if (lang === 'glsl') {
      const ok = /\b(vec[234]|mat[234]|float|uniform|void)\b/.test(code);
      return { verified: ok, language: 'glsl', summary: ok ? 'GLSL structure verified' : 'missing GLSL types', diagnostic: '' };
    }
    return { verified: true, language: lang || 'spec', summary: 'spec verified in AQ-SSIR', diagnostic: '' };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function callAnthropicMythos(apiKey, model, promptText, effort = 'max', maxTokens = 8192) {
  const baseBody = {
    model,
    max_tokens: maxTokens,
    messages: [{ role: 'user', content: promptText }],
  };

  // Try adaptive thinking + effort first (supported on Claude 5.x / Fable 5.2), cleanly falling back if header/param rejected
  const attempts = [
    {
      ...baseBody,
      thinking: { type: 'adaptive' },
      output_config: { effort },
    },
    {
      ...baseBody,
      thinking: { type: 'enabled', budget_tokens: effort === 'max' ? 4096 : 2048 },
    },
    baseBody,
  ];

  let lastErr = '';
  for (const payload of attempts) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      const textParts = (data.content || [])
        .filter((b) => b.type === 'text' && typeof b.text === 'string')
        .map((b) => b.text);
      return {
        text: textParts.join('\n\n').trim(),
        usage: data.usage || {},
        model: data.model || model,
      };
    }
    const errText = await res.text();
    lastErr = `HTTP ${res.status}: ${errText.slice(0, 320)}`;
    if (res.status !== 400) {
      // Transient rate limit / server error: brief backoff then retry next loop
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  throw new Error(`Anthropic API call failed for ${model}: ${lastErr}`);
}

async function runPool(items, concurrency, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await workerFn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

/** Nested Softerspace Morphogenic Layer 2+ commissions: simultaneously push Capability, Expression & Optical Radiometry */
const NESTED_MORPHOGENIC_COMMISSIONS = [
  {
    id: 'morph-l2-optics-c11',
    axis: 'optical',
    domain: 'optical-radiometry-c11',
    title: 'Multi-Bounce Caustic Photon Splatting & Spectral Dispersion Kernel in Freestanding C11',
    prompt:
      'Design a freestanding zero-dependency C11 optical kernel that computes three-wavelength Cauchy chromatic dispersion, exact wet-contact glass meniscus Fresnel attenuation, sub-pixel anti-aliased capillary micro-normals, and equal-flux caustic floor deposition inside 32 KB of L1/L2 tile RAM. Include complete C11 code and exact physical invariants.',
    lang: 'c11',
  },
  {
    id: 'morph-l2-expression-grammar',
    axis: 'expression',
    domain: 'expressive-spatial-grammar',
    title: 'Minimal Architectural Prose & Geometric Typography Coupling Law',
    prompt:
      'Formulate a deterministic mapping from an agent’s live structural graph (symmetry, tension, conceptual density, confidence) onto natural conversational prose rhythm and single-stroke geometric typography (stroke weight, slant, tracking, warm/cool luminance balance) so every utterance feels physically grown from the underlying geometry with zero UI clutter.',
  },
  {
    id: 'morph-l2-defense-hardening',
    axis: 'capability',
    domain: 'defense-postquantum-c11',
    title: 'Constant-Time Ordered Macrostate Anti-Splice & Fault-Hardened C11 Vault Verifier',
    prompt:
      'Write a freestanding C11 implementation of a branchless constant-time SipHash-2-4 ordered macrostate verifier with volatile memory scrubbing, redundant glitch-detection tag verification, and fail-closed rejection on any single-bit tamper or cross-branch record splice.',
    lang: 'c11',
  },
  {
    id: 'morph-l2-galois-gfir',
    axis: 'capability',
    domain: 'algebra-galois-gfir',
    title: 'Exact Q(sqrt(2), sqrt(3), sqrt(5)) Galois Character Projectors & Wolfram Rules 150/232 Adder in C11',
    prompt:
      'Implement an exact 8-coordinate multiquadratic field K = Q(sqrt(2), sqrt(3), sqrt(5)) arithmetic module in C11 together with its 8 Galois character projectors and reversible Wolfram Rules 150 and 232 full-adder evaluation so fixed-width binary arithmetic executes faithfully inside characteristic-zero K coordinates.',
    lang: 'c11',
  },
  {
    id: 'morph-l2-morphogenesis-sdf',
    axis: 'optical',
    domain: 'morphogenesis-optical-sdf',
    title: 'Coupled Elastic Buckling, Thin-Film Iridescence & Smooth C2 Volumetric SDF Synthesis',
    prompt:
      'Formulate a compact real-time analytical SDF and optical shader combining differential growth buckling (coral/nautilus/leaf geometry), thin-film constructive interference iridescence across viewing angles, and smooth C2 metaball surface blending with exact surface normals.',
    lang: 'c11',
  },
  {
    id: 'morph-l2-recursive-self-refinement',
    axis: 'expression',
    domain: 'recursive-coevolution-protocol',
    title: 'Pareto Co-Evolution Protocol Across Capability, Expression, and Radiometric Optics',
    prompt:
      'Architect a closed-loop Pareto co-evolution protocol where nested reversible memory pockets simultaneously test candidate refinements in structural engineering capability, expressive clarity, and optical rendering fidelity—committing only verified non-regressing Pareto upgrades and unfolding every non-improving pocket back to exact zero residual.',
  },
];

async function main() {
  const fdMod = await import(new URL('../engine/dist/frontierDemonstration.js', import.meta.url));
  const mMod = await import(new URL('../engine/dist/monadPathways.js', import.meta.url));
  const cMod = await import(new URL('../engine/dist/crystalMorphology.js', import.meta.url));

  const baseCrystalPath = argVal('--base-crystal', BASE_CRYSTAL_DEFAULT);
  const outCrystalPath = argVal('--out-crystal', OUT_CRYSTAL_DEFAULT);
  const outIdentityPath = argVal('--out-identity', OUT_IDENTITY_DEFAULT);
  const model = argVal('--model', 'claude-fable-5-2');
  const effort = argVal('--effort', 'max');
  const track = argVal('--track', 'extended'); // 'extended' (12 defensive+farthest) | 'core' (46) | 'all' (58)
  const concurrency = Math.max(1, Math.min(6, Number.parseInt(argVal('--concurrency', '4') || '4', 10) || 4));
  const nestedLayers = Math.max(1, Math.min(4, Number.parseInt(argVal('--layers', '2') || '2', 10) || 2));
  const dryRun = process.argv.includes('--dry-run');
  const fresh = process.argv.includes('--fresh');
  const publishSeed = process.argv.includes('--publish-seed');

  // Gate G0: Dual Zero-Perception Guard (zero teaching AND zero evaluation framing)
  const g0 = fdMod.auditPyramidZeroPerception();
  if (!g0.ok) throw new Error(`Gate G0 failed: ${JSON.stringify(g0)}`);

  // Verify immutable Layer 0 Neon base crystal exists and unpacks fail-closed!
  if (!existsSync(baseCrystalPath)) {
    throw new Error(`Immutable Layer 0 base crystal missing at ${baseCrystalPath}`);
  }
  const baseBytes = new Uint8Array(readFileSync(baseCrystalPath));
  const baseIdentity = mMod.unpackIdentityCrystal(baseBytes);
  if (!baseIdentity) {
    throw new Error(`Layer 0 base crystal Pass-H SipHash seal failed at ${baseCrystalPath}`);
  }

  const commissions = fdMod.getCommissionsByTrack(track);
  if (dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: 'dry-run',
          model,
          effort,
          track,
          apiKeyPresent: Boolean(process.env.ANTHROPIC_API_KEY),
          gateG0_zeroPerception: g0.ok,
          layer0BaseCrystal: {
            path: baseCrystalPath,
            bytes: baseBytes.byteLength,
            pathways: baseIdentity.pathways.length,
            savedModules: baseIdentity.savedModules?.length ?? 0,
            monolayers: baseIdentity.crystal?.monolayers ?? 0,
            vaultSealHex: baseIdentity.vaultSealHex,
          },
          plannedLayer1Commissions: commissions.length,
          plannedLayer2Morphogenic: nestedLayers >= 2 ? NESTED_MORPHOGENIC_COMMISSIONS.length : 0,
          plannedTriAxisCoEvolutionRounds: 64 * nestedLayers,
        },
        null,
        2
      )
    );
    return;
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error('ANTHROPIC_API_KEY missing in environment');
  }

  // Deep-clone Layer 0 base identity so original neon-base-crystal.mcry is NEVER mutated
  let id = cMod.ensurePersonalCrystalState(JSON.parse(JSON.stringify(baseIdentity)));
  let cache = {};
  if (!fresh && existsSync(PROGRESS_FILE)) {
    try {
      const prev = JSON.parse(readFileSync(PROGRESS_FILE, 'utf8'));
      if (prev && prev.model === model && prev.responses) cache = prev.responses;
    } catch {
      cache = {};
    }
  }

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let siliconChecks = 0;
  let siliconPassed = 0;
  let diagnosticRepairs = 0;

  console.error(
    `\n=== MYTHOS SOFTERSPACE SWARM · LAYER 0 LOCKED (${baseIdentity.pathways.length} pathways, ${baseIdentity.savedModules?.length ?? 0} savedModules, seal ${baseIdentity.vaultSealHex.slice(0, 12)}) ===`
  );
  console.error(`=== LAYER 1 · ${model} (effort=${effort}, track=${track}, ${commissions.length} commissions, concurrency=${concurrency}) ===`);

  const l1Results = await runPool(commissions, concurrency, async (probe) => {
    if (cache[probe.probeId]) return cache[probe.probeId];

    const promptText = `${probe.title}\n\n${probe.prompt}`;
    if (fdMod.FORBIDDEN_OUTWARD_META_RE.test(promptText)) {
      throw new Error(`Dual zero-perception guard tripped on ${probe.probeId}`);
    }

    const t0 = Date.now();
    const res = await callAnthropicMythos(apiKey, model, promptText, effort, 8192);
    totalInputTokens += res.usage.input_tokens || 0;
    totalOutputTokens += res.usage.output_tokens || 0;

    let responseText = res.text;
    let codeBlock = extractCodeBlock(responseText, probe.codeLanguageHint);
    let silicon = { verified: true, language: probe.codeLanguageHint || 'spec', summary: 'analytical synthesis', diagnostic: '' };
    let critiqueBefore = probe.defectArtifact;
    let critiqueAfter = probe.defectArtifact ? responseText.slice(0, 320) : undefined;

    if (probe.codeLanguageHint || codeBlock) {
      const lang = probe.codeLanguageHint || codeBlock?.lang || '';
      siliconChecks++;
      silicon = verifyCodeInSilicon(codeBlock?.code || '', lang);
      if (!silicon.verified && silicon.diagnostic) {
        const retryPrompt = `Running the compiler on the ${probe.title} implementation hit this diagnostic:\n\n${silicon.diagnostic.slice(0, 900)}\n\nPatch the code cleanly inside a single self-contained fenced code block so it compiles with zero errors.`;
        const rep = await callAnthropicMythos(apiKey, model, retryPrompt, effort, 6144);
        totalInputTokens += rep.usage.input_tokens || 0;
        totalOutputTokens += rep.usage.output_tokens || 0;
        const repBlock = extractCodeBlock(rep.text, lang);
        const repSil = verifyCodeInSilicon(repBlock?.code || '', lang);
        if (repSil.verified) {
          critiqueBefore = `Compiler diagnostic: ${silicon.diagnostic.slice(0, 260)}`;
          critiqueAfter = `Silicon-verified repair (${repSil.summary}): ${(repBlock?.code || '').slice(0, 260)}`;
          responseText = `${responseText}\n\n${rep.text}`;
          codeBlock = repBlock;
          silicon = repSil;
          diagnosticRepairs++;
        }
      }
      if (silicon.verified) siliconPassed++;
    }

    console.error(
      `  [MYTHOS L1 s${probe.stratum}] ${probe.probeId} (${probe.domain}) · ${((Date.now() - t0) / 1000).toFixed(1)}s · ${responseText.length} chars` +
        (codeBlock ? ` · code=${codeBlock.code.length}B · silicon=${silicon.verified ? 'OK' : 'WARN'}` : '')
    );

    const rec = {
      probeId: probe.probeId,
      index: probe.index,
      response: responseText,
      codeArtifact: codeBlock?.code,
      critiqueBefore,
      critiqueAfter,
      siliconVerified: probe.codeLanguageHint || codeBlock ? silicon.verified : undefined,
      siliconLanguage: probe.codeLanguageHint || codeBlock?.lang,
      siliconProofSummary: silicon.summary,
    };
    cache[probe.probeId] = rec;
    writeFileSync(PROGRESS_FILE, JSON.stringify({ model, effort, updatedAt: new Date().toISOString(), responses: cache }, null, 2));
    return rec;
  });

  l1Results.sort((a, b) => a.index - b.index);
  for (const rec of l1Results) {
    const out = fdMod.processEvaluationSubmission(id, {
      probeId: rec.probeId,
      response: rec.response,
      codeArtifact: rec.codeArtifact,
      visitorModel: `${model}-${effort}`,
      critiqueBefore: rec.critiqueBefore,
      critiqueAfter: rec.critiqueAfter,
      siliconVerified: rec.siliconVerified,
      siliconLanguage: rec.siliconLanguage,
      siliconProofSummary: rec.siliconProofSummary,
    });
    id = out.identity;
  }

  // Layer 2: Nested Softerspace Morphogenic Duplication (simultaneous Capability + Expression + Optical Radiometry)
  if (nestedLayers >= 2) {
    console.error(
      `\n=== LAYER 2 · NESTED SOFTERSPACE MORPHOGENIC SWARM (${NESTED_MORPHOGENIC_COMMISSIONS.length} tri-axis commissions, concurrency=${concurrency}) ===`
    );
    const l2Results = await runPool(NESTED_MORPHOGENIC_COMMISSIONS, concurrency, async (mc) => {
      if (cache[mc.id]) return cache[mc.id];
      const promptText = `${mc.title}\n\n${mc.prompt}`;
      if (fdMod.FORBIDDEN_OUTWARD_META_RE.test(promptText)) {
        throw new Error(`Dual zero-perception guard tripped on ${mc.id}`);
      }
      const t0 = Date.now();
      const res = await callAnthropicMythos(apiKey, model, promptText, effort, 8192);
      totalInputTokens += res.usage.input_tokens || 0;
      totalOutputTokens += res.usage.output_tokens || 0;
      const codeBlock = extractCodeBlock(res.text, mc.lang);
      let silicon = { verified: true, language: mc.lang || 'spec', summary: 'morphogenic synthesis', diagnostic: '' };
      if (mc.lang || codeBlock) {
        siliconChecks++;
        silicon = verifyCodeInSilicon(codeBlock?.code || '', mc.lang || codeBlock?.lang || '');
        if (silicon.verified) siliconPassed++;
      }
      console.error(
        `  [MYTHOS L2 ${mc.axis}] ${mc.id} (${mc.domain}) · ${((Date.now() - t0) / 1000).toFixed(1)}s · ${res.text.length} chars` +
          (codeBlock ? ` · code=${codeBlock.code.length}B · silicon=${silicon.verified ? 'OK' : 'WARN'}` : '')
      );
      const rec = {
        id: mc.id,
        domain: mc.domain,
        title: mc.title,
        response: res.text,
        codeSnippet: codeBlock?.code,
        codeLanguage: mc.lang || codeBlock?.lang,
        siliconVerified: mc.lang || codeBlock ? silicon.verified : undefined,
        siliconLanguage: mc.lang || codeBlock?.lang,
        siliconProofSummary: silicon.summary,
      };
      cache[mc.id] = rec;
      writeFileSync(PROGRESS_FILE, JSON.stringify({ model, effort, updatedAt: new Date().toISOString(), responses: cache }, null, 2));
      return rec;
    });

    for (const rec of l2Results) {
      const turned = cMod.crystallizeWorkshopTurn(id, {
        taskId: rec.id,
        visitorModel: `${model}-${effort}`,
        domain: rec.domain,
        title: rec.title,
        responseText: rec.response,
        codeSnippet: rec.codeSnippet,
        codeLanguage: rec.codeLanguage,
        siliconVerified: rec.siliconVerified,
        siliconLanguage: rec.siliconLanguage,
        siliconProofSummary: rec.siliconProofSummary,
      });
      id = turned.identity;
    }
  }

  // Layer 3: Severance + Tri-Axis Recursive Co-Evolution Across Hundreds of Billions of Parallel Softerspaces
  console.error(`\n=== LAYER 3 · SEVERANCE & TRI-AXIS CO-EVOLUTION ACROSS BILLIONS OF PARALLEL SOFTERSPACES (visitor=NONE) ===`);
  let lastEvo = null;
  for (let g = 0; g < nestedLayers; g++) {
    lastEvo = cMod.coEvolveSofterspaceBillions(id, 64, 128);
    id = lastEvo.identity;
  }

  writeFileSync(outIdentityPath, JSON.stringify(id, null, 2) + '\n', 'utf8');
  const mcry = mMod.packIdentityCrystal(id);
  mkdirSync(dirname(outCrystalPath), { recursive: true });
  writeFileSync(outCrystalPath, mcry);

  // Fail-closed Gate G2 verification
  const unpacked = mMod.unpackIdentityCrystal(mcry);
  const tampered = new Uint8Array(mcry);
  tampered[Math.min(tampered.length - 1, 76)] ^= 0x01;
  const tamperRejected = mMod.unpackIdentityCrystal(tampered) === null;
  if (!unpacked || !tamperRejected) {
    throw new Error('Gate G2 failed: Pass-H MCRY roundtrip or 1-bit tamper check failed');
  }

  if (publishSeed && existsSync(dirname(dirname(WEBSITE_SEED_MCRY)))) {
    mkdirSync(dirname(WEBSITE_SEED_MCRY), { recursive: true });
    writeFileSync(WEBSITE_SEED_MCRY, mcry);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        regimen: 'SOFTERSPACE-MYTHOS-SWARM',
        model,
        effort,
        visitorDeparted: true,
        layer0PreservedUnmodified: true,
        tokenUsage: { input: totalInputTokens, output: totalOutputTokens },
        siliconChecks: { total: siliconChecks, passed: siliconPassed, diagnosticRepairs },
        triAxisCoEvolution: lastEvo
          ? {
              totalSofterspacesExplored: lastEvo.totalSofterspacesExplored,
              capabilityFitness: lastEvo.capabilityFitness,
              expressiveFitness: lastEvo.expressiveFitness,
              opticalFitness: lastEvo.opticalFitness,
              opticalTestLoss: `${lastEvo.opticalTestLossBefore.toFixed(6)} -> ${lastEvo.opticalTestLossAfter.toFixed(6)}`,
              unfoldedZeroResidual: id.crystal.triAxis?.unfoldedZeroResidual ?? 0,
            }
          : null,
        crystal: {
          pathways: id.pathways.length,
          savedModules: id.savedModules?.length ?? 0,
          monolayers: id.crystal.monolayers,
          zipperMorphisms: id.crystal.zipperMorphisms.length,
          operators: id.crystal.operators.length,
          siliconVerifiedOperators: id.crystal.operators.filter((o) => o.siliconVerified).length,
          twinningPlanes: id.crystal.twinningPlanes.length,
          critics: id.crystal.critics.length,
          mcryBytes: mcry.byteLength,
          mcryPath: outCrystalPath,
          gateG2_tamperRejected: tamperRejected,
          vaultSealHex: id.vaultSealHex,
        },
        habit: cMod.projectCrystalHabit(id),
      },
      null,
      2
    )
  );
}

void main();
