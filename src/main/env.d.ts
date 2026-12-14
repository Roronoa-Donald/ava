declare module "*?raw" {
  const text: string;
  export default text;
}

declare module "*?asset" {
  const path: string;
  export default path;
}

interface ImportMetaEnv {
  /** "1" in a private .env.local: refuse to touch files when data/profile.json is missing. */
  readonly MAIN_VITE_AVA_PROFILE_REQUIRED?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
