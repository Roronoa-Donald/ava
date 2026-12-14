import type { AvaApi } from "../shared/types";

declare global {
  interface Window {
    ava: AvaApi;
  }
}
