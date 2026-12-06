import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  isSourceReferenceUrl,
  resolveStudentQuestionImageUrl,
  sanitizeQuestionForStudent,
} from "../src/lib/questions/student-image-guard";

test("isSourceReferenceUrl blocks full-card & reference URLs while allowing cropped statement/option PNGs", () => {
  assert.equal(
    isSourceReferenceUrl("https://cdn.example.com/questions/minor-test-5/chem-q51.png"),
    true
  );
  assert.equal(
    isSourceReferenceUrl("https://cdn.example.com/questions/q_123.png"),
    true
  );
  assert.equal(
    isSourceReferenceUrl(
      "https://cdn.example.com/custom.png",
      "https://cdn.example.com/custom.png"
    ),
    true
  );
  assert.equal(
    isSourceReferenceUrl(
      "https://cdn.example.com/asset.png",
      null,
      [{ type: "REFERENCE", publicUrl: "https://cdn.example.com/asset.png" }]
    ),
    true
  );

  // Cropped statement and option images must be allowed
  assert.equal(
    isSourceReferenceUrl("https://cdn.example.com/questions/minor-test-5/chem-q51-stmt.png"),
    false
  );
  assert.equal(
    isSourceReferenceUrl("https://cdn.example.com/questions/minor-test-5/chem-q55-opt-A.png"),
    false
  );
});

test("sanitizeQuestionForStudent strips referenceImageUrl and REFERENCE assets", () => {
  const sanitized = sanitizeQuestionForStudent({
    id: "q1",
    statement: "Arrange these compounds:\n![Diagram](https://cdn.example.com/questions/minor-test-5/chem-q51-stmt.png)",
    imageUrl: "https://cdn.example.com/questions/minor-test-5/chem-q51.png",
    referenceImageUrl: "https://cdn.example.com/questions/minor-test-5/chem-q51.png",
    assets: [
      { type: "REFERENCE", publicUrl: "https://cdn.example.com/questions/minor-test-5/chem-q51.png" },
      { type: "FIGURE", publicUrl: "https://cdn.example.com/questions/minor-test-5/chem-q51-stmt.png" },
    ],
  });

  assert.equal("referenceImageUrl" in sanitized, false);
  // Since statement already embeds ![Diagram](...), imageUrl is null to prevent duplicate/ref leakage
  assert.equal(sanitized.imageUrl, null);
  assert.equal(sanitized.assets.length, 1);
  assert.equal(sanitized.assets[0].type, "FIGURE");
});

test("resolveStudentQuestionImageUrl returns genuine figure when statement has no inline image", () => {
  const url = resolveStudentQuestionImageUrl({
    statement: "Identify the compound.",
    imageUrl: "https://cdn.example.com/questions/minor-test-5/chem-q51-stmt.png",
    referenceImageUrl: "https://cdn.example.com/questions/minor-test-5/chem-q51.png",
  });
  assert.equal(url, "https://cdn.example.com/questions/minor-test-5/chem-q51-stmt.png");
});

test("UnifiedQuestionEditor labels reference image as Admin Only and never copies referenceImageUrl into imageUrl", () => {
  const editorSrc = fs.readFileSync(
    path.join(process.cwd(), "src/components/questions/UnifiedQuestionEditor.tsx"),
    "utf8"
  );
  assert.match(editorSrc, /ADMIN SOURCE REFERENCE — NOT STUDENT VISIBLE/);
  assert.doesNotMatch(editorSrc, /imageUrl:\s*diagramUrl\s*\|\|\s*referenceImageUrl/);
});
