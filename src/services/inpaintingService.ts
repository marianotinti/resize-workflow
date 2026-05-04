const FAL_BRIA_ERASER = '/api/fal/fal-ai/bria/eraser';

interface BriaEraserResponse {
  image?: { url: string; width?: number; height?: number; content_type?: string };
}

async function fetchAsDataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download inpainted image (${res.status})`);
  const blob = await res.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error || new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Fill the white regions of `maskDataUrl` in `imageDataUrl` using Bria Eraser.
 * Mask convention: white = inpaint, black = preserve.
 * Returns the result as a data URL so we can composite locally.
 */
export async function inpaintHoles(params: {
  imageDataUrl: string;
  maskDataUrl: string;
}): Promise<string> {
  const { imageDataUrl, maskDataUrl } = params;

  const body = {
    image_url: imageDataUrl,
    mask_url: maskDataUrl,
    mask_type: 'manual', // user-derived from the layer editor
    sync_mode: false,
  };

  const res = await fetch(FAL_BRIA_ERASER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Bria Eraser failed (${res.status}): ${text.slice(0, 300)}`);
  }

  const data: BriaEraserResponse = await res.json();
  const url = data?.image?.url;
  if (!url) throw new Error('Bria Eraser returned no image URL');
  return fetchAsDataUrl(url);
}
