/**
 * Shapes of the M1 Firestore dump (scripts/anno-migrate/m1-snapshot.cjs) and decoding of its
 * tagged values. Pure: parsing JSONL text, no file access.
 *
 * One JSONL line per document: {"id","path","createTime","updateTime","data"}. Firestore types are
 * tagged: {"__type":"timestamp","value":ISO,...}, {"__type":"geopoint"}, {"__type":"ref"}, {"__type":"bytes"}.
 */

export interface DumpDoc<T = Record<string, unknown>> {
  id: string;
  path: string;
  createTime: string | null;
  updateTime: string | null;
  data: T;
}

export interface AuthUser {
  uid: string;
  email: string | null;
  emailVerified?: boolean;
  providers: string[];
  created?: string;
  lastSignIn?: string;
  disabled?: boolean;
}

/** anno's stored W3C annotation (annotationPages items[] and old `annotations` docs). */
export interface AnnoItem {
  id?: string;
  type?: string;
  motivation?: string;
  body?: unknown;
  target?: unknown;
  metadata?: unknown;
  tags?: unknown;
  userName?: string | null;
  created?: unknown;
  modified?: unknown;
  /** Only on old `annotations` docs (the shard carries these for annotationPages). */
  userId?: string;
  manifestId?: string;
  canvasId?: string;
}

export interface AnnoPage {
  userId: string;
  manifestId: string;
  canvasId: string;
  base?: string;
  shard?: number;
  items?: AnnoItem[];
  created?: unknown;
  modified?: unknown;
}

export interface AnnoApiKey {
  userId: string;
  name?: string;
  keyHash: string;
  createdAt?: unknown;
  expiresAt?: unknown;
  lastUsed?: unknown;
}

export interface AnnoVocabularyDoc {
  vocabularies?: { id?: string; name?: string; properties?: unknown }[];
  /** Legacy form, read as one vocabulary. */
  fields?: unknown;
}

export interface Dump {
  annotationPages: DumpDoc<AnnoPage>[];
  /** Frozen pre-shard collection. May be empty when it was not dumped. */
  annotations: DumpDoc<AnnoItem>[];
  apiKeys: DumpDoc<AnnoApiKey>[];
  vocabularies: DumpDoc<AnnoVocabularyDoc>[];
  authUsers: AuthUser[];
}

export function parseJsonl<T>(text: string): T[] {
  const out: T[] = [];
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (s) out.push(JSON.parse(s) as T);
  }
  return out;
}

/** A tagged timestamp, a Date-like ISO string, or {seconds} → ISO string. Anything else → null. */
export function toIso(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (o.__type === 'timestamp' && typeof o.value === 'string') return toIso(o.value);
    if (typeof o.seconds === 'number') return new Date(o.seconds * 1000 + Math.floor(Number(o.nanos ?? o.nanoseconds ?? 0) / 1e6)).toISOString();
    if (typeof o._seconds === 'number') return new Date(o._seconds * 1000).toISOString();
  }
  return null;
}
