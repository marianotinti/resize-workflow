import { CANVAS_RESIZE_FORMATS, type CanvasResizeFormat } from './adFormats';
import type { UserBoundingBox } from '../../../types/layers';

export interface ResizeApprovalFixture {
  id: string;
  originalName: string;
  sourceImagePath: string;
  sourceMimeType: string;
  sourceSize: { width: number; height: number };
  assistedBoxes: UserBoundingBox[];
  expectedTextFragments: string[];
  formats: CanvasResizeFormat[];
}

export const XIAOMI_RESIZE_FIXTURE: ResizeApprovalFixture = {
  id: 'xiaomi-redmi-note-15-pro-exito',
  originalName: 'xiaomi-redmi-note-15-pro-exito.png',
  sourceImagePath:
    '/Users/marianotinti/.cursor/projects/Users-marianotinti-Desktop-EXITO-Testeos-Test-CBA-con-Pauli/assets/266c92e0-fb1a-4f42-8eaf-125eec67ecd4___a58e348a7693a55a121b470206fa0655_-_Google_1_1-4db4ae39-7804-4974-b618-4a96673512f6.png',
  sourceMimeType: 'image/png',
  sourceSize: { width: 1024, height: 1024 },
  assistedBoxes: [
    { id: 'xiaomi_product', label: 'Producto principal Xiaomi', bbox: [192, 456, 788, 858], mode: 'shaped' },
    { id: 'exito_logo', label: 'Logo marca exito', bbox: [727, 392, 818, 481], mode: 'shaped' },
    { id: 'main_headline', label: 'Texto headline Xiaomi Redmi Note 15 Pro 5G', bbox: [151, 52, 870, 276], mode: 'text' },
    { id: 'price_claim', label: 'Texto precio $1 149 900', bbox: [262, 290, 808, 397], mode: 'text' },
    { id: 'shipping_cta', label: 'Texto CTA Envio gratis', bbox: [620, 521, 1005, 606], mode: 'text' },
    { id: 'bottom_claim', label: 'Texto claim Este juega fijo', bbox: [277, 846, 752, 939], mode: 'text' },
    { id: 'legal_copy', label: 'Texto legal', bbox: [8, 973, 1016, 1024], mode: 'text' },
  ],
  expectedTextFragments: ['Xiaomi Redmi Note', '15 Pro 5G', "$1'149.900", 'Envio gratis', 'Este juega fijo'],
  formats: CANVAS_RESIZE_FORMATS,
};
