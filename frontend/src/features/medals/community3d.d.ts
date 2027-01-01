import type { CommunityKind } from "./community";
import type { createAstraRenderer } from "./astra";

export function createCommunityRenderer(
  canvas: HTMLCanvasElement,
  kind: CommunityKind | "sunbird",
): ReturnType<typeof createAstraRenderer>;
