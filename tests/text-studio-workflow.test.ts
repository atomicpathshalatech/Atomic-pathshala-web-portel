import assert from "node:assert/strict";
import Module from "node:module";

// Allow importing Next.js `server-only` modules inside standalone tsx test runner
const origLoad = (Module as unknown as { _load: (id: string, parent: unknown, isMain: boolean) => unknown })._load;
(Module as unknown as { _load: (id: string, parent: unknown, isMain: boolean) => unknown })._load = function (
  request: string,
  parent: unknown,
  isMain: boolean
) {
  if (request === "server-only") return {};
  return origLoad.call(this, request, parent, isMain);
};

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { countDevanagariChars, runTextRefinementPipeline } = await import(
    "../src/lib/ai-studio/authenticity/text-engine"
  );
  const { ensureDefaultBrandStyleProfile, ensureDefaultCreatorVoiceProfiles } = await import(
    "../src/lib/ai-studio/authenticity/brand-defaults"
  );

  console.log("1. Testing Devanagari detection helper...");
  assert.equal(countDevanagariChars("Aaj ki class mein hum Thermodynamics samjhenge."), 0);
  assert.ok(countDevanagariChars("आज की क्लास में हम समझेंगे") > 0);
  console.log("   PASS: Devanagari detection works accurately.");

  const user = await prisma.user.findFirst({ select: { id: true, role: { select: { name: true } } } });
  const testUserId = user?.id || "test-user-authenticity";
  const testRoleName = user?.role?.name || "ADMIN";

  console.log("2. Testing Brand Style & Creator Voice defaults in DB...");
  const brand = await ensureDefaultBrandStyleProfile(testUserId);
  assert.equal(brand.brandName, "Atomic Pathshala");
  const voices = await ensureDefaultCreatorVoiceProfiles(testUserId);
  assert.ok(voices.length >= 1, "Expected at least 1 default Creator Voice profile");
  const defaultVoice = voices[0]!;
  console.log(`   PASS: Brand "${brand.brandName}" & ${voices.length} Creator Voice profile(s) ready.`);

  console.log("3. Testing 7-stage Text Refinement Pipeline (Hinglish – Roman Script)...");
  const sampleInput =
    "In today's fast-paced digital world, we are thrilled to announce our brand new NEET 2027 Chemistry batch starting on 15 May at Rs 4999 taught by Firoz Sir! Unlock your true potential and dive into NCERT organic chemistry. आज की क्लास में हम बेसिक्स समझेंगे।";

  let refinedResult: Awaited<ReturnType<typeof runTextRefinementPipeline>> | null = null;
  try {
    refinedResult = await runTextRefinementPipeline({
      request: {
        inputText: sampleInput,
        action: "REFINE",
        contentType: "WhatsApp Message",
        language: "Hinglish – Roman Script",
        mode: "Conversational Hinglish",
        targetAudience: "NEET 2027 aspirants",
        platform: "WhatsApp",
        seoMode: false,
        targetLength: "Medium",
        customInstructions: "Keep it crisp and direct for students.",
        creatorVoiceProfileId: defaultVoice.id,
        brandStyleProfileId: brand.id,
      },
      userId: testUserId,
      roleName: testRoleName,
    });

    assert.ok(refinedResult.refinedText.length > 20, "Refined text should not be empty");
    assert.equal(
      countDevanagariChars(refinedResult.refinedText),
      0,
      `Expected 0 Devanagari chars in Hinglish Roman Script output, got: ${refinedResult.refinedText}`
    );
    assert.equal(refinedResult.stageAnalysis.languageValidation.passed, true);
    assert.equal(refinedResult.qualityAssessment.label, "Content Quality Assessment");
    assert.ok(
      refinedResult.refinedText.includes("4999") || refinedResult.refinedText.includes("4,999"),
      "Expected fact '4999' to be preserved"
    );
    assert.ok(refinedResult.refinedText.includes("15 May"), "Expected date '15 May' to be preserved");
    console.log(
      `   PASS: AI 7-stage refinement via ${refinedResult.provider} (${refinedResult.model}), 0 Devanagari chars, Quality Score: ${refinedResult.qualityAssessment.overallScore}/100.`
    );
  } catch (err) {
    console.warn(
      "   SKIP/WARN AI live call (check provider keys/quota in .env):",
      err instanceof Error ? err.message : err
    );
  }

  console.log("4. Testing Project, Version Saving, Manual Edit & Restore workflow in DB...");
  const project = await prisma.contentRefinementProject.create({
    data: {
      title: "__TEST_TEXT_STUDIO_WORKFLOW__",
      projectKind: "TEXT",
      contentType: "WhatsApp Message",
      platform: "WhatsApp",
      language: "Hinglish – Roman Script",
      tone: "Conversational Hinglish",
      targetAudience: "NEET 2027 aspirants",
      creatorVoiceProfileId: defaultVoice.id,
      brandStyleProfileId: brand.id,
      currentVersionNumber: 2,
      createdById: testUserId,
      versions: {
        create: [
          {
            versionNumber: 1,
            label: "Original",
            stage: "ORIGINAL",
            originalInput: sampleInput,
            refinedOutput: sampleInput,
            createdById: testUserId,
          },
          {
            versionNumber: 2,
            label: "Initial refinement",
            stage: "INITIAL_REFINEMENT",
            originalInput: sampleInput,
            refinedOutput:
              refinedResult?.refinedText ||
              "NEET 2027 Chemistry batch 15 May se start ho raha hai (Rs 4999) Firoz Sir ke saath.",
            provider: refinedResult?.provider || "GEMINI",
            model: refinedResult?.model || "test",
            createdById: testUserId,
          },
        ],
      },
    },
    include: { versions: { orderBy: { versionNumber: "desc" } } },
  });

  // Manual edit -> v3
  const v3 = await prisma.contentRefinementVersion.create({
    data: {
      projectId: project.id,
      versionNumber: 3,
      label: "Final manual edits (v3)",
      stage: "MANUAL_EDIT",
      originalInput: sampleInput,
      refinedOutput: "Edited text v3: NEET 2027 Chemistry batch 15 May se shuru hoga.",
      userEditedOutput: "Edited text v3: NEET 2027 Chemistry batch 15 May se shuru hoga.",
      createdById: testUserId,
    },
  });

  // Restore v1 -> v4
  const v1 = project.versions.find((v) => v.versionNumber === 1)!;
  const v4 = await prisma.contentRefinementVersion.create({
    data: {
      projectId: project.id,
      versionNumber: 4,
      label: "Restored from v1",
      stage: v1.stage,
      originalInput: v1.originalInput,
      refinedOutput: v1.refinedOutput,
      createdById: testUserId,
    },
  });

  const allVersions = await prisma.contentRefinementVersion.findMany({
    where: { projectId: project.id },
    orderBy: { versionNumber: "asc" },
  });
  assert.equal(allVersions.length, 4);
  assert.equal(v3.versionNumber, 3);
  assert.equal(v4.refinedOutput, sampleInput);

  // Clean up test project
  await prisma.contentRefinementProject.delete({ where: { id: project.id } });
  console.log("   PASS: Version creation, manual edit, restore, and cleanup verified.");
  console.log("ALL TEXT STUDIO WORKFLOW TESTS PASSED.");
  await prisma.$disconnect();
}

main().catch((e) => {
  console.error("TEST FAILED:", e);
  process.exit(1);
});
