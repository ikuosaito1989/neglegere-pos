// Same OpenNext/Turbopack compatibility shim as voice-clone. The Webpack
// plugin compiles WASM at module load, which is not permitted in Workers.
// It is not executed by our Turbopack build. See upstream issue #22794.
export function getTracingHooksDirectory(): string | undefined { return undefined; }
export function getOrchestrionLoaderPath(): string | undefined { return undefined; }
export function getSentryInstrumentations(): unknown[] { return []; }
export function sentryOrchestrionWebpackPlugin(): undefined { return undefined; }
