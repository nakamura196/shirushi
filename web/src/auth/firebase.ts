/**
 * メールのログインリンク。Firebase Authentication の「メールリンク」を、
 * **ブラウザの SDK を使わずサーバーから REST で呼ぶ**。
 *
 * DLM (~/git/dlm/app/src/lib/auth.ts) と同じ Firebase の機能で、届くメールも同じ。
 * SDK を使わない理由:
 *   - ブラウザに重い firebase パッケージを読み込ませずに済む
 *   - リンクの番号 (oobCode) をサーバーが Google に直接渡して結果を受け取るので、
 *     返ってきた内容は TLS 越しの Google の応答として信用できる。ブラウザから
 *     ID トークンを受け取る形だと、Google の公開鍵で署名を検証する処理が別に要る
 *     (Google ログインのコールバックと同じ理屈。callback/google/route.ts)
 *
 * **Firebase のプロジェクトは anno.ldas.jp と共用。** 無料 (Spark) プランの
 * 1 日 5 通は **anno.ldas.jp と合わせての数**で、メールの文面と送り元も同じ。使い切ると
 * QUOTA_EXCEEDED が返るので、画面では「今日は Google でログインしてください」と出す。
 */

const ENDPOINT = 'https://identitytoolkit.googleapis.com/v1';

/** Firebase の Web API キー。未設定ならメールでのログインは出さない。 */
export function firebaseApiKey(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = env.SHIRYO_FIREBASE_API_KEY?.trim();
  // op:// のまま = op run を通さずに起動している。使えないので無いものとして扱う。
  if (!key || key.startsWith('op://')) return null;
  return key;
}

export function emailLoginEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return firebaseApiKey(env) !== null;
}

/** 失敗の種類。画面の文言の出し分けに使う。 */
export type EmailLinkError = 'quota' | 'invalid_email' | 'expired' | 'failed';

export class FirebaseAuthError extends Error {
  constructor(
    readonly kind: EmailLinkError,
    message: string,
  ) {
    super(message);
    this.name = 'FirebaseAuthError';
  }
}

/** Identity Toolkit のエラー文字列 (`QUOTA_EXCEEDED : ...` など) を種類に振り分ける。 */
export function classifyError(status: number, message: string): EmailLinkError {
  const code = message.split(/[\s:]/)[0] ?? '';
  if (status === 429 || code === 'QUOTA_EXCEEDED' || code === 'RESOURCE_EXHAUSTED') return 'quota';
  if (code === 'INVALID_EMAIL' || code === 'MISSING_EMAIL') return 'invalid_email';
  if (code === 'INVALID_OOB_CODE' || code === 'EXPIRED_OOB_CODE') return 'expired';
  return 'failed';
}

async function call<T>(method: string, apiKey: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${ENDPOINT}/accounts:${method}?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.ok) return (await res.json()) as T;
  const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  const message = data.error?.message ?? `HTTP ${res.status}`;
  throw new FirebaseAuthError(classifyError(res.status, message), `${method}: ${message}`);
}

/**
 * ログインリンクを送る。リンクを開くと Firebase の中継ページを経て `continueUrl` に戻り、
 * そのとき `oobCode` などがクエリに付く。
 */
export async function sendSignInLink(
  apiKey: string,
  email: string,
  continueUrl: string,
  locale: string,
): Promise<void> {
  await call('sendOobCode', apiKey, {
    requestType: 'EMAIL_SIGNIN',
    email,
    continueUrl,
    canHandleCodeInApp: true,
    // メールの文面の言語。テンプレートに該当の言語があればそれを使う。
    languageCode: locale,
  });
}

/**
 * リンクの番号 (oobCode) とアドレスを Firebase に渡して、本人であることを確かめる。
 * 番号は 1 回しか使えない。アドレスがリンクを送った先と違えば失敗する
 * (転送されたリンクで別の人が入るのを防ぐ確認)。
 */
export async function signInWithLink(
  apiKey: string,
  email: string,
  oobCode: string,
): Promise<{ uid: string; email: string }> {
  const r = await call<{ localId?: string; email?: string }>('signInWithEmailLink', apiKey, {
    email,
    oobCode,
  });
  if (!r.localId || !r.email) throw new FirebaseAuthError('failed', 'signInWithEmailLink: no user');
  return { uid: r.localId, email: r.email };
}

/**
 * リンクから戻ってきた URL の oobCode を取り出す。
 * 中継ページが元のクエリを `link` に包んで渡してくることがあるので、そちらも見る
 * (Firebase の SDK の isSignInWithEmailLink も両方を見ている)。
 */
export function extractOobCode(url: URL): string | null {
  if (url.searchParams.get('mode') === 'signIn' && url.searchParams.get('oobCode')) {
    return url.searchParams.get('oobCode');
  }
  const link = url.searchParams.get('link');
  if (link) {
    try {
      const inner = new URL(link);
      if (inner.searchParams.get('mode') === 'signIn') return inner.searchParams.get('oobCode');
    } catch {
      return null;
    }
  }
  return null;
}
