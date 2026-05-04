import os
import glob
from PIL import Image

def analyze_image(path):
    img = Image.open(path).convert('RGB')
    w, h = img.size
    pixels = img.load()
    
    # Find the bounding box of the central "bright" area (assumed to be the safe zone)
    # due to JPG compression, we use a threshold
    row_bright_counts = []
    for y in range(h):
        count = sum(1 for x in range(w) if sum(pixels[x,y]) > 600) # Brightness threshold (200 * 3)
        row_bright_counts.append(count)
        
    col_bright_counts = []
    for x in range(w):
        count = sum(1 for y in range(h) if sum(pixels[x,y]) > 600)
        col_bright_counts.append(count)
        
    # Find top/bottom
    top = -1
    bottom = -1
    for y in range(h):
        if row_bright_counts[y] > w * 0.2: # At least 20% of row is bright
            if top == -1: top = y
            bottom = y
            
    # Find left/right
    left = -1
    right = -1
    for x in range(w):
        if col_bright_counts[x] > h * 0.2: # At least 20% of col is bright
            if left == -1: left = x
            right = x

    # Calculate percentages
    top_pct = round((top / h) * 100) if top != -1 else 0
    bottom_pct = round((bottom / h) * 100) if bottom != -1 else 100
    left_pct = round((left / w) * 100) if left != -1 else 0
    right_pct = round((right / w) * 100) if right != -1 else 100
    
    return f"SafeZone: top={top_pct}%, bottom={bottom_pct}%, left={left_pct}%, right={right_pct}% (px: T:{top} B:{bottom} L:{left} R:{right})"

if __name__ == "__main__":
    files = glob.glob("public/safezones/*.jpg")
    for f in files:
        if "Nueva" not in os.path.basename(f) and "visual" not in os.path.basename(f).lower():
            print(f"--- {os.path.basename(f)} ---")
            print(analyze_image(f))
