# Plan de Ejecución: "Auteur Digital" UI

- `[x]` Actualizar global styling (`index.css`)
  - `[x]` Implementar colores estandarizados (`#000000`, `#0a0a0a`, `#141414`)
  - `[x]` Configurar Google Fonts (`Manrope`, `Inter`)
  - `[x]` Limpiar estilos antiguos

- `[x]` Refactorizar lógica de estado (`App.tsx`)
  - `[x]` Añadir estados para Inputs individuales (por asset + formato)
  - `[x]` Convertir array plano a estructura agrupada `Record<string, GenerationResult[]>`
  - `[x]` Añadir estado para `compareModalContext` (Asset original y resultado)

- `[x]` Implementar el Layout del Panel Izquierdo
  - `[x]` Construir caja de 'Source Images'
  - `[x]` Construir grilla de 'Formatos Objetivo' con previews CSS
  - `[x]` Construir botón principal de 'Generar Adaptaciones' 

- `[x]` Implementar el Layout del Panel Derecho (Grouping)
  - `[x]` Crear tarjeta agrupada (Thumbnail original + Título)
  - `[x]` Función de Toggle Collapse (Chevron)
  - `[x]` Renderizar la cuadrícula de adaptaciones en su interior

- `[x]` Implementar la Estructura de Tarjetas Individuales (Variant Card)
  - `[x]` Visor de Imagen base con fondo `#141414`
  - `[x]` Overlay para visualización de métricas/safezones exactas de Google/TikTok
  - `[x]` Tooling nav flotante interno (Safezone, Compare, Download)
  - `[x]` Módulo de Regeneración individual (`<input>` + Botón '✨ Regenerar')
  - `[x]` Lógica individual para el re-fetch

- `[x]` Crear Componente Modal a Pantalla Completa
  - `[x]` Overlay Absoluto en el top level
  - `[x]` Vista paralela Asset Original | Asset de IA
  - `[x]` "Inspector de Vidrio" integrado como widget flotante en la AI Output
