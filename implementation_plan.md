# Architectural UI Overhaul: "El Auteur Digital"

The goal is to transition the current SaaS-like interface of `canvas-resize-tool` to the bespoke, high-end "Auteur Digital" design system finalized in the Pencil mockups. This requires structural layout restyling, data regrouping, and adding the new Comparison Modal functionality.

## User Review Required

> [!WARNING]
> This will replace the entire render function of `App.tsx` and introduce grouping logic.
> Previous single-button batch actions will remain, but the layout and interactivity per generated result will significantly change (each card will now have its own dedicated input text box and regenerate button).

## Proposed Changes

---

### Global Styling (Tailwind / CSS)

#### [MODIFY] src/index.css
- Override Tailwind base styles with the strict "Mentor Black" palette (`#000000`, `#0a0a0a`, `#141414`).
- Inject `@import url` for `Manrope` and `Inter` Google Fonts.
- Update custom `.glass-*` classes to match exactly the `#1f1f1fcc` overlay logic from the design system.

---

### React Application Restructuring

#### [MODIFY] src/App.tsx
**1. State Management Updates:**
- Add `selectedCompareResult: GenerationResult | null` to handle the Fullscreen Modal overlay state.
- Change `showSafeZones` tracking so it can be toggled per generated variant ID (e.g. `Record<string, boolean>`).
- Add `{ prompt: string }` binding per `result.id` so each generated variant can take its own isolated prompt adjustment.

**2. Layout Changes (Left Column):**
- Redesign the target format selection integrating the precise aspect ratio previews built in the `.pen` files (e.g., 9:16 vertical boxes, 1:1 squares).
- Relocate and enlarge the primary "Generar Adaptaciones (N)" button underneath the Formats list applying the `Dreamy Purple` style.

**3. Data Grouping (Right Column):**
- Group the `results` array by `res.originalName`.
- Build an elegant collapsible UI (Header with Chevron + Thumb) grouping the inner `.map()` of generated format cards per Original Asset.

**4. The Variant Cards:**
- Implement the "In-Picture" tooling bar floating inside each generated image box.
- Include the `Eye` (`div` toggle for safezone per card), `Maximize-2` (opens Comparison Modal for that card), and `Download` actions.
- Add the `<input>` text box beneath the card and the solid `Regenerar con IA` CTA button matching the mockup structure.

**5. Fullscreen Compare Modal (New Feature):**
- Implement an absolute overlay `<div className="fixed inset-0 z-50 bg-black">` for the Compare Mode.
- Render the `Fuente` (Original Asset) and the `Resultado de IA` side by side with expansive margins `gap: 64px`.
- Anchor the "Ajuste Rápido" Glassmorphic inspector box internally aligned to the bottom of the AI generation viewer overlapping the image.

## Open Questions

> [!IMPORTANT]
> The design mockup shows individual "Regenerar con IA" buttons beneath each generated image. Would you like this action to trigger the `geminiService` strictly for the *selected variant* passing the prompt text currently typed in its box? (I will mock the skeleton for this functionality).

## Verification Plan

### Manual Verification
1. Run `npm run dev`.
2. Upload test assets and trigger a Batch Generation.
3. Validate typography (`Manrope` headers) and strict `bg-black` and `bg-[#0a0a0a]` nesting grouping boundaries with NO solid layout borders (Ghost lines only).
4. Click `maximize-2` tool icon to verify the comparison modal functionally mounts matching the architectural layout.
5. Validate safe zones correct coordinate overlays exactly conforming to the bounds of the image dynamically.
