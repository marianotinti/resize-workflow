import type { GenerationPlan } from './generationPlan';

const loadImage = (src: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Failed to load generated master image.'));
    image.src = src;
  });

const asDataUrl = (base64OrDataUrl: string): string =>
  base64OrDataUrl.startsWith('data:image/')
    ? base64OrDataUrl
    : `data:image/png;base64,${base64OrDataUrl}`;

export const renderFinalOutputFromMaster = async (
  masterBase64OrDataUrl: string,
  plan: GenerationPlan,
): Promise<string> => {
  const image = await loadImage(asDataUrl(masterBase64OrDataUrl));
  const canvas = document.createElement('canvas');
  canvas.width = plan.finalSize.width;
  canvas.height = plan.finalSize.height;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('Canvas 2D context is unavailable.');
  }

  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';

  const sourceArea = getSourceArea(image.width, image.height, plan);
  context.drawImage(
    image,
    sourceArea.x,
    sourceArea.y,
    sourceArea.width,
    sourceArea.height,
    0,
    0,
    plan.finalSize.width,
    plan.finalSize.height,
  );

  return canvas.toDataURL('image/png', 1);
};

const getSourceArea = (
  sourceWidth: number,
  sourceHeight: number,
  plan: GenerationPlan,
): { x: number; y: number; width: number; height: number } => {
  if (plan.strategy === 'middleStrip' && plan.activeArea) {
    const areaX = Math.round((plan.activeArea.left / 100) * sourceWidth);
    const areaY = Math.round((plan.activeArea.top / 100) * sourceHeight);
    const areaWidth = Math.round(((plan.activeArea.right - plan.activeArea.left) / 100) * sourceWidth);
    const areaHeight = Math.round(((plan.activeArea.bottom - plan.activeArea.top) / 100) * sourceHeight);
    const targetRatio = plan.finalSize.width / plan.finalSize.height;
    const areaRatio = areaWidth / areaHeight;

    if (areaRatio > targetRatio) {
      const width = Math.round(areaHeight * targetRatio);
      return {
        x: areaX + Math.round((areaWidth - width) / 2),
        y: areaY,
        width,
        height: areaHeight,
      };
    }

    const height = Math.round(areaWidth / targetRatio);
    return {
      x: areaX,
      y: areaY + Math.round((areaHeight - height) / 2),
      width: areaWidth,
      height,
    };
  }

  const sourceRatio = sourceWidth / sourceHeight;
  const targetRatio = plan.finalSize.width / plan.finalSize.height;

  if (sourceRatio > targetRatio) {
    const width = Math.round(sourceHeight * targetRatio);
    return { x: Math.round((sourceWidth - width) / 2), y: 0, width, height: sourceHeight };
  }

  const height = Math.round(sourceWidth / targetRatio);
  return { x: 0, y: Math.round((sourceHeight - height) / 2), width: sourceWidth, height };
};
