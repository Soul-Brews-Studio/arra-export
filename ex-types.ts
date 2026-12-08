// ex-types.ts: the vector document an import hands to a store (the shape of VectorDocument in core's src/vector/adapter.ts).
export interface VectorDocument {
  id: string;
  document: string;
  metadata: Record<string, string | number>;
  embedding?: number[];
}
