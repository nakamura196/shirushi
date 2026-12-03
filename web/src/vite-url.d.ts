// Vite's `?url` import suffix: the module's default export is the URL of the emitted file.
// Used for the MapLibre worker (src/app/[locale]/geo-items/[id]/GeoMap.tsx).
declare module '*?url' {
  const url: string;
  export default url;
}
