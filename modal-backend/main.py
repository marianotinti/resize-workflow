import modal

# 1. Definimos la Aplicación
app = modal.App("dco-segmentation-pipeline")

# 2. Descargamos los modelos al construir la imagen Docker para evitar tiempos de descarga
def download_models():
    import torch
    from ultralytics import SAM
    from transformers import VitMatteForImageMatting, VitMatteImageProcessor
    
    # Descargar modelo de SAM 3.1 (State of the Art - Meta 2026)
    try:
        SAM("sam3_b.pt")
    except:
        # Fallback a SAM 2 si ultralytics usa otro alias
        SAM("sam2_b.pt")
    
    # Descargar modelo de ViTMatte (Estado del Arte en Matting)
    VitMatteImageProcessor.from_pretrained("hustvl/vitmatte-small-composition-1k")
    VitMatteForImageMatting.from_pretrained("hustvl/vitmatte-small-composition-1k")

# 3. Configuramos el entorno virtual (Ubuntu + Python dependencias)
image = (
    modal.Image.debian_slim()
    .apt_install("libgl1-mesa-glx", "libglib2.0-0")
    .pip_install(
        "torch",
        "torchvision",
        "transformers",
        "ultralytics",
        "opencv-python-headless",
        "numpy",
        "pillow",
        "fastapi"
    )
    .run_function(download_models) # Pre-descarga los modelos a la imagen
)

# 4. Definimos la Clase de la Inferencia (Se carga en la VRAM de la GPU una sola vez)
@app.cls(image=image, gpu="T4", scaledown_window=300)
class SegmentationModel:
    @modal.enter()
    def load_models(self):
        """Se ejecuta una sola vez cuando la máquina arranca."""
        from ultralytics import SAM
        from transformers import VitMatteForImageMatting, VitMatteImageProcessor
        import torch

        self.device = "cuda" if torch.cuda.is_available() else "cpu"
        print(f"Iniciando servidores en: {self.device}")
        
        try:
            self.sam = SAM("sam3_b.pt") 
        except:
            self.sam = SAM("sam2_b.pt") 
        self.processor = VitMatteImageProcessor.from_pretrained("hustvl/vitmatte-small-composition-1k")
        self.vitmatte = VitMatteForImageMatting.from_pretrained("hustvl/vitmatte-small-composition-1k").to(self.device)
        self.vitmatte.eval()

    @modal.fastapi_endpoint(method="POST")
    def segment(self, item: dict):
        """
        Espera un JSON: { "image_base64": "...", "bbox": [xmin, ymin, xmax, ymax] }
        Devuelve: { "cutout_base64": "..." }
        """
        import base64
        import io
        import cv2
        import numpy as np
        from PIL import Image
        import torch
        
        try:
            # 1. Decodificar la imagen
            image_data = base64.b64decode(item["image_base64"].split(",")[1] if "," in item["image_base64"] else item["image_base64"])
            img = Image.open(io.BytesIO(image_data)).convert("RGB")
            img_cv2 = np.array(img)
            
            # 2. Correr SAM 2 para obtener máscara binaria inicial
            bbox = item["bbox"]
            results = self.sam(img, bboxes=[bbox], verbose=False)
            
            if not results or not results[0].masks:
                return {"error": "SAM 2 failed to detect object"}
            
            mask = results[0].masks.data[0].cpu().numpy()
            mask_uint8 = (mask * 255).astype(np.uint8)
            
            # Redimensionar por las dudas
            if mask_uint8.shape != img_cv2.shape[:2]:
                mask_uint8 = cv2.resize(mask_uint8, (img_cv2.shape[1], img_cv2.shape[0]), interpolation=cv2.INTER_NEAREST)

            # 3. Crear Trimap matemáticamente (Blanco, Negro, Gris)
            kernel = np.ones((15, 15), np.uint8)
            eroded = cv2.erode(mask_uint8, kernel, iterations=1)
            dilated = cv2.dilate(mask_uint8, kernel, iterations=2)
            
            trimap = np.zeros_like(mask_uint8)
            trimap[dilated == 255] = 128  # Gris: Área desconocida/sombras
            trimap[eroded == 255] = 255   # Blanco: Objeto 100% seguro
            
            trimap_pil = Image.fromarray(trimap).convert("L")
            
            # 4. Correr ViTMatte para la extracción alfa perfecta
            inputs = self.processor(images=img, trimaps=trimap_pil, return_tensors="pt").to(self.device)
            with torch.no_grad():
                outputs = self.vitmatte(**inputs)
            
            alphas = outputs.alphas.squeeze().cpu().numpy()
            alphas_uint8 = (alphas * 255).clip(0, 255).astype(np.uint8)
            
            # 5. Aplicar la transparencia (Alfa) a la imagen original
            rgba = np.zeros((img_cv2.shape[0], img_cv2.shape[1], 4), dtype=np.uint8)
            rgba[:, :, :3] = img_cv2
            rgba[:, :, 3] = alphas_uint8
            
            # 6. Recortar al Bounding Box final para ahorrar peso (Añadimos padding de 10%)
            bw = bbox[2] - bbox[0]
            bh = bbox[3] - bbox[1]
            padX = int(bw * 0.1)
            padY = int(bh * 0.1)
            
            x_start = max(0, int(bbox[0]) - padX)
            y_start = max(0, int(bbox[1]) - padY)
            x_end = min(img_cv2.shape[1], int(bbox[2]) + padX)
            y_end = min(img_cv2.shape[0], int(bbox[3]) + padY)
            
            rgba_cropped = rgba[y_start:y_end, x_start:x_end]
            out_img = Image.fromarray(rgba_cropped)
            
            buffered = io.BytesIO()
            out_img.save(buffered, format="PNG")
            out_b64 = "data:image/png;base64," + base64.b64encode(buffered.getvalue()).decode("utf-8")
            
            return {
                "cutout_base64": out_b64,
                "crop": { "x": x_start, "y": y_start, "w": x_end - x_start, "h": y_end - y_start }
            }
            
        except Exception as e:
            import traceback
            traceback.print_exc()
            return {"error": str(e)}
