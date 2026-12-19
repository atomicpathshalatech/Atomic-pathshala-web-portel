import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { assignChunkTopics } from "@/lib/ai-question-engine/pdf-topic-tagging";

/**
 * Finding F-02 — PDF chunk topic tagging.
 *
 * The retrieval layer can only keep a PDF on the teacher-selected topic if each
 * chunk carries a real detected-topic label. These tests verify that labelling
 * is accurate and that unrelated chunks stay unlabelled (so the generation
 * worker reports insufficient source instead of using the whole file).
 */
const TOPICS = [
  { topic: "Hydrocarbons", subtopics: ["Alkanes", "Alkenes", "Benzene aromatic"], conceptSummary: "saturated and unsaturated hydrocarbons and aromatic compounds" },
  { topic: "Chemical Bonding", subtopics: ["Covalent bond", "Hybridisation"], conceptSummary: "bonding theories and molecular geometry" },
];

describe("F-02 chunk topic tagging", () => {
  it("tags a hydrocarbons chunk with the Hydrocarbons topic", () => {
    const out = assignChunkTopics(
      [{ id: "c1", content: "Alkanes are saturated hydrocarbons. Benzene is an aromatic hydrocarbon with delocalised electrons." }],
      TOPICS
    );
    assert.equal(out[0]!.detectedTopic, "Hydrocarbons");
  });

  it("tags a bonding chunk with the Chemical Bonding topic", () => {
    const out = assignChunkTopics(
      [{ id: "c2", content: "A covalent bond forms by sharing electrons; sp3 hybridisation gives tetrahedral geometry." }],
      TOPICS
    );
    assert.equal(out[0]!.detectedTopic, "Chemical Bonding");
  });

  it("leaves an unrelated chunk unlabelled (null)", () => {
    const out = assignChunkTopics(
      [{ id: "c3", content: "Photosynthesis converts light energy into chemical energy inside the chloroplast thylakoid membranes." }],
      TOPICS
    );
    assert.equal(out[0]!.detectedTopic, null);
  });

  it("returns null when there are no detected topics", () => {
    const out = assignChunkTopics([{ id: "c4", content: "Any content here." }], []);
    assert.equal(out[0]!.detectedTopic, null);
  });

  it("labels each chunk independently", () => {
    const out = assignChunkTopics(
      [
        { id: "a", content: "Alkenes undergo addition reactions; benzene resists addition." },
        { id: "b", content: "Hybridisation and covalent bonding determine molecular shape." },
      ],
      TOPICS
    );
    assert.equal(out.find((o) => o.id === "a")!.detectedTopic, "Hydrocarbons");
    assert.equal(out.find((o) => o.id === "b")!.detectedTopic, "Chemical Bonding");
  });
});
