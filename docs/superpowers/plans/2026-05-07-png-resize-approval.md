# PNG Resize Approval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Convert the current deterministic resize scaffold from SVG data URLs in `.txt` files into exact-size PNG artifacts referenced by the approval report, without overstating production visual approval.

**Architecture:** Keep the existing composer orchestration and layout solver intact, then replace the server rendering boundary with a Sharp-based PNG renderer. Keep CV model integration out of this first increment; fallback backgrounds and rectangular assisted crops remain explicit MVP/fallback behavior.

**Tech Stack:** TypeScript, Node test runner, `tsx`, Sharp/libvips.

---

### Task 1: Add PNG Renderer Contract

**Files:**
- Create: `server/ad-resize/pngRenderer.ts`
- Modify: `server/ad-resize/serverRenderer.test.ts`
- Modify: `package.json`

- [ ] **Step 1: Write the failing test**

Add a test that calls `renderLayeredPngOutput()` with a PNG data URL background and asserts:
- returned width and height match the target
- `dataUrl` starts with `data:image/png;base64,`
- `buffer` decodes to PNG metadata with the exact target dimensions

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test server/ad-resize/serverRenderer.test.ts`
Expected: FAIL because `renderLayeredPngOutput` does not exist.

- [ ] **Step 3: Install Sharp**

Run: `npm install sharp`

- [ ] **Step 4: Implement minimal renderer**

Create `server/ad-resize/pngRenderer.ts` with:
- SVG canvas background rendered to PNG by Sharp
- visible image layers sorted by `zIndex`
- source decoding for PNG/JPEG data URLs
- `sharp.composite()` with rounded placement
- output PNG buffer and data URL

- [ ] **Step 5: Run focused test to verify it passes**

Run: `npx tsx --test server/ad-resize/serverRenderer.test.ts`
Expected: PASS.

### Task 2: Wire Composer To PNG Output

**Files:**
- Modify: `src/features/ad-resize/domain/layeredRenderer.ts`
- Modify: `server/ad-resize/composerService.ts`
- Modify: `server/ad-resize/composerServer.ts`
- Modify: `server/ad-resize/composerServer.test.ts`

- [ ] **Step 1: Write the failing test**

Update composer server test to assert a valid request produces:
- `finalImage` as PNG data URL
- `finalImageFormat === "png"`
- no SVG data URL in outputs

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test server/ad-resize/composerServer.test.ts`
Expected: FAIL because composer still uses SVG renderer and lacks format metadata.

- [ ] **Step 3: Extend output type**

Add optional PNG metadata to `LayeredRenderOutput` and composer outputs:
- `buffer?: Buffer`
- `mimeType?: "image/png" | "image/svg+xml"`
- `finalImageFormat?: "png" | "svg"`

- [ ] **Step 4: Switch server composer renderer**

Use `renderLayeredPngOutput` from `composerServer.ts`. Keep deterministic fallback background explicit with fallback request IDs.

- [ ] **Step 5: Run focused test to verify it passes**

Run: `npx tsx --test server/ad-resize/composerServer.test.ts`
Expected: PASS.

### Task 3: Write PNG Artifacts And Safer Verdict

**Files:**
- Modify: `server/ad-resize/allSizesApproval.ts`
- Modify: `server/ad-resize/allSizesApproval.test.ts`
- Modify: `server/ad-resize/runAllSizesApproval.ts`

- [ ] **Step 1: Write the failing test**

Add a test with `writeArtifacts: true` to a temp directory that asserts:
- 15 `.png` files exist
- each PNG metadata matches the fixture format dimensions
- `approval-report.json` references `pngPath` for every output
- report verdict is `SCAFFOLD RESIZE APROBADO`, not `RESIZE APROBADO`

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test server/ad-resize/allSizesApproval.test.ts`
Expected: FAIL because artifacts are `.txt`, paths are absent, and verdict wording is final approval.

- [ ] **Step 3: Implement artifact writer**

Decode PNG data URLs to buffers and write `<formatId>.png`. Add `pngPath`, `width`, `height`, and `qaSummary` to report outputs.

- [ ] **Step 4: Change scaffold wording**

Use `SCAFFOLD RESIZE APROBADO` for deterministic scaffold success until real visual/OCR QA exists. Keep failed verdict as `RESIZE NO APROBADO`.

- [ ] **Step 5: Run focused test to verify it passes**

Run: `npx tsx --test server/ad-resize/allSizesApproval.test.ts`
Expected: PASS.

### Task 4: Verification

**Files:**
- No additional files unless tests expose type or build issues.

- [ ] **Step 1: Run focused renderer/composer/approval tests**

Run: `npx tsx --test server/ad-resize/serverRenderer.test.ts server/ad-resize/composerServer.test.ts server/ad-resize/allSizesApproval.test.ts`
Expected: PASS.

- [ ] **Step 2: Run full test suite**

Run: `npm test`
Expected: all tests pass.

- [ ] **Step 3: Run build**

Run: `npm run build`
Expected: build passes. Existing Vite chunk-size warning is acceptable if unchanged.

- [ ] **Step 4: Run Xiaomi artifact generation**

Run: `npx tsx server/ad-resize/runAllSizesApproval.ts`
Expected: report prints `SCAFFOLD RESIZE APROBADO` and writes `.png` artifacts plus `approval-report.json`.
