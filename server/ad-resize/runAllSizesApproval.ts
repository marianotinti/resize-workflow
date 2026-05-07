import { readFile } from 'node:fs/promises';

import { XIAOMI_RESIZE_FIXTURE } from '../../src/features/ad-resize/domain/xiaomiResizeFixture';
import { runAllSizesApproval } from './allSizesApproval';

const main = async (): Promise<void> => {
  const sourceImage = await readFile(XIAOMI_RESIZE_FIXTURE.sourceImagePath);
  const report = await runAllSizesApproval({
    fixture: XIAOMI_RESIZE_FIXTURE,
    sourceImageBase64: sourceImage.toString('base64'),
    outputDirectory: 'artifacts/resize-approval/xiaomi-redmi-note-15-pro',
    writeArtifacts: true,
  });

  console.log(report.verdict);
  for (const output of report.outputs) {
    const details = [...output.reasons, ...output.reviewReasons].join(', ') || 'ok';
    console.log(`${output.formatId}: ${output.status} (${details})`);
  }

  if (report.verdict !== 'SCAFFOLD RESIZE APROBADO') {
    process.exitCode = 1;
  }
};

await main();
