import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const WORKER_ONLY_MARKERS = [
  'CV_SEGMENT_PRODUCT_URL',
  'CV_EXTRACT_ASSETS_URL',
  'CV_CLEAN_BACKGROUND_URL',
  'CV_QA_OUTPUT_URL',
  'CV_ANALYZE_IMAGE_URL',
  'cv_worker',
  'provider_request_failed',
];

const TEST_FILE_PATTERN = /\.(test|spec)\.tsx?$/;
const SOURCE_FILE_PATTERN = /\.tsx?$/;

function collectProductionSourceFiles(directory: string): string[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      files.push(...collectProductionSourceFiles(entryPath));
      continue;
    }

    if (
      entry.isFile() &&
      SOURCE_FILE_PATTERN.test(entry.name) &&
      !TEST_FILE_PATTERN.test(entry.name)
    ) {
      files.push(entryPath);
    }
  }

  return files;
}

describe('frontend source boundary', () => {
  it('does not include RunPod CV provider adapter configuration or symbols', () => {
    const testDirectory = path.dirname(fileURLToPath(import.meta.url));
    const repositoryRoot = path.resolve(testDirectory, '../..');
    const sourceDirectory = path.join(repositoryRoot, 'src');
    const sourceFiles = collectProductionSourceFiles(sourceDirectory);

    assert.ok(sourceFiles.length > 0, 'Expected production frontend source files to scan.');

    const violations = sourceFiles.flatMap((filePath) => {
      const contents = readFileSync(filePath, 'utf8');
      return WORKER_ONLY_MARKERS.filter((marker) => contents.includes(marker)).map((marker) => ({
        filePath: path.relative(repositoryRoot, filePath),
        marker,
      }));
    });

    assert.deepEqual(violations, []);
  });
});
