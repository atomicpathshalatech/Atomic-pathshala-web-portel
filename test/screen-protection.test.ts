import assert from "node:assert/strict";
import {
  DEFAULT_SCREEN_PROTECTION_POLICY,
  SCREEN_PROTECTION_SECTIONS,
  getProtectionSectionsForPath,
  isPathProtected,
  type ScreenProtectionPolicy,
  type ScreenProtectionSectionKey,
} from "../src/lib/security/screen-protection";
import { securityConfigUpdateSchema } from "../src/lib/validation/security";
import { extractScreenProtectionPolicy } from "../src/lib/security/screen-protection-server";

function makePolicy(overrides: Partial<ScreenProtectionPolicy>): ScreenProtectionPolicy {
  return { ...DEFAULT_SCREEN_PROTECTION_POLICY, ...overrides };
}

// 1. Default policy disables protection everywhere (preserves existing behavior)
{
  const routes = [
    "/dashboard",
    "/live-class/sched-1",
    "/recorded-lectures/lec-1",
    "/watch/lec-1",
    "/study-material",
    "/tests/t1/attempt",
    "/practice/pyq",
    "/practice",
    "/doubts/d1",
    "/guru",
    "/dpp/d1/attempt",
    "/courses/batch-1/subjects/s1",
  ];
  for (const r of routes) {
    assert.equal(isPathProtected(r, DEFAULT_SCREEN_PROTECTION_POLICY), false, `Expected ${r} unprotected by default`);
  }
}

// 2. Each section independently protects ONLY its routes and does not leak globally
const sectionSampleRoutes: Record<ScreenProtectionSectionKey, string[]> = {
  liveClasses: ["/live-class", "/live-class/sched-1", "/live", "/classroom/c1", "/class/c1", "/schedule/sched-1"],
  recordedClasses: ["/recorded-lectures/lec-1", "/courses/b1/subjects/s1/chapters/c1/lectures/lec-1"],
  videoPlayback: ["/watch", "/watch/lec-1"],
  pdfNotesViewer: ["/study-material", "/downloads"],
  testPortal: ["/tests", "/tests/t1/attempt", "/tests/t1/result"],
  pyqSection: ["/practice/pyq", "/pyq", "/pyq/neet"],
  questionPracticeZone: [
    "/practice",
    "/practice/board-exam",
    "/practice/exercises/ex-1",
    "/practice/ncert",
    "/practice/ncert/doc-1",
    "/practice-board",
    "/mistakes",
  ],
  doubtSection: ["/doubts", "/doubts/d1", "/guru", "/guru/coach"],
  dppSection: ["/dpp", "/dpp/d1/attempt"],
  courseContent: ["/courses/batch-1", "/courses/batch-1/subjects/s1/chapters/ch-1"],
};

const alwaysUnprotectedRoutes = ["/dashboard", "/store", "/profile", "/team/security", "/login", "/courses"];

for (const section of SCREEN_PROTECTION_SECTIONS) {
  const policy = makePolicy({ [section.key]: true });

  // Target routes must be protected
  for (const route of sectionSampleRoutes[section.key]) {
    assert.equal(
      isPathProtected(route, policy),
      true,
      `Expected ${route} to be protected when only ${section.key} is enabled`
    );
  }

  // Unrelated routes must remain unprotected
  for (const route of alwaysUnprotectedRoutes) {
    assert.equal(
      isPathProtected(route, policy),
      false,
      `Expected ${route} to remain unprotected when ${section.key} is enabled`
    );
  }

  // Other sections' routes must remain unprotected
  for (const other of SCREEN_PROTECTION_SECTIONS) {
    if (other.key === section.key) continue;
    for (const otherRoute of sectionSampleRoutes[other.key]) {
      assert.equal(
        isPathProtected(otherRoute, policy),
        false,
        `Expected ${otherRoute} (${other.key}) to remain unprotected when only ${section.key} is enabled`
      );
    }
  }
}

// 3. Query strings and hashes do not alter section matching
{
  const policy = makePolicy({ testPortal: true });
  assert.equal(isPathProtected("/tests/t1/attempt?q=5#top", policy), true);
  assert.equal(isPathProtected("/dashboard?from=/tests", policy), false);
  assert.deepEqual(getProtectionSectionsForPath("/practice/pyq?exam=neet"), ["pyqSection"]);
}

// 4. Validation schema accepts valid updates and rejects unknown fields
{
  const valid = securityConfigUpdateSchema.parse({
    screenProtection: { liveClasses: true, testPortal: false },
  });
  assert.equal(valid.screenProtection?.liveClasses, true);
  assert.equal(valid.screenProtection?.testPortal, false);

  assert.throws(() => securityConfigUpdateSchema.parse({}));
  assert.throws(() =>
    securityConfigUpdateSchema.parse({
      screenProtection: { unknownSection: true },
    })
  );
}

// 5. extractScreenProtectionPolicy maps DB fields accurately
{
  const extracted = extractScreenProtectionPolicy({
    protectLiveClasses: true,
    protectRecordedClasses: false,
    protectVideoPlayback: true,
    protectPdfNotesViewer: false,
    protectTestPortal: true,
    protectPyqSection: false,
    protectQuestionPracticeZone: true,
    protectDoubtSection: false,
    protectDppSection: true,
    protectCourseContent: false,
  });
  assert.deepEqual(extracted, {
    liveClasses: true,
    recordedClasses: false,
    videoPlayback: true,
    pdfNotesViewer: false,
    testPortal: true,
    pyqSection: false,
    questionPracticeZone: true,
    doubtSection: false,
    dppSection: true,
    courseContent: false,
  });
}

console.log("All screen-protection unit tests passed!");
