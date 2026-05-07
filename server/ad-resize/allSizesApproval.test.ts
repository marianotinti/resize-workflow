import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import sharp from 'sharp';

import { XIAOMI_RESIZE_FIXTURE } from '../../src/features/ad-resize/domain/xiaomiResizeFixture';
import { runAllSizesApproval } from './allSizesApproval';

describe('runAllSizesApproval', () => {
  it('returns an approval row for every Xiaomi target format', async () => {
    const sourceImageBase64 = await createPngBase64(
      XIAOMI_RESIZE_FIXTURE.sourceSize.width,
      XIAOMI_RESIZE_FIXTURE.sourceSize.height,
    );
    const report = await runAllSizesApproval({
      fixture: XIAOMI_RESIZE_FIXTURE,
      sourceImageBase64,
      writeArtifacts: false,
    });

    assert.equal(report.fixtureId, XIAOMI_RESIZE_FIXTURE.id);
    assert.equal(report.outputs.length, XIAOMI_RESIZE_FIXTURE.formats.length);
    assert.equal(report.outputs.every((output) => output.finalImage.startsWith('data:image/png;base64,')), true);
    assert.equal(report.outputs.every((output) => output.status === 'passed'), true);
    assert.equal(report.verdict, 'SCAFFOLD RESIZE APROBADO');
  });

  it('writes exact-size PNG artifacts and references them in the approval report', async () => {
    const outputDirectory = await mkdtemp(path.join(tmpdir(), 'resize-approval-'));
    const sourceImageBase64 = await createPngBase64(
      XIAOMI_RESIZE_FIXTURE.sourceSize.width,
      XIAOMI_RESIZE_FIXTURE.sourceSize.height,
    );

    const report = await runAllSizesApproval({
      fixture: XIAOMI_RESIZE_FIXTURE,
      sourceImageBase64,
      outputDirectory,
      writeArtifacts: true,
    });

    assert.equal(report.outputs.length, 15);
    assert.equal(report.verdict, 'SCAFFOLD RESIZE APROBADO');
    const reportJson = JSON.parse(await readFile(path.join(outputDirectory, 'approval-report.json'), 'utf8'));

    for (const output of report.outputs) {
      const format = XIAOMI_RESIZE_FIXTURE.formats.find((candidate) => candidate.id === output.formatId);
      assert.ok(format);
      assert.ok(output.pngPath);
      await stat(output.pngPath);
      assert.equal(path.extname(output.pngPath), '.png');

      const metadata = await sharp(output.pngPath).metadata();
      assert.equal(metadata.format, 'png');
      assert.equal(metadata.width, format.width);
      assert.equal(metadata.height, format.height);
      assert.equal(output.qaSummary.measuredWidth, format.width);
      assert.equal(output.qaSummary.measuredHeight, format.height);
      assert.equal(output.qaSummary.visualStatus, 'passed');
      assert.ok(Array.isArray(output.qaSummary.missingTextFragments));
    }

    assert.equal(reportJson.outputs.every((output: any) => typeof output.pngPath === 'string'), true);
    assert.equal(reportJson.outputs.every((output: any) => output.qaSummary.visualStatus === 'passed'), true);
  });
});

const createPngBase64 = async (width: number, height: number): Promise<string> => {
  const buffer = await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: '#ffffff',
    },
  })
    .png()
    .toBuffer();
  return buffer.toString('base64');
};
